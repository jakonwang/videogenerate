/** 品牌模板排版：把 AI 出的底图和当地语言的文字合成主图（1200²）和详情长图（1000×1666）。字转成路径再画，不依赖系统字体渲染。 */
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as fontkitModule from 'fontkit'
import sharp from 'sharp'
import { listBundledFontFiles } from '../../lib/fontResolve'
import { DEFAULT_BRAND_ACCENT, brandCrop, type BrandBox, type BrandCopy, type BrandKit } from '../../../shared/brandTemplates'
import { shopMarket } from '../../../shared/shopMarket'

const fontkit = fontkitModule as unknown as { openSync: (path: string) => any }
const MAIN = 1200
const W = 1000
const H = 1666
const PAPER = '#fbf6f2'
const INK = '#5d463a'
const JPEG = { quality: 93, chromaSubsampling: '4:4:4' } as const

type Face = 'regular' | 'italic' | 'thai'
const fonts = new Map<Face, any>()
/** 衬线体用 Windows 自带的 Palatino（越南语字形齐全），没有就退回随软件带的字体 */
async function font(face: Face) {
  const cached = fonts.get(face)
  if (cached) return cached
  const dir = join(process.env.WINDIR || 'C:\\Windows', 'Fonts')
  const bundled = (await listBundledFontFiles()).files
  const candidates = face === 'thai' ? [...bundled.filter((file) => /NotoSansThai-Regular\.ttf$/i.test(file)), ...['LeelawUI.ttf', 'tahoma.ttf'].map((name) => join(dir, name))] : [
    ...(face === 'italic' ? ['palai.ttf', 'georgiai.ttf', 'timesi.ttf'] : ['pala.ttf', 'georgia.ttf', 'times.ttf']).map((name) => join(dir, name)),
    ...bundled.filter((file) => /NotoSans-Regular\.ttf$/i.test(file)),
  ]
  for (const path of candidates) {
    if (!existsSync(path)) continue
    const opened = fontkit.openSync(path)
    fonts.set(face, opened)
    return opened
  }
  throw new Error(face === 'thai' ? '电脑上找不到能排泰文的字体' : '电脑上找不到能排越南语的字体')
}

type TextOptions = { x: number; y: number; size: number; fill: string; face?: Face; align?: 'left' | 'center' | 'right'; tracking?: number; maxWidth?: number }

const THAI = /[\u0e00-\u0e7f]/
/** 衬线体没有泰文：一句话里泰文那几段换成泰文字体，品牌名、数字照旧 */
async function layout(value: string, face: Face) {
  const parts = THAI.test(value) ? value.match(/[\u0e00-\u0e7f][\u0e00-\u0e7f\s]*|[^\u0e00-\u0e7f]+/g) || [] : [value]
  return await Promise.all(parts.map(async (part) => {
    const opened = await font(THAI.test(part) ? 'thai' : face)
    return { run: opened.layout(part), em: opened.unitsPerEm as number }
  }))
}

async function measure(face: Face, value: string, size: number, tracking = 0) {
  const parts = await layout(value, face)
  const glyphs = parts.reduce((sum, part) => sum + part.run.glyphs.length, 0)
  return parts.reduce((sum, part) => sum + part.run.positions.reduce((width: number, pos: any) => width + pos.xAdvance * (size / part.em), 0), 0) + tracking * size * Math.max(0, glyphs - 1)
}

/** 一行字 → svg 路径；y 是基线。超过 maxWidth 就缩小字号 */
async function text(value: string, options: TextOptions) {
  if (!value) return ''
  const face = options.face || 'regular'
  const tracking = options.tracking || 0
  let size = options.size
  let width = await measure(face, value, size, tracking)
  if (options.maxWidth && width > options.maxWidth) {
    size *= options.maxWidth / width
    width = options.maxWidth
  }
  let x = options.x - (options.align === 'center' ? width / 2 : options.align === 'right' ? width : 0)
  const parts: string[] = []
  for (const { run, em } of await layout(value, face)) {
    const scale = size / em
    run.glyphs.forEach((glyph: any, index: number) => {
      const pos = run.positions[index]
      const d = glyph.path.toSVG()
      if (d) parts.push(`<path transform="translate(${(x + pos.xOffset * scale).toFixed(2)} ${(options.y - pos.yOffset * scale).toFixed(2)}) scale(${scale.toFixed(6)} ${(-scale).toFixed(6)})" d="${d}"/>`)
      x += pos.xAdvance * scale + tracking * size
    })
  }
  return `<g fill="${options.fill}">${parts.join('')}</g>`
}

