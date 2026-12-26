import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { recallPage, rememberPage } from '@/lib/pageCache'
import type { AiManagerAlert, AiManagerApproveOptions, AiManagerDigestLine, AiManagerSettings, AiManagerState, AiManagerStats } from '../../../../../shared/aiManager'
import { problemKey } from '../../../../../shared/managerProblem'
import { inApproveAll, soloNotes } from '../../../../../shared/managerBulk'

/**
 * AI 店长的数据：读状态、店长在看或有事在跑时每 6 秒刷新一次，其他页面改了（批准、跑完）也会收到通知刷新。
 * 首页卡片和店长页共用。
 */
export function useAiManager() {
  // 上次的内容先摆上，后台再取新的
  const state = ref<AiManagerState | null>(recallPage<AiManagerState>('ai-manager') ?? null)
  const loading = ref(false)
  const busy = ref('')
  const error = ref('')
  let timer: number | undefined
  let unsubscribe: (() => void) | undefined

  /** 保存设置的结果：页面底部提示一下（设置页很长，顶上的报错看不到） */
  const saved = ref<{ ok: boolean; text: string } | null>(null)
  let savedTimer: number | undefined
  /** 界面里的设置是响应式对象，直接传给后台会报「An object could not be cloned」；清空的项要传 null，不然会被当成没改 */
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? null, (_key, item) => (item === undefined ? null : item)))

  const clean = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  const pendingOnly = computed(() => (state.value?.pending || []).filter((item) => item.status === 'pending'))
  /** 「全部同意」真正会批的（和后台 approveAll 同一口径，提醒也算）；其余的要单独点，按原因分 */
  const approvable = computed(() => pendingOnly.value.filter(inApproveAll))
  const heldNotes = computed(() => soloNotes(pendingOnly.value))
  /** 正在确认的清单：点的时候看到的那几条，之后刷新出来的不算 */
  const confirming = ref<AiManagerState['pending'] | null>(null)
  const busyWork = computed(() => Boolean(state.value?.running || state.value?.asking || state.value?.pending.some((item) => item.status === 'running') || state.value?.actions.some((item) => item.status === 'running')))

  let loadSeq = 0
  async function load() {
    const mine = ++loadSeq
    loading.value = true
    try {
      const next = await window.api.contentHub.aiManagerState()
      // 后发的那次才算数：先发的回来晚了，别盖掉新的
      if (mine !== loadSeq) return
      state.value = next
      rememberPage('ai-manager', state.value)
      error.value = ''
    } catch (cause) {
      if (mine !== loadSeq) return
      error.value = clean(cause)
    } finally {
      if (mine === loadSeq) loading.value = false
    }
    window.clearTimeout(timer)
    if (busyWork.value) timer = window.setTimeout(() => void load(), 6000)
  }

  async function act<T>(key: string, action: () => Promise<T>): Promise<T | undefined> {
    busy.value = key
    error.value = ''
    let failed = ''
    try {
      return await action()
    } catch (cause) {
      failed = clean(cause)
      return undefined
    } finally {
      busy.value = ''
      await load()
      // 重新读状态会清掉报错，这次没做成的要留着
      if (failed) error.value = failed
    }
  }

  const api = () => window.api.contentHub
  const run = () => act('run', async () => { state.value = await api().aiManagerRun() })
  const approve = (id: string, options?: AiManagerApproveOptions) => act(id, () => api().aiManagerApprove(id, options && plain(options)))
  const approveAll = () => { if (approvable.value.length && !busy.value) confirming.value = approvable.value }
  const closeConfirm = () => { confirming.value = null }
  const confirmAll = () => {
    const ids = (confirming.value || []).map((item) => item.id)
    confirming.value = null
    return ids.length ? act('all', () => api().aiManagerApproveAll(ids)) : undefined
  }
  const skip = (id: string) => act(id, () => api().aiManagerSkip(id))
  const undo = (actionId: string) => act(actionId, () => api().aiManagerUndo(actionId))
  async function save(patch: Partial<AiManagerSettings>) {
    const result = await act('settings', () => api().aiManagerSaveSettings(plain(patch)))
    saved.value = { ok: Boolean(result), text: result ? '' : error.value }
    window.clearTimeout(savedTimer)
    savedTimer = window.setTimeout(() => (saved.value = null), result ? 2000 : 6000)
    return result
  }
  const acknowledge = (id: string) => act(`alert:${id}`, () => api().aiManagerAcknowledgeAlert(id))
  const resumeTool = (tool: string) => act(`resume:${tool}`, () => api().aiManagerResumeTool(tool))
  const cancelPost = (ref: string) => act(`post:${ref}`, () => api().aiManagerCancelPost(ref))
  const releasePost = (ref: string) => act(`post:${ref}`, () => api().aiManagerReleasePost(ref))
  const review = () => act('review', () => api().aiManagerReview())
  const ask = (question: string) => act('ask', async () => { state.value = await api().aiManagerAsk(question) })
  const clearChat = () => act('clearChat', () => api().aiManagerClearChat())
  const dismissTip = (tool: string) => act(`tip:${tool}`, () => api().aiManagerDismissTip(tool))

  onMounted(() => {
    void load()
    unsubscribe = window.api.contentHub.onChanged?.((event: { kind?: string }) => {
      if (!event?.kind || ['aiManager', 'run', 'review', 'sync'].includes(event.kind)) void load()
    })
  })
  onBeforeUnmount(() => {
    window.clearTimeout(timer)
    window.clearTimeout(savedTimer)
    unsubscribe?.()
  })

  return { state, loading, busy, error, saved, pendingOnly, approvable, heldNotes, confirming, closeConfirm, confirmAll, load, run, approve, approveAll, skip, undo, save, acknowledge, resumeTool, cancelPost, releasePost, review, ask, clearChat, dismissTip }
}

