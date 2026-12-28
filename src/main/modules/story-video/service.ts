import { isLocalizeLanguage } from '../../../shared/localize'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { STORY_REF, isStoryGenre, storyBusy, storyCanGoOn, storySeriesId, storyTake, type StoryCheck, type StoryCreateInput, type StoryHeard, type StoryImage, type StoryJob, type StoryLine, type StoryLineEdit, type StoryTake, type StoryVideoApi } from '../../../shared/storyVideo'
import { getAppPaths } from '../../lib/paths'
import { mayStartJob, onAutomationBack } from '../../lib/teamGate'
import { rememberJobMember, withJobMember } from '../../lib/teamMember'
import { isBadKey, isLinkGone, isLinkGoneError, isMaybePaid, isRefusal, neverConnected } from '../clone/paidTask'
import { withSpendOwner } from '../clone/spendLog'
import { memoryLow } from '../ffmpeg/pool'
import { Lane } from '../viral-shoot/lane'
import { newHidden, storyJobStore, type StoryBefore, type StoryRecord } from './jobStore'
import type { StoryBrief, StoryEngine, StoryLast, StoryVerdict } from './types'

/** 一次最多做几条、每张图最多花钱画几次、每个镜头自动最多买几条 */
const PARALLEL = 2
const IMAGE_TRIES = 3
const TAKES_PER_ROUND = 2
/** 没花钱的失败：等一等再交，不占次数 */
const FREE_WAITS_SEC = [5, 20, 60]
const CHECK_WAITS_SEC = [0, 10, 40]
/** 余额、密钥的问题再试也没用：整条马上停 */
const FATAL = /HTTP 40[12]\b|密钥|余额|点数不足|点数不够|unauthori[sz]ed|api key|insufficient.*(credit|balance|point)/i
/** 出图超时、下载不到：平台可能已经扣了钱，占一次次数 */
const IMAGE_MAYBE_PAID = /超时|timeout|timed out|terminated|太久没回应|出图下载失败/i
const AGAIN = '点「再做一次」'

type Deps = {
  /** 成片语言，例如 vi */
  language: () => Promise<string>
  /** 成片要换掉之前：没发的排期撤下、审核退回待审；正在发的抛错 */
  redoGuard: (ref: string) => Promise<void>
  /** 审核收件箱里也记成通过 */
  approveInbox: (ref: string) => Promise<void>
  /** 还没发完的发布任务用着的视频；发失败的还能再提交，也算 */
  publishing: (ref: string, dir: string) => Promise<string[]>
  memoryLow: () => boolean
  now: () => number
  pollMs: number
  waitUnitMs: number
  timeoutMs: number
}
const defaults: Deps = {
  language: async () => (await (await import('../viral-shoot/service')).captionMarket()).language.split('-')[0]!,
  redoGuard: async (ref) => (await import('../viral-shoot/service')).holdPublish(ref),
  approveInbox: async (ref) => {
    const [{ contentIndex }, { reviewInbox }] = await Promise.all([import('../content-hub/contentIndex'), import('../content-hub/reviewInbox')])
    contentIndex.invalidate()
    await reviewInbox.sync()
    // 收件箱里已经点过通过的不再记一遍，品牌记忆不会重复学
    const before = (await reviewInbox.records()).find((item) => item.ref === ref)
    // 没发的草稿换成新成片：decide 里会换，已经点过通过的在这里补
    if (before?.decision === 'approved' || before?.decision === 'daily') return await (await import('../content-hub/storyLinks')).repointStory(ref)
    await reviewInbox.decide({ ref, decision: 'approved' })
  },
  publishing: async (ref, dir) => (await (await import('../tiktok-publisher/repo')).creatokPublisherRepo.list())
    .filter((task) => !['published', 'cancelled'].includes(task.state) && (task.sourceRef === ref || inside(task.sourceVideoPath, dir)))
    .map((task) => task.sourceVideoPath),
  memoryLow,
  now: () => Date.now(),
  pollMs: 6000,
  waitUnitMs: 1000,
  timeoutMs: 20 * 60_000,
}
let deps = defaults
/** 用到时才加载，打开软件不多占内存 */
let engine: StoryEngine | undefined
const useEngine = async () => (engine ??= (await import('./engine')).storyEngine)

const newLanes = () => ({ image: new Lane(4), /** 一格 = 一条视频，下载好才让出来 */ video: new Lane(4), /** 合成要占满几个核 */ compose: new Lane(1) })
let lanes = newLanes()

class Stopped extends Error {}
/** 一轮活。halt 以后不再开新的花钱步骤；已经交出去的照样记账 */
type Run = { id: string; halt: AbortController; /** 余额、密钥问题：整条停在这个原因上 */ dead?: Error; finished: Promise<void> }
const active = new Map<string, Run>()
const queue: string[] = []
/** 换人登录停下的，换回来接着做 */
const held = new Set<string>()

const same = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
const inside = (path: string | undefined, dir: string) => Boolean(path) && same(path!).startsWith(same(dir) + sep)
const jobDir = (id: string) => join(getAppPaths().dataDir, 'story-video', id)
const refOf = (id: string) => `${STORY_REF}${id}`
const mayRun = (id: string) => mayStartJob({ key: refOf(id) })
const message = (error: unknown) => String((error as Error)?.message || error).slice(0, 200)
const stamp = () => randomUUID().slice(0, 8)
const castSlot = (id: string) => `cast:${id}`
const shotSlot = (id: string) => `shot:${id}`
const shotNo = (job: Pick<StoryJob, 'shots'>, shotId: string) => `镜头 ${job.shots.findIndex((shot) => shot.id === shotId) + 1}`

/* ------------------------------------------------------------------ 存取 */

const snapshots = new Map<string, StoryJob>()
/** 给外面的都是副本，不带流程自己记的账；没变过的不重新复制 */
function view(job: StoryRecord): StoryJob {
  let copy = snapshots.get(job.id)
  if (!copy) {
    const { hidden: _hidden, ...rest } = job
    snapshots.set(job.id, (copy = structuredClone(rest)))
  }
  return queue.includes(job.id) && storyBusy(job) ? { ...copy, queued: true } : copy
}

async function find(id: string) {
  const job = (await storyJobStore.read()).get(id)
  if (!job) throw new Error('这条已经不在了')
  return job
}
const get = async (id: string) => structuredClone(await find(id))

async function edit(id: string, change: (job: StoryRecord) => void) {
  const job = await find(id)
  change(job)
  job.updatedAt = deps.now()
  snapshots.delete(id)
  await storyJobStore.save(job)
  return view(job)
}

const alive = (run: Run) => active.get(run.id) === run && !run.halt.signal.aborted && mayRun(run.id)
function check(run: Run) {
  if (!alive(run)) throw new Stopped()
}
/** 流程往前走的改动：停过、删过、换过一轮的不算数 */
async function step(run: Run, change: (job: StoryRecord) => void) {
  check(run)
  await edit(run.id, change)
}
/** 花钱的事实：停了也要记。任务已经删掉的不用记 */
const fact = (run: Run, change: (job: StoryRecord) => void) => edit(run.id, change).catch((error) => console.warn('[story-video] 没记上', message(error)))

/** 停下时马上醒，不等满 */
function sleep(run: Run, ms: number) {
  return new Promise<void>((done) => {
    const wake = () => {
      clearTimeout(timer)
      run.halt.signal.removeEventListener('abort', wake)
      done()
    }
    const timer = setTimeout(wake, ms)
    if (run.halt.signal.aborted) wake()
    else run.halt.signal.addEventListener('abort', wake)
  })
}
async function rest(run: Run, seconds: number) {
  if (seconds) await sleep(run, seconds * deps.waitUnitMs)
  check(run)
}