/** 按宽度折行；最后一行只剩一个词时匀一下，避免孤字 */
async function wrap(value: string, size: number, maxWidth: number, maxLines: number, face: Face = 'regular') {
  // 泰文的词连着写，按词典切开，拼回去时不加空格
  const words: Array<{ text: string; gap: string }> = value.split(/\s+/).filter(Boolean).flatMap((word) => {
    const pieces = THAI.test(word) ? Array.from(new Intl.Segmenter('th', { granularity: 'word' }).segment(word), (part) => part.segment) : [word]
    return pieces.map((text, index) => ({ text, gap: index ? '' : ' ' }))
  })
  const fill = async (limit: number) => {
    const lines: string[] = []
    for (const word of words) {
      const last = lines[lines.length - 1]
      if (last !== undefined && (await measure(face, `${last}${word.gap}${word.text}`, size)) <= limit) lines[lines.length - 1] = `${last}${word.gap}${word.text}`
      else lines.push(word.text)
    }
    return lines
  }
  let lines = await fill(maxWidth)
  for (let limit = maxWidth * 0.95; limit > maxWidth * 0.55; limit -= maxWidth * 0.05) {
    const tighter = await fill(limit)
    if (tighter.length > lines.length) break
    lines = tighter
  }
  if (lines.length > maxLines) lines = [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(THAI.test(value) ? '' : ' ')]
  return lines
}

async function block(value: string, options: TextOptions & { width: number; lineHeight: number; maxLines: number }) {
  const lines = await wrap(value, options.size, options.width, options.maxLines, options.face)
  const parts = await Promise.all(lines.map((item, index) => text(item, { ...options, y: options.y + index * options.lineHeight, maxWidth: options.width })))
  return { svg: parts.join(''), height: lines.length * options.lineHeight }
}

