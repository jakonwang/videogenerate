import { computed, onBeforeUnmount, ref, watch } from 'vue'

/** 让浏览器先画一下、处理点击，再接着干 */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve))

/** 主进程分段传来的几千行：一段段解析，中间让出 */
export async function parseRows<T>(parts: string[]): Promise<T[]> {
  const out: T[] = []
  for (const part of parts) {
    await breathe()
    out.push(...(JSON.parse(part) as T[]))
  }
  await breathe()
  return out
}

/**
 * 刚打开页面、数据刚到时，表格先画看得见的几行，剩下的分几帧补上：一次画满 20 行要卡 0.1 秒以上。
 * 只在从没有到有的那一次分批；翻页、筛选照常一次换完，不会闪。
 */
export function useRowBatches<T>(rows: () => T[], first = 7, step = 5) {
  const limit = ref(first)
  let frame = 0
  const grow = () => {
    frame = 0
    if (limit.value >= rows().length) { limit.value = Infinity; return }
    limit.value += step
    frame = requestAnimationFrame(grow)
  }
  watch(() => rows().length > 0, (has, had) => {
    cancelAnimationFrame(frame)
    frame = 0
    // 打开页面时数据已经有了：搭页面这一下先不画行，下一帧开始补；数据后到的，先画前几行
    limit.value = has && had === undefined ? 0 : first
    if (has) frame = requestAnimationFrame(() => { limit.value ||= first; frame = requestAnimationFrame(grow) })
  }, { immediate: true })
  onBeforeUnmount(() => cancelAnimationFrame(frame))
  return computed(() => (limit.value === Infinity ? rows() : rows().slice(0, limit.value)))
}

/**
 * 达人名字、视频标题里有越南文、表情和各种花体字，第一次用到要现找字体，会让第一张表卡 0.1 秒。
 * 打开达人管理后趁空闲先找好；一次软件运行只做一遍。返回取消函数。
 */
let fontsWarmed = false
export function warmTableFonts(host: () => HTMLElement | null | undefined) {
  if (fontsWarmed) return () => undefined
  const samples = ['Bông tai ngôi sao đính đá Đẹp ộ ữ ỹ 0123456789.,%₫@#·-', '粉丝 值得投 已要码 发布 样品', '🐟💦✨❤️🇻🇳', '🦢🌸❗️⭐', '˚₊‧꒰ა♡໒꒱', '𝓛𝓲𝓷 𝐋𝐢𝐧 ᴠɴ', 'ก한あ']
  // 和表格里用到的一样：名字 600、说明 12 号、单元格和数字
  const kinds: Array<[tag: string, className: string]> = [['span', 'vg-list__title'], ['span', 'vg-list__sub'], ['td', 'num'], ['span', 'vg-stat__value']]
  const jobs = kinds.flatMap(([tag, className]) => samples.map((text) => ({ tag, className, text })))
  let timer: ReturnType<typeof setTimeout> | undefined
  const next = () => {
    const root = host()
    const job = jobs.shift()
    if (!root || !job) { fontsWarmed = !job; return }
    const box = document.createElement('div')
    box.setAttribute('aria-hidden', 'true')
    box.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
    const table = document.createElement('table')
    table.className = 'vg-table vg-table--compact'
    const cell = table.insertRow().insertCell()
    if (job.tag === 'td') { cell.className = job.className; cell.textContent = job.text } else {
      const span = document.createElement('span')
      span.className = job.className
      span.textContent = job.text
      cell.append(span)
    }
    box.append(table)
    root.append(box)
    void box.offsetWidth
    box.remove()
    timer = setTimeout(next, 16)
  }
  timer = setTimeout(next, 600)
  return () => clearTimeout(timer)
}