function haltRun(run: Run) {
  run.halt.abort()
  for (const lane of Object.values(lanes)) lane.drop(run.id, new Stopped())
}
/** 余额、密钥不对：别的镜头也别再花钱 */
function fatal(run: Run, error: unknown) {
  // 用户已经停了的，不改停下的原因
  if (!run.halt.signal.aborted) run.dead = error instanceof Error ? error : new Error(message(error))
  haltRun(run)
  return new Stopped()
}
/** 换人登录被拦下的：没交出去，换回来接着做，不算失败 */
const isSwitched = (error: unknown) => message(error).includes('电脑上换了账号')
const isFatal = (error: unknown) => FATAL.test(message(error)) || isBadKey(error)

/** 有一个出错也等其余的停稳再报错，免得任务已经结束了还在后面继续花钱 */
async function all(tasks: Promise<unknown>[]) {
  const errors = (await Promise.allSettled(tasks)).flatMap((result) => (result.status === 'rejected' ? [result.reason] : []))
  if (errors.length) throw errors.find((error) => !(error instanceof Stopped)) ?? errors[0]
}

/** 检查时平台一时没回应：隔一会儿再问；一直没回应就当没查成，不当成不合格 */
async function judge<T extends StoryVerdict>(run: Run, look: () => Promise<T>): Promise<T | StoryVerdict> {
  let heard: StoryHeard[] | undefined
  for (const seconds of CHECK_WAITS_SEC) {
    await rest(run, seconds)
    try {
      return await look()
    } catch (error) {
      if (isFatal(error)) throw fatal(run, error)
      heard = (error as { heard?: StoryHeard[] })?.heard ?? heard
      console.warn('[story-video] 没检查成', message(error))
    }
  }
  return { ok: false, unsure: true, problem: '没检查成，请你看一眼', ...(heard ? { heard } : {}) }
}

/* ------------------------------------------------------------------ 出图 */

/**
 * 花钱画一次：先记账、存盘，再交出去。画好了返回 true；可能花了钱但没拿到图返回 false（次数已经算上）。
 * 平台没收的不算次数，等一等再交，几次都不收就抛错。
 */
async function draw(run: Run, slot: string, cost: number, files: { path: string; lastPath?: string }, paint: (job: StoryRecord) => Promise<number>): Promise<boolean> {
  const count = (job: StoryRecord, by: number) => {
    job.hidden.tries[slot] = Math.max(0, (job.hidden.tries[slot] ?? 0) + by)
    const image = slot.startsWith('shot:') ? job.images[slot.slice(5)] : undefined
    if (image) image.tries = job.hidden.tries[slot]!
  }
  const mine = (job: StoryRecord) => job.hidden.attempts[slot]?.path === files.path
  for (let refused = 0; ; refused += 1) {
    const result = await lanes.image.run(run.id, true, async () => {
      check(run)
      let noted = false
      /** spent：退回来之前已经真画出来的张数（变身镜头先画尾帧） */
      const undo = (spent = 0) => fact(run, (job) => {
        job.usage.images = Math.max(0, job.usage.images - cost + spent)
        if (!mine(job)) return
        delete job.hidden.attempts[slot]
        if (!spent) count(job, -1)
      })
      try {
        await step(run, (job) => {
          noted = true
          job.hidden.attempts[slot] = { ...files }
          job.usage.images += cost
          count(job, 1)
        })
        // 存盘的时候用户点了停止：还没交，不花
        check(run)
      } catch (error) {
        if (noted) await undo()
        throw error
      }
      try {
        const images = await paint(await get(run.id))
        await fact(run, (job) => {
          job.usage.images += images - cost
          if (mine(job)) job.hidden.attempts[slot]!.drawn = true
        })
        return { drawn: true }
      } catch (error) {
        const paid = isMaybePaid(error) || (error as { unsure?: boolean })?.unsure || (!isRefusal(error) && !neverConnected(error) && IMAGE_MAYBE_PAID.test(message(error)))
        if (paid) await fact(run, (job) => {
          if (!mine(job)) return
          delete job.hidden.attempts[slot]
          job.hidden.why[slot] = message(error)
        })
        const spent = paid ? 0 : Number((error as { images?: number })?.images) || 0
        if (!paid) await undo(spent)
        if (isFatal(error)) throw fatal(run, error)
        if (!alive(run) || (!paid && isSwitched(error))) throw new Stopped()
        if (spent) await fact(run, (job) => void (job.hidden.why[slot] = message(error)))
        return paid || spent ? { drawn: false } : { error }
      }
    })
    if (!('error' in result)) return result.drawn
    if (refused >= FREE_WAITS_SEC.length) throw new Error(message(result.error))
    await rest(run, FREE_WAITS_SEC[refused]!)
  }
}

const drawn = (job: StoryRecord, slot: string) => {
  const attempt = job.hidden.attempts[slot]
  return attempt?.drawn && existsSync(attempt.path) && (!attempt.lastPath || existsSync(attempt.lastPath)) ? attempt : undefined
}

async function castReady(run: Run, castId: string, brief: StoryBrief) {
  const slot = castSlot(castId)
  for (;;) {
    check(run)
    const job = await get(run.id)
    const cast = job.cast.find((item) => item.id === castId)!
    const done = drawn(job, slot)
    if (done) {
      return await step(run, (item) => {
        const person = item.cast.find((one) => one.id === castId)!
        person.path = done.path
        delete person.problem
        delete item.hidden.attempts[slot]
        if (item.hidden.redraw?.castId === castId) item.hidden.redraw.castDone = true
      })
    }
    if ((job.hidden.tries[slot] ?? 0) >= IMAGE_TRIES) throw new Error(`人物「${cast.name}」没画出来：${job.hidden.why[slot] || '没等到图'}`)
    const path = join(jobDir(run.id), `cast_${castId}_${stamp()}.png`)
    await draw(run, slot, 1, { path }, async () => {
      await engine!.drawCast({ ...brief, cast, note: job.hidden.redraw?.castId === castId ? job.hidden.redraw.note : undefined, outPath: path })
      return 1
    })
  }
}

const castOf = (job: StoryJob, shot: { cast: string[] }) => job.cast.filter((item) => shot.cast.includes(item.id))

