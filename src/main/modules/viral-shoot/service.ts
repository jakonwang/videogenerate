import { closeTask } from '../clone/paidResume'
import { OPEN_TASK_MS, isBadKey, isLinkGone } from '../clone/paidTask'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rename, rm, stat, utimes } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { launchMarketOf } from '../../../shared/productLaunch'
import { viralJobKind, viralKindSpec } from '../../../shared/viralKindSpec'
import { shootKindOf } from '../../../shared/viralKinds'
import { MAN_PERSON, fitWearer } from '../../../shared/viralWearer'
import {
  isRingInHand, withoutRingInHand, FIRST_IMAGE_FAILED, PHOTO_UNCLEAR, isFirstImageFailure, IMAGE_BUDGET_OUT, LOOK_BUDGET_OUT, LOOK_CREDITS_MAX, NEAR_COPY, viralMaxImages, viralImageTries, MAX_TOO_BIG, MAX_TAKES_PER_SHOT, STEADY_FROM_TAKE, TAKES_PER_SHOT, calmShot, cleanLessons, isWornAction, pickViralTake, viralActionFallback, viralCalmAction, viralCaptionForeign, viralCaptionOverclaims, viralCountedActions, viralCutRange, viralFilms, viralSafeCaption,
  type ViralCaptionCheck, type ViralFilm, type ViralShootJob, type ViralSetupImage, type ViralShot, type ViralTake,
} from '../../../shared/viralShoot'
import { getAppPaths } from '../../lib/paths'
import { chatCreditsOf, withSpendOwner } from '../clone/spendLog'
import { sourceOfReference } from '../content-hub/referenceAuthor'
import { productsRepo } from '../products/repo'
import { FILM_MIN_SEC, STOCK_MAX_SHOTS, stockFault, stockCaptionOff, stockCard, stockCombo, stockPoseGroup, stockShots, withoutRepeats, type StockFault, type StockRefill } from '../../../shared/viralImageStock'
import type { ViralKind } from '../../../shared/viralKinds'
import type { Product } from '../products/types'
import { forgetTakes, neededFiles, removeMiddleFiles, takeFileName } from './cleanup'
import { kitOutdated, viralEngine, type ProductKit, type ViralEngine } from './engine'
import { withoutGlitches } from './glitchFrames'
import { imageStock, stockFilmed } from './imageStock'
import { viralJobStore } from './jobStore'
import { Lane } from './lane'
import { memoryLow } from '../ffmpeg/pool'
import { DRAWS_AT_ONCE, stockDrawn } from './drawSignal'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'

let engine: ViralEngine = viralEngine
let listProducts: () => Promise<Product[]> = () => productsRepo.list()
let pollMs = 8000
/** 平台维护、超时、网络断：不是画得不好，等一等再试，不占「最多画几次」 */
const PLATFORM_DOWN = /维护|超时|timeout|timed out|generate failed|HTTP (429|5\d\d)|fetch failed|ECONN|network|terminated|稍后/i
const PLATFORM_WAITS_SEC = [5, 20, 60, 120, 180, 300, 300, 300, 300]
/** 看商品图时平台没回应，隔多久再看 */
const KIT_WAITS_SEC = [20, 60, 180]
/** 整条检查有一项没答上来，隔多久再问；还不行才留给人看 */
const FINAL_WAITS_SEC = [10, 40, 120]
/** 别的镜头都做好、够一条片了，还没画成的那个最多再等这么久 */
const SLOW_SHOT_SEC = 180
let waitUnitMs = 1000
const VIDEO_TIMEOUT_MS = 20 * 60_000
/** 平台可能已经画了、扣了钱，只是没拿到图：要占一次次数，不能无限重画。错误上写明 maybePaid 的以它为准 */
const IMAGE_MAYBE_PAID = /超时|timeout|timed out|terminated|出图下载失败/i

/** 同时做几条，店长设置里可以调 */
const MAX_PARALLEL = 6
let parallel = 2

/** 不管同时做几条，交给平台的总量封顶：再多平台只会排队、超时。以前最多 2 条一起做，量和这里差不多 */
const newLanes = () => ({
  image: new Lane(6),
  /** 一格 = 一条视频，平台做完并下载好才让出来。以前一格最多 2 条、共 24 条平台也受得住，两条片子一起做最多 16 个镜头 */
  video: new Lane(16),
  submit: new Lane(4),
  /** 合成要占满几个 CPU 核 */
  compose: new Lane(2),
})
let lanes = newLanes()

/** 正在跑的任务；值变成 true 表示用户点了停止 */
const active = new Map<string, { stop: boolean }>()
const queue: string[] = []
/** 只给图库画图的：有自己的位置，不和拍视频抢 */
const drawJobs = new Set<string>()
/** 补图库的任务要收尾：付过钱的画完、查完，不再画新的 */
const finishing = new Set<string>()
/** 这次运行里买了几张图：刚决定要交、还没落盘的也看得见 */
const bought = new Map<string, number>()
/** 排队先后：0 用户自己点的，1 店长开的、已经看完拍法的，2 店长新开的 */
const ranks = new Map<string, 0 | 1 | 2>()
const inLane = <T>(lane: keyof typeof lanes, id: string, task: () => Promise<T>, already = false) => lanes[lane].run(id, ranks.get(id) === 0, async () => {
  check(id)
  return await task()
}, already)

const DAY_MS = 24 * 3600_000
/** 店长做成的 3 天后清中间文件；没做成的留 14 天，方便再做一次 */
const CLEAN_DONE_MS = 3 * DAY_MS
const CLEAN_FAILED_MS = 14 * DAY_MS
/** 这么久没动过的任务合并存放，做好的只留列表、审核、发布要看的 */
const ARCHIVE_MS = 14 * DAY_MS
/** 给界面的列表：结束超过一天的不带分镜和视频明细，每 3 秒刷新一次也不卡 */
const LIST_FULL_MS = DAY_MS
const FIRST_UPKEEP_MS = 5 * 60_000
let now = () => Date.now()

class Stopped extends Error {}
/** 图库里现在没有能用的图：不是没做成，等有图了再开 */
export class NoStock extends Error {}
/** 不再等的那个镜头：在它自己的流程里，下一次检查时就停下，不影响别的镜头 */
const shotScope = new AsyncLocalStorage<{ dropped: boolean }>()

const jobsRoot = () => join(getAppPaths().dataDir, 'viral-shoot')
const jobDir = (id: string) => join(jobsRoot(), id)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const message = (error: unknown) => String((error as Error)?.message || error).slice(0, 300)

async function find(id: string) {
  const job = (await viralJobStore.read()).get(id)
  if (!job) throw new Error('这条复刻已经不在了')
  return job
}

/** 这一轮看图花了多少：开工时记下起点，跟着任务一起存，关了软件再开接着算 */
const lookBase = new Map<string, number>()
const looksOf = (id: string) => Math.round((lookBase.get(id) ?? 0) + chatCreditsOf(`viral:${id}`))
/** 因为看图花到上限，没再画、没再拍的 */
const lookedOut = new Set<string>()
/** 花到上限了：手上付过钱的照样查完，不再开新的 */
function noMoreLooks(id: string) {
  if (!lookBase.has(id) || looksOf(id) < LOOK_CREDITS_MAX) return false
  lookedOut.add(id)
  return true
}

async function update(id: string, change: (job: ViralShootJob) => void) {
  const job = (await viralJobStore.read()).get(id)
  if (!job) throw new Stopped()
  change(job)
  if (lookBase.has(id)) job.looked = looksOf(id)
  job.updatedAt = now()
  snapshots.delete(id)
  const copy = structuredClone(job)
  await viralJobStore.save(job)
  return copy
}

const settled = (job: ViralShootJob) => job.status === 'done' || job.status === 'review' || job.status === 'failed' || job.status === 'stopped'

/** 老任务只留列表、审核收件箱、自动发布要看的 */
function lighten(job: ViralShootJob): ViralShootJob {
  const { kit: _kit, bottoms: _bottoms, boxes: _boxes, ...rest } = job
  return {
    ...rest,
    actions: job.actions ?? [...new Set((job.card?.shots ?? []).map((shot) => shot.action))],
    card: job.card && { suitable: job.card.suitable, reason: job.card.reason, summary: job.card.summary, person: '', room: '', shots: [], captions: job.card.captions },
    images: Object.fromEntries(Object.entries(job.images).filter(([, image]) => image.path)),
    takes: {},
    light: true,
  }
}

/** 列表隔几秒就要一次：没变过的任务不重新复制 */
const snapshots = new Map<string, { light: boolean; job: ViralShootJob }>()
function snapshot(job: ViralShootJob) {
  const light = Boolean(job.light) || (settled(job) && now() - job.updatedAt > LIST_FULL_MS)
  let kept = snapshots.get(job.id)
  if (kept?.light !== light) snapshots.set(job.id, (kept = { light, job: structuredClone(light ? lighten(job) : job) }))
  return kept.job
}

async function findProduct(id: string) {
  const product = (await listProducts()).find((item) => item.id === id)
  if (!product) throw new Error('商品库里找不到这个商品')
  return product
}

/** 开工前先把小图换成大图；没换成就记一笔，提醒你也让店长往后排 */
async function readyProduct(id: string) {
  const job = await find(id)
  const found = await findProduct(job.productId)
  const { product, photoSmall, sizeMissing } = await engine.readyProduct(found, viralJobKind(job)).catch((error) => {
    console.warn('[viral-shoot] 商品图没检查成', message(error))
    return { product: found, photoSmall: false, sizeMissing: false }
  })
  await update(id, (item) => {
    item.photoSmall = photoSmall || undefined
    item.sizeMissing = sizeMissing || undefined
  })
  return product
}

async function rest(id: string, seconds: number, enough = () => false) {
  for (let left = seconds; left > 0 && !enough(); left -= 5) {
    check(id)
    await sleep(5 * waitUnitMs)
  }
}

/** produce 里 rest 是「其余的画面」，等一等用这个名字 */
const pause = rest

/** 换人登录后只做这个人自己点的；店主的先停在这一步，回来接着做 */
const jobKey = (id: string) => `viral:${id}`
const mayRun = (id: string) => mayStartJob({ key: jobKey(id) })
const held = new Set<string>()

function check(id: string) {
  if (active.get(id)?.stop !== false || shotScope.getStore()?.dropped || !mayRun(id)) throw new Stopped()
}

/** 有一个出错也等其余的停稳再报错，免得任务已经结束了还在后面继续花点数 */
async function waitAll<T>(tasks: Promise<T>[]) {
  const results = await Promise.allSettled(tasks)
  const failed = results.find((result) => result.status === 'rejected')
  if (failed) throw (failed as PromiseRejectedResult).reason
}

/* ------------------------------------------------------------------ 出图 */

/** 先出「戴着」那张定下人和房间，其他画面照着它出，整条片子才是同一个人 */
function setupsOf(shots: ViralShot[], /** 挂绳照着商品图改：先出「拿着」那张，和商品图一个姿势 */ held?: { images: ViralShootJob['images'] }) {
  const setups = [...new Map(shots.map((shot) => [shot.setup, shots.find((item) => item.setup === shot.setup)!])).values()]
  const drawn = held && setups.find((shot) => held.images[String(shot.setup)]?.path)
  // 换过动作的那张可能还没重画好：有别的就用别的定人物、场景，它画不成也只少一个镜头
  const own = setups.some((shot) => !shot.calm) ? setups.filter((shot) => !shot.calm) : setups
  const master = drawn ?? (held && setups.find((shot) => shot.action === 'hold')) ?? own.find((shot) => isWornAction(shot.action) && shot.action !== 'compare') ?? own.find((shot) => isWornAction(shot.action)) ?? own[0]!
  return { master, rest: setups.filter((shot) => shot !== master) }
}

/** 这是第几个「拿着」的画面（从 0 数） */
const holdNo = (shots: ViralShot[], shot: ViralShot) => Math.max(0, [...new Set(shots.filter((item) => item.action === 'hold').map((item) => item.setup))].indexOf(shot.setup))

/** 看图平台没回答不怪图：等一等再问同一张，比重画划算 */
async function judgeImage(id: string, input: Parameters<ViralEngine['checkImage']>[0]) {
  for (const waitSec of [0, 0, 60, 180]) {
    await rest(id, waitSec)
    const verdict = await engine.checkImage(input).catch((error) => {
      console.warn('[viral-shoot] 画面没检查成', message(error))
      return null
    })
    if (verdict && !verdict.noAnswer) return verdict
  }
  throw new Error('看图平台一直没回答，画面没法检查，请稍后再做一次')
}

/** 看图的平台一时超时、断线：等一等再看，不让整条作废。密钥不对、图看不清这类等也没用 */
async function kitWhenUp(id: string, look: () => Promise<ProductKit>) {
  for (let tries = 0; ; tries += 1) {
    try {
      return await look()
    } catch (error) {
      if (tries >= KIT_WAITS_SEC.length || !PLATFORM_DOWN.test(message(error))) throw error
      await rest(id, KIT_WAITS_SEC[tries]!)
      check(id)
    }
  }
}

/** 每条片子这一轮还能花钱出几张。几张图同时在画，边看边扣，不会一起冲过上限 */
const budgets = new Map<string, { left: number }>()
const setBudget = (job: ViralShootJob, setups: number) => budgets.set(job.id, { left: Math.max(0, viralMaxImages(setups, viralJobKind(job)) - Math.max(0, job.usage.images - (job.paidFrom ?? 0))) })

const FIX_PHOTO = '到商品库给这款换一张更清楚的正面大图当封面，再回来点「再做一次」；还不行就换一条爆款'
const FIX_REFERENCE = '不用换商品图：点「再做一次」重画，还不行就换一条爆款'
const FIRST_IMAGE_WHY: Record<StockFault, [string, string]> = {
  big: ['首饰画得太大', '到商品库给这款填上真实尺寸，再回来点「再做一次」；还不行就换一条爆款'],
  design: ['和真实商品对不上', FIX_PHOTO],
  blur: ['首饰太小看不清', FIX_REFERENCE],
  place: ['背景和原片差太多，不是商品图的问题', FIX_REFERENCE],
  mess: ['露脸、有字或有别的首饰，不是商品图的问题', FIX_REFERENCE],
  loose: ['首饰悬空没夹住，不是商品图的问题', FIX_REFERENCE],
}
/** 第一张没过，照最后一次没过的原因说；几次里有一次是款式不对，就按款式说 */
function firstImageWhy(images: ViralShootJob['images'], key: string) {
  const faults = [images[key], images[twinOf(key)]].flatMap((image) => [image?.reason, image?.earlier]).filter((reason): reason is string => Boolean(reason)).map(stockFault)
  return FIRST_IMAGE_WHY[faults.includes('design') ? 'design' : faults[0] ?? 'design']
}

/** 用上的画面里有没有和原片很像的；没有了就把标记去掉 */
function markNear(item: ViralShootJob) {
  if (Object.values(item.images).some((image) => image.path && image.near)) item.nearCopy ??= { why: NEAR_COPY, at: Date.now() }
  else delete item.nearCopy
  item.lightOff = Object.values(item.images).some((image) => image.path && image.lightOff) || undefined
}

/** 同一个画面两张一起画时，第二张记在这里；有结论就并回去，不留着 */
const twinOf = (key: string) => `${key}b`

/** 挂绳零件多：改过的那张只剩小毛病就接着改，一直拿毛病最少的那张改。首饰照旧只改一次 */
const keepsEditing = (kind: ViralKind) => kind === 'phone_strap'
/** 一起画的那张毛病更少：拿它接着改 */
function betterBase(own: ViralSetupImage, other?: ViralSetupImage): ViralSetupImage {
  if (!other?.fixFrom || other.faults === undefined || !existsSync(other.fixFrom) || (own.fixFrom && (own.faults ?? Infinity) <= other.faults)) return own
  return { ...own, fixFrom: other.fixFrom, faults: other.faults, reason: other.reason, earlier: own.reason !== other.reason ? own.reason : other.earlier }
}

/**
 * 一个画面：第一张单独画；不合格，后面两张一起画，先合格的先用，不用再等第二轮（出图、检查一轮要两三分钟）。
 * 总数还是 viralImageTries 张（挂绳多几张：多出来的一张接一张改）。画太大的不一起画：再大一次就换商品尺寸，多画也没用。
 */
