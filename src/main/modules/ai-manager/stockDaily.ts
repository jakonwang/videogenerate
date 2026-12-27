/**
 * 「先挑图再拍」：按出片条数给各款图库补画 → 第二关和真货放大比 → 等你看一眼 → 合格的进图库。
 * 出片在 dailyProduction.ts，只从图库取图，没图就不拍。这里只管让图库里有图。
 *
 * 画图的任务存在「爆款拍法」里，图存在图库里，所以关软件再打开不会重画。
 * 这里另外只记：哪张图问过几次没答上来、哪条参考体检没成、哪款重新打开过。
 */
import { aiManagerDayKey } from '../../../shared/aiManager'
import { allocateProduction, productionDrawLimit, productionKindLimits, productionReviewLimit, DRAW_LIMIT_PER_CLIP, type ProductionRow } from '../../../shared/dailyProduction'
import { stockGroups, stockPoseLimit, STOCK_BLUR_REASON, stockDayStart, STOCK_DAYS, STOCK_MAX_SHOTS, type StockRefill, type ViralStockImage } from '../../../shared/viralImageStock'
import type { ViralKind } from '../../../shared/viralKinds'
import { isRingDesign } from '../../../shared/viralFacts'
import { LIKENESS_DOUBT, UNLIKE_REASON } from '../../../shared/viralLikeness'
import { isFirstImageFailure, viralMaxImages, type ViralShotAction } from '../../../shared/viralShoot'
import { sizeDoubtText, type SizeDoubt } from '../../../shared/sizeDoubt'
import type { StockJudgeInput, StockPanel, StockPanelRow, StockPickGroup } from '../../../shared/viralStockPanel'
import type { ReferenceVet } from '../../../shared/referenceVet'
import { luckyOrder, openingCloseness, SCRIPT_MIN_ORDERS, SCRIPT_NEAR, scriptFits, scriptFlat, scriptLook, type ViralScript } from '../../../shared/viralScripts'
import { createJsonStore } from '../content-hub/stores'
import { DRAWS_AT_ONCE } from '../viral-shoot/drawSignal'
import { imageStock } from '../viral-shoot/imageStock'
import { collectTick } from './referenceCollect'
import { scriptLibrary } from '../viral-shoot/scriptLibrary'
import {
  fetchReference, freshReferences, isPlatformDown, isUnsuitable, productionSnapshot, referenceHistory, referencesFor, stockRefsOf, unsuitableReferences, usedReferences, staleReferences,
  type ProductionContext, type ProductionReference, type ProductionWork,
} from './dailyProduction'
import { lessonsForKind, referenceSource } from './productionSources'
import { referenceVets, vetReferences } from './referenceVet'
import { automationAllowed } from '../../lib/teamGate'

/**
 * 软件挑过的还要人点一下才用。
 * 为什么是 true：第二关的考卷还没达标（docs/viral-daily-plan.md 第三节：坏图放过不超过 5%，好图误拦不超过 20%）。
 * 考过了再改成 false；不做成开关，免得没达标就被关掉。
 */
export const STOCK_NEEDS_YOU: boolean = true

const MINUTE = 60_000
const DAY = 86_400_000
/** 同时最多几款在画：画图有自己的位置，不占拍视频的「同时做几条」 */
const MAX_DRAWING = DRAWS_AT_ONCE
/** 一轮最多挑几组 */
const PICKS_PER_ROUND = 6
/** 没答上来隔多久再问；问满还没有就不要这张 */
const ASK_WAITS = [10 * MINUTE, 30 * MINUTE, 120 * MINUTE, 360 * MINUTE]
/** 这么多张都没答上来、这之后别的图也没有一张答上来：看图模型多半有问题，先不画新的 */
const ASK_STUCK = 3
/** 一款一天没画成这么多次就先停；参考不合适、画出来会重复的另算 */
const DRAW_FAILS = 2
/** 没画成的，隔这么久再给这款画；付过钱没拿到图的那条会接着做。一次比一次久 */
const AGAIN_WAITS = [10 * MINUTE, 30 * MINUTE, 120 * MINUTE]
/** 同一条一天最多自动接着做几次：平台一直超时，每次都可能再付一遍 */
const AGAIN_MAX = 2
/** 密钥不对、余额不够：等多久都没用，要你先去处理 */
const NEEDS_FIX = /HTTP 40[123]|密钥|余额|点数不足|unauthori[sz]ed|api key/i
/** 开画不到这么久就失败的，多半马上再画还是一样 */
const FAST_FAIL = MINUTE
const REFERENCE_WASTED = 3
const REFERENCE_TRIES = 3
/** 要用之前先体检排在最前面的几条；没看成的过一阵再看 */
const VET_AHEAD = 3
const VET_RETRY = 6 * 60 * MINUTE
/** 圈形耳环手里没有能照拍的脚本：一次多体检几条新的，一天加起来最多这么多 */
const VET_MORE = 8
const VET_MORE_PER_DAY = 40
/** 开画就报错（没花钱）：隔一阵再试，一天最多这么多次；参考没下载下来的不限次数，只隔一阵 */
const OPEN_WAITS = [30 * MINUTE, 120 * MINUTE]
const OPEN_FAILS = 3
const DOWNLOAD_WAIT = 30 * MINUTE
/** 备图看几天：今天、明天、后天都轮不到的款先不花钱画 */
const DRAW_AHEAD_DAYS = 3
/** 每款另外多备几条视频的图：和当天出几条分开算，有图被你否掉、参考撞了也不断供 */
export const STOCK_SPARE = 3
const PLATFORM_FAILS = 3
/** 连着这么多组付了钱却没拿到图，全店今天不再画 */
const PAID_FAILS = 3
const PAID_OUT = '画图平台超时，可能已扣费，明天再试'
const PLATFORM_WAIT = 30 * MINUTE
const STUCK_MS = 60 * MINUTE
const STILL_DRAWING = /^上一批还没画完/
const SAME_LOOK = /^这条参考的摆法和场景最近都拍过/