/** 画一个镜头：不合格最多花钱画 3 次，还不行就留最后一张给用户看 */
async function shotReady(run: Run, shotId: string, brief: StoryBrief) {
  const slot = shotSlot(shotId)
  for (;;) {
    check(run)
    const job = await get(run.id)
    const shot = job.shots.find((item) => item.id === shotId)!
    const image = job.images[shotId]!
    const tries = job.hidden.tries[slot] ?? 0
    const done = drawn(job, slot)
    /** 定下来的图放上去；换了图，照旧图拍的片段就不能用了 */
    const keep = (item: StoryRecord, next: StoryImage) => {
      item.images[shotId] = next
      if (item.hidden.redraw) delete item.takes[shotId]
      // 最后一个留到收尾时一起清：不然页面以为已经做完了
      if (item.working && item.working.length > 1) item.working = item.working.filter((one) => one !== shotId)
    }
    if (done) {
      const verdict = await judge(run, () => engine!.checkImage({ ...brief, shot, cast: castOf(job, shot), path: done.path, lastPath: done.lastPath }))
      const status = verdict.ok ? 'ok' : verdict.unsure ? 'unsure' : tries >= IMAGE_TRIES ? 'bad' : 'drawing'
      await step(run, (item) => {
        delete item.hidden.attempts[slot]
        const next: StoryImage = { status, path: done.path, ...(done.lastPath ? { lastPath: done.lastPath } : {}), ...(status !== 'ok' && verdict.problem ? { problem: verdict.problem } : {}), tries }
        if (status === 'drawing') {
          item.images[shotId] = next
          item.hidden.fix[slot] = verdict.fix || verdict.problem || ''
        } else keep(item, next)
      })
      if (status !== 'drawing') return
      continue
    }
    if (tries >= IMAGE_TRIES) {
      // 后面几次没拿到图，前面有一张不合格的：留着让用户看
      if (!image.path || image.path === job.hidden.redraw?.old[shotId]?.path) throw new Error(`${shotNo(job, shotId)}没画出来：${job.hidden.why[slot] || '没等到图'}`)
      return await step(run, (item) => keep(item, { ...image, status: 'bad' }))
    }
    const morph = shot.product === 'morph'
    const name = `image_${shotId}_${stamp()}`
    const files = { path: join(jobDir(run.id), `${name}.png`), ...(morph ? { lastPath: join(jobDir(run.id), `${name}_last.png`) } : {}) }
    const note = [job.hidden.redraw?.note, job.hidden.fix[slot]].filter(Boolean).join('\n') || undefined
    await draw(run, slot, morph ? 2 : 1, files, async () => (await engine!.drawShot({ ...brief, shot, cast: castOf(job, shot), note, outPath: files.path, lastOutPath: files.lastPath })).images)
  }
}

async function drawBoard(run: Run, brief: StoryBrief) {
  let job = await get(run.id)
  if (!job.shots.length) {
    const idea = job.ideas.find((item) => item.id === job.ideaId)
    if (!idea) throw new Error('挑的点子不在了，请换个点子')
    const { cast, shots } = await engine!.write({ ...brief, idea })
    const ids = [...cast, ...shots].map((item) => item.id)
    // 编号要当文件名用
    if (!shots.length || ids.some((id) => !/^\w[\w-]*$/.test(id)) || new Set(shots.map((shot) => shot.id)).size !== shots.length || new Set(cast.map((one) => one.id)).size !== cast.length) throw new Error('分镜没写好，再做一次')
    await step(run, (item) => {
      item.cast = structuredClone(cast)
      item.shots = structuredClone(shots)
      item.images = Object.fromEntries(shots.map((shot) => [shot.id, { status: 'drawing' as const, tries: 0 }]))
      item.takes = {}
    })
    job = await get(run.id)
  }
  // 先定人物，镜头照着人物画，前后才是同一张脸
  await all(job.cast.filter((item) => !item.path || !existsSync(item.path)).map((item) => castReady(run, item.id, brief)))
  await all(job.shots.filter((shot) => job.images[shot.id]?.status === 'drawing').map((shot) => shotReady(run, shot.id, brief)))
  await step(run, (item) => {
    item.status = 'board'
    delete item.resume
  })
}

/** 重画收尾：没画成的换回原来那张，分镜还能用 */
function endRedraw(job: StoryRecord) {
  const redraw = job.hidden.redraw
  if (!redraw) return
  for (const shotId of redraw.shots) {
    delete job.hidden.attempts[shotSlot(shotId)]
    delete job.hidden.tries[shotSlot(shotId)]
    if (job.images[shotId]?.status !== 'drawing') continue
    job.images[shotId] = redraw.old[shotId]!
    if (!redraw.castDone) continue
    // 人物已经换了，这张和照它拍的片段都还是原来的人
    Object.assign(job.images[shotId]!, { status: 'bad', problem: '还是原来的人物，请重画这个镜头' })
    delete job.takes[shotId]
  }
  if (redraw.castId) delete job.hidden.attempts[castSlot(redraw.castId)]
  delete job.hidden.redraw
  delete job.working
}

async function redrawBoard(run: Run, brief: StoryBrief) {
  const { redraw } = (await get(run.id)).hidden
  if (redraw?.castId && !redraw.castDone) await castReady(run, redraw.castId, brief)
  const job = await get(run.id)
  await all((redraw?.shots ?? []).filter((id) => job.images[id]?.status === 'drawing').map((id) => shotReady(run, id, brief)))
  await step(run, endRedraw)
}

/* ------------------------------------------------------------------ 出视频 */

const takeIn = (job: StoryRecord, shotId: string, takeId: string) => job.takes[shotId]?.find((take) => take.id === takeId)
const roundOf = (job: StoryRecord, shotId: string) => (job.hidden.round[shotId] ??= { bought: 0 })

/** 买一条：先存盘再交，拿到编号马上再存。平台明说没收的不算钱，换个模型再交 */
async function buyTake(run: Run, shotId: string, brief: StoryBrief, models: string[]): Promise<string | undefined> {
  for (let refused = 0; ; refused += 1) {
    check(run)
    const job = await get(run.id)
    const shot = job.shots.find((item) => item.id === shotId)!
    const image = job.images[shotId]
    if (!image?.path || !existsSync(image.path)) throw new Error(`${shotNo(job, shotId)}的图不在了，请重画这个镜头`)
    const takeId = stamp()
    // 平台做失败过、不收的换一个模型；拍得不合格的还用最好的那个
    const lost = (job.takes[shotId] ?? []).filter((take) => take.status === 'failed').length
    const modelId = models[(lost + refused) % models.length]!
    const undo = (problem?: string) => fact(run, (item) => {
      const take = takeIn(item, shotId, takeId)
      if (!take) return
      item.usage.videos = Math.max(0, item.usage.videos - 1)
      // 停了马上再做：次数已经清零，别减成负数多买一条
      roundOf(item, shotId).bought = Math.max(0, roundOf(item, shotId).bought - 1)
      if (problem) {
        Object.assign(take, { status: 'failed', problem })
        roundOf(item, shotId).stop = problem
      } else item.takes[shotId] = item.takes[shotId]!.filter((one) => one !== take)
      landed(item)
    })
    try {
      await step(run, (item) => {
        ;(item.takes[shotId] ??= []).push({ id: takeId, status: 'submitting', modelId, at: deps.now() })
        item.usage.videos += 1
        roundOf(item, shotId).bought += 1
      })
      check(run)
    } catch (error) {
      await undo()
      throw error
    }
    let taskId: string
    try {
      taskId = await engine!.submitVideo({ ...brief, shot, cast: castOf(job, shot), path: image.path, lastPath: image.lastPath, modelId, note: job.hidden.fix[`take:${shotId}`] || undefined })
    } catch (error) {
      if ((error as { unsure?: boolean })?.unsure || isMaybePaid(error)) {
        await fact(run, (item) => {
          const take = takeIn(item, shotId, takeId)
          if (!take) return
          Object.assign(take, { status: 'failed', maybePaid: true, problem: message(error) })
          const stop = `交视频时断了，可能已经扣过费，没有自动重买。${AGAIN}重新拍这个镜头`
          roundOf(item, shotId).stop = stop
          landed(item, `${shotNo(item, shotId)}：${stop}`)
        })
        return undefined
      }
      if (isFatal(error)) {
        await undo()
        throw fatal(run, error)
      }
      if (!alive(run) || isSwitched(error)) {
        await undo()
        throw new Stopped()
      }
      const free = (error as { refused?: boolean })?.refused || isRefusal(error) || neverConnected(error) || /连不上/.test(message(error))
      if (!free || refused >= FREE_WAITS_SEC.length) {
        await undo(`平台没收这条视频：${message(error)}`)
        return undefined
      }
      await undo()
      await rest(run, FREE_WAITS_SEC[refused]!)
      continue
    }
    await fact(run, (item) => void Object.assign(takeIn(item, shotId, takeId) ?? {}, { status: 'running', taskId }))
    return takeId
  }
}

