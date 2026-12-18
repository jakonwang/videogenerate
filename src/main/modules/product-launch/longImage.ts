/**
 * 一键上新 · 详情长图：750 宽，首屏大图 + 标题卖点、四个卖点卡、细节图、尺寸材质表、保养。
 * 字由 AI 按国家语言写，这里只排版：字转成路径再画（不依赖系统渲染），每个字挑能显示它的字体，
 * 泰语这种不带空格的语言按词折行。整张存一份，再按 LAUNCH_LONG_SLICE 切成几张放进商品详情。
 */
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as fontkitModule from 'fontkit'
import sharp from 'sharp'
import { listBundledFontFiles } from '../../lib/fontResolve'
import { LAUNCH_LONG_SLICE, LAUNCH_LONG_WIDTH, launchMarketOf, type LaunchDetailCopy, type LaunchMarket } from '../../../shared/productLaunch'

const fontkit = fontkitModule as unknown as { openSync: (path: string) => any }
const W = LAUNCH_LONG_WIDTH
const PAD = 28
const GAP = 16
const JPEG = { quality: 90, chromaSubsampling: '4:4:4' } as const

export type LongStyle = 'paper' | 'ink'
const PALETTES: Record<LongStyle, { bg: string; card: string; line: string; ink: string; soft: string; accent: string }> = {
  paper: { bg: '#fbf6f2', card: '#ffffff', line: '#eadfd6', ink: '#4a3a31', soft: '#8a776b', accent: '#a5522f' },
  ink: { bg: '#101618', card: '#182124', line: '#26343a', ink: '#e8eeee', soft: '#93a3a6', accent: '#3fd0b0' },
}

type Weight = 'regular' | 'bold'
type Opened = { font: any; has: (cp: number) => boolean }
const cache = new Map<Weight, Opened[]>()

function open(path: string, variation?: Record<string, number>): Opened | null {
  if (!existsSync(path)) return null
  try {
    let font = fontkit.openSync(path)
    if (variation && font.variationAxes && Object.keys(font.variationAxes).length) font = font.getVariation(variation)
    return { font, has: (cp: number) => font.hasGlyphForCodePoint(cp) }
  } catch {
    return null
  }
}

/** 按顺序试：粗体先用 Roboto 700 / Windows 粗体；泰文、中文各有兜底 */
async function fonts(weight: Weight): Promise<Opened[]> {
  const hit = cache.get(weight)
  if (hit) return hit
  const win = join(process.env.WINDIR || 'C:\\Windows', 'Fonts')
  const bundled = (await listBundledFontFiles()).files
  const pick = (pattern: RegExp) => bundled.filter((file) => pattern.test(file))
  const list: Array<Opened | null> = weight === 'bold'
    ? [
        ...pick(/Roboto-VariableFont/i).map((path) => open(path, { wght: 700 })),
        open(join(win, 'segoeuib.ttf')),
        open(join(win, 'arialbd.ttf')),
        open(join(win, 'LeelaUIb.ttf')),
      ]
    : [
        ...pick(/NotoSans-Regular\.ttf$/i).map((path) => open(path)),
        open(join(win, 'segoeui.ttf')),
        open(join(win, 'arial.ttf')),
      ]
  // 两种粗细共用的兜底：泰文、中文、再退回常规体
  list.push(
    ...pick(/NotoSansThai-Regular\.ttf$/i).map((path) => open(path)),
    open(join(win, weight === 'bold' ? 'LeelaUIb.ttf' : 'LeelawUI.ttf')),
    open(join(win, 'tahoma.ttf')),
    ...pick(/NotoSansSC-Regular\.otf$/i).map((path) => open(path)),
    open(join(win, 'msyh.ttc')),
  )
  if (weight === 'bold') list.push(...(await fonts('regular')))
  const ready = list.filter((item): item is Opened => Boolean(item))
  if (!ready.length) throw new Error('找不到排详情长图用的字体')
  cache.set(weight, ready)
  return ready
}

/** 一段字切成「同一个字体」的几段 */
function runs(list: Opened[], value: string) {
  const out: Array<{ font: any; text: string }> = []
  for (const char of value) {
    const cp = char.codePointAt(0) || 0
    const whitespace = /\s/.test(char)
    const last = out[out.length - 1]
    const opened = whitespace && last ? null : list.find((item) => item.has(cp)) || list[0]
    if (last && (opened === null || last.font === opened.font)) last.text += char
    else out.push({ font: opened!.font, text: char })
  }
  return out
}

async function measure(value: string, size: number, weight: Weight) {
  let width = 0
  for (const run of runs(await fonts(weight), value)) {
    const layout = run.font.layout(run.text)
    const scale = size / run.font.unitsPerEm
    width += layout.positions.reduce((sum: number, pos: any) => sum + pos.xAdvance * scale, 0)
  }
  return width
}