const svg = (width: number, height: number, body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`)
const hex = (value: string) => (/^#[0-9a-f]{6}$/i.test(value) ? value : DEFAULT_BRAND_ACCENT)

/** 字标图片：去掉白底 / 透明底的留白，只留形状，按需要的颜色重新上色 */
async function tintedWordmark(path: string, color: string, maxWidth: number, maxHeight: number) {
  const { data, info } = await sharp(path).rotate().resize(1600, 1600, { fit: 'inside' }).flatten({ background: '#ffffff' }).greyscale().raw().toBuffer({ resolveWithObject: true })
  // 底色取四角最亮的：白底、米白底都能去干净
  const at = (x: number, y: number) => data[(y * info.width + x) * info.channels]
  const ground = Math.max(at(2, 2), at(info.width - 3, 2), at(2, info.height - 3), at(info.width - 3, info.height - 3))
  let darkest = 255
  for (let i = 0; i < data.length; i += info.channels) darkest = Math.min(darkest, data[i])
  const span = Math.max(40, (ground - darkest) * 0.75)
  const [r, g, b] = [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16))
  const out = Buffer.alloc(info.width * info.height * 4)
  for (let i = 0, p = 0; i < data.length; i += info.channels, p += 4) {
    const alpha = Math.max(0, Math.min(1, (ground - 6 - data[i]) / span))
    out[p] = r; out[p + 1] = g; out[p + 2] = b; out[p + 3] = Math.round(alpha * 255)
  }
  const trimmed = await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
  return await sharp(trimmed).trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 8 }).resize(Math.round(maxWidth), Math.round(maxHeight), { fit: 'inside' }).png().toBuffer({ resolveWithObject: true })
}

type Layer = { input: Buffer; left: number; top: number; blend?: 'multiply' }

/** 品牌字：居中放在 top 处，返回图层和占掉的高度 */
async function brandMark(kit: BrandKit, color: string, canvasWidth: number, top: number, width: number): Promise<{ layers: Layer[]; svg: string; bottom: number }> {
  if (kit.wordmarkPath && existsSync(kit.wordmarkPath)) {
    const mark = await tintedWordmark(kit.wordmarkPath, color, width, width * 0.3)
    return { layers: [{ input: mark.data, left: Math.round((canvasWidth - mark.info.width) / 2), top: Math.round(top) }], svg: '', bottom: top + mark.info.height }
  }
  const size = width * 0.19
  return { layers: [], svg: await text(kit.brandName, { x: canvasWidth / 2, y: top + size * 0.82, size, fill: color, align: 'center', tracking: 0.24, maxWidth: width }), bottom: top + size * 0.9 }
}

async function cropped(path: string, width: number, height: number, box?: BrandBox, crop?: Parameters<typeof brandCrop>[1]) {
  const meta = await sharp(path).metadata()
  const side = Math.min(meta.width || 0, meta.height || 0)
  if (!side) throw new Error('底图打不开')
  const area = brandCrop(box, crop)
  const size = Math.max(16, Math.floor(area.size * side))
  const left = Math.min(side - size, Math.round(area.x * side))
  const top = Math.min(side - size, Math.round(area.y * side))
  return await sharp(path).extract({ left, top, width: size, height: size }).resize(width, height, { fit: 'cover' }).removeAlpha().png().toBuffer()
}

async function rounded(input: Buffer, width: number, height: number, radius: number) {
  return await sharp(input).ensureAlpha().composite([{ input: svg(width, height, `<rect width="${width}" height="${height}" rx="${radius}"/>`), blend: 'dest-in' }]).png().toBuffer()
}

async function save(base: sharp.Sharp, layers: Layer[], output: string) {
  await mkdir(dirname(output), { recursive: true })
  await base.composite(layers).flatten({ background: '#ffffff' }).toColourspace('srgb').jpeg(JPEG).toFile(output)
  return output
}

/** 品牌字放哪：默认放顶部；商品伸到顶部就放底部；上下都没空就不放，不能压住商品 */
export function brandTextPlace(box: BrandBox | undefined, zoom: boolean): 'top' | 'bottom' | 'none' {
  if (!box) return 'top'
  const area = zoom ? brandCrop(box) : { x: 0, y: 0, size: 1 }
  if ((box.y - area.y) / area.size >= 0.205) return 'top'
  return (box.y + box.h - area.y) / area.size <= 0.855 ? 'bottom' : 'none'
}

/** 真人首图：角落里一个小品牌字，优先左上、右上，挑更暗更平整（背景，不是脸）又不碰商品的角；上面不干净（项链链子）才放下面，都碰到就不放 */
async function cornerMark(base: Buffer, kit: BrandKit, box?: BrandBox, upperOnly = false): Promise<{ layers: Layer[]; svg: string }> {
  const [width, height, edge] = [190, 44, 48]
  const spots = await Promise.all((upperOnly ? [edge] : [edge, MAIN - edge - height]).flatMap((top) => [edge, MAIN - edge - width].map((left) => ({ left, top }))).map(async ({ left, top }) => {
    const { channels } = await sharp(await sharp(base).extract({ left: left - 12, top: top - 12, width: width + 24, height: height + 24 }).png().toBuffer()).stats()
    const hit = Boolean(box && box.y * MAIN < top + height + 12 && (box.y + box.h) * MAIN > top - 12 && box.x * MAIN < left + width + 12 && (box.x + box.w) * MAIN > left - 12)
    return { left, top, hit, noise: channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev, 0) + (top > edge ? 60 : 0), luma: channels[0].mean * 0.299 + channels[1].mean * 0.587 + channels[2].mean * 0.114 }
  }))
  const spot = spots.filter((entry) => !entry.hit).sort((a, b) => a.noise + a.luma - b.noise - b.luma)[0]
  if (!spot) return { layers: [], svg: '' }
  const color = spot.luma < 165 ? '#fdf3e7' : INK
  if (kit.wordmarkPath && existsSync(kit.wordmarkPath)) {
    const mark = await tintedWordmark(kit.wordmarkPath, color, width, height)
    return { layers: [{ input: mark.data, left: spot.left + (spot.left > MAIN / 2 ? width - mark.info.width : 0), top: spot.top }], svg: '' }
  }
  const right = spot.left > MAIN / 2
  return { layers: [], svg: await text(kit.brandName, { x: right ? MAIN - edge : edge, y: spot.top + 32, size: 34, fill: color, align: right ? 'right' : 'left', tracking: 0.2, maxWidth: width }) }
}

/** 角落里的礼盒小圆图：用真实礼盒照片。优先右下；会挡住商品就换左下，两边都挡就不放 */
async function giftCardLayer(base: Buffer, path: string, box: BrandBox | undefined): Promise<Layer | null> {
  const [size, edge, paperColor] = [218, 52, '#faf6f0']
  const top = MAIN - edge - size
  const spots = await Promise.all([MAIN - edge - size, edge].map(async (left, order) => {
    const { channels } = await sharp(await sharp(base).extract({ left, top, width: size, height: size }).png().toBuffer()).stats()
    const hit = Boolean(box && (box.y + box.h) * MAIN > top && box.x * MAIN < left + size && (box.x + box.w) * MAIN > left)
    return { left, hit, cost: channels.slice(0, 3).reduce((sum, channel) => sum + channel.stdev, 0) + order * 25 }
  }))
  const spot = spots.filter((entry) => !entry.hit).sort((a, b) => a.cost - b.cost)[0]
  if (!spot) return null
  const inner = Math.round(size * 0.72)
  const flat = await sharp(path).rotate().flatten({ background: paperColor }).toBuffer()
  const photo = await sharp(flat).trim({ threshold: 12 }).toBuffer().catch(() => flat)
  const gift = await sharp(photo).resize(inner, inner, { fit: 'contain', background: paperColor }).png().toBuffer()
  const at = Math.round((size - inner) / 2)
  const card = await sharp({ create: { width: size, height: size, channels: 4, background: paperColor } })
    .composite([{ input: gift, left: at, top: at }, { input: svg(size, size, `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/>`), blend: 'dest-in' }]).png().toBuffer()
  return { input: card, left: spot.left, top }
}

/** 底部一行小字：几件一套、几种颜色、颜色名。商品伸到底部就不写 */
async function captionLine(base: Buffer, value: string, box: BrandBox | undefined) {
  if (!value || (box && box.y + box.h > 0.93)) return ''
  const { channels } = await sharp(await sharp(base).extract({ left: 250, top: MAIN - 96, width: 700, height: 60 }).png().toBuffer()).stats()
  const light = channels[0].mean * 0.299 + channels[1].mean * 0.587 + channels[2].mean * 0.114 < 150
  return await text(value, { x: MAIN / 2, y: MAIN - 52, size: 34, fill: light ? '#fdf3e7' : INK, align: 'center', tracking: 0.03, maxWidth: 1000 })
}

/** 主图：底图 + 品牌字 + 一行款名。字用深色还是浅色看放字那一块的实际亮度 */
export async function renderBrandMain(input: { basePath: string; output: string; kit: BrandKit; name: string; box?: BrandBox; zoom: boolean; narrow?: boolean; plain?: boolean; /** 裁近时的松紧，不给按有品牌字的来 */ crop?: Parameters<typeof brandCrop>[1]; corner?: boolean; /** 礼盒小圆图 */ giftCardPath?: string; caption?: string; /** 成套：商品散在各处，外框盖住大半张图，不能拿它判断挡没挡 */ spread?: boolean }): Promise<string> {
  const base = await cropped(input.basePath, MAIN, MAIN, input.zoom ? input.box : undefined, input.crop)
  if (input.corner) {
    const crop = brandCrop(input.zoom ? input.box : undefined)
    const box = input.box && { x: (input.box.x - crop.x) / crop.size, y: (input.box.y - crop.y) / crop.size, w: input.box.w / crop.size, h: input.box.h / crop.size }
    const caption = await captionLine(base, input.caption || '', box)
    const mark = await cornerMark(base, input.kit, input.spread ? undefined : box, Boolean(caption || input.giftCardPath))
    const gift = input.giftCardPath ? await giftCardLayer(base, input.giftCardPath, input.spread ? undefined : box) : null
    // 裁近以后商品占住了两个下角：退回不裁的那张，礼盒才放得下
    if (input.giftCardPath && !gift && input.zoom) return await renderBrandMain({ ...input, zoom: false })
    const letters = mark.svg + caption
    return await save(sharp(base), [...(letters ? [{ input: svg(MAIN, MAIN, letters), left: 0, top: 0 }] : []), ...mark.layers, ...(gift ? [gift] : [])], input.output)
  }
  const place = brandTextPlace(input.box, input.zoom)
  if (input.plain || place === 'none') return await save(sharp(base), [], input.output)
  const { channels } = await sharp(await sharp(base).extract({ left: 250, top: place === 'top' ? 50 : MAIN - 210, width: 700, height: 210 }).png().toBuffer()).stats()
  const luma = channels[0].mean * 0.299 + channels[1].mean * 0.587 + channels[2].mean * 0.114
  const light = luma < 165
  const color = light ? '#fdf3e7' : INK
  // 项链的两条链子从上方穿过：字收窄，放在链子中间
  const mark = place === 'bottom' ? await brandMark(input.kit, color, MAIN, 1028, 420) : input.narrow ? await brandMark(input.kit, color, MAIN, 56, 370) : await brandMark(input.kit, color, MAIN, 74, 500)
  const scrim = light
    ? `<stop offset="0" stop-color="#1b0f0b" stop-opacity="${luma > 90 ? 0.78 : 0.5}"/><stop offset=".6" stop-color="#1b0f0b" stop-opacity="${luma > 90 ? 0.46 : 0.22}"/><stop offset="1" stop-color="#1b0f0b" stop-opacity="0"/>`
    : '<stop offset="0" stop-color="#fffaf4" stop-opacity=".66"/><stop offset="1" stop-color="#fffaf4" stop-opacity="0"/>'
  const body = `<defs><linearGradient id="s" x2="0" y2="1">${scrim}</linearGradient></defs><rect width="${MAIN}" height="${place === 'top' ? 390 : 260}" fill="url(#s)"${place === 'top' ? '' : ` transform="matrix(1 0 0 -1 0 ${MAIN})"`}/>${mark.svg}${await text(input.name, { x: MAIN / 2, y: mark.bottom + (input.narrow || place === 'bottom' ? 46 : 52), size: input.narrow ? 33 : 37, fill: color, align: 'center', tracking: 0.03, maxWidth: input.narrow ? 330 : 760 })}`
  return await save(sharp(base), [{ input: svg(MAIN, MAIN, body), left: 0, top: 0 }, ...mark.layers], input.output)
}

async function logoLayer(kit: BrandKit, top: number, size: number): Promise<{ layers: Layer[]; svg: string; bottom: number }> {
  if (!kit.logoPath || !existsSync(kit.logoPath)) return await brandMark(kit, hex(kit.accent), W, top, size * 1.3)
  const logo = await sharp(kit.logoPath).rotate().flatten({ background: '#ffffff' }).linear(1.04, -4).trim({ background: '#ffffff', threshold: 14 }).resize(size, size, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true })
  // 白底的 Logo 用正片叠底融进米白纸色
  return { layers: [{ input: logo.data, left: Math.round((W - logo.info.width) / 2), top, blend: 'multiply' }], svg: '', bottom: top + logo.info.height }
}

const paper = () => sharp({ create: { width: W, height: H, channels: 3, background: PAPER } })

/** 参数卡：款名、商品照、参数表。没有的参数不写 */
export async function renderBrandSpec(input: { market?: string; basePath: string; output: string; kit: BrandKit; copy: BrandCopy; box?: BrandBox }) {
  const accent = hex(input.kit.accent)
  const mark = await brandMark(input.kit, accent, W, 66, 330)
  const specs = [...(input.kit.brandName ? [{ label: shopMarket(input.market).card.brand, value: input.kit.brandName }] : []), ...input.copy.specs].slice(0, 8)
  const row = 76
  const tableHeight = specs.length * row + 36
  const photoTop = 258
  const photoHeight = Math.max(560, H - photoTop - tableHeight - 110)
  const photo = await rounded(await cropped(input.basePath, W - 120, photoHeight, input.box, { target: 0.6, top: 0.08 }), W - 120, photoHeight, 28)
  const tableTop = photoTop + photoHeight + 44
  const rows = await Promise.all(specs.map(async (spec, index) => {
    const y = tableTop + 18 + index * row
    return `${index ? `<rect x="106" y="${y}" width="${W - 212}" height="1.5" fill="#eadfd7"/>` : ''}${await text(spec.label, { x: 106, y: y + 49, size: 33, fill: accent, maxWidth: 280 })}${await text(spec.value, { x: W - 106, y: y + 49, size: 33, fill: INK, align: 'right', maxWidth: 480 })}`
  }))
  const body = `${mark.svg}${await text(input.copy.name, { x: W / 2, y: 218, size: 52, fill: INK, align: 'center', maxWidth: 840 })}<rect x="60" y="${tableTop}" width="${W - 120}" height="${tableHeight}" rx="24" fill="#fff"/>${rows.join('')}`
  return await save(paper(), [{ input: photo, left: 60, top: photoTop }, { input: svg(W, H, body), left: 0, top: 0 }, ...mark.layers], input.output)
}

/** 氛围页：大图渐隐到米白，下面一句话 */
export async function renderBrandMood(input: { basePath: string; output: string; kit: BrandKit; copy: BrandCopy; box?: BrandBox }) {
  const photo = await cropped(input.basePath, W, 1150, input.box, { target: 0.5, maxZoom: 1.25, top: 0.2 })
  const paragraph = await block(input.copy.moodText, { x: W / 2, y: 1412, size: 38, fill: INK, align: 'center', width: 800, lineHeight: 60, maxLines: 4 })
  const body = `<defs><linearGradient id="f" x2="0" y2="1"><stop offset="0" stop-color="${PAPER}" stop-opacity="0"/><stop offset="1" stop-color="${PAPER}"/></linearGradient></defs><rect y="860" width="${W}" height="292" fill="url(#f)"/>${await text(input.copy.moodTitle, { x: W / 2, y: 1316, size: 82, fill: hex(input.kit.accent), face: 'italic', align: 'center', maxWidth: 860 })}${paragraph.svg}`
  return await save(paper(), [{ input: photo, left: 0, top: 0 }, { input: svg(W, H, body), left: 0, top: 0 }], input.output)
}

/** 工艺页：大图 + 细节小图 + 一句话 */
export async function renderBrandCraft(input: { largePath: string; largeBox?: BrandBox; smallPath: string; smallBox?: BrandBox; output: string; kit: BrandKit; copy: BrandCopy }) {
  const large = await rounded(await cropped(input.largePath, W - 100, 920, input.largeBox, { target: 0.6, top: 0.08 }), W - 100, 920, 30)
  const small = await rounded(await cropped(input.smallPath, 440, 580, input.smallBox, { target: 0.95, maxZoom: 1.6, top: 0.02 }), 440, 580, 30)
  const title = await block(input.copy.craftTitle, { x: 54, y: 1110, size: 62, fill: hex(input.kit.accent), width: 400, lineHeight: 76, maxLines: 4 })
  const paragraph = await block(input.copy.craftText, { x: 54, y: 1110 + title.height + 14, size: 34, fill: INK, width: 400, lineHeight: 52, maxLines: 6 })
  return await save(paper(), [{ input: large, left: 50, top: 50 }, { input: small, left: W - 490, top: 1030 }, { input: svg(W, H, title.svg + paragraph.svg), left: 0, top: 0 }], input.output)
}

/** 保养页：首饰有保养说明；填了保修规则才有保修这一段。两样都没有就不出这一页 */
export async function renderBrandCare(input: { market?: string; output: string; kit: BrandKit; care: boolean }) {
  const words = shopMarket(input.market).card
  const policy = input.kit.policyVi.split(/\n+/).map((item) => item.trim()).filter(Boolean).slice(0, 6)
  if (!input.care && !policy.length) return null
  const accent = hex(input.kit.accent)
  const logo = await logoLayer(input.kit, 110, 400)
  const parts: string[] = [logo.svg]
  let y = logo.bottom + 130
  if (input.care) {
    parts.push(await text(words.careTitle, { x: W / 2, y, size: 52, fill: accent, align: 'center' }))
    for (const [index, item] of words.care.entries()) {
      const cy = y + 92 + index * 92
      parts.push(`<circle cx="130" cy="${cy}" r="33" fill="${accent}" fill-opacity=".14"/>${await text(String(index + 1), { x: 130, y: cy + 12, size: 34, fill: accent, align: 'center' })}${await text(item, { x: 196, y: cy + 13, size: 37, fill: INK, maxWidth: 730 })}`)
    }
    y += 92 * 4 + 150
  }
  if (policy.length) {
    parts.push(await text(words.policyTitle, { x: W / 2, y, size: 52, fill: accent, align: 'center' }))
    // 放不下就整段一起缩小一号，不单独把某一行压成小字
    for (const size of [35, 32, 29, 26, 23]) {
      let at = y + 78
      const rows: string[] = []
      for (const item of policy) {
        const row = await block(item, { x: W / 2, y: at, size, fill: INK, align: 'center', width: 840, lineHeight: size * 1.45, maxLines: 5 })
        rows.push(row.svg)
        at += row.height + 16
      }
      if (at > H - 20 && size > 23) continue
      parts.push(...rows)
      break
    }
  }
  return await save(paper(), [...logo.layers, { input: svg(W, H, parts.join('')), left: 0, top: 0 }], input.output)
}
