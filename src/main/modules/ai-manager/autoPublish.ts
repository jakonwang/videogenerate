/**
 * 店长自动发布：每 10 分钟推一步。
 * 审核通过的成片 → 找到店铺商品、文案 → 排进每个号的可发时段 → 到点前 20 分钟才提交。
 * 同一条片子只发一次；中途改了主意（撤回审核、关掉开关）就不发；连着失败 2 次停掉那个号。
 * 一轮里不变的数据（任务、账号、商品、成片）只读一次；真要提交前再读一遍最新的审核结果、任务和账号。
 */
import { randomUUID } from 'node:crypto'
import { autoPublishRate, canRelease, SPOT_CHECK_EVERY, type AutoPublishPost, type AutoPublishRate, type AutoPublishSettings, type AutoPublishView, type PublishKind } from '../../../shared/autoPublish'
import { canPostDaily, DAILY_CHANNEL_MESSAGE, DAILY_MIN_SECONDS, DAILY_REPEAT_MS, dailyCaption } from '../../../shared/dailyPost'
import { guardClip, PUBLISH_HOLDS, type PublishHold } from '../../../shared/publishGuard'
import { isGeelarkAccount } from '../../../shared/geelark'
import { findBannedWords, type LaunchMarket } from '../../../shared/productLaunch'
import { codeFromTitle, normalizeProductCode } from '../../../shared/productCode'
import { musicQueries, musicSuits, pickMusic } from '../../../shared/publishMusic'
import { normalizeMatrixAccount, planMatrixSchedule, type MatrixAccountSettings } from '../../../shared/publishMatrix'
import type { ProductionResult } from '../../../shared/dailyProduction'
import { postStage } from '../../../shared/postStage'
import { VIRAL_KINDS, viralKindOf } from '../../../shared/viralKinds'
import { createJsonStore } from '../content-hub/stores'
import { watched } from './stateVersion'
import { clipChanged } from '../content-hub/clipStamp'
import { findStory, isStoryRef, storyCaption, storySpeaks, wrongLanguage } from '../content-hub/storyLinks'
import type { HitMusic } from '../content-hub/hitMusic'
import type { ContentItem, ReviewRecord } from '../content-hub/types'
import { isShowcaseRefusal } from '../tiktok-publisher/showcase'
import { leaning } from './ownLearning'
import { createClipGuard, markFileSent, recordRelease, type ClipFacts, type ClipGuard, type GuardClipInput } from './publishGuard'
import type { CreatokMusic, CreatokPublishTask } from '../tiktok-publisher/types'
import { automationAllowed } from '../../lib/teamGate'

/** 账号+商品 → 平台什么时候说过「橱窗里没有」；out：之后查橱窗确实没有；ok：后来又查到有了，就是用户加好了 */
type Refused = Record<string, { at: number; out?: boolean; ok?: boolean }>
type Db = { schemaVersion: 1; posts: AutoPublishPost[]; autoCount: number; failures: Record<string, number>; refused: Refused }
const store = watched(createJsonStore<Db>('ai-manager-publish.json', () => ({ schemaVersion: 1, posts: [], autoCount: 0, failures: {}, refused: {} }), (db) => ({
  schemaVersion: 1,
  posts: Array.isArray(db?.posts) ? db.posts : [],
  autoCount: Number(db?.autoCount) || 0,
  failures: db?.failures && typeof db.failures === 'object' ? db.failures : {},
  refused: db?.refused && typeof db.refused === 'object' ? db.refused : {},
})))

/** 早就处理完、从上面那份里挪出来的：只记发没发过，免得以后又当成新片子排一遍 */
const doneStore = watched(createJsonStore<{ schemaVersion: 1; refs: Record<string, 0 | 1> }>('ai-manager-publish-done.json', () => ({ schemaVersion: 1, refs: {} }), (db) => ({
  schemaVersion: 1,
  refs: db?.refs && typeof db.refs === 'object' ? db.refs : {},
})))

/** 一轮里同样的东西只读一次；不在推发布时照常每次现读 */
let memo: Map<string, Promise<unknown>> | null = null
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!memo) return load()
  if (!memo.has(key)) memo.set(key, load())
  return memo.get(key) as Promise<T>
}

type Deps = {
  now: () => number
  /** 把新做好的成片收进审核收件箱（要扫一遍内容库，只在推发布时做） */
  syncInbox: () => Promise<unknown>
  records: () => Promise<ReviewRecord[]>
  /** 商品 → 品类；合格率按品类单独算 */
  kinds: () => Promise<Map<string, PublishKind>>
  content: (ref: string) => Promise<ContentItem | null | undefined>
  /** 只有整条检查一个问题都没有才算过 */
  viral: (ref: string) => Promise<{ passed: boolean; caption?: string; look?: string } | null>
  /** 剧情创意的文案（当地语言）、有没有人说话 */
  story: (ref: string) => Promise<{ caption: string; speech: boolean; language?: string } | null>
  /** 留给用户抽看，别自动通过 */
  spotCheck: (ref: string) => Promise<unknown>
  autoApprove: (ref: string) => Promise<unknown>
  /** 这个号是哪个店的：看它以前发的带货视频；认不出就挂不了车，发不了 */
  shopOf: (uid: string) => Promise<string | undefined>
  /** more：同一款在这个店的其他在售链接 */
  shopProduct: (productId: string, uid: string) => Promise<{ id?: string; title?: string; reason?: string; more?: Array<{ id: string; title: string }> }>
  /** 这个号的橱窗里有没有这个商品；没查成是 undefined */
  inShowcase: (productId: string, uid: string) => Promise<boolean | undefined>
  tasks: () => Promise<CreatokPublishTask[]>
  /** 成片有没有声音 */
  media: (path: string) => Promise<{ hasAudio: boolean; durationSec: number }>
  /** 当地爆款正在用的音乐：这条片子照着拍的那条在最前，其他按播放量排 */
  hotMusic: (market: string, ref: string) => Promise<HitMusic[]>
  /** 这首能不能用；later = 这会儿没查成 */
  hotSong: (musicId: string, uid: string) => Promise<{ music?: CreatokMusic; later?: boolean }>
  /** 趁没事先查两首备着 */
  warmMusic: (market: string, uid: string) => Promise<unknown>
  searchMusic: (query: string, uid: string) => Promise<CreatokMusic[]>
  /** 自己发过的片子按号、按音乐的成绩 */
  learned: () => Promise<ProductionResult[]>
  createTask: (path: string, defaults: Partial<CreatokPublishTask>) => Promise<CreatokPublishTask>
  updateTask: (id: string, patch: Partial<CreatokPublishTask>) => Promise<unknown>
  removeTask: (id: string) => Promise<unknown>
  submit: (id: string) => Promise<CreatokPublishTask | undefined>
  accounts: () => Promise<MatrixAccountSettings[]>
  pauseAccount: (uid: string) => Promise<unknown>
  /** 这条照谁拍的、和哪些是同一批画面、是不是同一个文件 */
  facts: (guard: ClipGuard, clip: GuardClipInput, tasks: CreatokPublishTask[], accounts: AutoPublishSettings['accounts']) => Promise<ClipFacts>
  markSent: (path: string, at: number) => Promise<unknown>
  /** 日常发的播放：视频编号 → 播放量，读不到就没有 */
  views: (videoIds: string[]) => Promise<Map<string, number>>
}
const publisher = async () => (await import('../tiktok-publisher/service')).creatokPublisherService
const matrix = async () => (await import('../tiktok-publisher/matrix')).publishMatrixService
const inbox = async () => (await import('../content-hub/reviewInbox')).reviewInbox
const taskRepo = async () => (await import('../tiktok-publisher/repo')).creatokPublisherRepo