export type StockDraw = { id: string; productId: string; creativeId?: string; kind?: ViralKind; at: number; endedAt: number; status: ProductionWork['status']; error?: string; images: number; /** 其中这一轮以前（上次没拿到图、现在接着做）就画的 */ before?: number }
type Check = { tries: number; nextAt: number; ok?: true; doubt?: string; /** 它没答上来以后，别的图答上来了：是这张的事，不是看图模型坏了 */ alone?: true }
/** 这款没开成画：今天第几次、什么时候再试、为什么 */
type OpenFail = { at: number; count: number; until: number; why: string }
/** 一个画图任务画到第几张了：base 是 day 这天以前就画好的 */
type Drawn = { day: string; base: number; last: number }
/** 接着做过的画图任务：每次接着做是什么时候、那时已经画了几张 */
type Again = Record<string, Array<{ at: number; images: number }>>
type Db = {
  schemaVersion: 1
  /** 图 id → 第二关问到哪了 */
  checks: Record<string, Check>
  /** 参考 id → 到什么时候再体检 */
  vetFails: Record<string, number>
  /** 款 id → 什么时候重新打开的：之前没画成的不再算 */
  restarted: Record<string, number>
  /** 款 id → 没开成画的 */
  openFails: Record<string, OpenFail>
  /** 任务 id → 画了几张：跨零点的要分到实际画的那天 */
  drawn: Record<string, Drawn>
  /** 开过画图任务，关掉时要去停还没花钱的 */
  drawing: boolean
  /** 哪天、为了找能照拍的脚本多体检了几条 */
  vetMore: { day: string; count: number }
  again: Again
  /** 款 id → 填的尺寸看着只量了圈：先不画，等你改或确认 */
  sizeDoubts: Record<string, SizeDoubt & { at: number }>
  /** 款 id → 你确认过没填错的毫米数 */
  sizeSure: Record<string, number>
}
const record = <T>(value: unknown): Record<string, T> => (value && typeof value === 'object' ? (value as Record<string, T>) : {})
const store = createJsonStore<Db>('ai-manager-stock.json', () => ({ schemaVersion: 1, checks: {}, vetFails: {}, restarted: {}, openFails: {}, drawn: {}, drawing: false, vetMore: { day: '', count: 0 }, again: {}, sizeDoubts: {}, sizeSure: {} }), (db) => ({
  schemaVersion: 1, checks: record(db?.checks), vetFails: record(db?.vetFails), restarted: record(db?.restarted), openFails: record(db?.openFails), drawn: record(db?.drawn), drawing: db?.drawing === true, vetMore: { day: String(db?.vetMore?.day || ''), count: Number(db?.vetMore?.count) || 0 },
  again: Object.fromEntries(Object.entries(record(db?.again)).filter(([, list]) => Array.isArray(list))) as Again, sizeDoubts: record(db?.sizeDoubts), sizeSure: record(db?.sizeSure),
}))

type Deps = {
  needsYou: boolean
  /** 每款另外多备几条视频的图 */
  spare: number
  /** 同时最多几款在画 */
  drawing: number
  /** 一条最多算几张图 */
  perClip: number
  draws: () => Promise<StockDraw[]>
  /** images：已经画过几张 */
  stopDraw: (id: string, images: number) => Promise<unknown>
  refill: (input: { productId: string; kind: ViralKind; perDay: number; spare: number; avoidRefs: string[]; reference: { path: string; sourceRef: string } }) => Promise<{ jobIds: string[]; skipped?: string; stopped?: string }>
  /** 第二关；ok 是 null 就是没答上来 */
  check: (input: { batchId: string; productId: string; kind: ViralKind; imagePath: string; stop: () => boolean }) => Promise<{ ok: boolean | null; faults: string[]; dropped: string[]; /** 答了，但图里的首饰看不清 */ blind?: true; /** 和真货一样，但和原片拍法不一样 */ unlike?: string }>
  /** 是不是同一个人、同一个场景 */
  same: (input: { batchId: string; productId: string; paths: string[] }) => Promise<boolean | null>
  vet: (references: ProductionReference[]) => Promise<{ failed: Array<{ creativeId: string }> }>
  vets: () => Promise<Record<string, ReferenceVet>>
  /** 爆款脚本库：参考 id → 整条怎么拍的 */
  scripts: () => Promise<Record<string, ViralScript>>
  /** 各款认出来的款式和真实大小：看是不是圈形的、原片够不够近 */
  designs: () => Promise<Map<string, { design: string; mm?: number }>>
  /** 填的尺寸是不是只量了圈。null 没问题；undefined 没答上来，不拦 */
  sizeDoubt: (productId: string) => Promise<SizeDoubt | null | undefined>
  random: () => number
  /** 参考不够时去搜同类热门视频。间隔、当天额度它自己管 */
  collect: typeof collectTick
}
const defaultDeps: Deps = {
  needsYou: STOCK_NEEDS_YOU,
  spare: STOCK_SPARE,
  drawing: MAX_DRAWING,
  perClip: DRAW_LIMIT_PER_CLIP,
  draws: async () => (await import('./viralWork')).stockDrawJobs(),
  stopDraw: async (id, images) => {
    const { viralShootService } = await import('../viral-shoot/service')
    // 画完手上这张再停、合格的进图库，要 viral-shoot 那边支持；没有时画过的照旧画完，直接停会丢掉付过钱的图
    const { finishStock } = viralShootService as { finishStock?: (id: string) => Promise<unknown> }
    if (finishStock) return await finishStock(id)
    return images ? undefined : await viralShootService.stop(id)
  },
  refill: async ({ productId, kind, perDay, spare, avoidRefs, reference }) => {
    const { viralShootService } = await import('../viral-shoot/service')
    const [result] = await viralShootService.refillStock([{ productId, perDay, spare, avoidRefs, references: [reference], lessons: await lessonsForKind(kind, productId) }])
    return result!
  },
  check: async (input) => (await import('../viral-shoot/pickGate')).checkStockImage(input),
  same: async (input) => (await import('../viral-shoot/pickGate')).sameShoot(input),
  vet: (references) => vetReferences(references, { limit: references.length }),
  vets: referenceVets,
  scripts: () => scriptLibrary.list(),
  designs: () => scriptLibrary.designs(),
  sizeDoubt: async (productId) => (await import('../viral-shoot/sizeDoubt')).checkSizeDoubt(productId),
  random: Math.random,
  collect: collectTick,
}
let deps = defaultDeps

const message = (error: unknown) => String((error as Error)?.message || error || '出错了').slice(0, 200)
const today = (at: number, now: number) => aiManagerDayKey(at) === aiManagerDayKey(now)
const isOff = (context: ProductionContext) => !context.settings.enabled || !context.settings.pickFirst || !context.managerOn
/** 第二关写的部位名是英文，不给人看，只说看哪类问题；和原片比的本来就是中文，直接给人看 */
const doubtOf = (lines: string[]) => {
  const like = lines.filter((line) => line.startsWith(LIKENESS_DOUBT))
  const dropped = lines.filter((line) => !line.startsWith(LIKENESS_DOUBT))
  const real = !dropped.length ? [] : [dropped.some((line) => line.startsWith('extra in')) ? '好像多了小件，软件拿不准，请放大比一比' : '有细节软件拿不准，请放大比一比']
  return [...real, ...like].join('；') || undefined
}

let ticking = 0
/** 挑图单独占位：补画在下载参考、体检时，画好的照样马上挑 */
let picking = 0
/** 补画时又有新变化（画完一组、你点了图）：这一轮做完马上再看一遍 */
let again = false
/** 关掉了：正在问的下一步就停 */
let halted = false

type State = Awaited<ReturnType<typeof productionSnapshot>>
type Item = { row: ProductionRow; kind: ViralKind; perDay: number; /** 另外多备几条的图 */ spare: number; /** 今天该拍几条（不管有没有图） */ aim: number; plan: StockRefill; stopped?: string; busy: boolean; /** 还有参考能照着画 */ able: boolean; usable: boolean; why?: string }

