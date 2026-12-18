/**
 * AI 店长 · 达人（第六期）：把达人中心每天该做的事收成候选、批准后交给达人中心去做，再写一份达人日报。
 *
 * - 候选全部由程序按数据算（不花点数）；只有「回消息」要让 AI 写回复（用收件箱同一个建议回复）
 * - 执行都是交给达人中心建后台任务（审样品、私信、邀约、清理邀约组），和你在达人中心里点一样：
 *   守平台额度、每天上限、碰到滑块就停下等你自己拖
 * - 发邀约、补满要先去达人广场按模板挑人（几分钟），在后台做，做完把结果写回「做过的事」
 */
import type {
  AiManagerApproveOptions,
  AiManagerCreatorReport,
  AiManagerCreatorSettings,
  AiManagerCreatorShop,
  AiManagerCreatorTool,
  AiManagerEvidence,
  AiManagerInboxItem,
  AiManagerPerson,
  AiManagerChatReply,
  AiManagerSampleItem,
  AiManagerSettings,
} from '../../../shared/aiManager'
import type { CreatorHubShop } from '../../../shared/creatorHub'
import { regionCurrency } from '../../../shared/displayCurrency'
import { DEFAULT_INVITE_MESSAGE, regionOffset, type OutreachCreator, type OutreachProduct } from '../../../shared/creatorOutreach'
import { sparkMessageFor, type LedgerRow } from '../../../shared/creatorLedger'
import type { SampleReviewItemInput, SampleReviewRow } from '../../../shared/creatorSamples'
import type { CreatorHubMarketQuery } from '../../../shared/creatorHubFind'

const DAY = 86_400_000
const HOUR = 3_600_000

export type CreatorPayload =
  | { type: 'creator'; op: 'samples'; shopId: string; items: SampleReviewItemInput[] }
  | { type: 'creator'; op: 'nudge'; shopId: string; applyIds: string[] }
  | { type: 'creator'; op: 'spark'; shopId: string; videos: Array<{ videoId: string; creatorId: string; handle: string; nickname: string; avatar?: string }> }
  | { type: 'creator'; op: 'reply'; shopId: string; replies: Array<{ conversationId: string; text: string; zh?: string }> }
  | { type: 'creator'; op: 'clean'; shopId: string }
  | { type: 'creator'; op: 'fill'; shopId: string; groupIds: string[]; count: number }
  | { type: 'creator'; op: 'invite'; shopId: string; count: number }

/** 和 candidates.ts 的 ManagerCandidate 一样的形状（这里不引那边，免得互相引用） */
export type CreatorCandidate = {
  key: string
  tool: AiManagerCreatorTool
  area: 'creators'
  title: string
  reason: string
  guard?: string
  undoable: boolean
  route?: string
  priority: number
  payload: CreatorPayload
  evidence?: AiManagerEvidence
  people?: AiManagerPerson[]
  chats?: AiManagerChatReply[]
  shopName?: string
  /** 这件事有多少人 / 份 / 条：和每天上限比 */
  size: number
}

/* ------------------------------------------------------------------ 依赖（测试时可以换掉） */

type Mods = {
  hub: typeof import('../tiktok-creator-hub/service')
  repo: typeof import('../tiktok-creator-hub/repo')
  ledger: typeof import('../tiktok-creator-hub/ledger')
  outreach: typeof import('../creator-outreach/service')
  inbox: typeof import('../creator-outreach/inbox')
  outreachRepo: typeof import('../creator-outreach/repo')
}
let modsPromise: Promise<Mods> | null = null
/** 达人中心的模块很大，用到时才加载（也避开和店长互相引用） */
function mods(): Promise<Mods> {
  modsPromise ??= Promise.all([
    import('../tiktok-creator-hub/service'),
    import('../tiktok-creator-hub/repo'),
    import('../tiktok-creator-hub/ledger'),
    import('../creator-outreach/service'),
    import('../creator-outreach/inbox'),
    import('../creator-outreach/repo'),
  ]).then(([hub, repo, ledger, outreach, inbox, outreachRepo]) => ({ hub, repo, ledger, outreach, inbox, outreachRepo }))
  return modsPromise
}

const ROUTE = '/plugins/tiktok-creator-hub'
const money = (value: number, currency: string) => {
  const abs = Math.abs(value)
  const text = abs >= 1e9 ? `${(value / 1e9).toFixed(1)}B` : abs >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : abs >= 1e4 ? `${Math.round(value / 1e3)}K` : String(Math.round(value))
  return `${text} ${currency}`
}
const levelOf = (row?: LedgerRow) => (row ? row.levelManual || row.level : undefined)
const netAmount = (order: { amount: number; quantity: number; refundQuantity: number; returnQuantity: number }) => {
  const quantity = Math.max(0, order.quantity - (order.refundQuantity || 0) - (order.returnQuantity || 0))
  return order.quantity > 0 ? (order.amount * quantity) / order.quantity : 0
}
/** 店铺当地时间的今天 0 点 */
export function shopDayStart(now: number, region?: string) {
  const offset = regionOffset(region) * HOUR
  return Math.floor((now + offset) / DAY) * DAY - offset
}
const shopDayKey = (at: number, region?: string) => new Date(at + regionOffset(region) * HOUR).toISOString().slice(0, 10)

/** 店长能管的店：登录有效、没被你关掉 */
async function managedShops(settings: AiManagerCreatorSettings): Promise<CreatorHubShop[]> {
  const { hub } = await mods()
  return hub.creatorHubService.listShops().filter((shop) => shop.loginState === 'valid' && !settings.offShops.includes(shop.id))
}

