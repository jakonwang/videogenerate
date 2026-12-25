/**
 * 「先挑图再拍」：按出片条数给各款图库补画 → 第二关和真货放大比 → 等你看一眼 → 合格的进图库。
 * 出片在 dailyProduction.ts，只从图库取图，没图就不拍。这里只管让图库里有图。
 *
 * 画图的任务存在「爆款拍法」里，图存在图库里，所以关软件再打开不会重画。
 * 这里另外只记：哪张图问过几次没答上来、哪条参考体检没成、哪款重新打开过。
 */
import { aiManagerDayKey } from '../../../shared/aiManager'
import { allocateProduction, productionDrawLimit, productionKindLimits, productionReviewLimit, PRODUCT_PER_DAY, type ProductionRow } from '../../../shared/dailyProduction'
import { stockGroups, STOCK_DAYS, STOCK_MAX_SHOTS, type StockRefill, type ViralStockImage } from '../../../shared/viralImageStock'
import type { ViralKind } from '../../../shared/viralKinds'
import { isFirstImageFailure, viralMaxImages, type ViralShotAction } from '../../../shared/viralShoot'
import type { StockJudgeInput, StockPanel, StockPanelRow, StockPickGroup } from '../../../shared/viralStockPanel'
import type { ReferenceVet } from '../../../shared/referenceVet'
import { createJsonStore } from '../content-hub/stores'
import { imageStock } from '../viral-shoot/imageStock'
import {
  fetchReference, freshReferences, isPlatformDown, isUnsuitable, productionSnapshot, referenceHistory, referencesFor, stockRefsOf, unsuitableReferences, usedReferences,
  type ProductionContext, type ProductionReference, type ProductionWork,
} from './dailyProduction'
import { lessonsForKind, referenceSource } from './productionSources'
import { referenceVets, vetReferences } from './referenceVet'

/**
 * 软件挑过的还要人点一下才用。
 * 为什么是 true：第二关的考卷还没达标（docs/viral-daily-plan.md 第三节：坏图放过不超过 5%，好图误拦不超过 20%）。
 * 考过了再改成 false；不做成开关，免得没达标就被关掉。
 */
export const STOCK_NEEDS_YOU: boolean = true

const MINUTE = 60_000
const DAY = 86_400_000
/** 同时最多几款在画：和拍视频共用「同时做几条」，不能都占了 */
const MAX_DRAWING = 2
/** 一轮最多挑几组 */
const PICKS_PER_ROUND = 6
/** 没答上来隔多久再问；问满还没有就不要这张 */
const ASK_WAITS = [10 * MINUTE, 30 * MINUTE, 120 * MINUTE, 360 * MINUTE]
/** 这么多张都没答上来：看图模型多半有问题，先不画新的 */
const ASK_STUCK = 3
/** 一款一天没画成这么多次就先停；参考不合适、画出来会重复的另算 */
const DRAW_FAILS = 2
const REFERENCE_WASTED = 3
const REFERENCE_TRIES = 3
/** 要用之前先体检排在最前面的几条；没看成的过一阵再看 */
const VET_AHEAD = 3
const VET_RETRY = 6 * 60 * MINUTE
/** 开画就报错（没花钱）：隔一阵再试，一天最多这么多次；参考没下载下来的不限次数，只隔一阵 */
const OPEN_WAITS = [30 * MINUTE, 120 * MINUTE]
const OPEN_FAILS = 3
const DOWNLOAD_WAIT = 30 * MINUTE
/** 备图看几天：今天、明天、后天都轮不到的款先不花钱画 */
const DRAW_AHEAD_DAYS = 3
const PLATFORM_FAILS = 3
/** 连着这么多组付了钱却没拿到图，全店今天不再画 */
const PAID_FAILS = 3
const PAID_OUT = '画图平台超时，可能已扣费，明天再试'
const PLATFORM_WAIT = 30 * MINUTE
const STUCK_MS = 60 * MINUTE
const STILL_DRAWING = /^上一批还没画完/
const SAME_LOOK = /^这条参考的摆法和场景最近都拍过/