/** 画图任务换成和出片一样的记录，只用来算「哪条参考用过」，不算出片条数 */
const drawWorks = (draws: StockDraw[]): ProductionWork[] => draws
  .filter((job) => !(job.status === 'removed' && !job.images))
  // 平台没给图的，参考还没用上
  .filter((job) => !(job.status === 'failed' && isPlatformDown(job.error)))
  .map((job) => ({ ref: `viral:${job.id}`, productId: job.productId, creativeId: job.creativeId, at: job.at, status: job.status, endedAt: job.endedAt, error: job.error, images: job.images, videos: 0 }))

/** 今天最近连着几组图，整组都因为拍法不像原片丢了。每组照的参考不同（同款 7 天不重复），连着几条都不像就别再花钱 */
function unlikeInRow(images: ViralStockImage[], productId: string, now: number, since = 0) {
  const batches = new Map<string, ViralStockImage[]>()
  for (const image of images) if (image.productId === productId && today(image.createdAt, now) && image.createdAt >= since) batches.set(image.batchId, [...(batches.get(image.batchId) || []), image])
  const list = [...batches.values()].sort((a, b) => b[0]!.createdAt - a[0]!.createdAt)
  const fine = list.findIndex((batch) => !batch.some((image) => image.dropped?.startsWith(UNLIKE_REASON)) || batch.some((image) => image.status !== 'discarded'))
  return fine < 0 ? list.length : fine
}

/** 这一次是什么时候开画的：接着做的算接着做的时候 */
const startedAt = (job: StockDraw, again: Again) => again[job.id]?.at(-1)?.at ?? job.at
/** 不是平台、也不是没画好，是这条参考用不了 */
const isWasted = (job: StockDraw) => !job.images && (isUnsuitable(job.error) || SAME_LOOK.test(job.error || ''))

/** 这款今天画图出过的问题：没画成的原因；参考接连不能用；刚没画成，什么时候再画 */
function drawTrouble(draws: StockDraw[], again: Again, productId: string, now: number, since = 0): { stopped?: string; wasted: boolean; until: number; why?: string } {
  const all = draws.filter((job) => job.productId === productId && job.status === 'failed' && startedAt(job, again) >= since && (today(startedAt(job, again), now) || today(job.endedAt, now)))
  const wasted = all.filter(isWasted)
  const lost = all.filter((job) => !isWasted(job)).sort((a, b) => b.endedAt - a.endedAt)
  const more = (job: StockDraw) => (again[job.id] || []).filter((one) => today(one.at, now) && one.at >= since).length
  // 没连上、没花钱的不算停的次数；付过钱的不管为什么没成都算，不然平台一直超时会一直付
  const real = lost.filter((job) => job.images > 0 || !isPlatformDown(job.error))
  // 你改好密钥、别的款画成了，就不用再一款一款点
  const fix = lost.find((job) => NEEDS_FIX.test(job.error || '') && !draws.some((other) => other.status === 'done' && other.images > 0 && other.endedAt > job.endedAt))
  const tired = real.find((job) => more(job) >= AGAIN_MAX)
  const last = real[0]
  const stopped = fix ? `画图平台用不了，先停这款，处理好再点重新开始：${fix.error}`
    : tired ? `今天接着做了 ${AGAIN_MAX} 次还是没画成，先停这款：${tired.error || '原因不明'}`
      : last && (real.length >= DRAW_FAILS || isFirstImageFailure(last.error)) ? `今天没画成，先停这款：${last.error || '原因不明'}` : undefined
  // 上次画成以后又连着没成几次
  const fine = Math.max(0, ...draws.filter((job) => job.productId === productId && job.status === 'done').map((job) => job.endedAt))
  const row = lost.filter((job) => job.endedAt > fine)
  const times = row.reduce((sum, job) => sum + 1 + more(job), 0)
  const until = row.length ? row[0]!.endedAt + AGAIN_WAITS[Math.min(times, AGAIN_WAITS.length) - 1]! : 0
  return { wasted: wasted.length >= REFERENCE_WASTED, until, ...(stopped ? { stopped } : {}), ...(until > now ? { why: `刚才没画成，${Math.ceil((until - now) / MINUTE)} 分钟后再画：${row[0]!.error || '原因不明'}` } : {}) }
}

/** 今天有没有连着几组付了钱却没拿到图（没花钱的不看）。出过一次，今天就不再画 */
function paidOut(draws: StockDraw[], again: Again, now: number) {
  // 同一条接着做，每次又付了钱的各算一次
  const rounds = draws.flatMap((job) => {
    const marks = again[job.id] || []
    const ends = [...marks.map((mark) => ({ ...mark, lost: true })), ...(job.status === 'done' || job.status === 'failed' ? [{ at: job.endedAt, images: job.images, lost: job.status === 'failed' && isPlatformDown(job.error) }] : [])]
    return ends.filter((one, n) => one.images > (ends[n - 1]?.images ?? 0) && today(one.at, now))
  }).sort((a, b) => a.at - b.at)
  let streak = 0
  for (const { lost } of rounds) {
    streak = lost ? streak + 1 : 0
    if (streak >= PAID_FAILS) return true
  }
  return false
}

/** 今天画了几张。跨零点还在画的：昨天看到时已经画好的归昨天，后面的归今天 */
function drawnOn(draws: StockDraw[], saved: Record<string, Drawn>, now: number) {
  const day = aiManagerDayKey(now)
  const count = new Map<string, number>()
  const drawn: Record<string, Drawn> = {}
  for (const job of draws) {
    // 以前就画完的不用再记；太久以前的，更新时间变了也不算今天
    const old = saved[job.id]
    if (job.status !== 'running' && (!today(job.endedAt, now) || (!old && job.at < now - 3 * DAY))) continue
    // 没见过它昨天画了几张的，这一轮的全算今天：宁可少画
    const base = !old ? (today(job.at, now) ? 0 : job.before || 0) : old.day === day ? old.base : old.last
    drawn[job.id] = { day, base, last: job.images }
    count.set(job.id, Math.max(0, job.images - base))
  }
  return { count, drawn }
}
async function saveDrawn(now: number) {
  const [db, draws] = await Promise.all([store.read(), deps.draws()])
  const { drawn } = drawnOn(draws, db.drawn, now)
  if (JSON.stringify(drawn) !== JSON.stringify(db.drawn)) await store.mutate((next) => { next.drawn = drawn })
}