const defaultDeps: Deps = {
  now: () => Date.now(),
  syncInbox: async () => (await inbox()).sync(),
  records: async () => (await inbox()).records(),
  kinds: async () => new Map((await (await import('../products/repo')).productsRepo.list()).map((item) => [item.id, viralKindOf(item) || 'other'])),
  content: async (ref) => (await import('../content-hub/contentIndex')).contentIndex.get(ref),
  viral: async (ref) => {
    if (!ref.startsWith('viral:')) return null
    const { viralShootService } = await import('../viral-shoot/service')
    const jobs = await once('viral', async () => new Map((await viralShootService.list()).map((item) => [`viral:${item.id}`, item])))
    const job = jobs.get(ref)
    return job ? { passed: job.status === 'done', caption: job.card?.captions[0], look: `${job.card?.room || ''} ${job.card?.light || ''}` } : null
  },
  story: async (ref) => {
    const job = isStoryRef(ref) ? await findStory({ ref }) : undefined
    return job ? { caption: storyCaption(job), speech: storySpeaks(job), language: job.language } : null
  },
  spotCheck: async (ref) => (await inbox()).markSpotCheck(ref),
  autoApprove: async (ref) => (await inbox()).decide({ ref, decision: 'approved', note: '检查全过，店长自动通过', learn: false, by: 'auto' }),
  shopOf: (uid) => once(`shop:${uid}`, async () => {
    const { storeProductsService } = await import('../store-products/service')
    const sent = (await once('sent', async () => (await taskRepo()).list()))
      .filter((task) => task.connectionUid === uid && task.productId && task.state === 'published')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 50)
      .map((task) => String(task.productId))
    if (!sent.length) return undefined
    const before = await storeProductsService.byProductIds([...new Set(sent)])
    return sent.map((id) => before.find((row) => String(row.productId) === id)?.shopKey).find(Boolean)
  }),
  shopProduct: async (productId, uid) => {
    const { productsRepo } = await import('../products/repo')
    const { storeProductsService } = await import('../store-products/service')
    const product = (await once('products', () => productsRepo.list())).find((item) => item.id === productId)
    if (!product) return { reason: '商品库里找不到这个商品' }
    const ids = product.tiktokProductIds || []
    const rows = await once(`rows:${productId}`, async () => [...(ids.length ? await storeProductsService.byProductIds(ids) : []), ...(await storeProductsService.style(product.name))].filter((row) => row.status === 'live' && !row.conflict && titleAgrees(row.title, product.name)))
    if (!rows.length) return { reason: '店里没找到这个款号的在售商品（标题和商家编码款号不一致的不算，先到「确认同款」定下来），挂不了车' }
    if (isGeelarkAccount(uid)) return { id: String(rows[0]!.productId), title: rows[0]!.title }
    // 同一款常常两个店都有：挂的必须是这个号那个店的，看它以前发的是哪个店
    const shopKey = await deps.shopOf(uid)
    if (!shopKey) return { reason: '不知道这个号是哪个店的，先用它手动发一条带货视频' }
    const [best, ...more] = rows.filter((row) => row.shopKey === shopKey).sort((a, b) => (b.sold || 0) - (a.sold || 0)).map((row) => ({ id: String(row.productId), title: row.title }))
    return best ? { ...best, more } : { reason: '这个号的店里没有这款的在售商品，挂不了车' }
  },
  inShowcase: async (productId, uid) => (await import('../tiktok-publisher/showcase')).inShowcase(productId, uid),
  tasks: async () => (await taskRepo()).list(),
  media: async (path) => (await import('../ffmpeg/probe')).probeMedia(path),
  hotMusic: async (market, ref) => (await import('../content-hub/hitMusic')).hitMusic.list(market, ref),
  hotSong: async (musicId, uid) => (await import('../content-hub/hitMusic')).hitMusic.song(musicId, uid),
  warmMusic: async (market, uid) => (await import('../content-hub/hitMusic')).hitMusic.warm(market, uid),
  searchMusic: async (query, uid) => (await publisher()).music(query, uid),
  learned: async () => (await import('./dailyProduction')).dailyProduction.learned(),
  createTask: async (path, defaults) => (await (await publisher()).createDraftsFromPaths({ paths: [path], defaults }))[0]!,
  updateTask: async (id, patch) => (await publisher()).updateTask(id, patch),
  removeTask: async (id) => (await publisher()).removeTask(id),
  submit: async (id) => (await (await publisher()).submit([id]))[0],
  accounts: async () => (await matrix()).accounts(),
  pauseAccount: async (uid) => (await matrix()).saveAccounts([{ uid, paused: true }]),
  facts: (guard, clip, tasks, accounts) => guard.facts(clip, tasks, accounts),
  markSent: markFileSent,
  views: async (videoIds) => {
    const { creatorHubRepo } = await import('../tiktok-creator-hub/repo')
    return new Map(creatorHubRepo.listVideos().filter((item) => videoIds.includes(String(item.itemId))).map((item) => [String(item.itemId), item.views]))
  },
}
let deps = defaultDeps
/** 没给 facts 的测试当作「照着别人拍的、不像」，不去读真文件 */
export function setAutoPublishTestDependencies(next: Partial<Deps>) { deps = { ...defaultDeps, facts: async () => ({ source: { none: true }, kin: [] }), markSent: async () => undefined, ...next }; store.resetCache() }

const DAY = 24 * 3_600_000
const SUBMIT_AHEAD_MS = 20 * 60_000
const MIN_LEAD_MS = 5 * 60_000
const PAUSE_AFTER_FAILURES = 2
/** 处理完的留最近这么多条给界面看；还没发的一条都不挪走 */
const KEEP_POSTS = 500
const HOT_WAIT_MS = 3 * 3_600_000
const SENT = new Set<CreatokPublishTask['state']>(['published', 'queued', 'scheduled', 'publishing'])
const OPEN = new Set<AutoPublishPost['status']>(['blocked', 'scheduled'])
const message = (error: unknown) => String((error as Error)?.message || error || '出错了').slice(0, 200)
const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0)

/** 文案：新拍法自带的那句；没有就用这个号上次发布用的 */
function captionFor(own: string | undefined, uid: string, tasks: CreatokPublishTask[]) {
  if (own?.trim()) return own.trim().slice(0, 150)
  const last = tasks
    .filter((task) => task.state === 'published' && task.connectionUid === uid && task.videoTitle?.trim() && !/^[a-z]{1,3}-?\d+$/i.test(task.videoTitle.trim()))
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
  return last?.videoTitle?.trim() || ''
}

/** 同品类里这个号、这首歌卖得怎么样；数不够的是 0，不影响先后 */
async function leaningOf(dim: 'account' | 'music', productId?: string) {
  const [results, kinds] = await Promise.all([once('learned', () => deps.learned().catch(() => [])), once('kinds', () => deps.kinds().catch(() => new Map<string, PublishKind>()))])
  const kind = kinds.get(productId || '')
  const known = new Map(results.filter((item) => item.dim === dim && item.kind === kind).map((item) => [item.key, leaning(item)]))
  return (key: string) => known.get(key) || 0
}

/** 没声音的片子配一首：先当地爆款正在用的（自己用过卖得好的往前、卖得差的往后），再按风格去音乐库搜；近 7 天用过的先换别的，实在没有新的才重复 */
async function musicFor(uid: string, market: string, ref: string, look: string, videoSec: number, round: Round, waited: number, productId?: string) {
  const used = new Map<string, number>()
  for (const task of round.tasks.values()) {
    if (!task.music?.id || task.state === 'cancelled') continue
    const id = String(task.music.id)
    used.set(id, Math.max(used.get(id) || 0, Date.parse(task.scheduleAt || '') || task.updatedAt))
  }
  let repeat: CreatokMusic | undefined
  let failed: unknown
  const recent = (id: string) => (used.get(id) || 0) >= deps.now() - 7 * DAY
  // 每次都现找：在这个号的音乐库里找得到才能用
  const search = (query: string) => once(`music:${uid}:${query}`, () => deps.searchMusic(query, uid).catch((error) => { failed = error; return [] as CreatokMusic[] }))
  const lean = await leaningOf('music', productId)
  const hits = (await deps.hotMusic(market, ref).catch(() => [])).filter((hit) => !recent(hit.musicId)).sort((a, b) => lean(b.musicId) - lean(a.musicId))
  let later = 0
  for (const hit of hits) {
    const song = await once(`hot:${uid}:${hit.musicId}`, () => deps.hotSong(hit.musicId, uid))
    if (song.music && musicSuits(song.music, videoSec, true)) return song.music
    if (song.later && ++later >= 3) break
  }
  // 音乐库一时查不了不等于没有热门的：先等等，等久了再按风格搜，不能一直不发
  if (later && waited < HOT_WAIT_MS) throw new Error('热门音乐这会儿查不了，过会儿自动再试')
  for (const query of musicQueries(look, ref)) {
    const best = pickMusic(await search(query), used, videoSec)
    if (best && !recent(String(best.id))) return best
    repeat ||= best
  }
  if (!repeat && failed) throw new Error(`音乐库没搜成：${message(failed)}`)
  return repeat
}

/** 商家编码会填错（标题是 A-1005 四叶草，编码却写 A-1000）：标题写着别的款号就不挂，宁可不发也不挂错 */
export const titleAgrees = (title: string | undefined, code: string) => {
  const own = codeFromTitle(title)
  return !own || !codeFromTitle(code) || own === normalizeProductCode(code)
}

