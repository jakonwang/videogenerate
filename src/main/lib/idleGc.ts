import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

/**
 * 后台线程专用：闲下来就把用完的内存还回去。
 * 线程没活时 V8 不会自己回收，读过一次大报表，几十上百 MB 就一直占着。只停这个线程十几到一两百毫秒，不要在主线程用。
 */
export function createIdleGc(beforeCollect: () => void = () => undefined, waitMs = 45_000) {
  let collect: (() => void) | undefined
  let timer: NodeJS.Timeout | undefined
  let busy = 0
  const run = () => {
    try {
      beforeCollect()
      if (!collect) {
        setFlagsFromString('--expose-gc')
        collect = runInNewContext('gc') as () => void
      }
      collect()
    } catch { /* 回收不了就算了，不影响干活 */ }
  }
  return {
    begin() {
      busy += 1
      clearTimeout(timer)
    },
    end() {
      busy = Math.max(0, busy - 1)
      if (busy) return
      clearTimeout(timer)
      timer = setTimeout(run, waitMs)
      timer.unref()
    },
  }
}