export type StockDraw = { id: string; productId: string; creativeId?: string; kind?: ViralKind; at: number; endedAt: number; status: ProductionWork['status']; error?: string; images: number; /** 其中这一轮以前（上次没拿到图、现在接着做）就画的 */ before?: number }
type Check = { tries: number; nextAt: number; ok?: true; doubt?: string }
/** 这款没开成画：今天第几次、什么时候再试、为什么 */
type OpenFail = { at: number; count: number; until: number; why: string }
/** 一个画图任务画到第几张了：base 是 day 这天以前就画好的 */
type Drawn = { day: string; base: number; last: number }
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
}
const record = <T>(value: unknown): Record<string, T> => (value && typeof value === 'object' ? (value as Record<string, T>) : {})
const store = createJsonStore<Db>('ai-manager-stock.json', () => ({ schemaVersion: 1, checks: {}, vetFails: {}, restarted: {}, openFails: {}, drawn: {}, drawing: false }), (db) => ({
  schemaVersion: 1, checks: record(db?.checks), vetFails: record(db?.vetFails), restarted: record(db?.restarted), openFails: record(db?.openFails), drawn: record(db?.drawn), drawing: db?.drawing === true,
}))

type Deps = {
  needsYou: boolean
  draws: () => Promise<StockDraw[]>
  /** images：已经画过几张 */
  stopDraw: (id: string, images: number) => Promise<unknown>
  refill: (input: { productId: string; kind: ViralKind; perDay: number; avoidRefs: string[]; reference: { path: string; sourceRef: string } }) => Promise<{ jobIds: string[]; skipped?: string; stopped?: string }>
  /** 第二关；ok 是 null 就是没答上来 */
  check: (input: { batchId: string; productId: string; kind: ViralKind; imagePath: string; stop: () => boolean }) => Promise<{ ok: boolean | null; faults: string[]; dropped: string[] }>
  /** 是不是同一个人、同一个场景 */
  same: (input: { batchId: string; productId: string; paths: string[] }) => Promise<boolean | null>
  vet: (references: ProductionReference[]) => Promise<{ failed: Array<{ creativeId: string }> }>
  vets: () => Promise<Record<string, ReferenceVet>>
}
const defaultDeps: Deps = {
  needsYou: STOCK_NEEDS_YOU,
  draws: async () => (await import('./viralWork')).stockDrawJobs(),
  stopDraw: async (id, images) => {
    const { viralShootService } = await import('../viral-shoot/service')
    // 画完手上这张再停、合格的进图库，要 viral-shoot 那边支持；没有时画过的照旧画完，直接停会丢掉付过钱的图
    const { finishStock } = viralShootService as { finishStock?: (id: string) => Promise<unknown> }
    if (finishStock) return await finishStock(id)
    return images ? undefined : await viralShootService.stop(id)
  },
  refill: async ({ productId, kind, perDay, avoidRefs, reference }) => {
    const { viralShootService } = await import('../viral-shoot/service')
    const [result] = await viralShootService.refillStock([{ productId, perDay, avoidRefs, references: [reference], lessons: await lessonsForKind(kind, productId) }])
    return result!
  },
  check: async (input) => (await import('../viral-shoot/pickGate')).checkStockImage(input),
  same: async (input) => (await import('../viral-shoot/pickGate')).sameShoot(input),
  vet: (references) => vetReferences(references, { limit: VET_AHEAD }),
  vets: referenceVets,
}
let deps = defaultDeps

const message = (error: unknown) => String((error as Error)?.message || error || '出错了').slice(0, 200)
const today = (at: number, now: number) => aiManagerDayKey(at) === aiManagerDayKey(now)
const isOff = (context: ProductionContext) => !context.settings.enabled || !context.settings.pickFirst || !context.managerOn
/** 第二关写的部位名是英文，不给人看，只说看哪类问题 */
const doubtOf = (dropped: string[]) => {
  if (!dropped.length) return undefined
  return dropped.some((line) => line.startsWith('extra in')) ? '好像多了小件，软件拿不准，请放大比一比' : '有细节软件拿不准，请放大比一比'
}

let ticking = 0
/** 关掉了：正在问的下一步就停 */
let halted = false