async function makeSetup(id: string, shot: ViralShot, kit: ProductKit, masterPath?: string) {
  const key = String(shot.setup)
  const twin = twinOf(key)
  const race = { won: undefined as string | undefined }
  const errors: Record<string, unknown> = {}
  const open = (image?: ViralSetupImage) => Boolean(image?.asked || image?.pendingPath)
  const job = await find(id)
  // 图库取来的图都是挑过的：没挑过的不能当场画一张顶上
  if (job.stock) {
    const path = job.images[key]?.path
    return path && existsSync(path) ? path : undefined
  }
  const kind = viralJobKind(job)
  const tries = viralImageTries(kind)
  let { images } = job
  // 第一张换过动作、关了软件又接着做：照换之前那张画，还是同一个人、同一个地方
  masterPath ??= Object.entries(images).filter(([slot, image]) => slot !== key && image.swapped).flatMap(([, image]) => [image.path, image.voided]).find((path) => path && existsSync(path))
  // 上次两张一起画到一半就关了软件：没拿到图的那张并回来，次数照算
  if (images[twin] && !open(images[twin])) {
    // 还没交出去的那张没算过次数，不用管
    images = (await update(id, (item) => {
      const second = item.images[twin]!
      delete item.images[twin]
      const main = item.images[key]
      if (main && !main.path) item.images[key] = { ...(keepsEditing(kind) && !open(main) ? betterBase(main, second) : main), tries: Math.min(tries, main.tries + second.tries) }
    })).images
  }
  if (!open(images[twin])) {
    const first = await drawSetup(id, shot, kit, masterPath, key, 1, race, errors)
    if (first) return first
    if (finishing.has(id)) {
      if (errors[key]) throw errors[key]
      return undefined
    }
    images = (await find(id)).images
    const state = images[key]
    // 平台出错没画成的不一起画：那不是图的问题
    if (!state?.reason || errors[key] || state.tries !== 1 || state.tooBig || state.alike || tries < 3) {
      const path = await drawSetup(id, shot, kit, masterPath, key, tries, race, errors)
      if (!path && errors[key]) throw errors[key]
      return path
    }
    // 一张在原图上改那一处，另一张整张重画；没有能改的就两张都重画
    await update(id, (item) => void (item.images[twin] = { tries: 0, reason: state.reason, ...(state.earlier ? { earlier: state.earlier } : {}), ...(state.voided ? { voided: state.voided } : {}), ...(state.swapped ? { swapped: true } : {}) }))
  }
  const tasks = [drawSetup(id, shot, kit, masterPath, key, tries - 1, race, errors), drawSetup(id, shot, kit, masterPath, twin, 1, race, errors)]
  // 先合格的直接用；另一张画完只记账，不再检查
  const winner = await Promise.any(tasks.map(async (task) => (await task) ?? Promise.reject(new Error('不合格')))).catch(() => undefined)
  if (winner) {
    for (const task of tasks) task.catch((error) => { if (!(error instanceof Stopped)) console.warn('[viral-shoot] 没用上的那张', message(error)) })
    return winner
  }
  // 有一张停在半路（用户停止、密钥不对、还在平台上）：各记各的，下次接着查
  await waitAll(tasks)
  await update(id, (item) => {
    const [a, b] = [item.images[key], item.images[twin]]
    delete item.images[twin]
    if (!a || !b) return
    const tooBig = (a.tooBig ?? 0) + (b.tooBig ?? 0)
    // 挂绳留着毛病最少的那张，「再做一次」从它接着来
    if (keepsEditing(kind)) item.images[key] = { ...betterBase(a, b), tries, ...(tooBig ? { tooBig } : {}) }
    else item.images[key] = { ...a, tries, fixFrom: undefined, ...(b.reason && b.reason !== a.reason ? { earlier: b.reason } : {}), ...(tooBig ? { tooBig } : {}) }
  })
  if (errors[key] && errors[twin]) throw errors[key]
  return undefined
}

/** slot = 记在 images 的哪一格；most = 这一格最多画到第几张 */
async function drawSetup(id: string, shot: ViralShot, kit: ProductKit, masterPath: string | undefined, slot: string, most: number, race: { won: string | undefined }, errors: Record<string, unknown>): Promise<string | undefined> {
  const key = String(shot.setup)
  const kind = viralJobKind(await find(id))
  const maxTries = viralImageTries(kind)
  let platformRetry = 0
  let rechecks = 0
  /** 另一张已经合格：这一格不用再记，花的钱照记 */
  const put = (item: ViralShootJob, state: ViralSetupImage) => { if (!race.won) item.images[slot] = state }
  const checks = (job: ViralShootJob) => {
    const sibling = masterPath && Object.values(job.images).some((image) => image.path === masterPath)
    return { person: job.card!.person, presenter: job.card!.presenter, ...(sibling ? { approved: true } : {}) }
  }
  let mine: string | undefined
  for (;;) {
    if (mine || race.won) return mine
    check(id)
    const job = await find(id)
    const saved = job.images[slot] ?? { tries: 0 }
    const state = keepsEditing(kind) && slot === key && !saved.path && !saved.asked && !saved.pendingPath && !saved.alike ? betterBase(saved, job.images[twinOf(key)]) : saved
    if (state.path && existsSync(state.path)) return state.path
    // 只是和原片太像的那张已经多画过一张了，或者没有次数了：就用它
    if (state.alike && !state.asked && !state.pendingPath && state.tries >= maxTries && (await useAlike(state))) return mine
    // 上次画好了、还没检查完：接着检查，不再花钱画
    const pending = state.pendingPath && existsSync(state.pendingPath) ? state.pendingPath : undefined
    /** 整张画好了、小修没做完就停了：从这张接着做 */
    const rough = state.rough ? pending : undefined
    if (pending && !rough) {
      await settle(pending, state, await judgeImage(id, { shot, kit, imagePath: pending, masterPath, ...checks(job), kind: viralJobKind(job) }))
      continue
    }
    // 上一张平台收下了、还没拿到：先按任务号回查，不占新的次数
    // 一天了还没拿到的不再认
    const asked = state.asked && Date.now() - (state.asked.at ?? Date.now()) < OPEN_TASK_MS ? state.asked : undefined
    const before: ViralSetupImage = { ...state, pendingPath: undefined, rough: undefined, sending: undefined, asked: undefined, tries: Math.max(0, state.tries - (asked || rough ? 1 : 0)) }
    // 收尾：手上没有付过钱的了，不再开新的。只是和原片太像的那张是合格的，照用
    if (finishing.has(id) && !asked && !rough) {
      await useAlike(before)
      return mine
    }
    if (!asked && !rough && state.tries >= most) {
      // 几次都是画到一半关了软件，不是图不合格：照实说，别当成款式看错了
      if (state.sending && !state.reason && state.tries >= maxTries) errors[slot] ??= new Error('画图时软件关了几次，没等到图。点「再做一次」接着画')
      return undefined
    }
    const outPath = join(jobDir(id), `image_${key}_${Date.now().toString(36)}${slot === key ? '' : 'b'}.png`)
    // 还在排队：不算次数，这时候关了软件等于没画过
    if (!rough) await update(id, (item) => put(item, asked ? { ...before, asked, tries: before.tries + 1 } : before))
    let sent = 0
    /** 这一轮已经记进 usage.images 的张数；画完按真正花的对一次，多退少补 */
    let counted = 0
    /** 已经交出去、没退回来的张数 */
    let taken = 0
    let draft: string | undefined
    /** 这张的次数已经先算进 images 里了 */
    let marked = false
    /** 没花成：退回来。另一张这时已经合格的，次数算在它那里 */
    const unmark = (item: ViralShootJob) => {
      item.usage.images = Math.max(0, item.usage.images - counted)
      const winner = item.images[key]
      if (race.won && marked && winner) winner.tries = Math.max(1, winner.tries - 1)
    }
    const onTask = async ({ taskId, model, base }: { taskId: string; model: string; base?: string }) => {
      sent += 1
      await update(id, (item) => {
        // 交之前已经记过的不再记
        const early = sent <= counted
        if (!early) {
          counted += 1
          item.usage.images += 1
        }
        const winner = item.images[key]
        // 另一张先合格了，这张才被收下：钱花了，次数也算
        if (race.won) { if (winner && sent === 1 && !marked) winner.tries = Math.min(maxTries, winner.tries + 1) }
        else item.images[slot] = { ...before, tries: before.tries + 1, asked: { taskId, model, at: Date.now(), live: true, ...(base ? { base } : {}) } }
      })
    }
    const budget = budgets.get(id)
    /** 收尾时还没交出去的不交了；已经交了的，它的放大重画、改小照做 */
    const tooLate = () => finishing.has(id) && !asked && !rough && !taken
    const pay = {
      // 另一张已经合格、用户点了停止、总数到顶：不再花钱
      take: () => {
        if (tooLate() || race.won || !mayRun(id) || active.get(id)?.stop !== false || shotScope.getStore()?.dropped || (budget && budget.left <= 0) || noMoreLooks(id)) return false
        if (budget) budget.left -= 1
        taken += 1
        bought.set(id, (bought.get(id) ?? 0) + 1)
        return true
      },
      back: () => {
        if (budget) budget.left += 1
        taken -= 1
        bought.set(id, (bought.get(id) ?? 0) - 1)
      },
      // 先记一笔再交：同步出图没有任务号，交到一半关了软件，下次才知道可能已经付过。放大重画、改小只记张数
      note: async () => {
        if (taken <= counted) return
        const whole = !counted && !asked && !rough
        counted += 1
        await update(id, (item) => {
          item.usage.images += 1
          if (!whole || race.won) return
          marked = true
          put(item, { ...before, tries: before.tries + 1, sending: Date.now() })
        })
      },
    }
    /** 整张刚画好就另存一份记下：后面的小修直接改原文件，改到一半关了软件那个文件可能是坏的 */
    const onDrawn = async () => {
      if (race.won) return
      const copy = `${outPath}.first.png`
      try {
        await copyFile(outPath, copy)
        await update(id, (item) => put(item, { ...before, tries: before.tries + 1, pendingPath: copy, rough: true }))
        draft = copy
      } catch (error) {
        if (error instanceof Stopped) throw error
        console.warn('[viral-shoot] 刚画好的图没另存成，接着做', message(error))
      }
    }
    const drawn = await inLane('image', id, async () => {
      if (tooLate()) throw Object.assign(new Error('收尾，不再画新的'), { maybePaid: false, noPay: true })
      return await engine.makeImage({ shot, ...(kit.pose === 'held' ? { variant: holdNo(job.card!.shots, shot) } : {}), card: job.card!, kit, referencePath: job.referencePath, masterPath, outPath, retryReason: [state.reason, state.earlier && `also do not bring back the earlier fault: ${state.earlier}`].filter(Boolean).join('; ') || undefined, fixFrom: state.fixFrom, check: checks(job), platformRetry, kind: viralJobKind(job), lessons: job.lessons, asked, drawn: rough, pay, onTask, onDrawn })
    }).catch((error) => {
      if (error instanceof Stopped) throw error
      errors[slot] = error
      console.warn('[viral-shoot] 这张没出成', message(error))
      return undefined
    })
    if (!drawn) {
      const lastError = errors[slot]
      if ((lastError as { noPay?: boolean }).noPay) {
        await update(id, (item) => {
          unmark(item)
          put(item, before)
        })
        if (race.won) return undefined
        check(id)
        if (tooLate()) {
          delete errors[slot]
          continue
        }
        if (await useAlike(before)) return mine
        throw new Error(lookedOut.has(id) ? LOOK_BUDGET_OUT : IMAGE_BUDGET_OUT)
      }
      const error = lastError as { maybePaid?: boolean; taskId?: string; images?: number; model?: string; base?: string; offline?: boolean }
      const maybePaid = error.maybePaid ?? (Boolean(error.images) || IMAGE_MAYBE_PAID.test(message(lastError)))
      const same = Boolean(asked && asked.taskId === error.taskId)
      // 密钥不对、根本没连上：等也没用，任务号留着，马上告诉用户
      const blocked = maybePaid && Boolean(error.taskId) && (isBadKey(lastError) || (same && asked?.last && error.offline === true))
      // 用户点了「再做一次」又查过一回还是没有：不再等它，重画
      const giveUp = same && Boolean(asked?.last) && !blocked
      const waiting = maybePaid && error.taskId && !giveUp ? { taskId: error.taskId, model: error.model, base: error.base ?? asked?.base, at: (same ? asked?.at : undefined) ?? Date.now(), ...(same && asked?.last ? { last: true as const } : {}) } : undefined
      const down = PLATFORM_DOWN.test(message(lastError))
      const free = !maybePaid && down && platformRetry < PLATFORM_WAITS_SEC.length
      await update(id, (item) => {
        // 回查同一张不重复记；平台说没做成的会退点，把记的那张减掉
        const spent = error.images ?? (maybePaid && !asked && !rough ? 1 : 0)
        if (spent > 0) item.usage.images = Math.max(0, item.usage.images + spent - counted)
        else {
          unmark(item)
          item.usage.images = Math.max(0, item.usage.images + spent - (asked && error.maybePaid === false ? 1 : 0))
        }
        put(item, free ? (rough ? state : before) : { ...before, asked: waiting, tries: before.tries + 1 })
      })
      if (blocked) throw lastError
      if (giveUp) {
        // 出图那边也按要求记着这个任务，不关掉的话重画又会接着等它
        await closeTask(asked!.taskId)
        continue
      }
      if (waiting) {
        // 查了二十多分钟还没有：停下，任务号留着，「再做一次」接着查
        if (rechecks >= PLATFORM_WAITS_SEC.length) throw lastError
        await rest(id, PLATFORM_WAITS_SEC[rechecks]!)
        rechecks += 1
      } else if (free) {
        await rest(id, PLATFORM_WAITS_SEC[platformRetry]!, () => finishing.has(id))
        platformRetry += 1
      } else if (maybePaid && down) await rest(id, PLATFORM_WAITS_SEC[Math.min(before.tries, PLATFORM_WAITS_SEC.length - 1)]!, () => finishing.has(id))
      continue
    }
    delete errors[slot]
    // 画出来了：下一张要是不合格重画，从便宜的模型重新来，不接着用维护时换上的贵的
    platformRetry = rechecks = 0
    const tried: ViralSetupImage = { ...before, tries: before.tries + 1 }
    await update(id, (item) => {
      // 平台收下时已经记过的不再记
      item.usage.images = Math.max(0, item.usage.images + drawn.images - counted)
      // 太大的已经有结论；别的先记下，检查到一半停了下次接着查
      if (!drawn.tooBig) put(item, { ...tried, pendingPath: outPath })
    })
    // 记下的已经是做完的那张了
    if (!drawn.tooBig && !race.won) for (const path of [draft, rough]) if (path) await rm(path, { force: true }).catch(() => undefined)
    if (race.won) return undefined
    if (!drawn.tooBig) {
      // 量大小的时候已经在查了：查成了直接用，没查成的照旧重新查
      const verdict = await drawn.checking?.catch(() => null)
      check(id)
      if (verdict && !verdict.noAnswer) await settle(outPath, tried, verdict)
      continue
    }
    // 停下的时候没让它花钱改小：不算「太大」，下次按任务号接着做
    if (sent || asked || draft || rough) check(id)
    // 收小、改小都试过了还是太大；写上量出来多少，下一张才知道差多远
    const measured = drawn.drawnMm && drawn.targetMm ? `: they measure about ${Math.round(drawn.drawnMm)} mm ${isWornAction(shot.action) && job.kind && job.kind !== 'earring' ? `compared with ${viralKindSpec(job.kind).image.relative.split(' or ')[0]}` : isWornAction(shot.action) && shot.action !== 'compare' ? 'next to the ear' : 'next to the hand'}, they must be ${Math.round(drawn.targetMm)} mm` : ''
    await settle(outPath, tried, { ok: false, reason: viralKindSpec(job.kind).image.tooBig + measured }, true)
  }

  /** 重画的没更好：用原来那张，标上「和原片很像」，不判失败 */
  async function useAlike(state: ViralSetupImage) {
    const { alike } = state
    if (!alike || !existsSync(alike.path) || race.won) return false
    await update(id, (item) => {
      race.won = mine = alike.path
      item.images[key] = { tries: state.tries, path: alike.path, near: true, ...(alike.lightOff ? { lightOff: true as const } : {}), ...(state.swapped ? { swapped: true } : {}) }
      if (alike.bottom) (item.bottoms ??= {})[key] = alike.bottom
      if (alike.box) (item.boxes ??= {})[key] = alike.box
      markNear(item)
    })
    return true
  }

  /** 记下这张合不合格；state 里的次数已经算上这一张 */
  async function settle(imagePath: string, state: ViralSetupImage, verdict: Awaited<ReturnType<typeof judgeImage>>, big = false) {
    // 多画的那张不合格：不再画，用原来那张
    if (!verdict.ok && (await useAlike(state))) return
    const tooBig = (state.tooBig ?? 0) + (big ? 1 : 0)
    await update(id, (item) => {
      if (race.won) return
      if (item.imagesOnly && !verdict.ok) (item.fails ??= []).push({ setup: shot.setup, reason: verdict.reason })
      // 一起画的那张也算次数
      const drawnAll = Math.min(maxTries, (item.images[key]?.tries ?? 0) + (item.images[twinOf(key)]?.tries ?? 0)) || state.tries
      // 样样合格，只是和原片几乎逐件一样：还有次数就再画一张、只换物件，只画一次
      if (verdict.ok && verdict.alike && !state.alike && slot === key && !item.images[twinOf(key)] && state.tries < maxTries) {
        item.images[key] = { ...state, pendingPath: undefined, asked: undefined, reason: verdict.alike, earlier: undefined, fixFrom: imagePath, ...(state.faults === undefined ? {} : { faults: undefined }), alike: { path: imagePath, ...(verdict.lightOff ? { lightOff: true as const } : {}), ...(verdict.bottom ? { bottom: verdict.bottom } : {}), ...(verdict.box ? { box: verdict.box } : {}) } }
        if (verdict.share && !kit.share) {
          kit.share = verdict.share
          if (item.kit) item.kit.share = verdict.share
        }
        return
      }
      // 挂绳：改完毛病更多、连人都画坏了，就回到原来毛病少的那张接着改
      const held = keepsEditing(kind) && !verdict.ok && state.fixFrom && state.faults !== undefined && existsSync(state.fixFrom) && !(verdict.edit && (verdict.faults ?? 1) <= state.faults)
      if (verdict.ok) {
        race.won = mine = imagePath
        delete item.images[twinOf(key)]
      }
      item.images[verdict.ok ? key : slot] = verdict.ok ? { tries: drawnAll, path: imagePath, ...(verdict.alike ? { near: true } : {}), ...(verdict.lightOff ? { lightOff: true as const } : {}), ...(state.swapped ? { swapped: true } : {}) } : {
        tries: tooBig >= MAX_TOO_BIG ? maxTries : state.tries,
        reason: held ? state.reason : verdict.reason,
        ...(held ? (verdict.reason !== state.reason ? { earlier: verdict.reason } : {}) : state.reason && state.reason !== verdict.reason && !big ? { earlier: state.reason } : {}),
        ...(tooBig ? { tooBig } : {}),
        ...(state.voided ? { voided: state.voided } : {}),
        ...(state.swapped ? { swapped: true as const } : {}),
        // 已经是改过的那张就不再接着改，整张重画；挂绳接着改
        ...(held ? { fixFrom: state.fixFrom, faults: state.faults } : verdict.edit && (keepsEditing(kind) || !state.fixFrom) ? { fixFrom: imagePath, ...(keepsEditing(kind) ? { faults: verdict.faults ?? 1 } : {}) } : {}),
      }
      if (verdict.ok) markNear(item)
      if (verdict.ok && verdict.bottom) (item.bottoms ??= {})[key] = verdict.bottom
      if (verdict.ok && verdict.box) (item.boxes ??= {})[key] = verdict.box
      // 商品图太小量不出链子多长：就照第一张合格的画面，后面每个镜头都跟它一样长
      if (verdict.ok && verdict.share && !kit.share) {
        kit.share = verdict.share
        if (item.kit) item.kit.share = verdict.share
      }
    })
  }
}