/** 各款图库缺口，和现在为什么不能画。界面和补画用同一份 */
async function survey(state: State, context: ProductionContext, references: ProductionReference[] | null, results = state.db.results) {
  const { now, settings } = context
  const [db, draws, scripts] = await Promise.all([store.read(), deps.draws(), deps.scripts().catch((error) => { console.warn('[stock-daily] 脚本库没读到', message(error)); return {} as Record<string, ViralScript> })])
  const images = state.images || []
  const film = state.plan(references)
  const { rows } = film
  // 有图能拍的款没有参考也排得上，但画不了新的：能不能画看 wish
  const wishes = new Map(state.wish(references).rows.map((row) => [row.productId, row]))
  const canDraw = (row: ProductionRow) => { const skip = wishes.get(row.productId)?.skip; return !skip || skip === 'no_reference' }
  const open = rows.filter((row) => row.kind && canDraw(row))
  const avoidRefs = new Map(open.map((row) => [row.productId, stockRefsOf(images, row.productId, usedReferences(state.works, row.productId, now))]))
  const planOf = async (perDay: (id: string) => number) => new Map((await imageStock.plan(open.map(({ productId }) => ({ productId, perDay: perDay(productId), spare: perDay(productId) > 0 ? deps.spare : 0, avoidRefs: avoidRefs.get(productId)! })), { now })).map((plan) => [plan.productId, plan]))
  const before = await planOf(() => 0)

  const works = [...state.works, ...drawWorks(draws)]
  const rules = { works, bad: { ...state.bad, ...unsuitableReferences(works) }, results, history: referenceHistory(works, now, state.db.uses), now }
  const optionsOf = (row: ProductionRow, vets: Record<string, ReferenceVet>) => referencesFor({ id: row.productId, kind: row.kind! }, { ...rules, references: references || [], vets })
  const trouble = new Map(open.map(({ productId: id }) => {
    const found = drawTrouble(draws, db.again, id, now, db.restarted[id])
    const unlike = unlikeInRow(images, id, now, db.restarted[id]) >= REFERENCE_WASTED
    return [id, { ...found, unlike, wasted: found.wasted || unlike }]
  }))
  const doubtText = (id: string) => (db.sizeDoubts[id] ? sizeDoubtText(db.sizeDoubts[id]!) : undefined)
  const stoppedOf = (id: string) => doubtText(id) ?? before.get(id)!.stopped ?? trouble.get(id)!.stopped
  const able = new Set(open.filter((row) => !references || optionsOf(row, state.vets).length).map((row) => row.productId))
  const failOf = (id: string) => { const fail = db.openFails[id]; return fail && today(fail.at, now) ? fail : undefined }

  // 画图的钱只花在这几天轮得到的款上：停了的、今天画不了的不占；今天拍过的往后排
  const turn = open.filter(({ productId: id }) => able.has(id) && !stoppedOf(id) && !trouble.get(id)!.wasted && (failOf(id)?.count || 0) < OPEN_FAILS).sort((a, b) => a.taken - b.taken)
  const limits = productionKindLimits(settings.kinds)
  const taken = (list: ProductionRow[]) => list.reduce((sum, row) => sum + row.taken, 0)
  const limitOf = (days: number, but: ProductionRow[] = []) => Object.fromEntries(Object.entries(limits).map(([kind, limit]) => [kind, limit! * days - taken(rows.filter((row) => row.kind === kind && !but.includes(row)))])) as typeof limits
  const aims = allocateProduction(settings.perDay - film.total + taken(turn), turn.map((row) => ({ id: row.productId, started: row.taken, kind: row.kind })), limitOf(1, turn), settings.productMax)
  const ahead = allocateProduction(settings.perDay * DRAW_AHEAD_DAYS - film.total, turn.map((row) => ({ id: row.productId, started: 0, kind: row.kind })), limitOf(DRAW_AHEAD_DAYS), settings.productMax * DRAW_AHEAD_DAYS)
  // 款比条数多时，按平均每天几条备
  const share = (kind: ViralKind) => Math.min(settings.productMax, settings.perDay / turn.length, (limits[kind] ?? Infinity) / turn.filter((row) => row.kind === kind).length)
  const perDays = new Map(turn.map((row) => [row.productId, Math.min(ahead.get(row.productId)! / STOCK_DAYS, Math.max(aims.get(row.productId)!, share(row.kind!)))]))
  const plans = await planOf((id) => perDays.get(id) ?? 0)

  const unchecked = images.filter((image) => image.status === 'pending' && !image.picked)
  const running = draws.filter((job) => job.status === 'running')
  const lost = paidOut(draws, db.again, now)
  const items: Item[] = open.map((row) => {
    const id = row.productId
    const stopped = stoppedOf(id)
    const fail = failOf(id)
    const usable = Boolean(state.stocked?.usable.has(id))
    const noDraw = usable || running.some((job) => job.productId === id) || images.some((image) => image.productId === id && image.status === 'pending') ? undefined
      : lost ? PAID_OUT
      : trouble.get(id)!.unlike ? `今天连着 ${REFERENCE_WASTED} 条参考画出来都和原片拍法不一样，明天换别的参考再画`
      : trouble.get(id)!.wasted ? `今天换了 ${REFERENCE_WASTED} 条参考都不合适，明天换别的参考再画`
        : !able.has(id) ? !references?.some((item) => item.kind === row.kind) ? '没有同品类的爆款参考能照着画' : '能照着画的爆款参考都用过了，等有新的爆款再画'
          : trouble.get(id)!.why || fail?.why
    const why = stopped ? undefined : [state.stocked?.blocked.get(id), noDraw].filter(Boolean).join('；')
    return {
      row, kind: row.kind!, perDay: perDays.get(id) ?? 0, spare: perDays.get(id) ? deps.spare : 0, aim: aims.get(id) ?? row.taken, plan: plans.get(id)!, stopped, able: able.has(id), usable, ...(why ? { why } : {}),
      // 上一批没画完、没挑完的先等结果；刚没开成的过一阵再试
      busy: trouble.get(id)!.wasted || trouble.get(id)!.until > now || Boolean(fail && (fail.count >= OPEN_FAILS || fail.until > now)) || running.some((job) => job.productId === id) || unchecked.some((image) => image.productId === id),
    }
  })
  const waiting = stockGroups(images.filter((image) => image.status === 'pending' && image.picked)).sort((a, b) => a[0]!.createdAt - b[0]!.createdAt)

  const most = (kind?: ViralKind) => viralMaxImages(STOCK_MAX_SHOTS, kind)
  // 备用图按现在真正还缺的算，备齐了就不再放宽；再少也开得了一组
  const spareLack = items.reduce((sum, { stopped, able, spare, plan }) => sum + (stopped || !able ? 0 : Math.min(spare, Math.max(0, plan.missing - plan.pending))), 0)
  const limit = Math.max(productionDrawLimit(settings.perDay, deps.perClip, spareLack), ...open.map((row) => most(row.kind)))
  const { count } = drawnOn(draws, db.drawn, now)
  const drawnToday = [...count.values()].reduce((sum, images) => sum + images, 0)
  // 正在画的按最多还要画的张数先扣掉，才不会超。接着做的每轮重新给次数，以前画的不能抵
  const room = limit - drawnToday - running.reduce((sum, job) => sum + Math.max(0, most(job.kind) - (job.images - (job.before || 0))), 0)
  const stuck = unchecked.filter((image) => (db.checks[image.id]?.tries || 0) > 0 && !db.checks[image.id]?.ok && !db.checks[image.id]?.alone).length
  const ended = draws.filter((job) => job.status === 'done' || job.status === 'failed').sort((a, b) => b.endedAt - a.endedAt).slice(0, PLATFORM_FAILS)
  const down = ended.length === PLATFORM_FAILS && ended.every((job) => job.status === 'failed' && isPlatformDown(job.error)) && now < ended[0]!.endedAt + PLATFORM_WAIT
  const backlog = productionReviewLimit(settings.perDay)
  // 只看真想画的款：别的品类一组张数少、还开得了，也不能说成没到上限
  const wanting = items.filter((item) => !item.busy && !item.stopped && item.able && item.plan.draw > 0)
  const full = wanting.length > 0 && !running.length && wanting.every((item) => room < most(item.kind))
  const wait = waiting.length >= backlog ? `等你看的图有 ${waiting.length} 组，看到 ${backlog} 组以下再接着画`
    : full ? `今天已经画了 ${drawnToday} 张，再画一组可能超过一天 ${limit} 张的上限，明天接着画`
      : stuck >= ASK_STUCK ? `有 ${stuck} 张图问了看图模型没答上来，过一会自动再问，先不画新的`
        : lost ? `${PAID_OUT}：今天连着 ${PAID_FAILS} 组没拿到图`
        : down ? '画图平台连着几次没连上，歇 30 分钟再试'
          : undefined
  // 全店存货里各种摆法有几张；正在画的按参考的摆法先算上
  const tally = (list: ViralShotAction[]) => { const out = new Map<ViralShotAction, number>(); for (const pose of list) out.set(pose, (out.get(pose) || 0) + 1); return out }
  const lookOf = (id = '') => scriptLook(scripts[id], state.vets[id])
  const poses = tally([...images.filter((image) => image.status === 'pending' || image.status === 'ready').map((image) => image.pose), ...running.flatMap((job) => lookOf(job.creativeId)?.pose || [])])
  // 今天各款画过、拍过的都是什么开头：后面的尽量换别的
  const openings = tally([...new Set(works.filter((work) => today(work.at, now) && work.status !== 'failed').map((work) => work.creativeId))].flatMap((id) => lookOf(id)?.opening || []))
  // 今天开过画、图还在的各组，加上正在画的，都是什么开头：同一种不能占太多
  const live = new Map<string, ViralStockImage>()
  for (const image of images) if (image.createdAt >= stockDayStart(now) && image.status !== 'discarded' && (!live.has(image.batchId) || (image.opening && !live.get(image.batchId)!.opening))) live.set(image.batchId, image)
  const starts = tally([...[...live.values()].map((image) => image.pose), ...running.flatMap((job) => (live.has(job.id) ? [] : lookOf(job.creativeId)?.opening || []))])
  const startLimit = stockPoseLimit(Math.max(settings.perDay, live.size + running.length))
  /** 今天的条数还差几条没有图能拍 */
  const short = settings.perDay - film.total - rows.reduce((sum, row) => sum + Math.max(0, row.target - row.taken), 0)
  return { db, draws, images, rows, items, waiting, running, room, most, wait, optionsOf, poses, openings, starts, startLimit, scripts, usedAt: rules.history.usedAt, short }
}