/** 等平台做好并下载回来。钱已经花了：等不到、下不来都留着编号，不当成没买过 */
async function collectTake(run: Run, shotId: string, takeId: string) {
  const job = await get(run.id)
  const take = takeIn(job, shotId, takeId)
  if (!take?.taskId || take.path) return
  const path = join(jobDir(run.id), `take_${shotId}_${takeId}.mp4`)
  // 关了很久软件再打开：至少再查一小会儿
  const deadline = Math.max(take.at + deps.timeoutMs, deps.now() + deps.pollMs * 10)
  const lose = (problem: string, stop?: string) => fact(run, (item) => {
    const mine = takeIn(item, shotId, takeId)
    if (!mine) return
    Object.assign(mine, { status: 'failed', problem, ...(stop ? { maybePaid: true } : {}) })
    if (stop) roundOf(item, shotId).stop = stop
  })
  /** 用户已经点过「再做一次」接着等的：还拿不到就不认它了，但要用户再点一次才重新买 */
  const asked = job.hidden.waited.includes(takeId)
  const wait = (stop: string) => fact(run, (item) => {
    if (!takeIn(item, shotId, takeId)) return
    roundOf(item, shotId).stop = stop
    if (!asked) item.hidden.waited.push(takeId)
  })
  let reached = false
  let downloads = 0
  let gone = 0
  for (;;) {
    check(run)
    // 断网、平台抖一下都不算失败，任务还在平台上
    const result = await engine!.queryVideo({ modelId: take.modelId, taskId: take.taskId }).then((found) => {
      reached = true
      return found
    }, (error) => {
      if (isFatal(error)) throw fatal(run, error)
      console.warn('[story-video] 查视频进度失败，稍后再查', message(error))
      return { status: 'running' as const, url: undefined, error: undefined }
    })
    if (result.status === 'failed' && result.gone) return void (await lose('平台查不到这条了', `平台查不到这条了，可能已经扣过费。${AGAIN}会重新拍，要再花一次钱`))
    if (result.status === 'failed') {
      await lose(result.error || '平台没做出来')
      // 平台自己没做出来不是拍得不好：每个镜头多给一次机会，只给一次
      await fact(run, (item) => {
        const round = roundOf(item, shotId)
        if (round.spared || round.bought < 1) return
        round.spared = true
        round.bought -= 1
      })
      if (result.error && isFatal(result.error)) throw fatal(run, result.error)
      return
    }
    if (result.status === 'done') {
      const file = result.url ? await engine!.download(result.url, path).catch((error) => {
        if (isLinkGoneError(error) || isLinkGone(error)) gone += 1
        console.warn('[story-video] 视频没下载成', message(error))
        return undefined
      }) : undefined
      if (file) return void (await fact(run, (item) => void Object.assign(takeIn(item, shotId, takeId) ?? {}, { path, sec: file.sec })))
      downloads += 1
      if (gone >= 2) return void (await lose('下载地址失效了', `视频做好了，但下载地址失效了。${AGAIN}会重新拍，要再花一次钱`))
      if (downloads >= 6) return void (await (asked
        ? lose('一直下载不下来', `视频做好了，但一直下载不下来。${AGAIN}会重新拍，要再花一次钱`)
        : wait(`视频做好了，没下载下来。${AGAIN}接着下载，不重新花钱`)))
    }
    if (deps.now() > deadline) {
      if (reached && asked) return void (await lose('平台一直没给结果', `平台一直没给结果。${AGAIN}会重新拍，要再花一次钱`))
      return void (await wait(`等了 20 分钟还没做好。${AGAIN}接着等，不重新花钱`))
    }
    await sleep(run, deps.pollMs)
  }
}

async function judgeTake(run: Run, shotId: string, takeId: string, brief: StoryBrief) {
  const job = await get(run.id)
  const take = takeIn(job, shotId, takeId)!
  const shot = job.shots.find((item) => item.id === shotId)!
  const verdict = await judge(run, () => engine!.checkTake({ ...brief, shot, cast: job.cast, path: take.path!, imagePath: job.images[shotId]!.lastPath ?? job.images[shotId]!.path! }))
  await step(run, (item) => {
    const mine = takeIn(item, shotId, takeId)
    if (!mine) return
    Object.assign(mine, { status: verdict.ok ? 'ok' : verdict.unsure ? 'unsure' : 'bad', ...(!verdict.ok && verdict.problem ? { problem: verdict.problem } : {}), ...('heard' in verdict && verdict.heard ? { heard: verdict.heard } : {}) })
    if (!verdict.ok && !verdict.unsure) item.hidden.fix[`take:${shotId}`] = verdict.fix || verdict.problem || ''
  })
}

const FILE_LOST = '视频文件不在了'
const fileLost = (take: StoryTake) => (take.status === 'ok' || take.status === 'unsure') && (!take.path || !existsSync(take.path))

/** 一个镜头拍到有能用的为止；这一轮买够 2 条、可能扣过费的，都不再自动买 */
async function shotFilmed(run: Run, shotId: string, brief: StoryBrief, models: () => Promise<string[]>) {
  for (;;) {
    check(run)
    const job = await get(run.id)
    const takes = job.takes[shotId] ?? []
    if (takes.some(fileLost)) {
      await step(run, (item) => {
        for (const take of item.takes[shotId]!) if (fileLost(take)) Object.assign(take, { status: 'failed', problem: FILE_LOST, path: undefined })
      })
      continue
    }
    const open = takes.find((take) => take.status === 'running')
    if (open?.path && existsSync(open.path)) {
      await judgeTake(run, shotId, open.id, brief)
      continue
    }
    if (open) {
      if (open.path) await step(run, (item) => void delete takeIn(item, shotId, open.id)?.path)
      await lanes.video.run(run.id, true, () => collectTake(run, shotId, open.id), true)
      // 还没等到：留给「再做一次」
      const after = takeIn(await get(run.id), shotId, open.id)
      if (after?.status === 'running' && !after.path) return
      continue
    }
    if (storyTake(takes)) return
    const round = job.hidden.round[shotId]
    if (round && (round.stop || round.bought >= TAKES_PER_ROUND)) return
    // 用户只是改字幕：不能悄悄买视频
    if (job.hidden.before?.linesOnly) return void (await step(run, (item) => void (roundOf(item, shotId).stop = `${FILE_LOST}，请先重拍这个镜头`)))
    const usable = await models()
    await lanes.video.run(run.id, true, async () => {
      const takeId = await buyTake(run, shotId, brief, usable)
      if (takeId) await collectTake(run, shotId, takeId)
    })
    const last = (await get(run.id)).takes[shotId]?.at(-1)
    if (last?.status === 'running' && !last.path) return
  }
}

const whyMissing = (job: StoryRecord, shotId: string) => {
  const { stop } = job.hidden.round[shotId] ?? {}
  const problem = job.takes[shotId]?.at(-1)?.problem || '平台没做出来'
  return `${shotNo(job, shotId)}：${stop || `拍了 ${TAKES_PER_ROUND} 次都不能用（${problem}）。${AGAIN}再拍，或重画这个镜头`}`
}

