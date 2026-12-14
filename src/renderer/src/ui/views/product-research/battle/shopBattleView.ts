import { formatBig } from '../../../../../../shared/shopBattle'

/** 报告看板的小工具：坐标轴刻度、价格区间、甜甜圈图 */

/** 让坐标轴最大值落在好看的整数上，返回 0..max 的 5 段刻度 */
export function niceTicks(max: number, parts = 5): number[] {
  if (!(max > 0)) return [0, 1]
  const raw = max / parts
  const base = 10 ** Math.floor(Math.log10(raw))
  const step = ([1, 2, 2.5, 5, 10].find((item) => item * base >= raw) ?? 10) * base
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step)
}

/** 坐标轴上的金额：去掉多余的 .00 */
export const axisMoney = (value: number, currency: string) =>
  value <= 0 ? '0' : formatBig(value, currency).replace(/\.0+(?=\s)/, '').replace(/(\.\d)0(?=\s)/, '$1')

/** 「160,200 ₫ - 418,320 ₫」→「16.02 – 41.83 万₫」 */
export function priceRange(text: string, currency: string): string {
  const nums = (text.match(/\d[\d,.]*/g) || []).map((item) => Number(item.replace(/,/g, ''))).filter((item) => item > 0)
  if (!nums.length) return text || '—'
  const parts = [...new Set(nums.slice(0, 2))].map((item) => formatBig(item, currency))
  if (parts.length === 2) {
    const unit = parts[0].replace(/^[\d.]+\s?/, '')
    if (unit && parts[1].endsWith(unit)) return `${parts[0].slice(0, -unit.length).trim()} – ${parts[1]}`
  }
  return parts.join(' – ')
}

/** 甜甜圈图每段的 stroke-dasharray / offset（周长按 100 算） */
export function donutSegments<T extends { share: number }>(rows: T[]): Array<T & { dash: string; offset: number }> {
  const total = rows.reduce((sum, row) => sum + row.share, 0) || 1
  let start = 0
  return rows.map((row) => {
    const length = (row.share / total) * 100
    const segment = { ...row, dash: `${Math.max(0, length - 0.6)} ${100 - Math.max(0, length - 0.6)}`, offset: -start }
    start += length
    return segment
  })
}

export const DONUT_COLORS = ['var(--theme-accent)', 'var(--prd-blue)', 'var(--prd-amber)', 'var(--prd-violet, #8b7cf6)', 'var(--theme-text-muted)']
const CHANNEL_COLOR: Record<string, string> = { 商品卡: DONUT_COLORS[0], 店铺自营号: DONUT_COLORS[1], 直播: DONUT_COLORS[1], 达人带货: DONUT_COLORS[2], 视频: DONUT_COLORS[2] }
export const channelColor = (label: string, index = 0) => CHANNEL_COLOR[label] || DONUT_COLORS[Math.min(index, DONUT_COLORS.length - 1)]
/** 渠道名在看板上写短一点 */
export const channelShort = (label: string) => ({ 店铺自营号: '自营号', 达人带货: '达人' } as Record<string, string>)[label] || label

/** 「款式：红马挂件项链…」拆成小标题和正文 */
export function splitPoint(text: string): { head: string; body: string } {
  const index = text.indexOf('：')
  return index > 0 && index <= 22 ? { head: text.slice(0, index), body: text.slice(index + 1) } : { head: '', body: text }
}

/** 把一句话里的数字（带单位）挑出来高亮：返回分好段的文字 */
const NUMBER_RE = /(\d[\d.,]*\s*(?:%|亿盾|万盾|亿|万件|万|件|款|天|个月|名|人|倍|场|条|年|月|日)?)/g
export function highlightParts(text: string): Array<{ text: string; hl: boolean }> {
  return (text || '').split(NUMBER_RE).filter(Boolean).map((part) => ({ text: part, hl: /^\d/.test(part) }))
}

