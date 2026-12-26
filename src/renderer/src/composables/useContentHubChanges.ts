import { onBeforeUnmount, onMounted } from 'vue'
import { contentHubAreas, type ContentHubArea, type ContentHubChange } from '../../../shared/contentHubChange'
import { pageHidden, settled } from './useVisiblePolling'

/** 最后一条通知过后等这么久再刷；一直有通知也最多等这么久 */
const QUIET_MS = 1_500
const MAX_WAIT_MS = 5_000

/**
 * 内容中心一有变化就刷新，但一阵连着来的通知只刷一次；窗口看不见时只记下来，回来再刷一次。
 * `refresh` 收到的是受影响的那几块。
 */
export function createContentHubRefresher(areas: readonly ContentHubArea[], refresh: (dirty: Set<ContentHubArea>) => unknown) {
  const dirty = new Set<ContentHubArea>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let firstAt = 0
  let running = false
  let started = false

  function disarm() {
    clearTimeout(timer)
    timer = undefined
  }

  function arm() {
    disarm()
    if (!started || running || !dirty.size || pageHidden()) return
    timer = setTimeout(() => void flush(), Math.max(0, Math.min(QUIET_MS, firstAt + MAX_WAIT_MS - Date.now())))
  }

  async function flush() {
    disarm()
    if (!started || running || !dirty.size || pageHidden()) return
    const taken = new Set(dirty)
    dirty.clear()
    running = true
    await settled(() => refresh(taken))
    running = false
    arm()
  }

  function onVisibility() {
    if (pageHidden()) disarm()
    else void flush()
  }

  return {
    changed(change: ContentHubChange | undefined) {
      const hit = contentHubAreas(change).filter((area) => areas.includes(area))
      if (!hit.length) return
      if (!dirty.size) firstAt = Date.now()
      for (const area of hit) dirty.add(area)
      arm()
    },
    /** 页面自己正要全部重读：之前记下的不用再刷 */
    clear() {
      dirty.clear()
      disarm()
    },
    start() {
      if (started) return
      started = true
      document.addEventListener('visibilitychange', onVisibility)
    },
    stop() {
      started = false
      dirty.clear()
      disarm()
      document.removeEventListener('visibilitychange', onVisibility)
    },
  }
}

export function useContentHubChanges(areas: readonly ContentHubArea[], refresh: (dirty: Set<ContentHubArea>) => unknown) {
  const refresher = createContentHubRefresher(areas, refresh)
  let unsubscribe: (() => void) | undefined
  onMounted(() => {
    refresher.start()
    unsubscribe = window.api.contentHub.onChanged((change) => refresher.changed(change as ContentHubChange))
  })
  onBeforeUnmount(() => {
    unsubscribe?.()
    refresher.stop()
  })
  return { clear: refresher.clear }
}
