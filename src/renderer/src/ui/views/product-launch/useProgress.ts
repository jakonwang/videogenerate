import { computed, ref, shallowRef } from 'vue'
import { can } from '@/lib/teamAccess'
import { useVisiblePolling } from '@/composables/useVisiblePolling'
import type { BrandTemplatesState } from '../../../../../shared/brandTemplates'
import type { ListingDraftView } from '../../../../../shared/listingDraft'
import { countStates, progressRows, type LaunchJobView } from './progressRows'

/**
 * 商品管理里几页共用的一份数据：上新任务、做图记录、上架草稿。
 * 「进度」标签上的数字也从这里来；有东西在做才刷得勤。
 */
export function useProgress() {
  const api = window.api
  const withLaunch = Boolean(api?.productLaunch) && can('productLaunch.list')
  const withBrand = Boolean(api?.brandTemplates) && can('brandTemplates.state')
  const withDrafts = Boolean(api?.listingDrafts)
  const jobs = shallowRef<LaunchJobView[]>([])
  const brand = shallowRef<BrandTemplatesState | null>(null)
  const drafts = shallowRef<ListingDraftView[]>([])
  const loaded = ref(false)
  const error = ref('')

  async function load() {
    const [nextJobs, nextBrand, nextDrafts] = await Promise.allSettled([withLaunch ? api.productLaunch.list() : [], withBrand ? api.brandTemplates.state() : null, withDrafts ? api.listingDrafts.list() : []])
    if (nextJobs.status === 'fulfilled') jobs.value = nextJobs.value
    if (nextBrand.status === 'fulfilled') brand.value = nextBrand.value
    if (nextDrafts.status === 'fulfilled') drafts.value = nextDrafts.value
    const failed = [nextJobs, nextBrand, nextDrafts].find((result): result is PromiseRejectedResult => result.status === 'rejected')
    error.value = failed ? messageOf(failed.reason) : ''
    loaded.value = true
  }

  const rows = computed(() => progressRows({ jobs: jobs.value, brands: brand.value?.items || [], drafts: drafts.value }))
  const counts = computed(() => countStates(rows.value))
  /** 还没做完的，数字显示在「进度」上 */
  const open = computed(() => counts.value.all - counts.value.done)
  useVisiblePolling(load, { immediate: true, interval: () => (counts.value.making ? 5_000 : 15_000) })
  return { rows, counts, open, brand, drafts, loaded, error, load }
}
export type ProgressStore = ReturnType<typeof useProgress>

export const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