/* ------------------------------------------------------------------ 候选 */

export async function creatorCandidates(input: { settings: AiManagerSettings; now: number; recentKeys: Set<string>; useAi: boolean }): Promise<CreatorCandidate[]> {
  const { settings, now } = input
  if (!settings.areas.creators) return []
  const on = (tool: AiManagerCreatorTool) => settings.permissions[tool] !== 'off'
  const out: CreatorCandidate[] = []
  const m = await mods()
  for (const shop of await managedShops(settings.creators)) {
    const day = shopDayKey(now, shop.region)
    const ledgerRows = new Map((await m.ledger.ledgerService.rowsFor(shop.id).catch(() => [] as LedgerRow[])).map((row) => [row.creatorId, row]))
    const tryAdd = async (tool: AiManagerCreatorTool, build: () => Promise<CreatorCandidate | null> | CreatorCandidate | null) => {
      if (!on(tool)) return
      try {
        const item = await build()
        if (item && !input.recentKeys.has(item.key)) out.push(item)
      } catch (error) {
        console.warn('[ai-manager] creator candidate failed', { tool, shopId: shop.id, error: String((error as Error)?.message || error).slice(0, 160) })
      }
    }
    await tryAdd('creator_samples', () => samplesCandidate(m, shop, day, now, ledgerRows, settings.limits.creator_samples))
    await tryAdd('creator_nudge', () => nudgeCandidate(m, shop, day, now, settings.limits.creator_nudge))
    await tryAdd('creator_spark', () => sparkCandidate(m, shop, day, now, settings.limits.creator_spark))
    await tryAdd('creator_groups', () => groupsCandidate(m, shop, day, settings))
    await tryAdd('creator_invite', () => inviteCandidate(m, shop, day, settings))
    if (input.useAi) await tryAdd('creator_reply', () => replyCandidate(m, shop, day, now, ledgerRows, settings.limits.creator_reply))
  }
  return out
}

function sampleAdvice(row: SampleReviewRow, ledger?: LedgerRow): { advice: AiManagerPerson['advice']; note: string } {
  const level = levelOf(ledger)
  // 拉黑的、C 级的永远不建议通过（就算符合审核规则）
  if (row.reasons.some((item) => item.code === 'blocked')) return { advice: 'reject', note: '拉黑的达人' }
  if ((ledger?.noVideo || 0) >= 2) return { advice: 'reject', note: `寄过 ${ledger?.samplesShipped || 0} 次样品，${ledger?.noVideo || 0} 次没发视频` }
  if (level === 'C') return row.verdict === 'reject' ? { advice: 'reject', note: 'C 级达人，不符合审核规则' } : { advice: 'skip', note: 'C 级达人，留给你看' }
  if (row.verdict === 'approve') return { advice: 'approve', note: '符合你的审核规则' }
  if (row.verdict === 'reject') return { advice: 'reject', note: '不符合你的审核规则' }
  if ((ledger?.gmv || 0) > 0) return { advice: 'approve', note: `以前带过 ${Math.round((ledger?.gmv || 0) / 1000)}K` }
  if (level === 'A' || level === 'B') return { advice: 'approve', note: `${level} 级达人` }
  return { advice: 'skip', note: '没有合作记录，留给你看' }
}

async function samplesCandidate(m: Mods, shop: CreatorHubShop, day: string, now: number, ledger: Map<string, LedgerRow>, limit: number): Promise<CreatorCandidate | null> {
  const page = m.outreach.creatorOutreachService.samplesReview(shop.id)
  const rules = page.rules
  // 平台后台开了自动审核、或者你的规则已经会自己处理的，不再拿来问你
  const handled = (row: SampleReviewRow) => Boolean(rules?.enabled && ((row.verdict === 'approve' && rules.onPass === 'approve') || (row.verdict === 'reject' && rules.onFail === 'reject')))
  const rows = page.rows
    .filter((row) => !row.queued && row.sample.canApprove !== false && !handled(row))
    .sort((a, b) => (a.expireAt && a.expireAt > now ? a.expireAt : Infinity) - (b.expireAt && b.expireAt > now ? b.expireAt : Infinity))
    .slice(0, Math.max(1, limit))
  if (!rows.length) return null
  const people: AiManagerPerson[] = rows.map((row) => {
    const info = ledger.get(row.sample.creatorId)
    const { advice, note } = sampleAdvice(row, info)
    const level = levelOf(info)
    return {
      id: row.sample.applyId,
      handle: row.sample.creatorHandle,
      nickname: row.sample.creatorNickname,
      avatar: row.sample.creatorAvatar,
      sub: `${compact(row.sample.followers)} 粉${level ? ` · ${level} 级` : ''} · ${row.sample.productTitle.slice(0, 24)}`,
      note,
      advice,
    }
  })
  const approve = people.filter((item) => item.advice === 'approve').length
  const reject = people.filter((item) => item.advice === 'reject').length
  if (!approve && !reject) return null
  const currency = regionCurrency(shop.region)
  const cost = rows.reduce((sum, row) => sum + (row.cost || 0), 0)
  const shipped = rows.reduce((sum, row) => sum + (ledger.get(row.sample.creatorId)?.samplesShipped || 0), 0)
  const posted = rows.reduce((sum, row) => sum + Math.min(ledger.get(row.sample.creatorId)?.samplesShipped || 0, ledger.get(row.sample.creatorId)?.videos || 0), 0)
  const firstExpire = Math.min(...rows.map((row) => (row.expireAt && row.expireAt > now ? row.expireAt : Infinity)))
  const items: SampleReviewItemInput[] = rows.flatMap((row, index): SampleReviewItemInput[] => {
    const advice = people[index]!.advice
    return advice === 'approve' ? [{ applyId: row.sample.applyId, action: 'approve' as const }] : advice === 'reject' ? [{ applyId: row.sample.applyId, action: 'reject' as const, reason: 1 as const }] : []
  })
  return {
    key: `creators:samples:${shop.id}:${day}`,
    tool: 'creator_samples',
    area: 'creators',
    title: `${rows.length} 个样品申请要你看一眼`,
    reason: `建议通过 ${approve} 个、拒绝 ${reject} 个${rows.length - approve - reject ? `，${rows.length - approve - reject} 个没把握留给你` : ''}`,
    guard: '拉黑的、C 级的不会建议通过',
    undoable: false,
    route: `${ROUTE}?tab=samples`,
    priority: 1,
    payload: { type: 'creator', op: 'samples', shopId: shop.id, items },
    people,
    shopName: shop.name,
    size: items.length,
    evidence: {
      metrics: [
        { label: '样品成本', value: cost ? money(cost, currency) : '没填成本' },
        { label: '以前履约', value: shipped ? `${posted} / ${shipped}` : '没寄过' },
        ...(Number.isFinite(firstExpire) ? [{ label: '最早到期', value: `${Math.max(1, Math.round((firstExpire - now) / HOUR))} 小时`, tone: firstExpire - now < DAY ? 'bad' as const : undefined }] : []),
      ],
      confidence: approve + reject === rows.length ? 3 : 2,
      cost: `通过 ${approve} · 拒绝 ${reject}`,
    },
  }
}