type TextOptions = { x: number; y: number; size: number; fill: string; weight?: Weight; align?: 'left' | 'center' | 'right'; maxWidth?: number; opacity?: number }

/** 一行字 → svg 路径；y 是基线；超过 maxWidth 就缩小字号 */
async function line(value: string, options: TextOptions) {
  if (!value.trim()) return ''
  const weight = options.weight || 'regular'
  let size = options.size
  let width = await measure(value, size, weight)
  if (options.maxWidth && width > options.maxWidth) {
    size *= options.maxWidth / width
    width = options.maxWidth
  }
  let x = options.x - (options.align === 'center' ? width / 2 : options.align === 'right' ? width : 0)
  const parts: string[] = []
  for (const run of runs(await fonts(weight), value)) {
    const layout = run.font.layout(run.text)
    const scale = size / run.font.unitsPerEm
    layout.glyphs.forEach((glyph: any, index: number) => {
      const pos = layout.positions[index]
      const d = glyph.path.toSVG()
      if (d) parts.push(`<path transform="translate(${(x + pos.xOffset * scale).toFixed(2)} ${(options.y - pos.yOffset * scale).toFixed(2)}) scale(${scale.toFixed(6)} ${(-scale).toFixed(6)})" d="${d}"/>`)
      x += pos.xAdvance * scale
    })
  }
  return `<g fill="${options.fill}"${options.opacity !== undefined ? ` fill-opacity="${options.opacity}"` : ''}>${parts.join('')}</g>`
}

/** 按词折行（泰语等不带空格的语言也能断）；超出行数的最后一行加省略号 */
export async function wrapText(value: string, size: number, maxWidth: number, maxLines: number, weight: Weight = 'regular', locale = 'en') {
  const clean = value.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const Segmenter = (Intl as any).Segmenter
  const words: string[] = Segmenter ? Array.from(new Segmenter(locale, { granularity: 'word' }).segment(clean), (part: any) => part.segment as string) : clean.split(/(\s+)/)
  const lines: string[] = []
  let current = ''
  for (const word of words) {
    const next = current + word
    if (!current || (await measure(next.trim(), size, weight)) <= maxWidth) {
      current = next
      continue
    }
    lines.push(current.trim())
    current = word.trimStart()
  }
  if (current.trim()) lines.push(current.trim())
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines)
  let last = kept[maxLines - 1]
  while (last.length > 1 && (await measure(`${last}…`, size, weight)) > maxWidth) last = Array.from(last).slice(0, -1).join('')
  kept[maxLines - 1] = `${last.trimEnd()}…`
  return kept
}

async function paragraph(value: string, options: TextOptions & { width: number; lineHeight: number; maxLines: number; locale: string }) {
  const lines = await wrapText(value, options.size, options.width, options.maxLines, options.weight, options.locale)
  const svg = (await Promise.all(lines.map((text, index) => line(text, { ...options, y: options.y + index * options.lineHeight, maxWidth: options.width })))).join('')
  return { svg, height: lines.length * options.lineHeight }
}

async function picture(path: string, width: number, height: number, radius: number) {
  const image = await sharp(path).rotate().resize(width, height, { fit: 'cover', position: 'attention' }).png().toBuffer()
  if (!radius) return image
  const mask = Buffer.from(`<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${radius}" ry="${radius}"/></svg>`)
  return await sharp(image).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
}

export type LongImageInput = {
  market: LaunchMarket
  copy: LaunchDetailCopy
  hero: string
  details: string[]
  output: string
  style?: LongStyle
}