/* ------------------------------------------------------------------ 出视频 */

const saveTake = (id: string, shotId: string, index: number, change: Partial<ViralTake>) => update(id, (job) => void Object.assign(job.takes[shotId]![index]!, change))
const takeOf = async (id: string, shotId: string, index: number) => (await find(id)).takes[shotId]![index]!
const takePath = (id: string, shotId: string, take: ViralTake) => join(jobDir(id), takeFileName(shotId, take.taskId!))

/** 等平台做好并下载回来。钱已经花了，等不到也不当成「没做好」去补一条 */
async function fetchTake(id: string, shot: ViralShot, index: number) {
  const take = await takeOf(id, shot.id, index)
  const videoPath = takePath(id, shot.id, take)
  // 「再做一次」接着查的：已经等过 20 分钟了，再看一小会儿没有就重新出
  const deadline = Date.now() + (take.rechecked ? Math.min(60_000, pollMs * 6) : VIDEO_TIMEOUT_MS)
  // 第一回没结果先问用户；用户已经点过「再做一次」的，直接当没做好，补一条
  let reached = false
  const giveUp = (reason: string, again: string) => saveTake(id, shot.id, index, { status: 'failed', ...(take.rechecked && !reached ? { unsure: true as const, rechecked: undefined, reason: '连不上平台，点「再做一次」会接着查' } : take.rechecked ? { unsure: undefined, reason } : { unsure: true as const, reason: `${reason}，点「再做一次」${again}` }) })
  let downloads = 0
  let gone = 0
  while (!existsSync(videoPath)) {
    check(id)
    // 断网、平台抖一下都不算失败，任务还在平台上
    const result = await engine.queryVideo({ modelId: take.modelId, taskId: take.taskId! }).catch((error) => {
      // 密钥不对，等也没用；任务号留着，改好密钥接着查
      if (isBadKey(error)) throw error
      console.warn('[viral-shoot] 查视频进度失败，稍后再查', message(error))
      return { status: 'running' as const, url: undefined, error: undefined, offline: true }
    })
    if (!('offline' in result)) reached = true
    if (result.status === 'failed') return void (await saveTake(id, shot.id, index, { status: 'failed', reason: result.error || '平台没做出来' }))
    if (result.url) {
      if (await engine.download(result.url, videoPath).then(() => true, (error) => {
        if (isLinkGone(error)) gone += 1
        return false
      })) return
      downloads += 1
      if (gone >= 2) {
        // 钱花过了，不自动再买；这条不用再查，「再做一次」直接重新出
        await giveUp('视频做好了，但平台给的下载地址已经失效', '会重新出')
        return void (await saveTake(id, shot.id, index, { rechecked: true }))
      }
      if (downloads >= 6) return void (await giveUp('视频下载失败', '会接着下载'))
    }
    if (Date.now() > deadline) return void (await giveUp('等了 20 分钟还没做好', '会接着查'))
    await sleep(pollMs)
  }
}

/** 只看前面 needSec 秒 */
async function lookAtTake(id: string, shot: ViralShot, videoPath: string, kit: ProductKit, imagePath: string, productId: string, needSec: number, waits: number[], /** 不是从首帧图接着拍的那半段：商品不在图上那个位置 */ elsewhere = false) {
  const job = await find(id)
  // 看图平台抖一下，等一等再看：重看不花出视频的钱，比重出一条划算。答过的几项不会重问
  for (const waitSec of waits) {
    await rest(id, waitSec)
    check(id)
    const verdict = await engine.checkVideo({ jobId: id, productId, videoPath, imagePath, kit, action: shot.action, kind: viralJobKind(job), needSec, box: elsewhere ? undefined : job.boxes?.[String(shot.setup)] }).catch(() => null)
    if (verdict) return verdict
  }
  return null
}

/** 坏的地方在后面：只用前面好的那段。前面那段要单独查过一遍，合格了才算；不用重新花钱出视频 */
async function keepFront(id: string, shot: ViralShot, index: number, kit: ProductKit, imagePath: string, productId: string, atLeast: number) {
  const { path, goodUntilSec = 0 } = await takeOf(id, shot.id, index)
  // 检查会多看 0.35 秒
  const front = goodUntilSec - 0.35
  if (!path || !existsSync(path) || front < atLeast) return
  const verdict = await lookAtTake(id, shot, path, kit, imagePath, productId, front, [0, 10])
  if (!verdict) return
  const usable = verdict.same || (verdict.goodUntilSec ?? 0) >= front
  await saveTake(id, shot.id, index, usable ? { status: 'ok', confidence: verdict.same ? verdict.confidence : 0.1, goodUntilSec: front, cuts: verdict.cuts } : { goodUntilSec: verdict.goodUntilSec })
}