type State = Awaited<ReturnType<typeof productionSnapshot>>
type Item = { row: ProductionRow; kind: ViralKind; perDay: number; /** 今天该拍几条（不管有没有图） */ aim: number; plan: StockRefill; stopped?: string; busy: boolean; /** 还有参考能照着画 */ able: boolean; usable: boolean; why?: string }

/** 画图任务换成和出片一样的记录，只用来算「哪条参考用过」，不算出片条数 */
const drawWorks = (draws: StockDraw[]): ProductionWork[] => draws
  .filter((job) => !(job.status === 'removed' && !job.images))
  // 平台没给图的，参考还没用上
  .filter((job) => !(job.status === 'failed' && isPlatformDown(job.error)))
  .map((job) => ({ ref: `viral:${job.id}`, productId: job.productId, creativeId: job.creativeId, at: job.at, status: job.status, endedAt: job.endedAt, error: job.error, images: job.images, videos: 0 }))

/** 这款今天画图出过的问题：没画成的原因；参考接连不能用 */
function drawTrouble(draws: StockDraw[], productId: string, now: number, since = 0): { stopped?: string; wasted: boolean } {
  // 没连上、没花钱的不算；付过钱的不管为什么没成都算，不然平台一直超时会一直付
  const failed = draws.filter((job) => job.productId === productId && job.status === 'failed' && job.at >= since && (today(job.at, now) || today(job.endedAt, now)) && (job.images > 0 || !isPlatformDown(job.error)))
  const wasted = failed.filter((job) => !job.images && (isUnsuitable(job.error) || SAME_LOOK.test(job.error || '')))
  const real = failed.filter((job) => !wasted.includes(job))
  const last = real.sort((a, b) => b.at - a.at)[0]
  return { wasted: wasted.length >= REFERENCE_WASTED, ...(last && (real.length >= DRAW_FAILS || isFirstImageFailure(last.error)) ? { stopped: `今天没画成，先停这款：${last.error || '原因不明'}` } : {}) }
}

