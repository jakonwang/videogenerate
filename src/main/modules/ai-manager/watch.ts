/**
 * AI 店长的每小时巡检（二期）：只用程序检查，不调大模型、不花点数。
 * 发现异常就记一条提醒（同一件事一天只提醒一次），由内容中心发电脑通知和飞书。
 *
 * 查这些：投放亏钱 / 超速花钱 / 素材疲劳（GMV MAX 自己的告警）、投放数据停了或授权过期、
 * 店长做的事失败了、某件事连续出错被暂停、待批准快过期。
 * 连续出错的熔断也在这里：同一件事 24 小时内连着失败 3 次，就暂时改成等你批准 24 小时。
 */
import type { AiManagerAction, AiManagerAdSync, AiManagerAlert, AiManagerAlertKind, AiManagerPause, AiManagerProposal, AiManagerStats, AiManagerToolKey } from '../../../shared/aiManager'
import { aiManagerDayKey } from '../../../shared/aiManager'
import type { WaitingShop } from '../../../shared/afterSales'
import { plainPauseReason, plainProblem, problemKey, problemPasses } from '../../../shared/managerProblem'

const HOUR = 3_600_000
const DAY = 24 * HOUR
export const BREAKER_FAILS = 3
export const BREAKER_PAUSE_MS = DAY
const EXPIRING_SOON_MS = 6 * HOUR
const ADS_ROUTE = '/plugins/tiktok-gmv-max-optimizer'

export type GmvAlertInput = { key: string; kind: 'roi_below_floor' | 'budget_overspend' | 'creative_fatigue'; severity: 'critical' | 'warning'; campaignName: string; value: string; threshold?: string; thresholdGuess?: boolean }

type Found = Omit<AiManagerAlert, 'id' | 'at'>
const GROUPED = new Set<AiManagerAlertKind>(['ads_loss', 'ads_overspend', 'creative_fatigue', 'orders_waiting'])

/**
 * 和已有提醒合并：同类投放提醒一天只留一条，里面出现新的计划才再提醒，并替换掉旧的那条。
 */
export function mergeAlerts(existing: AiManagerAlert[], found: Found[]) {
  const known = new Map(existing.map((item) => [item.key, item]))
  const fresh = found.filter((item) => {
    const old = known.get(item.key)
    if (!old) return true
    // 没发货的：发完收起后又有新的、或者从「快满」变成真超时，要再提醒一次
    if (item.kind === 'orders_waiting' && (old.settled || (item.level === 'critical' && old.level !== 'critical' && !old.escalated))) return true
    return Boolean(item.items?.some((name) => !(old.items || []).includes(name)))
  }).map((item) => {
    // 今天提醒过的计划也记着：它好了又坏不重复提醒
    const old = known.get(item.key)
    return item.items && old?.items && !old.settled ? { ...item, items: [...new Set([...item.items, ...old.items])] } : item
  })
  const replaced = new Set(fresh.filter((item) => GROUPED.has(item.kind)).map((item) => item.kind))
  // 旧的同类提醒标成看过（留着备查），界面上只剩最新一条
  const kept = existing
    .filter((item) => !fresh.some((next) => next.key === item.key))
    .map((item) => (replaced.has(item.kind) && !item.acknowledgedAt ? { ...item, acknowledgedAt: item.at } : item))
  return { fresh, kept }
}

const TOOL_LABEL: Record<AiManagerToolKey, string> = { variants: '出素材变体', publish_drafts: '建发布草稿', ads_stop_loss: '投放止损', ads_scale_up: '加预算 / 放量', launch_product: '上新', publish_submit: '提交发布', clone_video: '复刻爆款', creator_samples: '审样品', creator_invite: '发邀约', creator_groups: '清理补满邀约组', creator_nudge: '催视频', creator_reply: '回消息', creator_spark: '要授权码' }