export const AREA_TONE: Record<string, string> = { content: 'vg-pill--accent', publish: 'vg-pill--violet', ads: 'vg-pill--blue', launch: 'vg-pill--green' }

/** 金额；给了币种就带上（统计页一律：同一个币种用当地币种，混了币种是换算后的人民币） */
export function formatMoney(value: number, currency?: string) {
  const text = Math.round(value || 0).toLocaleString()
  return currency ? `${text} ${currency}` : text
}

/** 标题后面的币种：「7天花费 (VND)」 */
export function currencyTag(currency?: string) {
  return currency ? ` (${currency})` : ''
}

const shortDay = (day: string) => (day ? day.slice(5).replace('-', '/') : '')

/** 投放数据新不新：授权过期或数据停了要明确提醒；本月没数据要提醒去同步；用素材日报兜底时说清楚 */
export function adDataNote(t: (key: string, values?: Record<string, unknown>) => string, stats?: AiManagerStats | null) {
  if (!stats) return null
  const day = shortDay(stats.dataThrough)
  if (stats.adIssue?.kind === 'auth_expired') return { warn: true, text: t('aiManager.stats.authExpired', { date: shortDay(stats.adIssue.since), day: day || '—' }) }
  if (stats.adIssue?.kind === 'missing_stores') return { warn: true, text: t('aiManager.stats.missingStores', { stores: (stats.adIssue.stores || []).slice(0, 3).join('、'), count: stats.adIssue.stores?.length || 0, day: shortDay(stats.adIssue.since) }) }
  if (stats.adIssue?.kind === 'stale') return { warn: true, text: t('aiManager.stats.stale', { day }) }
  if (stats.adSource === 'none') return { warn: true, text: t('aiManager.stats.noData', { latest: day ? t('aiManager.stats.latest', { day }) : '' }) }
  if (stats.adSource === 'creative') return { warn: false, text: `${t('aiManager.stats.fromCreatives')} · ${t('aiManager.stats.dataThrough', { day })}` }
  return day ? { warn: false, text: t('aiManager.stats.dataThrough', { day }) } : null
}

/** 本月没数据时拿最近 7 天当参考 */
export function recentLabel(t: (key: string, values?: Record<string, unknown>) => string, stats?: AiManagerStats | null) {
  const recent = stats?.adSource === 'none' ? stats.recent : null
  if (!recent) return null
  return { ...recent, roi: recent.cost > 0 ? recent.gmv / recent.cost : 0, label: t('aiManager.stats.recent', { from: shortDay(recent.from), to: shortDay(recent.to) }) }
}