const JUMPED = /中途突然换成了另一个画面/
let cutTail = async (path: string, fromSec: number, outPath: string) => {
  const { runFfmpeg } = await import('../ffmpeg/runner')
  await runFfmpeg({ args: ['-y', '-hide_banner', '-loglevel', 'error', '-ss', fromSec.toFixed(3), '-i', path, '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '14', '-pix_fmt', 'yuv420p', outPath] })
}
/**
 * 平台拍到一半自己跳到另一个角度（A-68，7 秒的 2.7 秒处）：前后两半都查过、都是同一件商品，就两半都用，不用重拍。
 * 合起来还不够长的不查，照旧重拍
 */
async function keepBothHalves(id: string, shot: ViralShot, index: number, kit: ProductKit, imagePath: string, productId: string, single: boolean) {
  const { path, goodUntilSec = 0, reason = '' } = await takeOf(id, shot.id, index)
  if (!path || !existsSync(path) || !JUMPED.test(reason)) return
  const need = shot.endSec - shot.startSec
  // 检查会多看 0.35 秒；跳的那一下前后各让一点
  const front = goodUntilSec - 0.35
  const start = goodUntilSec + 0.2
  const rest = (await engine.clipSeconds(path)) - start - 0.15
  if (front < MIN_SHOT_SEC || rest < MIN_SHOT_SEC || front + rest < need * MIN_KEPT) return
  const first = await lookAtTake(id, shot, path, kit, imagePath, productId, front, [0, 10])
  // 后面有跳切的，前面查过没问题也答「不一样」，只是好到跳切那里
  if (!first || !(first.same || (first.goodUntilSec ?? 0) >= front)) return
  // 后半不能用、前半自己就够七成的，照旧只用前半
  const onlyFront = async () => { if (single && front >= Math.max(MIN_SHOT_SEC, need * MIN_KEPT)) await saveTake(id, shot.id, index, { status: 'ok', confidence: 0.1, goodUntilSec: front, cuts: first.cuts }) }
  const tailPath = path.replace(/\.mp4$/i, '') + '_tail.mp4'
  if (!(await cutTail(path, start, tailPath).then(() => existsSync(tailPath), (error) => void console.warn('[viral-shoot] 跳切后面那半段没截成', message(error))))) return await onlyFront()
  const second = await lookAtTake(id, shot, tailPath, kit, imagePath, productId, rest - 0.35, [0, 10], true)
  if (!second?.same || second.goodUntilSec !== undefined) return await onlyFront()
  const both: Partial<CheckedTake> = { status: 'ok', reason: '中途跳了一下，前后两半都查过', confidence: Math.min(first.confidence, second.confidence), goodUntilSec: front, cuts: first.cuts, designBad: undefined, tail: { path: tailPath, sec: rest, ...(second.cuts?.length ? { cuts: second.cuts } : {}) } }
  await saveTake(id, shot.id, index, both)
}

/** 视频在手里、只是看图平台没回答：先重查它（点「再做一次」只重查），不另花钱买新的 */
const unchecked = (take: ViralTake) => take.status === 'bad' && Boolean(take.unsure && take.path && !take.oldMove)

/** 几条都坏了，好的一段最长的是哪条 */
const longestFront = (takes: ViralTake[]) => takes.flatMap((take, index) => (take.status === 'bad' && !take.unsure && !take.oldMove && take.path && (take.goodUntilSec ?? 0) > 0 ? [{ index, good: take.goodUntilSec! }] : [])).sort((a, b) => b.good - a.good)[0]?.index

/** 从第一帧起就不对：回头把首帧图再查一遍，分清是图画错了还是视频变的。画一张图几分钱，出一条视频几毛到一块多 */
async function frameIsBad(id: string, shot: ViralShot, kit: ProductKit, imagePath: string) {
  const job = await find(id)
  const verdict = await engine.checkImage({ shot, kit, imagePath, person: job.card!.person, presenter: job.card!.presenter, kind: viralJobKind(job) }).catch(() => null)
  return Boolean(verdict && !verdict.ok && !verdict.noAnswer)
}

async function judgeTake(id: string, shot: ViralShot, index: number, kit: ProductKit, imagePath: string, productId: string, /** 这条视频只给一个镜头用 */ single: boolean) {
  const take = await takeOf(id, shot.id, index)
  if (take.status !== 'running') return
  const videoPath = takePath(id, shot.id, take)
  const need = shot.endSec - shot.startSec
  const verdict = await lookAtTake(id, shot, videoPath, kit, imagePath, productId, need, [0, 5, 30, 120])
  // 没检查成的不能当好视频用；视频还在，再做一次时只重新检查
  if (!verdict) return void (await saveTake(id, shot.id, index, { status: 'bad', unsure: true, path: videoPath, reason: '没检查成' }))
  const usable = verdict.same || (verdict.goodUntilSec ?? 0) >= need
  const frameBad = !usable && verdict.goodUntilSec === 0 && (await frameIsBad(id, shot, kit, imagePath))
  await saveTake(id, shot.id, index, { status: usable ? 'ok' : 'bad', path: videoPath, reason: verdict.reason, confidence: verdict.same ? verdict.confidence : 0.1, goodUntilSec: verdict.same ? undefined : verdict.goodUntilSec, cuts: verdict.cuts, wrongFrom: !usable && (verdict.wrongDesign || frameBad) ? imagePath : undefined, frameBad: frameBad || undefined, designBad: (!usable && (verdict.design || verdict.wrongDesign)) || undefined })
  // 好的那段够原来的七成：剪掉后面坏的就行，不重新出
  if (!usable) await keepBothHalves(id, shot, index, kit, imagePath, productId, single)
  if (!usable && single && (await takeOf(id, shot.id, index)).status !== 'ok') await keepFront(id, shot, index, kit, imagePath, productId, Math.max(MIN_SHOT_SEC, need * MIN_KEPT))
}

/** 这张首帧图还在用：同一张画面的别的镜头可能刚查出它画错、作废了，那就不能再照它花钱 */
const frameInUse = (job: ViralShootJob, shot: ViralShot, imagePath: string) => job.images[String(shot.setup)]?.path === imagePath

/** 根本没连上（断网几秒；超时不算，可能已经交上去了）：没交上去，等一等再交，不占这个镜头的次数；平台说不行的照旧算一次 */
const NOT_CONNECTED = /fetch failed|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|连不上云端服务器/i
async function submitTake(id: string, input: Parameters<typeof engine.submitVideo>[0]) {
  const shotId = input.shot.id
  // 图库的图：先记成已用再花钱，中途断电也不会给第二条片子用
  if ((await find(id)).stock && !(await imageStock.filmed(id, now()))) throw new Stopped()
  for (let tried = 0; ; tried += 1) {
    try {
      await inLane('submit', id, async () => {
        // 排队、等联网的时候图作废了：不交
        if (!frameInUse(await find(id), input.shot, input.imagePath)) return
        // 先记一笔再交：交到一半关了软件，下次才知道可能已经交过
        await update(id, (item) => void (item.takes[shotId] ??= []).push({ modelId: input.modelId, status: 'running', at: Date.now() }))
        const taskId = await engine.submitVideo(input)
        await update(id, (item) => {
          item.takes[shotId]!.at(-1)!.taskId = taskId
          item.usage.videos += 1
        })
      })
      return
    } catch (error) {
      if (error instanceof Stopped) throw error
      const unsure = Boolean((error as { unsure?: boolean })?.unsure)
      const wait = !unsure && NOT_CONNECTED.test(message(error)) && tried < PLATFORM_WAITS_SEC.length
      await update(id, (item) => {
        const takes = item.takes[shotId]!
        if (wait) takes.pop()
        else Object.assign(takes.at(-1)!, { status: 'failed', reason: message(error), ...(unsure ? { unsure: true } : {}) })
        if (unsure) item.usage.videos += 1
      })
      if (!wait) return
      console.warn('[viral-shoot] 没连上，等一会儿再交视频', message(error))
      for (let left = PLATFORM_WAITS_SEC[tried]!; left > 0; left -= 5) {
        check(id)
        await sleep(5 * waitUnitMs)
      }
    }
  }
}

/** 照这张首帧图拍的从第一帧起就错，回头查图也确实错了；或者查不出图哪里错，但两条都这样：再出视频也一样（A-105） */
const wrongFirstFrame = (takes: ViralTake[], imagePath: string) => !runningTakes(takes).length && !pickViralTake(takes) && (takes.some((take) => take.frameBad && take.wrongFrom === imagePath) || takes.filter((take) => take.wrongFrom === imagePath).length >= 2)

const runningTakes = (takes: ViralTake[]) => takes.flatMap((take, index) => (take.status === 'running' ? [index] : []))

async function makeTakes(id: string, shot: ViralShot, kit: ProductKit, imagePath: string, models: string[], productId: string, light?: string, single = false, /** 款式老拍变，该换动作了：不再照原样花钱 */ calmDue: (job: ViralShootJob) => boolean = () => false, /** 别的镜头已经做不成，这条片子怎么都凑不齐了 */ hopeless: () => boolean = () => false): Promise<'calm' | 'stale' | void> {
  const { kind, lessons } = await find(id)
  const takesNow = async () => (await find(id)).takes[shot.id] ?? []
  // 上次关软件时正在交、没拿到编号：说不准平台收没收到，不能当没交过
  if ((await takesNow()).some((take) => take.status === 'running' && !take.taskId)) {
    await update(id, (item) => {
      for (const take of item.takes[shot.id]!) {
        if (take.status !== 'running' || take.taskId) continue
        Object.assign(take, { status: 'failed', unsure: true, reason: '交视频时软件关了，不确定平台有没有收到' })
        item.usage.videos += 1
      }
    })
  }
  for (;;) {
    check(id)
    const takes = await takesNow()
    // 花过钱但都没结果的，不自动再花一遍，留给用户决定
    const due = !runningTakes(takes).length && calmDue(await find(id))
    if (!runningTakes(takes).length && ((!due && wrongFirstFrame(takes, imagePath)) || pickViralTake(takes) || takes.length >= MAX_TAKES_PER_SHOT || (takes.length > 0 && takes.every((take) => take.unsure)) || takes.some(unchecked) || hopeless())) return
    // 已经坏了两条，或者要换动作了：有一条前面过半是好的，查过就用那段，不再花钱
    const longest = single && (due || takes.length >= 2) && !runningTakes(takes).length ? longestFront(takes) : undefined
    if (longest !== undefined) {
      await keepFront(id, shot, longest, kit, imagePath, productId, Math.max(MIN_SHOT_SEC, (shot.endSec - shot.startSec) * (viralFilms((await find(id)).card!.shots).length > 1 ? 0.5 : MIN_KEPT)))
      if (pickViralTake(await takesNow())) return
    }
    if (!runningTakes(takes).length && noMoreLooks(id)) return
    if (due) return 'calm'
    if (!runningTakes(takes).length && !frameInUse(await find(id), shot, imagePath)) return 'stale'
    const judging: Promise<void>[] = []
    let failure: unknown
    await inLane('video', id, async () => {
      if (!runningTakes(takes).length) {
        // 先交一条，不合格再补；前两条都用最稳的模型，第三条起每补一条换一个
        const have = takes.length
        // 换了动作的重新从最稳的模型拍起；总条数还是最多 4 条
        const old = takes.filter((take) => take.oldMove).length
        const count = have ? 1 : TAKES_PER_SHOT
        for (let at = have; at < have + count; at += 1) {
          check(id)
          const modelId = models[at - old < STEADY_FROM_TAKE ? 0 : (at - old - STEADY_FROM_TAKE + 1) % models.length]!
          // 头两条照原片的动作都没做好（两只耳环来回倒手最容易少一只），就换成这种镜头最稳的动作
          const steady = at - old >= STEADY_FROM_TAKE && (Boolean(kind && kind !== 'earring') || viralCountedActions(kind).includes(shot.action))
          // 上一条为什么不合格也告诉它，免得花同样的钱犯同样的错
          const last = (await takesNow()).filter((take) => take.status === 'bad' && !take.unsure && take.reason).at(-1)?.reason
          await submitTake(id, { shot: steady ? { ...shot, motion: '' } : shot, light, kit, imagePath, modelId, kind: kind ?? 'earring', lessons: last ? [last, ...(lessons ?? [])] : lessons })
        }
      }
      // 下载好就去检查，位置让给下一批
      await waitAll(runningTakes(await takesNow()).map((index) => {
        const fetched = fetchTake(id, shot, index)
        const judged = fetched.then(() => judgeTake(id, shot, index, kit, imagePath, productId, single))
        judged.catch(() => undefined)
        judging.push(judged)
        return fetched
      }))
    }, runningTakes(takes).length > 0).catch((error) => {
      failure = error
    })
    await waitAll(judging)
    if (failure) throw failure
  }
}

/* ------------------------------------------------------------------ 一条片子从头到尾 */

/** 剪掉坏帧后，不到这么长的碎段是一闪，不要 */
const MIN_PIECE_SEC = 0.25
/** 一个镜头剪完至少剩这么长，而且不少于原来的七成 */
const MIN_SHOT_SEC = 0.8
const MIN_KEPT = 0.7
/** 一段最少剩这么长才放进成片 */
const MIN_PART_SEC = 0.4
/** 这条视频真正能用多少秒：后面坏的、中间剪掉的不算 */
const goodSec = (shot: ViralShot, take: CheckedTake) => {
  const length = Math.min(shot.endSec - shot.startSec, take.goodUntilSec ?? Infinity)
  if (take.tail) return Math.min(shot.endSec - shot.startSec, length + take.tail.sec)
  return Math.max(0, length - (take.cuts ?? []).reduce((sum, cut) => sum + Math.max(0, Math.min(cut.to, length) - Math.max(0, cut.from)), 0))
}
/** 够不够一条片：开头那个镜头在、总长不少于计划的七成。少了就是残片，不算做成 */
function wholeFilm(shots: ViralShot[], have: Set<ViralShot>, sec: number) {
  const planned = shots.reduce((sum, shot) => sum + shot.endSec - shot.startSec, 0)
  return have.has(shots[0]!) && sec >= planned * MIN_KEPT - 0.05
}

/** checkedSec：整条都重新查过、合格，到这一秒都能用；0 是查过了不行，别再查 */
type CheckedTake = ViralTake & { checkedSec?: number; /** 跳切后面那半段，单独存成一个文件；sec 是能用到第几秒 */ tail?: { path: string; sec: number; cuts?: ViralTake['cuts'] } }

/** 躲开坏帧：每一段挪到后面第一处没坏帧的地方，先后不变。放不下是 undefined */
function movedParts(parts: ViralFilm['parts'], cuts: NonNullable<ViralTake['cuts']>, start: number, usable: number) {
  const bad = [...cuts].sort((a, b) => a.from - b.from)
  const out: Array<{ from: number; to: number }> = []
  let from = start
  for (const { shot } of parts) {
    const length = shot.endSec - shot.startSec
    for (const cut of bad) if (cut.to > from && cut.from < from + length) from = cut.to
    if (from + length > usable + 0.001) return undefined
    out.push({ from, to: from + length })
    from += length
  }
  return out
}

/** 两半都用：先用前半，不够的接后半；后半放得下整段的，不拦腰切开 */
function halvedParts(parts: ViralFilm['parts'], take: CheckedTake, tail: NonNullable<CheckedTake['tail']>, range: ReturnType<typeof viralCutRange>) {
  let front = Math.min(range.from, 0.05)
  let back = 0
  return parts.map(({ shot }) => {
    const planned = shot.endSec - shot.startSec
    const inFront = Math.max(0, Math.min(range.to - front, planned))
    const first = inFront >= planned - 0.001 || tail.sec - back < planned ? inFront : 0
    const second = Math.min(tail.sec - back, planned - first)
    const pieces = [
      ...withoutGlitches({ path: take.path!, from: front, to: front + first, reverse: range.reverse }, take.cuts),
      ...withoutGlitches({ path: tail.path, from: back, to: back + second, reverse: range.reverse }, tail.cuts),
    ].filter((piece) => piece.to - piece.from >= MIN_PIECE_SEC)
    front += first
    back += second
    const kept = pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0)
    // 倒着放的，后半段先放
    const ordered = range.reverse ? [...pieces.filter((piece) => piece.path === tail.path), ...pieces.filter((piece) => piece.path !== tail.path)] : pieces
    return { shot, pieces: ordered, kept, tight: false, ruined: false, short: kept < Math.max(MIN_PART_SEC, planned * MIN_KEPT) - 0.001 && parts.length > 1 }
  })
}

/**
 * 一条视频里每个镜头用哪几小段。平台最少给 3 秒，整条查过的先挪开坏帧，一秒不少。
 * tight = 剪完少了一截；ruined = 坏了一半以上，不是一闪；short = 剪完太短，不能用：1 秒以内的段剩六成、有 0.4 秒就行，长的照旧
 */
function keptParts({ shot, parts }: ViralFilm, take: CheckedTake, clipSec: number) {
  const range = viralCutRange(shot, take, clipSec)
  if (take.tail) return halvedParts(parts, take, take.tail, range)
  const moved = !take.tail && take.checkedSec && take.cuts?.length && !range.reverse ? movedParts(parts, take.cuts, range.from, Math.min(clipSec - 0.15, take.checkedSec)) : undefined
  return parts.map((part, index) => {
    const planned = part.shot.endSec - part.shot.startSec
    const from = moved?.[index]!.from ?? range.from + part.offset
    const to = moved?.[index]!.to ?? Math.min(range.to, from + planned)
    // 一闪而过的坏帧剪掉，前后本来就几乎一样，接上不跳
    const pieces = to > from ? withoutGlitches({ path: take.path!, from, to, reverse: range.reverse }, take.cuts).filter((piece) => piece.to - piece.from >= MIN_PIECE_SEC) : []
    const kept = pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0)
    const tight = Boolean(take.cuts?.length) && kept < Math.max(Math.min(MIN_SHOT_SEC, to - from), (to - from) * MIN_KEPT) - 0.001
    const lost = (take.cuts ?? []).reduce((sum, cut) => sum + Math.max(0, Math.min(cut.to, to) - Math.max(cut.from, from)), 0)
    return { shot: part.shot, pieces, kept, tight, ruined: lost > planned / 2, short: tight && !(planned <= 1.001 && kept >= Math.max(MIN_PART_SEC, planned * 0.6) - 0.001) }
  })
}

/** 毛病在首帧图上：告诉重画的那张改哪里 */
const frameFix = (kind: string | undefined, earring: boolean) => kind === 'design'
  ? 'the jewelry is not built like the real product and like the other shots: same number of parts, same arrangement, same thickness as in the product photos'
  : kind === 'place'
  ? 'the background is not the same place as in the approved photo; same wall, same furniture, same colours, same light'
  : earring ? 'she wears a necklace or another one than in the approved photo; her neck is bare, no necklace and no chain at all' : 'her jewelry is not the same as in the approved photo'

/** 字幕说的动作片里没有，就把那一句换成通用句：图库的、直接开拍的都查（A-282 直接拍的，戴在耳朵上却写「侧一下手」）。用户自己写的不动 */
const captionsOnShots = (job: ViralShootJob, lines: string[], shots: ViralShot[], language: string) => (job.captionCheck?.result === 'user' ? lines
  : [...new Set(lines.map((line) => (stockCaptionOff(line, shots, viralJobKind(job)) ? viralSafeCaption(language) : line)))])

/**
 * 出图前核对一次字幕（它也是发布标题），老任务接着做时也会走到这里。
 * 说错了用改写的，改写的也要再核对一遍；还不对，或者核对接口没答上来，就换成不提款式的通用句：
 * 没核对过的原句可能是错的，宁可平淡也不发错，更不能让整条片子因此失败。
 */
async function settleCaptions(id: string, product: Product, kit: ProductKit) {
  const job = await find(id)
  const original = job.card!.captions
  if (job.captionCheck || !original.length) return
  const language = await captionLanguage()
  // 只留了几个画面、还可能换过动作：字幕说的动作片里没有的，先换成通用句再核对，不多问
  const fits = (lines: string[]) => captionsOnShots(job, lines, job.card!.shots, language)
  let captions = fits(original)
  const moved = captions.join('\n') !== original.join('\n')
  let result: ViralCaptionCheck['result'] = 'safe'
  let reason = ''
  for (const next of ['kept', 'rewritten'] as const) {
    const verdict = await engine.checkCaptions({ captions, product: product.name, kit, language, kind: viralJobKind(job), referencePath: job.referencePath }).catch((error) => {
      console.warn('[viral-shoot] 字幕没核对成', message(error))
      return null
    })
    check(id)
    const foreign = viralCaptionForeign(captions, language)
    const bold = captions.some(viralCaptionOverclaims)
    if (!verdict) reason ||= '字幕没核对成'
    else if (verdict.ok && !foreign && !bold) result = next
    else if (foreign) reason ||= '字幕写成了别的语言'
    else reason ||= verdict.reason || (bold ? '字幕说戴上马上就变好看，说得太满' : '字幕和商品对不上')
    if (!verdict || result !== 'safe' || !verdict.captions.length) break
    // 改完还是说得太满：只把那一句换成通用句，另一句留着
    captions = fits([...new Set(verdict.captions.map((line) => (viralCaptionOverclaims(line) ? viralSafeCaption(language) : line)))])
  }
  if (moved) reason ||= '字幕说的动作片里没有'
  if (moved && result === 'kept') result = 'rewritten'
  if (result === 'safe') captions = [viralSafeCaption(language)]
  await update(id, (item) => {
    item.card!.captions = captions
    item.captionCheck = result === 'kept' ? { result } : { result, reason, original }
  })
}

/** 存着的商品清单是旧认法（漏过小件）：重新认一次。画好的图、出好的视频都留着，照新清单重新检查，合格就不重做 */
function forgetOldKit(item: ViralShootJob) {
  if (!item.kit || !kitOutdated(item.kit, viralJobKind(item))) return
  item.kit = undefined
  if (!item.stock) for (const image of Object.values(item.images)) if (image.path) Object.assign(image, { pendingPath: image.path, path: undefined })
  for (const take of Object.values(item.takes).flat()) if (take.status === 'ok' && take.taskId) Object.assign(take, { status: 'running', reason: undefined, confidence: undefined, goodUntilSec: undefined, cuts: undefined, checkedSec: undefined, tail: undefined })
}

/** 一条片子最多留几版旧成片 */
const KEEP_OLD = 3

/** 成片要被盖掉了：先抄一份，不满意还能换回来。没留成就不往下盖 */
async function keepOld(id: string, problems?: string[]) {
  const { finalPath } = await find(id)
  if (!finalPath || !existsSync(finalPath)) return
  const at = Math.round((await stat(finalPath)).mtimeMs)
  const path = join(jobDir(id), `old_${at}.mp4`)
  await copyFile(finalPath, path)
  let gone: string[] = []
  await update(id, (item) => {
    const all = [{ path, at, ...(problems?.length ? { problems } : {}), ...(item.finalTakes ? { takes: item.finalTakes } : {}) }, ...(item.oldFinals ?? []).filter((old) => old.path !== path)]
    item.oldFinals = all.slice(0, KEEP_OLD)
    gone = all.slice(KEEP_OLD).map((old) => old.path)
  })
  for (const old of gone) await rm(old, { force: true }).catch(() => undefined)
}

/** 照同一张图拍，款式已经拍变过两次 */
const spoiledTwice = (job: ViralShootJob, shot: ViralShot) => (job.takes[shot.id] ?? []).filter((take) => take.status === 'bad' && take.designBad && !take.unsure).length >= 2

/** 只画图：画好、过了第一关就进图库等挑。都没过也算做完，没过的记进合格率 */
async function drawForStock(id: string, kit: ProductKit, master: ViralShot, rest: ViralShot[]) {
  let failure: unknown
  const draw = (shot: ViralShot, like?: string) => makeSetup(id, shot, kit, like).catch((error) => {
    if (error instanceof Stopped) throw error
    console.warn('[viral-shoot] 图库的这张没画成', message(error))
    failure = error
    return undefined
  })
  const first = await draw(master)
  // 没有第一张可照着画的，画出来是另一个人
  if (first) await waitAll(rest.map((shot) => draw(shot, first)))
  check(id)
  const job = await find(id)
  const drawn = [master, ...rest].map((shot) => ({ shot, image: job.images[String(shot.setup)] }))
  const { shots } = job.card!
  const images = drawn.flatMap(({ shot, image }) => (image?.path ? [{ shot, shots: shots.filter((item) => item.setup === shot.setup), ...(shots[0]?.setup === shot.setup ? { opening: true as const } : {}), path: image.path, box: job.boxes?.[String(shot.setup)], bottom: job.bottoms?.[String(shot.setup)], ...(image.near ? { near: true as const } : {}), ...(image.lightOff ? { lightOff: true as const } : {}) }] : []))
  // 判过不合格的才算：还在平台上的、没检查完的、平台出错没画成的都不怪图
  const failures = (job.fails ?? []).flatMap(({ setup, reason }) => [master, ...rest].filter((shot) => shot.setup === setup).map((shot) => ({ shot, reason: reason || '第一关没过' })))
  const batch = { productId: job.productId, productName: job.productName, kind: viralJobKind(job), card: job.card!, failures, referencePath: job.referencePath, referenceId: job.sourceRef, source: job.source, ...job.labels, now: now() }
  // 平台出错、一张都没成：照实失败，「再做一次」接着画；已经判了不合格的先记上，不然合格率、连着几张不合格会少算
  if (!images.length && failure) {
    if (failures.length) await imageStock.add({ ...batch, batchId: `${id}-fail${job.round ?? 0}`, images: [] })
    throw failure
  }
  // 收尾时一张都没拿到、也没有判过不合格的：没东西可入库，算停掉
  if (!images.length && !failures.length && finishing.has(id)) throw new Stopped()
  await imageStock.add({ ...batch, batchId: id, images })
  await update(id, (item) => void (item.status = 'done'))
}

/** 任务停了：拍过视频的图算用掉，没拍过的退回图库 */
async function settleStock(id: string) {
  const job = (await viralJobStore.read()).get(id)
  await imageStock.settle(id, !job ? 'unsure' : stockFilmed(job) ? 'used' : 'free', now()).catch((error) => console.warn('[viral-shoot] 图库没记上，下次打开软件时再对账', message(error)))
}

async function produce(id: string) {
  const job = await update(id, (item) => {
    item.status = 'running'
    item.error = undefined
    forgetOldKit(item)
  })
  const product = job.kit ? await findProduct(job.productId) : await readyProduct(id)
  const kit = job.kit ?? (await kitWhenUp(id, () => engine.productKit(product, jobDir(id), viralJobKind(job), job.fresh)))
  if (!job.kit) {
    await update(id, (item) => {
      item.kit = kit
      item.fresh = undefined
      // 款式有看不清的地方，和图太小一样提醒换图
      if (kit.unclear) item.photoSmall = true
      // 男款：参考里的女生只借动作和构图。已经画过图的照原来那个人接着做
      if (kit.wearer === 'man' && item.card && !Object.values(item.images).some((image) => image.path || image.pendingPath || image.asked)) {
        item.card.person = MAN_PERSON
        for (const shot of item.card.shots) Object.assign(shot, { framing: fitWearer('man', shot.framing, false), motion: fitWearer('man', shot.motion, false) })
      }
    })
  }
  // 以前存的挂绳清单没有分段放大图、没看过姿势：只补这两样，不重认；补不成照旧做
  if (job.kit && viralJobKind(job) === 'phone_strap' && !(kit.pose && kit.details?.length && kit.details.every((path) => existsSync(path)))) {
    const found = await engine.strapDetails?.(kit, product, jobDir(id)).catch((error) => void console.warn('[viral-shoot] 挂绳分段放大图没补成', message(error)))
    if (found) {
      Object.assign(kit, found)
      await update(id, (item) => { if (item.kit) Object.assign(item.kit, found) })
    }
  }
  // 首饰小到钻还是光面都分不清，画出来多半是错的款（A-104、A-105）：谁开的都先停下等换图。只是描述里有拿不准的，那几句已经去掉，照做、只提醒。已经画过的接着做完
  // 图还没交给平台就停下的，也会留一格空记录，不算画过
  const drawnBefore = Object.values(job.images).some((image) => image.path || image.pendingPath || image.asked || image.voided || image.reason || image.tries > 0)
  if (kit.tooSmall && !drawnBefore) throw new Error(`${PHOTO_UNCLEAR}：首饰在商品图里太小或太糊，看不清款式，拍出来多半是错的款。这次还没出图、没拍视频，没花这两样的钱。到商品库给这款换一张清楚的正面大图当封面（首饰占满画面），再回来点「再做一次」`)
  // 小件多的项链不拍手：还没出过视频的，镜头整个改掉，后面的检查才跟着改
  const untouched = !Object.keys(job.takes).length
  const calmer = untouched ? job.card!.shots.map((shot) => calmShot(shot, job.kind, kit.facts?.length)) : job.card!.shots
  let shots = untouched ? withoutRingInHand(calmer, kit.design, viralJobKind(job), (setup) => {
    const image = job.images[String(setup)]
    return Boolean(image && (image.path || image.pendingPath || image.asked || image.tries > 0))
  }) : calmer
  // 给图库画的：开头被换掉，或一大半都换了，就不是在照这条爆款拍了（碰着改成只戴着是同一类，不算换）。还没画，换一条参考。已经画过的照旧
  if (job.imagesOnly && !drawnBefore) {
    const swapped = shots.filter((shot, index) => stockPoseGroup(shot.action) !== stockPoseGroup(job.card!.shots[index]!.action))
    const opener = swapped.includes(shots[0]!)
    if (opener || swapped.length * 2 > shots.length) throw new Error(`${UNFIT_REFERENCE}：${opener ? '开头的动作' : '一大半镜头'}这款拍不了，要换成别的，拍出来就不像它了。还没画图，换一条参考`)
    // 换完动作和别的画面几乎一样的，不画也不拍
    shots = withoutRepeats(shots)
  }
  // 换掉的记下来：中断后接着做，画好的图和镜头才对得上
  if (shots !== calmer || job.imagesOnly) await update(id, (item) => void (item.card!.shots = shots.map((shot) => ({ ...shot }))))
  // 动作换完、记下来了才核对字幕，不然照着换掉的动作说；和第一张出图同时进行
  const captions = job.imagesOnly ? Promise.resolve() : settleCaptions(id, product, kit)
  captions.catch(() => undefined)
  const skipped: string[] = []

  if (job.step === 'card') await update(id, (item) => void (item.step = 'images'))
  const { master, rest } = setupsOf(shots, kit.pose === 'held' ? { images: job.images } : undefined)
  setBudget(await find(id), rest.length + 1)
  if (job.imagesOnly) {
    // 认完款式会换摆法（圈形耳环不拍手拿等），换完可能又和最近拍过的一样：画了也用不上，先去掉
    const taken = new Set((job.vary?.combos ?? []).map(stockCombo))
    const [first, ...others] = [master, ...rest].filter((shot) => !job.labels || !taken.has(stockCombo({ pose: shot.action, scene: job.labels.scene })))
    if (!first || (!drawnBefore && ![first, ...others].some((shot) => shot.setup === shots[0]!.setup))) throw new Error(STOCK_SAME_LOOK_REFUSED)
    return await drawForStock(id, kit, first, others)
  }
  const images = new Map<number, string>()
  /** 作废的旧图：款式错了，人和地方没错 */
  const voided = async (setup: number) => {
    const old = (await find(id)).images[String(setup)]?.voided
    return old && existsSync(old) ? old : undefined
  }
  const gotTake = (shot: ViralShot) => Boolean(pickViralTake(job.takes[shot.id]))
  /** 这张画面要拍的视频都有合格的了：图没了也不用再画 */
  const finished = (setup: number) => viralFilms(shots).filter(({ shot }) => shot.setup === setup).every(({ shot }) => gotTake(shot))
  const firstImage = async () => {
    if (!job.images[String(master.setup)]?.path && finished(master.setup)) return undefined
    return await makeSetup(id, master, kit, await voided(master.setup))
  }
  const paid = shots.some(gotTake)
  const masterPath = await firstImage().catch((error) => {
    // 别的镜头已经有花钱做好的视频：少这一张就去掉这个镜头，不整条作废
    if (error instanceof Stopped || !paid) throw error
    console.warn('[viral-shoot] 第一张没画成，先用已经做好的视频', message(error))
    return undefined
  })
  if (!masterPath && !paid && job.stock) throw new Error('图库里的这张图拍出来不对，或图片文件不见了。这条不再重画，请另开一条，会换一张图')
  if (!masterPath && !paid) {
    const tooBig = ((await find(id)).images[String(master.setup)]?.tooBig ?? 0) >= MAX_TOO_BIG
    const [cause, fix] = firstImageWhy((await find(id)).images, String(master.setup))
    // 太大、背景这些和款式没关系；款式不对、看不清，可能是当初把商品看错了，下次重新看
    if (!tooBig && fix === FIX_PHOTO) await engine.forgetKit?.(kit)
    const saved = job.usage.videos ? '所以没再接着拍视频' : '所以没拍视频，没花拍视频的钱'
    throw new Error(tooBig ? `${FIRST_IMAGE_FAILED}不合格：首饰改小过还是太大，${saved}。到商品库给这款填上真实尺寸，再回来点「再做一次」；还不行就换一条爆款` : `${FIRST_IMAGE_FAILED}试了 ${viralImageTries(viralJobKind(job))} 次都不合格，${cause}，${saved}。${fix}`)
  }
  await captions
  if (masterPath) images.set(master.setup, masterPath)
  const person = masterPath ?? (await voided(master.setup))
  const models = await engine.videoModels()
  if (!models.length) throw new Error('没有能用的视频模型')
  /** 几个镜头用同一张图时，只重画一次 */
  const redrawn = new Map<string, Promise<string | undefined>>()
  /** 换成更稳的动作：分镜马上改掉，别的镜头跟着按新的算 */
  const changeMove = (setup: number, action: ViralShot['action']) => {
    const swap = (item: ViralShot): ViralShot => (item.setup === setup ? { ...item, action, framing: '', motion: '', faceVisible: true, calm: true } : item)
    shots.splice(0, shots.length, ...shots.map(swap))
    return swap
  }
  const sells = (shot: ViralShot) => shot.action === 'worn' || shot.action === 'puton'
  /** 款式拍变了，再照原样拍多半还是坏：该换成哪个动作。不该换是 undefined */
  const calmMove = (shot: ViralShot, now: ViralShootJob) => {
    const kind = viralJobKind(now)
    const image = now.images[String(shot.setup)]
    const takes = now.takes[shot.id] ?? []
    // 这张画面要拍几条视频的不换：别的那条可能已经照它拍好了。几个镜头合拍一条的可以换
    if (image?.swapped || takes.length >= MAX_TAKES_PER_SHOT || viralFilms(shots).filter((item) => item.shot.setup === shot.setup).length !== 1) return undefined
    const bad = takes.filter((take) => take.status === 'bad' && take.designBad && !take.unsure && !take.oldMove).length + (image?.badTakes ?? 0)
    // 戴着的画面最能卖货：别的戴着的镜头还有指望，才坏一条就换
    const another = () => viralFilms(shots).some(({ shot: item }) => {
      const [drawn, made] = [now.images[String(item.setup)], now.takes[item.id] ?? []]
      return item.id !== shot.id && sells(item) && (pickViralTake(made) || (made.length < MAX_TAKES_PER_SHOT && !(drawn && !drawn.path && drawn.tries >= viralImageTries(kind))))
    })
    return bad >= 2 || (bad === 1 && (isRingInHand(shot, kit.design, kind) || (sells(shot) && another()))) ? viralCalmAction(shot, shots, kind, kit.design) : undefined
  }
  /** 已经没指望的镜头。开头那个没了，或剩下的全做成也不到七成：成片注定不完整，别的镜头不再花钱，合格的都留着，「再做一次」接着补 */
  const lost = new Set<string>()
  const hopeless = () => {
    const left = shots.filter((shot) => !lost.has(shot.id))
    return lost.size > 0 && !wholeFilm(shots, new Set(shots.filter((shot) => shot !== shots[0] || !lost.has(shot.id))), left.reduce((sum, shot) => sum + shot.endSec - shot.startSec, 0))
  }
  const film = async (one: ViralFilm) => {
    await filmOne(one)
    if (!pickViralTake((await find(id)).takes[one.shot.id])) for (const { shot } of one.parts) lost.add(shot.id)
  }
  const filmOne = async ({ shot: planned, parts: filmParts }: ViralFilm) => {
    let shot = planned
    for (;;) {
      const imagePath = images.get(shot.setup)
      const left = imagePath && (await makeTakes(id, shot, kit, imagePath, models, job.productId, job.card!.light, filmParts.length === 1, (now) => (now.stock ? spoiledTwice(now, shot) : Boolean(calmMove(shot, now))), hopeless))
      if (imagePath && left === 'stale') {
        // 等那个镜头把图重画好，照新的拍；没重画成就停下
        if (!(await redrawn.get(imagePath))) return
        continue
      }
      if (imagePath && left === 'calm') {
        check(id)
        // 图库的图不重画：同一个动作拍变了两次就不再花钱
        if (job.stock) return
        const action = calmMove(shot, await find(id))
        // 另一个戴着的镜头刚换掉，这个成了唯一的：接着拍
        if (!action) continue
        const swap = changeMove(shot.setup, action)
        shot = swap(shot)
        const key = String(shot.setup)
        // 一次记全：停在哪一步，接着做时都不会再换一次、再照旧动作花钱
        await update(id, (item) => {
          item.card!.shots = item.card!.shots.map(swap)
          item.images[key] = { tries: Math.min(item.images[key]?.tries ?? 1, viralImageTries(viralJobKind(item)) - 1), voided: imagePath, swapped: true }
          for (const take of item.takes[shot.id] ?? []) take.oldMove = true
          delete item.boxes?.[key]
          delete item.bottoms?.[key]
        })
        // 第一张自己换动作：照换之前那张画，人、地方、背景都不变
        const path = await makeSetup(id, shot, kit, shot.setup === master.setup ? imagePath : images.get(master.setup) ?? person).catch((error) => {
          if (error instanceof Stopped) throw error
          console.warn('[viral-shoot] 换了动作的画面没画成，去掉这个镜头', message(error))
          return undefined
        })
        if (!path) return
        images.set(shot.setup, path)
        continue
      }
      const takes = (await find(id)).takes[shot.id] ?? []
      const best = pickViralTake(takes)
      if (best) {
        // 坏的地方剪掉以后剩不下多少：这条不算合格，换一条。次数用完了，一条里还有能用的一段就留着
        const clipSec = await engine.clipSeconds(best.path!)
        let parts = keptParts({ shot, parts: filmParts }, best, clipSec)
        // 剪完少了一截、后面还有没用上的画面能挪过去（坏了一大半的不挪，照旧重拍）：那一截原来没查过，整条再查一遍，合格就挪，比重拍便宜
        if (parts.some((part) => part.tight) && !parts.some((part) => part.ruined) && (best as CheckedTake).checkedSec === undefined && shot.action !== 'puton' && imagePath && best.goodUntilSec === undefined && movedParts(filmParts, best.cuts ?? [], 0.3, clipSec - 0.15)) {
          const verdict = await lookAtTake(id, shot, best.path!, kit, imagePath, job.productId, clipSec - 0.5, [0, 10])
          const checked: Partial<CheckedTake> = verdict?.same && verdict.goodUntilSec === undefined ? { checkedSec: clipSec - 0.15, cuts: verdict.cuts } : { checkedSec: 0 }
          await saveTake(id, shot.id, takes.indexOf(best), checked)
          parts = keptParts({ shot, parts: filmParts }, { ...best, ...checked }, clipSec)
        }
        if (!parts.some((part) => part.short) || (takes.length >= MAX_TAKES_PER_SHOT && parts.some((part) => !part.short))) return
        await saveTake(id, shot.id, takes.indexOf(best), { status: 'bad', reason: '坏的地方剪掉以后太短了', goodUntilSec: undefined })
        continue
      }
      if (!imagePath) return
      if (!wrongFirstFrame(takes, imagePath)) {
        // 次数用完了都不合格：好的一段最长的那条，前面查过合格就用，不让整个镜头没了
        const longest = filmParts.length === 1 && takes.length >= MAX_TAKES_PER_SHOT ? longestFront(takes) : undefined
        if (longest !== undefined) await keepFront(id, shot, longest, kit, imagePath, job.productId, MIN_SHOT_SEC)
        return
      }
      const reason = takes.filter((take) => take.wrongFrom === imagePath).at(-1)!.reason
      if (!redrawn.has(imagePath)) {
        redrawn.set(imagePath, (async () => {
          const key = String(shot.setup)
          await update(id, (item) => {
            const image = item.images[key]
            // 次数接着算：一张画面还是最多画那么多次
            if (image?.path === imagePath) item.images[key] = { tries: image.tries, reason, voided: imagePath, ...(image.swapped ? { swapped: true } : {}) }
          })
          // 视频次数用完了：先不画，下次「再做一次」再画
          if (takes.length >= MAX_TAKES_PER_SHOT) return undefined
          // 作废的是款式，人和地方没错：重画第一张时照着它自己画，还是同一个人
          const path = await makeSetup(id, shots.find((item) => item.setup === shot.setup) ?? shot, kit, shot.setup === master.setup ? imagePath : images.get(master.setup) ?? person).catch((error) => {
            if (error instanceof Stopped) throw error
            console.warn('[viral-shoot] 作废的画面没重画成', message(error))
            return undefined
          })
          if (path) images.set(shot.setup, path)
          return path
        })())
      }
      if (!(await redrawn.get(imagePath))) return
    }
  }
  /** 哪张画面好了，就先拍用它的镜头，不等别的画面 */
  const filmSetup = (setup: number) => waitAll(viralFilms(shots).filter(({ shot }) => shot.setup === setup && (images.has(setup) || gotTake(shot))).map(film))
  /** 还在画的那几张；别的都好了、够一条片了，就不再等它们 */
  const drawing = new Map<number, { scope: { dropped: boolean }; leave: () => void }>()
  const slow = new Set<number>()
  const imageErrors: unknown[] = []
  const drawRest = async (shot: ViralShot) => {
    const known = job.images[String(shot.setup)]?.path
    // 没有人可照着画的，新画一张就是另一个人；已经画好的照用
    if (!(known && existsSync(known)) && (!person || finished(shot.setup))) return
    let path = await makeSetup(id, shot, kit, person)
    const other = viralActionFallback(job.kind)[shot.action]
    // 只换一次，换完最多再画一张：不然一个镜头能画六七张
    const swapped = (await find(id)).images[String(shot.setup)]?.swapped
    if (!path && other && !swapped && !job.stock && !shots.some((item) => item.setup === shot.setup && gotTake(item))) {
      // 直接去掉这个镜头，片子会越剪越单调：换一种更好画的画面补上
      check(id)
      const swap = changeMove(shot.setup, other)
      await update(id, (item) => {
        item.card!.shots = item.card!.shots.map(swap)
        item.images[String(shot.setup)] = { tries: viralImageTries(viralJobKind(item)) - 1, swapped: true }
      })
      path = await makeSetup(id, swap(shot), kit, person)
    }
    check(id)
    if (path) images.set(shot.setup, path)
  }
  const drawOne = async (shot: ViralShot) => {
    const scope = { dropped: false }
    const left = new Promise<'left'>((resolve) => drawing.set(shot.setup, { scope, leave: () => resolve('left') }))
    const drawn = shotScope.run(scope, () => drawRest(shot)).then(() => 'drawn' as const, (error) => {
      if (error instanceof Stopped) {
        // 是这个镜头自己不等了，不是整条停下
        if (scope.dropped) return 'left' as const
        throw error
      }
      // 这一张画不成，不拖累别的镜头；最后够不够一条片再说
      console.warn('[viral-shoot] 有一张画面没画成', message(error))
      imageErrors.push(error)
      return 'drawn' as const
    })
    const how = await Promise.race([drawn, left]).finally(() => drawing.delete(shot.setup))
    if (how === 'left') return void slow.add(shot.setup)
    // 画面没画成，用它的镜头就都没了
    if (!images.has(shot.setup)) for (const item of shots) if (item.setup === shot.setup && !gotTake(item)) lost.add(item.id)
    // 最后一张也画完了：进度从「出图」换成「出视频」
    if (!drawing.size) await update(id, (item) => void (item.step = 'videos'))
    await filmSetup(shot.setup)
  }
  /** 已经有合格视频的镜头加起来，够不够一条片 */
  const enough = async () => {
    const { takes } = await find(id)
    const have = viralFilms(shots).flatMap((item) => {
      const take = pickViralTake(takes[item.shot.id])
      return take ? [{ parts: item.parts.map((part) => part.shot), sec: goodSec(item.shot, take) }] : []
    })
    return wholeFilm(shots, new Set(have.flatMap((item) => item.parts)), have.reduce((sum, item) => sum + item.sec, 0))
  }
  if (!rest.length) await update(id, (item) => void (item.step = 'videos'))
  let busy = 0
  let over = false
  const counted = async (task: Promise<void>) => {
    busy += 1
    try {
      await task
    } finally {
      busy -= 1
    }
  }
  const watchSlow = async () => {
    let waited = 0
    while (!over) {
      // 手上只剩还在画的那几张，才算在等它
      waited = drawing.size && busy === drawing.size && (await enough()) ? waited + 5 : 0
      if (waited > SLOW_SHOT_SEC) for (const { scope, leave } of drawing.values()) {
        scope.dropped = true
        leave()
      }
      await sleep(5 * waitUnitMs)
    }
  }
  const work = [counted(filmSetup(master.setup)), ...rest.map((shot) => counted(drawOne(shot)))]
  // 停止时 waitAll 会报错，看表的也跟着停；它自己出错不影响出片
  if (rest.length) void watchSlow().catch((error) => console.warn('[viral-shoot] 没看成有没有太慢的镜头', message(error)))
  await waitAll(work).finally(() => void (over = true))
  check(id)
  // 有一张没画成、剩下的又不够一条片：照实说哪里没成，「再做一次」接着画
  if (imageErrors.length && !(await enough()) && !Object.values((await find(id)).takes).some((takes) => pickViralTake(takes))) throw imageErrors[0]
  await update(id, (item) => void (item.step = 'videos'))

  let problems: string[] = []
  let keptRound = 0
  let broken = ''
  // 字幕挡住商品：视频是好的，换个位置重新合成就行，不用花钱重出
  const triedY: number[] = []
  for (let round = 0; ; ) {
    check(id)
    const current = await update(id, (item) => void (item.step = 'compose'))
    // 重做时也可能换动作：每一轮照现在的分镜算
    const films = viralFilms(shots).filter((film) => images.has(film.shot.setup) || gotTake(film.shot))
    const chosen = films.flatMap((film) => {
      const take = pickViralTake(current.takes[film.shot.id])
      return take ? [{ ...film, take }] : []
    })
    const cuts = (await Promise.all(chosen.map(async ({ shot, take, parts }) => keptParts({ shot, parts }, take, await engine.clipSeconds(take.path!))
      .filter((part) => !part.short && part.kept >= MIN_PART_SEC - 0.001)
      .map((part) => ({ id: shot.id, shot: part.shot, person: part.shot.faceVisible || isWornAction(part.shot.action), order: shots.indexOf(part.shot), pieces: part.pieces }))))).flat().sort((a, b) => a.order - b.order)
    const clips = cuts.flatMap((cut) => cut.pieces)
    const totalSec = clips.reduce((sum, clip) => sum + clip.to - clip.from, 0)
    if (totalSec < MIN_SHOT_SEC) {
      // 已经剪出过一条、只是挑出了毛病，重做又没做成：留着那条给人看，不能整条作废（A-105 白花 4 条视频）
      if (round > 0 && current.finalPath && existsSync(current.finalPath)) break
      if (lookedOut.has(id)) throw new Error(LOOK_BUDGET_OUT)
      await engine.forgetKit?.(kit)
      const reason = Object.values(current.takes).flat().reverse().find((take) => take.reason)?.reason
      throw new Error(`没有一条视频合格${reason ? `：${reason}` : ''}`)
    }
    const whole = wholeFilm(shots, new Set(cuts.map((cut) => cut.shot)), totalSec)
    skipped.splice(0, skipped.length, ...shots.filter((shot) => !cuts.some((cut) => cut.shot === shot)).map((shot) => `第 ${shots.indexOf(shot) + 1} 个镜头${slow.has(shot.setup) ? '一直没画好，没再等它' : '没做出合格的'}，成片里先去掉了`))
    const seconds = (films: ViralShot[]) => films.reduce((sum, shot) => sum + shot.endSec - shot.startSec, 0)
    if (!whole) {
      const thin = chosen.filter(({ shot }) => cuts.filter((cut) => cut.id === shot.id).flatMap((cut) => cut.pieces).reduce((sum, piece) => sum + piece.to - piece.from, 0) < seconds([shot]) * MIN_KEPT - 0.05).map(({ shot }) => shot.id)
      await update(id, (item) => void (item.thin = thin))
      const kept = Boolean(current.finalPath && !current.partial && existsSync(current.finalPath))
      // 重做以后反而少了镜头：前面那条完整的不能被盖掉，留着给人看
      if (kept && round > 0) break
      const why = [...skipped.map((line) => line.replace(/，成片里先去掉了$/, '')), ...(thin.length ? ['有的镜头只有前面一小段能用'] : []), ...(imageErrors.length ? [message(imageErrors[0])] : [])].join('；')
      broken = `成片不完整：计划 ${seconds(shots).toFixed(1)} 秒，只做成 ${totalSec.toFixed(1)} 秒，${why || '坏的地方剪掉以后太短'}。点「再做一次」只补没做好的，做好的不会重拍${kept ? '。以前那版还在，可以找回来' : ''}`
      if (kept) break
    }
    // 拍的时候可能又换过动作、少了镜头：照真正剪进去的再对一次字幕（它也是发布标题）
    const captions = captionsOnShots(current, current.card!.captions, cuts.map((cut) => cut.shot), await captionLanguage())
    // 残片不写回：补齐以后原来那句又对得上了
    if (whole && captions.join('\n') !== current.card!.captions.join('\n')) await update(id, (item) => {
      item.captionCheck = { result: 'rewritten', reason: '字幕说的动作片里没有', original: item.captionCheck?.original ?? item.card!.captions }
      item.card!.captions = captions
    })
    let at = 0
    const spans = cuts.map((cut) => ({ id: cut.id, person: cut.person, from: at, to: (at += cut.pieces.reduce((sum, piece) => sum + piece.to - piece.from, 0)) }))
    const bottoms = chosen.map(({ shot }) => current.bottoms?.[String(shot.setup)] ?? 0.62)
    // 字幕默认在商品下面；商品本来就很低，就放到上面
    const lowest = Math.max(...bottoms)
    const captionY = [lowest > 0.7 ? 0.17 : Math.max(0.74, Math.min(0.8, lowest + 0.1)), 0.17, 0.84].find((y) => !triedY.some((tried) => Math.abs(tried - y) < 0.03)) ?? triedY[0]!
    const outPath = join(jobDir(id), 'final.mp4')
    // 查出毛病、重做了一个镜头：原来那版也留着，新的不一定更好
    if (round > keptRound) await keepOld(id, problems)
    keptRound = round
    await inLane('compose', id, () => engine.compose({ clips, captions, captionY, musicPath: current.musicPath, outPath }))
    await update(id, (item) => {
      item.finalPath = outPath
      item.finalTakes = [...new Set(clips.map((clip) => clip.path))]
      item.partial = whole ? undefined : true
      if (whole) item.thin = undefined
      item.step = 'check'
    })
    // 残片留着能找回，但不送审、不再花钱检查
    if (broken) break
    // 一条视频剪成两段用的，两段都要看
    const pieces = cuts.flatMap(({ id: own, shot, pieces: all }) => [...new Set(all.map((piece) => piece.path))].map((path) => {
      const used = all.filter((piece) => piece.path === path)
      // 跳切后面那半段，商品不在首帧图上那个位置
      const tail = chosen.some(({ take }) => (take as CheckedTake).tail?.path === path)
      return { id: own, path, from: Math.min(...used.map((piece) => piece.from)), to: Math.max(...used.map((piece) => piece.to)), box: tail ? undefined : current.boxes?.[String(shot.setup)], imagePath: images.get(shot.setup) }
    }))
    const final = { videoPath: outPath, shots: spans, workDir: join(jobDir(id), 'check'), kind: viralJobKind(job), captions, pieces, kit }
    let found = await engine.checkFinal(final)
    // 有的没答上来：等一等只重问那几项，还不行才留给人看。已经看出哪个镜头坏了就先去重做，做完反正要再查
    for (const waitSec of FINAL_WAITS_SEC) {
      const only = found.flatMap((problem) => (problem.missing ? [problem.missing] : []))
      if (!only.length || (round === 0 && found.some((problem) => problem.shotId && !problem.half && problem.kind !== 'covered'))) break
      await pause(id, waitSec)
      const again = await engine.checkFinal({ ...final, only })
      found = [...found.filter((problem) => !problem.missing && !problem.half), ...again]
    }
    // 够七成也可能不到最短的长度：给人看，不自动发。剪掉一闪的零点几秒不算
    const tooShort = job.stock && totalSec < FILM_MIN_SEC - 0.3 ? [`成片只有 ${totalSec.toFixed(1)} 秒，不到 ${FILM_MIN_SEC} 秒`] : []
    problems = [...tooShort, ...found.map((problem) => problem.text)]
    const bad = [...new Set(found.flatMap((problem) => (problem.shotId && !problem.half && problem.kind !== 'covered' ? [problem.shotId] : [])))]
    if (!bad.length && found.some((problem) => problem.kind === 'covered') && triedY.length < 2) {
      triedY.push(captionY)
      continue
    }
    if (!bad.length) break
    await update(id, (item) => {
      for (const { shot, take } of chosen.filter((item) => bad.includes(item.shot.id))) {
        const used = item.takes[shot.id]!.find((candidate) => candidate.path === take.path)
        if (used) Object.assign(used, { status: 'bad', reason: found.find((problem) => problem.shotId === shot.id && problem.kind !== 'covered')!.text, designBad: (found.some((problem) => problem.shotId === shot.id && problem.kind === 'design') && !found.some((problem) => problem.shotId === shot.id && (problem.frame ?? problem.kind === 'place'))) || undefined })
      }
    })
    // 和别的镜头对不上（背景、项链有无）：毛病在它的首帧图上，照同一张图再出视频还是这样，图作废，先重画图
    const framed = new Map(found.filter((problem) => problem.shotId && (problem.frame ?? problem.kind === 'place')).map((problem) => [problem.shotId!, problem]))
    const wrongImages = new Map(chosen.flatMap(({ shot }) => (framed.has(shot.id) && images.has(shot.setup) ? [[shot.setup, { shot, path: images.get(shot.setup)!, problem: framed.get(shot.id)! }] as const] : [])))
    // 照着没毛病的那张画；第一张自己有毛病，就照别的镜头
    const fine = chosen.map(({ shot }) => shot.setup).filter((setup) => !wrongImages.has(setup)).map((setup) => images.get(setup)).find(Boolean)
    const like = (wrongImages.has(master.setup) ? undefined : images.get(master.setup)) ?? fine
    await update(id, (item) => {
      for (const [setup, { path, problem }] of wrongImages) {
        const image = item.images[String(setup)]
        if (image?.path === path) item.images[String(setup)] = { tries: image.tries, reason: frameFix(problem.kind, viralJobKind(item) === 'earring'), voided: like ?? path, ...(image.swapped ? { swapped: true } : {}) }
      }
    })
    // 指得出是哪个镜头，就只重做那个镜头一次，再检查一遍；还不行就留给人看，用户点「再做一次」时换掉它
    const again = chosen.filter(({ shot }) => bad.includes(shot.id) && (current.takes[shot.id]?.length ?? 0) < MAX_TAKES_PER_SHOT)
    if (round >= 1 || !again.length || chosen.some(({ shot }) => framed.has(shot.id) && !again.some((item) => item.shot === shot))) break
    const redone = await Promise.all([...wrongImages].map(async ([setup, { shot }]) => {
      const model = like ?? (setup === master.setup ? undefined : images.get(master.setup))
      const path = model && (await makeSetup(id, shots.find((item) => item.setup === setup) ?? shot, kit, model).catch((error) => {
        if (error instanceof Stopped) throw error
        console.warn('[viral-shoot] 首帧图没重画成，留给人看', message(error))
        return undefined
      }))
      if (path) images.set(setup, path)
      return Boolean(path)
    }))
    // 图没重画成：成片留着给人看，不拿同一张图再花钱出视频
    if (redone.includes(false)) break
    round += 1
    lost.clear()
    await update(id, (item) => void (item.step = 'videos'))
    await waitAll(again.map(film))
  }
  // 最后几步里点了停止、删除：别又改回做好了
  check(id)
  if (broken) throw new Error(broken)
  await update(id, (item) => {
    item.problems = [...skipped, ...problems]
    item.status = item.problems.length ? 'review' : 'done'
  })
}

/** 店铺市场：字幕、台词用那里的语言。剧情创意也用这个 */
export async function captionMarket() {
  try {
    const { aiManager } = await import('../ai-manager/service')
    return launchMarketOf((await aiManager.settings()).launchMarkets[0] || 'VN') ?? launchMarketOf('VN')
  } catch {
    return launchMarketOf('VN')
  }
}
const captionLanguage = async () => (await captionMarket()).languageName

/** 店长和「出片」按这几个字认，别改 */
const UNFIT_REFERENCE = '这条参考不合适'
/** 补画时照这条参考只能画出重复的：没花出图的钱，换一条参考就好 */
export const STOCK_SAME_LOOK = '这条参考的摆法和场景最近都拍过'
const STOCK_SAME_LOOK_REFUSED = `${STOCK_SAME_LOOK}，画出来也用不上，换一条`

async function readCard(id: string) {
  const job = await find(id)
  const product = await readyProduct(id)
  // 字幕用店铺市场的语言，不跟着原片（参考印尼爆款时别写成印尼语）
  const language = await captionLanguage()
  const card = await engine.readCard({ language, videoPath: job.referencePath, workDir: jobDir(id), product: [product.name, product.productAnalysis?.summary].filter(Boolean).join('. ').slice(0, 300), productImages: await engine.productFiles(product), kind: viralJobKind(job), fresh: job.fresh })
  // 看原片时点了停止：别看完又自己往下做
  check(id)
  // 店长开的没人看拍法卡：参考不合适就停，一分点数不花
  const unfit = Boolean(job.autoStart && !card.suitable)
  // 用户马上要看到字幕：写成别的语言的现在就改好，改不成用安全句。说没说对款式仍在出图前核对
  if (!unfit && viralCaptionForeign(card.captions, language)) {
    const lines = await engine.rewriteCaptions({ captions: card.captions, language }).catch((error) => {
      console.warn('[viral-shoot] 字幕没改成店铺的语言', message(error))
      return [] as string[]
    })
    check(id)
    card.captions = lines.length && !viralCaptionForeign(lines, language) ? lines : [viralSafeCaption(language)]
  }
  let same = false
  if (job.imagesOnly && !unfit) {
    const look = await engine.varyCard?.({ card, kind: viralJobKind(job), combos: job.vary?.combos ?? [], outfits: job.vary?.outfits ?? [] })
    check(id)
    if (look) {
      Object.assign(card, { person: look.person, room: look.room })
      await update(id, (item) => void (item.labels = look.labels))
      const taken = new Set((job.vary?.combos ?? []).map(stockCombo))
      const fresh = card.shots.filter((shot) => !taken.has(stockCombo({ pose: shot.action, scene: look.labels.scene })))
      // 开头也拍过了，留下的就不像这条爆款：换一条
      same = fresh[0] !== card.shots[0]
      if (!same) card.shots = fresh
    }
    card.shots = stockShots(card.shots)
  }
  const refused = unfit ? `${UNFIT_REFERENCE}${card.reason ? `：${card.reason}` : ''}` : same ? STOCK_SAME_LOOK_REFUSED : ''
  await update(id, (item) => {
    item.card = card
    item.captionCheck = undefined
    if (refused) {
      item.status = 'failed'
      item.error = refused
      return
    }
    item.status = item.autoStart ? 'running' : 'ready'
    if (item.autoStart) item.step = 'images'
  })
  // 等这一轮收尾后自动接着做，排在还没开始的前面
  if (job.autoStart && !refused && !queue.includes(id)) {
    if (ranks.get(id) !== 0) ranks.set(id, 1)
    queue.push(id)
  }
}

let memoryWait: NodeJS.Timeout | undefined
function pump() {
  clearTimeout(memoryWait)
  for (;;) {
    const draws = [...active.keys()].filter((id) => drawJobs.has(id)).length
    const fits = (id: string) => (drawJobs.has(id) ? draws < DRAWS_AT_ONCE : active.size - draws < parallel)
    const waiting = queue.filter((item) => !active.has(item) && fits(item) && mayRun(item))
    if (!waiting.length) return
    // 内存快满了：已经开的先做完，隔半分钟再看；一条都没开时照样开
    if (active.size && memoryLow()) {
      memoryWait = setTimeout(pump, 30_000)
      memoryWait.unref()
      return
    }
    const id = waiting.sort((a, b) => (ranks.get(a) ?? 1) - (ranks.get(b) ?? 1))[0]!
    queue.splice(queue.indexOf(id), 1)
    const run = { stop: false }
    active.set(id, run)
    void (async () => {
      let stocked = false
      try {
        const { card, productId, stock, finish, looked } = await find(id)
        lookBase.set(id, (looked ?? 0) - chatCreditsOf(`viral:${id}`))
        lookedOut.delete(id)
        stocked = Boolean(stock)
        if (finish) finishing.add(id)
        // 账本里记清楚是哪条片、哪个商品花的
        await withJobMember(jobKey(id), () => withSpendOwner({ job: `viral:${id}`, product: productId }, () => (card ? produce(id) : readCard(id))))
      } catch (error) {
        // 已经不是这一轮在跑了，就别去改状态
        if (active.get(id) !== run) return
        // 换人登录停下的：状态不动，换回来接着做
        if (!run.stop && !mayRun(id)) {
          held.add(id)
          return
        }
        const stopped = error instanceof Stopped || run.stop
        if (!stopped) console.warn('[viral-shoot]', id, message(error))
        await update(id, (item) => {
          item.status = stopped ? 'stopped' : 'failed'
          const why = message(error)
          item.error = stopped ? undefined : lookedOut.has(id) && !why.includes(LOOK_BUDGET_OUT) ? `${why}。${LOOK_BUDGET_OUT}` : why
        }).catch(() => undefined)
      } finally {
        if (stocked && active.get(id) === run && !held.has(id)) await settleStock(id)
        if (active.get(id) === run) {
          active.delete(id)
          bought.delete(id)
          lookBase.delete(id)
          lookedOut.delete(id)
          if (!queue.includes(id) && !held.has(id)) {
            finishing.delete(id)
            if (drawJobs.delete(id)) stockDrawn()
          }
        }
        pump()
      }
    })()
  }
}

onAutomationBack(() => {
  for (const id of held) if (!queue.includes(id)) queue.push(id)
  held.clear()
  pump()
})

function enqueue(id: string, rank: 0 | 1 | 2, draw = false, again = false) {
  // 重开软件接着做的，还算原来那个人的
  if (!again) rememberJobMember(jobKey(id))
  ranks.set(id, rank)
  if (draw) drawJobs.add(id)
  if (!queue.includes(id)) queue.push(id)
  pump()
}

/** 上次关软件时没做完的接着做：已经提交的视频继续等结果，不重新提交 */
let resumed: Promise<void> | undefined
function resume() {
  resumed ??= viralJobStore.read().then(async (jobs) => {
    await imageStock.reconcile(jobs).catch((error) => console.warn('[viral-shoot] 图库没对成账', message(error)))
    for (const job of jobs.values()) if (job.status === 'analyzing' || job.status === 'running') enqueue(job.id, !job.autoStart ? 0 : job.card ? 1 : 2, job.imagesOnly, true)
    scheduleUpkeep()
  })
  return resumed
}

/** 停掉、删掉：还在排队的马上退出，正在做的下一步就停 */
function halt(id: string) {
  const running = active.get(id)
  if (running) running.stop = true
  const waiting = queue.indexOf(id)
  if (waiting >= 0) queue.splice(waiting, 1)
  held.delete(id)
  for (const lane of Object.values(lanes)) lane.drop(id, new Stopped())
}

/* ------------------------------------------------------------------ 每天收拾一次 */

let upkeepTimer: NodeJS.Timeout | undefined
/** 正在删中间文件；这时用户点「再做一次」要等删完再开工 */
let cleaning: Promise<unknown> | undefined

function scheduleUpkeep(after = FIRST_UPKEEP_MS) {
  clearTimeout(upkeepTimer)
  upkeepTimer = setTimeout(() => {
    void upkeep().catch((error) => console.warn('[viral-shoot] 清理中间文件失败，明天再试', message(error))).finally(() => scheduleUpkeep(DAY_MS))
  }, after)
  upkeepTimer.unref()
}

const idleFor = (job: ViralShootJob, ms: number) => settled(job) && !active.has(job.id) && !queue.includes(job.id) && now() - job.updatedAt > ms

async function cleanJob(job: ViralShootJob) {
  // 画好的已经在图库里另存了一份
  if (job.imagesOnly && job.status === 'done') job.images = {}
  const keep = neededFiles(job, jobDir(job.id))
  forgetTakes(job, keep)
  snapshots.delete(job.id)
  await viralJobStore.save(job)
  const result = await removeMiddleFiles(jobsRoot(), job.id, keep)
  // 有文件正被占用没删掉，明天再来；这期间用户又开工了就不算清过
  if (!result.done || !settled(job)) return result
  job.cleanedAt = now()
  await viralJobStore.save(job)
  return result
}

/** 清店长任务的中间文件，老任务精简后合并存放。只清店长开的，用户自己开的不动 */
async function upkeep() {
  const jobs = await viralJobStore.read()
  const total = { bytes: 0, files: 0, jobs: 0 }
  for (const id of [...jobs.keys()]) {
    const job = jobs.get(id)
    if (!job?.autoStart || job.cleanedAt || job.light || !idleFor(job, job.status === 'done' || job.status === 'review' ? CLEAN_DONE_MS : CLEAN_FAILED_MS)) continue
    const work = cleanJob(job)
    cleaning = work
    try {
      const result = await work
      total.bytes += result.bytes
      total.files += result.files
      total.jobs += 1
    } catch (error) {
      console.warn('[viral-shoot] 这条没清成，明天再试', id, message(error))
    } finally {
      cleaning = undefined
    }
  }
  await imageStock.tidy(now()).catch((error) => console.warn('[viral-shoot] 图库旧文件没清成，明天再试', message(error)))
  const old = [...jobs.values()].filter((job) => idleFor(job, ARCHIVE_MS))
  for (const job of old) {
    // 没清完的还要靠明细认出哪些文件有用，先不精简；没做成的留着明细，再做一次能接着做
    if (job.light || job.status !== 'done' || (job.autoStart && !job.cleanedAt)) continue
    const slim = lighten(job)
    for (const key of Object.keys(job)) if (!(key in slim)) delete (job as Record<string, unknown>)[key]
    Object.assign(job, slim)
    snapshots.delete(job.id)
  }
  await viralJobStore.archive(old.map((job) => job.id))
  if (total.files) console.log(`[viral-shoot] 清了 ${total.jobs} 条任务的中间文件：${total.files} 个，${Math.round(total.bytes / 1e6)} MB`)
  return total
}

/** 成片要换掉之前：没发的排期撤下、审核退回待审；正在发的抛错 */
export const holdPublish = async (ref: string) => {
  const [{ autoPublish }, { reviewInbox }] = await Promise.all([import('../ai-manager/autoPublish'), import('../content-hub/reviewInbox')])
  await autoPublish.holdForRedo(ref)
  await reviewInbox.beforeRedo(ref)
}
let redoGuard = holdPublish

/** 正在做的最多到这一步做完才停：停稳了再删，不然它又把文件夹建出来 */
async function removeFolder(id: string) {
  while (active.has(id)) await sleep(500)
  await rm(jobDir(id), { recursive: true, force: true })
}

export type ViralCreateInput = {
  /** 从图库取图时不用给 */
  referencePath?: string
  productId: string
  musicPath?: string
  autoStart?: boolean
  sourceRef?: string
  lessons?: string[]
  /** 从图库取图开任务，默认不用。dailyCount = 全店今天要出几条，算摆法占比；groupId 指定哪一组；avoidRefs 这些参考先不用 */
  stock?: { dailyCount: number; groupId?: string; avoidRefs?: string[] }
  /** 只画图入库，不拍视频 */
  imagesOnly?: true
  /** 只画图时要避开的 */
  vary?: ViralShootJob['vary']
}

let refilling: Promise<unknown> = Promise.resolve()

async function createFromStock(input: ViralCreateInput, stock: NonNullable<ViralCreateInput['stock']>) {
  const product = await findProduct(String(input.productId || ''))
  const id = randomUUID()
  try {
    const taken = await imageStock.take({ jobId: id, productId: product.id, dailyCount: Math.max(1, Math.round(Number(stock.dailyCount)) || 1), groupId: stock.groupId, avoidRefs: stock.avoidRefs, now: now() })
    if ('reason' in taken) throw new NoStock(taken.reason)
    const [first] = taken.images
    await mkdir(jobDir(id), { recursive: true })
    const referencePath = join(jobDir(id), `reference${extname(first!.referencePath ?? '') || '.mp4'}`)
    if (first!.referencePath && existsSync(first!.referencePath)) await copyFile(first!.referencePath, referencePath)
    const card = stockCard(taken.images)
    const job: ViralShootJob = {
      id, createdAt: now(), updatedAt: now(), status: input.autoStart ? 'running' : 'ready', step: 'images', referencePath, productId: product.id, productName: product.name, kind: first!.kind,
      musicPath: input.musicPath || undefined, autoStart: input.autoStart || undefined, sourceRef: first!.referenceId, source: first!.source, card, images: {}, takes: {}, usage: { images: 0, videos: 0 },
      stock: { groupId: first!.groupId, imageIds: taken.images.map((image) => image.id), dailyCount: stock.dailyCount },
    }
    const lessons = cleanLessons(input.lessons)
    if (lessons.length) job.lessons = lessons
    for (const [index, image] of taken.images.entries()) {
      // 一张图可能切好几段：第几张图就是第几个画面
      const key = String(index + 1)
      const path = join(jobDir(id), `image_${key}_stock${extname(image.path!) || '.png'}`)
      await copyFile(image.path!, path)
      job.images[key] = { path, tries: 1, ...(image.near ? { near: true } : {}), ...(image.lightOff ? { lightOff: true } : {}) }
      if (image.box) (job.boxes ??= {})[key] = image.box
      if (image.bottom) (job.bottoms ??= {})[key] = image.bottom
    }
    markNear(job)
    ;(await viralJobStore.read()).set(id, job)
    await viralJobStore.save(job)
    if (job.autoStart) enqueue(id, 1, job.imagesOnly)
    return structuredClone(job)
  } catch (error) {
    // 没开成：图马上退回去
    await imageStock.settle(id, 'free', now()).catch(() => undefined)
    await viralJobStore.remove(id).catch(() => undefined)
    await rm(jobDir(id), { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

export const viralShootService = {
  async list() {
    await resume()
    await viralJobStore.written()
    return [...(await viralJobStore.read()).values()].filter((job) => !job.imagesOnly).map((job) => (queue.includes(job.id) && !active.has(job.id) ? { ...snapshot(job), queued: true as const } : snapshot(job))).sort((a, b) => b.createdAt - a.createdAt)
  },

  /** 同时做几条（1–6）。调大马上多开，调小让正在做的做完 */
  setParallel(n: number) {
    const next = Math.round(Number(n))
    parallel = Number.isFinite(next) ? Math.min(MAX_PARALLEL, Math.max(1, next)) : 2
    pump()
    return parallel
  },

  /** 只分析拍法，不出图不出视频。给了 stock 就从图库取图，跳过看拍法和画图，直接拍视频，参考也用图库里那张图的 */
  async create(input: ViralCreateInput) {
    await resume()
    if (input?.stock) return await createFromStock(input, input.stock)
    const source = String(input?.referencePath || '').trim()
    if (!source || !existsSync(source)) throw new Error('找不到这条爆款视频')
    const product = await findProduct(String(input?.productId || ''))
    // 不是首饰的也能手工复刻（挂绳、其他商品，试用）；店长每天开哪些由品类开关定
    const kind = shootKindOf(product)
    const lessons = cleanLessons(input.lessons)
    const id = randomUUID()
    await mkdir(jobDir(id), { recursive: true })
    // 存一份：原来的视频之后删掉、挪走也能接着做
    const referencePath = join(jobDir(id), `reference${extname(source) || '.mp4'}`)
    await copyFile(source, referencePath)
    const from = await sourceOfReference({ path: source, sourceRef: input.sourceRef })
    const at = now()
    const job: ViralShootJob = { id, createdAt: at, updatedAt: at, status: 'analyzing', step: 'card', referencePath, productId: product.id, productName: product.name, kind, lessons: lessons.length ? lessons : undefined, musicPath: input.musicPath || undefined, autoStart: input.autoStart || input.imagesOnly || undefined, ...(input.imagesOnly ? { imagesOnly: true as const, ...(input.vary ? { vary: input.vary } : {}) } : {}), sourceRef: input.sourceRef || undefined, source: from, images: {}, takes: {}, usage: { images: 0, videos: 0 } }
    ;(await viralJobStore.read()).set(id, job)
    await viralJobStore.save(job)
    enqueue(id, job.autoStart ? 2 : 0, job.imagesOnly)
    return structuredClone(job)
  },

  /** 正在给图库画图的、画坏停下的；结束超过 14 天的不要 */
  async stockDraws() {
    await resume()
    return [...(await viralJobStore.read()).values()].filter((job) => job.imagesOnly && (!settled(job) || now() - job.updatedAt < ARCHIVE_MS)).map(snapshot).sort((a, b) => b.createdAt - a.createdAt)
  },

  /**
   * 给图库补画：算出各款差几张，按给的参考开画图任务，画好进图库等挑。会花出图的钱，不会自己运行，要有人调。
   * 上一批还没画完的款先不加；停了的款不画。上次平台收了图、一直没给结果的，先接着取那张，这一轮不另画。参考由调用的人按轮换规则挑好，一条参考画一组（最多 3 张）。
   */
  async refillStock(items: Array<{ productId: string; perDay: number; spare?: number; references: Array<{ path: string; sourceRef?: string }>; lessons?: string[]; avoidRefs?: string[] }>, input: { days?: number; perVideo?: number } = {}): Promise<Array<StockRefill & { jobIds: string[]; skipped?: string }>> {
    await resume()
    // 一次只算一轮：两处同时调，后一轮要看得到前一轮开的任务
    const run = refilling.catch(() => undefined).then(async () => {
      const plan = await imageStock.plan(items, { ...input, now: now() })
      const results: Array<StockRefill & { jobIds: string[]; skipped?: string }> = []
      for (const [index, one] of plan.entries()) {
        const item = items[index]!
        const jobIds: string[] = []
        let skipped = one.stopped
        if (!skipped && one.draw > 0) {
          const draws = [...(await viralJobStore.read()).values()].filter((job) => job.imagesOnly && job.productId === item.productId)
          const busy = draws.some((job) => !settled(job))
          // 钱已经花了：过了一天的平台不认了，才重画
          const owed = draws.filter((job) => job.status === 'failed' && Object.values(job.images).some((image) => image.asked && Date.now() - (image.asked.at ?? Date.now()) < OPEN_TASK_MS))
          // 一组最多画这么多张：连着不合格快到停的线时，少开几组
          const most = STOCK_MAX_SHOTS * viralImageTries(shootKindOf(await findProduct(item.productId)))
          const groups = Math.min(Math.max(1, one.missing - one.pending), Math.max(1, Math.floor(one.draw / most)), item.references.length)
          if (busy) skipped = '上一批还没画完'
          else if (owed.length) for (const job of owed) {
            try {
              jobIds.push((await viralShootService.retry(job.id, { auto: true })).id)
            } catch (error) {
              skipped = message(error)
            }
          }
          else if (!groups) skipped = '没有能用的参考视频'
          else for (const reference of item.references.slice(0, groups)) {
            try {
              jobIds.push((await viralShootService.create({ referencePath: reference.path, productId: item.productId, sourceRef: reference.sourceRef, lessons: item.lessons, imagesOnly: true, vary: { combos: one.avoid, outfits: one.outfits } })).id)
            } catch (error) {
              skipped = message(error)
            }
          }
        }
        results.push({ ...one, jobIds, ...(skipped ? { skipped } : {}) })
      }
      return results
    })
    refilling = run
    return await run
  },

  /** 用户看过拍法和预计张数后开始；字幕可以先改好 */
  async start(id: string, input: { captions?: string[] } = {}) {
    const job = await update(id, (item) => {
      if (!item.card) throw new Error('还没看完这条爆款')
      if (item.status !== 'ready') throw new Error('这条已经开始了')
      if (Array.isArray(input.captions)) {
        const captions = input.captions.map((line) => String(line || '').trim().slice(0, 80)).filter(Boolean).slice(0, 2)
        // 界面总会把字幕带回来，和原来不一样才是用户自己改的：听用户的，不核对
        if (captions.join('\n') !== item.card.captions.join('\n')) item.captionCheck = { result: 'user' }
        item.card.captions = captions
      }
      item.status = 'running'
      item.step = 'images'
    })
    enqueue(id, 0)
    return job
  },

  /** 接着做：做好的留着，没做成的重新给几次机会。auto 是软件自己接着做的，不插到你点的前面 */
  async retry(id: string, input: { auto?: true; /** 不是你点的（Claude 值班）：看图花到上限停下的，要等你决定 */ notYou?: true } = {}) {
    // 列表刚显示做完、停下，这一轮可能还差几毫秒收尾
    for (let i = 0; i < 40 && active.has(id); i += 1) await sleep(50)
    if (active.has(id)) throw new Error('这条还没停稳，过几秒再点')
    const before = await find(id)
    if (before.autoStart && before.step === 'card' && before.card?.suitable === false && !before.light) {
      // 因为参考不合适停下的：先给人看拍法，点了「开始做」才花点数
      return await update(id, (item) => void Object.assign(item, { status: 'ready', error: undefined }))
    }
    if (input.notYou && before.error?.includes(LOOK_BUDGET_OUT)) throw new Error('这条看图花到上限停下了，要你自己点「再做一次」')
    if (before.stock && before.light) throw new Error('这条放太久，明细已经清掉了，请重新开一条')
    // 重做会盖掉原来的成片：先把没发的排期撤下、审核退回待审。正在发的不让重做
    if (before.finalPath) {
      await redoGuard(`viral:${id}`)
      if (active.has(id) || queue.includes(id)) throw new Error('这条已经在做了')
      // 残片不留旧版：连着重做几次会把完整的那版挤掉
      if (!before.partial) await keepOld(id, before.problems)
    }
    // 上次没拍成、图已经退回图库：先占回来，被别的片子用了就不能再用
    if (before.stock && !(await imageStock.holds(id))) {
      const taken = await imageStock.take({ jobId: id, productId: before.productId, ...before.stock, now: now() })
      if ('reason' in taken) throw new Error(`原来那张图不能再用了：${taken.reason}。请重新开一条，会换一张图`)
    }
    const job = await update(id, (item) => {
      item.cleanedAt = undefined
      item.finish = undefined
      item.paidFrom = item.usage.images
      // 软件自己接着做的，看图的钱接着算，不会绕过上限
      if (!input.auto) item.looked = undefined
      if (item.imagesOnly) Object.assign(item, { round: (item.round ?? 0) + 1, fails: undefined })
      // 拍完回头查出首帧图就是错的、还没来得及重画就停了：下面会把坏视频的记录去掉，先把图作废，不然又照这张错图花钱拍
      for (const shot of item.card?.shots ?? []) {
        const [image, takes] = [item.images[String(shot.setup)], item.takes[shot.id] ?? []]
        if (image?.path && wrongFirstFrame(takes, image.path)) item.images[String(shot.setup)] = { tries: image.tries, reason: takes.filter((take) => take.wrongFrom === image.path).at(-1)?.reason, voided: image.path, ...(image.swapped ? { swapped: true } : {}) }
      }
      if (item.light) {
        item.actions = undefined
        // 明细已经精简掉了，从看拍法重新开始
        Object.assign(item, { light: undefined, card: undefined, step: 'card', images: {}, takes: {}, fresh: true })
      }
      // 一张都没画成：可能当初把商品看错了，这次重新看，不用存着的
      const drawn = Object.values(item.images).some((image) => image.path || image.pendingPath || image.asked)
      if (!drawn && Object.values(item.images).some((image) => image.tries > 0)) item.fresh = true
      if (!drawn) item.kit = undefined
      // 第一张没过、别的画面还留着：用户照提示换了图、填了尺寸，要重新认商品，留着的画面照新的重查
      else if (isFirstImageFailure(item.error) && !item.stock) {
        item.kit = undefined
        for (const image of Object.values(item.images)) if (image.path) Object.assign(image, { pendingPath: image.path, path: undefined })
      }
      // 挂绳：上次毛病最少的那张照新看的商品先重查一遍，不花出图的钱；不行再在它上面改
      for (const image of Object.values(item.images)) if (!image.path && !image.pendingPath && !image.asked && image.fixFrom && image.faults !== undefined && existsSync(image.fixFrom)) Object.assign(image, { pendingPath: image.fixFrom, fixFrom: undefined, faults: undefined, earlier: undefined })
      for (const image of Object.values(item.images)) if (!image.path) Object.assign(image, { tries: image.pendingPath ? 1 : 0, tooBig: undefined, sending: undefined, ...(image.asked ? { asked: image.asked.live ? { ...image.asked, live: undefined } : { ...image.asked, last: true } } : {}) })
      for (const [shotId, takes] of Object.entries(item.takes)) {
        // 只有一小段能用的，留着就永远不够一条片：重新拍
        if (pickViralTake(takes) && !item.thin?.includes(shotId)) continue
        // 坏视频的记录要清掉，拍变过几条还得记着，不然又照原样白拍
        const image = item.images[String(item.card?.shots.find((shot) => shot.id === shotId)?.setup)]
        const spoiled = takes.filter((take) => take.status === 'bad' && take.designBad && !take.oldMove).length
        if (image?.path && spoiled) image.badTakes = (image.badTakes ?? 0) + spoiled
        // 交过、花过钱的先接着查；查过一回还没有就算了，重新出
        item.takes[shotId] = takes.filter((take) => take.taskId && !take.oldMove && !(take.at && Date.now() - take.at > OPEN_TASK_MS) && (take.status === 'running' || (take.unsure && !take.rechecked)))
          .map((take) => ({ modelId: take.modelId, taskId: take.taskId, status: 'running', ...(take.at ? { at: take.at } : {}), ...(take.unsure || take.rechecked ? { rechecked: true as const } : {}) }))
      }
      item.status = item.card ? 'running' : 'analyzing'
      markNear(item)
      item.error = undefined
      item.problems = undefined
      item.kept = undefined
      item.thin = undefined
    })
    await cleaning?.catch(() => undefined)
    enqueue(id, input.auto ? 1 : 0, job.imagesOnly)
    return job
  },

  /** 重新分析：不用以前存的看图结果，从头看原片和商品图。已经花钱拍过的不能这样重来 */
  async reanalyze(id: string) {
    for (let i = 0; i < 40 && active.has(id); i += 1) await sleep(50)
    if (active.has(id)) throw new Error('这条还没停稳，过几秒再点')
    const job = await update(id, (item) => {
      if (item.usage.images || item.usage.videos || item.stock) throw new Error('这条已经开始拍了，请点「再做一次」')
      Object.assign(item, { status: 'analyzing', step: 'card', card: undefined, kit: undefined, captionCheck: undefined, error: undefined, problems: undefined, fresh: true })
    })
    enqueue(id, 0)
    return job
  },

  /** 「请看一眼」的看过了，留下：只记一笔，不改状态和时间，不送审也不发布 */
  async keep(id: string) {
    const job = await find(id)
    if (job.status !== 'review') return
    job.kept = true
    snapshots.delete(id)
    await viralJobStore.save(job)
  },

  /** 换回以前那版成片；不给 path 就是重做没成、把还在的那条找回来。都要重新审，不会自己发出去 */
  async restoreFinal(id: string, path?: string) {
    for (let i = 0; i < 40 && active.has(id); i += 1) await sleep(50)
    if (active.has(id) || queue.includes(id)) throw new Error('这条还在做，停下来再恢复')
    const job = await find(id)
    const old = path ? job.oldFinals?.find((item) => item.path === path) : undefined
    const finalPath = join(jobDir(id), 'final.mp4')
    if (path ? !old || !existsSync(old.path) : !['failed', 'stopped'].includes(job.status) || !existsSync(finalPath)) throw new Error('这一版的视频文件已经不在了')
    // 正在发、已经交给平台的不让换；排着没发的先撤下，审核退回待审
    await redoGuard(`viral:${id}`)
    if (active.has(id) || queue.includes(id)) throw new Error('这条已经在做了')
    if (old) {
      // 先抄好再顶上去：抄到一半断了，现在这版还在。keepOld 满了会删最旧的，可能正是要恢复的这版
      const temp = `${finalPath}.${randomUUID()}.tmp`
      await copyFile(old.path, temp)
      const now = new Date()
      // 抄来的文件时间是旧的，审核靠它认「换过片子」
      await utimes(temp, now, now)
      await keepOld(id, job.problems)
      await rename(temp, finalPath)
    }
    const left = await update(id, (item) => {
      if (old) {
        item.finalTakes = old.takes
        item.partial = undefined
      }
      item.oldFinals = item.oldFinals?.filter((one) => one.path !== path)
      item.finalPath = finalPath
      item.step = 'check'
      item.status = 'review'
      item.error = undefined
      item.kept = undefined
      item.problems = [...(old?.problems ?? []), '这是恢复回来的旧版，发之前请看一眼']
    })
    if (old) await rm(old.path, { force: true }).catch(() => undefined)
    return left
  },

  /** 关掉补画：还没花钱的直接停；付过钱的画完、查完、进图库再结束，不再画新的。可以重复调用 */
  async finishStock(id: string) {
    await resume()
    const job = await find(id)
    if (!job.imagesOnly) throw new Error('只有补图库的任务能这样收尾')
    if (settled(job)) return job
    // 从这里到 halt 中间不能有等待：不然刚好交出去的那张会被丢掉
    const paid = (bought.get(id) ?? 0) > 0 || job.usage.images > (job.paidFrom ?? 0) || Object.values(job.images).some((image) => image.path || image.pendingPath || image.asked || image.alike)
    if (!job.card || !paid) {
      halt(id)
      return await update(id, (item) => void (item.status = 'stopped'))
    }
    finishing.add(id)
    return job.finish ? job : await update(id, (item) => void (item.finish = true))
  },

  async stop(id: string) {
    halt(id)
    const job = await update(id, (item) => void (item.status = 'stopped'))
    // 正在做的等它停稳再退图，那边会自己退
    if (job.stock && !active.has(id)) await settleStock(id)
    return job
  },

  async remove(id: string) {
    halt(id)
    ranks.delete(id)
    snapshots.delete(id)
    const busy = active.has(id)
    const job = (await viralJobStore.read()).get(id)
    // 先记图库再删任务。正在做的可能刚好在交视频：已经记成已用的不退
    if (job?.stock) await imageStock.settle(id, stockFilmed(job) ? 'used' : busy ? 'unsure' : 'free', now())
    await viralJobStore.remove(id)
    const gone = removeFolder(id).catch((error) => console.warn('[viral-shoot] 文件夹没删干净', message(error)))
    // 正在等平台的可能要几分钟，列表里先没了，文件夹在后面删
    if (!busy) await gone
    // 去掉的镜头可能还有一张图在画，画回来又会建出文件夹：过一会儿再删一次
    else setTimeout(() => void removeFolder(id).catch(() => undefined), 600_000).unref()
  },
}

export function setViralShootTestDependencies(input: { engine: ViralEngine; listProducts: () => Promise<Product[]>; pollMs?: number; waitUnitMs?: number; now?: () => number; redoGuard?: (ref: string) => Promise<void>; cutTail?: typeof cutTail }) {
  if (input.cutTail) cutTail = input.cutTail
  redoGuard = input.redoGuard ?? holdPublish
  engine = input.engine
  listProducts = input.listProducts
  pollMs = input.pollMs ?? 1
  waitUnitMs = input.waitUnitMs ?? 0
  now = input.now ?? (() => Date.now())
}

/** 测试用：模拟关掉软件再打开 */
export function resetViralShootForTest() {
  active.clear()
  drawJobs.clear()
  finishing.clear()
  lookBase.clear()
  lookedOut.clear()
  bought.clear()
  queue.length = 0
  resumed = undefined
  clearTimeout(upkeepTimer)
  for (const lane of Object.values(lanes)) lane.drop(undefined, new Stopped())
  lanes = newLanes()
  snapshots.clear()
  imageStock.reset()
  viralJobStore.reset()
}

export const runViralShootUpkeepForTest = upkeep