/** 这次没做成的，后来是不是已经好了：同一件事做成了，或者只是断过网、同一类事后来又能做了 */
function recovered(failed: AiManagerAction, all: AiManagerAction[]) {
  const passing = problemPasses(failed.result)
  // 回消息：每位达人后来都回成了才算
  const chats = failed.tool === 'creator_reply' && failed.key ? replyChats(failed.key) : []
  const later = all.filter((item) => item.tool === failed.tool && item.at > failed.at && item.status === 'done')
  if (later.some((item) => passing || (failed.key && item.key === failed.key && !item.unsent?.length))) return true
  if (!chats.length) return false
  const answered = new Set(later.flatMap((item) => { const unsent = new Set((item.unsent || []).map(chatOf)); return item.key ? replyChats(item.key).filter((id) => !unsent.has(id)) : [] }))
  return chats.every((id) => answered.has(id))
}
export const chatOf = (mark: string) => mark.split('@')[0]!
export const replyChats = (key: string) => (key.split(':').pop() || '').split(',').filter((mark) => mark.includes('@')).map(chatOf)

/** 最近 24 小时没做成、也还没好的事：同一个原因合成一条。all 是全部做过的事（含每天出片），用来看后来好了没有 */
export function failureAlerts(actions: AiManagerAction[], now: number, all = actions): Found[] {
  const groups = new Map<string, AiManagerAction[]>()
  const seen = new Set<string>()
  for (const action of [...actions].sort((a, b) => b.at - a.at)) {
    if (action.status !== 'failed' || action.by === 'blocked' || action.at < now - DAY) continue
    // 同一件事试了几次都没成，只算一件
    const what = action.key || action.id
    if (seen.has(what)) continue
    seen.add(what)
    if (recovered(action, all)) continue
    const key = `failed:${action.tool}:${problemKey(action.result) || (action.result || '').slice(0, 80)}`
    groups.set(key, [...(groups.get(key) || []), action])
  }
  return [...groups].map(([key, list]) => {
    const first = list[0]!
    const count = list.length
    const problem = problemKey(first.result)
    return {
      key, kind: 'action_failed', level: 'warning',
      title: count === 1 ? `没做成：${first.title}` : problem === 'videoOffline' ? `${count} 条参考视频没下载下来` : `「${toolLabel(first.tool)}」有 ${count} 件没做成`,
      detail: plainProblem(first.result || '执行失败'), route: first.route, items: list.map((item) => item.id),
      ...(problem ? { problem: { key: problem, count, tool: first.tool } } : {}),
    }
  })
}

const pauseAlerts = (paused: Partial<Record<AiManagerToolKey, AiManagerPause>>, now: number): Found[] => (Object.entries(paused) as Array<[AiManagerToolKey, AiManagerPause]>)
  .filter(([, pause]) => pause && pause.until > now)
  .map(([tool, pause]) => ({ key: `paused:${tool}:${aiManagerDayKey(pause.at)}`, kind: 'tool_paused', level: 'warning', title: `「${toolLabel(tool)}」连续出错，已改成等你批准`, detail: `${plainPauseReason(pause.reason)}。24 小时内这类事都先等你批准。` }))

/** 店长自己没做成的提醒：已经好了的收起来，还没好的换成现在的件数和说法 */
export function settleAlerts(alerts: AiManagerAlert[], input: { actions: AiManagerAction[]; all: AiManagerAction[]; paused: Partial<Record<AiManagerToolKey, AiManagerPause>>; now: number; /** 刚读到的没发货情况；没读到就不给，提醒保持原样 */ waiting?: { shops: WaitingShop[]; stale: string[] } }): AiManagerAlert[] {
  const current = new Map([...failureAlerts(input.actions, input.now, input.all), ...pauseAlerts(input.paused, input.now)].map((item) => [item.key, item]))
  const shipping = input.waiting && waitingAlerts(input.waiting.shops, input.now)[0]
  return alerts.map((alert) => {
    if (alert.kind === 'orders_waiting' && !alert.acknowledgedAt && input.waiting) {
      // 提醒里有店的订单停了同步：说不准发没发，先不动
      if (alert.items?.some((name) => input.waiting!.stale.includes(name))) return alert
      if (!shipping) return { ...alert, acknowledgedAt: input.now, settled: true }
      return { ...alert, ...shipping, key: alert.key, items: alert.items, escalated: alert.escalated || alert.level === 'critical' || undefined }
    }
    if (alert.acknowledgedAt || (alert.kind !== 'action_failed' && alert.kind !== 'tool_paused')) return alert
    const live = current.get(alert.key)
    return live ? { ...alert, ...live, items: alert.items } : { ...alert, acknowledgedAt: input.now }
  })
}

