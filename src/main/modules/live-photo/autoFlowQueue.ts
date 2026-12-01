import PQueue from 'p-queue'

export const LIVE_PHOTO_AUTO_FLOW_CONCURRENCY = 2

export const livePhotoAutoFlowQueue = new PQueue({ concurrency: LIVE_PHOTO_AUTO_FLOW_CONCURRENCY })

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
    livePhotoAutoFlowQueue.onIdle(),
    new Promise<void>((resolve) => {
      scheduleLivePhotoTimer(resolve, 2_000)
    }),
  ])
}
