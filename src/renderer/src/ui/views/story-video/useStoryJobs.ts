import { computed, reactive, ref, shallowRef } from 'vue'
import { useVisiblePolling } from '@/composables/useVisiblePolling'
import { notify } from '@/lib/askUser'
import { storyBusy, type StoryJob } from '../../../../../shared/storyVideo'

/** 商品库里这里用得到的几项 */
export type StoryProduct = { id: string; name: string; type?: string; images?: unknown[]; coverImagePath?: string; imageUrl?: string; image?: string; cover_url?: string; image_url?: string }

/** 列表页、项目页共用：定时读任务、点按钮时防连点、操作结果马上显示 */
export function useStoryJobs() {
  const jobs = shallowRef<StoryJob[]>([])
  const loaded = ref(false)
  const loadFailed = ref(false)
  const products = shallowRef<StoryProduct[]>([])
  const costs = shallowRef<Record<string, { yuan: number; unpriced: number; est: boolean }>>({})
  const acting = reactive(new Set<string>())
  /** 改过几次：读列表途中点了按钮，那份列表就是旧的，不能盖回来 */
  let edits = 0
  let costsAt = 0

  async function loadCosts() {
    if (Date.now() - costsAt < 30_000) return
    costsAt = Date.now()
    costs.value = (await window.api.storyVideo.costs().catch(() => null)) ?? {}
  }

  async function load() {
    const at = edits
    try {
      const list = await window.api.storyVideo.list()
      if (at === edits) jobs.value = Array.isArray(list) ? list : []
      loadFailed.value = false
    } catch (error) {
      loadFailed.value = true
      console.warn('[story-video] list failed', error)
    }
    loaded.value = true
    void loadCosts()
  }

  function put(job: StoryJob) {
    const at = jobs.value.findIndex((item) => item.id === job.id)
    jobs.value = at < 0 ? [job, ...jobs.value] : jobs.value.map((item) => (item.id === job.id ? job : item))
  }

  /** 做成了返回 true；同一个 key 没做完不再做 */
  async function run(key: string, action: () => Promise<StoryJob | void>): Promise<boolean> {
    if (acting.has(key)) return false
    acting.add(key)
    edits += 1
    try {
      const job = await action()
      edits += 1
      if (job && typeof job === 'object') put(job)
      else await load()
      return true
    } catch (error) {
      edits += 1
      notify(String((error as Error)?.message || error), 'error')
      void load()
      return false
    } finally {
      acting.delete(key)
    }
  }

  async function loadProducts() {
    products.value = ((await window.api.products.list()) as StoryProduct[] | null) ?? []
  }
  // 只为了小图和名字，读不到就用占位图标
  loadProducts().catch((error) => console.warn('[story-video] products failed', error))

  useVisiblePolling(load, { immediate: true, interval: () => (loadFailed.value || jobs.value.some(storyBusy) ? 3000 : 15_000) })

  const photos = computed(() => new Map(products.value.map((item) => [item.id, item.coverImagePath || item.imageUrl || item.image || item.cover_url || item.image_url || ''])))
  return { jobs, loaded, loadFailed, products, loadProducts, photos, costs, acting, load, run }
}
