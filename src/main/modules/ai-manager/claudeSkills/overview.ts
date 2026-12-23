import type { ContentItem } from '../../content-hub/types'
import type { ClaudeSkill, ClaudeSkillGroup } from './types'

/** 只读汇总：不能用 state()，它会同步、改库 */
type Glance = Awaited<ReturnType<typeof import('../service').aiManager.glance>>

/** 老的五种事写在 claudeDo.ts 里，这里只给 Claude 看说明 */
const OLD: Array<Pick<ClaudeSkill, 'do' | 'group' | 'about' | 'example' | 'max'>> = [
  { do: 'list', group: 'read', about: '看待审样品和没回的达人消息。不写 shop 就看全部店；refresh 会先从平台读一遍，慢一些', example: { do: 'list', shop: '店名', refresh: true }, max: 20 },
  { do: 'samples', group: 'creators', about: '批 / 拒样品申请，会寄货。达人和款号都要写，有一个对不上整条不做', example: { do: 'samples', shop: '店名', approve: [{ handle: '达人账号', product: 'A-291' }], reject: [] }, max: 20 },
  { do: 'reply', group: 'creators', about: '回达人消息。text 一字不改发出去，zh 是中文意思、只存在本机；seenAt 照抄 list 里那条消息的，对方又发了新消息就不会发', example: { do: 'reply', shop: '店名', handle: '达人账号', text: '要发的原文', zh: '中文意思', seenAt: 1797937084462 }, max: 10 },
  { do: 'sync_ads', group: 'ads', about: '同步投放数据，要等几分钟到几十分钟', example: { do: 'sync_ads' }, max: 20 },
  { do: 'costs', group: 'product', about: '填软件里算利润用的售价和成本，不会改店里的价格。金额用店铺当地币种，比率写小数；没写的项目保留原来的，改之前的值在 detail.before', example: { do: 'costs', rows: [{ storeId: '投放店铺编号', productId: '商品编号', variants: [{ name: '规格名', skuId: '规格编号', sellingPrice: '40191', purchaseCost: '8700' }] }] }, max: 200 },
]

type PendingClip = Pick<ContentItem, 'ref' | 'title' | 'productName' | 'line' | 'updatedAt'>
type Deps = {
  state: () => Promise<Glance>
  skills: () => Promise<ClaudeSkill[]>
  clips: () => Promise<PendingClip[]>
}
const defaultDeps: Deps = {
  state: async () => (await import('../service')).aiManager.glance(),
  skills: async () => (await import('./index')).claudeSkills(),
  clips: async () => {
    const [{ reviewInbox }, { contentIndex }] = await Promise.all([import('../../content-hub/reviewInbox'), import('../../content-hub/contentIndex')])
    const waiting = new Set((await reviewInbox.records()).filter((item) => item.decision === 'pending').map((item) => item.ref))
    return (await contentIndex.listAll()).filter((item) => waiting.has(item.ref) && item.status === 'ready')
  },
}
let deps = defaultDeps
export function setOverviewTestDependencies(next: Partial<Deps>) { deps = { ...defaultDeps, ...next } }

const time = (at?: number) => (at ? new Date(at).toLocaleString('sv-SE') : undefined)
const CLIPS = 50

