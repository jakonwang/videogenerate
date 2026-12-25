import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { StockJudgeInput, StockPanel, StockPanelApi } from '../../../../../shared/viralStockPanel'

/** 图画得慢，一分钟看一次就够 */
const EVERY = 60_000

/**
 * 「先挑图再拍」的图库：打开开关才读，页面离开或切到后台就停。
 * 旧版电脑、网页没有这几个方法：supported 是 false，界面整块不显示。
 */
export function useStockPanel(enabled: () => boolean) {
  const api = window.api.contentHub as unknown as Partial<StockPanelApi>
  const supported = typeof api.aiManagerStockPanel === 'function'
  const panel = shallowRef<StockPanel | null>(null)
  /** 正在提交的：哪一组、哪一款 */
  const busy = ref('')
  let timer: number | undefined
  let alive = true
  /** 提交过就加一：提交前发出去的读取，回来得晚也不能盖掉新的 */
  let turn = 0

  async function load() {
    window.clearTimeout(timer)
    if (!alive || !supported || !enabled()) return
    if (!document.hidden && !busy.value) {
      const mine = turn
      try {
        const next = await api.aiManagerStockPanel!()
        if (alive && mine === turn && next && Array.isArray(next.rows) && Array.isArray(next.waiting)) panel.value = next
      } catch { /* 读不到就留着上次的，下次再试 */ }
    }
    if (!alive) return
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void load(), EVERY)
  }

  /** 同一时间只交一件；没成就原样抛出去，由界面提示 */
  async function send(key: string, action: () => Promise<StockPanel>) {
    if (busy.value) return false
    busy.value = key
    turn += 1
    try {
      const next = await action()
      if (next && Array.isArray(next.rows) && Array.isArray(next.waiting)) panel.value = next
      return true
    } finally {
      turn += 1
      busy.value = ''
    }
  }
  const judge = (input: StockJudgeInput) => send(input.groupId, () => api.aiManagerStockJudge!({ groupId: input.groupId, images: { ...input.images } }))
  const restart = (productId: string) => send(`restart:${productId}`, () => api.aiManagerStockRestart!(productId))

  const onVisible = () => { if (!document.hidden) void load() }
  onMounted(() => { void load(); document.addEventListener('visibilitychange', onVisible) })
  watch(enabled, (on) => { if (on) void load(); else { window.clearTimeout(timer); panel.value = null } })
  onBeforeUnmount(() => {
    alive = false
    window.clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisible)
  })
  return { supported, panel, busy, judge, restart }
}

/** 后台给的原因是中文；别的（英文报错、代码）普通人看不懂，不放出来 */
export function plainReason(cause: unknown) {
  const text = String((cause as Error)?.message || cause || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  return /\p{Script=Han}/u.test(text) ? text : ''
}