/** 关掉了：排着的停掉；正在画的，手上这张画完就停，合格的留在图库。没停完的下一轮接着停 */
async function halt() {
  halted = true
  if (!(await store.read()).drawing) return
  for (const job of await deps.draws()) {
    if (job.status === 'running') await deps.stopDraw(job.id, job.images).catch((error) => console.warn('[stock-daily] 没停成，下一轮再停', message(error)))
  }
  if (!(await deps.draws()).some((job) => job.status === 'running')) await store.mutate((db) => { db.drawing = false })
}

/** 第二关。返回处理了几组 */
async function pickRound(readContext: () => Promise<ProductionContext>, gone: () => boolean) {
  let done = 0
  let looked = 0
  const all = await imageStock.list()
  const alive = new Set(all.filter((image) => image.status === 'pending').map((image) => image.id))
  if (Object.keys((await store.read()).checks).some((id) => !alive.has(id))) await store.mutate((db) => { db.checks = Object.fromEntries(Object.entries(db.checks).filter(([id]) => alive.has(id))) })
  const groups = stockGroups(all.filter((image) => image.status === 'pending' && !image.picked)).sort((a, b) => a[0]!.createdAt - b[0]!.createdAt)
  for (const group of groups) {
    if (looked >= PICKS_PER_ROUND) break
    const context = await readContext()
    if (isOff(context) || gone()) break
    const { now } = context
    const { checks } = await store.read()
    const due = group.filter((image) => !checks[image.id]?.ok && (checks[image.id]?.nextAt || 0) <= now)
    if (!due.length && group.some((image) => !checks[image.id]?.ok)) continue
    if ((await productionSnapshot(context, true)).hold) break
    looked += 1
    for (const image of due) {
      if (gone()) return done
      const result = await deps.check({ batchId: image.batchId, productId: image.productId, kind: image.kind, imagePath: image.path!, stop: gone }).catch((error) => {
        console.warn('[stock-daily] 第二关没问成', message(error))
        return { ok: null, faults: [], dropped: [] } as Awaited<ReturnType<Deps['check']>>
      })
      // 是你关掉才没问完的，不算没答上来
      if (result.ok === null && gone()) return done
      const answered = result.ok !== null || Boolean(result.blind)
      if (answered && Object.values((await store.read()).checks).some((one) => one.tries > 0 && !one.ok && !one.alone)) await store.mutate((db) => { for (const one of Object.values(db.checks)) if (one.tries > 0 && !one.ok) one.alone = true })
      if (result.unlike) {
        // 款式没画错，不算进合格率。连着几组都这样就先停，见 unlikeInRow
        await imageStock.discard([image.id], result.unlike, { now })
      } else if (result.ok) {
        const doubt = doubtOf(result.dropped)
        await store.mutate((db) => { db.checks[image.id] = { tries: 0, nextAt: 0, ok: true, ...(doubt ? { doubt } : {}) } })
      } else if (result.ok === false) {
        await imageStock.discard([image.id], '和真货放大比不一样', { bad: true, by: 'pick', now, detail: result.faults.join('；').slice(0, 600) })
      } else if (result.blind) {
        // 看不清再问也一样，丢掉重画；是图没画好，算进合格率
        await imageStock.discard([image.id], STOCK_BLUR_REASON, { bad: true, by: 'pick', now })
      } else {
        const tries = (checks[image.id]?.tries || 0) + 1
        // 不怪图，不算进合格率
        if (tries > ASK_WAITS.length) await imageStock.discard([image.id], '问了几次看图模型都没答上来', { now })
        else await store.mutate((db) => { db.checks[image.id] = { tries, nextAt: now + ASK_WAITS[tries - 1]! } })
      }
    }
    const { checks: after } = await store.read()
    const left = (await imageStock.list(group[0]!.productId)).filter((image) => image.groupId === group[0]!.groupId && image.status === 'pending')
    if (!left.length) { done += 1; continue }
    if (left.some((image) => !after[image.id]?.ok)) continue
    // 没答上来是 null，和答「不是」分开：图库按同一次画的当同人，并留提醒
    const samePlace = left.length > 1 && !gone() ? await deps.same({ batchId: left[0]!.batchId, productId: left[0]!.productId, paths: left.map((image) => image.path!) }).catch(() => null) : false
    if (deps.needsYou) await imageStock.picked(left[0]!.groupId, { samePlace, now, doubts: Object.fromEntries(left.flatMap((image) => (after[image.id]!.doubt ? [[image.id, after[image.id]!.doubt!]] : []))) })
    else await imageStock.judge(left[0]!.groupId, { images: Object.fromEntries(left.map((image) => [image.id, { ok: true }])), samePlace, by: 'auto', now })
    await store.mutate((db) => { for (const image of left) delete db.checks[image.id] })
    done += 1
  }
  return done
}