export function toolLabel(tool: AiManagerToolKey) {
  return TOOL_LABEL[tool] || tool
}

/** 这一轮巡检发现的异常（还没去重） */
export function findAlerts(input: {
  now: number
  gmvAlerts: GmvAlertInput[]
  stats: Pick<AiManagerStats, 'adIssue' | 'dataThrough'>
  actions: AiManagerAction[]
  /** 全部做过的事（含每天出片），看没做成的后来好了没有；不给就只看 actions */
  allActions?: AiManagerAction[]
  pending: AiManagerProposal[]
  paused: Partial<Record<AiManagerToolKey, AiManagerPause>>
  adSync?: AiManagerAdSync | null
}): Found[] {
  const { now } = input
  const day = aiManagerDayKey(now)
  const out: Found[] = []
  const gmvKind: Record<GmvAlertInput['kind'], AiManagerAlertKind> = { roi_below_floor: 'ads_loss', budget_overspend: 'ads_overspend', creative_fatigue: 'creative_fatigue' }
  const groups = new Map<AiManagerAlertKind, GmvAlertInput[]>()
  for (const alert of input.gmvAlerts) groups.set(gmvKind[alert.kind], [...(groups.get(gmvKind[alert.kind]) || []), alert])
  const lineOf = (alert: GmvAlertInput) => alert.kind === 'roi_below_floor'
    ? `近 3 天 ROI ${alert.value}，低于保本 ${alert.threshold}${alert.thresholdGuess ? '（估算）' : ''}`
    : alert.kind === 'budget_overspend'
      ? `今天已花掉预算的 ${Math.round(Number(alert.value) * 100)}%，按时间只该花 ${Math.round(Number(alert.threshold) * 100)}%`
      : `${alert.value} 条素材疲劳了，该换新的`
  for (const [kind, alerts] of groups) {
    const one = alerts.length === 1 ? `「${alerts[0]!.campaignName}」` : `${alerts.length} 个投放计划`
    const title = kind === 'ads_loss' ? `${one}在亏钱` : kind === 'ads_overspend' ? `${one}花钱太快` : `${one}素材疲劳`
    const detail = alerts.length === 1
      ? lineOf(alerts[0]!)
      : `${alerts.slice(0, 5).map((alert) => `「${alert.campaignName}」${lineOf(alert)}`).join('；')}${alerts.length > 5 ? `；还有 ${alerts.length - 5} 个` : ''}`
    out.push({ key: `gmv:${kind}:${day}`, kind, level: alerts.some((alert) => alert.severity === 'critical') ? 'critical' : 'warning', title, detail, route: ADS_ROUTE, items: [...new Set(alerts.map((alert) => alert.campaignName))] })
  }
  const issue = input.stats.adIssue
  if (issue?.kind === 'auth_expired') {
    out.push({ key: `data:auth:${issue.since}`, kind: 'auth_expired', level: 'critical', title: 'TikTok 投放授权过期了', detail: `自动续期没成功，投放数据停在 ${input.stats.dataThrough || '—'}，店长看不到新数据。去 GMV MAX 重新授权。`, route: ADS_ROUTE })
  } else if (issue?.kind === 'missing_stores') {
    const names = (issue.stores || []).slice(0, 4).join('、')
    out.push({ key: `data:missing:${(issue.stores || []).join(',')}`, kind: 'data_stale', level: 'critical', title: `${issue.stores?.length || 0} 个店的投放数据没在同步`, detail: `${names} 停在 ${issue.since}：它们不在现在的 TikTok 授权里。去 GMV MAX 重新授权，把这些店的广告账户也勾上。合计里暂时不算这些店。`, route: ADS_ROUTE })
  } else if (issue?.kind === 'stale') {
    out.push({ key: `data:stale:${issue.since}:${day}`, kind: 'data_stale', level: 'warning', title: '投放数据好几天没更新', detail: input.adSync?.status === 'failed'
      ? `数据停在 ${issue.since}。自动同步连着 ${input.adSync.fails} 次没成功：${input.adSync.error || '原因不明'}。会继续自动重试。`
      : `数据停在 ${issue.since}。去 GMV MAX 同步，或检查授权。`, route: ADS_ROUTE })
  }
  out.push(...failureAlerts(input.actions, now, input.allActions), ...pauseAlerts(input.paused, now))
  for (const item of input.pending) {
    if (item.status !== 'pending' || item.tool === 'reminder') continue
    if (item.expiresAt - now > EXPIRING_SOON_MS || item.expiresAt <= now) continue
    out.push({ key: `expiring:${item.id}`, kind: 'approval_expiring', level: 'warning', title: `待批准快过期：${item.title}`, detail: `还有 ${Math.max(1, Math.round((item.expiresAt - now) / HOUR))} 小时就作废了。`, route: '/ai-manager?tab=approvals' })
  }
  return out
}