async function nudgeCandidate(m: Mods, shop: CreatorHubShop, day: string, now: number, limit: number): Promise<CreatorCandidate | null> {
  const page = m.outreach.creatorOutreachService.samplesShip(shop.id)
  // 你已经开了自动催视频，就交给它
  if (page.nudge?.enabled) return null
  const rows = page.rows
    .filter((row) => (row.sample.stage === 'awaiting_content' || row.overdue) && row.arrivedAt && now - row.arrivedAt > 7 * DAY && row.nudges < 2 && (!row.lastNudgeAt || now - row.lastNudgeAt > 3 * DAY))
    .sort((a, b) => (a.arrivedAt || 0) - (b.arrivedAt || 0))
  // 同一个人只催一次（她有好几个样品也只发一条）
  const seen = new Set<string>()
  const picked = rows.filter((row) => (seen.has(row.sample.creatorId) ? false : (seen.add(row.sample.creatorId), true))).slice(0, Math.max(1, limit))
  if (!picked.length) return null
  const currency = regionCurrency(shop.region)
  const cost = picked.reduce((sum, row) => sum + (row.sample.costOverride || row.sample.skuPrice || 0), 0)
  return {
    key: `creators:nudge:${shop.id}:${day}`,
    tool: 'creator_nudge',
    area: 'creators',
    title: `催 ${picked.length} 位达人发视频`,
    reason: '样品到货超过 7 天还没发视频；按「内置催视频 1」的话发私信，各填上她们申请的商品',
    guard: '同一个人 3 天内不重复催，最多催 2 次',
    undoable: false,
    route: `${ROUTE}?tab=samples`,
    priority: 3,
    payload: { type: 'creator', op: 'nudge', shopId: shop.id, applyIds: picked.map((row) => row.sample.applyId) },
    people: picked.map((row) => ({ id: row.sample.applyId, handle: row.sample.creatorHandle, nickname: row.sample.creatorNickname, avatar: row.sample.creatorAvatar, sub: row.sample.productTitle.slice(0, 30), note: `到货 ${Math.round((now - (row.arrivedAt || now)) / DAY)} 天${row.nudges ? ` · 催过 ${row.nudges} 次` : ''}` })),
    shopName: shop.name,
    size: picked.length,
    evidence: {
      metrics: [
        { label: '这批样品', value: cost ? money(cost, currency) : `${picked.length} 份` },
        { label: '超期没发', value: `${picked.filter((row) => row.overdue).length} 人`, tone: picked.some((row) => row.overdue) ? 'bad' : undefined },
      ],
      confidence: 3,
      cost: `${picked.length} 条私信`,
    },
  }
}

