/** 卡片网格翻页：每页条数跟着一行几个走，凑成整行，免得除最后一页外末行空着几格。 */
import { computed, onBeforeUnmount, ref, watch, type Ref } from 'vue'

/** 不少于 base 的最小整行数：24 条一行 5 个 → 25 */
const fullRowSize = (base: number, columns: number) => (columns > 1 ? Math.ceil(base / columns) * columns : base)

/** 网格现在一行几个；还没量到时为 0 */
function useGridColumns(grid: Ref<HTMLElement | null>) {
  const columns = ref(0)
  let observer: ResizeObserver | null = null
  let frame = 0
  watch(grid, (element) => {
    observer?.disconnect()
    observer = null
    if (!element) return
    const measure = () => {
      if (!element.clientWidth) return
      const tracks = getComputedStyle(element).gridTemplateColumns
      columns.value = tracks && tracks !== 'none' ? tracks.trim().split(/\s+/).length : 0
    }
    // 等下一帧再改：在回调里当场改列表，浏览器会报 ResizeObserver loop
    observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    })
    observer.observe(element)
    measure()
  }, { flush: 'post' })
  onBeforeUnmount(() => {
    cancelAnimationFrame(frame)
    observer?.disconnect()
  })
  return columns
}

/**
 * grid 绑在卡片网格上；choices 是原来的条数选项，base 是用户选的那一档（记住设置时存它）。
 * 返回的 pageSize / sizes 直接给翻页条用。切到列表视图时传 active: () => false，按原来的条数。
 * 要写在「页码超了就退回最后一页」的 watch 前面。
 */
export function useFullRowPaging(options: { grid: Ref<HTMLElement | null>; page: Ref<number>; base: Ref<number>; choices: readonly number[]; active?: () => boolean }) {
  const { grid, page, base, choices } = options
  const columns = useGridColumns(grid)
  const fit = (size: number) => (options.active?.() === false ? size : fullRowSize(size, columns.value))
  const sizes = computed(() => [...new Set(choices.map(fit))])
  const pageSize = computed({
    get: () => fit(base.value),
    set: (size) => {
      const choice = choices.find((item) => fit(item) === size)
      if (choice === undefined || choice === base.value) return
      base.value = choice
      page.value = 1
    },
  })
  // 窗口变宽窄：停在内容最接近的那一页，24 → 25 条时第 2 页还是第 2 页
  watch(pageSize, (size, previous) => { page.value = Math.round(((page.value - 1) * previous) / size) + 1 })
  return { pageSize, sizes }
}