/** 别处自动建的空草稿：没账号、没商品、没时间，也没交给过平台、没人改过。只有这种才能接过来接着排 */
export const isEmptyDraft = (task: CreatokPublishTask) => task.state === 'draft' && task.createdBy === 'ai_producer' && task.kind !== 'photo'
  && ![task.connectionUid, task.productId, task.scheduleAt, task.remoteJobId, task.assetId, task.preparedVideo, task.tiktokVideoId, task.geelarkShareLink, task.error, task.precheck, task.matrixBatchId, task.matrixSourceId, task.variant, task.localize].some(Boolean)
  && task.updatedAt - task.createdAt < 5_000

/** 交出去以后平台说没发成的、没发成后你自己重新交了的，照实改过来；只改说法，不会重发 */
function settle(post: AutoPublishPost, task: CreatokPublishTask | undefined, now: number) {
  if (post.status === 'failed' && task && SENT.has(task.state)) return Boolean(Object.assign(post, { status: 'published', reason: undefined, at: now }))
  if (post.status !== 'published') return false
  if (task?.state === 'failed') Object.assign(post, { status: 'failed', reason: `平台收下了，但没发出去：${task.error?.message || '没说原因'}`, at: now })
  else if (task?.state === 'cancelled') Object.assign(post, { status: 'skipped', reason: '在发布平台那边取消了', at: now })
  else return false
  return true
}

type Booked = { ref?: string; uid: string; at: number; productId?: string; free?: boolean }
/** 一轮开始时读一次；自己建的、改的、删的跟着更新 */
type Round = { tasks: Map<string, CreatokPublishTask>; booked: Map<string, Booked>; rules: MatrixAccountSettings[]; /** 账号+商品 → 最近一次发成功 */ sent: Map<string, number>; guard: ClipGuard }

const pairKey = (uid: string, productId: string) => `${uid}|${productId}`
/** 平台当场退回来的：没建成任务，肯定没发出去 */
const refusedOutright = (task: CreatokPublishTask) => task.state === 'failed' && !task.remoteJobId && !task.error?.resultUnknown && isShowcaseRefusal(task.error)
const showcaseReason = (title: string, names: string[]) => `在 TikTok 把「${title}」加进 ${names.join(' 或 ')} 的橱窗${names.length > 1 ? '（加一个就行）' : ''}，加好了会自动接着发`
const isShowcaseReason = (reason?: string) => /的橱窗/.test(reason || '')

/** 真发成功过，之后也没被拒过 */
const provenPair = (uid: string, productId: string | undefined, round: Round, refused: Refused) => (round.sent.get(pairKey(uid, productId || '')) || 0) > (refused[pairKey(uid, productId || '')]?.at || 0)

/** 这个号现在发不了这款：橱窗里没有。真发成功过的不用查；被拒过的，查到加好了、你手动发成了、或过了一天再试 */
async function notInShowcase(uid: string, productId: string, round: Round, refused: Refused) {
  if (isGeelarkAccount(uid) || provenPair(uid, productId, round, refused)) return false
  const last = refused[pairKey(uid, productId)]
  const listed = await deps.inShowcase(productId, uid).catch(() => undefined)
  if (!last || last.ok) return listed === false
  if (listed === false) last.out = true
  else if (listed && last.out) last.ok = true
  return !last.ok && (listed === false || deps.now() - last.at < DAY)
}

function track(round: Round, id: string, task?: CreatokPublishTask) {
  round.booked.delete(id)
  if (!task) return void round.tasks.delete(id)
  round.tasks.set(id, task)
  if (task.state === 'published' && task.connectionUid && task.productId) {
    const key = pairKey(task.connectionUid, task.productId)
    round.sent.set(key, Math.max(round.sent.get(key) || 0, task.updatedAt))
  }
  const at = Date.parse(task.scheduleAt || '')
  // 前天以前的不影响今天的条数和间隔
  if (task.connectionUid && at > deps.now() - 2 * DAY && !['failed', 'cancelled'].includes(task.state)) round.booked.set(id, { ref: task.sourceRef, uid: task.connectionUid, at, productId: task.localProductId, free: task.noCart })
}

async function startRound(): Promise<Round> {
  const [tasks, rules] = await Promise.all([deps.tasks(), deps.accounts()])
  const round: Round = { tasks: new Map(), booked: new Map(), rules, sent: new Map(), guard: createClipGuard() }
  for (const task of tasks) track(round, task.id, task)
  return round
}

const accountRules = (known: MatrixAccountSettings[], uid: string) => known.find((entry) => entry.uid === uid) || normalizeMatrixAccount(uid)

/** 日常发有自己的条数，不受这个号带货条数限制，间隔、时段照样守 */
const slotRules = (known: MatrixAccountSettings[], uid: string, daily: boolean) => (daily ? { ...accountRules(known, uid), dailyLimit: 50 } : accountRules(known, uid))

/** 发过这么多款才算「主力号」 */
const MAIN_STYLES = 5

/** 排在这个时间，前一条或后一条是不是同一款 */
function besideSame(existing: Booked[], at: number, productId?: string) {
  if (!productId) return false
  let before: Booked | undefined
  let after: Booked | undefined
  for (const entry of existing) {
    if (entry.at <= at && (!before || entry.at > before.at)) before = entry
    if (entry.at > at && (!after || entry.at < after.at)) after = entry
  }
  return before?.productId === productId || after?.productId === productId
}

function findSlot(settings: AutoPublishSettings, posts: AutoPublishPost[], round: Round, now: number, ref: string, productId: string | undefined, skip: Set<string>, proven: Set<string>, lean: (uid: string) => number, daily = false, last?: string) {
  const booked = [...round.booked.values()].filter((entry) => entry.ref !== ref)
  const accounts = settings.accounts
    .map((item) => ({ ...item, rules: slotRules(round.rules, item.uid, daily), existing: booked.filter((entry) => entry.uid === item.uid) }))
    .filter((item) => !item.rules.paused && !skip.has(item.uid))
    .map((item) => ({ ...item, load: item.existing.filter((entry) => entry.at > now - DAY && Boolean(entry.free) === daily).length - lean(item.uid) }))
  if (!accounts.length) return null
  const perDay = new Map<number, number>()
  for (const post of posts) {
    if (post.ref === ref || post.daily || !post.scheduleAt || (post.status !== 'scheduled' && post.status !== 'published')) continue
    const day = dayStart(Date.parse(post.scheduleAt))
    perDay.set(day, (perDay.get(day) || 0) + 1)
  }
  let startAt = now + SUBMIT_AHEAD_MS + MIN_LEAD_MS
  // 日常发每个号每天单独数，不看总条数
  const full = (item: { existing: Booked[] }, day: number) => daily && item.existing.filter((entry) => entry.free && dayStart(entry.at) === day).length >= settings.daily.perDay
  for (let i = 0; i < 30; i += 1) {
    const slots = accounts.flatMap((item) => planMatrixSchedule({ items: [{ key: item.uid, uid: item.uid }], accounts: [item.rules], existing: item.existing, startAt, jitterMinutes: 0 }).slots
      .map((slot) => ({ ...slot, name: item.name, load: item.load, day: dayStart(slot.at), same: Number(besideSame(item.existing, slot.at, productId)), fresh: Number(!proven.has(item.uid)), late: Number(item.uid === last) })).filter((slot) => !full(item, slot.day)))
    // 同一天里：先挑这款真发成功过的号，再挑不会连着发同一款的，再给最近排得少的号（卖得好的号当成少排了一条、差的当成多排了一条，别的号照样轮得到）；实在错不开也照排，不往后拖
    const best = slots.sort((a, b) => a.late - b.late || a.day - b.day || a.fresh - b.fresh || a.same - b.same || a.load - b.load || a.at - b.at)[0]
    if (!best) {
      if (!daily) return null
      startAt = dayStart(startAt) + DAY + 3_600_000
      continue
    }
    if (daily || (perDay.get(best.day) || 0) < settings.perDay) {
      // 先比号，再错开几分钟：随机的那几分钟不能决定发哪个号，都一样就按你选的顺序
      const { rules, existing } = accounts.find((item) => item.uid === best.uid)!
      return { ...best, at: planMatrixSchedule({ items: [{ key: best.uid, uid: best.uid }], accounts: [rules], existing, startAt }).slots[0]?.at ?? best.at }
    }
    startAt = best.day + DAY + 3_600_000
  }
  return null
}

/** 发过的款最多的那个号：没发过的新款先给别的号，免得全堆在它上面 */
function busiestAccount(settings: AutoPublishSettings, round: Round) {
  const counts = settings.accounts.map(({ uid }) => ({ uid, count: [...round.sent.keys()].filter((key) => key.startsWith(`${uid}|`)).length })).sort((a, b) => b.count - a.count)
  return counts.length > 1 && counts[0]!.count >= MAIN_STYLES && counts[0]!.count > counts[1]!.count ? counts[0]!.uid : undefined
}