async function sparkCandidate(m: Mods, shop: CreatorHubShop, day: string, now: number, limit: number): Promise<CreatorCandidate | null> {
  const worth = new Set(m.ledger.ledgerService.worth(shop.id))
  if (!worth.size) return null
  const asked = new Set(m.ledger.ledgerService.sparkList(shop.id).map((item) => item.videoId))
  const marks = new Map(m.outreachRepo.outreachRepo.marks(shop.id).map((mark) => [mark.creatorId, mark]))
  const seen = new Set<string>()
  const videos = m.repo.creatorHubRepo.listVideos(shop.id)
    .filter((video) => worth.has(video.id) && !asked.has(video.id) && /^\d+$/.test(video.creatorId))
    // 7 天内私信过的人先不打扰
    .filter((video) => !(marks.get(video.creatorId)?.messagedAt && now - (marks.get(video.creatorId)!.messagedAt || 0) < 7 * DAY))
    .sort((a, b) => b.gmv - a.gmv)
    .filter((video) => (seen.has(video.creatorId) ? false : (seen.add(video.creatorId), true)))
    .slice(0, Math.max(1, limit))
  if (!videos.length) return null
  const currency = regionCurrency(shop.region)
  const gmv = videos.reduce((sum, video) => sum + video.gmv, 0)
  const finish = videos.reduce((sum, video) => sum + (video.finishRate || 0), 0) / videos.length
  return {
    key: `creators:spark:${shop.id}:${videos.map((video) => video.id.split(':').pop()).sort().join(',')}`,
    tool: 'creator_spark',
    area: 'creators',
    title: `向 ${videos.length} 位达人要授权码`,
    reason: `这 ${videos.length} 条视频近 30 天成交排前 10% 或完播率高，拿到码就能直接投`,
    guard: '7 天内私信过的人先不打扰；同一条视频只要一次',
    undoable: false,
    route: `${ROUTE}?tab=videos`,
    priority: 5,
    payload: { type: 'creator', op: 'spark', shopId: shop.id, videos: videos.map((video) => ({ videoId: video.id, creatorId: video.creatorId, handle: video.creatorHandle, nickname: video.creatorNickname, avatar: video.creatorAvatar })) },
    people: videos.map((video) => ({ id: video.id, handle: video.creatorHandle, nickname: video.creatorNickname, avatar: video.creatorAvatar, sub: (video.title || '').slice(0, 30), note: `成交 ${money(video.gmv, currency)}` })),
    shopName: shop.name,
    size: videos.length,
    evidence: {
      metrics: [
        { label: '视频成交', value: money(gmv, currency), tone: 'good' },
        { label: '平均完播率', value: `${(finish * 100).toFixed(1)}%` },
      ],
      confidence: 3,
      cost: `${videos.length} 条私信`,
    },
  }
}

async function groupsCandidate(m: Mods, shop: CreatorHubShop, day: string, settings: AiManagerSettings): Promise<CreatorCandidate | null> {
  const svc = m.outreach.creatorOutreachService
  const summary = svc.groupsSummary(shop.id)
  if (!summary.syncedAt) return null
  if (summary.stale > 0) {
    const preview = svc.groupsPreview({ shopId: shop.id, op: 'clean', scope: { staleOnly: true }, options: { strategy: 'cleanKeep', minDays: 14 } })
    if (!preview.remove) return null
    return {
      key: `creators:clean:${shop.id}:${day}`,
      tool: 'creator_groups',
      area: 'creators',
      title: `清理 ${preview.groups} 个邀约组里 14 天没接受的人`,
      reason: `删掉约 ${preview.remove} 个没反应的人，组留着、明天再按模板补人（接受过、申请过样品、发过视频的不删）`,
      guard: '接受过、申请过样品、发过视频的永远不删；建了不到 14 天的组不动',
      undoable: true,
      route: `${ROUTE}?tab=outreach`,
      priority: 6,
      payload: { type: 'creator', op: 'clean', shopId: shop.id },
      shopName: shop.name,
      size: preview.remove,
      evidence: {
        metrics: [
          { label: '涉及邀约组', value: `${preview.groups} 个` },
          { label: '删掉', value: `约 ${preview.remove} 人` },
        ],
        confidence: 3,
        cost: '删掉的人能再加回',
      },
    }
  }
  if (!settings.creators.template || !summary.notFull) return null
  const fill = svc.fillPlan({ shopId: shop.id, groupIds: [], creators: [] })
  const count = Math.min(fill.room, settings.limits.creator_groups)
  if (count < 10) return null
  return {
    key: `creators:fill:${shop.id}:${day}`,
    tool: 'creator_groups',
    area: 'creators',
    title: `往 ${fill.groups.length} 个没满的邀约组里补 ${count} 人`,
    reason: `按你的模板「${settings.creators.template.name}」从达人广场挑人，只往已有的组里加（不建新邀约、不占新邀约额度）`,
    guard: '按「不发给」规则排除联系过、拉黑的人',
    undoable: false,
    route: `${ROUTE}?tab=outreach`,
    priority: 7,
    payload: { type: 'creator', op: 'fill', shopId: shop.id, groupIds: fill.groups.map((group) => group.id), count },
    shopName: shop.name,
    size: count,
    evidence: { metrics: [{ label: '空位', value: `${fill.room} 个` }, { label: '挑人模板', value: settings.creators.template.name }], confidence: 2, cost: `往旧组里加 ${count} 人` },
  }
}

async function inviteCandidate(m: Mods, shop: CreatorHubShop, day: string, settings: AiManagerSettings): Promise<CreatorCandidate | null> {
  const template = settings.creators.template
  if (!template) return null
  const quota = m.hub.cachedPlatformQuota(shop.id)
  if (quota && (!quota.invite.canInvite || quota.invite.groupsLeft === 0)) return null
  const count = Math.max(1, settings.limits.creator_invite)
  return {
    key: `creators:invite:${shop.id}:${day}`,
    tool: 'creator_invite',
    area: 'creators',
    title: `给 ${count} 位新达人发邀约`,
    reason: `按你的模板「${template.name}」从达人广场挑，已排除联系过和拉黑的；带近 7 天卖得最好的 ${settings.creators.productCount} 个商品，佣金 ${settings.creators.commission}%`,
    guard: '按「不发给」规则排除；不超过平台额度和你给的每天上限',
    undoable: false,
    route: `${ROUTE}?tab=outreach`,
    priority: 4,
    payload: { type: 'creator', op: 'invite', shopId: shop.id, count },
    shopName: shop.name,
    size: count,
    evidence: {
      metrics: [
        { label: '商品 · 佣金', value: `${settings.creators.productCount} 个 · ${settings.creators.commission}%` },
        ...(quota && quota.invite.groupsLimit > 0 ? [{ label: '邀约额度', value: `用 1 · 剩 ${quota.invite.groupsLeft}` }] : []),
      ],
      confidence: 2,
      cost: `发出去不能撤回`,
    },
  }
}

