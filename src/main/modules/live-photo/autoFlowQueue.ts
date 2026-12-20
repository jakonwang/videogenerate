import PQueue from 'p-queue'

/** 图生视频同时跑几个任务。各步基本都在等远端 AI 接口，本机只做少量图片拼接；总后台「公告与开关」可改（client.livePhotoConcurrency） */
export const LIVE_PHOTO_AUTO_FLOW_CONCURRENCY = 4
export const LIVE_PHOTO_AUTO_FLOW_CONCURRENCY_MAX = 8

export const livePhotoAutoFlowQueue = new PQueue({ concurrency: LIVE_PHOTO_AUTO_FLOW_CONCURRENCY })
/**
 * 图已经好了、只剩做视频的任务单独一条队：擦图、融合一张要占几分钟，混在一起的话
 * 挑好图的也得干等。提交和查进度每次只要几秒，各跑各的。
 */
export const livePhotoVideoQueue = new PQueue({ concurrency: LIVE_PHOTO_AUTO_FLOW_CONCURRENCY })

/** 后台下发的并发数：不合法就用默认值，限制在 1–8 */
export function normalizeLivePhotoConcurrency(value: unknown) {
  const n = Math.floor(Number(value))
  if (value === '' || value === null || value === undefined || !Number.isFinite(n) || n < 1) return LIVE_PHOTO_AUTO_FLOW_CONCURRENCY
  return Math.min(LIVE_PHOTO_AUTO_FLOW_CONCURRENCY_MAX, n)
}

/** 改并发数立刻生效：调大马上多开，调小等手上的做完 */
export function setLivePhotoAutoFlowConcurrency(value: unknown) {
  const next = normalizeLivePhotoConcurrency(value)
  for (const queue of [livePhotoAutoFlowQueue, livePhotoVideoQueue]) if (queue.concurrency !== next) queue.concurrency = next
  return next
}

export const livePhotoPendingTimers = new Set<ReturnType<typeof setTimeout>>()

export function scheduleLivePhotoTimer(callback: () => void, delayMs: number) {
  const timer = setTimeout(() => {
    livePhotoPendingTimers.delete(timer)
    callback()
  }, delayMs)
  livePhotoPendingTimers.add(timer)
  return timer
}

export function clearLivePhotoPendingTimers() {
  for (const timer of livePhotoPendingTimers) clearTimeout(timer)
  livePhotoPendingTimers.clear()
}

export async function drainLivePhotoAutoFlowForTests() {
  clearLivePhotoPendingTimers()
  await Promise.race([
    Promise.all([livePhotoAutoFlowQueue.onIdle(), livePhotoVideoQueue.onIdle()]),
    new Promise<void>((resolve) => {
      scheduleLivePhotoTimer(resolve, 2_000)
    }),
  ])
}
