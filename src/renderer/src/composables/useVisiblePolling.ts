import { onBeforeUnmount, onMounted, watch } from 'vue'

/**
 * 页面定时刷新的统一写法：
 * - 窗口看不见（收进托盘、最小化、切到别的标签页）就停，回来马上刷一次；
 * - 上一次还没回来不发下一次；
 * - 没有任务在跑时放慢，不停：后台可能自己加任务。间隔写成函数，任务一多一少会自动换档。
 * 电脑端和网页版共用。
 */
export type VisiblePollingOptions = {
  /** 两次之间隔多久（上一次回来以后算起） */
  interval: number | (() => number)
  /** 返回 false 时先不刷（比如不在这个标签页） */
  enabled?: () => boolean
  /** 一开始就读第一次（窗口看不见也读）；不写就由页面自己读第一次 */
  immediate?: boolean
}

/** 一次请求这么久没回来就当它丢了，不能让定时刷新从此停掉 */
const LOST_MS = 60_000

export const pageHidden = () => typeof document !== 'undefined' && document.hidden

/** 等它做完（成功失败都算），太久没回来也不再等 */
export function settled(work: () => unknown, limit = LOST_MS): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, limit)
    const done = () => { clearTimeout(timer); resolve() }
    void (async () => await work())().then(done, done)
  })
}

export function createVisiblePolling(work: () => unknown, options: VisiblePollingOptions) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let started = false
  let running = false
  /** 正等着结果时窗口又回来了：那份可能是旧的，回来后再刷一次 */
  let again = false
  let lastAt = 0

  const interval = () => (typeof options.interval === 'function' ? options.interval() : options.interval)
  const allowed = () => started && !pageHidden() && options.enabled?.() !== false

  function schedule() {
    clearTimeout(timer)
    timer = undefined
    if (!running && allowed()) timer = setTimeout(() => void run(), Math.max(0, lastAt + interval() - Date.now()))
  }

  async function run(first = false) {
    clearTimeout(timer)
    timer = undefined
    if (!allowed() && !first) return
    if (running) { again = true; return }
    running = true
    await settled(work)
    running = false
    lastAt = Date.now()
    if (again) {
      again = false
      void run()
    } else schedule()
  }

  function onVisibility() {
    if (pageHidden()) {
      clearTimeout(timer)
      timer = undefined
    } else void run()
  }

  return {
    start() {
      if (started) return
      started = true
      lastAt = Date.now()
      document.addEventListener('visibilitychange', onVisibility)
      if (options.immediate) void run(true)
      else schedule()
    },
    stop() {
      started = false
      again = false
      clearTimeout(timer)
      timer = undefined
      document.removeEventListener('visibilitychange', onVisibility)
    },
    /** 间隔或开关变了：按新的重新排 */
    reschedule: schedule,
  }
}

/** 挂载时开始、离开页面就停 */
export function useVisiblePolling(work: () => unknown, options: VisiblePollingOptions) {
  const polling = createVisiblePolling(work, options)
  onMounted(polling.start)
  onBeforeUnmount(polling.stop)
  watch(() => [typeof options.interval === 'function' ? options.interval() : options.interval, options.enabled?.() !== false], () => polling.reschedule())
}