async function replyCandidate(m: Mods, shop: CreatorHubShop, day: string, now: number, ledger: Map<string, LedgerRow>, limit: number): Promise<CreatorCandidate | null> {
  const inbox = m.inbox.inboxService
  if (inbox.autoSettings(shop.id).enabled) return null
  const waiting = waitingConversations(m, shop.id, now).slice(0, Math.min(10, Math.max(1, limit)))
  if (!waiting.length) return null
  const chats: AiManagerChatReply[] = []
  for (const row of waiting) {
    try {
      const suggestion = await inbox.suggest({ shopId: shop.id, conversationId: row.conversationId })
      chats.push({ id: row.conversationId, handle: row.handle, avatar: row.avatar, them: row.lastText.slice(0, 300), themZh: row.lastZh, reply: suggestion.text, replyZh: suggestion.zh, at: row.creatorAt || row.lastAt })
    } catch (error) {
      // AI 用不了（没额度、没登录）就不提这件事
      if (!chats.length) throw error
      break
    }
  }
  if (!chats.length) return null
  const oldest = Math.min(...chats.map((item) => item.at))
  return {
    key: `creators:reply:${shop.id}:${chats.map((item) => `${item.id}@${item.at}`).join(',')}`,
    tool: 'creator_reply',
    area: 'creators',
    title: `回复 ${chats.length} 位达人的新消息`,
    reason: '店长按聊天记录写好了回复，你看过再发（可以改字）',
    guard: '不编价格、佣金和承诺；同意前可以改',
    undoable: false,
    route: `${ROUTE}?tab=outreach`,
    priority: 2,
    payload: { type: 'creator', op: 'reply', shopId: shop.id, replies: chats.map((item) => ({ conversationId: item.id, text: item.reply, zh: item.replyZh })) },
    chats,
    people: chats.map((item) => {
      const conv = waiting.find((row) => row.conversationId === item.id)
      const info = conv ? ledger.get(conv.creatorId) : undefined
      return { id: item.id, handle: item.handle, avatar: item.avatar, sub: levelOf(info) ? `${levelOf(info)} 级` : undefined }
    }),
    shopName: shop.name,
    size: chats.length,
    evidence: { metrics: [{ label: '最早一条', value: `${Math.max(1, Math.round((now - oldest) / HOUR))} 小时前`, tone: now - oldest > DAY ? 'bad' : undefined }], confidence: 2, cost: `${chats.length} 条回复` },
  }
}

function waitingConversations(m: Mods, shopId: string, now: number) {
  return m.outreachRepo.inboxRepo.conversations(shopId, 500)
    .filter((row) => !row.archived && row.unreply && !row.lastFromMe && row.lastText && !/^\[[^\]]*\]$/.test(row.lastText) && now - (row.creatorAt || row.lastAt) < 3 * DAY)
    .sort((a, b) => (a.creatorAt || a.lastAt) - (b.creatorAt || b.lastAt))
}

const compact = (value: number) => (value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : String(Math.round(value || 0)))

/* ------------------------------------------------------------------ 执行 */

export type CreatorExecResult = { result: string; route?: string; size: number; background?: () => Promise<string> }