/**
 * 前面空出位置（上限调高、有人撤回）就把后面的往前挪：号、音乐、商品都不变，只改时间。
 * 不动的：规则定下来之前排的、你自己改过时间的、快到点要交的、日常发的。同一款不挪到同一天。
 */
async function pullForward(settings: AutoPublishSettings, posts: AutoPublishPost[], round: Round, save: () => Promise<unknown>) {
  const now = deps.now()
  const soonest = now + SUBMIT_AHEAD_MS + MIN_LEAD_MS
  const queue = posts.filter((post) => post.status === 'scheduled' && post.guarded && !post.kept && !post.pinned && !post.daily)
    .sort((a, b) => Date.parse(a.scheduleAt || '') - Date.parse(b.scheduleAt || ''))
  let moved = 0
  for (const post of queue) {
    const task = round.tasks.get(post.taskId || '')
    const at = Date.parse(post.scheduleAt || '')
    // 任务上的时间和这里对不上：你在发布页改过，不碰
    if (task?.state !== 'draft' || task.scheduleAt !== post.scheduleAt || task.connectionUid !== post.uid || !(at > soonest) || !settings.accounts.some((item) => item.uid === post.uid)) continue
    const rules = accountRules(round.rules, post.uid!)
    if (rules.paused) continue
    const existing = [...round.booked.entries()].filter(([id, entry]) => id !== task.id && entry.uid === post.uid).map(([, entry]) => entry)
    const perDay = new Map<number, number>()
    for (const other of posts) {
      if (other === post || other.daily || !other.scheduleAt || (other.status !== 'scheduled' && other.status !== 'published')) continue
      const day = dayStart(Date.parse(other.scheduleAt))
      perDay.set(day, (perDay.get(day) || 0) + 1)
    }
    // 至少提前一个间隔才挪，免得来回改几分钟
    const latest = at - rules.minGapMinutes * 60_000
    const product = task.localProductId
    let startAt = soonest
    for (let i = 0; i < 40 && startAt <= latest; i += 1) {
      const slot = planMatrixSchedule({ items: [{ key: post.ref, uid: post.uid! }], accounts: [rules], existing, startAt }).slots[0]
      if (!slot || slot.at > latest) break
      const day = dayStart(slot.at)
      const same = product && existing.some((entry) => entry.productId === product && dayStart(entry.at) === day)
      if (same || (perDay.get(day) || 0) >= settings.perDay) { startAt = day + DAY + 3_600_000; continue }
      const scheduleAt = new Date(slot.at).toISOString()
      await deps.updateTask(task.id, { scheduleAt })
      track(round, task.id, { ...task, scheduleAt })
      Object.assign(post, { scheduleAt, at: now })
      moved += 1
      await save()
      break
    }
  }
  return moved
}

/** 下一条排谁：剩得最多的款先排，但不和刚排的那条同款；同款里先通过的先排 */
function takeNext(waiting: AutoPublishPost[], products: Map<string, string>, last: string) {
  const left = new Map<string, number>()
  for (const post of waiting) left.set(products.get(post.ref) || '', (left.get(products.get(post.ref) || '') || 0) + 1)
  let pick = 0
  let most = 0
  waiting.forEach((post, index) => {
    const product = products.get(post.ref) || ''
    const count = left.get(product)!
    if ((!product || product !== last) && count > most) { pick = index; most = count }
  })
  return waiting.splice(pick, 1)[0]
}

/** 这里管发的：复刻线，和你亲自点了通过的剧情创意 */
const publishes = (record: { line: string; ref?: string; by?: string }) => record.line === 'clone' || (isStoryRef(record.ref) && record.by !== 'auto')
const STORY_GONE = '剧情创意的任务读不到了，先不发'

type Step = { settings: AutoPublishSettings; market: LaunchMarket; db: Db; approved: Set<string>; records: Map<string, ReviewRecord>; round: Round; save: () => Promise<unknown> }

/** 过一遍两道关；同一个文件的没有放行按钮 */
async function guardOf(post: AutoPublishPost, path: string, productId: string | undefined, { settings, records, round }: Pick<Step, 'settings' | 'records' | 'round'>) {
  const facts = await deps.facts(round.guard, { ref: post.ref, path, productId, assetId: records.get(post.ref)?.archivedAssetId, taskId: post.taskId, now: deps.now() }, [...round.tasks.values()], settings.accounts)
  if (facts.twin) return { twin: facts.twin, only: undefined, note: undefined, holds: [], kin: facts.kin, unsent: false }
  const accounts = settings.accounts.map((item) => ({ ...item, paused: accountRules(round.rules, item.uid).paused }))
  return { ...guardClip({ source: facts.source, kin: facts.kin, history: facts.history, home: settings.homes[productId || '']?.uid, accounts, released: post.released, now: deps.now() }), kin: facts.kin, unsent: !facts.history?.length }
}
/** 成片重做过、正在重做：先撤下来，你重新点通过才再排；以前的放行和旧排期都不算数了 */
const recall = (post: AutoPublishPost, reason: string) => Object.assign(post, { status: 'skipped' as const, recalled: true, scheduleAt: undefined, taskId: undefined, holds: undefined, released: undefined, releasedAt: undefined, kept: undefined, guarded: undefined, note: undefined, reason, at: deps.now() })
const REDONE = '成片重做过，等你重新审核'
const TWIN_REASON = { sent: '和已经发过的是同一个文件，不重复发', planned: '和另一条排着的是同一个文件，不重复发' }

