/**
 * 邀约 / 私信任务：存在本地，按店排队慢慢发。
 * - 同一个店一次只做一件事（一批邀约或一条私信），不同店同时发，最多 3 个店
 * - 每批之间等一会儿（设置里的秒数 + 随机），每天每店有上限
 * - 平台要拖滑块：这个店暂停，等用户在后台窗口拖完点「继续」，软件不替人过验证
 * - 今天的量用完了，明天店铺当地早上 9 点接着发；一种用完不耽误别的任务
 * - 一批里有平台不收的人：对半拆开重发，只剔除有问题的那几位
 * - 连着失败 3 次就暂停这个任务（连不上网、平台额度满了会自己再试）；关掉软件再开，接着发
 * - 进度用推送告诉界面（攒 0.5 秒一起推），界面不用一直问
 */
import { randomUUID } from 'node:crypto'
import {
  INVITE_GROUP_MAX,
  INVITE_MESSAGE_MAX,
  INVITE_PRODUCT_MAX,
  MESSAGE_MAX,
  OUTREACH_SETTING_LIMITS,
  cleanOutreachSettings,
  countItems,
  emptyCounts,
  estimateSeconds,
  fillMessage,
  shopDayStart,
  skipReason,
  spreadDays,
  groupCount,
  messageProblem,
  planOutreach,
  variantFor,
  type OutreachConversation,
  type OutreachCreator,
  type OutreachProductList,
  type OutreachFunnel,
  type OutreachItem,
  type OutreachKind,
  type OutreachMark,
  type OutreachPlan,
  type OutreachPlanInput,
  type OutreachProduct,
  type OutreachSettings,
  type OutreachStartInput,
  type OutreachTask,
  type OutreachTaskDetail,
  type OutreachTaskRow,
  type OutreachFillInput,
  type OutreachFillPlan,
  type OutreachGroupOpInput,
  type OutreachGroupOpOptions,
  type OutreachGroupPage,
  type OutreachGroupPreview,
  type OutreachGroupQuery,
  type OutreachGroupResult,
  type OutreachGroupScope,
  type OutreachGroupSummary,
  type OutreachGroupTab,
  type OutreachPlatformGroup,
  GROUP_ONGOING_LIMIT,
  GROUP_PRODUCT_MAX,
  cleanFollow,
  TRIAL_PASS,
  TRIAL_SIZE,
  type OutreachBatchEffect,
  type OutreachTrial,
  cleanWindow,
  followDueAt,
  groupCreators,
  groupTab,
  isStaleGroup,
  needsFollow,
  platformCap,
  regionOffset,
  windowState,
  shortProductName,
} from '../../../shared/creatorOutreach'
import type { CreatorHubOrder, CreatorHubShop } from '../../../shared/creatorHub'
import type { CreatorTodayShop, TodaySending } from '../../../shared/creatorToday'
import { creatorHubRepo } from '../tiktok-creator-hub/repo'
import { cachedPlatformQuota, creatorHubService, shopTarget } from '../tiktok-creator-hub/service'
import { openBackend, type ShopTarget } from '../tiktok-creator-hub/browser'
import { outreachPages, type OutreachPage } from './affiliatePage'
import { praisedGoods } from '../../../shared/creatorPitch'
import { FIT_LEVELS, effectStage, type FitLevel, type RepeatPage, type RepeatStartInput, type RepeatVerdict } from '../../../shared/creatorFit'
import { looseId } from '../../../shared/bigId'
import { assertOnDuty, OffDutyError } from '../moving/duty'
import { InviteConflictError, fillRoom, inviteBatch, isUnavailable, roomLeft } from './invite'
import { changeProducts, cleanGroup, endGroup, fetchGroups, groupDetail, renewGroup } from './groups'
import { DM_UNSURE, INVITE_UNSURE, inboxRepo, outreachRepo, type StoredOutreachItem } from './repo'
import { platformAutoApproval, readPending, reviewBatch } from './samples'
import {
  SAMPLE_BATCH_MAX,
  SAMPLE_EXPIRING_MS,
  SAMPLE_REJECT_REASONS,
  arrivedAt,
  buildSampleEffect,
  cleanNudge,
  cleanSampleRules,
  DEFAULT_SAMPLE_NUDGE,
  DEFAULT_SAMPLE_RULES,
  nextNudgeAt,
  rejectReasonFor,
  sampleExpireAt,
  sampleVerdict,
  type SampleAction,
  type SampleEffectPage,
  type SampleNudge,
  type SampleRejectReason,
  type SampleReviewPage,
  type SampleReviewRow,
  type SampleReviewStartInput,
  type SampleRules,
  type SampleShipPage,
  type SampleShipRow,
  nudgeReady,
  waitingVideo,
  NUDGE_WINDOW,
} from '../../../shared/creatorSamples'
import { creatorStats, isShipped, missingCostProducts, sampleCost, sampleDeadline, videoTodo } from '../../../shared/creatorHubFulfillment'
import { sampleCostList } from '../tiktok-creator-hub/sampleCosts'
import { ledgerService } from '../tiktok-creator-hub/ledger'
import type { LedgerRow } from '../../../shared/creatorLedger'
import { isDeadOrder, keptRatio } from '../../../shared/creatorMoney'
import { planDisplayCurrency, regionCurrency } from '../../../shared/displayCurrency'
import { readUnitCosts } from '../money/unitCosts'
import { automationAllowed, mayStartJob, onAutomationBack } from '../../lib/teamGate'
import { rememberJobMember } from '../../lib/teamMember'

const MAX_SHOPS = 3
const MAX_FAILS = 3
const PUSH_MS = 500
/** 第二天从店铺当地几点开始接着发 */
const RESUME_HOUR = 9
const OFFLINE_RETRY_MS = 10 * 60_000
const QUOTA_RETRY_MS = 60 * 60_000

type Deps = {
  now: () => number
  random: () => number
  shops: () => CreatorHubShop[]
  page: (target: ShopTarget) => Promise<OutreachPage>
  /** 拿一次 page，做完就要 release 一次（同一个 page） */
  release: (id: string, page: OutreachPage) => void
  drop: (id: string) => void
  markLogin: (id: string) => void
  /** AI 店长「设置 → 达人」里预设的广告佣金 */
  presetAdsCommission: () => Promise<number>
  /** 催视频之前先更新样品和视频状态 */
  syncSamples: (shopId: string) => Promise<unknown>
}

let deps: Deps = {
  now: () => Date.now(),
  random: () => Math.random(),
  shops: () => creatorHubRepo.listShops(),
  page: (target) => outreachPages.get(target),
  release: (id, page) => outreachPages.release(id, page),
  drop: (id) => outreachPages.drop(id),
  markLogin: (id) => {
    const shop = creatorHubRepo.getShop(id)
    if (shop) creatorHubRepo.saveShop({ ...shop, loginState: 'expired', lastVerifiedAt: Date.now(), updatedAt: Date.now() })
  },
  presetAdsCommission: async () => (await (await import('../ai-manager/service')).aiManager.settings()).creators.adsCommission,
  syncSamples: async (shopId) => (await import('../tiktok-creator-hub/service')).creatorHubService.syncShop(shopId, ['samples', 'videos']),
}

export function setOutreachDepsForTest(next: Partial<Deps>) {
  deps = { ...deps, ...next }
}

/* ------------------------------------------------------------ 推送 */

type Listener = (payload: { taskIds: string[]; shopIds: string[] }) => void
const listeners = new Set<Listener>()
let pending: { taskIds: Set<string>; shopIds: Set<string> } | null = null
function changed(task: Pick<OutreachTask, 'id' | 'shopId'>) {
  if (!pending) {
    pending = { taskIds: new Set(), shopIds: new Set() }
    const timer = setTimeout(() => {
      const batch = pending
      pending = null
      if (batch) for (const listener of listeners) listener({ taskIds: [...batch.taskIds], shopIds: [...batch.shopIds] })
    }, PUSH_MS)
    timer.unref?.()
  }
  pending.taskIds.add(task.id)
  pending.shopIds.add(task.shopId)
}

/* ------------------------------------------------------------ 排队 */

const busyShops = new Set<string>()
/** 每个店当前在等的那次休息：暂停 / 继续时叫醒 */
const wakers = new Map<string, () => void>()
const nextAt = new Map<string, number>()
let started = false

function shopOf(id: string) {
  return deps.shops().find((shop) => shop.id === id)
}
const target = (shop: CreatorHubShop): ShopTarget => shopTarget(shop)

function wait(shopId: string, ms: number) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, Math.max(0, ms))
    function done() {
      clearTimeout(timer)
      if (wakers.get(shopId) === done) wakers.delete(shopId)
      resolve()
    }
    wakers.set(shopId, done)
  })
}
function wake(shopId: string) {
  wakers.get(shopId)?.()
}
/** 店里没有现在能发的任务，正长时间等着 */
const idle = new Set<string>()
/** 有新事可做：只叫醒长时间等着的店，两批之间的休息不打断 */
function rouse(shopId: string) {
  if (idle.has(shopId)) wake(shopId)
  kick()
}
const today = (shop: Pick<CreatorHubShop, 'region'> | undefined) => shopDayStart(deps.now(), regionOffset(shop?.region))

function save(task: OutreachTask, change: Partial<OutreachTask>) {
  const next = { ...task, ...change, updatedAt: deps.now() }
  outreachRepo.saveTask(next)
  changed(next)
  return next
}

function capOf(kind: OutreachKind, settings: OutreachSettings) {
  return kind === 'invite' ? settings.dailyInvites : settings.dailyMessages
}
function leftToday(shopId: string, kind: OutreachKind, settings: OutreachSettings) {
  // 管理邀约组、审样品不算邀约 / 私信次数
  if (kind === 'groups' || kind === 'samples') return Infinity
  return Math.max(0, capOf(kind, settings) - outreachRepo.usedToday(shopId, kind, today(shopOf(shopId))))
}

function kick() {
  const shopIds = [...new Set(outreachRepo.activeTasks().filter((task) => task.status === 'running' && mayStart(task)).map((task) => task.shopId))]
  for (const shopId of shopIds) {
    if (busyShops.has(shopId) || busyShops.size - idle.size >= MAX_SHOPS) continue
    busyShops.add(shopId)
    void runShop(shopId).catch((error) => console.warn('[outreach] shop loop crashed', { shopId, message: (error as Error)?.message })).finally(() => {
      busyShops.delete(shopId)
      // 店里又有新任务，或者别的店在等位置
      setTimeout(kick, 0)
    })
  }
}

/** split：拆小了放回队列；unavailable：就这一位平台不收；offline：平台网页没打开，什么都没发 */
type Outcome = 'ok' | 'failed' | 'stop' | 'split' | 'unavailable' | 'offline'

/** 样品、视频状态多久以内读过算新的 */
const SAMPLE_FRESH_MS = 6 * 3_600_000
const SAMPLE_RETRY_MS = 30 * 60_000
const samplesFresh = (shopId: string) => {
  const at = creatorHubRepo.getShop(shopId)?.stageSyncedAt
  return Math.min(at?.samples || 0, at?.videos || 0) > deps.now() - SAMPLE_FRESH_MS
}
/** 催视频真发之前：状态太旧就先读一遍平台；读不成先不催。返回 true = 可以接着判断 */
async function freshenSamples(shopId: string) {
  if (samplesFresh(shopId)) return true
  try {
    await deps.syncSamples(shopId)
  } catch (error) {
    if (/LOGIN_EXPIRED|VERIFY/.test(String((error as Error)?.message))) throw error
    console.warn('[outreach] samples not refreshed, nudge later', { shopId, message: String((error as Error)?.message).slice(0, 160) })
  }
  return samplesFresh(shopId)
}
/** 要催的那几份样品都不用催了：发过视频、完成、取消 */
function nudgeDone(shopId: string, applyIds: string[]) {
  const ids = new Set(applyIds)
  const rows = creatorHubRepo.listSamples(shopId).filter((sample) => ids.has(sample.applyId))
  return !rows.some((sample) => sample.stage === 'awaiting_content' && !sample.postedAt)
}

/** 正在发私信的达人：几个店同时发时，同一个人只让一个店发 */
const messaging = new Set<string>()
/** 轮到这位时再看一遍：几个店一起算一天最多 1 条；排队期间对方找过我们、还没回的，先回话不群发 */
function messageSkip(shopId: string, item: OutreachItem, now: number): OutreachItem['skip'] {
  if (messaging.has(item.creatorId) || now - outreachRepo.lastMessaged(item.creatorId) < 86_400_000) return 'messaged'
  const waiting = inboxRepo.conversations(shopId, 500).some((row) => row.creatorId === item.creatorId && row.unreply && !row.lastFromMe && (row.creatorAt || 0) > item.at)
  return waiting ? 'talked' : undefined
}

/** 邀约排队期间情况变了的：拉黑了、别的任务已经邀约过、自己来申请样品了 */
function inviteSkips(shopId: string, items: OutreachItem[], repeat = false): Map<string, NonNullable<OutreachItem['skip']>> {
  const blocked = blockedIn(shopId)
  const marks = new Map(outreachRepo.marks(shopId).map((mark) => [mark.creatorId, mark] as [string, OutreachMark]))
  const samples = creatorHubRepo.listSamples(shopId)
  const out = new Map<string, NonNullable<OutreachItem['skip']>>()
  for (const item of items) {
    const skip = skipReason('invite', { ...item, blocked: blocked(item) }, marks.get(item.creatorId), deps.now(), repeat)
      || (samples.some((sample) => sample.creatorId === item.creatorId && sample.createdAt > item.at) ? 'sampled' as const : undefined)
    if (skip) out.set(item.id, skip)
  }
  return out
}

/** 本店拉黑的人（资料有的按编号存，有的按账号存） */
function blockedIn(shopId: string) {
  const ids = new Set(creatorHubRepo.listProfiles(shopId).filter((row) => row.blocked).map((row) => row.creatorId))
  return (item: Pick<OutreachCreator, 'creatorId' | 'handle'>) => ids.has(item.creatorId) || Boolean(item.handle && ids.has(item.handle))
}

/** 达人在这个时间之后跟我们说过话 */
const spokeAfter = (shopId: string) => {
  const at = new Map(inboxRepo.conversations(shopId).map((row) => [row.creatorId, row.creatorAt || 0]))
  return (creatorId: string, since: number) => (at.get(creatorId) || 0) > since
}

/** 跟进私信真发之前再看一遍：排队这几天里对方回过话、申请了样品、接受了邀约的，不再催 */
async function followSkip(shop: CreatorHubShop, page: OutreachPage, task: OutreachTask, item: OutreachItem): Promise<OutreachItem['skip']> {
  const invited = task.followOf && outreachRepo.itemOf(task.followOf.taskId, item.creatorId)
  if (!invited) return undefined
  if (spokeAfter(shop.id)(item.creatorId, invited.at)) return 'talked'
  if (creatorHubRepo.listSamples(shop.id).some((sample) => sample.creatorId === item.creatorId && sample.createdAt >= invited.at)) return 'sampled'
  // 刚建任务时已经读过组，排了半天以上才再读
  if (invited.groupId && deps.now() - item.at > DAY / 2 && (await acceptedIn(page, invited.groupId)).has(looseId(item.creatorId))) return 'accepted'
  return undefined
}

const jobKey = (task: OutreachTask) => `outreach:${task.id}`
/** 换人登录后只发这个人自己建的；店主的留着，回来接着发 */
const mayStart = (task: OutreachTask) => mayStartJob({ createdAt: task.createdAt, key: jobKey(task) }, ['contactCreators'])

/** 每个店上次发的是哪个任务：几个任务轮流发，大批的不挡着小批的 */
const lastTask = new Map<string, string>()