/**
 * 在这个品类能照的爆款里按销量随机抽：卖得多的机会大，每条都有机会。
 * 先分档，前一档抽完才轮到后一档：卖不动、老打回的最后 → 开头离得太远、去掉手拿后画面都一样的 → 没有成交数据的（自己采来的）→ 不到 5 单的靠后 → 耳环放盒子、展架的靠后（盲挑里最容易画错，不禁用）→ 不知道远近的 → 摆法和场景最近都有过的靠后。
 * 同一档里：离得太远的，越近机会越大；证明卖得好的、这款自己的机会大些；库里存得多的摆法、今天别的款用过的开头、最近全店用过的，机会小些。
 * 场景标签下划线前面和体检的场景是同一个词；还不知道怎么拍的，摆法当最少的算。
 */
type PickBy = { product: string; kind: ViralKind; design?: string; mm?: number; vets: Record<string, ReferenceVet>; scripts: Record<string, ViralScript>; avoid: StockRefill['avoid']; poses: Map<ViralShotAction, number>; openings: Map<ViralShotAction, number>; weak: Set<string>; good: Set<string>; usedAt: Map<string, number>; now: number; luck: (item: ProductionReference) => number }
function luckyFirst(options: ProductionReference[], by: PickBy) {
  const lookOf = ({ creativeId }: ProductionReference) => scriptLook(by.scripts[creativeId], by.vets[creativeId])
  const stockOf = (pose: ViralShotAction) => by.poses.get(pose) || 0
  const looks = new Map(options.map((item) => [item, lookOf(item)]))
  const least = Math.min(...[...looks.values()].flatMap((look) => (look ? [stockOf(look.pose)] : [])))
  const tierOf = (item: ProductionReference) => {
    const pose = looks.get(item)?.pose
    const scene = by.vets[item.creativeId]?.scene
    const seen = Boolean(pose && scene && by.avoid.some((one) => one.pose === pose && one.scene.split('_')[0] === scene))
    const look = looks.get(item)
    const close = openingCloseness(look, by.kind, by.mm, by.design)
    return [by.weak.has(item.creativeId), (close ?? 1) < SCRIPT_NEAR || Boolean(look && scriptFlat(look, by.design, by.kind)), !(item.orders > 0) && !by.good.has(item.creativeId), item.orders < SCRIPT_MIN_ORDERS && !by.good.has(item.creativeId), by.kind === 'earring' && pose === 'tray', close === undefined, seen].reduce((sum, bad) => sum * 2 + Number(bad), 0)
  }
  const weightOf = (item: ProductionReference) => {
    const look = looks.get(item)
    return (openingCloseness(look, by.kind, by.mm, by.design) ?? 1) ** 2 * Math.sqrt(item.orders + 1) * (by.good.has(item.creativeId) ? 3 : 1) * (item.productId === by.product ? 2 : 1) * ((by.usedAt.get(item.creativeId) || 0) > by.now - 7 * DAY ? 0.5 : 1)
      / (look ? (1 + stockOf(look.pose) - least) * (1 + 3 * (by.openings.get(look.opening) || 0)) : 1)
  }
  const tiers = new Map<number, ProductionReference[]>()
  for (const item of options) tiers.set(tierOf(item), [...(tiers.get(tierOf(item)) || []), item])
  return [...tiers].sort(([x], [y]) => x - y).flatMap(([, list]) => luckyOrder(list, weightOf, by.luck))
}

/** 没得到你同意、到花费上限、磁盘满了：采集也要花钱、占地方，一样停。等你审图、等发布这些不影响找参考 */
const NO_COLLECT = new Set<string>(['manager_off', 'permission', 'braked', 'spend', 'disk'])
/** 找同类热门视频，不等它。采到新的就让参考库马上重读 */
function collectMore(state: State, { settings }: ProductionContext, references: ProductionReference[], readContext: () => Promise<ProductionContext>) {
  /** 采一轮要好几分钟，每步花钱前再看一次设置；空 = 不许再花 */
  const latest = async () => {
    const context = await readContext()
    return isOff(context) || NO_COLLECT.has((await productionSnapshot(context, true)).hold?.kind || '') ? null : context.settings
  }
  void (async () => {
    const result = await deps.collect({ production: settings, references, bad: state.bad, latest })
    if (!result?.added) return
    await staleReferences()
    // 补画还没停的话，做完马上拿新参考再看一遍
    again = true
  })().catch((error) => console.warn('[stock-daily] 采参考出错', message(error)))
}

const lack = ({ row, aim, plan }: Item) => aim - row.taken - plan.have - plan.pending

const todayFails = (db: Db, id: string, now: number) => { const fail = db.openFails[id]; return fail && today(fail.at, now) ? fail.count : 0 }

/** 怀疑过尺寸的重新核一遍：你在商品库改过了就放开。没答上来的先照旧 */
async function recheckSizes(now: number, gone: () => boolean) {
  const { sizeDoubts, sizeSure } = await store.read()
  for (const id of Object.keys(sizeDoubts)) {
    if (gone()) return
    const found = await deps.sizeDoubt(id).catch(() => undefined)
    if (found === undefined) continue
    const still = found && sizeSure[id] !== found.mm ? found : null
    if (still && still.mm === sizeDoubts[id]!.mm) continue
    await store.mutate((db) => { if (still) db.sizeDoubts[id] = { ...still, at: now }; else delete db.sizeDoubts[id] })
  }
}