/** 小折线：把一串数换成 SVG polyline 的点（w × h 的框里，上下留 2px） */
export function sparkPoints(values: number[], w: number, h: number) {
  if (!values.length) return ''
  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min || 1
  const step = values.length > 1 ? w / (values.length - 1) : 0
  return values.map((value, index) => `${Math.round(index * step * 10) / 10},${Math.round((h - 2 - ((value - min) / span) * (h - 4)) * 10) / 10}`).join(' ')
}

/** 金额缩写：12,480,000 → 1248万 / 12.5M（按界面语言） */
export function shortMoney(value: number, locale: string) {
  const n = Math.round(value || 0)
  const abs = Math.abs(n)
  if (locale.startsWith('zh')) {
    if (abs >= 1e8) return `${Number((n / 1e8).toFixed(2))}亿`
    if (abs >= 1e4) return `${Number((n / 1e4).toFixed(abs >= 1e6 ? 0 : 1))}万`
    return n.toLocaleString()
  }
  if (abs >= 1e9) return `${Number((n / 1e9).toFixed(2))}B`
  if (abs >= 1e6) return `${Number((n / 1e6).toFixed(1))}M`
  if (abs >= 1e4) return `${Number((n / 1e3).toFixed(0))}K`
  return n.toLocaleString()
}

/** 商品图地址：网址直接用；商品库里的本地图片走 vg:// 协议（网页 / 手机上打不开会退回图标） */
/**
 * 提议的「去处理」去哪：没填成本的提醒直接打开 GMV MAX 里这件商品的成本编辑
 * （旧提醒存的只是 GMV MAX 首页，这里按 cost:商品ID 补上）
 */
export const COST_PAGE = '/plugins/tiktok-gmv-max-optimizer'
export function proposalRoute(item: { key: string; route?: string }) {
  if (item.key.startsWith('cost:')) return { path: COST_PAGE, query: { tab: 'profit', productId: item.key.slice('cost:'.length) } }
  return item.route
}

export function imgSrc(path?: string) {
  const value = String(path || '').trim()
  if (!value) return ''
  if (/^(https?:|data:|blob:|vg:)/i.test(value)) return value
  return `vg://file?path=${encodeURIComponent(value)}`
}

/** 没做成的原因：认得的按当前语言显示，认不得的原样 */
export function problemText(text: string | undefined, t: (key: string, values?: Record<string, unknown>) => string) {
  const key = problemKey(text)
  return key ? t(`aiManager.problem.${key}`) : readableIds(text, t)
}

type Translate = (key: string, values?: Record<string, unknown>) => string
/** 几件同样原因没做成的，合成一句 */
export function problemTitle(problem: NonNullable<AiManagerAlert['problem']>, t: Translate) {
  return problem.key === 'videoOffline' ? t('aiManager.alerts.videos', { count: problem.count }) : t('aiManager.alerts.failed', { count: problem.count, tool: t(`aiManager.tool.${problem.tool}.label`) })
}

/** 总览三段里的一行（重启后先摆上的旧内容是纯文字） */
export function digestText(line: AiManagerDigestLine, t: Translate) {
  if (typeof line === 'string') return readableIds(line, t)
  let what = line.problem ? problemTitle(line.problem, t) : line.key ? t(`aiManager.digest.work.${line.key}`, line.values) : line.text || ''
  if (line.links) what += line.links.map((item) => item.text).join('、')
  if (line.lead) what = t(`aiManager.digest.lead.${line.lead}`, { what })
  return line.more ? t('aiManager.digest.more', { what, count: line.more }) : what
}

/** 没有名字的投放素材只有一长串数字 id：换成「尾号 6132 的视频」这种人看得懂的说法 */
export function readableIds(text: string | undefined, t: (key: string, values?: Record<string, unknown>) => string) {
  return String(text || '').replace(/(^|[「“"\s])(\d{12,25})(?=[」”"\s，,。]|$)/g, (_, lead: string, id: string) => `${lead}${t('aiManager.videoTail', { tail: id.slice(-4) })}`)
}