async function advance(post: AutoPublishPost, { settings, market, db, approved, records, round, save }: Step) {
  const { posts, failures, refused } = db
  const now = deps.now()
  const block = (reason: string, holds?: PublishHold[]) => Object.assign(post, { status: 'blocked', reason, holds, scheduleAt: undefined, at: now })
  // 定规则之前就排好的：照原来的时间和号发
  if (post.status === 'scheduled' && post.taskId && !post.guarded) post.kept = true
  let adopt: CreatokPublishTask | undefined
  if (!post.taskId) {
    const made = [...round.tasks.values()].filter((item) => item.sourceRef === post.ref && item.state !== 'cancelled')
    // 上次建完任务、还没来得及记下就退出了：接着用那条，不再建一条
    const mine = made.find((item) => post.scheduleAt && item.scheduleAt === post.scheduleAt && item.connectionUid === post.uid)
    if (mine) post.taskId = mine.id
    else if (made.length && made.every(isEmptyDraft)) adopt = made[0]
    else if (made.length) return Object.assign(post, { status: 'skipped', reason: '这条已经另外建了发布任务，不重复发', at: now })
  }
  const task = post.taskId ? round.tasks.get(post.taskId) : undefined
  if (post.taskId) {
    if (!task || task.state === 'cancelled') return Object.assign(post, { status: 'skipped', reason: '发布任务被删了', at: now })
    if (SENT.has(task.state)) return Object.assign(post, { status: 'published', reason: undefined, at: now })
    // 你自己点了提交，正在交：这一轮不碰
    if (task.state === 'uploading') return post
    if (task.state === 'result_unknown') return Object.assign(post, { status: 'failed', reason: '不确定有没有发出去，先到 TikTok 看一眼，别直接重发', at: now })
    // 停在这儿等的时候你自己又建了一条：不再替你发，免得一条片子发两个号
    if (post.status === 'blocked' && [...round.tasks.values()].some((item) => item.id !== task.id && item.sourceRef === post.ref && item.state !== 'cancelled' && !isEmptyDraft(item))) return Object.assign(post, { status: 'skipped', reason: '这条已经另外建了发布任务，不重复发', at: now })
  }
  if (!approved.has(post.ref)) {
    if (task) {
      await deps.removeTask(task.id)
      track(round, task.id)
    }
    return Object.assign(post, { status: 'skipped', reason: '你撤回了审核', at: now })
  }
  if (post.daily && !settings.daily.on) return Object.assign(post, { reason: '「日常发」没打开，先不发' })
  const due = Date.parse(post.scheduleAt || '')
  const onTime = post.status === 'scheduled' && task && due - now >= MIN_LEAD_MS && settings.accounts.some((item) => item.uid === post.uid) ? task : undefined
  if (onTime && accountRules(round.rules, post.uid!).paused) return Object.assign(post, { reason: '这个号暂停了，恢复后才发' })
  // 排好了也再看一眼：橱窗里没有的注定被拒；配乐规则之前排的没声音又没配乐。都不提交，往下重新排
  const out = Boolean(onTime?.productId && await notInShowcase(post.uid!, onTime.productId, round, refused))
  const mute = Boolean(onTime && !post.daily && !isGeelarkAccount(post.uid) && !onTime.music?.id && !(await deps.media(onTime.sourceVideoPath).catch(() => ({ hasAudio: true }))).hasAudio)
  if (onTime && task && !out && !mute) {
    if (due - now > SUBMIT_AHEAD_MS) return Object.assign(post, { reason: isShowcaseReason(post.reason) ? post.reason : undefined })
    // 前面几条上传可能花了好几分钟：这期间你撤回了、停了号、自己发了，就先不提交，下一轮再看
    const [latest, tasks, rules] = await Promise.all([deps.records(), deps.tasks(), deps.accounts()])
    round.rules = rules
    const live = tasks.find((item) => item.id === task.id)
    if (latest.find((item) => item.ref === post.ref)?.decision !== (post.daily ? 'daily' : 'approved') || accountRules(rules, post.uid!).paused || live?.state !== task.state) return post
    // 排好以后别的号又发了同一批画面、或被标成和原片一样：交之前再过一遍。同一个文件的，老排期也不重复发
    for (const item of tasks) track(round, item.id, item)
    const check = await guardOf(post, task.sourceVideoPath, task.localProductId, { settings, records, round })
    if (check.twin === 'sent' || (check.twin && !post.kept)) return block(TWIN_REASON[check.twin])
    if (!post.kept && check.holds.length) return block(check.holds.map((item) => item.reason).join('；'), check.holds.map((item) => item.code))
    if (!post.kept && check.only && check.only !== post.uid) return block('这批画面或这一款改到别的号发了，下一轮换到那个号排')
    const record = latest.find((item) => item.ref === post.ref)
    if (record && clipChanged(record, task.sourceVideoPath)) {
      await deps.removeTask(task.id)
      track(round, task.id)
      return recall(post, REDONE)
    }
    let sent: CreatokPublishTask | undefined
    let reason = ''
    try { sent = await deps.submit(task.id) } catch (error) { reason = message(error) }
    if (sent) track(round, task.id, sent)
    if (sent && SENT.has(sent.state)) {
      failures[post.uid!] = 0
      await deps.markSent(task.sourceVideoPath, now).catch(() => undefined)
      return Object.assign(post, { status: 'published', reason: undefined, at: now })
    }
    // 橱窗里没有这款不是号的问题：不算连着失败，记下来先不往这个号排，下一轮换别的号或等你加
    if (sent?.productId && refusedOutright(sent)) {
      refused[pairKey(post.uid!, sent.productId)] = { at: now }
      return block(showcaseReason(post.title, [post.accountName || post.uid!]))
    }
    failures[post.uid!] = (failures[post.uid!] || 0) + 1
    const paused = failures[post.uid!]! >= PAUSE_AFTER_FAILURES
    if (paused) {
      await deps.pauseAccount(post.uid!).catch(() => undefined)
      round.rules = [...round.rules.filter((item) => item.uid !== post.uid), { ...accountRules(round.rules, post.uid!), paused: true }]
    }
    return Object.assign(post, { status: 'failed', reason: `${reason || sent?.error?.message || '提交失败'}${paused ? '（连着失败 2 次，这个号先停了）' : ''}`, at: now })
  }

  // 还没排，或者电脑关着把时间错过了：（重新）排
  const item = await deps.content(post.ref)
  if (!item?.mediaPath || item.mediaType !== 'video') return block('成片文件找不到了')
  const reviewed = records.get(post.ref)
  if (reviewed && clipChanged(reviewed, item.mediaPath)) {
    if (task) { await deps.removeTask(task.id); track(round, task.id) }
    return recall(post, REDONE)
  }
  const guard = await guardOf(post, item.mediaPath, item.productId, { settings, records, round })
  if (guard.twin === 'sent') {
    if (task) { await deps.removeTask(task.id); track(round, task.id) }
    return Object.assign(post, { status: 'skipped', reason: TWIN_REASON.sent, holds: undefined, scheduleAt: undefined, at: now })
  }
  post.productId = item.productId
  post.note = guard.note
  if (guard.twin) return block(TWIN_REASON.planned)
  if (!post.kept && guard.holds.length) return block(guard.holds.map((entry) => entry.reason).join('；'), guard.holds.map((entry) => entry.code))
  const only = post.kept ? post.uid : guard.only
  if (post.daily) return await planDaily(post, item, only, guard.kin, { settings, market, db, approved, records, round, save }, task, adopt)
  // 这个号挂不了这款的车、橱窗里没有这款，就换下一个号，都不行才停下
  const skip = new Set<string>()
  const proven = new Set<string>()
  const links = new Map<string, Array<{ id?: string; title?: string }>>()
  let reason = ''
  for (const { uid } of settings.accounts) {
    if (accountRules(round.rules, uid).paused) continue
    if (only && uid !== only) { skip.add(uid); continue }
    const found: Awaited<ReturnType<Deps['shopProduct']>> = item.productId ? await deps.shopProduct(item.productId, uid) : { reason: '这条片子没有对应商品，挂不了车' }
    if (!isGeelarkAccount(uid) && !(found.id && found.title)) {
      skip.add(uid)
      reason ||= found.reason || '没读到店铺商品的名称，先同步一次店铺商品'
      continue
    }
    const worked = (link: { id?: string }) => Number(provenPair(uid, link.id, round, refused))
    const list = [found, ...(found.more || [])].sort((a, b) => worked(b) - worked(a))
    links.set(uid, list)
    if (worked(list[0]!)) proven.add(uid)
  }
  const lean = await leaningOf('account', item.productId)
  // 哪个号都没发过的新款，主力号排最后；别的号都发不了才用它
  const last = !only && guard.unsent && !proven.size ? busiestAccount(settings, round) : undefined
  const missing: string[] = []
  let slot: ReturnType<typeof findSlot>
  let product: { id?: string; title?: string } | undefined
  for (;;) {
    slot = findSlot(settings, posts, round, now, post.ref, item.productId, skip, proven, lean, false, last)
    if (!slot) return block(missing.length ? showcaseReason(post.title, missing) : reason || '选的账号都暂停了，或排不出时间')
    for (const link of links.get(slot.uid) || []) {
      if (link.id && await notInShowcase(slot.uid, link.id, round, refused)) continue
      product = link
      break
    }
    if (product) break
    skip.add(slot.uid)
    missing.push(slot.name)
  }
  // 换号发也说一声：原来那个号的橱窗要你去加
  const moved = post.uid !== slot.uid && post.accountName && (out || (post.status === 'blocked' && (isShowcaseReason(post.reason) || isShowcaseRefusal({ message: post.reason })))) ? `${post.accountName} 的橱窗里没有这款，换到 ${slot.name} 发` :
    slot.uid === last && missing.length ? `新款想先给 ${missing.join('、')}，但橱窗里没有，就用 ${slot.name} 发；想分过去，先把新款加进橱窗` : undefined
  const viral = await deps.viral(post.ref)
  const story = await deps.story(post.ref)
  // 读不到就不知道有没有人说话，不能随便配音乐
  if (!story && isStoryRef(post.ref)) return block(STORY_GONE)
  const foreign = wrongLanguage(story?.language, market)
  if (foreign) return block(foreign)
  // 台词里有不能写进文案的词（价格之类）：改用这个号上次的文案
  const own = story ? (findBannedWords(story.caption, market).length ? undefined : story.caption) : viral?.caption
  const caption = own?.trim() ? captionFor(own, slot.uid, []) : await once(`caption:${slot.uid}`, async () => captionFor(undefined, slot.uid, [...round.tasks.values()]))
  if (!caption) return block('没有发布文案，先手动发一条，之后照着用')
  const banned = findBannedWords(caption, market)
  if (banned.length) return block(`文案里有不能用的词：${banned.join('、')}`)
  // 新拍法的成片没有声音，直接发出去就是一条无声视频
  let music = story?.speech ? undefined : task?.music
  // 剧情创意有人说话的不配：平台的音乐会盖住原声，又调不了音量。只上字幕的照样配
  if (story?.speech) {
    if (!(await deps.media(item.mediaPath)).hasAudio) return block('这条应该有人说话，但成片没有声音，先不发')
  // 换了号要重新搜：换的号不一定能用原来那首
  } else if (!isGeelarkAccount(slot.uid) && (!music?.id || task?.connectionUid !== slot.uid)) {
    const media = await deps.media(item.mediaPath)
    if (!media.hasAudio || story) {
      post.musicSince ||= now
      music = await musicFor(slot.uid, market, post.ref, viral?.look || '', media.durationSec, round, now - post.musicSince, item.productId)
      if (!music) return block('音乐库里没搜到合适的音乐，先不发，下一轮再搜')
    }
  }
  const scheduleAt = new Date(slot.at).toISOString()
  const fields: Partial<CreatokPublishTask> = {
    noCart: undefined,
    connectionUid: slot.uid,
    connectionName: slot.name,
    ...(product.id ? { productId: product.id, productTitle: product.title } : {}),
    videoTitle: caption,
    ...(music ? { music } : story?.speech ? { music: undefined, speech: true as const } : {}),
    scheduleAt,
    localProductId: item.productId,
    sourceRef: post.ref,
    aiGenerated: true,
    createdBy: 'ai_producer',
  }
  if (!await saveTask(post, item.mediaPath, fields, { task, adopt, round, save })) return post
  return Object.assign(post, { status: 'scheduled', guarded: post.kept ? undefined : true, holds: undefined, reason: moved, uid: slot.uid, accountName: slot.name, scheduleAt, music: music?.title ? { title: music.title, author: music.author } : undefined, at: now })
}