async function film(run: Run, brief: StoryBrief) {
  let models: Promise<string[]> | undefined
  const useModels = () => (models ??= engine!.videoModels().then((list) => {
    if (!list.length) throw new Error('没有能用的视频模型，请到设置里打开一个')
    return list
  }))
  const { shots } = await get(run.id)
  await all(shots.map((shot) => shotFilmed(run, shot.id, brief, useModels)))
  check(run)

  let job = await get(run.id)
  let missing = job.shots.filter((shot) => !storyTake(job.takes[shot.id]))
  // 用户点的重拍没拍成：原来那条还能用，成片不丢。还在平台上的除外，等它
  const back = missing.filter((shot) => job.hidden.replaced[shot.id] && !job.takes[shot.id]!.some((take) => take.status === 'running'))
  const notes = back.map((shot) => `${whyMissing(job, shot.id).replaceAll(AGAIN, '点「重拍」')}。先用回原来那条`)
  if (back.length) {
    await step(run, (item) => {
      for (const { id } of back) restoreTake(item, id)
    })
    job = await get(run.id)
    missing = job.shots.filter((shot) => !storyTake(job.takes[shot.id]))
  }
  if (missing.length) throw new Error(missing.map((shot) => whyMissing(job, shot.id)).join('；'))
  await finishFilm(run, brief, notes.join('；'))
}

function restoreTake(job: StoryRecord, shotId: string) {
  const old = job.hidden.replaced[shotId]
  const take = old && takeIn(job, shotId, old.id)
  if (take) {
    take.status = old.was
    delete take.problem
    if (fileLost(take)) Object.assign(take, { status: 'failed', problem: FILE_LOST, path: undefined })
  }
  delete job.hidden.replaced[shotId]
}

/** 要动做好的成片了：先记下现在的样子 */
function rememberFilm(job: StoryRecord, linesOnly?: true) {
  const { finalPath, coverPath, finalSec, checks } = job
  job.hidden.before = structuredClone<StoryBefore>({ finalPath, coverPath, finalSec, checks, made: job.hidden.made, lines: Object.fromEntries(job.shots.map((shot) => [shot.id, shot.line])), ...(linesOnly ? { linesOnly } : {}) })
}

/** 重拍、改字幕没做完：做好的成片还在就回到看成片。片段还在平台上的先不换，等「再做一次」拿回来 */
function restoreFilm(job: StoryRecord, failed: boolean): boolean {
  const { before } = job.hidden
  if (!before) return false
  const composed = job.finalPath !== before.finalPath && Boolean(job.finalPath) && existsSync(job.finalPath!)
  if (!composed) {
    if (!before.finalPath || !existsSync(before.finalPath)) return false
    const open = Object.values(job.takes).flat().filter((take) => take.status === 'running' || take.status === 'submitting')
    // 正在交的说不准，一定要等它有结果；有编号的失败两回就不等了，编号留着，再点重拍接着取
    if (open.length && (open.some((take) => take.status === 'submitting') || !failed || !before.failed)) {
      if (failed) before.failed = true
      return false
    }
    for (const shotId of Object.keys(job.hidden.replaced)) {
      const fresh = storyTake(job.takes[shotId])
      if (fresh) {
        job.hidden.spare[shotId] = { id: fresh.id, was: fresh.status as 'ok' | 'unsure' }
        Object.assign(fresh, { status: 'bad', problem: '拍好了，还没剪进成片。再点「重拍」直接用，不重新花钱' })
      }
      restoreTake(job, shotId)
    }
    for (const shot of job.shots) {
      const line = before.lines[shot.id]
      if (line) shot.line = line
      else delete shot.line
    }
    const { finalPath, coverPath, finalSec, checks, made } = before
    Object.assign(job, { finalPath, coverPath, finalSec, checks })
    job.hidden.made = made
  }
  job.checks ??= UNCHECKED
  job.hidden.replaced = {}
  delete job.hidden.before
  job.status = 'review'
  delete job.resume
  delete job.working
  return true
}

/** 停下以后，刚才在交的那条才有结果：没买成就能换回原来的成片；可能扣过费的要让用户知道 */
function landed(job: StoryRecord, warning?: string) {
  if (storyBusy(job)) return
  if (warning) job.error = [job.error, warning].filter(Boolean).join('；')
  if ((job.status === 'stopped' || job.status === 'failed') && job.resume === 'shooting' && restoreFilm(job, false)) job.error = `${(job.error || '已停止').replaceAll(AGAIN, '点「重拍」')}。${KEPT}`
}
const KEPT = '还是原来那条成片，发布前要再点一次通过'

const UNCHECKED: StoryCheck[] = (['product', 'lines', 'people', 'aiLabel'] as const).map((key) => ({ key, state: 'look', note: '没检查成，请你看一眼' }))

async function finishFilm(run: Run, brief: StoryBrief, note: string) {
  const job = await get(run.id)
  const shots = job.shots.map((shot) => ({ shot, take: storyTake(job.takes[shot.id])! }))
  const key = JSON.stringify(shots.map(({ shot, take }) => [shot.id, take.id, shot.line?.mode, shot.line?.speaker, shot.line?.text]))
  let path = job.finalPath
  let made = job.hidden.made
  if (made?.key !== key || !path || !existsSync(path)) {
    // 每次换个文件名：原来那条正在播放、还排着发布也不会被盖掉
    const name = stamp()
    const outPath = join(jobDir(run.id), `final_${name}.mp4`)
    const coverPath = join(jobDir(run.id), `cover_${name}.jpg`)
    const { sec } = await lanes.compose.run(run.id, true, async () => {
      check(run)
      const workDir = join(jobDir(run.id), 'work')
      await mkdir(workDir, { recursive: true })
      return await engine!.compose({ ...brief, cast: job.cast, shots, workDir, outPath, coverPath })
    })
    if (!existsSync(outPath)) throw new Error('成片没合成出来')
    await step(run, (item) => {
      Object.assign(item, { finalPath: outPath, coverPath: existsSync(coverPath) ? coverPath : undefined, finalSec: sec, checks: undefined })
      item.hidden.made = { key }
    })
    path = outPath
    made = { key }
  }
  let checks = job.checks
  if (!made.checked || !checks) {
    checks = undefined
    for (const seconds of CHECK_WAITS_SEC) {
      await rest(run, seconds)
      checks = await engine!.checkFinal({ ...brief, cast: job.cast, shots, path }).catch((error) => {
        console.warn('[story-video] 成片没检查成', message(error))
        return undefined
      })
      if (checks) break
    }
  }
  await step(run, (item) => {
    item.checks = checks ?? UNCHECKED
    if (checks) item.hidden.made!.checked = true
    item.hidden.replaced = {}
    delete item.hidden.before
    item.status = 'review'
    delete item.resume
    delete item.working
    if (note) item.error = note
  })
}

/* ------------------------------------------------------------------ 排队 */

async function think(run: Run, brief: StoryBrief) {
  const { oldTitles } = await get(run.id)
  const ideas = await engine!.think({ ...brief, avoid: oldTitles ?? [] })
  if (!ideas.length) throw new Error('没想出点子，再做一次')
  await step(run, (item) => {
    item.ideas = structuredClone(ideas)
    item.status = 'pick'
    delete item.resume
  })
}

async function work(run: Run) {
  const job = await get(run.id)
  await useEngine()
  await mkdir(jobDir(run.id), { recursive: true })
  const product = await engine!.product(job.productId)
  check(run)
  const brief: StoryBrief = { mayGoOn: () => alive(run), jobId: job.id, kind: job.kind, voice: job.voice, language: job.language, wish: job.wish, product, ...(job.hidden.genre ? { genre: job.hidden.genre } : {}), ...(job.hidden.last ? { last: job.hidden.last } : {}) }
  if (job.status === 'thinking') return await think(run, brief)
  if (job.status === 'drawing') await drawBoard(run, brief)
  else if (job.status === 'shooting') await film(run, brief)
  else if (job.hidden.redraw) await redrawBoard(run, brief)
  await tidy(run.id)
}

