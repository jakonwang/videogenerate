import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { AiManagerSettings, AiManagerState } from '../../../../../shared/aiManager'

/**
 * AI 店长的数据：读状态、店长在看或有事在跑时每 6 秒刷新一次，其他页面改了（批准、跑完）也会收到通知刷新。
 * 首页卡片和店长页共用。
 */
export function useAiManager() {
  const state = ref<AiManagerState | null>(null)
  const loading = ref(false)
  const busy = ref('')
  const error = ref('')
  let timer: number | undefined
  let unsubscribe: (() => void) | undefined

  const clean = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  const pendingOnly = computed(() => (state.value?.pending || []).filter((item) => item.status === 'pending'))
  const busyWork = computed(() => Boolean(state.value?.running || state.value?.pending.some((item) => item.status === 'running') || state.value?.actions.some((item) => item.status === 'running')))

  async function load() {
    loading.value = true
    try {
      state.value = await window.api.contentHub.aiManagerState()
      error.value = ''
    } catch (cause) {
      error.value = clean(cause)
    } finally {
      loading.value = false
    }
    window.clearTimeout(timer)
    if (busyWork.value) timer = window.setTimeout(() => void load(), 6000)
  }

  async function act<T>(key: string, action: () => Promise<T>): Promise<T | undefined> {
    busy.value = key
    error.value = ''
    try {
      return await action()
    } catch (cause) {
      error.value = clean(cause)
      return undefined
    } finally {
      busy.value = ''
      await load()
    }
  }

  const api = () => window.api.contentHub
  const run = () => act('run', async () => { state.value = await api().aiManagerRun() })
  const approve = (id: string) => act(id, () => api().aiManagerApprove(id))
  const approveAll = () => act('all', () => api().aiManagerApproveAll())
  const skip = (id: string) => act(id, () => api().aiManagerSkip(id))
  const undo = (actionId: string) => act(actionId, () => api().aiManagerUndo(actionId))
  const save = (patch: Partial<AiManagerSettings>) => act('settings', () => api().aiManagerSaveSettings(patch))

  onMounted(() => {
    void load()
    unsubscribe = window.api.contentHub.onChanged?.((event: { kind?: string }) => {
      if (!event?.kind || ['aiManager', 'run', 'review', 'sync'].includes(event.kind)) void load()
    })
  })
  onBeforeUnmount(() => {
    window.clearTimeout(timer)
    unsubscribe?.()
  })

  return { state, loading, busy, error, pendingOnly, load, run, approve, approveAll, skip, undo, save }
}

export const AREA_TONE: Record<string, string> = { content: 'vg-pill--accent', publish: 'vg-pill--violet', ads: 'vg-pill--blue' }

export function formatMoney(value: number) {
  return Math.round(value || 0).toLocaleString()
}