/** 把排好的写进发布任务：改原来那条、接手空草稿、或新建；草稿被人动过就不碰，返回 false */
async function saveTask(post: AutoPublishPost, path: string, fields: Partial<CreatokPublishTask>, { task, adopt, round, save }: { task?: CreatokPublishTask; adopt?: CreatokPublishTask; round: Round; save: () => Promise<unknown> }) {
  const now = deps.now()
  const planned = { uid: fields.connectionUid, scheduleAt: fields.scheduleAt, guarded: post.kept ? undefined : true as const }
  if (task) {
    // 被退回来过的：当新的一条重新交
    if (task.state === 'failed') Object.assign(fields, { state: 'draft', error: undefined, assetId: undefined, preparedVideo: undefined, operationId: randomUUID(), idempotencyKey: randomUUID() })
    // 成片重做后可能换了文件名：路径也要跟着换
    Object.assign(fields, { sourceVideoPath: path })
    await deps.updateTask(task.id, fields)
    track(round, task.id, { ...task, ...fields })
  } else if (adopt) {
    // 接手前再看一眼最新的：这期间你动过它、或多了一条别的，就不碰
    const live = (await deps.tasks()).filter((item) => item.sourceRef === post.ref && item.state !== 'cancelled')
    if (!live.some((item) => item.id === adopt.id) || !live.every(isEmptyDraft)) {
      Object.assign(post, { status: 'skipped', reason: '这条已经另外建了发布任务，不重复发', at: now })
      return false
    }
    Object.assign(post, planned)
    await save()
    Object.assign(fields, { sourceVideoPath: path })
    await deps.updateTask(adopt.id, fields)
    track(round, adopt.id, { ...adopt, ...fields })
    post.taskId = adopt.id
  } else {
    // 先记下要排到哪，再建任务：正好在中间退出，下次按这个认出来
    Object.assign(post, planned)
    await save()
    const made = await deps.createTask(path, fields)
    track(round, made.id, made)
    post.taskId = made.id
  }
  return true
}

/** 日常发：不挂车，不用知道是哪个店的号；文案去掉价格和买的话 */
async function planDaily(post: AutoPublishPost, item: ContentItem, only: string | undefined, kin: ClipFacts['kin'], step: Step, task?: CreatokPublishTask, adopt?: CreatokPublishTask) {
  const { settings, market, db, round, save } = step
  const now = deps.now()
  const block = (reason: string) => Object.assign(post, { status: 'blocked', reason, holds: undefined, scheduleAt: undefined, at: now })
  const media = await deps.media(item.mediaPath!)
  if (media.durationSec < DAILY_MIN_SECONDS) return block(`这条只有 ${Math.round(media.durationSec * 10) / 10} 秒，不到 ${DAILY_MIN_SECONDS} 秒，不发`)
  const accounts = settings.accounts.filter((entry) => !only || entry.uid === only)
  const able = accounts.filter((entry) => canPostDaily(entry.uid))
  if (!able.length) return block(DAILY_CHANNEL_MESSAGE)
  if (!media.hasAudio) return block('这条没有声音，云手机的号配不了音乐，先不发')
  // 同一款的日常、几乎一样的画面，7 天内只发一条
  const last = Math.max(0, ...kin.map((entry) => entry.at), ...[...round.tasks.values()]
    .filter((entry) => entry.id !== post.taskId && entry.noCart && item.productId && entry.localProductId === item.productId && !['failed', 'cancelled'].includes(entry.state))
    .map((entry) => Date.parse(entry.scheduleAt || '') || entry.updatedAt))
  if (last && now < last + DAILY_REPEAT_MS) return block('同一款或几乎一样的画面 7 天内发过了，过几天再发')
  const slot = findSlot({ ...settings, accounts: able }, db.posts, round, now, post.ref, item.productId, new Set(), new Set(), () => 0, true)
  if (!slot) return block('选的账号都暂停了，或排不出时间')
  const own = (await deps.story(post.ref))?.caption || (await deps.viral(post.ref))?.caption
  const caption = dailyCaption(captionFor(own, slot.uid, [...round.tasks.values()]), [item.productName]) || '✨'
  const banned = findBannedWords(caption, market)
  if (banned.length) return block(`文案里有不能用的词：${banned.join('、')}`)
  const scheduleAt = new Date(slot.at).toISOString()
  const fields: Partial<CreatokPublishTask> = {
    noCart: true, connectionUid: slot.uid, connectionName: slot.name, productId: undefined, productTitle: undefined, videoTitle: caption, scheduleAt,
    localProductId: item.productId, sourceRef: post.ref, aiGenerated: true, createdBy: 'ai_producer',
  }
  if (!await saveTask(post, item.mediaPath!, fields, { task, adopt, round, save })) return post
  return Object.assign(post, { status: 'scheduled', guarded: true, holds: undefined, reason: undefined, uid: slot.uid, accountName: slot.name, scheduleAt, music: undefined, at: now })
}

/** 处理完的太多就挪走旧的；还没发的、等你重新点头的都留着 */
async function trimPosts() {
  const closed = (await store.read()).posts.filter((post) => !OPEN.has(post.status) && !post.recalled)
  if (closed.length <= KEEP_POSTS + 100) return
  const old = closed.sort((a, b) => b.at - a.at).slice(KEEP_POSTS)
  await doneStore.mutate((done) => { for (const post of old) done.refs[post.ref] = post.status === 'published' ? 1 : 0 })
  const refs = new Set(old.map((post) => post.ref))
  await store.mutate((saved) => { saved.posts = saved.posts.filter((post) => !refs.has(post.ref)) })
}

/** 没点开看过就批量通过的不算，免得一次全选就把「检查全过的自动发」解锁了；退回的照算，重做过的把以前那次打回也算上 */
const reviewRate = (records: ReviewRecord[]) => autoPublishRate(records.flatMap((item) => [item, ...(item.past || []).map((old) => ({ ...item, by: undefined, unseen: undefined, ...old }))]).filter((item) => !(item.unseen && item.decision === 'approved')))

/** 每个品类自己的合格率。商品已经删掉的都是只做耳环那时候的，算耳环；但说不清品类的不自动通过 */
async function rateByKind(records: ReviewRecord[]) {
  const kinds = await deps.kinds()
  const kindOf = (record: ReviewRecord): PublishKind => kinds.get(record.productId || '') ?? 'earring'
  const rates = new Map<PublishKind, AutoPublishRate>(VIRAL_KINDS.map((kind) => [kind, reviewRate(records.filter((item) => kindOf(item) === kind))]))
  return { rates, unlocked: (record: ReviewRecord) => !(record.productId && !kinds.has(record.productId)) && rates.get(kindOf(record))?.unlocked === true }
}

/** 自动发布会接手这条吗：开着、选了号、打开以后才通过的复刻成片、剧情创意。别处就不要再给它建草稿，建了反而发不出去 */
export const autoPublishTakes = (settings: AutoPublishSettings, record: Pick<ReviewRecord, 'line' | 'decidedAt' | 'by'> & { ref?: string }) =>
  settings.mode !== 'off' && settings.accounts.length > 0 && Boolean(settings.since) && publishes(record) && (record.decidedAt || 0) >= settings.since