/** 只拿要紧的；达人的私信原文不带，要看用 list */
export function overviewOf(state: Glance, clips: PendingClip[] | null) {
  const { settings, stats } = state
  return {
    manager: {
      on: settings.enabled, mode: settings.mode === 'auto' ? '自己做' : '只建议', running: state.running,
      lastRun: state.latestRun ? { at: time(state.latestRun.startedAt), status: state.latestRun.status, summary: state.latestRun.brief?.summary, error: state.latestRun.error } : '还没看过店',
    },
    month: { currency: stats.currency || '还不知道币种', adRevenue: Math.round(stats.adGmv), adSpend: Math.round(stats.adCost), roi: stats.adCost > 0 ? Number(stats.roi.toFixed(2)) : '还算不出', profit: stats.profit ? Math.round(stats.profit.value) : '还算不出', dataThrough: stats.dataThrough || '没有投放数据', adIssue: stats.adIssue },
    pending: state.pending.map((item) => ({ id: item.id, tool: item.tool, title: item.title, reason: item.reason, change: item.change, product: item.productName, shop: item.shopName, status: item.status, why: item.waitNote || undefined, error: item.error, people: item.people?.length || item.chats?.length || undefined, claude: item.claude, expireAt: time(item.expiresAt) })),
    clipsToReview: clips ? { total: clips.length, items: [...clips].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, CLIPS).map((item) => ({ ref: item.ref, title: item.title, product: item.productName, from: item.line, madeAt: time(item.updatedAt) })) } : '没读到',
    publish: {
      mode: settings.autoPublish.mode === 'off' ? '自动发布没开' : settings.autoPublish.mode === 'approved' ? '你通过的自动发' : '检查全过的自动发',
      posts: state.autoPublish ? state.autoPublish.posts.filter((item) => item.status !== 'skipped' && (item.status !== 'published' || item.at > Date.now() - 86_400_000)).slice(0, CLIPS).map((item) => ({ ref: item.ref, title: item.title, daily: item.daily, status: item.status, stage: item.stage, account: item.accountName, scheduleAt: item.scheduleAt && time(Date.parse(item.scheduleAt)), reason: item.reason })) : '没读到',
    },
    production: state.production ? { on: settings.production.enabled, target: state.production.target, started: state.production.started, running: state.production.running, done: state.production.done, failed: state.production.failed, stoppedBecause: state.production.hold?.reason } : '没读到',
    brakes: state.brakes.map(({ key, reason, needsUser }) => ({ key, reason, needsUser: Boolean(needsUser) })),
    paused: Object.entries(state.paused).map(([tool, item]) => ({ tool, reason: item?.reason, until: time(item?.until) })),
    alerts: state.alerts.map(({ id, level, title, detail, at }) => ({ id, level, title, detail, at: time(at) })),
    creators: state.creators ? state.creators.shops.map((shop) => ({ shop: shop.shopName, day: shop.day, currency: shop.currency, sales: Math.round(shop.gmv), salesDayBefore: Math.round(shop.prevGmv), orders: shop.orders, pendingSamples: shop.pendingSamples, needLook: shop.needLook, videosOverdue: shop.overdue, repliesWaiting: shop.repliesWaiting, sync: shop.sync.state === 'expired' ? '登录过期，要用户重新登录' : shop.sync.state, syncedAt: time(shop.sync.at) })) : '没读到',
  }
}

export const overviewSkills: ClaudeSkill[] = [
  {
    do: 'help', group: 'read', about: '列出所有能办的事、怎么写、哪组开着', example: { do: 'help' }, max: 1,
    run: async (_command, context) => {
      const { CLAUDE_GROUP_NAMES } = await import('../claudeDo')
      const all = [...OLD.map((item) => ({ ...item, old: true })), ...(await deps.skills()).map((item) => ({ ...item, old: false }))]
      const open = new Map<ClaudeSkillGroup, boolean>()
      for (const { group } of all) if (!open.has(group)) open.set(group, group === 'read' || Boolean(await context.groupOn?.(group)))
      const detail = {
        groups: [...open].map(([group, on]) => ({ group, name: CLAUDE_GROUP_NAMES[group], on })),
        // 老的五种跟总开关走，能看到这份就是开着
        skills: all.map(({ do: name, group, about, example, max, old }) => ({ do: name, group, on: old || open.get(group)!, needUserSaid: old ? ['samples', 'reply', 'costs'].includes(name) : group !== 'read', max, about, example })),
      }
      return { do: 'help', status: 'done', message: `一共 ${all.length} 种事，现在能办 ${detail.skills.filter((item) => item.on).length} 种，写法在 detail 里`, detail }
    },
  },
  {
    do: 'overview', group: 'read', about: '一次看全店：店长状态、待批准、待审成片、发布排期、刹车、提醒、各店达人概况', example: { do: 'overview' }, max: 1,
    run: async () => {
      const [state, clips] = await Promise.all([deps.state(), deps.clips().catch(() => null)])
      return { do: 'overview', status: clips ? 'done' : 'partial', message: `${state.pending.length} 件待处理，${clips ? `${clips.length} 条成片待审` : '待审成片没读到'}，${state.alerts.length} 条提醒`, detail: overviewOf(state, clips) }
    },
  },
]