/** 快满 24 小时还没发货的单：几家店合成一条，一天提醒一次，又有别的店、或者真超过 24 小时才再提醒；数字每次巡检更新。只提醒，不点发货 */
export function waitingAlerts(shops: WaitingShop[], now: number): Found[] {
  if (!shops.length) return []
  const total = shops.reduce((sum, shop) => sum + shop.count, 0)
  const overdue = shops.reduce((sum, shop) => sum + shop.overdue, 0)
  const time = (at: number) => { const date = new Date(at); return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}` }
  return [{
    key: `ship:${aiManagerDayKey(now)}`,
    kind: 'orders_waiting',
    level: overdue ? 'critical' : 'warning',
    title: overdue ? `${total} 单还没发货，其中 ${overdue} 单已超过 24 小时` : `${total} 单快满 24 小时还没发货`,
    detail: `${shops.map((shop) => `「${shop.name}」${shop.count} 单，最早一单 ${time(shop.firstDueAt)} 满 24 小时`).join('；')}`,
    route: shops.length === 1 ? `/shops/${encodeURIComponent(shops[0]!.shopKey)}` : '/shops',
    items: shops.map((shop) => shop.name),
  }]
}

/** 熔断：这件事最近 24 小时里最后几次是不是连着失败 */
export function shouldPause(actions: AiManagerAction[], tool: AiManagerToolKey, now: number) {
  const recent = actions
    .filter((item) => item.tool === tool && item.by !== 'blocked' && item.status !== 'running' && item.status !== 'undone' && item.at > now - DAY)
    .sort((a, b) => b.at - a.at)
    .slice(0, BREAKER_FAILS)
  return recent.length === BREAKER_FAILS && recent.every((item) => item.status === 'failed') ? recent[0]!.result || '执行失败' : null
}

/** 飞书卡片：一次巡检的新提醒 */
export function buildAlertCard(alerts: Array<Pick<AiManagerAlert, 'level' | 'title' | 'detail'>>) {
  const critical = alerts.some((item) => item.level === 'critical')
  const lines = alerts.slice(0, 10).map((item) => `${item.level === 'critical' ? '🔴' : '🟠'} **${item.title}**：${item.detail}`)
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: critical ? 'red' : 'orange', title: { tag: 'plain_text', content: `KLIPMILL AI 店长 · ${alerts.length} 件事要注意` } },
      elements: [
        { tag: 'div', text: { tag: 'lark_md', content: lines.join('\n') } },
        { tag: 'note', elements: [{ tag: 'plain_text', content: '打开 KLIPMILL → AI 店长处理' }] },
      ],
    },
  }
}