/** 按选中账号各自的规则（一天几条、间隔、时段、暂停、养号期）算今天整天最多能发几条；认不出是哪个店的号发不了，不算；读不到账号算 0 */
export async function publishCapacity(settings: AutoPublishSettings): Promise<number> {
  try {
    if (settings.mode === 'off' || !settings.accounts.length) return 0
    const known = await deps.accounts()
    const today = dayStart(deps.now())
    let total = 0
    for (const { uid } of settings.accounts) {
      if (!isGeelarkAccount(uid) && !(await deps.shopOf(uid))) continue
      const rules = accountRules(known, uid)
      const items = Array.from({ length: rules.dailyLimit }, (_, index) => ({ key: String(index), uid }))
      // 用真正排发布的那套规则排一整天，数出来和实际一致（随机错开按平均算）
      total += planMatrixSchedule({ items, accounts: [rules], startAt: today, random: () => 0.5 }).slots.filter((slot) => dayStart(slot.at) === today).length
    }
    return Math.min(total, settings.perDay)
  } catch {
    return 0
  }
}

/** 指定号手动排（Claude 的 publish）也过同样的关；返回为什么不能发，能发返回空串。人点过「照样发」的按放行的算 */
export async function publishBlock(clip: GuardClipInput, uid: string, tasks: CreatokPublishTask[], settings: AutoPublishSettings): Promise<string> {
  const post = (await store.read()).posts.find((item) => item.ref === clip.ref)
  const [rules, facts] = await Promise.all([deps.accounts(), deps.facts(createClipGuard(), clip, tasks, settings.accounts)])
  if (facts.twin) return TWIN_REASON[facts.twin]
  const accounts = [...settings.accounts, { uid, name: '' }].filter((item, index, all) => all.findIndex((entry) => entry.uid === item.uid) === index)
    .map((item) => ({ ...item, name: item.name || tasks.find((task) => task.connectionUid === item.uid && task.connectionName)?.connectionName || item.uid, paused: accountRules(rules, item.uid).paused }))
  const result = guardClip({ source: facts.source, kin: facts.kin, history: facts.history, home: settings.homes[clip.productId || '']?.uid, accounts, released: post?.released, now: deps.now() })
  if (result.holds.length) return result.holds.map((item) => item.reason).join('；')
  return result.only && result.only !== uid ? `这条只能用 ${accounts.find((item) => item.uid === result.only)?.name || result.only} 发，不能换号` : ''
}

let running = false