/** 换下来的图、片段、旧成片删掉；还排着发布的留着 */
async function tidy(id: string) {
  try {
    const dir = jobDir(id)
    const using = await deps.publishing(refOf(id), dir)
    const names = await readdir(dir)
    const job = await get(id)
    const keep = new Set([job.finalPath, job.coverPath, ...using, ...job.cast.map((item) => item.path), ...Object.values(job.images).flatMap((image) => [image.path, image.lastPath]), ...Object.values(job.takes).flat().map((take) => take.path), ...Object.values(job.hidden.attempts).flatMap((attempt) => [attempt.path, attempt.lastPath])].filter(Boolean).map((path) => same(path!)))
    for (const name of names) if (/^(image|cast|take|final|cover)_[\w-]+\.(png|mp4|jpg)$/.test(name) && !keep.has(same(join(dir, name)))) await rm(join(dir, name), { force: true }).catch(() => undefined)
  } catch (error) {
    console.warn('[story-video] 旧文件没清成', message(error))
  }
}

/** 停在哪一步都记下来。重画没成的回到分镜，原来的图还在 */
function endWith(job: StoryRecord, status: 'failed' | 'stopped', error?: string) {
  if (job.hidden.redraw) endRedraw(job)
  else if (job.status === 'thinking' || job.status === 'drawing' || job.status === 'shooting') {
    if (job.status === 'shooting') {
      const old = job.hidden.before?.finalPath
      if (restoreFilm(job, status === 'failed')) {
        const why = (error || '已停止').replaceAll(AGAIN, '点「重拍」')
        job.error = job.finalPath === old ? `${why}。${KEPT}` : `${why}。成片已经剪好，请你看一眼`
        return
      }
    }
    job.resume = job.status
    job.status = status
    delete job.working
  }
  if (error) job.error = error
  else delete job.error
}

let memoryWait: NodeJS.Timeout | undefined
function pump() {
  clearTimeout(memoryWait)
  while (active.size < PARALLEL) {
    // 上一轮还没停稳的等它停稳，不会两轮一起花钱
    const id = queue.find((item) => !active.has(item) && mayRun(item))
    if (!id) return
    // 内存快满了：已经开的先做完，隔半分钟再看
    if (active.size && deps.memoryLow()) {
      memoryWait = setTimeout(pump, 30_000)
      memoryWait.unref()
      return
    }
    queue.splice(queue.indexOf(id), 1)
    const run: Run = { id, halt: new AbortController(), finished: Promise.resolve() }
    active.set(id, run)
    run.finished = go(run)
  }
}

async function go(run: Run) {
  const { id } = run
  try {
    const { productId } = await find(id)
    await withJobMember(refOf(id), () => withSpendOwner({ job: refOf(id), product: productId, feature: 'story' }, () => work(run)))
  } catch (error) {
    // 用户停的、删的：状态已经改好了
    if (active.get(id) !== run || (run.halt.signal.aborted && !run.dead)) return
    // 换人登录停下的：换回来接着做；这会儿已经换回来了就重新排
    if (!run.dead && (error instanceof Stopped || isSwitched(error) || !mayRun(id))) {
      if (!mayRun(id)) held.add(id)
      else if (!queue.includes(id)) queue.push(id)
      return
    }
    const why = message(run.dead ?? error)
    console.warn('[story-video]', id, why)
    await edit(id, (job) => endWith(job, 'failed', why)).catch(() => undefined)
  } finally {
    if (active.get(id) === run) active.delete(id)
    pump()
  }
}

/** 店主、成员谁回来都接着做他自己的。成员回来没有通知，页面刷新列表时顺便看一眼 */
function wake() {
  for (const id of held) {
    if (!mayRun(id)) continue
    held.delete(id)
    if (!queue.includes(id)) queue.push(id)
  }
  if (queue.length) pump()
}
onAutomationBack(wake)

function enqueue(id: string, again = false) {
  // 重开软件接着做的，还算原来那个人的
  if (!again) rememberJobMember(refOf(id))
  held.delete(id)
  if (!queue.includes(id)) queue.push(id)
  snapshots.delete(id)
  pump()
}

/** 改好状态就排队。没存上也照样排：花钱前还会再存，存不上会停下来说原因 */
async function start(id: string, change: (job: StoryRecord) => void) {
  try {
    await edit(id, (job) => {
      delete job.error
      change(job)
    })
  } finally {
    if ((await storyJobStore.read()).has(id)) enqueue(id)
  }
  return view(await find(id))
}

/** 上次关软件时没做完的接着做：有编号的接着等，不重买；正在交的说不准，停下来问用户 */
let resumed: Promise<void> | undefined
function resume() {
  resumed ??= storyJobStore.read().then(async (jobs) => {
    for (const job of jobs.values()) {
      const lost = Object.entries(job.takes).flatMap(([shotId, takes]) => takes.filter((take) => take.status === 'submitting').map((take) => ({ shotId, take })))
      if (lost.length) {
        const why = lost.map(({ shotId }) => `${shotNo(job, shotId)}正在交视频时软件关了，可能已经扣过费，没有自动重买`).join('；')
        await edit(job.id, () => {
          for (const { take } of lost) Object.assign(take, { status: 'failed', maybePaid: true, problem: '交视频时软件关了，不确定平台有没有收到' } satisfies Partial<StoryTake>)
          if (job.status === 'shooting') endWith(job, 'failed', `${why}。${AGAIN}重新拍`)
          else landed(job, `${why}。${AGAIN}重新拍`)
        }).catch((error) => console.warn('[story-video] 没存上', message(error)))
      }
      if (storyBusy(job)) enqueue(job.id, true)
    }
  })
  return resumed
}

function halt(id: string) {
  const run = active.get(id)
  if (run) haltRun(run)
  const waiting = queue.indexOf(id)
  if (waiting >= 0) queue.splice(waiting, 1)
  held.delete(id)
}

/* ------------------------------------------------------------------ 页面上的按钮 */

/** 同一条同时只办一件事：连点两下不会买两次 */
const acting = new Set<string>()
async function once<T>(key: string, run: () => Promise<T>): Promise<T> {
  if (acting.has(key)) throw new Error('正在处理，稍等一下')
  acting.add(key)
  try {
    await resume()
    return await run()
  } finally {
    acting.delete(key)
  }
}

function idle(job: StoryJob) {
  if (storyBusy(job)) throw new Error('这条正在做，等这一步做完，或先停止')
}
/** 能改分镜的时候：看分镜时，或拍到一半没成、停下的 */
const onBoard = (job: StoryJob) => job.status === 'board' || ((job.status === 'failed' || job.status === 'stopped') && job.resume === 'shooting')
const seen = (job: StoryJob) => job.status === 'review' || job.status === 'done'
function toBoard(job: StoryRecord) {
  job.status = 'board'
  delete job.hidden.before
  delete job.resume
  delete job.error
}
const cleanNote = (note?: string) => String(note ?? '').trim().slice(0, 300) || undefined

function beginRedraw(job: StoryRecord, shots: string[], note?: string, castId?: string) {
  toBoard(job)
  job.hidden.redraw = { shots, ...(castId ? { castId } : {}), note: cleanNote(note), old: Object.fromEntries(shots.map((id) => [id, structuredClone(job.images[id]!)])) }
  for (const id of shots) {
    delete job.hidden.attempts[shotSlot(id)]
    delete job.hidden.tries[shotSlot(id)]
    delete job.hidden.fix[shotSlot(id)]
    delete job.hidden.why[shotSlot(id)]
    const { path, lastPath } = job.images[id]!
    job.images[id] = { status: 'drawing', ...(path ? { path } : {}), ...(lastPath ? { lastPath } : {}), tries: 0 }
  }
  if (castId) {
    delete job.hidden.attempts[castSlot(castId)]
    delete job.hidden.tries[castSlot(castId)]
  }
  // 只换人物、没有镜头用到他时也要转圈
  job.working = shots.length ? [...shots] : [castId!]
}