async function runShop(shopId: string) {
  let fails = 0
  let unavailable = 0
  for (;;) {
    const settings = outreachRepo.getSettings()
    settleWaits()
    const running = outreachRepo.activeTasks().filter((task) => task.shopId === shopId && task.status === 'running' && mayStart(task))
    // 试发的人够了：先到平台核对，正常才接着发
    const trial = running.find((task) => trialReady(task) && !(task.holdUntil && task.holdUntil > deps.now()))
    if (trial) {
      if (await checkTrial(trial) === 'stop') return
      continue
    }
    // 没有要发的了就收尾（不然今天额度用完时，它会一直挂着「发送中」）
    for (const task of running) if (!outreachRepo.nextItems(task.id, 1).length && !trialReady(task)) save(task, { status: 'done', note: undefined, finishedAt: deps.now() })
    const tasks = running.filter((task) => outreachRepo.nextItems(task.id, 1).length || trialReady(task))
    if (!tasks.length) return
    const shop = shopOf(shopId)
    if (!shop) {
      for (const task of tasks) save(task, { status: 'paused', note: 'shopMissing' })
      return
    }
    // 定时段：不在时段里的任务先不发，等到点
    const offset = regionOffset(shop.region)
    const dayAt = shopDayStart(deps.now(), offset)
    const states = new Map(tasks.map((item): [string, { open: boolean; nextAt?: number; held: boolean }] => {
      const now = deps.now()
      // 等另一家店先试发 1 人的结果
      if (item.repeat?.waitFor) return [item.id, { open: false, nextAt: now + 3_600_000, held: true }]
      // 额度满了 / 断网：到点再试；昨天没发完的：等到早上（自己定了时段的听时段的）
      if (item.holdUntil && item.holdUntil > now) return [item.id, { open: false, nextAt: item.holdUntil, held: true }]
      if (item.resumeAt && item.resumeAt > now && dayAt + DAY > item.resumeAt && !item.window) return [item.id, { open: false, nextAt: item.resumeAt, held: true }]
      return [item.id, { ...windowState(item.window, now, offset), held: false }]
    }))
    const open = tasks.filter((item) => states.get(item.id)?.open)
    for (const item of tasks) {
      const state = states.get(item.id)
      if (state?.open) {
        if (item.note === 'window') save(item, { note: undefined })
      } else {
        if (item.note !== 'window' && !state?.held) save(item, { note: 'window' })
        nextAt.set(item.id, state?.nextAt || deps.now() + 3_600_000)
      }
    }
    const sendable = open.filter((item) => leftToday(shopId, item.kind, settings) > 0)
    // 今天的量用完了的：明天接着发
    const resumeAt = dayAt + DAY + RESUME_HOUR * 3_600_000
    for (const item of open) {
      if (sendable.includes(item)) { nextAt.delete(item.id); continue }
      if (item.note !== 'dailyLimit' || item.resumeAt !== resumeAt) save(item, { note: 'dailyLimit', resumeAt })
      const next = item.window ? windowState(item.window, dayAt + DAY, offset) : undefined
      nextAt.set(item.id, next ? (next.open ? dayAt + DAY : next.nextAt || resumeAt) : resumeAt)
    }
    if (!sendable.length) {
      const next = Math.min(...tasks.map((item) => nextAt.get(item.id) || deps.now() + 3_600_000))
      // 最多睡 1 小时就醒一次（改了时段、电脑睡眠后时间跳了都能跟上）；睡着时不占「同时发几个店」的位置
      idle.add(shopId)
      setTimeout(kick, 0)
      await wait(shopId, Math.min(3_600_000, next - deps.now()))
      idle.delete(shopId)
      return
    }
    const turn = tasks.findIndex((item) => item.id === lastTask.get(shopId))
    const task = sendable.find((item) => tasks.indexOf(item) > turn) || sendable[0]!
    lastTask.set(shopId, task.id)
    const left = leftToday(shopId, task.kind, settings)
    const room = task.fill ? fillRoom(task.groups) || 1 : roomLeft(task.groups) || INVITE_GROUP_MAX
    const limit = task.kind === 'invite' ? Math.min(settings.inviteBatch, room, left, trialRoom(task)) : task.kind === 'samples' ? SAMPLE_BATCH_MAX : 1
    let items = outreachRepo.nextItems(task.id, limit)
    // 拆小了重发的，按拆好的大小来，也不和没拆过的混在一起
    if (task.kind === 'invite' && items.length) {
      const part = items[0]!.part
      const end = items.findIndex((item) => item.part !== part)
      items = items.slice(0, Math.min(end > 0 ? end : items.length, part || items.length))
    }
    // 审样品：一次只做同一种操作（同一个拒绝原因）
    if (task.kind === 'samples' && items.length) {
      const first = items[0]
      const end = items.findIndex((item) => item.sampleAction !== first.sampleAction || item.rejectReason !== first.rejectReason)
      if (end > 0) items = items.slice(0, end)
    }
    // 邀约：上次断在半路的那批单独核对，不和没发过的混在一起
    if (task.kind === 'invite' && items.length) {
      const first = items[0]!
      const end = items.findIndex((item) => Boolean(item.recheck) !== Boolean(first.recheck) || item.inviteName !== first.inviteName)
      if (end > 0) items = items.slice(0, end)
    }
    if (!items.length) {
      if (!trialReady(task)) save(task, { status: 'done', note: undefined, finishedAt: deps.now() })
      continue
    }
    const outcome = await sendOne(shop, task, items)
    if (outcome === 'stop') return
    // 拆开找人的那几步不算失败，也不清零：一直没有一批成功，多半是商品的问题
    if (outcome === 'split') { /* 接着发拆小的 */ }
    else if (outcome === 'ok') { fails = 0; unavailable = 0 }
    else { fails += 1; unavailable = outcome === 'unavailable' ? unavailable + 1 : 0 }
    if (fails >= MAX_FAILS) {
      const fresh = outreachRepo.getTask(task.id)
      if (fresh?.status === 'running') {
        if (outcome === 'offline') save(fresh, { note: 'offline', holdUntil: deps.now() + OFFLINE_RETRY_MS })
        else save(fresh, { status: 'paused', note: unavailable >= MAX_FAILS ? 'unavailable' : 'failures' })
      }
      fails = 0
      unavailable = 0
      deps.drop(shopId)
      continue
    }
    // 还有要发的：歇一会儿
    if (outreachRepo.nextItems(task.id, 1).length || tasks.length > 1) {
      // 管理邀约组是读 + 改，每个组之间歇 3–7 秒就够
      const gap = task.kind === 'groups' || task.kind === 'samples' ? 3 + deps.random() * 4 : (task.kind === 'invite' ? settings.inviteGapSeconds : settings.messageGapSeconds) + deps.random() * settings.jitterSeconds
      const at = deps.now() + Math.round(gap * 1000)
      nextAt.set(task.id, at)
      changed(task)
      await wait(shopId, at - deps.now())
      nextAt.delete(task.id)
    }
  }
}

/* ------------------------------------------------------------ 先试发一小批 */

/** 平台连着说这么多位「不能再邀约」，才算平台不让（被拒的人什么都没收到） */
const REPEAT_REFUSED = 3
/** 平台让不让再邀约合作过的人：结论用 30 天 */
const REPEAT_VERDICT_DAYS = 30
const repeatVerdict = (): RepeatVerdict | undefined => {
  const saved = outreachRepo.shopValue<{ verdict: RepeatVerdict; at: number }>('repeatVerdict', 'all')
  return saved && deps.now() - saved.at < REPEAT_VERDICT_DAYS * DAY ? saved.verdict : undefined
}

/** 试发到哪了：发成功的、平台说冲突的、没发成的 */
function trialState(task: OutreachTask) {
  const items = outreachRepo.items(task.id)
  const done = items.filter((item) => item.status === 'done')
  const refused = items.filter((item) => item.status === 'skipped' && item.skip === 'conflict')
  const failed = items.filter((item) => item.status === 'failed').length
  const queued = items.filter((item) => item.status === 'queued' || item.status === 'running').length
  return { done, refused, failed, queued, tried: done.length + refused.length + failed }
}
function trialReady(task: OutreachTask) {
  if (task.trial?.state !== 'sending') return false
  const state = trialState(task)
  // 老达人先发 1 人：被拒的换下一位再试，连着几位都被拒才下结论
  if (task.repeat) return state.done.length >= task.trial.size || state.failed > 0 || state.refused.length >= REPEAT_REFUSED || (state.tried > 0 && !state.queued)
  return state.tried >= task.trial.size
}
/** 试发还能发几个 */
function trialRoom(task: OutreachTask) {
  if (task.trial?.state !== 'sending') return Infinity
  const state = trialState(task)
  return Math.max(1, task.trial.size - (task.repeat ? state.done.length : state.tried))
}

/** 到平台读一遍组里的人，数试发的人进了几个 */
async function trialJoined(shop: CreatorHubShop, done: OutreachItem[]) {
  const groups = new Map<string, Set<string>>()
  for (const item of done) if (item.groupId) groups.set(item.groupId, (groups.get(item.groupId) || new Set()).add(looseId(item.creatorId)))
  if (!groups.size) return 0
  await assertOnDuty()
  const page = await deps.page(target(shop))
  try {
    let joined = 0
    for (const [groupId, people] of groups) joined += new Set(groupCreators(await groupDetail(page, groupId)).map((row) => looseId(row.creatorId)).filter((id) => people.has(id))).size
    return joined
  } finally {
    deps.release(shop.id, page)
  }
}

async function checkTrial(task: OutreachTask): Promise<'ok' | 'stop'> {
  const shop = shopOf(task.shopId)
  const trial = task.trial!
  if (!shop) { save(task, { status: 'paused', note: 'shopMissing' }); return 'ok' }
  const state = trialState(task)
  let joined: number
  try {
    joined = await trialJoined(shop, state.done)
  } catch (error) {
    const message = String((error as Error)?.message || error)
    const fresh = outreachRepo.getTask(task.id)
    console.warn('[outreach] trial check failed', { taskId: task.id, message: message.slice(0, 160) })
    if (error instanceof OffDutyError) { if (fresh) save(fresh, { holdUntil: deps.now() + OFFLINE_RETRY_MS }); return 'ok' }
    deps.drop(shop.id)
    const login = message.includes('LOGIN_EXPIRED')
    if (login || message.includes('OUTREACH_VERIFY')) {
      if (login) deps.markLogin(shop.id)
      for (const item of outreachRepo.activeTasks().filter((row) => row.shopId === shop.id && row.status === 'running')) save(item, login ? { status: 'paused', note: 'login' } : { status: 'verify', note: 'verify' })
      return 'stop'
    }
    if (fresh?.status === 'running') save(fresh, { note: 'trialCheck', holdUntil: deps.now() + OFFLINE_RETRY_MS })
    return 'ok'
  }
  const fresh = outreachRepo.getTask(task.id)
  // 核对的时候你点了暂停、停止：下次继续时再核对
  if (fresh?.status !== 'running') return 'ok'
  const checked = { ...trial, joined, checkedAt: deps.now() }
  if (task.repeat && !joined && !state.failed && !state.done.length) {
    repeatRefused(fresh, checked)
    return 'ok'
  }
  if (joined >= trial.pass) {
    save(fresh, { trial: { ...checked, state: 'passed' }, note: undefined, holdUntil: undefined })
    if (task.repeat) {
      outreachRepo.saveShopValue('repeatVerdict', 'all', { verdict: 'ok', at: deps.now() })
      releaseWaits(task.id)
    }
  } else save(fresh, { trial: { ...checked, state: 'failed' }, status: 'paused', note: 'trialLow', holdUntil: undefined })
  return 'ok'
}

const waiting = (leadId?: string) => outreachRepo.waitingTasks().filter((task) => !leadId || task.repeat?.waitFor === leadId)
function releaseWaits(leadId: string) {
  for (const task of waiting(leadId)) {
    save(task, { repeat: { ...task.repeat, waitFor: undefined }, note: task.note === 'waitTrial' ? undefined : task.note })
    rouse(task.shopId)
  }
}

/** 平台不让再邀约合作过的人：剩下的、等着的都改发私信 */
function repeatRefused(lead: OutreachTask, trial: OutreachTrial) {
  outreachRepo.saveShopValue('repeatVerdict', 'all', { verdict: 'no', at: deps.now() })
  for (const task of [lead, ...waiting(lead.id).filter((item) => item.kind === 'invite')]) {
    const items = outreachRepo.items(task.id)
    const left = items.filter((item) => item.status === 'queued')
    const people = [...items.filter((item) => item.status === 'skipped' && item.skip === 'conflict'), ...left]
    outreachRepo.saveItems(left.map((item) => ({ ...item, status: 'skipped' as const, skip: 'refused' as const, at: deps.now() })))
    let messageTask: string | undefined
    try {
      if (people.length && task.repeat?.fallback) messageTask = creatorOutreachService.create({ shopId: task.shopId, kind: 'message', name: task.name, message: task.repeat.fallback, products: task.products, creators: people, spread: true, repeat: true, window: task.window }).id
    } catch (error) {
      console.warn('[outreach] repeat message not created', { taskId: task.id, message: String((error as Error)?.message || error).slice(0, 160) })
    }
    save(task, { status: 'done', note: 'repeatRefused', finishedAt: deps.now(), holdUntil: undefined, repeat: { ...task.repeat, waitFor: undefined, messageTask }, ...(task.id === lead.id ? { trial: { ...trial, state: 'failed' as const } } : {}) })
  }
  releaseWaits(lead.id)
}

/** 先试的那个任务没试出结果就没了（停了、删了）：换等着的第一个来试 */
function settleWaits() {
  for (const task of waiting()) {
    const lead = outreachRepo.getTask(task.repeat!.waitFor!)
    if (lead && lead.status !== 'done' && lead.status !== 'stopped') continue
    const rest = waiting(task.repeat!.waitFor!)
    const next = rest.find((item) => item.kind === 'invite')
    if (!next) { releaseWaits(task.repeat!.waitFor!); return }
    save(next, { repeat: { ...next.repeat, waitFor: undefined }, trial: { size: 1, pass: 1, state: 'sending' }, note: undefined })
    for (const item of rest) if (item.id !== next.id) save(item, { repeat: { ...item.repeat, waitFor: next.id } })
    rouse(next.shopId)
    return
  }
}

/** 催视频的私信发出去了（没确认的也算，免得再催一遍） */
function markNudged(shopId: string, items: OutreachItem[], at: number) {
  const ids = items.flatMap((item) => item.nudgeFor || [])
  if (!ids.length) return
  outreachRepo.markNudged(shopId, ids, at)
  sampleChanged(shopId)
}

