import { computed, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'

/**
 * 长列表：只画看得见的几行，数据也只取看得见的几页。两万个商品滚动、搜索都不卡。
 * 列表、大图、按款式三种看法共用：一行放 perRow 个，每行高 rowHeight。
 */
const PAGE = 60
/** 记住最近看过的几页，再远的丢掉，内存不会越滚越大 */
const KEEP_PAGES = 30
const OVERSCAN = 4

export function useVirtualPages<T>(options: {
  scroller: Ref<HTMLElement | null>
  perRow: Ref<number>
  rowHeight: Ref<number>
  fetch: (offset: number, limit: number) => Promise<{ rows: T[]; total: number }>
  onError?: (error: unknown) => void
}) {
  const total = ref(0)
  const loaded = ref(false)
  const items = shallowRef(new Map<number, T>())
  const scrollTop = ref(0)
  const height = ref(0)
  let token = 0
  const pending = new Set<number>()
  let frame = 0

  const lines = computed(() => Math.ceil(total.value / options.perRow.value))
  const totalHeight = computed(() => lines.value * options.rowHeight.value)
  const first = computed(() => Math.max(0, Math.min(lines.value - 1, Math.floor(scrollTop.value / options.rowHeight.value) - OVERSCAN)))
  const last = computed(() => Math.min(lines.value, Math.ceil((scrollTop.value + height.value) / options.rowHeight.value) + OVERSCAN))
  /** 行是循环用的：滚动时只换内容，不新建也不删除。全局样式很多，增删元素会让每一帧都重算 */
  const pool = computed(() => Math.ceil(height.value / options.rowHeight.value) + OVERSCAN * 2 + 2)
  /** 现在要画的：index 是它在整个列表里的位置，slot 是用哪一个行元素，item 还没取到时先画占位 */
  const visible = computed(() => {
    const out: Array<{ index: number; slot: number; line: number; column: number; item: T | undefined }> = []
    for (let line = first.value; line < last.value; line += 1) {
      for (let column = 0; column < options.perRow.value; column += 1) {
        const index = line * options.perRow.value + column
        if (index < total.value) out.push({ index, slot: (line % pool.value) * options.perRow.value + column, line, column, item: items.value.get(index) })
      }
    }
    return out
  })

  const pagesInView = () => {
    const from = Math.floor((first.value * options.perRow.value) / PAGE)
    const to = Math.floor(Math.max(0, last.value * options.perRow.value - 1) / PAGE)
    return Array.from({ length: Math.max(1, to - from + 1) }, (_, index) => from + index)
  }

  async function loadPage(page: number) {
    const current = token
    pending.add(page)
    try {
      const result = await options.fetch(page * PAGE, PAGE)
      if (current !== token) return
      const next = new Map(items.value)
      result.rows.forEach((row, index) => next.set(page * PAGE + index, row))
      const near = pagesInView()[0]
      if (next.size > PAGE * KEEP_PAGES) for (const key of next.keys()) if (Math.abs(Math.floor(key / PAGE) - near) > KEEP_PAGES / 2) next.delete(key)
      items.value = next
      total.value = result.total
    } catch (error) {
      if (current === token) options.onError?.(error)
    } finally {
      if (current === token) pending.delete(page)
    }
  }

  function ensure() {
    if (!loaded.value) return
    for (const page of pagesInView()) {
      if (page * PAGE >= total.value || pending.has(page)) continue
      const end = Math.min(total.value, (page + 1) * PAGE)
      for (let index = page * PAGE; index < end; index += 1) {
        if (items.value.has(index)) continue
        void loadPage(page)
        break
      }
    }
  }

  /** 重新取。先取到再换上去，画面不闪；top = 回到最上面（换了筛选、搜索、排序） */
  async function reload(top = false) {
    token += 1
    const current = token
    pending.clear()
    const pages = top ? [0] : pagesInView()
    try {
      const results = await Promise.all(pages.map((page) => options.fetch(page * PAGE, PAGE)))
      if (current !== token) return
      const next = new Map<number, T>()
      results.forEach((result, at) => result.rows.forEach((row, index) => next.set(pages[at] * PAGE + index, row)))
      if (top && options.scroller.value) {
        options.scroller.value.scrollTop = 0
        scrollTop.value = 0
      }
      items.value = next
      total.value = results[0].total
      loaded.value = true
      ensure()
    } catch (error) {
      if (current === token) options.onError?.(error)
    }
  }

  /** 换了看法：旧数据的样子对不上，先清掉 */
  function clear() {
    token += 1
    pending.clear()
    items.value = new Map()
    total.value = 0
    loaded.value = false
  }

  function onScroll() {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      scrollTop.value = options.scroller.value?.scrollTop || 0
    })
  }

  /** 让第 index 个出现在画面里（键盘上下移动用） */
  function reveal(index: number) {
    const box = options.scroller.value
    if (!box) return
    const top = Math.floor(index / options.perRow.value) * options.rowHeight.value
    if (top < box.scrollTop) box.scrollTop = top
    else if (top + options.rowHeight.value > box.scrollTop + box.clientHeight) box.scrollTop = top + options.rowHeight.value - box.clientHeight
  }

  /** 列表盒子的大小变了（窗口缩放、右侧面板打开） */
  const width = ref(0)
  let observer: ResizeObserver | null = null
  let sizeFrame = 0
  watch(options.scroller, (box) => {
    observer?.disconnect()
    if (!box) return
    // 等下一帧再改：在回调里当场改列表，浏览器会报 ResizeObserver loop
    observer = new ResizeObserver(() => {
      cancelAnimationFrame(sizeFrame)
      sizeFrame = requestAnimationFrame(() => {
        // 详情页盖住列表时宽高是 0，保持原样，回来时不用重排
        if (!box.clientHeight) return
        height.value = box.clientHeight
        width.value = box.clientWidth
      })
    })
    observer.observe(box)
  })
  watch([first, last, total, () => options.perRow.value], ensure)
  onBeforeUnmount(() => {
    token += 1
    observer?.disconnect()
    cancelAnimationFrame(frame)
    cancelAnimationFrame(sizeFrame)
  })

  return { total, loaded, items, visible, totalHeight, width, scrollTop, onScroll, reload, reveal, clear }
}