/** 同意之后做：建达人中心的后台任务。发邀约 / 补满要先挑人，交给 background 在后台做完 */
export async function executeCreator(payload: CreatorPayload, options: AiManagerApproveOptions = {}, settings?: AiManagerCreatorSettings): Promise<CreatorExecResult> {
  const m = await mods()
  const svc = m.outreach.creatorOutreachService
  const exclude = new Set(options.exclude || [])
  const taskRoute = `${ROUTE}?tab=outreach`
  const name = (label: string) => `AI 店长 · ${label} ${new Date().toISOString().slice(5, 10)}`
  switch (payload.op) {
    case 'samples': {
      const items = payload.items.filter((item) => !exclude.has(item.applyId))
      if (!items.length) throw new Error('都去掉了，没有要处理的申请')
      svc.samplesStart({ shopId: payload.shopId, items, name: name('审样品') })
      return { result: `已交给达人中心：通过 ${items.filter((item) => item.action === 'approve').length} 个、拒绝 ${items.filter((item) => item.action === 'reject').length} 个，处理完会核对平台状态`, route: taskRoute, size: items.length }
    }
    case 'nudge': {
      const ids = payload.applyIds.filter((id) => !exclude.has(id))
      if (!ids.length) throw new Error('都去掉了，没有要催的人')
      svc.samplesNudge({ shopId: payload.shopId, applyIds: ids })
      return { result: `已建催视频私信任务（${ids.length} 人），在「邀约与消息 → 任务」看进度`, route: taskRoute, size: ids.length }
    }
    case 'spark': {
      const videos = payload.videos.filter((video) => !exclude.has(video.videoId))
      if (!videos.length) throw new Error('都去掉了，没有要发的')
      const shop = m.hub.creatorHubService.listShops().find((item) => item.id === payload.shopId)
      const creators: OutreachCreator[] = videos.map((video) => ({ creatorId: video.creatorId, handle: video.handle, nickname: video.nickname, avatar: video.avatar }))
      svc.create({ shopId: payload.shopId, kind: 'message', creators, name: name('要授权码'), message: sparkMessageFor(shop?.region) })
      m.ledger.ledgerService.sparkRequested({ shopId: payload.shopId, videos: videos.map((video) => ({ videoId: video.videoId, creatorId: video.creatorId })) })
      return { result: `已建要授权码私信任务（${videos.length} 人）；达人回码后收件箱会自动认出来`, route: `${ROUTE}?tab=videos`, size: videos.length }
    }
    case 'reply': {
      const replies = payload.replies.filter((item) => !exclude.has(item.conversationId))
      if (!replies.length) throw new Error('都去掉了，没有要发的回复')
      let sent = 0
      const errors: string[] = []
      for (const item of replies) {
        const edited = options.texts?.[item.conversationId]?.trim()
        try {
          await m.inbox.inboxService.send({ shopId: payload.shopId, conversationId: item.conversationId, text: edited || item.text, zh: edited ? undefined : item.zh })
          sent += 1
        } catch (error) {
          errors.push(String((error as Error)?.message || error).slice(0, 80))
          if (/VERIFY|LOGIN_EXPIRED/.test(errors[errors.length - 1]!)) break
        }
      }
      if (!sent) throw new Error(errors[0] || '一条也没发出去')
      return { result: `已回复 ${sent} 条${errors.length ? `，${errors.length} 条没发出去（${errors[0]}）` : ''}`, route: taskRoute, size: sent }
    }
    case 'clean': {
      svc.groupsStart({ shopId: payload.shopId, op: 'clean', scope: { staleOnly: true }, options: { strategy: 'cleanKeep', minDays: 14 }, name: name('清理') })
      return { result: '已建清理任务：删掉 14 天没接受的人，组留着；在「邀约与消息 → 任务」看进度', route: taskRoute, size: 0 }
    }
    case 'fill':
    case 'invite': {
      const template = settings?.template
      if (!template) throw new Error('还没选挑人用的筛选模板：去 AI 店长「设置 → 达人」选一个')
      const count = payload.count
      return {
        result: '正在按模板从达人广场挑人（几分钟），挑好自动发',
        route: taskRoute,
        size: count,
        background: async () => {
          const creators = await pickCreators(m, payload.shopId, template, count)
          if (!creators.length) throw new Error('按模板没挑到能发的人（都联系过或被排除了）')
          if (payload.op === 'fill') {
            svc.fillStart({ shopId: payload.shopId, groupIds: payload.groupIds, creators, name: name('补满') })
            return `挑到 ${creators.length} 人，已建补满任务（往已有的组里加）`
          }
          const products = await inviteProducts(m, payload.shopId, settings!)
          if (!products.length) throw new Error('这个店没有在售商品可以带')
          svc.create({
            shopId: payload.shopId,
            kind: 'invite',
            creators,
            name: name('邀约'),
            message: settings!.message || DEFAULT_INVITE_MESSAGE,
            products,
            endAt: Date.now() + 30 * DAY,
            freeSample: settings!.freeSample,
          })
          return `挑到 ${creators.length} 人，已建邀约任务（${products.length} 个商品，佣金 ${settings!.commission}%）`
        },
      }
    }
  }
}

/** 按模板在达人广场挑人（和选达人页「快速选前 N 个」同一个后台任务） */
async function pickCreators(m: Mods, shopId: string, template: NonNullable<AiManagerCreatorSettings['template']>, count: number): Promise<OutreachCreator[]> {
  const hub = m.hub.creatorHubService
  const busy = hub.marketPickProgress(shopId)
  if (busy?.status === 'running') throw new Error('这个店正在挑人（选达人页的快速选），等它好了再试')
  hub.marketPickStart({ query: { ...(template.query as Partial<CreatorHubMarketQuery>), shopId } as CreatorHubMarketQuery, rules: template.rules as never, count })
  const started = Date.now()
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    const progress = hub.marketPickProgress(shopId)
    if (!progress || progress.status === 'failed') throw new Error(`挑人没成功${(progress as { error?: string } | null)?.error ? `：${(progress as { error?: string }).error}` : ''}`)
    if (progress.status === 'done' || progress.status === 'stopped') break
    if (Date.now() - started > 30 * 60_000) { hub.marketPickStop(shopId); break }
  }
  return hub.marketPickResult(shopId).slice(0, count).map((row) => ({ creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar }))
}

async function inviteProducts(m: Mods, shopId: string, settings: AiManagerCreatorSettings): Promise<OutreachProduct[]> {
  const list = await m.outreach.creatorOutreachService.products({ shopId })
  const rows = [...list.rows].sort((a, b) => (b.sold || 0) - (a.sold || 0)).slice(0, settings.productCount)
  if (rows.length) return rows.map((row) => ({ productId: row.productId, title: row.title, thumb: row.thumb, price: row.price, currency: row.currency, commission: settings.commission }))
  return list.last.slice(0, settings.productCount).map((item) => ({ ...item, commission: settings.commission }))
}

/* ------------------------------------------------------------------ 每天自动同步 */

const syncedDay = new Map<string, string>()