async function sendOne(shop: CreatorHubShop, task: OutreachTask, items: OutreachItem[]): Promise<Outcome> {
  const now = deps.now()
  const person = task.kind === 'message' ? items[0]!.creatorId : ''
  if (person) {
    const skip = blockedIn(shop.id)(items[0]!) ? 'blocked' as const : messageSkip(shop.id, items[0]!, now)
    if (skip) {
      outreachRepo.saveItems([{ ...items[0]!, status: 'skipped', skip, at: now }])
      changed(task)
      return 'ok'
    }
    messaging.add(person)
  }
  // 分几天发的：轮到时再查一遍。上次发到一半的不查，要先到平台核对
  if (task.kind === 'invite' && !items[0]!.recheck) {
    const skips = inviteSkips(shop.id, items, Boolean(task.repeat))
    if (skips.size) {
      outreachRepo.saveItems(items.filter((item) => skips.has(item.id)).map((item) => ({ ...item, status: 'skipped' as const, skip: skips.get(item.id), at: now })))
      changed(task)
      items = items.filter((item) => !skips.has(item.id))
      if (!items.length) return 'ok'
    }
  }
  outreachRepo.saveItems(items.map((item) => ({ ...item, status: 'running', at: now })))
  changed(task)
  // 邀约、续期提交前先把要核对的东西记进库：软件被关、出错重来都靠它
  const remember = (patch: Partial<OutreachItem>) => {
    items = items.map((item) => ({ ...item, ...patch }))
    outreachRepo.saveItems(items.map((item) => ({ ...item, status: 'running', at: now })))
  }
  let held: OutreachPage | undefined
  try {
    await assertOnDuty()
    const nudgeFor = items[0]!.nudgeFor
    if (nudgeFor?.length) {
      // 同步要开自己的网页，所以在借用发送网页之前做
      if (!(await freshenSamples(shop.id))) {
        outreachRepo.saveItems(items.map((item) => ({ ...item, status: outreachRepo.getTask(task.id)?.status === 'stopped' ? 'stopped' as const : 'queued' as const })))
        const fresh = outreachRepo.getTask(task.id)
        if (fresh?.status === 'running') save(fresh, { note: 'samplesOld', holdUntil: deps.now() + SAMPLE_RETRY_MS })
        return 'ok'
      }
      if (nudgeDone(shop.id, nudgeFor)) {
        outreachRepo.saveItems(items.map((item) => ({ ...item, status: 'skipped' as const, skip: 'posted' as const, at: deps.now() })))
        changed(task)
        sampleChanged(shop.id)
        return 'ok'
      }
      // 同步花了几分钟：这期间你点了暂停、停止，或者已经过了可以发的时段，就先不发
      const fresh = outreachRepo.getTask(task.id)
      if (fresh?.status !== 'running' || (task.window && !windowState(task.window, deps.now(), regionOffset(shop.region)).open)) {
        outreachRepo.saveItems(items.map((item) => ({ ...item, status: fresh?.status === 'stopped' ? 'stopped' as const : 'queued' as const })))
        return 'ok'
      }
    }
    const page = held = await deps.page(target(shop))
    if (task.kind === 'invite') {
      const groupsBefore = task.groups?.length || 0
      const counts = outreachRepo.counts([task.id]).get(task.id) || emptyCounts()
      const total = groupCount(counts.queued + counts.running + counts.done)
      const message = fillMessage(variantFor(task.message, task.variants, groupsBefore), { shop: shop.name, product: task.products?.[0]?.title, commission: task.products?.[0]?.commission })
      const result = await inviteBatch(page, task, items, message, total, (inviteName) => remember({ recheck: true, inviteName }), { now, region: shop.region })
      const at = deps.now()
      const missing = new Set(result.missing)
      const joined = items.filter((item) => !missing.has(item.creatorId))
      outreachRepo.saveItems(items.map((item) => ({ ...item, ...(missing.has(item.creatorId) ? { status: 'skipped' as const, skip: 'conflict' as const } : { status: 'done' as const, groupId: result.groupId }), at, error: undefined, recheck: undefined, inviteName: undefined, part: undefined })))
      outreachRepo.markInvited(shop.id, joined.map((item) => item.creatorId), at)
      outreachRepo.addUsed(shop.id, 'invite', today(shop), joined.length)
      const fresh = outreachRepo.getTask(task.id)
      if (fresh) save(fresh, { groups: result.groups, platformSkipped: (fresh.platformSkipped || 0) + result.platformSkipped, note: undefined, holdUntil: undefined, resumeAt: undefined })
      if (task.fill) bumpGroup(shop.id, result.groupId, (group) => ({ ...group, creators: group.creators + result.added }))
    } else if (task.kind === 'samples') {
      const outcome = await runSampleBatch(page, shop, task, items)
      if (outcome === 'failed') return 'failed'
    } else if (task.kind === 'groups') {
      const item = items[0]
      const result = await runGroupOp(page, shop, task, item.creatorId, { at: item.renewTo, save: (renewTo) => remember({ renewTo }) })
      outreachRepo.saveItems([{ ...item, status: 'done', result, at: deps.now(), error: undefined }])
      applyGroupResult(shop.id, item.creatorId, task.op, result)
      const fresh = outreachRepo.getTask(task.id)
      if (fresh?.note) save(fresh, { note: undefined })
    } else {
      const item = items[0]
      const late = await followSkip(shop, page, task, item)
      if (late) {
        outreachRepo.saveItems([{ ...item, status: 'skipped', skip: late, at: deps.now() }])
        changed(task)
        return 'ok'
      }
      const index = outreachRepo.items(task.id).findIndex((row) => row.id === item.id)
      const text = fillMessage(task.texts?.[item.creatorId] || variantFor(task.message, task.variants, Math.max(0, index)), { name: item.nickname, handle: item.handle, shop: shop.name, product: task.products?.[0]?.title, commission: task.products?.[0]?.commission })
      const unconfirmed = (await page.sendMessage(item.creatorId, text, item.handle))?.unconfirmed
      const at = deps.now()
      outreachRepo.saveItems([{ ...item, status: 'done', text, at, error: undefined, unconfirmed: unconfirmed || undefined } as StoredOutreachItem])
      outreachRepo.markMessaged(shop.id, item.creatorId, at)
      markNudged(shop.id, items, at)
      outreachRepo.addUsed(shop.id, 'message', today(shop), 1)
      const fresh = outreachRepo.getTask(task.id)
      if (fresh?.note) save(fresh, { note: undefined, holdUntil: undefined, resumeAt: undefined })
    }
    return 'ok'
  } catch (error) {
    const message = String((error as Error)?.message || error)
    // 样品可能已经提交了：放回队列时记一笔，接着办之前先看平台上还在不在待审
    const recheck = task.kind === 'samples' ? { recheck: true } : {}
    // 做到一半你点了停止：不放回队列，不然会一直挂着「排队」
    const back = () => outreachRepo.saveItems(items.map((item) => ({ ...item, status: outreachRepo.getTask(task.id)?.status === 'stopped' ? 'stopped' as const : 'queued' as const, ...recheck })))
    // 不归这台发、确认不了：放回队列，歇一会儿再看
    if (error instanceof OffDutyError) { back(); return 'ok' }
    if (message.includes(INVITE_UNSURE)) {
      // 组可能已经建好了：不重发，按邀约过记数，留给用户到平台上看
      const at = deps.now()
      outreachRepo.saveItems(items.map((item) => ({ ...item, status: 'failed', error: INVITE_UNSURE, at })))
      outreachRepo.markInvited(shop.id, items.map((item) => item.creatorId), at)
      outreachRepo.addUsed(shop.id, 'invite', today(shop), items.length)
      console.warn('[outreach] invite may have been sent', { taskId: task.id, message: message.slice(0, 200) })
      changed(task)
      return 'failed'
    }
    if (message.includes(DM_UNSURE)) {
      // 点过发送才出的错：可能已经发出去了，不放回队列、不重发，按发过记数
      const at = deps.now()
      outreachRepo.saveItems(items.map((item) => ({ ...item, status: 'failed', error: DM_UNSURE, at })))
      for (const item of items) outreachRepo.markMessaged(shop.id, item.creatorId, at)
      markNudged(shop.id, items, at)
      outreachRepo.addUsed(shop.id, 'message', today(shop), items.length)
      console.warn('[outreach] message may have been sent', { taskId: task.id, message: message.slice(0, 200) })
      changed(task)
      const login = message.includes('LOGIN_EXPIRED')
      deps.drop(shop.id)
      if (!login && !message.includes('VERIFY')) return 'failed'
      if (login) deps.markLogin(shop.id)
      for (const row of outreachRepo.activeTasks().filter((row) => row.shopId === shop.id && row.status === 'running')) save(row, login ? { status: 'paused', note: 'login' } : { status: 'verify', note: 'verify' })
      return 'stop'
    }
    if (message.includes('OUTREACH_VERIFY')) {
      back()
      deps.drop(shop.id)
      for (const item of outreachRepo.activeTasks().filter((row) => row.shopId === shop.id && row.status === 'running')) save(item, { status: 'verify', note: 'verify' })
      console.warn('[outreach] slider check, shop paused', { shopId: shop.id })
      return 'stop'
    }
    if (message.includes('LOGIN_EXPIRED')) {
      back()
      deps.drop(shop.id)
      deps.markLogin(shop.id)
      for (const item of outreachRepo.activeTasks().filter((row) => row.shopId === shop.id && row.status === 'running')) save(item, { status: 'paused', note: 'login' })
      return 'stop'
    }
    if (!held) {
      // 平台网页都没打开（断网、太慢）：什么都没发，放回队列，这些人不算失败；连着 3 次才停下
      back()
      deps.drop(shop.id)
      console.warn('[outreach] page not opened', { taskId: task.id, message: message.slice(0, 200) })
      changed(task)
      return 'offline'
    }
    if (task.kind === 'invite' && isUnavailable(message)) {
      // 平台整批退回、一个都没发：对半拆开再发，拆到剩一位就知道是谁
      const clean = items.map((item) => ({ ...item, recheck: undefined, inviteName: undefined }))
      const conflict = message.includes('OUTREACH_API:CONFLICT')
      const stopped = outreachRepo.getTask(task.id)?.status === 'stopped'
      const at = deps.now()
      const people = new Set(error instanceof InviteConflictError ? error.people : [])
      if (people.size) {
        outreachRepo.saveItems(clean.map((item) => (people.has(item.creatorId) ? { ...item, part: undefined, at, status: 'skipped' as const, skip: 'conflict' as const } : { ...item, status: stopped ? 'stopped' as const : 'queued' as const })))
        console.warn('[outreach] conflicts skipped', { taskId: task.id, size: items.length, people: people.size })
        changed(task)
        return 'ok'
      }
      if (items.length > 1) outreachRepo.saveItems(clean.map((item) => ({ ...item, status: stopped ? 'stopped' as const : 'queued' as const, part: Math.floor(items.length / 2) })))
      else outreachRepo.saveItems(clean.map((item) => ({ ...item, part: undefined, at, ...(conflict ? { status: 'skipped' as const, skip: 'conflict' as const } : { status: 'failed' as const, error: message.slice(0, 200) }) })))
      console.warn('[outreach] batch refused', { taskId: task.id, size: items.length, message: message.slice(0, 160) })
      changed(task)
      return items.length > 1 ? 'split' : conflict ? 'ok' : 'unavailable'
    }
    if (task.kind === 'invite' && /OUTREACH_HTTP_(0|-1|5\d\d)\b|OUTREACH_PAGE_|destroyed/i.test(message)) {
      // 没等到平台答复：可能已经建好了。放回队列，下一次先到平台核对，进了就认下，没进才重发
      back()
      deps.drop(shop.id)
      console.warn('[outreach] no answer, will check first', { taskId: task.id, message: message.slice(0, 160) })
      changed(task)
      return 'failed'
    }
    if (message.includes('OUTREACH_API:FILL_FULL')) {
      // 补满：组都满了，剩下的人不发了
      const rest = [...items, ...outreachRepo.itemsWith(task.id, ['queued'])]
      outreachRepo.saveItems(rest.map((item) => ({ ...item, status: 'skipped' as const, skip: 'groupFull' as const, at: deps.now() })))
      const fresh = outreachRepo.getTask(task.id)
      if (fresh) save(fresh, { status: 'done', note: undefined, finishedAt: deps.now() })
      return 'ok'
    }
    if (message.includes('OUTREACH_API:QUOTA')) {
      back()
      const fresh = outreachRepo.getTask(task.id)
      // 平台按近 24 小时算，过一会儿会放出来：自己再试，不用人点
      if (fresh) save(fresh, { note: 'quota', holdUntil: deps.now() + QUOTA_RETRY_MS })
      return 'ok'
    }
    if (/OUTREACH_PAGE_|OUTREACH_HTTP_(0|-1)\b|destroyed/i.test(message)) deps.drop(shop.id)
    const limit = message.includes('OUTREACH_DM_LIMIT')
    outreachRepo.saveItems(items.map((item) => ({ ...item, ...recheck, status: limit ? 'skipped' : 'failed', skip: limit ? 'messageLimit' : undefined, error: limit ? undefined : message.slice(0, 200), at: deps.now() })))
    console.warn('[outreach] send failed', { taskId: task.id, kind: task.kind, message: message.slice(0, 200) })
    changed(task)
    return limit ? 'ok' : 'failed'
  } finally {
    if (person) messaging.delete(person)
    // 这一批发完、核对完才放手：下一批要等一会儿，中间网页可以让给别的事或关掉
    if (held) deps.release(shop.id, held)
  }
}

/* ------------------------------------------------------------ 邀约组 */

const DAY = 86_400_000
const syncing = new Set<string>()
const syncErrors = new Map<string, string>()

function groupChanged(shopId: string) {
  changed({ id: `groups:${shopId}`, shopId })
}

function bumpGroup(shopId: string, groupId: string, change: (group: OutreachPlatformGroup) => OutreachPlatformGroup) {
  if (!groupId) return
  const group = outreachRepo.group(shopId, groupId)
  if (!group) return
  outreachRepo.saveGroup(change(group))
  groupChanged(shopId)
}

/** 申请过样品、发过视频的达人：清理时永远不删 */
function protectedCreators(shopId: string) {
  const ids = new Set<string>()
  for (const sample of creatorHubRepo.listSamples(shopId)) ids.add(sample.creatorId)
  for (const video of creatorHubRepo.listVideos(shopId)) ids.add(video.creatorId)
  return ids
}

async function runGroupOp(page: OutreachPage, shop: CreatorHubShop, task: OutreachTask, groupId: string, renewTarget: { at?: number; save: (endAt: number) => void }): Promise<OutreachGroupResult> {
  const options = task.opOptions || {}
  const now = deps.now()
  if (task.op === 'clean') return cleanGroup(page, groupId, options, protectedCreators(shop.id), now)
  if (task.op === 'products') return changeProducts(page, groupId, options)
  if (task.op === 'renew') return renewGroup(page, groupId, options, now, renewTarget)
  if (task.op === 'end') {
    await endGroup(page, await groupDetail(page, groupId))
    return { ended: true }
  }
  throw new Error('OUTREACH_GROUP_OP_INVALID')
}

function applyGroupResult(shopId: string, groupId: string, op: OutreachTask['op'], result: OutreachGroupResult) {
  bumpGroup(shopId, groupId, (group) => ({
    ...group,
    status: result.ended ? 'ended' : group.status,
    creators: result.kept != null ? result.kept : group.creators,
    products: op === 'products' && result.productList ? result.productList : group.products,
    endAt: result.endAt || group.endAt,
  }))
}

function groupsOf(shopId: string) {
  return outreachRepo.groups(shopId)
}

function resolveScope(shopId: string, scope: OutreachGroupScope): OutreachPlatformGroup[] {
  const now = deps.now()
  const rows = groupsOf(shopId).filter((group) => group.status === 'ongoing')
  if (Array.isArray(scope?.groupIds) && scope.groupIds.length) {
    const ids = new Set(scope.groupIds.map(String))
    return rows.filter((group) => ids.has(group.id))
  }
  return rows.filter((group) => (!scope?.tab || groupTab(group, now) === scope.tab || (scope.tab === 'ongoing' && groupTab(group, now) === 'ending')) && (!scope?.staleOnly || isStaleGroup(group, now)))
}

function cleanOpOptions(op: OutreachGroupOpInput['op'], input: OutreachGroupOpOptions | undefined): OutreachGroupOpOptions {
  if (op === 'clean') return { strategy: input?.strategy === 'cleanKeep' ? 'cleanKeep' : 'cleanEnd', minDays: Math.min(60, Math.max(0, Math.round(Number(input?.minDays ?? 7)))) }
  if (op === 'renew') return { days: Math.min(90, Math.max(7, Math.round(Number(input?.days) || 30))) }
  if (op === 'products') {
    const addProducts = cleanProducts(input?.addProducts).slice(0, GROUP_PRODUCT_MAX)
    const removeProductIds = (Array.isArray(input?.removeProductIds) ? input!.removeProductIds : []).map(String).filter((id) => /^\d+$/.test(id))
    const commissions: Record<string, number> = {}
    for (const [id, value] of Object.entries(input?.commissions || {})) {
      const commission = Math.round(Number(value) * 10) / 10
      if (!/^\d+$/.test(id)) continue
      if (!Number.isFinite(commission) || commission < 1 || commission > 80) throw new Error('OUTREACH_COMMISSION_INVALID')
      commissions[id] = commission
    }
    if (!addProducts.length && !removeProductIds.length && !Object.keys(commissions).length) throw new Error('OUTREACH_GROUP_NOTHING')
    return { addProducts: addProducts.length ? addProducts : undefined, removeProductIds: removeProductIds.length ? removeProductIds : undefined, commissions: Object.keys(commissions).length ? commissions : undefined }
  }
  return {}
}

/* ------------------------------------------------------------ 每天早上更新邀约组 */

let groupBusy = false
let groupTimer: ReturnType<typeof setInterval> | undefined
/** 从店铺当地几点开始 */
const GROUP_HOUR = 8
/** 一次最多读几个组的名单，剩下的过半小时接着读 */
const ACCEPT_READS = 60
/** 今天自动更新没成的店：明天再来，不反复撞滑块 */
const groupFailed = new Map<string, number>()

/** 软件建的、接受人数和上次读的不一样的组 */
function unreadAccepts(shopId: string) {
  const known = outreachRepo.acceptCounts(shopId)
  return groupsOf(shopId).filter((group) => group.ours && group.accepted > 0 && known[group.id] !== group.accepted)
}
async function readAccepts(page: OutreachPage, shopId: string) {
  for (const group of unreadAccepts(shopId).slice(0, ACCEPT_READS)) {
    const people = groupCreators(await groupDetail(page, group.id)).filter((row) => row.accepted).map((row) => looseId(row.creatorId))
    outreachRepo.saveAccepts(shopId, group.id, people, group.accepted, deps.now())
    await new Promise((resolve) => setTimeout(resolve, 800))
  }
}

async function syncGroups(shop: CreatorHubShop) {
  syncing.add(shop.id)
  syncErrors.delete(shop.id)
  groupChanged(shop.id)
  let page: OutreachPage | undefined
  try {
    void creatorHubService.platformQuota(shop.id, true).then(() => groupChanged(shop.id)).catch(() => undefined)
    page = await deps.page(target(shop))
    const now = deps.now()
    const result = await fetchGroups(page, shop.id, outreachRepo.ourGroupIds(shop.id), now)
    outreachRepo.replaceGroups(shop.id, result.rows, { ongoingTotal: result.ongoingTotal, endedTotal: result.endedTotal, at: now })
    return true
  } catch (error) {
    const message = String((error as Error)?.message || error)
    console.warn('[outreach] group sync failed', { shopId: shop.id, message: message.slice(0, 160) })
    syncErrors.set(shop.id, message.includes('OUTREACH_VERIFY') ? 'OUTREACH_VERIFY' : message.includes('LOGIN_EXPIRED') ? 'CREATOR_HUB_LOGIN_EXPIRED' : message.slice(0, 160))
    if (/OUTREACH_VERIFY|LOGIN_EXPIRED|OUTREACH_PAGE_/.test(message)) deps.drop(shop.id)
    return false
  } finally {
    syncing.delete(shop.id)
    if (page) deps.release(shop.id, page)
    groupChanged(shop.id)
  }
}

