import { ref, shallowRef, watch } from 'vue'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubSample } from '../../../../../shared/creatorHub'
import type { SampleEffectPage, SampleEffectRow } from '../../../../../shared/creatorSamples'

/** 这位达人在本店的寄样记录。first = 第一次要样品，none = 没寄过（以前申请过，或说不准是不是第一次） */
export type SampleRecord = { state: 'loading' | 'failed' | 'first' | 'none' } | { state: 'ok'; row: SampleEffectRow }

const FRESH_MS = 5 * 60_000

/**
 * 审核时看「本店寄几发几、赚多少」，和「样品效果」是同一份数据（同一个缓存）。
 * 算起来慢：由页面在自己的内容出来后再叫 load()，读不到也不影响审核。
 */
export function useSampleRecords(shopId: () => string | undefined) {
  const page = shallowRef<SampleEffectPage | null>(null)
  const rows = shallowRef(new Map<string, SampleEffectRow>())
  const failed = ref(false)
  const { run } = usePageLoader()
  let loadedAt = 0
  let wanted = 0
  watch(shopId, () => { wanted += 1; page.value = null; rows.value = new Map(); failed.value = false; loadedAt = 0 }, { flush: 'sync' })

  async function load() {
    if (Date.now() - loadedAt < FRESH_MS) return
    loadedAt = Date.now()
    const id = shopId()
    const mine = wanted
    failed.value = false
    try {
      await run(`creator:samplesEffect:${id || ''}`, () => window.api.tiktokCreatorHub.samplesEffect(id), (value) => {
        if (mine !== wanted) return
        page.value = value
        rows.value = new Map(value.rows.map((row) => [`${row.shopId}:${row.creatorId}`, row]))
      })
    } catch {
      if (mine !== wanted) return
      failed.value = true
      loadedAt = 0
    }
  }
  /** known：这位达人在本店的全部申请；不知道就别传，免得把老达人说成第一次 */
  function recordOf(sample: CreatorHubSample, known?: CreatorHubSample[]): SampleRecord {
    if (!page.value) return { state: failed.value ? 'failed' : 'loading' }
    const row = rows.value.get(`${sample.shopId}:${sample.creatorId}`)
    if (row) return { state: 'ok', row }
    return { state: known?.length && known.every((item) => item.stage === 'pending_review') ? 'first' : 'none' }
  }
  return { load, recordOf }
}