/** 接着哪一集往下演：总是接这部剧最后做好的那集。前面还有没做完的先别开新的，集数会乱 */
async function lastEpisode(from: string) {
  const picked = await find(from)
  const id = storySeriesId(picked)
  const no = (job: StoryRecord) => job.series?.no ?? 1
  const all = [...(await storyJobStore.read()).values()].filter((job) => storySeriesId(job) === id).sort((a, b) => no(b) - no(a))
  const job = all[0]!
  if (!storyCanGoOn(job)) throw new Error(job === picked ? '这条还没有拍好，不能拍续集' : `第 ${no(job)} 集还没做完，做完或删掉它再拍下一集`)
  return { job, series: { id, no: no(job) + 1, name: job.series?.name ?? job.title ?? job.productName } }
}

/** 人物的图抄一份到新的一集：上一集删了也不影响 */
async function keepCast(id: string, { job, series }: Awaited<ReturnType<typeof lastEpisode>>): Promise<StoryLast> {
  await mkdir(jobDir(id), { recursive: true })
  const cast = await Promise.all(job.cast.map(async (one) => {
    const { path, problem: _problem, ...person } = structuredClone(one)
    if (!path || !existsSync(path)) return person
    const to = join(jobDir(id), `last_${one.id}.png`)
    await copyFile(path, to)
    return { ...person, path: to }
  }))
  const keys = (text: string) => job.cast.reduce((out, one, i) => out.replaceAll(`[${one.id}]`, `[p${i + 1}]`), text)
  return { no: series.no, name: series.name, title: job.title ?? series.name, cast, place: keys(job.shots[0]!.imagePrompt), story: job.shots.map((shot) => [shot.scene, shot.line?.zh].filter(Boolean).join('：')) }
}