/** 给缺图的款各开一组。每开一组前都重新看一遍设置、花费和今天画了几张 */
async function drawRound(readContext: () => Promise<ProductionContext>, gone: () => boolean) {
  let opened = 0
  let asked = false
  let rechecked = false
  const tried = new Set<string>()
  for (;;) {
    const context = await readContext()
    if (isOff(context) || gone()) break
    const { now, settings } = context
    const state = await productionSnapshot(context, true)
    if (state.hold && (asked || NO_COLLECT.has(state.hold.kind))) break
    const { references, results } = await freshReferences(state, now)
    // 要在看缺不缺图之前：没参考的品类走不到画图，更要去采
    if (!asked) collectMore(state, context, references, readContext)
    asked = true
    if (state.hold) break
    if (!rechecked) await recheckSizes(now, gone)
    rechecked = true
    const view = await survey(state, context, references, results)
    if (view.wait || view.running.length >= deps.drawing) break
    const item = view.items
      .filter((one) => !tried.has(one.row.productId) && !one.busy && !one.stopped && one.plan.draw > 0 && view.room >= view.most(one.kind))
      // 今天就缺图的先画；等人看的也算有
      .sort((a, b) => lack(b) - lack(a))[0]
    if (!item) break
    const { productId } = item.row
    tried.add(productId)
    // 尺寸填小了，画多少张都会被说太大：先问清楚再花钱
    const doubt = await deps.sizeDoubt(productId).catch((error) => { console.warn('[stock-daily] 尺寸没核成，照旧画', message(error)); return undefined })
    if (doubt && view.db.sizeSure[productId] !== doubt.mm) {
      await store.mutate((db) => { db.sizeDoubts[productId] = { ...doubt, at: now } })
      continue
    }

    const weak = new Set(results.filter((one) => one.dim === 'reference' && (!one.kind || one.kind === item.kind) && (one.verdict === 'bad' || one.avoid)).map((one) => one.key))
    const good = new Set(results.filter((one) => one.dim === 'reference' && (!one.kind || one.kind === item.kind) && one.verdict === 'good').map((one) => one.key))
    const { design, mm } = (await deps.designs().catch(() => undefined))?.get(productId) ?? {}
    const { scripts } = view
    let vets = state.vets
    const lucks = new Map<string, number>()
    const luck = ({ creativeId }: ProductionReference) => { if (!lucks.has(creativeId)) lucks.set(creativeId, deps.random()); return lucks.get(creativeId)! }
    /** 确定拍不了的（圈形款配手拿的）去掉；还不知道怎么拍的先留着 */
    const known = (one: ProductionReference) => scriptLook(scripts[one.creativeId], vets[one.creativeId])
    const lucky = (list: ProductionReference[]) => luckyFirst(list, { product: productId, kind: item.kind, design, mm, vets, scripts, avoid: item.plan.avoid, poses: view.poses, openings: view.openings, weak, good, usedAt: view.usedAt, now, luck })
    const suits = (one: ProductionReference) => { const look = known(one); return !look || scriptFits(look, design, item.kind) }
    const all = () => view.optionsOf(item.row, vets)
    /** 能照拍，但离得太远、去掉手拿后画面都一样 */
    const poor = (one: ProductionReference) => { const look = known(one); return Boolean(look) && ((openingCloseness(look, item.kind, mm, design) ?? 1) < SCRIPT_NEAR || scriptFlat(look!, design, item.kind)) }
    /** 今天全店这种开头够多了的往后放：别的摆法都没有了才用。离得太远、老打回的不算别的选择 */
    const full = (one: ProductionReference) => (view.starts.get(known(one)?.opening as ViralShotAction) || 0) >= view.startLimit
    const spread = (list: ProductionReference[]) => {
      const fine = (one: ProductionReference) => !full(one) && !poor(one) && !weak.has(one.creativeId)
      return list.some(full) ? [...list.filter(fine), ...list.filter((one) => !fine(one))] : list
    }
    const choose = () => spread(lucky(all().filter(suits)))
    const fails = { ...view.db.vetFails }
    const unknown = (one: ProductionReference) => !known(one) && !vets[one.creativeId] && (fails[one.creativeId] || 0) <= now
    const look = async (list: ProductionReference[]) => {
      const failed = await deps.vet(list).then((result) => result.failed, (error) => { console.warn('[stock-daily] 参考没体检成', message(error)); return list })
      for (const { creativeId } of failed) fails[creativeId] = now + VET_RETRY
      if (failed.length) await store.mutate((db) => {
        db.vetFails = Object.fromEntries(Object.entries(db.vetFails).filter(([, until]) => until > now))
        for (const { creativeId } of failed) db.vetFails[creativeId] = now + VET_RETRY
      })
      vets = await deps.vets().catch(() => vets)
    }
    // 抽到前面、还没看过怎么拍的先体检；没看成就照旧用，不能断供
    const unseen = choose().slice(0, VET_AHEAD).filter(unknown)
    if (unseen.length) await look(unseen)
    // 圈形款还没有一条卖过、又确定能照拍的：接着找新的，一天有上限。已经有采来的能用，就只看卖过的
    const surely = (one: ProductionReference) => Boolean(known(one)) && suits(one) && !poor(one)
    while (isRingDesign(design, item.kind) && !gone() && !all().some((one) => one.orders > 0 && surely(one))) {
      const { vetMore } = await store.read()
      const left = VET_MORE_PER_DAY - (vetMore.day === aiManagerDayKey(now) ? vetMore.count : 0)
      const collected = all().some(surely)
      const more = choose().filter((one) => unknown(one) && (!collected || one.orders > 0)).slice(0, Math.min(VET_MORE, left))
      if (!more.length) break
      await store.mutate((db) => { db.vetMore = { day: aiManagerDayKey(now), count: VET_MORE_PER_DAY - left + more.length } })
      await look(more)
    }
    const picked = choose()
    // 圈形款：确定能拍的先用，不知道的排后面，离得太远、画面都一样的再往后。一条合适的都没有才用拍不了的，不断供
    const sure = isRingDesign(design, item.kind) ? [...picked.filter(surely), ...picked.filter((one) => !known(one)), ...picked.filter(poor)] : picked
    const options = spread(sure.length ? sure : lucky(all()))
    let ready: { path: string; sourceRef: string } | undefined
    let lost = ''
    for (const reference of options.slice(0, REFERENCE_TRIES)) {
      if (gone()) return opened
      const got = await fetchReference(reference, now)
      if ('path' in got) { ready = { path: got.path, sourceRef: referenceSource(reference) }; break }
      lost = got.error
      console.warn('[stock-daily] 参考没下载下来', got.error)
    }
    if (!ready) {
      if (lost) await store.mutate((db) => { db.openFails[productId] = { at: now, count: todayFails(db, productId, now), until: now + DOWNLOAD_WAIT, why: `参考视频都没下载下来，过一阵换几条再试：${lost}` } })
      continue
    }

    // 体检、下载要几分钟，这期间可能关掉了、花到上限了
    const latest = await readContext()
    if (isOff(latest) || gone() || (await productionSnapshot(latest, true)).hold) break
    await store.mutate((db) => { db.drawing = true })
    const avoidRefs = stockRefsOf(view.images, productId, usedReferences(state.works, productId, now))
    const result = await deps.refill({ productId, kind: item.kind, perDay: item.perDay, spare: item.spare, avoidRefs, reference: ready }).catch((error): Awaited<ReturnType<Deps['refill']>> => ({ jobIds: [], skipped: message(error) }))
    if (result.jobIds.length) {
      opened += 1
      // 付过钱没拿到图的，补画会接着做原来那条，不开新的
      const old = view.draws.filter((job) => result.jobIds.includes(job.id))
      if (old.length || view.db.openFails[productId]) await store.mutate((db) => {
        delete db.openFails[productId]
        db.again = Object.fromEntries(Object.entries(db.again).filter(([, list]) => list.some((one) => one.at > now - 3 * DAY)))
        for (const job of old) (db.again[job.id] ||= []).push({ at: now, images: job.images })
      })
    } else {
      console.warn('[stock-daily] 没开画', item.row.name, result.skipped || '')
      if (result.skipped && !result.stopped && !STILL_DRAWING.test(result.skipped)) await store.mutate((db) => {
        const count = todayFails(db, productId, now) + 1
        const done = count >= OPEN_FAILS
        db.openFails[productId] = { at: now, count, until: now + OPEN_WAITS[Math.min(count, OPEN_WAITS.length) - 1]!, why: `今天开画 ${count} 次都没开成，${done ? '明天再试' : '过一阵再试'}：${result.skipped}` }
      })
    }
    // 正好在开的时候关掉的：刚开的这组也停
    if (isOff(await readContext())) {
      await store.mutate((db) => { db.drawing = true })
      await halt()
      break
    }
  }
  return opened
}