async function refreshGroups() {
  if (groupBusy || !automationAllowed()) return
  groupBusy = true
  try {
    const verifying = new Set(outreachRepo.activeTasks().filter((task) => task.status === 'verify').map((task) => task.shopId))
    for (const shop of deps.shops()) {
      if (!automationAllowed()) break
      const day = today(shop)
      if (shop.loginState === 'expired' || verifying.has(shop.id) || syncing.has(shop.id) || groupFailed.get(shop.id) === day || !outreachRepo.inviteTasks(shop.id, 1).length) continue
      const from = day + GROUP_HOUR * 3_600_000
      const stale = deps.now() >= from && (outreachRepo.groupMeta(shop.id)?.at || 0) < from
      if (stale && !(await syncGroups(shop))) { groupFailed.set(shop.id, day); continue }
      if (!unreadAccepts(shop.id).length) continue
      let page: OutreachPage | undefined
      try {
        page = await deps.page(target(shop))
        await readAccepts(page, shop.id)
      } catch (error) {
        const message = String((error as Error)?.message || error)
        console.warn('[outreach] accepted list not read', { shopId: shop.id, message: message.slice(0, 160) })
        groupFailed.set(shop.id, day)
        if (/OUTREACH_VERIFY|LOGIN_EXPIRED|OUTREACH_PAGE_/.test(message)) deps.drop(shop.id)
      } finally {
        if (page) deps.release(shop.id, page)
      }
    }
  } finally {
    groupBusy = false
  }
}

/* ------------------------------------------------------------ 自动跟进 */

let followBusy = false
let followTimer: ReturnType<typeof setInterval> | undefined

const acceptedCache = new Map<string, { at: number; ids: Set<string> }>()
/** 读一个组的详情：谁已经接受（加了商品）；半小时内读过的不再读 */
async function acceptedIn(page: OutreachPage, groupId: string) {
  const known = acceptedCache.get(groupId)
  if (known && Math.abs(deps.now() - known.at) < 30 * 60_000) return known.ids
  const ids = new Set(groupCreators(await groupDetail(page, groupId)).filter((creator) => creator.accepted).map((creator) => looseId(creator.creatorId)))
  if (acceptedCache.size > 500) acceptedCache.clear()
  acceptedCache.set(groupId, { at: deps.now(), ids })
  return ids
}
/** 这几个组里接受了的人 */
async function acceptedOf(shop: CreatorHubShop, groupIds: string[]) {
  const accepted = new Set<string>()
  if (!groupIds.length) return accepted
  const page = await deps.page(target(shop))
  try {
    for (const id of groupIds) {
      for (const creatorId of await acceptedIn(page, id)) accepted.add(creatorId)
      await new Promise((resolve) => setTimeout(resolve, 800))
    }
  } finally {
    deps.release(shop.id, page)
  }
  return accepted
}

/** 关掉这次邀约的跟进：不再建新的，排着没发的也停下 */
function stopFollow(task: OutreachTask) {
  for (const id of task.followTasks || []) {
    const child = id ? outreachRepo.getTask(id) : undefined
    if (!child) continue
    outreachRepo.saveItems(outreachRepo.itemsWith(id, ['queued']).map((item) => ({ ...item, status: 'stopped' as const })))
    if (child.status !== 'done' && child.status !== 'stopped') save(child, { status: 'stopped', note: undefined, finishedAt: deps.now() })
  }
}
/** 停了 / 删了跟进任务，就是不想再跟进这次邀约 */
function followStopped(task: OutreachTask) {
  const parent = task.followOf && outreachRepo.getTask(task.followOf.taskId)
  if (parent?.follow && !parent.followOff) save(parent, { followOff: true })
}

async function followTask(shop: CreatorHubShop, task: OutreachTask, now: number) {
  const follow = task.follow
  if (!follow || task.followOff) return
  // 没核对清楚进了哪个组的，不知道接没接受，不跟进
  const done = outreachRepo.itemsWith(task.id, ['done']).filter((item) => item.groupId)
  if (!done.length) return
  const rounds = [...(task.followTasks || [])]
  const spoke = spokeAfter(shop.id)
  const blocked = blockedIn(shop.id)
  let marks: Map<string, OutreachMark> | null = null
  let sampledAt: Map<string, number> | null = null
  for (let round = 0; round < follow.days.length; round += 1) {
    let roundTask = rounds[round] ? outreachRepo.getTask(rounds[round]) : undefined
    const seen = new Set(roundTask ? outreachRepo.items(roundTask.id).map((item) => item.creatorId) : [])
    let pool: Array<{ item: OutreachItem; lastFollowAt?: number }>
    if (round === 0) pool = done.map((item) => ({ item }))
    else {
      const previous = rounds[round - 1] ? outreachRepo.getTask(rounds[round - 1]) : undefined
      if (!previous) break
      const sent = new Map(outreachRepo.itemsWith(previous.id, ['done']).map((item) => [item.creatorId, item.at] as [string, number]))
      pool = done.filter((item) => sent.has(item.creatorId)).map((item) => ({ item, lastFollowAt: sent.get(item.creatorId) }))
    }
    const due = pool.filter(({ item, lastFollowAt }) => !seen.has(item.creatorId) && followDueAt(item.at, follow, round) <= now && (!lastFollowAt || lastFollowAt + follow.days[round] * DAY <= now))
    if (!due.length) continue
    const accepted = await acceptedOf(shop, [...new Set(due.map(({ item }) => item.groupId!))])
    // 读平台要一会儿：这期间关掉了跟进、删了邀约就不建了
    const current = outreachRepo.getTask(task.id)
    if (!current || current.followOff) return
    marks ??= new Map(outreachRepo.marks(shop.id).map((mark) => [mark.creatorId, mark] as [string, OutreachMark]))
    if (!sampledAt) {
      sampledAt = new Map()
      for (const sample of creatorHubRepo.listSamples(shop.id)) sampledAt.set(sample.creatorId, Math.max(sampledAt.get(sample.creatorId) || 0, sample.createdAt))
    }
    if (!roundTask) {
      roundTask = {
        id: randomUUID(),
        shopId: shop.id,
        kind: 'message',
        name: `${task.name.slice(0, 30)} · ${round + 1}`,
        message: follow.messages[round],
        variants: follow.variants?.[round]?.length ? follow.variants[round] : undefined,
        products: task.products,
        status: 'done',
        followOf: { taskId: task.id, round },
        window: task.window,
        createdAt: now,
        updatedAt: now,
      }
      rounds[round] = roundTask.id
    }
    const items: OutreachItem[] = due.map(({ item, lastFollowAt }) => {
      const mark = marks!.get(item.creatorId)
      const skip = blocked(item) ? 'blocked' as const
        : accepted.has(looseId(item.creatorId)) ? 'accepted' as const
        : (sampledAt!.get(item.creatorId) || 0) >= item.at ? 'sampled' as const
        : spoke(item.creatorId, item.at) ? 'talked' as const
        : !needsFollow({ invitedAt: item.at, accepted: false, sampled: false, messagedAt: mark?.messagedAt, lastFollowAt }) ? 'talked' as const
        : mark && mark.messages >= 5 ? 'messageLimit' as const
        : undefined
      return { id: randomUUID(), taskId: roundTask!.id, shopId: shop.id, creatorId: item.creatorId, handle: item.handle, nickname: item.nickname, avatar: item.avatar, status: skip ? 'skipped' as const : 'queued' as const, skip, at: now }
    })
    const queued = items.some((item) => item.status === 'queued')
    outreachRepo.saveTask({ ...roundTask, status: queued && roundTask.status !== 'paused' && roundTask.status !== 'stopped' ? 'running' : roundTask.status, finishedAt: queued ? undefined : roundTask.finishedAt, updatedAt: now })
    outreachRepo.addItems(items)
    changed(roundTask)
  }
  if (rounds.join() !== (task.followTasks || []).join()) {
    const fresh = outreachRepo.getTask(task.id)
    if (fresh) save(fresh, { followTasks: rounds })
  }
}

async function checkFollows() {
  if (followBusy || !automationAllowed()) return
  followBusy = true
  try {
    const now = deps.now()
    const verifying = new Set(outreachRepo.activeTasks().filter((task) => task.status === 'verify').map((task) => task.shopId))
    for (const task of outreachRepo.inviteTasks()) {
      if (!automationAllowed()) break
      if (!task.follow || task.followOff || verifying.has(task.shopId)) continue
      // 发完 60 天后不再跟进
      if (now - task.createdAt > 60 * DAY) continue
      const shop = shopOf(task.shopId)
      if (!shop) continue
      try {
        await followTask(shop, task, now)
        rouse(shop.id)
      } catch (error) {
        const message = String((error as Error)?.message || error)
        console.warn('[outreach] follow check failed', { taskId: task.id, message: message.slice(0, 160) })
        if (message.includes('OUTREACH_VERIFY')) {
          deps.drop(shop.id)
          verifying.add(shop.id)
        }
      }
    }
    kick()
  } finally {
    followBusy = false
  }
}

/* ------------------------------------------------------------ 样品（第三期） */