export const storyVideoService: StoryVideoApi = {
  async list() {
    await resume()
    wake()
    await storyJobStore.written()
    return [...(await storyJobStore.read()).values()].map(view).sort((a, b) => b.createdAt - a.createdAt)
  },

  async defaultLanguage() {
    const language = await deps.language()
    return isLocalizeLanguage(language) ? language : 'vi'
  },

  async create(raw: StoryCreateInput) {
    // 续集：类型、声音、语言都跟着上一集，前后才是一部剧
    const last = raw?.from ? await lastEpisode(String(raw.from)) : undefined
    const input: StoryCreateInput = last ? { ...raw, kind: last.job.kind, voice: last.job.voice, language: isLocalizeLanguage(last.job.language) ? last.job.language : 'vi', genre: last.job.genre } : raw
    const kind = input?.kind
    const voice = input?.voice
    const genre = kind === 'drama' && isStoryGenre(input.genre) ? input.genre : undefined
    if (!['drama', 'creative'].includes(kind) || !['speak', 'narrate', 'caption'].includes(voice)) throw new Error('先选好拍什么、声音怎么来')
    const productId = String(input.productId || '')
    if (!productId) throw new Error('先选一个商品')
    const wish = String(input.wish ?? '').trim().slice(0, 500) || undefined
    if (input.language !== undefined && !isLocalizeLanguage(input.language)) throw new Error('这个语言还不支持，换一个')
    const language = input.language ?? await storyVideoService.defaultLanguage()
    return await once(`new:${JSON.stringify(last ? [last.series.id] : [kind, voice, productId, wish, language, genre])}`, async () => {
      // 连点两下：给刚开的那条，不再开一条
      const twin = [...(await storyJobStore.read()).values()].find((job) => job.status === 'thinking' && deps.now() - job.createdAt < 3000 && job.kind === kind && job.voice === voice && job.productId === productId && job.wish === wish && job.language === language && job.series?.id === last?.series.id)
      if (twin) return view(twin)
      if (last) await lastEpisode(last.job.id)
      const id = randomUUID()
      const maker = await useEngine()
      const product = await withSpendOwner({ job: refOf(id), product: productId, feature: 'story' }, () => maker.product(productId))
      const at = deps.now()
      const before = last && await keepCast(id, last)
      const job: StoryRecord = { id, ...(genre ? { genre } : {}), ...(last ? { series: last.series } : {}), kind, voice, productId, productName: product.name, ...(wish ? { wish } : {}), language, status: 'thinking', ideas: [], cast: [], shots: [], images: {}, takes: {}, usage: { images: 0, videos: 0 }, createdAt: at, updatedAt: at, hidden: { ...newHidden(), ...(genre ? { genre } : {}), ...(before ? { last: before } : {}) } }
      ;(await storyJobStore.read()).set(id, job)
      return await start(id, () => undefined)
    })
  },

  moreIdeas: (id) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (job.status !== 'pick') throw new Error('现在不能换点子')
    return await start(id, (item) => {
      item.oldTitles = [...new Set([...(item.oldTitles ?? []), ...item.ideas.map((idea) => idea.title)])].slice(-60)
      item.status = 'thinking'
    })
  }),

  choose: (id, ideaId) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (job.status !== 'pick') throw new Error('这条已经挑过点子了')
    const idea = job.ideas.find((item) => item.id === ideaId)
    if (!idea) throw new Error('这个点子不在了，换一个')
    return await start(id, (item) => {
      dropBoard(item)
      Object.assign(item, { status: 'drawing', ideaId, title: idea.title, ...(idea.genre ? { genre: idea.genre } : {}) })
    })
  }),

  backToIdeas: (id) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (!['board', 'failed', 'stopped'].includes(job.status) || !job.ideas.length) throw new Error('现在不能换点子')
    if (job.finalPath) await deps.redoGuard(refOf(id))
    return await edit(id, (item) => {
      dropBoard(item)
      item.status = 'pick'
    })
  }),

  saveLines: (id, edits) => once(id, async () => {
    const job = await get(id)
    idle(job)
    if (!onBoard(job) && !seen(job)) throw new Error('现在不能改台词')
    const lines = new Map<string, StoryLine>()
    const maker = await useEngine()
    for (const change of Array.isArray(edits) ? edits : []) {
      const shot = job.shots.find((item) => item.id === change?.shotId)
      if (!shot) throw new Error('这个镜头不在了，请重新打开')
      const old: StoryLine = lines.get(shot.id) ?? shot.line ?? { mode: job.voice === 'narrate' || (job.voice === 'speak' && job.kind === 'drama') ? 'narrate' : 'caption', text: '', zh: '' }
      const text = change.text === undefined ? old.text : String(change.text).trim().slice(0, 300)
      const zh = change.zh === undefined ? old.zh : String(change.zh).trim().slice(0, 300)
      if (text === old.text && zh === old.zh) continue
      if (text !== old.text && zh !== old.zh && text && zh) lines.set(shot.id, { ...old, text, zh })
      else {
        // 只改了一边：另一边由 AI 重新配
        const from = text !== old.text ? 'text' : 'zh'
        if (!(from === 'text' ? text : zh)) throw new Error(`${shotNo(job, shot.id)}的台词不能是空的`)
        const next = await withSpendOwner({ job: refOf(id), product: job.productId, feature: 'story' }, () => maker.translate({ jobId: id, line: { ...old, text, zh }, from, language: job.language }))
        lines.set(shot.id, { ...old, text: from === 'text' ? text : next.text, zh: from === 'zh' ? zh : next.zh })
      }
    }
    const changed = [...lines].filter(([shotId, line]) => job.shots.find((shot) => shot.id === shotId)!.line?.text !== line.text).map(([shotId]) => shotId)
    const write = (item: StoryRecord) => {
      for (const [shotId, line] of lines) item.shots.find((shot) => shot.id === shotId)!.line = line
    }
    if (!lines.size) return view(await find(id))
    if (seen(job)) {
      // 成片上看得见的没变：不用重新合成
      if (!changed.length) return await edit(id, write)
      await deps.redoGuard(refOf(id))
      // 不重拍：开口说的声音照旧，只换字幕；旁白由合成那一步重新配音
      return await start(id, (item) => {
        rememberFilm(item, true)
        write(item)
        for (const shotId of changed) if (lines.get(shotId)!.mode === 'speak') delete item.hidden.spare[shotId]
        item.hidden.round = {}
        item.status = 'shooting'
      })
    }
    return await edit(id, (item) => {
      write(item)
      if (!changed.length) return
      // 话变了，照旧台词说的片段不能用
      for (const shotId of changed) if (lines.get(shotId)!.mode === 'speak') delete item.takes[shotId]
      toBoard(item)
    })
  }),

  redrawShot: (id, shotId, note) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (!onBoard(job)) throw new Error('看分镜的时候才能重画')
    if (!job.images[shotId]) throw new Error('这个镜头不在了，请重新打开')
    return await start(id, (item) => beginRedraw(item, [shotId], note))
  }),

  redrawCast: (id, castId, note) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (!onBoard(job)) throw new Error('看分镜的时候才能换人物')
    if (!job.cast.some((item) => item.id === castId)) throw new Error('这个人物不在了，请重新打开')
    return await start(id, (item) => beginRedraw(item, item.shots.filter((shot) => shot.cast.includes(castId)).map((shot) => shot.id), note, castId))
  }),

  shoot: (id) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (job.status !== 'board') throw new Error('现在不能开拍')
    const missing = job.shots.find((shot) => {
      const image = job.images[shot.id]
      return !image || image.status === 'drawing' || !image.path || !existsSync(image.path) || (shot.product === 'morph' && (!image.lastPath || !existsSync(image.lastPath)))
    })
    if (missing || !job.shots.length) throw new Error(missing ? `${shotNo(job, missing.id)}还没有图，先重画这个镜头` : '还没有分镜')
    return await start(id, (item) => {
      item.status = 'shooting'
      item.hidden.round = {}
      item.hidden.replaced = {}
    })
  }),

  reshoot: (id, shotId) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (!seen(job)) throw new Error('看成片的时候才能重拍')
    if (!job.shots.some((shot) => shot.id === shotId)) throw new Error('这个镜头不在了，请重新打开')
    await deps.redoGuard(refOf(id))
    return await start(id, (item) => {
      rememberFilm(item)
      const now = storyTake(item.takes[shotId])
      if (now) item.hidden.replaced[shotId] = { id: now.id, was: now.status as 'ok' | 'unsure' }
      for (const take of item.takes[shotId] ?? []) if (take.status === 'ok' || take.status === 'unsure') Object.assign(take, { status: 'bad', problem: '你点了重拍' })
      // 上次重拍好、没剪进去的：直接用
      const spare = item.hidden.spare[shotId]
      const kept = spare && takeIn(item, shotId, spare.id)
      if (kept) {
        kept.status = spare.was
        delete kept.problem
      }
      delete item.hidden.spare[shotId]
      item.hidden.round = {}
      item.status = 'shooting'
      item.working = [shotId]
    })
  }),

  approve: (id) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (!seen(job)) throw new Error('还没有成片，不能通过')
    if (!job.finalPath || !existsSync(job.finalPath)) throw new Error('成片文件不在了，不能通过')
    const done = job.status === 'done' ? view(job) : await edit(id, (item) => {
      item.status = 'done'
      delete item.error
    })
    // 收件箱没记上不影响这里的通过；再点一次通过会补记
    await deps.approveInbox(refOf(id)).catch((error) => console.warn('[story-video] 审核收件箱没记上，到收件箱里再点一次通过', id, message(error)))
    return done
  }),

  async stop(id) {
    await resume()
    const job = await find(id)
    if (!storyBusy(job)) return view(job)
    halt(id)
    return await edit(id, (item) => endWith(item, 'stopped'))
  },

  retry: (id) => once(id, async () => {
    const job = await find(id)
    idle(job)
    if (job.status !== 'failed' && job.status !== 'stopped') throw new Error('这条不用再做一次')
    const next = job.resume ?? (job.shots.length && job.shots.every((shot) => ['ok', 'unsure', 'bad'].includes(job.images[shot.id]?.status ?? '')) ? 'shooting' : job.ideaId ? 'drawing' : 'thinking')
    return await start(id, (item) => {
      item.status = next
      delete item.resume
      // 用户点的：次数重新给。画好没查的图、有编号的片段都留着接着用
      Object.assign(item.hidden, { tries: {}, why: {}, round: {} })
      for (const image of Object.values(item.images)) if (image.status === 'drawing') image.tries = 0
      const again = Object.keys(item.hidden.replaced)
      if (next === 'shooting' && again.length) item.working = again
    })
  }),

  async remove(id) {
    await resume()
    const run = active.get(id)
    halt(id)
    const dir = jobDir(id)
    // 查不出来也当还在发：宁可多留一个文件夹
    const using = await deps.publishing(refOf(id), dir).then((paths) => paths.length > 0, () => true)
    await storyJobStore.remove(id)
    snapshots.delete(id)
    if (using) return
    const clear = () => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error) => console.warn('[story-video] 文件夹没删干净', message(error)))
    // 停稳了再删，不然它又把文件夹建出来；列表里先没了，不让用户等
    if (run) void run.finished.then(clear)
    else await clear()
  },

  async costs() {
    const all = await (await import('../ai-manager/spendLedger')).clipSpend()
    return all && Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith(STORY_REF)))
  },
}

/** 回到挑点子：这一版分镜不要了，花过的钱还记着 */
function dropBoard(job: StoryRecord) {
  Object.assign(job, { cast: [], shots: [], images: {}, takes: {}, hidden: { ...newHidden(), ...(job.hidden.genre ? { genre: job.hidden.genre } : {}), ...(job.hidden.last ? { last: job.hidden.last } : {}) } })
  // 点子没挑定之前，只认用户自己选的类型
  if (job.hidden.genre) job.genre = job.hidden.genre
  else delete job.genre
  for (const key of ['ideaId', 'title', 'finalPath', 'coverPath', 'finalSec', 'checks', 'error', 'resume', 'working'] as const) delete job[key]
}

export const storyDefaultDepsForTest = defaults
export function setStoryVideoTestDependencies(input: Partial<Deps> & { engine: StoryEngine }) {
  const { engine: fake, ...rest } = input
  engine = fake
  deps = { ...defaults, language: async () => 'vi', redoGuard: async () => undefined, approveInbox: async () => undefined, publishing: async () => [], memoryLow: () => false, pollMs: 1, waitUnitMs: 0, ...rest }
}

/** 测试用：模拟关掉软件再打开 */
export function resetStoryVideoForTest() {
  for (const run of active.values()) run.halt.abort()
  active.clear()
  queue.length = 0
  held.clear()
  acting.clear()
  clearTimeout(memoryWait)
  for (const lane of Object.values(lanes)) lane.drop(undefined, new Stopped())
  lanes = newLanes()
  resumed = undefined
  snapshots.clear()
  storyJobStore.reset()
}