/** 每分钟调一次：到了店铺当地的同步时间、今天还没同步过，就同步这个店（一次只同步一个店） */
export async function creatorSyncTick(settings: AiManagerSettings, now = Date.now()) {
  if (!settings.enabled || !settings.areas.creators || !settings.creators.autoSync) return null
  const m = await mods()
  for (const shop of await managedShops(settings.creators)) {
    const day = shopDayKey(now, shop.region)
    const localHour = new Date(now + regionOffset(shop.region) * HOUR).getUTCHours()
    if (localHour < settings.creators.syncHour) continue
    if (syncedDay.get(shop.id) === day) continue
    // 今天（当地）已经手动同步过就不再同步
    if (shop.lastSyncAt && shop.lastSyncAt >= shopDayStart(now, shop.region) + settings.creators.syncHour * HOUR) { syncedDay.set(shop.id, day); continue }
    syncedDay.set(shop.id, day)
    try {
      await m.hub.creatorHubService.syncShop(shop.id)
      void m.hub.creatorHubService.platformQuota(shop.id, true).catch(() => undefined)
      return { shopId: shop.id, ok: true as const }
    } catch (error) {
      return { shopId: shop.id, ok: false as const, error: String((error as Error)?.message || error).slice(0, 160) }
    }
  }
  return null
}

/* ------------------------------------------------------------------ 达人日报 */

export async function creatorReport(input: { settings: AiManagerSettings; now: number; pendingKeys: Array<{ key: string; title: string; reason: string }> }): Promise<AiManagerCreatorReport | undefined> {
  const m = await mods()
  const shops = m.hub.creatorHubService.listShops()
  if (!shops.length) return undefined
  const out: AiManagerCreatorShop[] = []
  for (const shop of shops) {
    try {
      out.push(await shopReport(m, shop, input))
    } catch (error) {
      console.warn('[ai-manager] creator report failed', { shopId: shop.id, error: String((error as Error)?.message || error).slice(0, 160) })
    }
  }
  return out.length ? { at: input.now, shops: out } : undefined
}

async function shopReport(m: Mods, shop: CreatorHubShop, input: { settings: AiManagerSettings; now: number; pendingKeys: Array<{ key: string; title: string; reason: string }> }): Promise<AiManagerCreatorShop> {
  const { now, settings } = input
  const currency = regionCurrency(shop.region)
  const today = shopDayStart(now, shop.region)
  const from = today - DAY
  const prevFrom = today - 2 * DAY
  const orders = m.repo.creatorHubRepo.listOrders(shop.id)
  let gmv = 0
  let prevGmv = 0
  const orderIds = new Set<string>()
  const firstAt = new Map<string, number>()
  const yesterdayBy = new Map<string, { gmv: number; handle: string; nickname: string }>()
  for (const order of orders) {
    const first = firstAt.get(order.creatorId)
    if (first == null || order.createdAt < first) firstAt.set(order.creatorId, order.createdAt)
    const amount = netAmount(order)
    if (order.createdAt >= from && order.createdAt < today) {
      gmv += amount
      orderIds.add(order.orderId)
      const acc = yesterdayBy.get(order.creatorId) || { gmv: 0, handle: order.creatorHandle, nickname: order.creatorNickname }
      acc.gmv += amount
      yesterdayBy.set(order.creatorId, acc)
    } else if (order.createdAt >= prevFrom && order.createdAt < from) prevGmv += amount
  }
  const ledger = new Map((await m.ledger.ledgerService.rowsFor(shop.id).catch(() => [] as LedgerRow[])).map((row) => [row.creatorId, row]))
  const monthStart = (() => { const d = new Date(today + regionOffset(shop.region) * HOUR); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - regionOffset(shop.region) * HOUR })()
  const newSellers = [...yesterdayBy.entries()]
    .filter(([id]) => (firstAt.get(id) || 0) >= from)
    .sort((a, b) => b[1].gmv - a[1].gmv)
    .slice(0, 5)
    .map(([id, item]) => {
      const row = ledger.get(id)
      return { handle: item.handle, nickname: item.nickname, avatar: row?.avatar, followers: row?.followers || 0, gmv: item.gmv, note: row?.samplesShipped ? 'sample' as const : row?.invitedAt ? 'first' as const : 'self' as const }
    })
  const monthSellers = [...firstAt.values()].filter((at) => at >= monthStart).length

  const review = m.outreach.creatorOutreachService.samplesReview(shop.id)
  const ship = m.outreach.creatorOutreachService.samplesShip(shop.id)
  const rules = review.rules
  const needLook = review.rows.filter((row) => !row.queued && !(rules?.enabled && ((row.verdict === 'approve' && rules.onPass === 'approve') || (row.verdict === 'reject' && rules.onFail === 'reject')))).length
  const overdue = new Set(ship.rows.filter((row) => row.overdue).map((row) => row.sample.creatorId)).size
  const nudgeToday = new Set(ship.rows.filter((row) => (row.sample.stage === 'awaiting_content' || row.overdue) && row.arrivedAt && now - row.arrivedAt > 7 * DAY && row.nudges < 2 && (!row.lastNudgeAt || now - row.lastNudgeAt > 3 * DAY)).map((row) => row.sample.creatorId)).size
  const convs = m.outreachRepo.inboxRepo.conversations(shop.id, 1000).filter((row) => !row.archived)
  const replies = convs.filter((row) => row.creatorAt && row.creatorAt >= from && row.creatorAt < today).length
  const waiting = waitingConversations(m, shop.id, now)
  const quotaRaw = m.hub.cachedPlatformQuota(shop.id)
  const quota = quotaRaw && quotaRaw.invite.groupsLimit > 0 ? { used: quotaRaw.invite.groupsUsed, limit: quotaRaw.invite.groupsLimit } : undefined
  const off = settings.creators.offShops.includes(shop.id)
  const sync: AiManagerCreatorShop['sync'] = off
    ? { at: shop.lastSyncAt, state: 'off' }
    : shop.loginState === 'expired' ? { at: shop.lastSyncAt, state: 'expired' }
      : shop.lastSyncError ? { at: shop.lastSyncAt, state: 'failed', error: shop.lastSyncError.slice(0, 120) }
        : shop.lastSyncAt ? { at: shop.lastSyncAt, state: 'ok' } : { state: 'never' }

  const samples: AiManagerSampleItem[] = review.rows.filter((row) => !row.queued).slice(0, 30).map((row) => {
    const info = ledger.get(row.sample.creatorId)
    const { advice, note } = sampleAdvice(row, info)
    return {
      applyId: row.sample.applyId,
      creatorId: row.sample.creatorId,
      handle: row.sample.creatorHandle,
      nickname: row.sample.creatorNickname,
      avatar: row.sample.creatorAvatar,
      followers: row.sample.followers,
      level: levelOf(info),
      productTitle: row.sample.productTitle,
      productImage: row.sample.skuImage,
      cost: row.cost,
      appliedAt: row.sample.createdAt,
      expireAt: row.expireAt,
      shipped: info?.samplesShipped || 0,
      videos: info?.videos || 0,
      gmv: info?.gmv || 0,
      verdict: advice === 'approve' ? 'approve' : advice === 'reject' ? 'reject' : 'review',
      why: note,
    }
  })
  const inbox: AiManagerInboxItem[] = waiting.slice(-20).reverse().map((row) => {
    const info = ledger.get(row.creatorId)
    return { conversationId: row.conversationId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, level: levelOf(info), gmv: info?.gmv || 0, lastText: row.lastText.slice(0, 300), lastZh: row.lastZh, lastAt: row.creatorAt || row.lastAt }
  })

  // 店长说：程序按数字拼一段话
  const parts: string[] = []
  const change = prevGmv ? Math.round(((gmv - prevGmv) / prevGmv) * 100) : null
  parts.push(gmv ? `昨天达人带来成交 ${money(gmv, currency)}${change != null ? `，比前天${change >= 0 ? '多' : '少'} ${Math.abs(change)}%` : ''}。` : '昨天达人没有带来成交。')
  const top = [...yesterdayBy.values()].sort((a, b) => b.gmv - a.gmv)[0]
  if (top && gmv && top.gmv / gmv >= 0.3) parts.push(`主要靠 @${top.handle}（${money(top.gmv, currency)}）。`)
  if (newSellers.length) parts.push(`新出单的达人 ${newSellers.length} 位。`)
  if (needLook) parts.push(`${needLook} 个样品申请等你看${review.counts.expiring ? `，${review.counts.expiring} 个快到期了` : ''}。`)
  if (overdue) parts.push(`${overdue} 人样品超期没发视频${nudgeToday ? `，今天可以催 ${nudgeToday} 人` : ''}。`)
  if (waiting.length) parts.push(`${waiting.length} 条达人消息还没回。`)
  const todo = input.pendingKeys
    .filter((item) => item.key.includes(`:${shop.id}`))
    .slice(0, 3)
    .map((item) => ({ text: item.title, sub: item.reason.slice(0, 60), proposalKey: item.key }))

  return {
    shopId: shop.id,
    shopName: shop.name,
    currency,
    day: shopDayKey(from, shop.region),
    gmv,
    prevGmv,
    orders: orderIds.size,
    newSellers,
    monthSellers,
    pendingSamples: review.rows.length,
    needLook,
    overdue,
    nudgeToday,
    replies,
    repliesWaiting: waiting.length,
    quota,
    sync,
    summary: parts.join(''),
    todo,
    samples,
    inbox,
  }
}