/** 排一张长图；返回整张和切片的路径 */
export async function renderLongImage(input: LongImageInput): Promise<{ path: string; slices: string[]; height: number }> {
  const color = PALETTES[input.style || 'paper']
  const locale = launchMarketOf(input.market).language
  const inner = W - PAD * 2
  const layers: sharp.OverlayOptions[] = []
  const svg: string[] = []
  let y = 0

  // 首屏：大图 + 下半截渐暗，压上标题和卖点
  const heroH = 760
  layers.push({ input: await picture(input.hero, W, heroH, 0), top: 0, left: 0 })
  svg.push(`<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.72"/></linearGradient></defs>`)
  svg.push(`<rect x="0" y="${heroH - 340}" width="${W}" height="340" fill="url(#fade)"/>`)
  const subLines = await wrapText(input.copy.subline, 24, inner, 2, 'regular', locale)
  const headLines = await wrapText(input.copy.headline, 46, inner, 2, 'bold', locale)
  let textY = heroH - 36 - subLines.length * 34 - (headLines.length - 1) * 56
  for (const text of headLines) {
    svg.push(await line(text, { x: PAD, y: textY, size: 46, fill: '#ffffff', weight: 'bold', maxWidth: inner }))
    textY += 56
  }
  textY += -12
  for (const text of subLines) {
    svg.push(await line(text, { x: PAD, y: textY, size: 24, fill: '#ffffff', opacity: 0.88, maxWidth: inner }))
    textY += 34
  }
  y = heroH + PAD

  // 四个卖点：两列卡片，同一行一样高
  const cardW = (inner - GAP) / 2
  const points = input.copy.points.slice(0, 4)
  for (let row = 0; row < points.length; row += 2) {
    const pair = points.slice(row, row + 2)
    const laid = await Promise.all(pair.map(async (point, column) => {
      const x = PAD + column * (cardW + GAP) + 20
      const title = await paragraph(point.title, { x, y: y + 44, size: 26, fill: color.accent, weight: 'bold', width: cardW - 40, lineHeight: 34, maxLines: 2, locale })
      const body = await paragraph(point.text, { x, y: y + 44 + title.height + 4, size: 21, fill: color.ink, width: cardW - 40, lineHeight: 30, maxLines: 3, locale })
      return { svg: title.svg + body.svg, height: 44 + title.height + body.height + 10 }
    }))
    const height = Math.max(120, ...laid.map((item) => item.height))
    pair.forEach((_, column) => svg.push(`<rect x="${PAD + column * (cardW + GAP)}" y="${y}" width="${cardW}" height="${height}" rx="12" fill="${color.card}" stroke="${color.line}" stroke-width="2"/>`))
    svg.push(...laid.map((item) => item.svg))
    y += height + GAP
  }

  // 细节图：一张就占满一行，多张两列
  const details = input.details.slice(0, 4)
  if (details.length === 1) {
    layers.push({ input: await picture(details[0], inner, 520, 12), top: Math.round(y), left: PAD })
    y += 520 + GAP
  } else if (details.length) {
    const size = Math.floor(cardW)
    for (let index = 0; index < details.length; index += 1) {
      const column = index % 2
      layers.push({ input: await picture(details[index], size, size, 12), top: Math.round(y), left: Math.round(PAD + column * (cardW + GAP)) })
      if (column === 1 || index === details.length - 1) y += size + GAP
    }
  }

  // 尺寸材质：只有卖家写过才有
  const specs = input.copy.specs.slice(0, 5)
  if (specs.length) {
    const rowH = 60
    svg.push(`<rect x="${PAD}" y="${y}" width="${inner}" height="${rowH * specs.length}" rx="12" fill="${color.card}" stroke="${color.line}" stroke-width="2"/>`)
    for (const [index, spec] of specs.entries()) {
      const top = y + index * rowH
      if (index) svg.push(`<line x1="${PAD}" y1="${top}" x2="${PAD + inner}" y2="${top}" stroke="${color.line}" stroke-width="2"/>`)
      svg.push(await line(spec.label, { x: PAD + 20, y: top + 39, size: 22, fill: color.soft, weight: 'bold', maxWidth: inner * 0.38 }))
      svg.push(await line(spec.value, { x: PAD + inner - 20, y: top + 39, size: 22, fill: color.ink, align: 'right', maxWidth: inner * 0.55 }))
    }
    y += rowH * specs.length + GAP
  }

  // 保养
  if (input.copy.care) {
    y += 8
    svg.push(`<line x1="${PAD}" y1="${y}" x2="${PAD + inner}" y2="${y}" stroke="${color.line}" stroke-width="2" stroke-dasharray="6 6"/>`)
    const care = await paragraph(input.copy.care, { x: W / 2, y: y + 44, size: 20, fill: color.soft, align: 'center', width: inner - 40, lineHeight: 30, maxLines: 3, locale })
    svg.push(care.svg)
    y += 44 + care.height
  }

  const height = Math.round(y + PAD)
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}">${svg.join('')}</svg>`)
  layers.push({ input: overlay, top: 0, left: 0 })
  await mkdir(dirname(input.output), { recursive: true })
  const full = await sharp({ create: { width: W, height, channels: 3, background: color.bg } }).composite(layers).jpeg(JPEG).toBuffer()
  await sharp(full).toFile(input.output)

  // 切片：最后一片太矮就并到上一片
  const slices: string[] = []
  const cuts: Array<[number, number]> = []
  for (let top = 0; top < height; top += LAUNCH_LONG_SLICE) cuts.push([top, Math.min(LAUNCH_LONG_SLICE, height - top)])
  if (cuts.length > 1 && cuts[cuts.length - 1][1] < 300) {
    const [, tail] = cuts.pop()!
    cuts[cuts.length - 1][1] += tail
  }
  for (const [index, [top, sliceH]] of cuts.entries()) {
    const path = input.output.replace(/\.jpe?g$/i, '') + `-${index + 1}.jpg`
    await sharp(full).extract({ left: 0, top, width: W, height: sliceH }).jpeg(JPEG).toFile(path)
    slices.push(path)
  }
  return { path: input.output, slices, height }
}

/** 测试用：清掉字体缓存 */
export function resetLongImageFonts() {
  cache.clear()
}