/** 自动任务的名字：12-18 14:30（界面上前面有「自动审样品」标签） */
const stamp = (at: number) => {
  const date = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
const SAMPLE_STAGE = { approve: { status: 20, stage: 'ready_to_ship' as const }, reject: { status: 50, stage: 'cancelled' as const } }
const platformAuto = new Map<string, { value?: boolean; at: number }>()
const autoChecked = new Map<string, number>()
let sampleBusy = false
let sampleTimer: ReturnType<typeof setInterval> | undefined

function sampleChanged(shopId: string) {
  changed({ id: `samples:${shopId}`, shopId })
}

/** 审一批：成功的改本地状态，待审列表顺便刷新 */
async function runSampleBatch(page: OutreachPage, shop: CreatorHubShop, task: OutreachTask, items: OutreachItem[]): Promise<Outcome> {
  // 上次提交到一半软件关了：先看平台上还在不在待审，已经审过的不再提交
  if (items.some((item) => item.recheck)) {
    const open = new Set((await readPending(page, shop.id)).filter((row) => row.status === 10).map((row) => row.applyId))
    const gone = items.filter((item) => item.recheck && !open.has(String(item.applyId)))
    if (gone.length) outreachRepo.saveItems(gone.map((item) => ({ ...item, status: 'done' as const, recheck: undefined, at: deps.now(), error: undefined })))
    items = items.filter((item) => !gone.includes(item)).map((item) => ({ ...item, recheck: undefined }))
    if (!items.length) { sampleChanged(shop.id); return 'ok' }
  }
  const first = items[0]
  const action = first.sampleAction === 'reject' ? 'reject' : 'approve'
  const reason = (SAMPLE_REJECT_REASONS as readonly number[]).includes(Number(first.rejectReason)) ? (Number(first.rejectReason) as SampleRejectReason) : undefined
  const result = await reviewBatch(page, items.map((item) => String(item.applyId || '')), action, reason, shop.id)
  const at = deps.now()
  const done = new Set([...result.done, ...result.queued])
  const failed = new Map(result.failed.map((item) => [item.applyId, item.reason]))
  outreachRepo.saveItems(items.map((item) => {
    const id = String(item.applyId || '')
    if (done.has(id)) return { ...item, status: 'done' as const, sampleQueued: result.queued.includes(id) || undefined, at, error: undefined }
    return { ...item, status: 'failed' as const, error: `OUTREACH_API:NOT_APPLIED:${failed.get(id) || ''}`.slice(0, 200), at }
  }))
  // 本地：审过的改状态，其它待审的用刚读回来的刷新
  const local = new Map(creatorHubRepo.listSamples(shop.id).filter((sample) => sample.stage === 'pending_review').map((sample) => [sample.applyId, sample]))
  const changedRows = items.map((item) => local.get(String(item.applyId))).filter((sample): sample is NonNullable<typeof sample> => Boolean(sample) && done.has(sample!.applyId))
    .map((sample) => ({ ...sample, ...SAMPLE_STAGE[action], syncedAt: at, stageSince: at }))
  const fresh = result.after.filter((row) => !done.has(row.applyId))
  if (changedRows.length || fresh.length) creatorHubRepo.upsertSamples([...changedRows, ...fresh])
  if (action === 'approve' && done.size) outreachRepo.addUsed(shop.id, 'sampleApprove', today(shop), done.size)
  const after = outreachRepo.getTask(task.id)
  if (after?.note) save(after, { note: undefined })
  sampleChanged(shop.id)
  return done.size ? 'ok' : 'failed'
}

function sampleRules(shopId: string): SampleRules {
  return cleanSampleRules(outreachRepo.shopValue<SampleRules>('sampleRules', shopId) || DEFAULT_SAMPLE_RULES)
}
function sampleNudge(shopId: string): SampleNudge {
  return cleanNudge(outreachRepo.shopValue<SampleNudge>('sampleNudge', shopId) || DEFAULT_SAMPLE_NUDGE)
}

/** 待审申请 + 规则判断（审核页、自动审核共用） */
function reviewRows(shopId?: string, override?: SampleRules, samples = creatorHubRepo.listSamples(shopId), costList = sampleCostList(shopId, samples)): SampleReviewRow[] {
  const settings = creatorHubRepo.getSettings()
  const costs = new Map(costList.map((item) => [item.id, item]))
  const blocked = new Map<string, Set<string>>()
  const levelC = new Map<string, Set<string>>()
  for (const profile of creatorHubRepo.listProfiles(shopId)) {
    if (profile.blocked) {
      const set = blocked.get(profile.shopId) || new Set<string>()
      set.add(profile.creatorId)
      blocked.set(profile.shopId, set)
    }
    // 升降级规则降到 C 的（手动定的 C 也算）：改成要人看，不自动通过
    if ((profile.levelManual || profile.level) === 'C' && (profile.levelManual || profile.levelPrev)) {
      const set = levelC.get(profile.shopId) || new Set<string>()
      set.add(profile.creatorId)
      levelC.set(profile.shopId, set)
    }
  }
  const record = new Map<string, Map<string, { posted: number; missed: number }>>()
  for (const stat of creatorStats(samples, [...costs.values()], settings, deps.now())) {
    const map = record.get(stat.shopId) || new Map<string, { posted: number; missed: number }>()
    map.set(stat.creatorId, { posted: stat.fulfilled, missed: stat.overdue })
    record.set(stat.shopId, map)
  }
  const busy = outreachRepo.busyApplies(shopId)
  const rulesByShop = new Map<string, SampleRules>()
  return samples.filter((sample) => sample.stage === 'pending_review').map((sample) => {
    let rules = rulesByShop.get(sample.shopId)
    if (!rules) { rules = override || sampleRules(sample.shopId); rulesByShop.set(sample.shopId, rules) }
    const cost = sampleCost(sample, costs)
    const judged = sampleVerdict(sample, rules, { blocked: blocked.get(sample.shopId) || new Set(), record: record.get(sample.shopId) || new Map(), cost, levelC: levelC.get(sample.shopId) })
    return { sample, verdict: judged.verdict, reasons: judged.reasons, cost, expireAt: sampleExpireAt(sample), queued: busy.get(sample.applyId) }
  }).sort((a, b) => (a.expireAt || 0) - (b.expireAt || 0))
}

function approvedToday(shopId: string) {
  return outreachRepo.usedToday(shopId, 'sampleApprove', today(shopOf(shopId)))
}

/** 今天按规则还能通过几个（正在排队通过的也占名额） */
function approveRoom(shopId: string, rules: SampleRules) {
  if (rules.dailyMax == null) return Infinity
  return Math.max(0, rules.dailyMax - approvedToday(shopId) - [...outreachRepo.busyApplies(shopId).values()].filter((action) => action === 'approve').length)
}

function startSampleTask(shop: CreatorHubShop, input: SampleReviewStartInput, auto?: OutreachTask['auto']): OutreachTaskRow {
  const pending = new Map(creatorHubRepo.listSamples(shop.id).filter((sample) => sample.stage === 'pending_review').map((sample) => [sample.applyId, sample]))
  const busy = outreachRepo.busyApplies(shop.id)
  const seen = new Set<string>()
  const picked = (Array.isArray(input.items) ? input.items : []).filter((item) => {
    const id = String(item?.applyId || '')
    if (!pending.has(id) || busy.has(id) || seen.has(id)) return false
    seen.add(id)
    return item.action === 'approve' || item.action === 'reject'
  })
  if (!picked.length) throw new Error('OUTREACH_SAMPLE_NOTHING')
  const now = deps.now()
  // 同一种操作排在一起，一批最多 5 个
  const ordered = [...picked.filter((item) => item.action === 'approve'), ...picked.filter((item) => item.action === 'reject').sort((a, b) => Number(a.reason || 1) - Number(b.reason || 1))]
  const approve = ordered.filter((item) => item.action === 'approve').length
  const task: OutreachTask = {
    id: randomUUID(),
    shopId: shop.id,
    kind: 'samples',
    name: String(input.name || '').trim().slice(0, 40) || stamp(now),
    message: '',
    status: 'running',
    auto,
    createdAt: now,
    updatedAt: now,
  }
  outreachRepo.saveTask(task)
  outreachRepo.addItems(ordered.map((item) => {
    const sample = pending.get(String(item.applyId))!
    const reason = (SAMPLE_REJECT_REASONS as readonly number[]).includes(Number(item.reason)) ? Number(item.reason) : 1
    return { id: randomUUID(), taskId: task.id, shopId: shop.id, creatorId: sample.creatorId, handle: sample.creatorHandle, nickname: sample.creatorNickname, avatar: sample.creatorAvatar, applyId: sample.applyId, sampleAction: item.action, rejectReason: item.action === 'reject' ? reason : undefined, productTitle: sample.productTitle, status: 'queued' as const, at: now }
  }))
  changed(task)
  sampleChanged(shop.id)
  wake(shop.id)
  kick()
  return row(task)
}

/** 读一遍这个店的待审（和后台自动审核开关） */
async function refreshPending(shop: CreatorHubShop) {
  const page = await deps.page(target(shop))
  try {
    const now = deps.now()
    const rows = await readPending(page, shop.id, now)
    const fresh = new Set(rows.map((row) => row.applyId))
    // 本地还是待审、平台上已经不在待审里的：被处理过了（后台审了、过期取消），等下次全量同步更新状态，先标成取消免得再审
    const gone = creatorHubRepo.listSamples(shop.id).filter((sample) => sample.stage === 'pending_review' && !fresh.has(sample.applyId) && !outreachRepo.busyApplies(shop.id).has(sample.applyId))
    creatorHubRepo.upsertSamples([...rows, ...gone.map((sample) => ({ ...sample, status: 0, stage: 'unknown' as const, syncedAt: now }))])
    platformAuto.set(shop.id, { value: await platformAutoApproval(page), at: now })
    sampleChanged(shop.id)
    return rows.filter((row) => row.status === 10).length
  } finally {
    deps.release(shop.id, page)
  }
}

/** 自动审核：按规则把符合的通过（今天的名额内），不符合的按设置拒绝或留着 */
async function autoReviewShop(shop: CreatorHubShop) {
  const rules = sampleRules(shop.id)
  if (!rules.enabled) return
  if (outreachRepo.activeTasks().some((task) => task.shopId === shop.id && task.status === 'verify')) return
  await refreshPending(shop)
  autoChecked.set(shop.id, deps.now())
  if (platformAuto.get(shop.id)?.value) return // 后台自己的自动审核开着：两边别同时审
  const rows = reviewRows(shop.id).filter((row) => !row.queued)
  let room = approveRoom(shop.id, rules)
  const items: SampleReviewStartInput['items'] = []
  for (const row of rows) {
    if (row.verdict === 'approve' && rules.onPass === 'approve' && room > 0) {
      items.push({ applyId: row.sample.applyId, action: 'approve' })
      room -= 1
    } else if (row.verdict === 'reject' && rules.onFail === 'reject') items.push({ applyId: row.sample.applyId, action: 'reject', reason: rejectReasonFor(row.reasons) })
  }
  if (items.length) startSampleTask(shop, { shopId: shop.id, items }, 'review')
}

/** 自动催视频：到货后到点了还没发视频的，按商品分批私信 */
function autoNudgeShop(shop: CreatorHubShop) {
  const nudge = sampleNudge(shop.id)
  if (!nudge.enabled) return
  sampleNudgeStart(shop, shipRows(shop.id).filter((row) => waitingVideo(row) && !row.overdue && !row.nudgeQueued && row.nextNudgeAt != null && row.nextNudgeAt <= deps.now()), nudge, 'nudge')
}

function shipRows(shopId?: string, samples = creatorHubRepo.listSamples(shopId)): SampleShipRow[] {
  const settings = creatorHubRepo.getSettings()
  const marks = new Map(outreachRepo.nudges(shopId).map((mark) => [`${mark.shopId}:${mark.applyId}`, mark]))
  const nudges = new Map<string, SampleNudge>()
  const now = deps.now()
  const queued = outreachRepo.busyNudges(shopId)
  return samples
    .filter((sample) => sample.stage === 'ready_to_ship' || sample.stage === 'shipped' || sample.stage === 'awaiting_content' || (sample.stage === 'completed' && now - sample.createdAt < 90 * DAY))
    .map((sample) => {
      let nudge = nudges.get(sample.shopId)
      if (!nudge) { nudge = sampleNudge(sample.shopId); nudges.set(sample.shopId, nudge) }
      const mark = marks.get(`${sample.shopId}:${sample.applyId}`)
      const arrived = sample.stage === 'awaiting_content' ? arrivedAt(sample, settings.logisticsBufferDays) : undefined
      const postedAt = sample.stage === 'awaiting_content' ? sample.postedAt : undefined
      const nudgeQueued = queued.has(`${sample.shopId}:${sample.applyId}`) || undefined
      return {
        sample,
        postedAt,
        shipBy: sample.stage === 'ready_to_ship' ? (sample.stageSince || sample.createdAt) + 7 * DAY : undefined,
        arrivedAt: arrived,
        deadline: !sample.fulfillmentExpireAt && (sample.stage === 'shipped' || sample.stage === 'ready_to_ship') ? undefined : sampleDeadline(sample, settings),
        nudges: mark?.count || 0,
        lastNudgeAt: mark?.lastAt,
        nudgeQueued,
        nextNudgeAt: arrived != null && !postedAt && !nudgeQueued ? nextNudgeAt(arrived, nudge, mark) : undefined,
        overdue: videoTodo(sample, settings, now) === 'overdue',
      }
    })
    .sort((a, b) => (a.shipBy ?? a.arrivedAt ?? a.sample.createdAt) - (b.shipBy ?? b.arrivedAt ?? b.sample.createdAt))
}

/** 给这些样品的达人发催视频私信：按商品（话术里的 {product}）分成几个私信任务 */
function sampleNudgeStart(shop: CreatorHubShop, rows: SampleShipRow[], nudge: SampleNudge, auto?: OutreachTask['auto'], message?: string, window?: OutreachTask['window'], texts: Record<string, string> = {}) {
  let problem: unknown
  const byRound = new Map<string, SampleShipRow[]>()
  for (const row of rows) {
    const round = message ? 0 : Math.min(1, row.nudges)
    if (!message && round === 1 && !nudge.messages[1]) continue
    const key = `${round}:${row.sample.productId}`
    const list = byRound.get(key) || []
    if (!list.some((item) => item.sample.creatorId === row.sample.creatorId)) list.push(row)
    byRound.set(key, list)
  }
  const started: OutreachTaskRow[] = []
  for (const [key, list] of byRound) {
    const round = Number(key.split(':')[0])
    const product = list[0].sample
    try {
      const task = creatorOutreachService.create({
        shopId: shop.id,
        kind: 'message',
        creators: list.map((row) => ({ creatorId: row.sample.creatorId, handle: row.sample.creatorHandle, nickname: row.sample.creatorNickname, avatar: row.sample.creatorAvatar, nudgeFor: rows.filter((item) => item.sample.creatorId === row.sample.creatorId && item.sample.productId === row.sample.productId).map((item) => item.sample.applyId) })),
        message: message || nudge.messages[round] || nudge.messages[0],
        texts: Object.fromEntries(list.flatMap((row) => (texts[row.sample.applyId] ? [[row.sample.creatorId, texts[row.sample.applyId]]] : []))),
        products: [{ productId: product.productId, title: product.productTitle, commission: product.commissionRate != null ? Math.min(80, Math.max(1, Math.round(product.commissionRate * 1000) / 10)) : 10 }],
        name: shortProductName(product.productTitle || product.productId, 40),
        window: window || NUDGE_WINDOW,
      } as OutreachStartInput)
      const fresh = outreachRepo.getTask(task.id)
      if (fresh && auto) outreachRepo.saveTask({ ...fresh, auto })
      started.push(task)
    } catch (error) {
      // 都被跳过（今天私信过、已到 5 条）就算了，下次再看
      if (String((error as Error)?.message || '').includes('OUTREACH_NOBODY_LEFT')) continue
      problem ||= error
      console.warn('[outreach] nudge failed', { shopId: shop.id, message: (error as Error)?.message })
    }
  }
  if (started.length) sampleChanged(shop.id)
  // 手动催一个都没建成、又不是「都催过了」：把真正的原因告诉人
  if (!started.length && problem && !auto) throw problem
  return started
}

async function checkSamples() {
  if (sampleBusy || !automationAllowed()) return
  sampleBusy = true
  try {
    for (const shop of deps.shops()) {
      if (!automationAllowed()) break
      try {
        await autoReviewShop(shop)
        if (automationAllowed()) autoNudgeShop(shop)
      } catch (error) {
        const message = String((error as Error)?.message || error)
        console.warn('[outreach] sample check failed', { shopId: shop.id, message: message.slice(0, 160) })
        if (message.includes('OUTREACH_VERIFY')) deps.drop(shop.id)
      }
    }
  } finally {
    sampleBusy = false
  }
}

/* ------------------------------------------------------------ 对外 */

function row(task: OutreachTask, counts = outreachRepo.counts([task.id]).get(task.id) || emptyCounts()): OutreachTaskRow {
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0)
  return { ...task, shopName: shopOf(task.shopId)?.name || '', counts, total, nextAt: nextAt.get(task.id) }
}

/** 下一次自动跟进：每个邀约里还没跟的人，最早哪天到点、那天大约几人（发之前还会再核对接没接受） */
function nextFollow(shopId: string, tasks: OutreachTask[]) {
  const now = deps.now()
  const due: number[] = []
  let sampledAt: Map<string, number> | undefined
  const messaged = new Map(outreachRepo.marks(shopId).map((mark) => [mark.creatorId, mark.messagedAt || 0]))
  for (const task of tasks) {
    const follow = task.follow
    if (task.kind !== 'invite' || !follow || task.followOff) continue
    const done = outreachRepo.itemsWith(task.id, ['done']).filter((item) => item.groupId)
    if (!done.length) continue
    if (!sampledAt) {
      sampledAt = new Map()
      for (const sample of creatorHubRepo.listSamples(shopId)) sampledAt.set(sample.creatorId, Math.max(sampledAt.get(sample.creatorId) || 0, sample.createdAt))
    }
    let before: Map<string, number> | undefined
    for (let round = 0; round < follow.days.length; round += 1) {
      const id = task.followTasks?.[round]
      const items = id ? outreachRepo.items(id) : []
      const seen = new Set(items.map((item) => item.creatorId))
      for (const item of done) {
        const last = before?.get(item.creatorId)
        if (seen.has(item.creatorId) || (round && !last) || (sampledAt.get(item.creatorId) || 0) >= item.at) continue
        if (!needsFollow({ invitedAt: item.at, accepted: false, sampled: false, messagedAt: messaged.get(item.creatorId), lastFollowAt: last })) continue
        due.push(Math.max(now, followDueAt(item.at, follow, round), last ? last + follow.days[round] * DAY : 0))
      }
      before = new Map(items.filter((item) => item.status === 'done').map((item) => [item.creatorId, item.at] as [string, number]))
      if (!before.size) break
    }
  }
  if (!due.length) return undefined
  const at = due.reduce((min, value) => Math.min(min, value), Infinity)
  const offset = regionOffset(shopOf(shopId)?.region)
  const end = shopDayStart(at, offset) + DAY
  return { at, people: due.filter((value) => value < end).length }
}

function requireShop(id: string) {
  const shop = shopOf(id)
  if (!shop) throw new Error('CREATOR_HUB_SHOP_NOT_FOUND')
  return shop
}

function requireTask(id: string) {
  const task = outreachRepo.getTask(id)
  if (!task) throw new Error('OUTREACH_TASK_NOT_FOUND')
  return task
}

function cleanCreators(list: OutreachCreator[]) {
  return (Array.isArray(list) ? list : []).map((item) => ({
    creatorId: String(item?.creatorId || '').trim(),
    handle: String(item?.handle || '').slice(0, 80),
    nickname: String(item?.nickname || '').slice(0, 80),
    avatar: item?.avatar ? String(item.avatar).slice(0, 500) : undefined,
    invitedIn90d: Boolean(item?.invitedIn90d),
    collaborated: Boolean(item?.collaborated),
    blocked: Boolean(item?.blocked),
    nudgeFor: Array.isArray(item?.nudgeFor) ? item.nudgeFor.map(String) : undefined,
    fit: item?.fit && FIT_LEVELS.includes(item.fit) ? item.fit : undefined,
  }))
}

function cleanProducts(list: OutreachProduct[] | undefined): OutreachProduct[] {
  const seen = new Set<string>()
  return (Array.isArray(list) ? list : []).flatMap((item) => {
    const productId = String(item?.productId || '').trim()
    if (!/^\d+$/.test(productId) || seen.has(productId)) return []
    seen.add(productId)
    const commission = Math.round(Number(item?.commission) * 10) / 10
    if (!Number.isFinite(commission) || commission < 1 || commission > 80) throw new Error('OUTREACH_COMMISSION_INVALID')
    const adsCommission = item?.adsCommission == null ? undefined : Math.round(Number(item.adsCommission) * 10) / 10
    if (adsCommission !== undefined && !(adsCommission >= 1 && adsCommission <= 80)) throw new Error('OUTREACH_COMMISSION_INVALID')
    return [{ productId, title: String(item?.title || '').slice(0, 200), thumb: item?.thumb ? String(item.thumb).slice(0, 500) : undefined, price: Number.isFinite(Number(item?.price)) ? Number(item.price) : undefined, currency: item?.currency ? String(item.currency).slice(0, 8) : undefined, commission, ...(adsCommission !== undefined ? { adsCommission } : {}) }]
  }).slice(0, INVITE_PRODUCT_MAX)
}

/** 能不能发要看的记录；私信几个店一起看：别的店一天内刚私信过的也跳过 */
function marksFor(shopId: string, kind: OutreachKind) {
  const marks = new Map(outreachRepo.marks(shopId).map((mark) => [mark.creatorId, mark] as [string, OutreachMark]))
  if (kind !== 'message') return marks
  const now = deps.now()
  for (const other of outreachRepo.marks()) {
    if (other.shopId === shopId || !other.messagedAt || now - other.messagedAt >= DAY) continue
    const own = marks.get(other.creatorId)
    if ((own?.messagedAt || 0) < other.messagedAt) marks.set(other.creatorId, { ...(own || { shopId, creatorId: other.creatorId, messages: 0 }), messagedAt: other.messagedAt })
  }
  return marks
}

function plan(input: OutreachPlanInput & { fill?: boolean }) {
  const shop = requireShop(input.shopId)
  const kind: OutreachKind = input.kind === 'message' ? 'message' : 'invite'
  const settings = outreachRepo.getSettings()
  const marks = marksFor(shop.id, kind)
  // 自己设的每天上限和平台额度，取小的（平台额度读不到就只看自己的）
  const platform = cachedPlatformQuota(shop.id)
  // 平台限的是建几个组，每组能装 50 人；补满不建新组，不占这个。太久以前读的不作数
  const known = platform && deps.now() - platform.at < 3_600_000 && !(input.fill && platform.invite.canInvite) ? platform : null
  const room = Math.min(leftToday(shop.id, kind, settings), platformCap(kind, known, INVITE_GROUP_MAX))
  const ahead = outreachRepo.queuedCount(shop.id, kind)
  const left = Math.max(0, room - ahead)
  // 拉黑以本店资料为准，不只信界面传来的
  const blocked = blockedIn(shop.id)
  const creators = cleanCreators(input.creators).map((creator) => ({ ...creator, blocked: creator.blocked || blocked(creator) }))
  const result = planOutreach({ kind, creators, marks, busy: outreachRepo.busyCreators(shop.id, kind), leftToday: left, spread: input.spread === true, repeat: input.repeat === true, settings, now: deps.now() })
  const perDay = capOf(kind, settings)
  return { shop, kind, settings, creators, left, platform, perDay, ...spreadDays({ count: result.ready.length, ahead, left: room, perDay }), ...result }
}

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
const shopCurrency = (shopId: string) => regionCurrency(shopOf(shopId)?.region)
const moneyPlan = (rows: Array<{ shopId: string }>) => planDisplayCurrency([...new Set(rows.map((row) => row.shopId))].map(shopCurrency))
/** 花在这位达人身上的钱 */
const spendOf = (row: LedgerRow) => row.invest
/** 近 N 天发成功的邀约；不带天数就是全部 */
const invitesWithin = (shopId?: string, days?: number) => outreachRepo.doneInvites(shopId).filter((item) => !days || item.at >= deps.now() - days * DAY)
const effects = new Map<string, { stamp: string; at: number; value: Promise<OutreachFunnel> }>()