/** 今天有没有连着几组付了钱却没拿到图（没花钱的不看）。出过一次，今天就不再画 */
function paidOut(draws: StockDraw[], now: number) {
  let streak = 0
  for (const job of draws.filter((item) => (item.status === 'done' || item.status === 'failed') && item.images > 0 && today(item.endedAt, now)).sort((a, b) => a.endedAt - b.endedAt)) {
    streak = job.status === 'failed' && isPlatformDown(job.error) ? streak + 1 : 0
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
  const [db, draws] = await Promise.all([store.read(), deps.draws()])
  const images = state.images || []
  const film = state.plan(references)
  const { rows } = film
  // 有图能拍的款没有参考也排得上，但画不了新的：能不能画看 wish
  const wishes = new Map(state.wish(references).rows.map((row) => [row.productId, row]))
  const canDraw = (row: ProductionRow) => { const skip = wishes.get(row.productId)?.skip; return !skip || skip === 'no_reference' }
  const open = rows.filter((row) => row.kind && canDraw(row))
  const avoidRefs = new Map(open.map((row) => [row.productId, stockRefsOf(images, row.productId, usedReferences(state.works, row.productId, now))]))
  const planOf = async (perDay: (id: string) => number) => new Map((await imageStock.plan(open.map(({ productId }) => ({ productId, perDay: perDay(productId), avoidRefs: avoidRefs.get(productId)! })), { now })).map((plan) => [plan.productId, plan]))
  const before = await planOf(() => 0)

  const works = [...state.works, ...drawWorks(draws)]
  const rules = { works, bad: { ...state.bad, ...unsuitableReferences(works) }, results, history: referenceHistory(works, now, state.db.uses), now }
  const optionsOf = (row: ProductionRow, vets: Record<string, ReferenceVet>) => referencesFor({ id: row.productId, kind: row.kind! }, { ...rules, references: references || [], vets })
  const trouble = new Map(open.map((row) => [row.productId, drawTrouble(draws, row.productId, now, db.restarted[row.productId])]))
  const stoppedOf = (id: string) => before.get(id)!.stopped ?? trouble.get(id)!.stopped
  const able = new Set(open.filter((row) => !references || optionsOf(row, state.vets).length).map((row) => row.productId))
  const failOf = (id: string) => { const fail = db.openFails[id]; return fail && today(fail.at, now) ? fail : undefined }

  // 画图的钱只花在这几天轮得到的款上：停了的、今天画不了的不占；今天拍过的往后排
  const turn = open.filter(({ productId: id }) => able.has(id) && !stoppedOf(id) && !trouble.get(id)!.wasted && (failOf(id)?.count || 0) < OPEN_FAILS).sort((a, b) => a.taken - b.taken)
  const limits = productionKindLimits(settings.kinds)
  const taken = (list: ProductionRow[]) => list.reduce((sum, row) => sum + row.taken, 0)
  const limitOf = (days: number, but: ProductionRow[] = []) => Object.fromEntries(Object.entries(limits).map(([kind, limit]) => [kind, limit! * days - taken(rows.filter((row) => row.kind === kind && !but.includes(row)))])) as typeof limits
  const aims = allocateProduction(settings.perDay - film.total + taken(turn), turn.map((row) => ({ id: row.productId, started: row.taken, kind: row.kind })), limitOf(1, turn))
  const ahead = allocateProduction(settings.perDay * DRAW_AHEAD_DAYS - film.total, turn.map((row) => ({ id: row.productId, started: 0, kind: row.kind })), limitOf(DRAW_AHEAD_DAYS), PRODUCT_PER_DAY * DRAW_AHEAD_DAYS)
  // 款比条数多时，按平均每天几条备
  const share = (kind: ViralKind) => Math.min(PRODUCT_PER_DAY, settings.perDay / turn.length, (limits[kind] ?? Infinity) / turn.filter((row) => row.kind === kind).length)
  const perDays = new Map(turn.map((row) => [row.productId, Math.min(ahead.get(row.productId)! / STOCK_DAYS, Math.max(aims.get(row.productId)!, share(row.kind!)))]))
  const plans = await planOf((id) => perDays.get(id) ?? 0)

  const unchecked = images.filter((image) => image.status === 'pending' && !image.picked)
  const running = draws.filter((job) => job.status === 'running')
  const lost = paidOut(draws, now)
  const items: Item[] = open.map((row) => {
    const id = row.productId
    const stopped = stoppedOf(id)
    const fail = failOf(id)
    const usable = Boolean(state.stocked?.usable.has(id))
    const noDraw = usable || running.some((job) => job.productId === id) || images.some((image) => image.productId === id && image.status === 'pending') ? undefined
      : lost ? PAID_OUT
      : trouble.get(id)!.wasted ? `今天换了 ${REFERENCE_WASTED} 条参考都不合适，明天换别的参考再画`
        : !able.has(id) ? !references?.some((item) => item.kind === row.kind) ? '没有同品类的爆款参考能照着画' : '能照着画的爆款参考都用过了，等有新的爆款再画'
          : fail?.why
    const why = stopped ? undefined : [state.stocked?.blocked.get(id), noDraw].filter(Boolean).join('；')
    return {
      row, kind: row.kind!, perDay: perDays.get(id) ?? 0, aim: aims.get(id) ?? row.taken, plan: plans.get(id)!, stopped, able: able.has(id), usable, ...(why ? { why } : {}),
      // 上一批没画完、没挑完的先等结果；刚没开成的过一阵再试
      busy: trouble.get(id)!.wasted || Boolean(fail && (fail.count >= OPEN_FAILS || fail.until > now)) || running.some((job) => job.productId === id) || unchecked.some((image) => image.productId === id),
    }
  })
  const waiting = stockGroups(images.filter((image) => image.status === 'pending' && image.picked)).sort((a, b) => a[0]!.createdAt - b[0]!.createdAt)

  const most = (kind?: ViralKind) => viralMaxImages(STOCK_MAX_SHOTS, kind)
  const limit = Math.max(productionDrawLimit(settings.perDay), ...open.map((row) => most(row.kind)))
  const { count } = drawnOn(draws, db.drawn, now)
  const drawnToday = [...count.values()].reduce((sum, images) => sum + images, 0)
  // 正在画的按最多还要画的张数先扣掉，才不会超。接着做的每轮重新给次数，以前画的不能抵
  const room = limit - drawnToday - running.reduce((sum, job) => sum + Math.max(0, most(job.kind) - (job.images - (job.before || 0))), 0)
  const stuck = unchecked.filter((image) => (db.checks[image.id]?.tries || 0) > 0 && !db.checks[image.id]?.ok).length
  const ended = draws.filter((job) => job.status === 'done' || job.status === 'failed').sort((a, b) => b.endedAt - a.endedAt).slice(0, PLATFORM_FAILS)
  const down = ended.length === PLATFORM_FAILS && ended.every((job) => job.status === 'failed' && isPlatformDown(job.error)) && now < ended[0]!.endedAt + PLATFORM_WAIT
  const backlog = productionReviewLimit(settings.perDay)
  const wait = waiting.length >= backlog ? `等你看的图有 ${waiting.length} 组，看到 ${backlog} 组以下再接着画`
    : open.length && !running.length && room < Math.min(...open.map((row) => most(row.kind))) ? `今天已经画了 ${drawnToday} 张，再画一组可能超过一天 ${limit} 张的上限，明天接着画`
      : stuck >= ASK_STUCK ? `有 ${stuck} 张图问了看图模型没答上来，过一会自动再问，先不画新的`
        : lost ? `${PAID_OUT}：今天连着 ${PAID_FAILS} 组没拿到图`
        : down ? '画图平台连着几次没连上，歇 30 分钟再试'
          : undefined
  // 全店存货里各种摆法有几张；正在画的按参考的摆法先算上
  const poses = new Map<ViralShotAction, number>()
  for (const pose of [...images.filter((image) => image.status === 'pending' || image.status === 'ready').map((image) => image.pose), ...running.flatMap((job) => state.vets[job.creativeId || '']?.pose || [])]) poses.set(pose, (poses.get(pose) || 0) + 1)
  /** 今天的条数还差几条没有图能拍 */
  const short = settings.perDay - film.total - rows.reduce((sum, row) => sum + Math.max(0, row.target - row.taken), 0)
  return { db, draws, images, rows, items, waiting, running, room, most, wait, optionsOf, poses, short }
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
        return { ok: null, faults: [], dropped: [] }
      })
      // 是你关掉才没问完的，不算没答上来
      if (result.ok === null && gone()) return done
      if (result.ok) {
        const doubt = doubtOf(result.dropped)
        await store.mutate((db) => { db.checks[image.id] = { tries: 0, nextAt: 0, ok: true, ...(doubt ? { doubt } : {}) } })
      } else if (result.ok === false) {
        await imageStock.discard([image.id], '和真货放大比不一样', { bad: true, by: 'pick', now, detail: result.faults.join('；').slice(0, 600) })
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
    const samePlace = left.length > 1 && !gone() && await deps.same({ batchId: left[0]!.batchId, productId: left[0]!.productId, paths: left.map((image) => image.path!) }).catch(() => null) === true
    if (deps.needsYou) await imageStock.picked(left[0]!.groupId, { samePlace, now, doubts: Object.fromEntries(left.flatMap((image) => (after[image.id]!.doubt ? [[image.id, after[image.id]!.doubt!]] : []))) })
    else await imageStock.judge(left[0]!.groupId, { images: Object.fromEntries(left.map((image) => [image.id, { ok: true }])), samePlace, by: 'auto', now })
    await store.mutate((db) => { for (const image of left) delete db.checks[image.id] })
    done += 1
  }
  return done
}