export const autoPublish = {
  /** 排好时间、到点会自己发的任务（发布页标「已排期」用）；自动发布的号被去掉的不算 */
  async queuedTaskIds(settings: AutoPublishSettings): Promise<string[]> {
    const { posts } = await store.read()
    return posts.flatMap((post) => (post.status === 'scheduled' && post.taskId && post.scheduleAt && settings.accounts.some((item) => item.uid === post.uid) ? [post.taskId] : []))
  },

  async view(): Promise<AutoPublishView> {
    const db = await store.read()
    const { rates } = await rateByKind(await deps.records()).catch(() => ({ rates: new Map<PublishKind, AutoPublishRate>() }))
    const now = deps.now()
    const tasks = new Map((db.posts.some((post) => post.status === 'published' || post.status === 'failed') ? await deps.tasks().catch(() => []) : []).map((task) => [task.id, task]))
    const posts = db.posts.map((saved): AutoPublishPost => {
      const post = { ...saved }
      const task = tasks.get(post.taskId || '')
      settle(post, task, post.at)
      if (post.status !== 'published') return post
      const stage = postStage(task || { scheduleAt: post.scheduleAt, updatedAt: post.at }, now)
      return { ...post, stage, videoId: task?.tiktokVideoId, reason: stage === 'late' ? task?.postCheck?.reason : undefined }
    })
    const seen = posts.filter((post) => post.daily && post.videoId)
    if (seen.length) {
      const views = await deps.views(seen.map((post) => post.videoId!)).catch(() => new Map<string, number>())
      for (const post of seen) post.views = views.get(post.videoId!)
    }
    const rank = { blocked: 0, scheduled: 1, failed: 2, published: 3, skipped: 4 }
    return {
      rate: rates.get('earring') || autoPublishRate([]),
      kinds: VIRAL_KINDS.flatMap((kind) => (kind !== 'earring' && rates.get(kind)?.reviewed ? [{ kind, ...rates.get(kind)! }] : [])),
      posts: posts.sort((a, b) => rank[a.status] - rank[b.status] || b.at - a.at).slice(0, 30),
    }
  },

  /** 做好没发的：没审的、通过了还没发的（要和 tick 认的范围一致）。拿来定店长今天还出不出片，剧情创意是你自己做的，不算 */
  async stock(settings: AutoPublishSettings) {
    const [db, done, all] = await Promise.all([store.read(), doneStore.read(), deps.records()])
    const records = all.filter((item) => item.line === 'clone')
    const open = db.posts.filter((post) => OPEN.has(post.status) && !post.daily && !isStoryRef(post.ref))
    const known = new Set([...db.posts.map((post) => post.ref), ...Object.keys(done.refs)])
    // 日常发的不算带货的存货；审核记录在、成片已经删掉的不算
    const live = async (items: ReviewRecord[]) => {
      let count = 0
      for (const item of items) if (await deps.content(item.ref)) count += 1
      return count
    }
    const fresh = records.filter((item) => item.decision === 'approved' && settings.since && (item.decidedAt || 0) >= settings.since && !known.has(item.ref))
    return { pending: await live(records.filter((item) => item.decision === 'pending')), waiting: open.length + await live(fresh), stuck: open.filter((post) => post.status === 'blocked').length }
  },

  /** 推一步；没打开、没选账号就什么都不做，已经排好的也不提交 */
  async tick(settings: AutoPublishSettings, market: LaunchMarket, claude = false) {
    const result = { published: 0, failed: 0 }
    if (running || !automationAllowed() || settings.mode === 'off' || !settings.accounts.length || !settings.since) return result
    running = true
    memo = new Map()
    try {
      const now = deps.now()
      await deps.syncInbox()
      const db = structuredClone(await store.read())
      const known = new Set([...db.posts.map((post) => post.ref), ...Object.keys((await doneStore.read()).refs)])
      const reviews = await deps.records()
      let records = reviews.filter(publishes)
      const autoRefs = new Set(records.filter((item) => item.by === 'auto').map((item) => item.ref))

      // 合格率够了：检查全过的自己通过，每 5 条留 1 条给用户抽看；一天不超过上限
      const { unlocked } = await rateByKind(records)
      if (settings.mode === 'checked') {
        let room = settings.perDay - db.posts.filter((post) => post.auto && post.at >= dayStart(now)).length
        for (const record of records.filter((item) => item.decision === 'pending' && !isStoryRef(item.ref) && unlocked(item) && item.firstSeenAt >= settings.since && !item.spotCheck && !(claude && item.claude?.ok === false))) {
          if (room <= 0 || !automationAllowed()) break
          if (!(await deps.viral(record.ref))?.passed) continue
          db.autoCount += 1
          if (db.autoCount % SPOT_CHECK_EVERY === 0) {
            await deps.spotCheck(record.ref)
            continue
          }
          await deps.autoApprove(record.ref)
          autoRefs.add(record.ref)
          room -= 1
        }
        records = (await deps.records()).filter(publishes)
      }

      const approved = new Set(records.filter((item) => item.decision === 'approved').map((item) => item.ref))
      // 你点了「只当日常发」的：哪条线做的都收，单独排，不挂车
      const daily = reviews.filter((item) => item.decision === 'daily')
      const dailyRefs = new Set(daily.map((item) => item.ref))
      const flagged = new Set(claude ? records.filter((item) => item.decision === 'pending' && item.claude?.ok === false).map((item) => item.ref) : [])
      for (const post of db.posts) {
        if (post.status !== 'skipped' || !post.recalled || !reviews.some((item) => item.ref === post.ref && item.decision === (post.daily ? 'daily' : 'approved') && (item.decidedAt || 0) >= post.at)) continue
        Object.assign(post, { status: 'blocked', recalled: undefined, taskId: undefined, scheduleAt: undefined, reason: undefined })
      }
      // 已经建过发布任务的（你自己发的、草稿里的）不再动；自动建的空草稿没人会补，接过来排
      const round = await startRound()
      for (const post of db.posts) settle(post, round.tasks.get(post.taskId || ''), now)
      for (const task of round.tasks.values()) {
        if (task.state !== 'failed' || !task.connectionUid || !task.productId || !isShowcaseRefusal(task.error)) continue
        const key = pairKey(task.connectionUid, task.productId)
        if (task.updatedAt > (db.refused[key]?.at || 0)) db.refused[key] = { at: task.updatedAt }
      }
      // 以前因为橱窗被退回、记成失败的：不算号的失败，接着等橱窗或换号
      for (const post of db.posts) {
        const task = round.tasks.get(post.taskId || '')
        if (post.status !== 'failed' || !post.uid || !task || !refusedOutright(task) || !isShowcaseRefusal({ message: post.reason })) continue
        db.failures[post.uid] = Math.max(0, (db.failures[post.uid] || 0) - 1)
        Object.assign(post, { status: 'blocked', scheduleAt: undefined })
      }
      // 改了主意：带货改成日常、或日常改回带货，没交出去的撤下来重新排
      for (const post of db.posts) {
        const daily = dailyRefs.has(post.ref) || (approved.has(post.ref) ? undefined : post.daily)
        if (daily === post.daily || post.status === 'published' || post.status === 'failed') continue
        if (post.taskId && round.tasks.get(post.taskId) && !['draft', 'ready', 'failed'].includes(round.tasks.get(post.taskId)!.state)) continue
        if (OPEN.has(post.status) && post.taskId && round.tasks.has(post.taskId)) {
          await deps.removeTask(post.taskId)
          track(round, post.taskId)
        }
        Object.assign(post, { daily: daily || undefined, status: 'blocked', reason: undefined, taskId: undefined, uid: undefined, accountName: undefined, scheduleAt: undefined, holds: undefined, released: undefined, kept: undefined, pinned: undefined, guarded: undefined, music: undefined })
      }
      const used = new Set([...round.tasks.values()].filter((task) => task.state !== 'cancelled' && !isEmptyDraft(task)).map((task) => task.sourceRef))
      for (const record of [...records.filter((item) => item.decision === 'approved'), ...daily]) {
        if ( (record.decidedAt || 0) < settings.since || known.has(record.ref) || used.has(record.ref)) continue
        const item = await deps.content(record.ref)
        db.posts.push({ ref: record.ref, title: item?.productName || item?.title || '', productId: item?.productId, status: 'blocked', auto: autoRefs.has(record.ref) || undefined, daily: record.decision === 'daily' || undefined, at: now })
      }

      const save = () => store.mutate((saved) => {
        // 这一步期间用户点了「不发了」，以用户的为准
        const cancelled = new Map(saved.posts.filter((entry) => entry.status === 'skipped' && !entry.recalled).map((entry) => [entry.ref, entry.daily]))
        // 这期间用户点了「照样发」的也留着
        const released = new Map(saved.posts.filter((entry) => entry.released).map((entry) => [entry.ref, entry]))
        for (const entry of db.posts) if (released.has(entry.ref) && !entry.released) Object.assign(entry, { released: released.get(entry.ref)!.released, releasedAt: released.get(entry.ref)!.releasedAt })
        saved.posts = db.posts.map((entry) => (cancelled.has(entry.ref) && cancelled.get(entry.ref) === entry.daily && OPEN.has(entry.status) ? { ...entry, status: 'skipped' as const } : entry))
        saved.failures = db.failures
        saved.refused = db.refused
        saved.autoCount = db.autoCount
      })
      // 前面有空位先往前补；补不成不影响下面照常发
      await pullForward(settings, db.posts, round, save).catch(() => undefined)
      // 先推已经排好的（快到点的在前），再把没排的岔开款排进去
      const queued = db.posts.filter((post) => post.status === 'scheduled').sort((a, b) => Date.parse(a.scheduleAt || '') - Date.parse(b.scheduleAt || ''))
      const waiting = db.posts.filter((post) => post.status === 'blocked' && !post.daily)
      // 带货的先排，日常的挑剩下的时间
      const spare = db.posts.filter((post) => post.status === 'blocked' && post.daily).sort((a, b) => a.at - b.at)
      const products = new Map<string, string>()
      for (const post of waiting) products.set(post.ref, (await deps.content(post.ref))?.productId || '')
      const byRef = new Map([...reviews, ...records].map((item) => [item.ref, item]))
      let last = [...round.booked.values()].sort((a, b) => b.at - a.at)[0]?.productId || ''
      // 排到一半换成员登录了：剩下的店主回来再排
      while (automationAllowed() && (queued.length || waiting.length || spare.length)) {
        const post = queued.shift() || (waiting.length ? takeNext(waiting, products, last)! : spare.shift()!)
        const mark = () => [post.status, post.taskId, post.uid, post.scheduleAt].join('|')
        const before = mark()
        const waited = post.status === 'blocked' && isShowcaseReason(post.reason)
        try {
          await advance(post, { settings, market, db, approved: post.daily ? dailyRefs : approved, records: byRef, round, save })
          if (post.status === 'skipped' && flagged.has(post.ref)) Object.assign(post, { recalled: true, reason: 'Claude 觉得有问题，等你看；你点通过就重新排' })
        } catch (error) {
          post.reason = message(error)
        }
        if (post.status === 'scheduled' && products.has(post.ref)) last = products.get(post.ref)!
        if (post.status === 'published') result.published += 1
        // 等你加橱窗的也提醒，只提醒一次
        if (post.status === 'failed' || (!waited && post.status === 'blocked' && isShowcaseReason(post.reason))) result.failed += 1
        // 有进展的每条做完就存：中途退出也不会重复建任务、重复提交；没动的最后一起存
        if (mark() !== before) await save()
      }
      await save()
      await trimPosts()
      const uid = settings.accounts.find((item) => !isGeelarkAccount(item.uid))?.uid
      if (uid) await deps.warmMusic(market, uid).catch(() => undefined)
      return result
    } finally {
      running = false
      memo = null
    }
  },

  /** 已经发出去了 */
  async isSent(ref: string) {
    return (await store.read()).posts.some((post) => post.ref === ref && post.status === 'published') || (await doneStore.read()).refs[ref] === 1
  },

  /** 按成片编号或发布任务编号找，不动任何东西 */
  async find(key: string) {
    return (await store.read()).posts.find((item) => item.ref === key || item.taskId === key)
  },

  /** 改已经排好的时间：任务和这里一起改，不然到点会按旧时间提交 */
  async move(taskId: string, scheduleAt: string) {
    if (running) throw new Error('正在排发布，等几秒再改')
    const post = (await store.read()).posts.find((item) => item.taskId === taskId)
    if (post?.status !== 'scheduled') throw new Error('这条不在自动发布的排期里了')
    await deps.updateTask(taskId, { scheduleAt })
    await store.mutate((db) => {
      const saved = db.posts.find((item) => item.taskId === taskId && item.status === 'scheduled')
      if (saved) Object.assign(saved, { scheduleAt, pinned: true, at: deps.now() })
    })
  },

  /** 人看过以后点「照样发」：只放行当时列出来的那几条，留一条记录，下一轮去排。Claude 的技能里没有这个 */
  async release(ref: string) {
    if (running) throw new Error('正在排发布，等几秒再点')
    const at = deps.now()
    const row = await store.mutate((db) => {
      const post = db.posts.find((item) => item.ref === ref)
      if (!post || !canRelease(post)) throw new Error('这条现在不能点「照样发」')
      const codes = post.holds!.filter((code) => PUBLISH_HOLDS.includes(code))
      const reason = post.reason || ''
      Object.assign(post, { released: [...new Set([...(post.released || []), ...codes])], releasedAt: at, holds: undefined, reason: '你点了「照样发」，10 分钟内排进去' })
      return { ref, title: post.title, codes, reason, at }
    })
    await recordRelease(row)
    return true
  },

  /** 成片要重做：没交出去的先撤下来，做好重新审核再排；正在交的不让重做 */
  async holdForRedo(ref: string) {
    if (running) throw new Error('正在排发布，等几秒再点')
    running = true
    try {
      const post = (await store.read()).posts.find((item) => item.ref === ref)
      const tasks = (await deps.tasks()).filter((task) => task.id === post?.taskId || task.sourceRef === ref)
      if (tasks.some((task) => ['uploading', 'publishing', 'result_unknown'].includes(task.state))) throw new Error('这条正在发布，不能重做')
      if (!post || !OPEN.has(post.status)) return
      const mine = tasks.find((task) => task.id === post.taskId)
      // 已经在平台那边排着的删了这里的记录也拦不住
      if (mine && SENT.has(mine.state)) throw new Error('这条已经交给平台了，不能重做')
      if (mine) await deps.removeTask(mine.id)
      await store.mutate((db) => {
        const saved = db.posts.find((item) => item.ref === ref)
        if (saved) recall(saved, '成片在重做，做好后要重新审核')
      })
    } finally {
      running = false
    }
  },

  async cancel(ref: string) {
    const post = (await store.read()).posts.find((item) => item.ref === ref)
    if (!post || !OPEN.has(post.status)) throw new Error('这条已经发出去或不在了')
    if (running) throw new Error('正在排发布，等几秒再点')
    if (post.taskId) await deps.removeTask(post.taskId)
    await store.mutate((db) => {
      const saved = db.posts.find((item) => item.ref === ref)
      if (saved) Object.assign(saved, { status: 'skipped', reason: '你取消了', at: deps.now() })
    })
    return true
  },
}