/** 达人日报推飞书的文字（一店一段） */
export function creatorReportText(report: AiManagerCreatorReport) {
  return report.shops.map((shop) => [
    `${shop.shopName} 昨天达人成交 ${money(shop.gmv, shop.currency)}${shop.prevGmv ? `（${shop.gmv >= shop.prevGmv ? '+' : ''}${Math.round(((shop.gmv - shop.prevGmv) / shop.prevGmv) * 100)}%）` : ''}`,
    `· 新出单达人 ${shop.newSellers.length} 位`,
    `· 待审样品 ${shop.pendingSamples} 份${shop.needLook ? `，${shop.needLook} 份要你看` : ''}`,
    `· ${shop.overdue} 人超期没发视频${shop.nudgeToday ? `，今天可以催 ${shop.nudgeToday} 人` : ''}`,
    `· ${shop.repliesWaiting} 条消息没回`,
  ].join('\n')).join('\n\n')
}

/** 手机 / 网页电脑不在线时排队的审样品、回消息：电脑上线后执行 */
export async function applyCreatorDecision(decision: { kind: 'creatorSample'; shopId: string; applyId: string; action: 'approve' | 'reject' } | { kind: 'creatorReply'; shopId: string; conversationId: string; text: string; zh?: string }) {
  const m = await mods()
  if (decision.kind === 'creatorSample') {
    m.outreach.creatorOutreachService.samplesStart({ shopId: decision.shopId, items: [{ applyId: decision.applyId, action: decision.action, reason: decision.action === 'reject' ? 1 : undefined }], name: '手机上审样品' })
    return
  }
  await m.inbox.inboxService.send({ shopId: decision.shopId, conversationId: decision.conversationId, text: decision.text, zh: decision.zh })
}
