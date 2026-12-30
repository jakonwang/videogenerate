/**
 * AI 店长 · 达人（第六期）：把达人中心每天该做的事收成候选、批准后交给达人中心去做，再写一份达人日报。
 *
 * - 候选全部由程序按数据算（不花点数）；只有「回消息」要让 AI 写回复（用收件箱同一个建议回复）
 * - 执行都是交给达人中心建后台任务（审样品、私信、邀约、清理邀约组），和你在达人中心里点一样：
 *   守平台额度、每天上限、碰到滑块就停下等你自己拖
 * - 发邀约、补满要先去达人广场按模板挑人（几分钟），在后台做，做完把结果写回「做过的事」
 */
import { INBOX_TEXT_MAX, replyNeedsOwner, unansweredTexts } from '../../../shared/creatorInbox'
import { aiManagerDayKey } from '../../../shared/aiManager'
import type {
  AiManagerAction,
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
import { CREATOR_HUB_SYNC_STAGES, type CreatorHubAutoSync, type CreatorHubShop } from '../../../shared/creatorHub'
import { regionCurrency } from '../../../shared/displayCurrency'
import { DEFAULT_INVITE_MESSAGE, regionOffset, type OutreachCreator, type OutreachProduct } from '../../../shared/creatorOutreach'
import { sparkMessageFor, type LedgerRow } from '../../../shared/creatorLedger'
import { OWNER_REPLY_GUARD } from '../../../shared/managerBulk'
import { DEFAULT_SAMPLE_NUDGE, nudgeReady, waitingVideo, type SampleReviewItemInput, type SampleReviewRow } from '../../../shared/creatorSamples'
import { similarQuery, type CreatorHubMarketQuery } from '../../../shared/creatorHubFind'
import { storeProductId } from '../../../shared/shopPlatform'
import { COMEBACK_MIN_ORDERS, ownHandlesOf, pickComeback, plainTitle, productKind, type ComebackPick, type SellerContactInput } from './comeback'
import { NEW_STYLE_DAYS, pickNewStyle, pickTryNew, styleName } from './newStyle'
import type { CreatorPickKind } from '../../../shared/aiManagerCaps'
import { agreedToFilm, replyTimeline } from '../../../shared/creatorReply'
import { plainProblem } from '../../../shared/managerProblem'
import { fillMessage, messageProblem, shortProductName } from '../../../shared/creatorOutreach'
import { creatorEffect, EFFECT_DAYS } from './creatorEffect'
import { filmGuide, guideNote, referenceBook, type FilmGuide, type ReferenceBook } from './filmGuide'
import { type Refusals } from './creatorRefused'
import { followerBand, rankScout, SCOUT_KIND_ZH, SCOUT_LIST, SCOUT_LIST_MIN, scoutFound, scoutTargets, scoutTick, type ScoutAvoid, type ScoutRow, type ScoutTarget } from './newKindScout'
import { classifyReply, kindOf, ownerReplyTitle, riskOf, type CreatorAction, type CreatorCheck, type SplitContext } from './creatorGuard'

const DAY = 86_400_000
const HOUR = 3_600_000
/** 大段计算之间让出一下，界面不卡 */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

export type CreatorPayload =
  | { type: 'creator'; op: 'samples'; shopId: string; items: SampleReviewItemInput[] }
  | { type: 'creator'; op: 'nudge'; shopId: string; applyIds: string[]; /** 每份样品是哪位达人的 */ creators?: Record<string, string>; /** 每份样品各写一句（带好片参考），没写就用催视频第一句 */ texts?: Record<string, string>; /** 店长自己发的：只在白天发 */ auto?: true }
  | { type: 'creator'; op: 'spark'; shopId: string; videos: Array<{ videoId: string; creatorId: string; handle: string; nickname: string; avatar?: string }>; auto?: true }
  | { type: 'creator'; op: 'reply'; shopId: string; replies: Array<{ conversationId: string; text: string; zh?: string; /** 看的是他哪一刻的消息：之后又说了话就不发 */ seenAt?: number }>; /** 店长自己回的：发之前按平台上刚读到的聊天再判一遍 */ auto?: true }
  | { type: 'creator'; op: 'comeback'; shopId: string; creators: Array<Pick<ComebackPick, 'creatorId' | 'handle' | 'nickname' | 'avatar' | 'text'>>; /** 私信任务叫什么，没写就是「请达人再拍」 */ task?: string; /** 店长自己发的：只在白天发 */ auto?: true }
  | { type: 'creator'; op: 'clean'; shopId: string }
  | { type: 'creator'; op: 'fill'; shopId: string; groupIds: string[]; count: number }
  | { type: 'creator'; op: 'invite'; shopId: string; count: number; /** 没选模板时按出单达人算出来的条件：你看到的是哪一份，就按哪一份挑 */ query?: LookalikeQuery; /** 只找会卖这类首饰的 */ goods?: InviteGoods; /** 名单和商品已经定好的（主推款找新人）：不再去广场挑 */ creators?: OutreachCreator[]; products?: OutreachProduct[] }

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
  /** 就算这类事设成自动，也先给你看 */
  forceApprove?: boolean
  /** 这件事有多少人 / 份 / 条：和每天上限比 */
  size: number
  /** 拆「自己做 / 等你批」要看的资料，拆完就去掉（creatorGuard.ts） */
  check?: CreatorCheck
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

export async function creatorCandidates(input: { settings: AiManagerSettings; now: number; recentKeys: Set<string>; useAi: boolean; /** 7 天内点过「不要」的：挑人时就跳过，换别人补上 */ refused?: Refusals }): Promise<CreatorCandidate[]> {
  const { settings, now } = input
  if (!settings.areas.creators) return []
  const on = (tool: AiManagerCreatorTool) => settings.permissions[tool] !== 'off'
  const out: CreatorCandidate[] = []
  const m = await mods()
  const shops = await managedShops(settings.creators)
  // 好片参考：几个店一起找，用到才读
  let bookPromise: Promise<ReferenceBook> | undefined
  const book = () => (bookPromise ??= loadBook(m))
  const targets = on('creator_invite') ? await scoutTargets(shops.map((shop) => shop.id)).catch((error) => { console.warn('[ai-manager] scout targets failed', String(error).slice(0, 160)); return [] as ScoutTarget[] }) : []
  const scoutTaken = new Set<string>()
  const refusedBy = (kind: string, shopId: string) => input.refused?.people(kind, shopId) || new Set<string>()
  for (const shop of shops) {
    const day = shopDayKey(now, shop.region)
    const ledgerRows = new Map((await m.ledger.ledgerService.rowsFor(shop.id).catch(() => [] as LedgerRow[])).map((row) => [row.creatorId, row]))
    const tryAdd = async (tool: AiManagerCreatorTool, build: () => Promise<CreatorCandidate | CreatorCandidate[] | null>) => {
      if (!on(tool)) return
      await breathe()
      try {
        for (const item of [await build()].flat()) if (item && !input.recentKeys.has(item.key)) out.push(item)
      } catch (error) {
        console.warn('[ai-manager] creator candidate failed', { tool, shopId: shop.id, error: String((error as Error)?.message || error).slice(0, 160) })
      }
    }
    await tryAdd('creator_samples', () => samplesCandidate(m, shop, day, now, ledgerRows, settings.limits.creator_samples))
    await tryAdd('creator_nudge', () => nudgeCandidate(m, shop, day, now, settings.limits.creator_nudge, book, refusedBy('nudge', shop.id)))
    // 找老达人、找新人都要看的几张表，用到才读，一个店只读一次
    let contextPromise: Promise<SellerContactInput> | undefined
    const context = () => (contextPromise ??= sellerContext(m, shop, now, ledgerRows))
    const contextFor = (kind: string) => async () => {
      const base = await context()
      const no = refusedBy(kind, shop.id)
      return no.size ? { ...base, excluded: new Set([...base.excluded, ...no]) } : base
    }
    const taken = new Set<string>()
    const perShop = (kind: CreatorPickKind) => Math.min(settings.caps.creators.kinds[kind].perShop, Math.max(1, settings.limits.creator_nudge))
    await tryAdd('creator_nudge', () => comebackCandidate(shop, day, contextFor('comeback'), taken, perShop('comeback')))
    await tryAdd('creator_nudge', () => newStyleCandidate(m, shop, day, contextFor('newstyle'), taken, perShop('newstyle'), book))
    await tryAdd('creator_nudge', () => tryNewCandidate(m, shop, day, contextFor('trynew'), taken, perShop('trynew')))
    await tryAdd('creator_spark', () => sparkCandidate(m, shop, day, now, settings.limits.creator_spark, context))
    await tryAdd('creator_groups', () => groupsCandidate(m, shop, day, settings))
    await tryAdd('creator_invite', () => inviteCandidate(m, shop, day, settings, now, context))
    await tryAdd('creator_invite', () => scoutCandidates(m, shop, day, settings, targets.filter((item) => item.shopId === shop.id && !input.refused?.topic(`creators:scout:${shop.id}:${item.code}`)), contextFor('scout'), scoutTaken))
    if (input.useAi) await tryAdd('creator_reply', async () => replyCandidate(m, shop, now, ledgerRows, settings.limits.creator_reply, guideFinder(m, shop, await book())))
  }
  return out
}

/** 在复投名单里、但按现在的规则不够条件了（成本没填全、算不准的不算） */
const repeatWeak = (row?: Pick<LedgerRow, 'repeatOut'>) => Boolean(row?.repeatOut && row.repeatOut.kind !== 'unsure')

/** 24 小时内到期的最先（不看就作废），其余按出单多少排；不再够复投条件的排后面 */
export function sortSampleRows<T extends { sample: { creatorId: string }; expireAt?: number }>(rows: T[], ledger: Map<string, Pick<LedgerRow, 'orders' | 'gmv30' | 'repeatOut'>>, now: number): T[] {
  const left = (row: T) => (row.expireAt && row.expireAt > now ? row.expireAt - now : Infinity)
  const order = (a: T, b: T) => {
    const [x, y] = [left(a), left(b)]
    if (x <= DAY || y <= DAY) return x === y ? 0 : x - y
    const [p, q] = [ledger.get(a.sample.creatorId), ledger.get(b.sample.creatorId)]
    return Number(repeatWeak(p)) - Number(repeatWeak(q)) || (q?.orders || 0) - (p?.orders || 0) || (q?.gmv30 || 0) - (p?.gmv30 || 0) || (x === y ? 0 : x - y)
  }
  return [...rows].sort(order)
}

export function sampleAdvice(row: Pick<SampleReviewRow, 'reasons' | 'verdict'>, ledger?: LedgerRow): { advice: AiManagerPerson['advice']; note: string } {
  const level = levelOf(ledger)
  // 拉黑的、C 级的永远不建议通过（就算符合审核规则）
  if (row.reasons.some((item) => item.code === 'blocked')) return { advice: 'reject', note: '拉黑的达人' }
  // 审核规则看过他发过几次：发得比漏得多的老达人不在这里拒
  const kept = row.reasons.some((item) => item.code === 'noVideo' && item.posted > item.value)
  // 还在稳定出单的不拒，但欠着视频也不自动再寄，留给你看
  if (ledger?.videoOwed && !kept) return { advice: 'skip', note: `还在稳定出单，但 ${ledger.videoOwed} 份样品没发视频，留给你看` }
  if ((ledger?.noVideo || 0) >= 2 && !kept) return { advice: 'reject', note: `寄过 ${ledger?.samplesShipped || 0} 次样品，${ledger?.noVideo || 0} 次没发视频` }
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
  const rows = sortSampleRows(page.rows.filter((row) => !row.queued && row.sample.canApprove !== false && !handled(row)), ledger, now).slice(0, Math.max(1, limit))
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
  const { sellerInventoryRepo } = await import('../seller-inventory/repo')
  const stock = new Map(sellerInventoryRepo.listPlatformSkus([shop.id]).map((sku) => [`${sku.productId}:${sku.skuId}`, sku.stockAvailable]))
  // 同一个人对同一个商品申请过几次（取消的不算）
  const asked = new Map<string, number>()
  for (const sample of m.repo.creatorHubRepo.listSamples(shop.id)) if (sample.stage !== 'cancelled') asked.set(`${sample.creatorId}:${sample.productId}`, (asked.get(`${sample.creatorId}:${sample.productId}`) || 0) + 1)
  const facts: NonNullable<CreatorCheck['samples']> = Object.fromEntries(rows.map((row, index) => {
    const { sample } = row
    const info = ledger.get(sample.creatorId)
    return [sample.applyId, {
      action: people[index]!.advice === 'approve' ? 'approve' as const : 'reject' as const,
      creatorId: sample.creatorId,
      platformRate: sample.platformFulfillmentRate,
      shipped: info?.samplesShipped || 0,
      posted: info?.videos || 0,
      blocked: Boolean(info?.blocked || info?.blockHint || row.reasons.some((item) => item.code === 'blocked')),
      level: levelOf(info),
      overdue: info?.noVideo || 0,
      stock: stock.get(`${sample.productId}:${sample.skuId}`),
      duplicate: (asked.get(`${sample.creatorId}:${sample.productId}`) || 0) > 1,
      needsLook: row.verdict !== 'approve',
    }]
  }))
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
    check: { samples: facts },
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

/** 近 30 天出单好的视频，按款找得到 */
async function loadBook(m: Mods): Promise<ReferenceBook> {
  const videos = m.repo.creatorHubRepo.listVideos()
  return referenceBook(videos, await productCodesOf([...new Set(videos.flatMap((video) => video.productIds.map((id) => `${video.shopId}:${id}`)))]))
}
/** 「店:商品」→ 款号 */
async function productCodesOf(keys: string[]) {
  const { storeProductsRepo } = await import('../store-products/repo')
  return new Map(storeProductsRepo.get(keys.map((key) => { const at = key.lastIndexOf(':'); return storeProductId('tiktok', key.slice(0, at), key.slice(at + 1)) })).map((item) => [item.productId, item.codes]))
}
/** 请他拍的那条私信里写的是哪款，那款有没有好片可以参考 */
function guideFinder(m: Mods, shop: CreatorHubShop, book: ReferenceBook) {
  const names = new Map<string, string>()
  for (const video of m.repo.creatorHubRepo.listVideos(shop.id)) if (video.productIds.length === 1 && video.productTitles?.[0]) for (const name of [styleName(video.productTitles[0]), shortProductName(plainTitle(video.productTitles[0]))]) if (name.length >= 8) names.set(name, String(video.productIds[0]))
  // 名字长的先对：短名字可能是长名字的一截
  const list = [...names].sort((a, b) => b[0].length - a[0].length)
  return (handle: string, sent: string[]): FilmGuide | null => {
    const last = [...sent].reverse().map((text) => list.find(([name]) => text.includes(name))).find(Boolean)
    const video = last && book.find(last[1], handle)
    return video ? filmGuide(video, shop.region) : null
  }
}

async function nudgeCandidate(m: Mods, shop: CreatorHubShop, day: string, now: number, limit: number, book: () => Promise<ReferenceBook>, refused = new Set<string>()): Promise<CreatorCandidate | null> {
  const page = m.outreach.creatorOutreachService.samplesShip(shop.id)
  // 你已经开了自动催视频，就交给它
  if (page.nudge?.enabled) return null
  const rows = page.rows
    .filter((row) => nudgeReady(row, now) && !refused.has(row.sample.creatorId) && !refused.has(row.sample.applyId))
    .sort((a, b) => (a.arrivedAt || 0) - (b.arrivedAt || 0))
  // 同一个人只催一次（她有好几个样品也只发一条）
  const seen = new Set<string>()
  const picked = rows.filter((row) => (seen.has(row.sample.creatorId) ? false : (seen.add(row.sample.creatorId), true))).slice(0, Math.max(1, limit))
  if (!picked.length) return null
  const currency = regionCurrency(shop.region)
  const cost = picked.reduce((sum, row) => sum + (row.sample.costOverride || row.sample.skuPrice || 0), 0)
  // 这款有人拍得好：告诉他照着哪条拍、怎么拍
  const found = await book().catch(() => null)
  const lines = picked.map((row) => {
    const { sample } = row
    const video = found?.find(sample.productId, sample.creatorHandle)
    const guide = video ? filmGuide(video, shop.region) : null
    const base = fillMessage(page.nudge?.messages[0] || DEFAULT_SAMPLE_NUDGE.messages[0], { name: sample.creatorNickname || sample.creatorHandle, handle: sample.creatorHandle, shop: shop.name, product: sample.productTitle, commission: sample.commissionRate != null ? Math.round(sample.commissionRate * 1000) / 10 : 10 })
    return { row, guide, text: guide ? `${base} ${guide.text}` : base }
  })
  const guided = lines.filter((item) => item.guide).length
  return {
    key: `creators:nudge:${shop.id}:${day}`,
    tool: 'creator_nudge',
    area: 'creators',
    title: `催 ${picked.length} 位达人发视频`,
    reason: '样品到货超过 7 天还没发视频；按「内置催视频 1」的话发私信，各填上她们申请的商品' + (guided ? `；其中 ${guided} 位带上同款好片和怎么拍` : ''),
    guard: '同一个人 3 天内不重复催，最多催 2 次',
    undoable: false,
    route: `${ROUTE}?tab=samples`,
    priority: 3,
    payload: { type: 'creator', op: 'nudge', shopId: shop.id, applyIds: picked.map((row) => row.sample.applyId), creators: Object.fromEntries(picked.map((row) => [row.sample.applyId, row.sample.creatorId])), ...(guided ? { texts: Object.fromEntries(lines.map((item) => [item.row.sample.applyId, item.text])) } : {}) },
    ...(guided ? { chats: lines.map(({ row, guide, text }) => ({ id: row.sample.applyId, handle: row.sample.creatorHandle, avatar: row.sample.creatorAvatar, them: `「${row.sample.productTitle.slice(0, 40)}」到货 ${Math.round((now - (row.arrivedAt || now)) / DAY)} 天还没发视频${guide ? `；${guideNote(guide)}` : ''}`, reply: text, replyZh: guide ? `（催视频）${guide.zh}` : undefined, at: row.arrivedAt || now })) } : {}),
    people: picked.map((row) => ({ id: row.sample.applyId, handle: row.sample.creatorHandle, nickname: row.sample.creatorNickname, avatar: row.sample.creatorAvatar, sub: row.sample.productTitle.slice(0, 30), note: `到货 ${Math.round((now - (row.arrivedAt || now)) / DAY)} 天${row.nudges ? ` · 催过 ${row.nudges} 次` : ''}` })),
    shopName: shop.name,
    size: picked.length,
    check: { creators: Object.fromEntries(picked.map((row) => [row.sample.applyId, row.sample.creatorId])) },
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

/** 找老达人前要看的：谁是自己的号、谁不能打扰。样品、聊天、私信都几个店一起看：一个店刚找过，另一个店就别再打扰 */
async function sellerContext(m: Mods, shop: CreatorHubShop, now: number, ledger: Map<string, LedgerRow>): Promise<SellerContactInput> {
  const videos = m.repo.creatorHubRepo.listVideos()
  const { creatokPublisherRepo } = await import('../tiktok-publisher/repo')
  const posted = new Set((await creatokPublisherRepo.list()).flatMap((task) => (task.tiktokVideoId ? [task.tiktokVideoId] : [])))
  const excluded = new Set<string>()
  for (const row of ledger.values()) if (row.blocked || row.blockHint || levelOf(row) === 'C') excluded.add(row.creatorId)
  // 欠着视频但还在稳定出单的：照样可以请他再拍（样品没到期、在等视频的还是不打扰）
  const selling = new Set([...ledger.values()].filter((row) => row.videoOwed).map((row) => row.creatorId))
  const talking = new Set<string>()
  const marks = new Map<string, { messagedAt?: number; messages: number }>()
  for (const { id } of m.hub.creatorHubService.listShops()) {
    await breathe()
    for (const row of m.outreach.creatorOutreachService.samplesShip(id).rows) if (row.overdue ? !selling.has(row.sample.creatorId) : waitingVideo(row)) excluded.add(row.sample.creatorId)
    for (const row of m.outreachRepo.inboxRepo.conversations(id, 500)) if (now - row.lastAt < 7 * DAY) talking.add(row.creatorId)
    for (const mark of m.outreachRepo.outreachRepo.marks(id)) {
      const old = marks.get(mark.creatorId)
      marks.set(mark.creatorId, { messagedAt: Math.max(old?.messagedAt || 0, mark.messagedAt || 0) || undefined, messages: Math.max(old?.messages || 0, mark.messages) })
    }
  }
  const later = new Set([...ledger.values()].filter(repeatWeak).map((row) => row.creatorId))
  return { shop, videos, now, excluded, later, ownHandles: ownHandlesOf(videos, posted), marks, talking }
}

/** 这个店好几天没同步，看不出谁停更了、谁还在发 */
const syncedLately = (shop: CreatorHubShop, now: number) => Boolean(shop.lastSyncAt && now - shop.lastSyncAt <= 3 * DAY)

type SellerPick = Pick<ComebackPick, 'creatorId' | 'handle' | 'nickname' | 'avatar' | 'followers' | 'orders' | 'gmv' | 'text' | 'zh'>
/** 给老达人的私信：每人一条写好的话。默认先给你看；你在设置里放开了这一类，才由 creatorGuard 拆出自己发的那半 */
function sellerMessages<T extends SellerPick>(input: { shop: CreatorHubShop; picks: T[]; key: string; title: string; reason: string; guard: string; task?: string; note: (item: T) => string; about: (item: T) => string; at: (item: T) => number; metric: NonNullable<AiManagerEvidence['metrics']>[number] }): CreatorCandidate {
  const { shop, picks } = input
  const currency = regionCurrency(shop.region)
  return {
    key: input.key,
    tool: 'creator_nudge',
    area: 'creators',
    title: input.title,
    reason: input.reason,
    guard: input.guard,
    undoable: false,
    route: `${ROUTE}?tab=outreach`,
    priority: 2,
    forceApprove: true,
    payload: { type: 'creator', op: 'comeback', shopId: shop.id, creators: picks.map(({ creatorId, handle, nickname, avatar, text }) => ({ creatorId, handle, nickname, avatar, text })), ...(input.task ? { task: input.task } : {}) },
    people: picks.map((item) => ({ id: item.creatorId, handle: item.handle, nickname: item.nickname, avatar: item.avatar, sub: `${compact(item.followers)} 粉`, note: `${item.orders} 单 · ${input.note(item)}` })),
    chats: picks.map((item) => ({ id: item.creatorId, handle: item.handle, avatar: item.avatar, them: `近 30 天视频带来 ${item.orders} 单、${money(item.gmv, currency)}；${input.about(item)}`, reply: item.text, replyZh: item.zh, at: input.at(item) })),
    shopName: shop.name,
    size: picks.length,
    evidence: {
      metrics: [{ label: '近 30 天成交', value: money(picks.reduce((sum, item) => sum + item.gmv, 0), currency), tone: 'good' }, input.metric],
      confidence: 3,
      cost: `${picks.length} 条私信`,
    },
  }
}

/** 出过单、停更的达人：每个店每天挑几位，私信写好先给你看 */
async function comebackCandidate(shop: CreatorHubShop, day: string, context: () => Promise<SellerContactInput>, taken: Set<string>, limit: number): Promise<CreatorCandidate | null> {
  const input = await context()
  if (!syncedLately(shop, input.now)) return null
  const { sellerInventoryRepo } = await import('../seller-inventory/repo')
  const stock = new Map<string, number>()
  for (const sku of sellerInventoryRepo.listPlatformSkus([shop.id])) stock.set(sku.productId, (stock.get(sku.productId) || 0) + (sku.stockAvailable || 0))
  const picks = pickComeback({ ...input, inStock: (id) => (stock.get(id) || 0) > 0, limit })
  if (!picks.length) return null
  for (const item of picks) taken.add(item.creatorId)
  return sellerMessages({
    shop, picks,
    key: `creators:comeback:${shop.id}:${day}`,
    title: `请 ${picks.length} 位停更的出单达人再拍`,
    reason: '他们的旧视频还在出单，但 14 天以上没发新视频；私信已写好，可以改字或不发给某人',
    guard: '几个店一起看，在别的店还在发的不算停更；同一个人 30 天内只发一次；不承诺样品和佣金',
    note: (item) => `${item.quietDays} 天没发`,
    about: (item) => `${item.quietDays} 天没发新视频${item.product ? '' : '；没找到有库存又没拍过的热卖款'}`,
    at: (item) => input.now - item.quietDays * DAY,
    metric: { label: '最久没发', value: `${Math.max(...picks.map((item) => item.quietDays))} 天`, tone: 'bad' },
  })
}

/** 每位达人申请过哪些商品的样品 */
function appliedProducts(m: Mods, shopId: string) {
  const applied = new Map<string, Set<string>>()
  for (const sample of m.repo.creatorHubRepo.listSamples(shopId)) if (sample.stage !== 'cancelled') applied.set(sample.creatorId, (applied.get(sample.creatorId) ?? new Set()).add(sample.productId))
  return applied
}

/** 还在拍、出单多的达人：店里上了新款就请他们拍 */
async function newStyleCandidate(m: Mods, shop: CreatorHubShop, day: string, context: () => Promise<SellerContactInput>, taken: Set<string>, limit: number, book: () => Promise<ReferenceBook>): Promise<CreatorCandidate | null> {
  const input = await context()
  if (!syncedLately(shop, input.now)) return null
  const { storeProductsRepo } = await import('../store-products/repo')
  const products = storeProductsRepo.get(storeProductsRepo.ids({ shopKey: shop.id, filter: 'live', sort: 'created' }, [shop.id]).slice(0, 200)).filter((item) => item.createdAt && input.now - item.createdAt <= NEW_STYLE_DAYS * DAY)
  if (!products.length) return null
  const applied = appliedProducts(m, shop.id)
  const known = new Set([...input.videos.filter((video) => video.shopId === shop.id).flatMap((video) => video.productIds.map(String)), ...[...applied.values()].flatMap((ids) => [...ids])])
  const codes = new Map(storeProductsRepo.get([...known].map((id) => storeProductId(products[0]!.platform, shop.id, id))).map((item) => [item.productId, item.codes]))
  const plain = pickNewStyle({ ...input, products, codes, applied, taken, limit })
  if (!plain.length) return null
  // 新款已经有人拍出单：顺手告诉他照着哪条拍
  const found = await book().catch(() => null)
  const guides = new Map<string, FilmGuide>()
  const picks = plain.map((item) => {
    const video = found?.find(item.productId, item.handle)
    const guide = video ? filmGuide(video, shop.region) : null
    if (!guide) return item
    guides.set(item.creatorId, guide)
    return { ...item, text: `${item.text} ${guide.text}`, zh: `${item.zh}${guide.zh}` }
  })
  for (const item of picks) taken.add(item.creatorId)
  return sellerMessages({
    shop, picks,
    key: `creators:newstyle:${shop.id}:${day}`,
    title: `请 ${picks.length} 位出单多的达人拍新款`,
    reason: `他们近 30 天各带来 ${COMEBACK_MIN_ORDERS} 单以上，14 天内还在发视频，还没拍过这些 ${NEW_STYLE_DAYS} 天内上架的新款；私信已写好，可以改字或不发给某人`,
    guard: '7 天内聊过、30 天内私信过、手上有样品没发视频的不找；几个店都带货的只由卖得最多的店联系；不承诺样品和佣金',
    task: '请达人拍新款',
    note: (item) => `推「${item.product}」`,
    about: (item) => `没拍过「${item.product}」（上架 ${item.listedDays} 天）${guides.has(item.creatorId) ? `；${guideNote(guides.get(item.creatorId)!)}` : ''}`,
    at: () => input.now,
    metric: { label: '推的新款', value: `${new Set(picks.map((item) => item.productId)).size} 款` },
  })
}

/** 耳环卖得好的老达人：问愿不愿意试拍同图案的项链、手链 */
async function tryNewCandidate(m: Mods, shop: CreatorHubShop, day: string, context: () => Promise<SellerContactInput>, taken: Set<string>, limit: number): Promise<CreatorCandidate | null> {
  const input = await context()
  if (!syncedLately(shop, input.now)) return null
  const { storeProductsRepo } = await import('../store-products/repo')
  const products = storeProductsRepo.get(storeProductsRepo.ids({ shopKey: shop.id, filter: 'live' }, [shop.id]))
  const picks = pickTryNew({ ...input, products, applied: appliedProducts(m, shop.id), taken, limit })
  if (!picks.length) return null
  for (const item of picks) taken.add(item.creatorId)
  return sellerMessages({
    shop, picks,
    key: `creators:trynew:${shop.id}:${day}`,
    title: `请 ${picks.length} 位耳环达人试拍项链、手链`,
    reason: '他们近 30 天耳环卖得好、14 天内还在发视频，还没拍过项链和手链；推的是和他们拍过的耳环同图案的款。私信已写好，可以改字或不发给某人',
    guard: '7 天内聊过、30 天内私信过、手上有样品没发视频的不找；几个店都带货的只由卖得最多的店联系；不承诺样品和佣金',
    task: '请达人试新品类',
    note: (item) => `推「${item.product}」`,
    about: (item) => `拍过${item.motif}图案的耳环，推同图案的「${item.product}」`,
    at: () => input.now,
    metric: { label: '推的款', value: `${new Set(picks.map((item) => item.productId)).size} 款` },
  })
}

async function sparkCandidate(m: Mods, shop: CreatorHubShop, day: string, now: number, limit: number, context: () => Promise<Pick<SellerContactInput, 'ownHandles'>>): Promise<CreatorCandidate | null> {
  const worth = new Set(m.ledger.ledgerService.worth(shop.id))
  if (!worth.size) return null
  // 自己的号不用要码
  const { ownHandles } = await context()
  const asked = new Set(m.ledger.ledgerService.sparkList(shop.id).map((item) => item.videoId))
  const marks = new Map(m.outreachRepo.outreachRepo.marks(shop.id).map((mark) => [mark.creatorId, mark]))
  const seen = new Set<string>()
  const videos = m.repo.creatorHubRepo.listVideos(shop.id)
    .filter((video) => worth.has(video.id) && !asked.has(video.id) && !ownHandles.has(video.creatorHandle.toLowerCase()) && /^\d+$/.test(video.creatorId))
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
    check: { creators: Object.fromEntries(videos.map((video) => [video.id, video.creatorId])) },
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

export type InviteGoods = NonNullable<AiManagerCreatorSettings['inviteGoods']>
const GOODS_NAME: Record<InviteGoods, string> = { necklace: '项链', bracelet: '手链' }
/** 达人广场只能按「时尚配饰」「珠宝」这种大类筛，细到项链、手链要靠搜索词 */
export function goodsQuery(goods: InviteGoods, region?: string) {
  const vn = String(region || '').toUpperCase() === 'VN'
  return { keyword: goods === 'necklace' ? (vn ? 'dây chuyền' : 'necklace') : (vn ? 'vòng tay' : 'bracelet'), categoryIds: ['605248', '953224'] }
}

export type LookalikeQuery = Omit<CreatorHubMarketQuery, 'shopId'>
/** 出单达人至少要有几位，才看得出是什么样的人 */
export const LOOKALIKE_MIN = 5

/** 没选模板时：看近 30 天出单多的达人长什么样，照着去达人广场找。人太少看不出来就返回 null */
export function lookalikeOf(input: { sellers: Array<{ creatorId: string; handle: string; followers: number; orders: number }>; categories: Map<string, string[]>; ownHandles: Set<string> }): { query: LookalikeQuery; from: number; text: string } | null {
  const top = input.sellers
    .filter((item) => item.orders >= COMEBACK_MIN_ORDERS && item.followers > 0 && !input.ownHandles.has(item.handle.toLowerCase()))
    .sort((a, b) => b.orders - a.orders)
    .slice(0, 30)
  if (top.length < LOOKALIKE_MIN) return null
  // 去掉粉丝特别多、特别少的两头，取中间六成
  const fans = top.map((item) => item.followers).sort((a, b) => a - b)
  const round = (value: number) => { const step = value >= 10_000 ? 1000 : 100; return Math.max(step, Math.round(value / step) * step) }
  const followersMin = round(fans[Math.floor((fans.length - 1) * 0.2)]!)
  const followersMax = Math.max(round(fans[Math.ceil((fans.length - 1) * 0.8)]!), followersMin * 2)
  // 类目只有在达人广场见过的人才有：至少 3 位有，并且过半都做的才算
  const known = top.map((item) => input.categories.get(item.creatorId) || []).filter((list) => list.length)
  const count = new Map<string, number>()
  for (const list of known) for (const name of new Set(list)) count.set(name, (count.get(name) || 0) + 1)
  const common = known.length >= 3 ? [...count].filter(([, hits]) => hits * 2 >= known.length).sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, 2) : []
  const { categoryIds } = similarQuery({ categories: common })
  return {
    query: { ...(categoryIds ? { categoryIds } : {}), followersMin, followersMax, sort: 'units' },
    from: top.length,
    text: `粉丝 ${compact(followersMin)}～${compact(followersMax)}${categoryIds ? `、做过 ${common.join(' / ')} 类目` : ''}，卖出件数多的在前`,
  }
}

async function inviteCandidate(m: Mods, shop: CreatorHubShop, day: string, settings: AiManagerSettings, now: number, context: () => Promise<SellerContactInput>): Promise<CreatorCandidate | null> {
  const template = settings.creators.template
  // 数据好几天没更新，就不照着它找人
  if (!template && !syncedLately(shop, now)) return null
  const like = template ? null : lookalikeOf({
    sellers: m.repo.creatorHubRepo.listCreatorPerf(shop.id).map((row) => ({ creatorId: row.creatorId, handle: row.creatorHandle, followers: row.followers, orders: row.metrics.orders })),
    categories: new Map((await m.repo.creatorHubRepo.readPool()).map((row) => [row.creatorId, row.categories])),
    ownHandles: (await context()).ownHandles,
  })
  if (!template && !like) return null
  const quota = m.hub.cachedPlatformQuota(shop.id)
  if (quota && (!quota.invite.canInvite || quota.invite.groupsLeft === 0)) return null
  const count = Math.max(1, settings.limits.creator_invite)
  const goods = settings.creators.inviteGoods
  const who = goods ? `会卖${GOODS_NAME[goods]}的新达人` : '新达人'
  return {
    key: `creators:invite:${shop.id}:${day}`,
    tool: 'creator_invite',
    area: 'creators',
    title: like ? `照出单达人的样子，给 ${count} 位${who}发邀约` : `给 ${count} 位${who}发邀约`,
    reason: `${like ? `没选模板，按近 30 天出单最多的 ${like.from} 位达人找：${like.text}` : `按你的模板「${template!.name}」从达人广场挑`}，已排除联系过和拉黑的；带近 7 天卖得最好的 ${settings.creators.productCount} 个${goods ? GOODS_NAME[goods] : '商品'}，佣金 ${settings.creators.commission}%`,
    guard: '按「不发给」规则排除；不超过平台额度和你给的每天上限',
    undoable: false,
    route: `${ROUTE}?tab=outreach`,
    priority: 4,
    ...(like ? { forceApprove: true } : {}),
    payload: { type: 'creator', op: 'invite', shopId: shop.id, count, ...(like ? { query: like.query } : {}), ...(goods ? { goods } : {}) },
    shopName: shop.name,
    size: count,
    evidence: {
      metrics: [
        { label: '商品 · 佣金', value: `${settings.creators.productCount} 个 · ${settings.creators.commission}%（广告 ${settings.creators.adsCommission}%）` },
        ...(quota && quota.invite.groupsLimit > 0 ? [{ label: '邀约额度', value: `用 1 · 剩 ${quota.invite.groupsLeft}` }] : []),
      ],
      confidence: 2,
      cost: `发出去不能撤回`,
    },
  }
}

/** 主推的项链、手链、脚链、戒指：每款一份新达人名单，永远等你批准 */
async function scoutCandidates(m: Mods, shop: CreatorHubShop, day: string, settings: AiManagerSettings, targets: ScoutTarget[], context: () => Promise<SellerContactInput>, taken: Set<string>): Promise<CreatorCandidate[]> {
  if (!targets.length || !syncedLately(shop, (await context()).now)) return []
  const quota = m.hub.cachedPlatformQuota(shop.id)
  if (quota && (!quota.invite.canInvite || quota.invite.groupsLeft === 0)) return []
  const input = await context()
  const hub = m.repo.creatorHubRepo
  const samples = hub.listSamples()
  const perf = hub.listCreatorPerf()
  const avoid: ScoutAvoid = {
    now: input.now,
    marks: m.outreachRepo.outreachRepo.marks(),
    known: new Set([...samples.map((item) => item.creatorId), ...input.videos.map((item) => item.creatorId), ...perf.map((item) => item.creatorId)]),
    blocked: new Set([...input.excluded, ...hub.listProfiles().filter((item) => item.blocked).map((item) => item.creatorId)]),
    busy: new Set([...input.talking, ...m.hub.creatorHubService.listShops().flatMap(({ id }) => [...m.outreachRepo.outreachRepo.busyCreators(id, 'invite')])]),
    ownHandles: input.ownHandles,
  }
  const band = followerBand(perf.filter((item) => item.metrics.orders >= COMEBACK_MIN_ORDERS && !input.ownHandles.has(item.creatorHandle.toLowerCase())).map((item) => item.followers))
  const rates = new Map(samples.flatMap((item) => (item.platformFulfillmentRate != null ? [[item.creatorId, item.platformFulfillmentRate] as const] : [])))
  const pool: ScoutRow[] = (await hub.readPool()).map((row) => ({ ...row, platformFulfillmentRate: rates.get(row.creatorId) }))
  const limit = Math.min(SCOUT_LIST, Math.max(1, settings.limits.creator_invite))
  const out: CreatorCandidate[] = []
  for (const target of targets) {
    const name = SCOUT_KIND_ZH[target.kind]
    const people = rankScout({ kind: target.kind, rows: [...pool, ...await scoutFound(target.kind)], band, avoid: { ...avoid, busy: new Set([...avoid.busy, ...taken]) }, limit })
    if (people.length < SCOUT_LIST_MIN) continue
    for (const item of people) taken.add(item.creatorId)
    out.push({
      key: `creators:scout:${shop.id}:${target.code}:${day}`,
      tool: 'creator_invite',
      area: 'creators',
      title: `给主推款 ${target.code}（${name}）请 ${people.length} 位新达人`,
      reason: `他们最近都带过${name}，按带${name}的视频数、卖出件数、履约和粉丝数挑的；带「${styleName(target.title)}」，佣金 ${settings.creators.commission}%，广告佣金 ${settings.creators.adsCommission}%${settings.creators.freeSample ? '，送样品' : ''}`,
      guard: '联系过、合作过、拉黑的都不在里面；发邀约永远要你点头；不想请的可以去掉',
      undoable: false,
      route: `${ROUTE}?tab=outreach`,
      priority: 3.5,
      forceApprove: true,
      payload: {
        type: 'creator', op: 'invite', shopId: shop.id, count: people.length,
        creators: people.map(({ creatorId, handle, nickname, avatar }) => ({ creatorId, handle, nickname, avatar })),
        products: [{ productId: target.productId, title: target.title, thumb: target.thumb, commission: settings.creators.commission, adsCommission: settings.creators.adsCommission }],
      },
      people: people.map((item) => ({ id: item.creatorId, handle: item.handle, nickname: item.nickname, avatar: item.avatar, sub: `${compact(item.followers)} 粉 · 卖出 ${compact(item.unitsSold)} 件`, note: `${item.score} 分 · ${item.kindVideos} 条${name}视频 · ${item.fulfillment === undefined ? '没有履约记录' : `履约 ${Math.round(item.fulfillment * 100)}%`}` })),
      shopName: shop.name,
      size: people.length,
      evidence: {
        metrics: [{ label: '候选', value: `${people.length} 位` }, { label: '库存', value: `${target.stock} 件`, tone: target.stock < people.length ? 'bad' : undefined }],
        confidence: 2,
        cost: '发出去不能撤回',
      },
    })
  }
  return out
}

/** 回消息分两件：常见问题一件；要你定的另一件，就算设成自动也先给你看。guide：答应拍的，带上同款好片和怎么拍 */
export async function replyCandidate(m: Pick<Mods, 'inbox' | 'outreachRepo'>, shop: CreatorHubShop, now: number, ledger: Map<string, LedgerRow>, limit: number, guide?: (handle: string, sent: string[]) => FilmGuide | null): Promise<CreatorCandidate[]> {
  const inbox = m.inbox.inboxService
  if (inbox.autoSettings(shop.id).enabled) return []
  const waiting = waitingConversations(m, shop.id, now).slice(0, Math.min(10, Math.max(1, limit)))
  const written: Array<{ chat: AiManagerChatReply; owner: boolean; creatorId: string; incoming: string[]; confidence: 'high' | 'low' }> = []
  for (const row of waiting) {
    // AI 或你分过类、不是拒绝也不是拉去站外、中文翻译里也没有要你定的事，才算有把握
    const known = (row.categoryBy === 'ai' || row.categoryBy === 'user') && row.classifiedAt === row.creatorAt && row.category !== 'no' && row.category !== 'offsite'
    try {
      const suggestion = await suggestOnce(inbox, shop.id, row.conversationId, row.creatorAt || row.lastAt)
      // 写之前刚从平台读过一遍：上次回他之后，他说的每一句都要看，不只最后一句
      const history = m.outreachRepo.inboxRepo.messages(shop.id, row.conversationId)
      const unanswered = unansweredTexts(history)
      const raw = history.slice(history.map((item) => item.fromMe).lastIndexOf(true) + 1)
      // 平台上其实已经回过了
      if (history.length && !raw.length) continue
      const last = raw[raw.length - 1]
      const sent = m.outreachRepo.outreachRepo.sentTo(shop.id, row.creatorId, now - 60 * DAY)
      const agreed = agreedToFilm(replyTimeline(history, sent, { fromMe: row.lastFromMe, text: row.lastText, at: row.lastAt }))
      const sure = known && suggestion.sure && ![row.lastZh || '', ...raw.map((item) => item.zh || '')].some(riskOf)
      // 答应拍的都要你看过才发；带上同款好片，放得下才带
      const reference = agreed && guide ? guide(row.handle, sent.map((item) => item.text)) : null
      const helped = reference && suggestion.text.length + reference.text.length < INBOX_TEXT_MAX && !messageProblem(reference.text, INBOX_TEXT_MAX) ? reference : null
      written.push({
        chat: { id: row.conversationId, handle: row.handle, avatar: row.avatar, them: (last?.text || row.lastText).slice(0, 300), themZh: `${last?.zh || row.lastZh || ''}${helped ? `（${guideNote(helped)}）` : ''}` || undefined, ...(agreed ? { agreed } : {}), asking: suggestion.asking, reply: helped ? `${suggestion.text} ${helped.text}` : suggestion.text, replyZh: helped ? `${suggestion.zh}${helped.zh}` : suggestion.zh, at: Math.max(row.creatorAt || row.lastAt, last?.at || 0) },
        owner: agreed || !suggestion.sure || replyNeedsOwner(row, unanswered),
        creatorId: row.creatorId,
        incoming: [...raw.map((item) => (item.kind === 'card' ? '[card]' : item.text)), row.lastText],
        confidence: sure ? 'high' : 'low',
      })
    } catch (error) {
      // AI 用不了（没额度、没登录）就不提这件事
      if (!written.length) throw error
      break
    }
  }
  return [false, true].flatMap((owner) => {
    const group = written.filter((item) => item.owner === owner)
    if (!group.length) return []
    const chats = group.map((item) => item.chat)
    const oldest = Math.min(...chats.map((item) => item.at))
    return [{
      key: `creators:reply:${shop.id}:${chats.map((item) => `${item.id}@${item.at}`).join(',')}`,
      tool: 'creator_reply' as const,
      area: 'creators' as const,
      title: owner ? ownerReplyTitle(chats) : `回复 ${chats.length} 位达人的新消息`,
      reason: owner && chats.every((item) => item.agreed) ? '我们请他们拍视频，他们答应了；回复已写好，你看过再发，接着安排款式和样品' : owner ? '砍价、投诉、退款、要更高佣金这类，或者资料里找不到答案的；店长只写了草稿，你改好再发' : '店长看完整段聊天和我们发过的私信写的，核对过答到点子上，你看过再发（可以改字）',
      guard: owner ? OWNER_REPLY_GUARD : '不编价格、佣金和承诺；同意前可以改',
      undoable: false,
      route: `${ROUTE}?tab=outreach`,
      priority: 2,
      ...(owner ? { forceApprove: true } : {}),
      payload: { type: 'creator' as const, op: 'reply' as const, shopId: shop.id, replies: chats.map((item) => ({ conversationId: item.id, text: item.reply, zh: item.replyZh, seenAt: item.at })) },
      check: { creators: Object.fromEntries(group.map((item) => [item.chat.id, item.creatorId])), replies: Object.fromEntries(group.map((item) => [item.chat.id, { incoming: item.incoming, confidence: item.confidence }])) },
      chats,
      people: group.map(({ chat, creatorId }) => {
        const level = levelOf(ledger.get(creatorId))
        return { id: chat.id, handle: chat.handle, avatar: chat.avatar, sub: level ? `${level} 级` : undefined }
      }),
      shopName: shop.name,
      size: chats.length,
      evidence: { metrics: [{ label: '最早一条', value: `${Math.max(1, Math.round((now - oldest) / HOUR))} 小时前`, tone: now - oldest > DAY ? 'bad' as const : undefined }], confidence: 2, cost: `${chats.length} 条回复` },
    }]
  })
}

/** 同一条消息只读一遍、写一遍：对方没再说话就用上次写好的（每小时巡店不重复花钱） */
const drafts = new Map<string, Awaited<ReturnType<Mods['inbox']['inboxService']['suggest']>>>()
async function suggestOnce(inbox: Mods['inbox']['inboxService'], shopId: string, conversationId: string, at: number) {
  const key = `${shopId}:${conversationId}@${at}`
  const old = drafts.get(key)
  if (old) return old
  const made = await inbox.suggest({ shopId, conversationId, fresh: true })
  // 核对没过、没读到聊天的不留，下次再写
  if (made.sure) {
    if (drafts.size > 200) drafts.clear()
    drafts.set(key, made)
  }
  return made
}

function waitingConversations(m: Pick<Mods, 'outreachRepo'>, shopId: string, now: number) {
  return m.outreachRepo.inboxRepo.conversations(shopId, 500)
    .filter((row) => !row.archived && row.unreply && !row.lastFromMe && row.lastText && !/^\[[^\]]*\]$/.test(row.lastText) && now - (row.creatorAt || row.lastAt) < 3 * DAY)
    .sort((a, b) => (a.creatorAt || a.lastAt) - (b.creatorAt || b.lastAt))
}

const compact = (value: number) => (value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : String(Math.round(value || 0)))

/* ------------------------------------------------------------------ 执行 */

/** taskIds：建了哪些达人中心任务；delivered：当场就确认发成功的条数。都要记进「做过的事」，先看一批的闸门靠它们判断 */
export type CreatorExecResult = { result: string; route?: string; size: number; taskIds?: string[]; delivered?: number; /** 没发出去的回复（会话@时间） */ unsent?: string[]; background?: () => Promise<string> }

/** 发送失败的原因翻成人话 */
function sendProblem(error: unknown) {
  const raw = String((error as Error)?.message || error)
  const plain = plainProblem(raw)
  if (plain !== raw) console.warn('[ai-manager] reply not sent', raw.slice(0, 160))
  return plain.slice(0, 80)
}
/** 店长自己发的私信只在店铺当地白天发 */
const AUTO_WINDOW = { from: '09:00', to: '21:00' }
/** 自己回的几条之间歇一会儿 */
let replyPause = () => new Promise<void>((resolve) => setTimeout(resolve, 8000 + Math.round(Math.random() * 7000)))
export function setReplyPauseForTest(next: () => Promise<void>) { replyPause = next }

const OLD_TASK_NAME: Record<string, string> = { samples: '审样品', comeback: '请达人再拍', newstyle: '请达人拍新款', trynew: '请达人试新品类', spark: '要授权码' }

type SentItem = import('../creator-outreach/repo').StoredOutreachItem
const taskItems = (repo: Mods['outreachRepo'], taskIds: string[]) => taskIds.flatMap((id) => repo.outreachRepo.itemsWith(id, ['done', 'failed']) as SentItem[])
/** 确认发成功：看得到气泡，也不是拒绝样品 */
const delivered = (item: SentItem) => item.status === 'done' && !item.unconfirmed && !item.sampleQueued && item.sampleAction !== 'reject'

const AUTO_MESSAGE_TOOLS = new Set<string>(['creator_reply', 'creator_nudge', 'creator_spark'])
/** 店长自己给这个店的达人发了几条私信、确认成功几条（还排着队没发的不算） */
export async function autoSendCount(actions: CreatorAction[], shopId: string, from: number, to: number) {
  const { outreachRepo } = await mods()
  let sent = 0
  let ok = 0
  for (const action of actions) {
    if (action.by !== 'auto' || !AUTO_MESSAGE_TOOLS.has(action.tool) || action.at < from || action.at >= to || !action.key?.includes(`:${shopId}:`)) continue
    if (action.taskIds?.length) {
      const items = taskItems(outreachRepo, action.taskIds)
      sent += items.length
      ok += items.filter(delivered).length
    } else if (action.tool === 'creator_reply') {
      sent += action.status === 'failed' ? action.key.split(':').pop()!.split(',').length : (action.size || 0) + (action.unsent?.length || 0)
      ok += action.delivered || 0
    }
  }
  return { sent, ok }
}

/** 做过的事里补上「真的发成功几条」：达人中心任务要等发完才知道，每次看店前算一遍 */
export async function withDelivery(actions: CreatorAction[], now = Date.now()): Promise<CreatorAction[]> {
  const today = aiManagerDayKey(now)
  const { outreachRepo } = await mods()
  let tasks: ReturnType<typeof outreachRepo.outreachRepo.listTasks> | undefined
  return actions.map((action) => {
    if (action.delivered || action.by === 'blocked' || action.status !== 'done') return action
    let taskIds = action.taskIds
    if (!taskIds?.length) {
      // 旧版本没记任务编号：按店、任务名和建任务的时间（同一次点击里建的，差不到 15 秒）找回来，只对上一个才算
      const kind = kindOf(action.key)
      if (kind === 'reply') return { ...action, delivered: Number(action.result?.match(/^已回复 (\d+) 条/)?.[1]) || action.delivered }
      const label = OLD_TASK_NAME[kind]
      if (!label) return action
      tasks ??= outreachRepo.outreachRepo.listTasks(undefined, 500)
      const found = tasks.filter((task) => action.key!.split(':')[2] === task.shopId && task.name.startsWith(`AI 店长 · ${label}`) && Math.abs(task.createdAt - action.at) < 15_000)
      if (found.length !== 1) return action
      taskIds = [found[0]!.id]
    }
    const items = taskItems(outreachRepo, taskIds)
    // 前几天自己建的任务，拖到今天才发、或还排着的：占今天的额度
    const late = action.by === 'auto' && AUTO_MESSAGE_TOOLS.has(action.tool) && aiManagerDayKey(action.at) !== today
    const carried = late ? items.filter((item) => aiManagerDayKey(item.at) === today).length + taskIds.reduce((sum, id) => sum + outreachRepo.outreachRepo.itemsWith(id, ['queued', 'running']).length, 0) : undefined
    return { ...action, carried, delivered: items.filter(delivered).length, failedSends: items.filter((item) => item.status === 'failed').length }
  })
}

/** 拆候选要的资料：今天谁私信过、谁还没回、每一类有没有真的发成功过 */
export async function creatorSplitContext(input: Omit<SplitContext, 'contacted' | 'waiting'>): Promise<SplitContext> {
  const m = await mods()
  const contacted = new Set<string>()
  const waiting = new Set<string>()
  // 几个店一起看：这个店刚私信过，另一个店今天也不发
  for (const mark of m.outreachRepo.outreachRepo.marks()) if (mark.messagedAt && input.now - mark.messagedAt < DAY) contacted.add(mark.creatorId)
  for (const { id } of m.hub.creatorHubService.listShops()) {
    for (const creatorId of m.outreachRepo.outreachRepo.busyCreators(id, 'message')) contacted.add(creatorId)
    for (const row of waitingConversations(m, id, input.now)) waiting.add(row.creatorId)
  }
  return { ...input, actions: await withDelivery(input.actions, input.now), contacted, waiting }
}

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
      const task = svc.samplesStart({ shopId: payload.shopId, items, name: name('审样品') })
      return { taskIds: [task.id], result: `已交给达人中心：通过 ${items.filter((item) => item.action === 'approve').length} 个、拒绝 ${items.filter((item) => item.action === 'reject').length} 个，处理完会核对平台状态`, route: taskRoute, size: items.length }
    }
    case 'nudge': {
      const ids = payload.applyIds.filter((id) => !exclude.has(id))
      if (!ids.length) throw new Error('都去掉了，没有要催的人')
      const texts = Object.fromEntries(ids.flatMap((id) => { const text = options.texts?.[id]?.trim() || payload.texts?.[id]; return text ? [[id, text]] : [] }))
      const tasks = svc.samplesNudge({ shopId: payload.shopId, applyIds: ids, texts, window: payload.auto && AUTO_WINDOW })
      const queued = tasks.reduce((sum, task) => sum + task.counts.queued + task.counts.running + task.counts.done, 0)
      return { taskIds: tasks.map((task) => task.id), result: `已建催视频私信任务（${queued} 人${queued < ids.length ? `，另外 ${ids.length - queued} 人最近联系过或到了上限，没发` : ''}），在「消息 → 任务」看进度`, route: taskRoute, size: queued }
    }
    case 'comeback': {
      const people = payload.creators.filter((item) => !exclude.has(item.creatorId))
      if (!people.length) throw new Error('都去掉了，没有要发的')
      const texts = Object.fromEntries(people.map((item) => [item.creatorId, options.texts?.[item.creatorId]?.trim() || item.text]))
      const task = svc.create({ shopId: payload.shopId, kind: 'message', creators: people.map(({ creatorId, handle, nickname, avatar }) => ({ creatorId, handle, nickname, avatar })), name: name(payload.task || '请达人再拍'), message: people[0]!.text, texts, window: payload.auto && AUTO_WINDOW })
      // 建好就可能已经开始发第一条了：正在发的、发完的也算
      const queued = task.counts ? task.counts.queued + task.counts.running + task.counts.done : people.length
      return { taskIds: [task.id], result: `已建私信任务（${queued} 人）${queued < people.length ? `，${people.length - queued} 人最近联系过或到了上限，没发` : ''}；在「消息 → 任务」看进度`, route: taskRoute, size: queued }
    }
    case 'spark': {
      const videos = payload.videos.filter((video) => !exclude.has(video.videoId))
      if (!videos.length) throw new Error('都去掉了，没有要发的')
      const shop = m.hub.creatorHubService.listShops().find((item) => item.id === payload.shopId)
      const creators: OutreachCreator[] = videos.map((video) => ({ creatorId: video.creatorId, handle: video.handle, nickname: video.nickname, avatar: video.avatar }))
      // 每个人的话里写清楚是哪条视频，不然对方会反问「要哪个」
      const known = new Map(m.repo.creatorHubRepo.listVideos(payload.shopId).map((video) => [video.id, video]))
      const texts = Object.fromEntries(videos.map((video) => [video.creatorId, sparkMessageFor(shop?.region, known.get(video.videoId) || {}, regionOffset(shop?.region))]))
      const task = svc.create({ shopId: payload.shopId, kind: 'message', creators, name: name('要授权码'), message: texts[videos[0]!.creatorId]!, texts, window: payload.auto && AUTO_WINDOW })
      // 被跳过的（今天私信过、到上限）不记成要过码，下次还能提
      const skipped = new Set(m.outreachRepo.outreachRepo.itemsWith(task.id, ['skipped']).map((item) => item.creatorId))
      const asked = videos.filter((video) => !skipped.has(video.creatorId))
      m.ledger.ledgerService.sparkRequested({ shopId: payload.shopId, videos: asked.map((video) => ({ videoId: video.videoId, creatorId: video.creatorId })) })
      return { taskIds: [task.id], result: `已建要授权码私信任务（${asked.length} 人${skipped.size ? `，另外 ${skipped.size} 人最近联系过或到了上限，没发` : ''}）；达人回码后收件箱会自动认出来`, route: `${ROUTE}?tab=videos`, size: asked.length }
    }
    case 'reply': {
      const replies = payload.replies.filter((item) => !exclude.has(item.conversationId))
      if (!replies.length) throw new Error('都去掉了，没有要发的回复')
      let sent = 0
      // 点了发送但没看到气泡、或点完才出错：可能已经发出去了，算进额度，不算确认发成功
      let unsure = 0
      const errors: string[] = []
      const unsent: string[] = []
      for (const [index, item] of replies.entries()) {
        const edited = options.texts?.[item.conversationId]?.trim()
        const message = { shopId: payload.shopId, conversationId: item.conversationId, text: edited || item.text, zh: edited ? undefined : item.zh }
        // 店长自己回的：本地可能漏了中间几句，按平台上刚读到的再判一遍（你改过字的听你的）
        const check = payload.auto && !edited
          ? (rows: Array<{ text: string; fromMe: boolean; card: boolean; at: number }>) => {
              const sorted = [...rows].sort((a, b) => a.at - b.at)
              const incoming = sorted.slice(sorted.map((row) => row.fromMe).lastIndexOf(true) + 1).map((row) => (row.card ? '[card]' : row.text))
              if (agreedToFilm(sorted.filter((row) => !row.card))) return 'INBOX_NEEDS_OWNER'
              return classifyReply({ incoming, reply: item.text }).verdict === 'auto' ? null : 'INBOX_NEEDS_OWNER'
            }
          : undefined
        try {
          if (payload.auto && index) await replyPause()
          // 以前存下来的没有 seenAt，照旧发（是你点了同意的）
          if (item.seenAt) {
            const done = await m.inbox.inboxService.sendChecked({ ...message, seenAt: item.seenAt, check })
            if (done.unconfirmed) unsure += 1
            else sent += 1
          } else if (payload.auto) throw new Error('INBOX_NOT_CHECKED')
          else {
            const thread = await m.inbox.inboxService.send(message)
            if (thread?.messages.at(-1)?.state === 'unsure') unsure += 1
            else sent += 1
          }
        } catch (error) {
          const text = String((error as Error)?.message || error)
          if (/INBOX_SEND_UNSURE/.test(text)) unsure += 1
          else {
            errors.push(sendProblem(error))
            unsent.push(`${item.conversationId}@${item.seenAt ?? ''}`)
          }
          // 要拖滑块、要登录、平台不让发了：后面的也别再试
          if (/VERIFY|LOGIN_EXPIRED|INBOX_LIMIT/.test(text)) break
        }
      }
      if (!sent && !unsure) throw new Error(errors[0] || '一条也没发出去')
      return { delivered: sent, result: `已回复 ${sent} 条${unsure ? `，${unsure} 条可能已发出、没看到气泡，去聊天里看一眼（不会重发）` : ''}${errors.length ? `，${errors.length} 条没发出去（${errors[0]}）` : ''}`, route: taskRoute, size: sent + unsure, unsent }
    }
    case 'clean': {
      svc.groupsStart({ shopId: payload.shopId, op: 'clean', scope: { staleOnly: true }, options: { strategy: 'cleanKeep', minDays: 14 }, name: name('清理') })
      return { result: '已建清理任务：删掉 14 天没接受的人，组留着；在「消息 → 任务」看进度', route: taskRoute, size: 0 }
    }
    case 'fill':
    case 'invite': {
      if (payload.op === 'invite' && payload.creators) {
        const creators = payload.creators.filter((item) => !exclude.has(item.creatorId))
        if (!creators.length) throw new Error('都去掉了，没有要发的')
        if (!payload.products?.length) throw new Error('没有要带的商品')
        const task = svc.create({ shopId: payload.shopId, kind: 'invite', creators, name: name('主推款邀约'), message: settings?.message || DEFAULT_INVITE_MESSAGE, products: payload.products.map((item) => ({ ...item, adsCommission: item.adsCommission ?? settings?.adsCommission })), endAt: Date.now() + 30 * DAY, freeSample: settings?.freeSample })
        const queued = task.counts.queued + task.counts.running + task.counts.done
        return { taskIds: [task.id], result: `已建邀约任务（${queued} 人${queued < creators.length ? `，另外 ${creators.length - queued} 人联系过或到了上限，没发` : ''}）；在「消息 → 任务」看进度`, route: taskRoute, size: queued }
      }
      // 按出单达人算的条件存在这件事里：执行时照你看到的那份挑，不重算
      const like = payload.op === 'invite' ? payload.query : undefined
      const chosen = like ? { name: '出单达人的样子', query: like as Record<string, unknown> } : settings?.template
      const goods = payload.op === 'invite' ? payload.goods : undefined
      const template = chosen && goods ? { ...chosen, query: { ...chosen.query, ...goodsQuery(goods, m.hub.creatorHubService.listShops().find((item) => item.id === payload.shopId)?.region) } } : chosen
      if (!template) throw new Error('还没选挑人用的筛选模板：去 AI 店长「设置 → 达人」选一个')
      const count = payload.count
      return {
        result: `正在按${like ? '出单达人的样子' : '模板'}从达人广场挑人（几分钟），挑好自动发`,
        route: taskRoute,
        size: count,
        background: async () => {
          const creators = await pickCreators(m, payload.shopId, template, count)
          if (!creators.length) throw new Error(`${like ? '按这些条件' : '按模板'}没挑到能发的人（都联系过或被排除了）`)
          if (payload.op === 'fill') {
            svc.fillStart({ shopId: payload.shopId, groupIds: payload.groupIds, creators, name: name('补满') })
            return `挑到 ${creators.length} 人，已建补满任务（往已有的组里加）`
          }
          const products = await inviteProducts(m, payload.shopId, settings!, goods)
          if (!products.length) throw new Error(`这个店没有在售的${goods ? GOODS_NAME[goods] : '商品'}可以带`)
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
          return `挑到 ${creators.length} 人，已建邀约任务（${products.length} 个商品，佣金 ${settings!.commission}%，广告佣金 ${settings!.adsCommission}%）`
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

async function inviteProducts(m: Mods, shopId: string, settings: AiManagerCreatorSettings, goods?: InviteGoods): Promise<OutreachProduct[]> {
  const list = await m.outreach.creatorOutreachService.products({ shopId })
  const rows = list.rows.filter((row) => !goods || productKind(row.title) === goods).sort((a, b) => (b.sold || 0) - (a.sold || 0)).slice(0, settings.productCount)
  if (rows.length) return rows.map((row) => ({ productId: row.productId, title: row.title, thumb: row.thumb, price: row.price, currency: row.currency, commission: settings.commission, adsCommission: settings.adsCommission }))
  if (goods) return []
  return list.last.slice(0, settings.productCount).map((item) => ({ ...item, commission: settings.commission, adsCommission: settings.adsCommission }))
}

/* ------------------------------------------------------------------ 每天自动同步 */

const syncedDay = new Map<string, string>()
/** 今天没同步成的：隔 1 小时再试，一天最多试 3 次 */
const syncTries = new Map<string, { day: string; count: number; at: number }>()
const SYNC_TRIES = 3

const managerOn = (settings: AiManagerSettings) => settings.enabled && settings.areas.creators
/** 每天自动同步开着没有：达人中心和店长里是同一个开关；在达人中心打开的，店长关着也同步 */
export async function creatorAutoSync(settings: AiManagerSettings): Promise<CreatorHubAutoSync> {
  const m = await mods()
  return { on: settings.creators.autoSync && (managerOn(settings) || Boolean(m.repo.creatorHubRepo.getSettings().autoSyncAlone)), hour: settings.creators.syncHour }
}

/** 每分钟调一次：到了店铺当地的同步时间、今天还没同步过，就同步这个店（一次只同步一个店） */
export async function creatorSyncTick(settings: AiManagerSettings, now = Date.now()) {
  if (!(await creatorAutoSync(settings)).on) return null
  const m = await mods()
  for (const shop of await managedShops(settings.creators)) {
    const day = shopDayKey(now, shop.region)
    const localHour = new Date(now + regionOffset(shop.region) * HOUR).getUTCHours()
    if (localHour < settings.creators.syncHour) continue
    if (syncedDay.get(shop.id) === day) continue
    // 今天（当地）已经同步过的项目不再读；四项都有了就不再同步
    const since = shopDayStart(now, shop.region) + settings.creators.syncHour * HOUR
    const stages = CREATOR_HUB_SYNC_STAGES.filter((stage) => ((shop.stageSyncedAt ? shop.stageSyncedAt[stage] : shop.lastSyncAt) || 0) < since)
    if (!stages.length) { syncedDay.set(shop.id, day); continue }
    const tried = syncTries.get(shop.id)
    if (tried?.day === day && (tried.count >= SYNC_TRIES || now - tried.at < HOUR)) continue
    // 登录过期的要你重新登录，再试也没用
    if (shop.loginState === 'expired') continue
    syncTries.set(shop.id, { day, count: tried?.day === day ? tried.count + 1 : 1, at: now })
    try {
      // 有一项没读成的，过 1 小时只补那一项
      await m.hub.creatorHubService.syncShop(shop.id, stages)
      void m.hub.creatorHubService.platformQuota(shop.id, true).catch(() => undefined)
      return { shopId: shop.id, ok: true as const }
    } catch (error) {
      return { shopId: shop.id, ok: false as const, error: String((error as Error)?.message || error).slice(0, 160) }
    }
  }
  if (!managerOn(settings)) return null
  // 店都同步完了：给主推的新品类找新达人（只搜，不发）
  return scoutTick(settings, {
    shops: await managedShops(settings.creators),
    targets: scoutTargets,
    search: async (query) => (await m.hub.creatorHubService.marketBrowse({ query, page: 1 })).rows,
  }, now)
}

/** 近 30 天这个店批的样品、发的私信和邀约，后来怎么样 */
async function shopEffect(m: Mods, shopId: string, now: number) {
  await breathe()
  const samples = m.repo.creatorHubRepo.listSamples(shopId)
  await breathe()
  const videos = m.repo.creatorHubRepo.listVideos(shopId)
  await breathe()
  const from = now - EFFECT_DAYS * DAY
  const { outreachRepo } = m.outreachRepo
  // 定时发的任务可能早就建好了：多往前看两周，按真正发出的时间算
  const sends = outreachRepo.listTasks(shopId, 500).filter((task) => (task.kind === 'message' || task.kind === 'invite') && task.createdAt >= from - 14 * DAY).map((task) => ({ task, items: outreachRepo.itemsWith(task.id, ['done']) }))
  const recent = samples.filter((item) => item.createdAt >= from)
  const codes = await productCodesOf([...new Set([...recent.map((item) => item.productId), ...videos.flatMap((item) => item.productIds.map(String))])].map((id) => `${shopId}:${id}`))
  return creatorEffect({ now, samples: recent, videos, sends, codes })
}

/* ------------------------------------------------------------------ 达人日报 */

export async function creatorReport(input: { settings: AiManagerSettings; now: number; pendingKeys: Array<{ key: string; title: string; reason: string }>; actions?: AiManagerAction[] }): Promise<AiManagerCreatorReport | undefined> {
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

async function shopReport(m: Mods, shop: CreatorHubShop, input: { settings: AiManagerSettings; now: number; pendingKeys: Array<{ key: string; title: string; reason: string }>; actions?: AiManagerAction[] }): Promise<AiManagerCreatorShop> {
  const { now, settings } = input
  const currency = regionCurrency(shop.region)
  const today = shopDayStart(now, shop.region)
  const from = today - DAY
  const prevFrom = today - 2 * DAY
  // 只读前天到现在的订单；第一次出单的时间让数据库算，不把整店订单搬进来
  const orders = await m.repo.creatorHubRepo.readOrders(shop.id, prevFrom)
  await breathe()
  const firstAt = await m.repo.creatorHubRepo.firstOrderAt(shop.id)
  await breathe()
  let gmv = 0
  let prevGmv = 0
  const orderIds = new Set<string>()
  const yesterdayBy = new Map<string, { gmv: number; handle: string; nickname: string }>()
  for (const order of orders) {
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

  await breathe()
  const review = m.outreach.creatorOutreachService.samplesReview(shop.id)
  await breathe()
  const ship = m.outreach.creatorOutreachService.samplesShip(shop.id)
  await breathe()
  const rules = review.rules
  const needLook = review.rows.filter((row) => !row.queued && !(rules?.enabled && ((row.verdict === 'approve' && rules.onPass === 'approve') || (row.verdict === 'reject' && rules.onFail === 'reject')))).length
  const overdue = new Set(ship.rows.filter((row) => row.overdue).map((row) => row.sample.creatorId)).size
  const nudgeToday = new Set(ship.rows.filter((row) => nudgeReady(row, now)).map((row) => row.sample.creatorId)).size
  const convs = m.outreachRepo.inboxRepo.conversations(shop.id, 1000).filter((row) => !row.archived)
  const replies = convs.filter((row) => row.creatorAt && row.creatorAt >= from && row.creatorAt < today).length
  const waiting = waitingConversations(m, shop.id, now)
  const quotaRaw = m.hub.cachedPlatformQuota(shop.id)
  const quota = quotaRaw && quotaRaw.invite.groupsLimit > 0 ? { used: quotaRaw.invite.groupsUsed, limit: quotaRaw.invite.groupsLimit } : undefined
  const off = settings.creators.offShops.includes(shop.id)
  const sync: AiManagerCreatorShop['sync'] = off
    ? { at: shop.lastSyncAt, state: 'off' }
    : shop.loginState === 'expired' ? { at: shop.lastSyncAt, state: 'expired' }
      : shop.lastSyncError ? { at: shop.lastSyncAt, state: 'failed', error: plainProblem(shop.lastSyncError).slice(0, 120) }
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
      platformRate: row.sample.platformFulfillmentRate,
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
  const autoSent = { yesterday: await autoSendCount(input.actions || [], shop.id, from, today), today: await autoSendCount(input.actions || [], shop.id, today, now + 1) }
  const autoText = autoSentText(autoSent)
  if (autoText) parts.push(`${autoText}。`)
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
    autoSent,
    repeat: repeatList([...ledger.values()]),
    effect: await shopEffect(m, shop.id, now).catch(() => undefined),
    sync,
    summary: parts.join(''),
    todo,
    samples,
    inbox,
  }
}

/** 复投名单几人、哪几位不再够条件：能建议移出的在前，算不准的在后 */
export function repeatList(rows: LedgerRow[]): AiManagerCreatorShop['repeat'] {
  const list = rows.filter((row) => row.repeat && !row.blocked)
  const out = list.flatMap(({ key, handle, nickname, repeatOut }) => (repeatOut ? [{ key, handle, nickname, out: repeatOut }] : []))
  return { total: list.length, out: out.sort((a, b) => Number(a.out.kind === 'unsure') - Number(b.out.kind === 'unsure')).slice(0, 60) }
}

/** 「自动发私信：昨天 5 条，成功 5 条；今天 2 条，成功 1 条」；没自动发过就是空 */
export const autoSentText = (sent?: AiManagerCreatorShop['autoSent']) => {
  const text = ([['昨天', sent?.yesterday], ['今天', sent?.today]] as const).flatMap(([day, item]) => (item?.sent ? [`${day} ${item.sent} 条，成功 ${item.ok} 条`] : [])).join('；')
  return text ? `自动发私信：${text}` : ''
}

/** 达人日报推飞书的文字（一店一段） */
export function creatorReportText(report: AiManagerCreatorReport) {
  return report.shops.map((shop) => [
    `${shop.shopName} 昨天达人成交 ${money(shop.gmv, shop.currency)}${shop.prevGmv ? `（${shop.gmv >= shop.prevGmv ? '+' : ''}${Math.round(((shop.gmv - shop.prevGmv) / shop.prevGmv) * 100)}%）` : ''}`,
    `· 新出单达人 ${shop.newSellers.length} 位`,
    `· 待审样品 ${shop.pendingSamples} 份${shop.needLook ? `，${shop.needLook} 份要你看` : ''}`,
    `· ${shop.overdue} 人超期没发视频${shop.nudgeToday ? `，今天可以催 ${shop.nudgeToday} 人` : ''}`,
    `· ${shop.repliesWaiting} 条消息没回`,
    ...(autoSentText(shop.autoSent) ? [`· ${autoSentText(shop.autoSent)}`] : []),
  ].join('\n')).join('\n\n')
}

/** 手机 / 网页电脑不在线时排队的审样品、回消息：电脑上线后执行 */
export async function applyCreatorDecision(decision: { kind: 'creatorSample'; shopId: string; applyId: string; action: 'approve' | 'reject' } | { kind: 'creatorReply'; shopId: string; conversationId: string; text: string; zh?: string }) {
  const m = await mods()
  if (decision.kind === 'creatorSample') {
    m.outreach.creatorOutreachService.samplesStart({ shopId: decision.shopId, items: [{ applyId: decision.applyId, action: decision.action, reason: decision.action === 'reject' ? 1 : undefined }], name: '手机上审样品' })
    return
  }
  const thread = await m.inbox.inboxService.send({ shopId: decision.shopId, conversationId: decision.conversationId, text: decision.text, zh: decision.zh })
  // 没确认发出去：手机上要看得到，不能显示成「已回复」
  if (thread?.messages.at(-1)?.state === 'unsure') throw new Error(plainProblem('INBOX_SEND_UNSURE'))
}