const names = (rows: ProductionRow[]) => `${rows.slice(0, 3).map((row) => `「${row.name}」`).join('')}${rows.length > 3 ? `等 ${rows.length} 款` : ''}`

export const stockDaily = {
  /** 往前推一步：先挑画好的，再补缺的。返回有几组变化 */
  async tick(readContext: () => Promise<ProductionContext>): Promise<number> {
    if (!automationAllowed()) return 0
    const free = (at: number) => !at || Date.now() - at >= STUCK_MS
    let changed = 0
    if (free(picking)) {
      const mine = picking = Date.now()
      try {
        if (isOff(await readContext())) {
          await halt()
          return 0
        }
        halted = false
        await saveDrawn((await readContext()).now)
        changed += await pickRound(readContext, () => halted || picking !== mine || !automationAllowed())
      } finally {
        if (picking === mine) picking = 0
      }
    } else again = true
    if (!free(ticking)) {
      again = true
      return changed
    }
    const mine = ticking = Date.now()
    const gone = () => halted || ticking !== mine || !automationAllowed()
    try {
      do {
        again = false
        if (isOff(await readContext())) break
        changed += await drawRound(readContext, gone)
      } while (again && !gone())
    } finally {
      if (ticking === mine) ticking = 0
    }
    return changed
  },

  /** 画完一组要不要马上接着来。刚开画就失败的不接：再画多半还是一样，等 10 分钟一次的定时 */
  async soon(): Promise<boolean> {
    const [{ again: marks }, draws] = await Promise.all([store.read(), deps.draws()])
    const last = draws.filter((job) => job.status === 'done' || job.status === 'failed').sort((a, b) => b.endedAt - a.endedAt)[0]
    return !(last?.status === 'failed' && !isWasted(last) && last.endedAt - startedAt(last, marks) < FAST_FAIL)
  },

  /** 设置改了：关掉的话马上停 */
  async settingsChanged(on: boolean) {
    if (!on) await halt()
  },

  async panel(context: ProductionContext): Promise<StockPanel> {
    const { now, settings } = context
    if (!settings.pickFirst) return { enabled: false, needsYou: deps.needsYou, rows: [], waiting: [] }
    const state = await productionSnapshot(context, false)
    const view = await survey(state, context, state.db.referencesAt ? state.db.references : null)
    const products = new Map(state.products.map((item) => [item.id, item]))
    const items = new Map(view.items.map((item) => [item.row.productId, item]))
    const waitingOf = (id: string) => view.waiting.filter((group) => group[0]!.productId === id).length
    const recent = (id: string) => view.images.filter((image) => image.productId === id && image.createdAt > now - 7 * DAY)
    const rows = view.rows.flatMap((row): StockPanelRow[] => {
      const item = items.get(row.productId)
      const waiting = waitingOf(row.productId)
      const why = item ? item.why : state.stocked?.blocked.get(row.productId)
      if (!row.kind || (!item && !waiting && !row.target && !why)) return []
      return [{
        productId: row.productId, name: row.name, ...(row.imageUrl ? { imageUrl: row.imageUrl } : {}), kind: row.kind, target: row.target, ready: item?.plan.have ?? state.stocked?.have.get(row.productId) ?? 0, waiting,
        drawing: view.running.some((job) => job.productId === row.productId),
        drawn: recent(row.productId).length, passed: recent(row.productId).filter((image) => image.verdict?.ok).length,
        ...(item?.stopped ? { stopped: item.stopped } : why ? { why } : {}),
      }]
    })
    const waiting = view.waiting.map((group): StockPickGroup => {
      const [first] = group as [ViralStockImage]
      const imageUrl = products.get(first.productId)?.imageUrl
      return {
        groupId: first.groupId, productId: first.productId, productName: first.productName, kind: first.kind, createdAt: first.createdAt, ...(imageUrl ? { productImage: imageUrl } : {}),
        images: group.map((image) => ({ id: image.id, path: image.path!, pose: image.pose, ...(image.picked?.doubt ? { doubt: image.picked.doubt } : {}) })),
      }
    })
    return { enabled: true, needsYou: deps.needsYou, rows, waiting, ...(noteOf() ? { note: noteOf() } : {}) }

    function noteOf(): string | undefined {
      if (!settings.enabled) return '「每天出片」没打开，打开后才会自己画图、挑图'
      if (state.hold) return state.hold.reason
      const lacking = view.short > 0 ? view.items.filter((item) => !item.stopped && !item.usable && (item.aim > item.row.taken || !item.able)) : []
      const empty = lacking.length ? `${names(lacking.map((item) => item.row))}图库里没有能用的图，先不拍${lacking.some((item) => waitingOf(item.row.productId)) ? '；有图在等你看，点了合格就能拍' : ''}` : ''
      const noReference = view.rows.filter((row) => row.skip === 'no_reference')
      const parts = [view.wait, empty, noReference.length ? `${names(noReference)}没有能照着画的爆款参考` : ''].filter(Boolean)
      if (parts.length) return parts.join('。')
      if (view.items.length && view.items.every((item) => item.stopped)) return '能出片的款都先停了，原因写在每款下面'
      return !view.items.length ? '现在没有能出片的款' : !view.running.length && view.items.every((item) => !item.why) && view.items.every((item) => item.stopped || item.plan.draw <= 0) ? '图库里的图够用，先不画新的' : undefined
    }
  },

  /** 人看过了：每张都要有结论。只收软件挑过、还没看的 */
  async judge(input: StockJudgeInput, now: number) {
    const group = (await imageStock.list()).filter((image) => image.groupId === String(input?.groupId || '') && image.status === 'pending' && image.picked)
    if (!group.length) throw new Error('这组图已经处理过了，刷新一下再看')
    if (group.some((image) => typeof input.images?.[image.id] !== 'boolean')) throw new Error('这组里还有没选的图，每张都要选合格或不合格')
    // 送来给人看之前已经确认过是同一个人、同一个场景，没确认的早拆开了
    await imageStock.judge(input.groupId, { images: Object.fromEntries(group.map((image) => [image.id, input.images[image.id] ? { ok: true } : { ok: false, reason: '你看过，和真货不一样' }])), samePlace: true, by: 'you', now })
  },

  async restart(productId: string, now: number) {
    if (!productId) throw new Error('没有选商品')
    await imageStock.restart(productId, now)
    await store.mutate((db) => {
      db.restarted[productId] = now
      delete db.openFails[productId]
      // 看着「尺寸可能填错」点的重新开始，就是确认没填错；以前点的不算
      const doubt = db.sizeDoubts[productId]
      if (doubt) db.sizeSure[productId] = doubt.mm
      delete db.sizeDoubts[productId]
    })
  },
}

export function setStockDailyTestDependencies(next: Partial<Deps> | null) {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps
  resetStockDailyForTest()
}
/** 测试用：模拟关掉软件再打开 */
export function resetStockDailyForTest() {
  store.resetCache()
  ticking = 0
  picking = 0
  again = false
  halted = false
}
