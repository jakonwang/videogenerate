/**
 * AI 店长的每小时巡检（二期）：只用程序检查，不调大模型、不花点数。
 * 发现异常就记一条提醒（同一件事一天只提醒一次），由内容中心发电脑通知和飞书。
 *
 * 查这些：投放亏钱 / 超速花钱 / 素材疲劳（GMV MAX 自己的告警）、投放数据停了或授权过期、
 * 店长做的事失败了、某件事连续出错被暂停、待批准快过期。
 * 连续出错的熔断也在这里：同一件事 24 小时内连着失败 3 次，就暂时改成等你批准 24 小时。
 */
import type { AiManagerAction, AiManagerAlert, AiManagerAlertKind, AiManagerPause, AiManagerProposal, AiManagerStats, AiManagerToolKey } from '../../../shared/aiManager'
import { aiManagerDayKey } from '../../../shared/aiManager'

const HOUR = 3_600_000
const DAY = 24 * HOUR
export const BREAKER_FAILS = 3
export const BREAKER_PAUSE_MS = DAY
const EXPIRING_SOON_MS = 6 * HOUR
const ADS_ROUTE = '/plugins/tiktok-gmv-max-optimizer'

export type GmvAlertInput = { key: string; kind: 'roi_below_floor' | 'budget_overspend' | 'creative_fatigue'; severity: 'critical' | 'warning'; campaignName: string; value: string; threshold?: string }

type Found = Omit<AiManagerAlert, 'id' | 'at'>

const TOOL_LABEL: Record<AiManagerToolKey, string> = { variants: '出素材变体', publish_drafts: '建发布草稿', ads_stop_loss: '投放止损', ads_scale_up: '加预算 / 放量', launch_product: '上新', publish_submit: '提交发布', clone_video: '复刻爆款', creator_samples: '审样品', creator_invite: '发邀约', creator_groups: '清理补满邀约组', creator_nudge: '催视频', creator_reply: '回消息', creator_spark: '要授权码' }

export function toolLabel(tool: AiManagerToolKey) {
  return TOOL_LABEL[tool] || tool
}

/** 这一轮巡检发现的异常（还没去重） */
export function findAlerts(input: {
  now: number
  gmvAlerts: GmvAlertInput[]
  stats: Pick<AiManagerStats, 'adIssue' | 'dataThrough'>
  actions: AiManagerAction[]
  pending: AiManagerProposal[]
  paused: Partial<Record<AiManagerToolKey, AiManagerPause>>
}): Found[] {
  const { now } = input
  const day = aiManagerDayKey(now)
  const out: Found[] = []
  const gmvKind: Record<GmvAlertInput['kind'], AiManagerAlertKind> = { roi_below_floor: 'ads_loss', budget_overspend: 'ads_overspend', creative_fatigue: 'creative_fatigue' }
  for (const alert of input.gmvAlerts.slice(0, 20)) {
    const kind = gmvKind[alert.kind]
    const detail = alert.kind === 'roi_below_floor'
      ? `近 3 天 ROI ${alert.value}，低于保本 ${alert.threshold}`
      : alert.kind === 'budget_overspend'
        ? `今天已花掉预算的 ${Math.round(Number(alert.value) * 100)}%，按时间只该花 ${Math.round(Number(alert.threshold) * 100)}%`
        : `${alert.value} 条素材疲劳了，该换新的`
    const title = kind === 'ads_loss' ? `「${alert.campaignName}」在亏钱` : kind === 'ads_overspend' ? `「${alert.campaignName}」花钱太快` : `「${alert.campaignName}」素材疲劳`
    out.push({ key: `gmv:${alert.key}`, kind, level: alert.severity, title, detail, route: ADS_ROUTE })
  }
  const issue = input.stats.adIssue
  if (issue?.kind === 'auth_expired') {
    out.push({ key: `data:auth:${issue.since}`, kind: 'auth_expired', level: 'critical', title: 'TikTok 投放授权过期了', detail: `${issue.since} 过期，投放数据停在 ${input.stats.dataThrough || '—'}，店长看不到新数据。去 GMV MAX 重新授权。`, route: ADS_ROUTE })
  } else if (issue?.kind === 'missing_stores') {
    const names = (issue.stores || []).slice(0, 4).join('、')
    out.push({ key: `data:missing:${(issue.stores || []).join(',')}`, kind: 'data_stale', level: 'critical', title: `${issue.stores?.length || 0} 个店的投放数据没在同步`, detail: `${names} 停在 ${issue.since}：它们不在现在的 TikTok 授权里。去 GMV MAX 重新授权，把这些店的广告账户也勾上。合计里暂时不算这些店。`, route: ADS_ROUTE })
  } else if (issue?.kind === 'stale') {
    out.push({ key: `data:stale:${issue.since}:${day}`, kind: 'data_stale', level: 'warning', title: '投放数据好几天没更新', detail: `数据停在 ${issue.since}。去 GMV MAX 同步，或检查授权。`, route: ADS_ROUTE })
  }
  for (const action of input.actions) {
    // 最近 24 小时里失败的（按 key 去重，每件只提醒一次）
    if (action.status !== 'failed' || action.by === 'blocked' || action.at < now - DAY) continue
    out.push({ key: `action:${action.id}`, kind: 'action_failed', level: 'warning', title: `没做成：${action.title}`, detail: action.result || '执行失败', route: action.route })
  }
  for (const [tool, pause] of Object.entries(input.paused) as Array<[AiManagerToolKey, AiManagerPause]>) {
    if (!pause || pause.until <= now) continue
    out.push({ key: `paused:${tool}:${aiManagerDayKey(pause.at)}`, kind: 'tool_paused', level: 'warning', title: `「${toolLabel(tool)}」连续出错，已改成等你批准`, detail: `${pause.reason}。24 小时内这类事都先等你批准。` })
  }
  for (const item of input.pending) {
    if (item.status !== 'pending' || item.tool === 'reminder') continue
    if (item.expiresAt - now > EXPIRING_SOON_MS || item.expiresAt <= now) continue
    out.push({ key: `expiring:${item.id}`, kind: 'approval_expiring', level: 'warning', title: `待批准快过期：${item.title}`, detail: `还有 ${Math.max(1, Math.round((item.expiresAt - now) / HOUR))} 小时就作废了。`, route: '/ai-manager?tab=approvals' })
  }
  return out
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