/**
 * 参考本来按卖得好排，这里再按图库缺什么调先后：卖不动、老打回的最后 → 耳环放盒子、展架的靠后（盲挑里最容易画错，不禁用）
 * → 摆法和场景最近都有过的靠后 → 全店存货里少的摆法先（取图时一种摆法最多占三分之一）。都一样的照原来的先后。
 * 场景标签下划线前面和体检的场景是同一个词；没体检过的不知道摆法，当最少的算。
 */
function freshFirst(options: ProductionReference[], by: { kind: ViralKind; vets: Record<string, ReferenceVet>; avoid: StockRefill['avoid']; poses: Map<ViralShotAction, number>; weak: Set<string> }) {
  const poseOf = ({ creativeId }: ProductionReference) => by.vets[creativeId]?.pose
  const stockOf = (pose: ViralShotAction) => by.poses.get(pose) || 0
  const least = Math.min(...options.flatMap((item) => { const pose = poseOf(item); return pose ? [stockOf(pose)] : [] }))
  const order = (item: ProductionReference) => {
    const pose = poseOf(item)
    const seen = Boolean(pose && by.avoid.some((one) => one.pose === pose && one.scene.split('_')[0] === by.vets[item.creativeId]!.scene))
    return [Number(by.weak.has(item.creativeId)), Number(by.kind === 'earring' && pose === 'tray'), Number(seen), pose ? stockOf(pose) : Number.isFinite(least) ? least : 0]
  }
  return options.map((item) => ({ item, order: order(item) }))
    .sort((a, b) => { const at = a.order.findIndex((value, index) => value !== b.order[index]); return at < 0 ? 0 : a.order[at]! - b.order[at]! })
    .map(({ item }) => item)
}