/** 指标卡里的走势小图：values 画进 w×h，返回折线和面积路径 */
export function sparkPaths(values: number[], w = 300, h = 40): { line: string; area: string } | null {
  if (values.length < 2) return null
  const max = Math.max(...values, 0) || 1
  const points = values.map((value, index) => [(index / (values.length - 1)) * w, h - 2 - (Math.max(0, value) / max) * (h - 6)])
  const line = points.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  return { line, area: `${line} L${w} ${h} L0 ${h} Z` }
}

/** 店铺阶段：按月销售额判断它现在处在哪一段（起步 / 增长 / 爆发 / 高峰 / 回落） */
export const LIFE_STAGES = ['起步', '增长', '爆发', '高峰', '回落'] as const
export function lifeStage(months: Array<{ month: string; days: number; amount: number }>): { index: number; name: string; ratio: number; month: string } | undefined {
  const full = months.filter((item) => item.days >= 28)
  const last = full[full.length - 1]
  const peak = months.reduce<(typeof months)[number] | undefined>((best, item) => (!best || item.amount > best.amount ? item : best), undefined)
  if (!last || !peak || peak.amount <= 0) return undefined
  const ratio = last.amount / peak.amount
  const avg = (list: typeof full) => list.reduce((sum, item) => sum + item.amount, 0) / Math.max(1, list.length)
  const recent = avg(full.slice(-3))
  const before = avg(full.slice(-6, -3))
  const rising = before > 0 && recent > before * 1.15
  let index: number
  if (full.filter((item) => item.amount > 0).length < 4) index = 0
  else if (ratio >= 0.8) index = rising && before > 0 && recent > before * 1.6 ? 2 : 3
  else index = rising ? 1 : 4
  return { index, name: LIFE_STAGES[index], ratio, month: last.month }
}

/** 等报告里的图片都加载完（最多等 12 秒），屏幕外的图要先改成立即加载 */
export async function waitForImages(root: HTMLElement, timeout = 12_000): Promise<void> {
  const images = [...root.querySelectorAll('img')]
  images.forEach((img) => { img.loading = 'eager' })
  const pending = images.filter((img) => !img.complete).map((img) => new Promise<void>((resolve) => {
    img.addEventListener('load', () => resolve(), { once: true })
    img.addEventListener('error', () => resolve(), { once: true })
  }))
  await Promise.race([Promise.all(pending), new Promise((resolve) => setTimeout(resolve, timeout))])
}

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** 页面宽 1240px、A4 比例；软件里的整页滚动样式（html/body 高度锁死）要放开，否则只打出第一页 */
const PRINT_CSS = `
@page { size: 1240px 1754px; margin: 0; }
html, body { height: auto !important; min-height: 0 !important; overflow: visible !important; margin: 0 !important; background: var(--theme-root) !important; }
body { width: 1240px; padding: 40px 44px 48px; box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.sbr-card, .sbr-kpis > div, .sbr-banner, .sbr-detail, .sbr-ai .sbr-sub, .sbr-table tr, .sbr-points li { break-inside: avoid; }
.sbr-print-title { break-before: page; }
section.sbr-pane:first-of-type > .sbr-print-title { break-before: auto; }
`

/** 把屏幕外排好的报告连同当前所有样式拼成一份独立 HTML */
export function buildPrintHtml(body: string, title: string): string {
  let css = ''
  const links: string[] = []
  for (const sheet of [...document.styleSheets]) {
    try {
      css += [...sheet.cssRules].map((rule) => rule.cssText).join('\n') + '\n'
    } catch {
      if (sheet.href) links.push(`<link rel="stylesheet" href="${escapeAttr(sheet.href)}">`)
    }
  }
  const htmlAttrs = [...document.documentElement.attributes].map((attr) => `${attr.name}="${escapeAttr(attr.value)}"`).join(' ')
  const content = body.replace(/\sloading="lazy"/g, '').replace(/<!--[\s\S]*?-->/g, '')
  return `<!DOCTYPE html><html ${htmlAttrs}><head><meta charset="utf-8"><base href="${escapeAttr(location.href)}"><title>${title.replace(/</g, '&lt;')}</title>${links.join('')}<style>${css}</style><style>${PRINT_CSS}</style></head><body class="${escapeAttr(document.body.className)}">${content}</body></html>`
}