export const creatorOutreachService = {
  /** 软件启动：上次正发着的放回队列，接着发 */
  start() {
    if (started) return
    started = true
    const requeued = outreachRepo.requeueRunning()
    if (requeued) console.log('[outreach] resumed after restart', { requeued })
    kick()
    onAutomationBack(() => { if (started) kick() })
    // 自动跟进：每 10 分钟看一次有没有到点该跟进的
    followTimer = setInterval(() => { void checkFollows() }, 10 * 60_000)
    followTimer.unref?.()
    setTimeout(() => { void checkFollows() }, 60_000).unref?.()
    // 自动审样品、自动催视频：每 30 分钟一次（没打开的店什么都不做）
    sampleTimer = setInterval(() => { void checkSamples() }, 30 * 60_000)
    sampleTimer.unref?.()
    setTimeout(() => { void checkSamples() }, 90_000).unref?.()
    // 每天早上更新一次邀约组：谁接受了，效果页才准
    groupTimer = setInterval(() => { void refreshGroups() }, 30 * 60_000)
    groupTimer.unref?.()
    setTimeout(() => { void refreshGroups() }, 4 * 60_000).unref?.()
  },
  /** 测试用：马上看一次邀约组要不要更新 */
  refreshGroupsNow: () => refreshGroups(),
  /** 测试用：马上查一次跟进 */
  checkFollowsNow: () => checkFollows(),
  subscribe(listener: Listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  getSettings: () => outreachRepo.getSettings(),
  saveSettings(input: Partial<OutreachSettings>) {
    const next = outreachRepo.saveSettings(cleanOutreachSettings(input, outreachRepo.getSettings()))
    for (const shopId of busyShops) wake(shopId)
    kick()
    return next
  },
  settingLimits: () => OUTREACH_SETTING_LIMITS,

  /** 发之前算一下：多少人能发、谁跳过、要多久 */
  plan(input: OutreachPlanInput): OutreachPlan {
    const result = plan(input)
    const known: OutreachPlan['known'] = {}
    for (const row of creatorHubRepo.poolByIds(result.creators.map((item) => `${result.shop.id}:${item.creatorId}`))) {
      const goods = praisedGoods(row.topVideos)
      if (row.medianViews || row.marketFulfillmentRate != null || goods) known[row.creatorId] = { medianViews: row.medianViews || undefined, rate: row.marketFulfillmentRate, goods }
    }
    return {
      kind: result.kind,
      shopId: result.shop.id,
      total: result.creators.length,
      ready: result.ready.length,
      skipped: result.skipped,
      skippedWho: result.skippedWho.slice(0, 200),
      known,
      leftToday: result.left,
      today: result.today,
      perDay: result.perDay,
      laterDays: result.laterDays,
      groups: result.kind === 'invite' ? groupCount(result.ready.length) : 0,
      seconds: estimateSeconds(result.kind, result.ready.length, result.settings),
      platform: result.platform || undefined,
    }
  },

  create(input: OutreachStartInput, more: Pick<OutreachTask, 'trial' | 'repeat' | 'note'> = {}): OutreachTaskRow {
    const result = plan(input)
    const { shop, kind } = result
    const message = String(input.message || '').trim()
    const problem = messageProblem(message, kind === 'invite' ? INVITE_MESSAGE_MAX : MESSAGE_MAX)
    if (problem) throw new Error(`OUTREACH_MESSAGE_${problem.toUpperCase()}`)
    const variants = (Array.isArray(input.variants) ? input.variants : []).map((item) => String(item || '').trim()).filter((item) => item && !messageProblem(item, kind === 'invite' ? INVITE_MESSAGE_MAX : MESSAGE_MAX)).slice(0, 5)
    const texts = kind === 'message' ? Object.entries(input.texts || {}).map(([id, value]) => [id, String(value || '').trim()] as const).filter(([, value]) => value) : []
    for (const [, value] of texts) {
      const bad = messageProblem(value, MESSAGE_MAX)
      if (bad) throw new Error(`OUTREACH_MESSAGE_${bad.toUpperCase()}`)
    }
    const products = cleanProducts(input.products)
    if (kind === 'invite' && !products.length) throw new Error('OUTREACH_PRODUCT_REQUIRED')
    const now = deps.now()
    const endAt = Number(input.endAt) || now + 30 * 86_400_000
    if (kind === 'invite' && endAt < now + 86_400_000) throw new Error('OUTREACH_END_TOO_SOON')
    if (!result.ready.length) throw new Error('OUTREACH_NOBODY_LEFT')
    const name = String(input.name || '').trim().slice(0, 40) || `${kind === 'invite' ? 'KLIPMILL' : 'DM'} ${new Date(now).toISOString().slice(5, 16).replace('T', ' ')}`
    const task: OutreachTask = {
      id: randomUUID(),
      shopId: shop.id,
      kind,
      name,
      message,
      variants: variants.length ? variants : undefined,
      texts: texts.length ? Object.fromEntries(texts) : undefined,
      products: products.length ? products : undefined,
      endAt: kind === 'invite' ? endAt : undefined,
      freeSample: kind === 'invite' ? input.freeSample !== false : undefined,
      sampleAutoReview: kind === 'invite' && input.freeSample !== false ? Boolean(input.sampleAutoReview) : undefined,
      follow: kind === 'invite' ? cleanFollow(input.follow) : undefined,
      window: cleanWindow(input.window),
      trial: kind === 'invite' && input.trial === true && result.ready.length > TRIAL_SIZE ? { size: TRIAL_SIZE, pass: TRIAL_PASS, state: 'sending' } : undefined,
      repeat: input.repeat === true ? {} : undefined,
      ...more,
      status: 'running',
      groups: kind === 'invite' ? [] : undefined,
      createdAt: now,
      updatedAt: now,
    }
    const readyIds = new Set(result.ready.map((item) => item.creatorId))
    const skippedIds = new Map<string, OutreachItem['skip']>()
    // 把跳过的人也记下来，任务详情里能看到为什么
    const marks = marksFor(shop.id, kind)
    const busy = outreachRepo.busyCreators(shop.id, kind)
    for (const creator of result.creators) {
      if (!/^\d+$/.test(creator.creatorId) || readyIds.has(creator.creatorId) || skippedIds.has(creator.creatorId)) continue
      const single = planOutreach({ kind, creators: [creator], marks, busy, leftToday: 1, repeat: input.repeat === true, settings: result.settings, now })
      skippedIds.set(creator.creatorId, (Object.keys(single.skipped)[0] as OutreachItem['skip']) || (result.skipped.taskMax ? 'taskMax' : 'dailyLimit'))
    }
    const items: OutreachItem[] = [
      ...result.ready.map((creator) => ({ id: randomUUID(), taskId: task.id, shopId: shop.id, creatorId: creator.creatorId, handle: creator.handle, nickname: creator.nickname, avatar: creator.avatar, nudgeFor: creator.nudgeFor?.length ? creator.nudgeFor : undefined, fit: creator.fit, status: 'queued' as const, at: now })),
      ...result.creators.filter((creator) => skippedIds.has(creator.creatorId)).map((creator) => ({ id: randomUUID(), taskId: task.id, shopId: shop.id, creatorId: creator.creatorId, handle: creator.handle, nickname: creator.nickname, avatar: creator.avatar, status: 'skipped' as const, skip: skippedIds.get(creator.creatorId), at: now })),
    ]
    outreachRepo.saveTask(task)
    outreachRepo.addItems(items)
    // 只记邀约用的那一组；私信只介绍一款，别把「上次的商品」冲掉
    if (products.length && (kind === 'invite' || !outreachRepo.lastProducts(shop.id).length)) outreachRepo.saveLastProducts(shop.id, products)
    changed(task)
    rouse(shop.id)
    return row(task)
  },

  /** 给老达人发新品：给我们出过单的人（拉黑的不列） */
  async repeatCandidates(shopId?: string): Promise<RepeatPage> {
    const { creatorSales } = await import('../tiktok-creator-hub/creatorLinks')
    const sales = await creatorSales()
    const rows = await ledgerService.rowsFor(shopId)
    await breathe()
    const lastVideo = new Map<string, number>()
    for (const video of creatorHubRepo.listVideos(shopId)) {
      const key = `${video.shopId}:${video.creatorId}`
      if (video.postedAt > (lastVideo.get(key) || 0)) lastVideo.set(key, video.postedAt)
    }
    await breathe()
    const invited = new Map<string, Set<string>>()
    const products = new Map(outreachRepo.inviteTasks(shopId, 2000).map((task) => [task.id, (task.products || []).map((item) => item.productId)]))
    for (const item of outreachRepo.doneInvites(shopId)) {
      const key = `${item.shopId}:${item.creatorId}`
      const set = invited.get(key) || new Set<string>()
      for (const id of products.get(item.taskId) || []) set.add(id)
      invited.set(key, set)
    }
    return {
      verdict: repeatVerdict(),
      rows: rows.filter((row) => !row.blocked && /^\d+$/.test(row.creatorId) && sales.get(row.key)?.orders).map((row) => ({
        key: row.key, shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, followers: row.followers,
        orders: sales.get(row.key)!.orders, kinds: sales.get(row.key)!.kinds, net: row.net, complete: !row.costMissing,
        lastVideoAt: lastVideo.get(row.key), noVideo: row.noVideo > 0, invited: [...(invited.get(row.key) || [])],
      })).sort((a, b) => b.orders - a.orders),
    }
  },

  /** 给老达人发新品：每家店一个任务；平台让不让还没试过时，全部店里只先发 1 个人 */
  async repeatStart(input: RepeatStartInput): Promise<OutreachTaskRow[]> {
    const inviteText = String(input.inviteMessage || '').trim()
    const messageText = String(input.message || '').trim()
    const bad = messageProblem(inviteText, INVITE_MESSAGE_MAX) || messageProblem(messageText, MESSAGE_MAX)
    if (bad) throw new Error(`OUTREACH_MESSAGE_${bad.toUpperCase()}`)
    const verdict = repeatVerdict()
    // 上次还没试出结果，又来一次：接着等同一个
    const testing = outreachRepo.activeTasks().find((task) => task.repeat && task.trial?.state === 'sending')?.id
    const page = await creatorOutreachService.repeatCandidates()
    const known = new Map(page.rows.map((row) => [row.key, row]))
    const jobs = (Array.isArray(input.shops) ? input.shops : []).flatMap((entry) => {
      const shop = requireShop(String(entry?.shopId || ''))
      const products = cleanProducts([entry.product])
      if (!products.length) throw new Error('OUTREACH_PRODUCT_REQUIRED')
      const people = [...new Set((entry.creatorIds || []).map(String))].flatMap((id) => { const row = known.get(`${shop.id}:${id}`); return row ? [row] : [] })
      const direct = verdict === 'no' ? people : people.filter((row) => row.invited.includes(products[0]!.productId))
      return [
        { kind: 'invite' as const, shop, products, people: people.filter((row) => !direct.includes(row)) },
        { kind: 'message' as const, shop, products, people: direct },
      ].filter((job) => job.people.length)
    })
    // 人最多的店先试：第一位不行还有下一位可以换
    jobs.sort((a, b) => Number(b.kind === 'invite') - Number(a.kind === 'invite') || b.people.length - a.people.length)
    const out: OutreachTaskRow[] = []
    let lead = verdict ? undefined : testing
    let error: unknown
    for (const job of jobs) {
      try {
        const first = !verdict && !lead && job.kind === 'invite'
        const task = creatorOutreachService.create({
          shopId: job.shop.id, kind: job.kind, name: `${stamp(deps.now())} ${shortProductName(job.products[0]!.title)}`, message: job.kind === 'invite' ? inviteText : messageText,
          products: job.products, creators: job.people.map((row) => ({ creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, fit: 'strong' as const })), spread: true, repeat: true,
        }, {
          repeat: { fallback: job.kind === 'invite' ? messageText : undefined, waitFor: lead },
          ...(first ? { trial: { size: 1, pass: 1, state: 'sending' as const } } : lead ? { note: 'waitTrial' } : {}),
        })
        if (first) lead = task.id
        out.push(task)
      } catch (reason) { error = reason }
    }
    if (!out.length) throw error || new Error('OUTREACH_NOBODY_LEFT')
    return out
  },

  /** 「今天」页：每家店今天要办的事、软件自己在做的事 */
  async today(shopId?: string): Promise<CreatorTodayShop[]> {
    const { inboxService } = await import('./inbox')
    const now = deps.now()
    const settings = outreachRepo.getSettings()
    return deps.shops().filter((shop) => !shopId || shop.id === shopId).map((shop) => {
      const dayEnd = today(shop) + DAY
      const samples = creatorHubRepo.listSamples(shop.id)
      const busy = outreachRepo.busyApplies(shop.id)
      const pending = samples.filter((sample) => sample.stage === 'pending_review' && !busy.has(sample.applyId)).map(sampleExpireAt)
      const ships = shipRows(shop.id, samples)
      const shipBy = ships.flatMap((item) => (item.shipBy ? [item.shipBy] : []))
      const toShip = ships.filter((item) => item.sample.stage === 'ready_to_ship').length
      const tasks = outreachRepo.listTasks(shop.id)
      const counts = outreachRepo.counts(tasks.map((task) => task.id))
      const left = (task: OutreachTask) => (counts.get(task.id)?.queued || 0) + (counts.get(task.id)?.running || 0)
      const sending = (['invite', 'message'] as const).flatMap((kind): TodaySending[] => {
        const queued = tasks.filter((task) => task.kind === kind && task.status === 'running').reduce((sum, task) => sum + left(task), 0)
        return queued ? [{ kind, used: outreachRepo.usedToday(shop.id, kind, today(shop)), limit: capOf(kind, settings), left: queued }] : []
      })
      const alive = pending.filter((at) => at > now)
      const inbox = inboxService.summary(shop.id)[0]
      return {
        shopId: shop.id,
        loginExpired: shop.loginState === 'expired',
        samplesKnown: Boolean(shop.stageSyncedAt?.samples || shop.lastSyncAt || samples.length),
        inboxKnown: Boolean(inbox),
        review: { count: pending.length, expiring: alive.filter((at) => at < dayEnd).length, over: pending.length - alive.length, firstAt: alive.length ? alive.reduce((min, at) => Math.min(min, at), Infinity) : undefined },
        ship: { count: toShip, firstBy: shipBy.length ? shipBy.reduce((min, at) => Math.min(min, at), Infinity) : undefined },
        reply: { count: inbox?.unreply || 0, oldestAt: inbox?.oldestWaitMs != null ? now - inbox.oldestWaitMs : undefined },
        nudge: { count: ships.filter((item) => nudgeReady(item, now)).length, tomorrow: ships.filter((item) => !nudgeReady(item, now) && nudgeReady(item, now + DAY)).length },
        // 你自己点的暂停不算停住
        stopped: tasks.filter((task) => (task.status === 'verify' || (task.status === 'paused' && task.note && task.note !== 'user')) && left(task) > 0)
          .map((task) => ({ taskId: task.id, kind: task.kind, follow: task.followOf ? true : undefined, name: task.name, note: task.status === 'verify' ? 'verify' : task.note!, left: left(task) })),
        done: outreachRepo.doneSince(shop.id, today(shop)),
        sending,
        follow: nextFollow(shop.id, tasks),
      }
    })
  },

  list(shopId?: string): OutreachTaskRow[] {
    const tasks = outreachRepo.listTasks(shopId)
    const counts = outreachRepo.counts(tasks.map((task) => task.id))
    return tasks.map((task) => row(task, counts.get(task.id) || emptyCounts()))
  },
  detail(id: string): OutreachTaskDetail {
    const task = requireTask(id)
    const items = outreachRepo.items(id)
    return { task: row(task, countItems(items)), items }
  },
  pause(id: string) {
    const task = requireTask(id)
    if (task.status === 'running' || task.status === 'verify') save(task, { status: 'paused', note: 'user' })
    wake(task.shopId)
    return row(requireTask(id))
  },
  resume(id: string) {
    const task = requireTask(id)
    rememberJobMember(jobKey(task))
    if (task.status === 'paused' || task.status === 'verify') save(task, { status: 'running', note: undefined, holdUntil: undefined, ...(task.trial?.state === 'failed' ? { trial: { ...task.trial, state: 'passed' as const } } : {}) })
    rouse(task.shopId)
    return row(requireTask(id))
  },
  stop(id: string) {
    const task = requireTask(id)
    const left = outreachRepo.itemsWith(id, ['queued'])
    outreachRepo.saveItems(left.map((item) => ({ ...item, status: 'stopped' as const })))
    if (task.status !== 'done' && task.status !== 'stopped') save(task, { status: 'stopped', note: undefined, finishedAt: deps.now() })
    // 停了邀约就不再跟进；停的是跟进任务，这次邀约的跟进也关掉
    if (task.kind === 'invite' && task.follow) {
      save(requireTask(id), { followOff: true })
      stopFollow(task)
    }
    followStopped(task)
    wake(task.shopId)
    return row(requireTask(id))
  },
  /** 开 / 关这次邀约的自动跟进；再打开时，上次停下没发的接着发 */
  setFollow(id: string, on: boolean) {
    const task = requireTask(id)
    if (task.kind !== 'invite' || !task.follow) throw new Error('OUTREACH_FOLLOW_NONE')
    save(task, { followOff: on ? undefined : true })
    if (!on) stopFollow(task)
    else {
      for (const childId of task.followTasks || []) {
        const child = childId ? outreachRepo.getTask(childId) : undefined
        const stopped = child ? outreachRepo.itemsWith(childId, ['stopped']) : []
        if (!child || !stopped.length) continue
        outreachRepo.saveItems(stopped.map((item) => ({ ...item, status: 'queued' as const })))
        save(child, { status: 'running', note: undefined, finishedAt: undefined })
      }
      rouse(task.shopId)
    }
    return row(requireTask(id))
  },
  retryFailed(id: string) {
    const task = requireTask(id)
    // 「可能已经发出去」的不重发
    const failed = outreachRepo.itemsWith(id, ['failed', 'stopped']).filter((item) => !item.error?.includes(DM_UNSURE) && !item.error?.includes(INVITE_UNSURE))
    if (!failed.length) throw new Error('OUTREACH_RETRY_NONE')
    outreachRepo.saveItems(failed.map((item) => ({ ...item, status: 'queued' as const, error: undefined })))
    rememberJobMember(jobKey(task))
    // 试发没过关的，重发完再核对一次
    save(task, { status: 'running', note: undefined, finishedAt: undefined, holdUntil: undefined, ...(task.trial?.state === 'failed' ? { trial: { ...task.trial, state: 'sending' as const } } : {}) })
    rouse(task.shopId)
    return row(requireTask(id))
  },
  remove(id: string) {
    const task = requireTask(id)
    if ((task.status === 'running' && busyShops.has(task.shopId)) || outreachRepo.itemsWith(id, ['running']).length) throw new Error('OUTREACH_TASK_RUNNING')
    if (task.kind === 'invite') stopFollow(task)
    followStopped(task)
    outreachRepo.removeTask(id)
    changed(task)
    return { ok: true as const }
  },

  /** 用户在后台窗口拖完滑块，点「继续」 */
  verified(shopId: string) {
    for (const task of outreachRepo.activeTasks().filter((item) => item.shopId === shopId && item.status === 'verify')) save(task, { status: 'running', note: undefined })
    kick()
    return { ok: true as const }
  },
  /** 打开这个店的后台让用户自己拖滑块 */
  async openVerify(shopId: string) {
    const shop = requireShop(shopId)
    return openBackend(target(shop), 'affiliate/creator')
  },
  /** 在后台窗口打开和这个达人的聊天（看回复） */
  async openChat(payload: { shopId: string; creatorId: string }) {
    const shop = requireShop(payload.shopId)
    const creatorId = String(payload.creatorId || '')
    if (!/^\d+$/.test(creatorId)) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    return openBackend(target(shop), `affiliate/creator/detail?cid=${creatorId}`)
  },

  marks(shopId?: string) {
    return outreachRepo.marks(shopId)
  },
  lastProducts(shopId: string) {
    return outreachRepo.lastProducts(requireShop(shopId).id)
  },

  /** 发出去的私信和邀约，按达人归到一起（「消息」页左边的列表） */
  conversations(shopId?: string): OutreachConversation[] {
    const tasks = outreachRepo.listTasks(shopId, 500)
    const byCreator = new Map<string, { shopId: string; shopName: string; creatorId: string; handle: string; nickname: string; avatar?: string; lastAt: number; invitedAt?: number; messages: Array<{ at: number; text: string; taskName: string }> }>()
    for (const task of tasks) {
      if (task.kind === 'groups') continue
      for (const item of outreachRepo.itemsWith(task.id, ['done'])) {
        const key = `${item.shopId}:${item.creatorId}`
        const entry = byCreator.get(key) || { shopId: item.shopId, shopName: shopOf(item.shopId)?.name || '', creatorId: item.creatorId, handle: item.handle, nickname: item.nickname, avatar: item.avatar, lastAt: 0, messages: [] }
        entry.lastAt = Math.max(entry.lastAt, item.at)
        if (task.kind === 'invite') entry.invitedAt = Math.max(entry.invitedAt || 0, item.at)
        else entry.messages.push({ at: item.at, text: item.text || '', taskName: task.name })
        byCreator.set(key, entry)
      }
    }
    return [...byCreator.values()].map((entry) => ({ ...entry, messages: entry.messages.sort((a, b) => a.at - b.at) })).sort((a, b) => b.lastAt - a.lastAt).slice(0, 1000)
  },

  /** 邀约之后：多少人申请了样品、发了视频、出了单 */
  async funnel(shopId?: string, orders?: CreatorHubOrder[], days?: number): Promise<OutreachFunnel> {
    // 整店订单分段读，中间让出，不卡界面
    const sales = orders || await creatorHubRepo.readOrders(shopId)
    const invites = invitesWithin(shopId, days)
    const firstInvite = new Map<string, number>()
    for (const item of invites) {
      const key = `${item.shopId}:${item.creatorId}`
      firstInvite.set(key, Math.min(firstInvite.get(key) ?? Infinity, item.at))
    }
    const after = (shop: string, creatorId: string, at: number) => {
      const from = firstInvite.get(`${shop}:${creatorId}`)
      return from != null && at >= from
    }
    const sampled = new Set<string>()
    const shipped = new Set<string>()
    const posted = new Set<string>()
    const sold = new Map<string, number>()
    await breathe()
    for (const sample of creatorHubRepo.listSamples(shopId)) {
      if (!after(sample.shopId, sample.creatorId, sample.createdAt)) continue
      sampled.add(`${sample.shopId}:${sample.creatorId}`)
      if (isShipped(sample)) shipped.add(`${sample.shopId}:${sample.creatorId}`)
    }
    // 有回应：在平台上接受了邀约，或者申请了样品
    const accepts = outreachRepo.accepts(shopId)
    const responded = new Set(sampled)
    for (const item of invites) if (item.groupId && accepts.has(`${item.shopId}:${item.groupId}:${looseId(item.creatorId)}`)) responded.add(`${item.shopId}:${item.creatorId}`)
    await breathe()
    for (const video of creatorHubRepo.listVideos(shopId)) if (after(video.shopId, video.creatorId, video.postedAt)) posted.add(`${video.shopId}:${video.creatorId}`)
    await breathe()
    for (const order of sales) {
      const key = `${order.shopId}:${order.creatorId}`
      // 取消、退掉的不算出单
      const kept = keptRatio(order)
      if (kept > 0 && after(order.shopId, order.creatorId, order.createdAt)) sold.set(key, (sold.get(key) || 0) + order.amount * kept)
    }
    const tasks = outreachRepo.inviteTasks(shopId, 100)
    const byTask = new Map<string, string[]>()
    for (const item of invites) byTask.set(item.taskId, [...(byTask.get(item.taskId) || []), `${item.shopId}:${item.creatorId}`])
    const money = moneyPlan(invites)
    const now = deps.now()
    const both = (keys: Iterable<string>, a: Set<string>, b: { has(key: string): boolean }) => [...keys].filter((key) => a.has(key) && b.has(key)).length
    const strong = new Map<string, { judged: number; strong: number }>()
    const fit = new Map<FitLevel, { invited: Set<string>; responded: Set<string> }>()
    const repeats = new Set(tasks.filter((task) => task.repeat).map((task) => task.id))
    for (const item of invites) {
      if (!item.fit) continue
      const share = strong.get(item.taskId) || { judged: 0, strong: 0 }
      share.judged += 1
      if (item.fit === 'strong') share.strong += 1
      strong.set(item.taskId, share)
      // 老达人本来就熟，不拿来比选人准不准
      if (repeats.has(item.taskId)) continue
      const key = `${item.shopId}:${item.creatorId}`
      const row = fit.get(item.fit) || { invited: new Set<string>(), responded: new Set<string>() }
      row.invited.add(key)
      if (responded.has(key)) row.responded.add(key)
      fit.set(item.fit, row)
    }
    const batches = tasks.filter((task) => byTask.has(task.id)).map((task): OutreachBatchEffect => {
      const keys = byTask.get(task.id) || []
      const share = strong.get(task.id)
      const numbers = {
        invited: keys.length,
        responded: keys.filter((key) => responded.has(key)).length,
        shipped: keys.filter((key) => shipped.has(key)).length,
        shippedPosted: both(keys, shipped, posted),
        posted: keys.filter((key) => posted.has(key)).length,
        postedSold: both(keys, posted, sold),
      }
      return {
        ...numbers,
        taskId: task.id,
        name: task.name,
        shopName: shopOf(task.shopId)?.name || '',
        at: task.createdAt,
        commission: task.products?.length ? Math.max(...task.products.map((item) => item.commission)) : undefined,
        sampled: keys.filter((key) => sampled.has(key)).length,
        sold: keys.filter((key) => sold.has(key)).length,
        gmv: keys.reduce((sum, key) => sum + (sold.get(key) || 0), 0),
        stage: effectStage([{ ...numbers, at: task.createdAt }], now),
        strongShare: share ? share.strong / share.judged : undefined,
      }
    })
    const synced = [...new Set(invites.map((item) => item.shopId))].map((id) => outreachRepo.groupMeta(id)?.at || 0)
    return {
      invited: invites.length,
      creators: firstInvite.size,
      sampled: sampled.size,
      responded: responded.size,
      shipped: shipped.size,
      shippedPosted: both(shipped, shipped, posted),
      postedSold: both(posted, posted, sold),
      stage: effectStage(batches, now),
      fit: FIT_LEVELS.flatMap((level) => { const row = fit.get(level); return row ? [{ level, invited: row.invited.size, responded: row.responded.size }] : [] }),
      groupsAt: synced.length ? Math.min(...synced) || undefined : undefined,
      posted: posted.size,
      sold: sold.size,
      // 几个店币种不一样时换成人民币再加
      gmv: [...sold].reduce((sum, [key, value]) => sum + value * money.factor(shopCurrency(key.slice(0, key.indexOf(':')))), 0),
      currency: money.currency || undefined,
      batches,
    }
  },

  /** 第五期「效果」：数据没变就给上次算好的；同时点几次只算一遍 */
  effect(shopId?: string, daysInput?: number): Promise<OutreachFunnel> {
    const days = Number(daysInput) > 0 ? Math.min(730, Math.round(Number(daysInput))) : undefined
    const key = `${shopId || ''}|${days || ''}`
    let costs = ''
    try { costs = readUnitCosts().version } catch { /* 进价读不到就只看达人库变没变 */ }
    const stamp = `${creatorHubRepo.changeStamp()}|${outreachRepo.inviteStamp()}|${outreachRepo.acceptStamp()}|${costs}`
    const old = effects.get(key)
    // 结算单和广告花费也会变、日子也在往前走：最多用 10 分钟
    if (old && old.stamp === stamp && Date.now() - old.at < 10 * 60_000) return old.value
    const entry = { stamp, at: Date.now(), value: creatorOutreachService.computeEffect(shopId, days) }
    effects.set(key, entry)
    entry.value.catch(() => { if (effects.get(key) === entry) effects.delete(key) })
    return entry.value
  },

  /** 每次邀约算到利润，再比较话术 / 佣金 / 商品 */
  async computeEffect(shopId?: string, days?: number): Promise<OutreachFunnel> {
    const orders = await creatorHubRepo.readOrders(shopId)
    const base = await creatorOutreachService.funnel(shopId, orders, days)
    await breathe()
    const tasks = new Map(outreachRepo.inviteTasks(shopId, 100).map((task) => [task.id, task]))
    const invites = invitesWithin(shopId, days)
    const byTask = new Map<string, string[]>()
    for (const item of invites) byTask.set(item.taskId, [...(byTask.get(item.taskId) || []), `${item.shopId}:${item.creatorId}`])
    const ledger = new Map((await ledgerService.rowsFor(shopId)).map((row) => [row.key, row]))
    const money = moneyPlan(invites)
    const snippet = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 40)
    for (const batch of base.batches) {
      const task = tasks.get(batch.taskId)
      const rows = (byTask.get(batch.taskId) || []).map((key) => ledger.get(key)).filter(Boolean) as LedgerRow[]
      batch.shopId = task?.shopId
      batch.message = task ? snippet(task.message) : undefined
      batch.products = task?.products?.map((item) => ({ productId: item.productId, title: item.title, thumb: item.thumb }))
      batch.groups = task?.groups?.length
      batch.sampleCost = rows.reduce((sum, row) => sum + row.sampleCost, 0)
      batch.commissionPaid = rows.reduce((sum, row) => sum + row.commission, 0)
      // 总投入：样品 + 佣金 + 广告；每投入 1 块收回几块。有一位成本没填全就不给倍数
      batch.spend = rows.reduce((sum, row) => sum + spendOf(row), 0)
      batch.net = rows.reduce((sum, row) => sum + row.net, 0)
      batch.costMissing = rows.some((row) => row.costMissing)
      batch.roi = batch.spend > 0 && !batch.costMissing ? (batch.net + batch.spend) / batch.spend : undefined
    }
    // 话术：同一段开头的邀约合在一起比有回应的多少
    const messages = new Map<string, { text: string; invited: number; responded: number }>()
    const commissions = new Map<number, { commission: number; invited: number; sampled: number; net: number; cost: number; missing: boolean }>()
    for (const batch of base.batches) {
      if (batch.message && !tasks.get(batch.taskId)?.repeat) {
        const entry = messages.get(batch.message) || { text: batch.message, invited: 0, responded: 0 }
        entry.invited += batch.invited
        entry.responded += batch.responded
        messages.set(batch.message, entry)
      }
      if (batch.commission != null) {
        const entry = commissions.get(batch.commission) || { commission: batch.commission, invited: 0, sampled: 0, net: 0, cost: 0, missing: false }
        entry.invited += batch.invited
        entry.sampled += batch.sampled
        const factor = money.factor(shopCurrency(batch.shopId || ''))
        entry.net += (batch.net || 0) * factor
        entry.cost += (batch.spend || 0) * factor
        entry.missing ||= Boolean(batch.costMissing)
        commissions.set(batch.commission, entry)
      }
    }
    // 商品：被邀约的人里，拿到这个商品样品的有几个、后来卖出了这个商品的有几个
    const invited = new Set(invites.map((item) => `${item.shopId}:${item.creatorId}`))
    const shipped = new Map<string, { title: string; who: Set<string> }>()
    await breathe()
    for (const sample of creatorHubRepo.listSamples(shopId)) {
      const key = `${sample.shopId}:${sample.creatorId}`
      if (!invited.has(key) || !isShipped(sample)) continue
      const entry = shipped.get(sample.productId) || { title: sample.productTitle, who: new Set<string>() }
      entry.who.add(key)
      shipped.set(sample.productId, entry)
    }
    const soldBy = new Map<string, Set<string>>()
    await breathe()
    for (const order of orders) if (order.productId && !isDeadOrder(order)) {
      const set = soldBy.get(order.productId) || new Set<string>()
      set.add(`${order.shopId}:${order.creatorId}`)
      soldBy.set(order.productId, set)
    }
    base.compare = {
      messages: [...messages.values()].filter((item) => item.invited >= 10).map((item) => ({ ...item, rate: item.responded / item.invited })).sort((a, b) => b.rate - a.rate).slice(0, 3),
      commissions: [...commissions.values()].filter((item) => item.invited >= 10).map((item) => ({ commission: item.commission, invited: item.invited, sampled: item.sampled, rate: item.sampled / item.invited, roi: item.cost > 0 && !item.missing ? (item.net + item.cost) / item.cost : undefined })).sort((a, b) => a.commission - b.commission).slice(0, 4),
      products: [...shipped.entries()].filter(([, item]) => item.who.size >= 3).map(([productId, item]) => {
        const sold = [...item.who].filter((key) => soldBy.get(productId)?.has(key)).length
        return { productId, title: item.title, shipped: item.who.size, sold, rate: sold / item.who.size }
      }).sort((a, b) => b.rate - a.rate || b.shipped - a.shipped),
    }
    return base
  },

  /** 店里在卖的商品（选邀约商品用），按卖得多的排 */
  async products(payload: { shopId: string; q?: string }): Promise<OutreachProductList> {
    const shop = requireShop(payload.shopId)
    const { storeProductsRepo } = await import('../store-products/repo')
    const page = storeProductsRepo.query({ shopKey: shop.id, filter: 'live', q: String(payload.q || '').trim() || undefined, sort: 'sold', limit: 60 }, [shop.id])
    const adsCommission = await deps.presetAdsCommission()
    return {
      total: page.total,
      rows: page.rows.map((item) => ({ productId: item.productId, title: item.title, thumb: item.image?.thumb, price: item.priceMin, currency: item.currency, stock: item.stock, sold: item.sold })),
      // 广告佣金一律先带出预设的数，发之前还能改
      last: outreachRepo.lastProducts(shop.id).map((item) => ({ ...item, adsCommission })),
      adsCommission,
    }
  },

  /** 让 AI 把一段话改写成几种说法（轮流发，别每个人收到一模一样的） */
  async rewrite(payload: { text: string; kind: OutreachKind; count?: number }) {
    const text = String(payload.text || '').trim().slice(0, 2000)
    if (!text) throw new Error('OUTREACH_MESSAGE_EMPTY')
    const count = Math.min(5, Math.max(1, Math.round(Number(payload.count) || 5)))
    const max = payload.kind === 'message' ? MESSAGE_MAX : INVITE_MESSAGE_MAX
    const { generateChatCompletion } = await import('../clone/unifiedChat')
    const { cloneRepo } = await import('../clone/repo')
    const system = 'You rewrite short outreach messages from a TikTok Shop seller to creators. Keep the same language as the original, the same meaning, tone and all {placeholders} exactly as written (e.g. {name}, {shop}, {product}, {commission}). Never add links, phone numbers, emails or prices that are not in the original. Reply with a JSON array of strings only.'
    const prompt = `Write ${count} different natural versions (each under ${max} characters) of this message:\n\n${text}`
    const result = await generateChatCompletion({ credentials: await cloneRepo.getCredentials(), system, prompt, timeoutMs: 60_000 })
    const raw = String(result.content || '')
    let list: unknown = []
    try { list = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)) } catch { list = [] }
    const variants = (Array.isArray(list) ? list : []).map((item) => String(item || '').trim()).filter((item) => item && item !== text && !messageProblem(item, max)).slice(0, count)
    if (!variants.length) throw new Error('OUTREACH_REWRITE_FAILED')
    return variants
  },

  /** 要发的话是什么意思：译成中文给你看，不发出去 */
  async chinese(payload: { text: string }) {
    const text = String(payload.text || '').trim().slice(0, 2000)
    if (!text) throw new Error('OUTREACH_MESSAGE_EMPTY')
    const { generateChatCompletion } = await import('../clone/unifiedChat')
    const { cloneRepo } = await import('../clone/repo')
    const system = 'Translate the message into simplified Chinese. Keep all {placeholders} exactly as written, keep emojis and numbers. Reply with the translation only.'
    const result = await generateChatCompletion({ credentials: await cloneRepo.getCredentials(), system, prompt: text, timeoutMs: 60_000 })
    const value = String(result.content || '').trim()
    if (!value) throw new Error('OUTREACH_REWRITE_FAILED')
    return value
  },

  /* ---------- 第二期：邀约组 ---------- */

  groupsSummary(shopId: string): OutreachGroupSummary {
    const shop = requireShop(shopId)
    const now = deps.now()
    const rows = groupsOf(shop.id)
    const counts: Record<OutreachGroupTab, number> = { ongoing: 0, ending: 0, ended: 0 }
    let stale = 0
    let notFull = 0
    const week = { invited: 0, accepted: 0 }
    for (const group of rows) {
      counts[groupTab(group, now)] += 1
      if (isStaleGroup(group, now)) stale += 1
      if (group.status === 'ongoing' && group.creators < INVITE_GROUP_MAX) notFull += 1
      if (group.startAt && now - group.startAt <= 7 * DAY) { week.invited += group.creators; week.accepted += group.accepted }
    }
    const meta = outreachRepo.groupMeta(shop.id)
    if (meta) counts.ended = Math.max(counts.ended, meta.endedTotal)
    return { shopId: shop.id, syncedAt: meta?.at, counts, stale, notFull, ongoingLimit: GROUP_ONGOING_LIMIT, week, quota: cachedPlatformQuota(shop.id), syncing: syncing.has(shop.id), error: syncErrors.get(shop.id) }
  },

  groupsList(query: OutreachGroupQuery): OutreachGroupPage {
    const shop = requireShop(query.shopId)
    const now = deps.now()
    const q = String(query.q || '').trim().toLowerCase()
    const tab: OutreachGroupTab = query.tab === 'ending' || query.tab === 'ended' ? query.tab : 'ongoing'
    const rows = groupsOf(shop.id).filter((group) => {
      const at = groupTab(group, now)
      if (tab === 'ongoing' ? at === 'ended' : at !== tab) return false
      if (query.source === 'ours' && !group.ours) return false
      if (query.source === 'backend' && group.ours) return false
      if (query.acceptedOnly && !group.accepted) return false
      if (query.notFull && group.creators >= INVITE_GROUP_MAX) return false
      if (q && !group.name.toLowerCase().includes(q) && !group.id.includes(q) && !group.products.some((product) => product.productId.includes(q))) return false
      return true
    })
    const pageSize = Math.min(200, Math.max(10, Math.round(Number(query.pageSize) || 50)))
    const pages = Math.max(1, Math.ceil(rows.length / pageSize))
    const page = Math.min(pages, Math.max(1, Math.round(Number(query.page) || 1)))
    return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total: rows.length, page, pageSize }
  },

  /** 从平台同步这个店的邀约组（后台跑，好了推送） */
  groupsSync(shopId: string) {
    const shop = requireShop(shopId)
    if (syncing.has(shop.id)) return this.groupsSummary(shop.id)
    void syncGroups(shop)
    return this.groupsSummary(shop.id)
  },

  groupsPreview(input: OutreachGroupOpInput): OutreachGroupPreview {
    const shop = requireShop(input.shopId)
    const now = deps.now()
    const groups = resolveScope(shop.id, input.scope)
    const options = input.op === 'clean' ? cleanOpOptions('clean', input.options) : {}
    let creators = 0
    let accepted = 0
    let remove = 0
    let endGroups = 0
    for (const group of groups) {
      creators += group.creators
      accepted += group.accepted
      if (input.op === 'clean') {
        if (group.startAt && now - group.startAt < (options.minDays || 0) * DAY) continue
        remove += Math.max(0, group.creators - group.accepted)
        if (options.strategy === 'cleanEnd' && !group.accepted && group.creators) endGroups += 1
      }
      if (input.op === 'end') endGroups += 1
    }
    return { groups: groups.length, creators, accepted, remove, endGroups, seconds: Math.round(groups.length * (input.op === 'clean' ? 9 : 6)) }
  },

  groupsStart(input: OutreachGroupOpInput & { name?: string }): OutreachTaskRow {
    const shop = requireShop(input.shopId)
    const op = (['clean', 'end', 'products', 'renew'] as const).find((item) => item === input.op)
    if (!op) throw new Error('OUTREACH_GROUP_OP_INVALID')
    const options = cleanOpOptions(op, input.options)
    const groups = resolveScope(shop.id, input.scope)
    if (!groups.length) throw new Error('OUTREACH_GROUP_NONE')
    const now = deps.now()
    const task: OutreachTask = {
      id: randomUUID(),
      shopId: shop.id,
      kind: 'groups',
      name: String(input.name || '').trim().slice(0, 40) || `${op} · ${groups.length}`,
      message: '',
      op,
      opOptions: options,
      status: 'running',
      createdAt: now,
      updatedAt: now,
    }
    outreachRepo.saveTask(task)
    outreachRepo.addItems(groups.map((group) => ({ id: randomUUID(), taskId: task.id, shopId: shop.id, creatorId: group.id, groupId: group.id, handle: group.name, nickname: '', status: 'queued' as const, at: now })))
    changed(task)
    rouse(shop.id)
    return row(task)
  },

  /** 补满：这些组还能放几个人，选来的人里能发几个 */
  fillPlan(input: OutreachFillInput): OutreachFillPlan {
    const shop = requireShop(input.shopId)
    const ids = new Set((input.groupIds || []).map(String))
    const groups = groupsOf(shop.id).filter((group) => group.status === 'ongoing' && group.creators < INVITE_GROUP_MAX && (!ids.size || ids.has(group.id)))
    const room = groups.reduce((sum, group) => sum + (INVITE_GROUP_MAX - group.creators), 0)
    const result = plan({ shopId: shop.id, kind: 'invite', creators: input.creators || [], fill: true })
    // 组里空位比今天上限还紧的时候，多出来的人算「组里放不下」而不是「超出今天上限」
    const skipped = { ...result.skipped }
    const daily = skipped.dailyLimit || 0
    const candidates = result.ready.length + daily
    const fits = Math.min(room, candidates)
    const ready = Math.min(fits, result.ready.length)
    if (fits - ready > 0) skipped.dailyLimit = fits - ready
    else delete skipped.dailyLimit
    if (candidates > fits) skipped.groupFull = candidates - fits
    return { groups: groups.map((group) => ({ id: group.id, name: group.name, room: INVITE_GROUP_MAX - group.creators })), room, ready, skipped }
  },

  fillStart(input: OutreachFillInput & { name?: string }): OutreachTaskRow {
    const shop = requireShop(input.shopId)
    const fill = this.fillPlan(input)
    if (!fill.groups.length) throw new Error('OUTREACH_GROUP_NONE')
    const result = plan({ shopId: shop.id, kind: 'invite', creators: input.creators || [], fill: true })
    const ready = result.ready.slice(0, fill.room)
    if (!ready.length) throw new Error('OUTREACH_NOBODY_LEFT')
    const now = deps.now()
    const task: OutreachTask = {
      id: randomUUID(),
      shopId: shop.id,
      kind: 'invite',
      name: String(input.name || '').trim().slice(0, 40) || `fill · ${fill.groups.length}`,
      message: '',
      fill: true,
      groups: fill.groups.map((group) => ({ id: group.id, name: group.name, count: INVITE_GROUP_MAX - group.room })),
      status: 'running',
      createdAt: now,
      updatedAt: now,
    }
    outreachRepo.saveTask(task)
    outreachRepo.addItems(ready.map((creator) => ({ id: randomUUID(), taskId: task.id, shopId: shop.id, creatorId: creator.creatorId, handle: creator.handle, nickname: creator.nickname, avatar: creator.avatar, status: 'queued' as const, at: now })))
    changed(task)
    rouse(shop.id)
    return row(task)
  },

  /* ---------------- 样品（第三期） */

  /** 审核页：待审申请、建议、待办数字 */
  samplesReview(shopId?: string): SampleReviewPage {
    // 几处都要看全部样品：只读一遍
    const samples = creatorHubRepo.listSamples(shopId)
    const costList = sampleCostList(shopId, samples)
    const rows = reviewRows(shopId, undefined, samples, costList)
    const now = deps.now()
    const counts = { pending: rows.length, approve: 0, reject: 0, review: 0, expiring: 0 }
    for (const row of rows) {
      counts[row.verdict] += 1
      if (row.expireAt && row.expireAt > now && row.expireAt - now < SAMPLE_EXPIRING_MS) counts.expiring += 1
    }
    const ship = shipRows(shopId, samples)
    const toShip = ship.filter((row) => row.sample.stage === 'ready_to_ship')
    const awaiting = ship.filter((row) => waitingVideo(row) && !row.overdue)
    const missing = missingCostProducts(samples, new Map(costList.map((item) => [item.id, item])))
    return {
      rows,
      counts,
      todo: {
        pending: rows.length,
        expiring: counts.expiring,
        toShip: toShip.length,
        toShipFirst: toShip.length ? Math.min(...toShip.map((row) => row.shipBy || Infinity)) : undefined,
        awaiting: awaiting.length,
        awaitingLate: awaiting.filter((row) => row.arrivedAt != null && now - row.arrivedAt > 7 * DAY).length,
        overdue: ship.filter((row) => row.overdue).length,
        missingCost: missing.size,
      },
      approvedToday: shopId ? approvedToday(shopId) : 0,
      rules: shopId ? sampleRules(shopId) : undefined,
      autoCheckedAt: shopId ? autoChecked.get(shopId) : undefined,
      platformAuto: shopId ? platformAuto.get(shopId)?.value : undefined,
    }
  },
  samplesRules(shopId: string) {
    return sampleRules(requireShop(shopId).id)
  },
  saveSamplesRules(shopId: string, input: Partial<SampleRules>) {
    const shop = requireShop(shopId)
    const rules = cleanSampleRules(input, sampleRules(shop.id))
    outreachRepo.saveShopValue('sampleRules', shop.id, rules)
    sampleChanged(shop.id)
    // 刚打开：一分钟后先审一次
    if (rules.enabled) setTimeout(() => { void checkSamples() }, 60_000).unref?.()
    return rules
  },
  /** 按某套规则（还没保存）现在的待审会怎样 */
  samplesRulesPreview(shopId: string, input: Partial<SampleRules>) {
    const shop = requireShop(shopId)
    const rules = cleanSampleRules({ ...input, enabled: true }, sampleRules(shop.id))
    const rows = reviewRows(shop.id, rules).filter((row) => !row.queued)
    let room = approveRoom(shop.id, rules)
    const result = { approve: 0, reject: 0, keep: 0, reasons: {} as Record<string, number> }
    for (const row of rows) {
      if (row.verdict === 'approve' && rules.onPass === 'approve' && room > 0) { result.approve += 1; room -= 1; continue }
      if (row.verdict === 'reject' && rules.onFail === 'reject') result.reject += 1
      else result.keep += 1
      const code = row.verdict === 'approve' ? (rules.onPass === 'suggest' ? 'suggest' : 'dailyMax') : row.reasons[0]?.code
      if (code) result.reasons[code] = (result.reasons[code] || 0) + 1
    }
    return result
  },
  /** 审核（通过 / 拒绝）：建一个后台任务，一批最多 5 个 */
  samplesStart(input: SampleReviewStartInput): OutreachTaskRow {
    const shop = requireShop(input.shopId)
    return startSampleTask(shop, input)
  },
  /** 马上读一遍这个店的待审 */
  async samplesRefresh(shopId: string) {
    const shop = requireShop(shopId)
    return { pending: await refreshPending(shop) }
  },
  /** 测试用：马上跑一次自动审核 + 自动催 */
  checkSamplesNow: () => checkSamples(),

  /** 发货与催视频页 */
  samplesShip(shopId?: string): SampleShipPage {
    const rows = shipRows(shopId)
    const counts = { toShip: 0, shipped: 0, awaiting: 0, posted: 0, overdue: 0 }
    for (const row of rows) {
      if (row.overdue) counts.overdue += 1
      else if (row.sample.stage === 'ready_to_ship') counts.toShip += 1
      else if (row.sample.stage === 'shipped') counts.shipped += 1
      else if (waitingVideo(row)) counts.awaiting += 1
      else if (row.postedAt || row.sample.stage === 'completed') counts.posted += 1
    }
    return { rows, counts, nudge: shopId ? sampleNudge(shopId) : undefined }
  },
  saveSamplesNudge(shopId: string, input: Partial<SampleNudge>) {
    const shop = requireShop(shopId)
    const nudge = cleanNudge(input, sampleNudge(shop.id))
    outreachRepo.saveShopValue('sampleNudge', shop.id, nudge)
    sampleChanged(shop.id)
    if (nudge.enabled) setTimeout(() => { void checkSamples() }, 60_000).unref?.()
    return nudge
  },
  /** 手动催：选中的样品，发一条（默认用催视频第一句）；texts 按申请编号各写各的 */
  samplesNudge(input: { shopId: string; applyIds: string[]; message?: string; texts?: Record<string, string>; window?: OutreachTask['window'] }) {
    const shop = requireShop(input.shopId)
    const ids = new Set((input.applyIds || []).map(String))
    const rows = shipRows(shop.id).filter((row) => ids.has(row.sample.applyId) && !row.postedAt && !row.nudgeQueued)
    if (!rows.length) throw new Error('OUTREACH_SAMPLE_NOTHING')
    const message = String(input.message || '').trim()
    if (message) {
      const problem = messageProblem(message, MESSAGE_MAX)
      if (problem) throw new Error(`OUTREACH_MESSAGE_${problem.toUpperCase()}`)
    }
    const tasks = sampleNudgeStart(shop, rows, sampleNudge(shop.id), undefined, message || sampleNudge(shop.id).messages[0], input.window, input.texts)
    if (!tasks.length) throw new Error('OUTREACH_NOBODY_LEFT')
    return tasks
  },

  /** 样品效果：每个达人一笔账 */
  async samplesEffect(shopId?: string): Promise<SampleEffectPage> {
    // 赚没赚用「达人投入和回报」同一本账，两边数字一样
    const { creatorMoneyService } = await import('../tiktok-creator-hub/moneyReport')
    const [crm, money] = await Promise.all([creatorHubService.listCrm(shopId), creatorMoneyService.map({ shopId, days: 90 })])
    return buildSampleEffect(crm, money.rows)
  },

  /** 关软件前：页面都关掉（排队的下次接着发） */
  shutdown() {
    if (followTimer) clearInterval(followTimer)
    if (sampleTimer) clearInterval(sampleTimer)
    if (groupTimer) clearInterval(groupTimer)
    outreachPages.closeAll()
    void import('./inbox').then((mod) => mod.inboxService.stop()).catch(() => undefined)
  },
}