const lack = ({ row, aim, plan }: Item) => aim - row.taken - plan.have - plan.pending

const todayFails = (db: Db, id: string, now: number) => { const fail = db.openFails[id]; return fail && today(fail.at, now) ? fail.count : 0 }

/** 给缺图的款各开一组。每开一组前都重新看一遍设置、花费和今天画了几张 */
async function drawRound(readContext: () => Promise<ProductionContext>, gone: () => boolean) {
  let opened = 0
  const tried = new Set<string>()
  for (;;) {
    const context = await readContext()
    if (isOff(context) || gone()) break
    const { now, settings } = context
    const state = await productionSnapshot(context, true)
    if (state.hold) break
    const { references, results } = await freshReferences(state, now)
    const view = await survey(state, context, references, results)
    if (view.wait || view.running.length >= Math.min(MAX_DRAWING, settings.parallel)) break
    const item = view.items
      .filter((one) => !tried.has(one.row.productId) && !one.busy && !one.stopped && one.plan.draw > 0 && view.room >= view.most(one.kind))
      // 今天就缺图的先画；等人看的也算有
      .sort((a, b) => lack(b) - lack(a))[0]
    if (!item) break
    const { productId } = item.row
    tried.add(productId)

    const weak = new Set(results.filter((one) => one.dim === 'reference' && (!one.kind || one.kind === item.kind) && (one.verdict === 'bad' || one.avoid)).map((one) => one.key))
    const choose = (vets: Record<string, ReferenceVet>) => freshFirst(view.optionsOf(item.row, vets), { kind: item.kind, vets, avoid: item.plan.avoid, poses: view.poses, weak })
    let options = choose(state.vets)
    // 马上要用的先体检；没看成就照旧用，不能断供
    const unseen = options.slice(0, VET_AHEAD).filter((one) => !state.vets[one.creativeId] && (view.db.vetFails[one.creativeId] || 0) <= now)
    if (unseen.length) {
      const failed = await deps.vet(unseen).then((result) => result.failed, (error) => { console.warn('[stock-daily] 参考没体检成', message(error)); return unseen })
      if (failed.length) await store.mutate((db) => {
        db.vetFails = Object.fromEntries(Object.entries(db.vetFails).filter(([, until]) => until > now))
        for (const { creativeId } of failed) db.vetFails[creativeId] = now + VET_RETRY
      })
      options = choose(await deps.vets().catch(() => state.vets))
    }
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
    const result = await deps.refill({ productId, kind: item.kind, perDay: item.perDay, avoidRefs, reference: ready }).catch((error): Awaited<ReturnType<Deps['refill']>> => ({ jobIds: [], skipped: message(error) }))
    if (result.jobIds.length) {
      opened += 1
      if (view.db.openFails[productId]) await store.mutate((db) => { delete db.openFails[productId] })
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
    if (ticking && Date.now() - ticking < STUCK_MS) return 0
    const mine = ticking = Date.now()
    try {
      if (isOff(await readContext())) {
        await halt()
        return 0
      }
      halted = false
      await saveDrawn((await readContext()).now)
      const gone = () => halted || ticking !== mine
      return (await pickRound(readContext, gone)) + (await drawRound(readContext, gone))
    } finally {
      if (ticking === mine) ticking = 0
    }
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
    await store.mutate((db) => { db.restarted[productId] = now; delete db.openFails[productId] })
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
  halted = false
}
