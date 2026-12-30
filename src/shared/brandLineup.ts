/**
 * 批量做图 · 一个链接里有几种：不同颜色、不同款、几件一套、只是包装不同。
 * 先认清楚卖的是什么，再决定出哪些图；这里放类型、出图清单、提示词和核对规则（纯函数）。
 */
import { shopMarket, type ShopMarket } from './shopMarket'
import { parseLooseJson } from './looseJson'
import { cautiousSizeMm, cleanSizeMm, productSizeRule } from './productSize'
import { BRAND_CATEGORIES, BRAND_LIVE_MAX_MAIN, BRAND_SHOTS, LIFE_LOOKS, brandCovers, isLifeTemplate, isWornTemplate, type BrandBox, type BrandCategory, type BrandItem, type BrandShot, type BrandShotState, type BrandTemplate } from './brandTemplates'

/** 一个商品最多画几种颜色 / 款 */
export const BRAND_MAX_OPTIONS = 10
export const BRAND_MAX_PARTS = 4
export const BRAND_OPTION_KINDS = ['color', 'style', 'pack'] as const
export type BrandOptionKind = (typeof BRAND_OPTION_KINDS)[number]

/** 上架草稿 / 店铺里的一个规格值，出好图要按 id 填回去 */
export type BrandSpecValue = { id: string; name: string; image?: string }
export type BrandOption = {
  id: string
  name: string
  /** 印在图上的当地语言（字段名是历史原因） */
  nameVi: string
  /** pack = 只是包装、数量不同，不单独画 */
  kind: BrandOptionKind
  /** 英文：这一种长什么样，给出图用 */
  look: string
  photos: string[]
  valueIds: string[]
}
/** 一套里的一件；一对耳环算一件 */
export type BrandPart = { category: BrandCategory; subject: string; sizeMm?: number; /** 大小是资料写明或人填的，不是 AI 估的 */ sizeSure?: boolean; photos: string[]; /** 在第一张照片里的位置 */ box?: BrandBox; /** 从合照里裁出来放大的这一件（第一种颜色的） */ closeup?: string }
export type BrandLineup = { set: boolean; options: BrandOption[]; parts: BrandPart[] }

/** 要单独画的那几种：包装不同的、没有照片的不画 */
export const drawnOptions = (lineup: BrandLineup | undefined) => (lineup?.options || []).filter((option) => option.kind !== 'pack' && option.photos.length)
export const isMultiLineup = (lineup: BrandLineup | undefined) => Boolean(lineup && (lineup.set || drawnOptions(lineup).length > 1))

/** 没认出多种的，按一件商品算，后面走同一套提示词 */
export function lineupOf(item: Pick<BrandItem, 'lineup' | 'refs' | 'category' | 'subject' | 'sizeMm'>): BrandLineup {
  const drawn = drawnOptions(item.lineup)
  if (item.lineup && drawn.length) return { ...item.lineup, options: drawn }
  return {
    set: false,
    options: [{ id: 'o1', name: '', nameVi: '', kind: 'color', look: '', photos: item.refs, valueIds: [] }],
    parts: [{ category: item.category, subject: item.subject, sizeMm: item.sizeMm, photos: [] }],
  }
}

/* ------------------------------------------------------------------ 出哪些图 */

/**
 * 多颜色：首图、合照、每种一张，再轮着佩戴 / 手持 / 细节；成套：首图整套戴、平铺合照、每种颜色一张整套、每件一张细节。
 * 主图最多 9 张：放不下时先去掉佩戴、手持、细节，每种颜色的单独图一定留着（规格图要用）。
 */
export function planBrandShots(input: { templateIds: string[]; shots: readonly BrandShot[]; giftBox?: boolean; lineup?: BrandLineup }): Record<string, BrandShotState> {
  const covers = brandCovers(input.templateIds)
  const templateId = covers[0]?.templateId
  const out: Record<string, BrandShotState> = {}
  if (!templateId) return out
  const wants = (shot: BrandShot) => input.shots.includes(shot)
  const options = drawnOptions(input.lineup)
  const multi = isMultiLineup(input.lineup)
  const main = multi ? options[0]?.id : undefined
  const add = (key: string, state: Omit<BrandShotState, 'status' | 'templateId'>, template = templateId) => { out[key] = { status: 'pending', templateId: template, ...state } }
  for (const cover of covers) add(cover.key, { shot: 'cover', ...(main ? { optionId: main } : {}) }, cover.templateId)
  if (!multi) {
    for (const shot of BRAND_SHOTS) if (shot !== 'cover' && wants(shot)) add(shot, { shot })
    if (input.giftBox) add('gift', { shot: 'gift' })
    return out
  }
  add('group', { shot: 'group' })
  if (options.length > 1) for (const option of options) add(`option:${option.id}`, { shot: 'option', optionId: option.id })
  // 备选首图不进主图，不占 9 张的名额
  let room = Math.max(0, BRAND_LIVE_MAX_MAIN - (Object.keys(out).length - covers.length + 1))
  const rotate = (index: number) => options[index % options.length]?.id
  const extras: Array<() => void> = []
  if (input.giftBox) extras.push(() => add('gift', { shot: 'gift', optionId: main }))
  if (input.lineup!.set) {
    if (wants('wear') || wants('hold') || wants('macro')) input.lineup!.parts.forEach((_, index) => extras.push(() => add(`part:${index}`, { shot: 'part', part: index, optionId: rotate(index) })))
  } else {
    if (wants('wear')) extras.push(() => add('wear', { shot: 'wear', optionId: rotate(1) }))
    if (wants('hold')) extras.push(() => add('hold', { shot: 'hold', optionId: rotate(2) }))
    if (wants('macro')) extras.push(() => add('macro', { shot: 'macro', optionId: main }))
  }
  for (const make of extras) {
    if (!room) break
    make()
    room -= 1
  }
  return out
}

/** 礼盒放哪：戒指放手后面的桌上；耳环、项链、成套用角落小圆图。手链也用小圆图：礼盒要进画面镜头就得拉远，手链只剩画面三成宽（2026-12-29） */
export const brandGiftPlace = (lineup: BrandLineup): 'card' | 'scene' => (lineup.set || ['necklace', 'earring', 'bracelet'].includes(lineup.parts[0]?.category) ? 'card' : 'scene')

/* ------------------------------------------------------------------ 看图 */

/** 接在看图提示词后面：分清几种颜色、几件一套 */
export function buildLineupAnalyzeRules(values: Array<{ id: string; name: string; photo?: number }>, market?: ShopMarket) {
  const { language } = shopMarket(market)
  const nameRule = language === 'Vietnamese'
    ? 'short Vietnamese, e.g. Hồng; a silver color is Trắng bạc and a gold color is Màu vàng, never plain Bạc or Vàng, which would claim real silver or gold'
    : `short ${language}; for a silver or gold color say silver-tone or gold-tone in ${language}, never the bare word for the metal, which would claim real silver or gold`
  return [
    'The photos belong to ONE shop listing, but the listing may offer several colors or designs to choose from, or sell several pieces together as a set. Add these two keys to the JSON:',
    `"parts":[{"category":"${BRAND_CATEGORIES.join('|')}","subject":"English, under 45 words, same rules as subject, for this piece only: motifs, stones between two neighboring motifs, chain, clasp","sizeMm":{"value":number,"stated":true|false},"photos":[numbers of every photo that clearly shows this piece, in any version, clearest first],"box":[ymin,xmin,ymax,xmax]}],`,
    `"options":[{"valueIds":["ids from the list below"],"name":"short Simplified Chinese, 1-6 characters, e.g. 粉色","nameVi":"${nameRule}","kind":"color|style|pack","look":"English, under 15 words: the colors of stones and metal of this version as seen in its photo (say pale, light or deep; ignore the color name the seller gives)","photos":[1-3 numbers, clearest first]}]`,
    'box: tight bounding box, 0-1000, of the whole piece in the first photo listed for it.',
    'parts: what the buyer receives in ONE order. One pair of earrings is one part. Two parts only if the name, facts or option names say they are sold together as a set, or the photos show clearly matching pieces presented as one set.',
    'options: every version the buyer can choose. kind "color" = same design, other stone or metal color. kind "style" = another design or another kind of jewelry. kind "pack" = the same product with another box, quantity, length or purity; it looks the same, so it is never drawn. Merge values that look the same into one option with several valueIds. If nothing can be chosen, return one option.',
    'Put the option that will look most attractive as the main picture first; "refs" and "subject" must describe that first option. Only list photos that really show that version. If one photo shows several versions side by side, it may be listed for each of them.',
    values.length ? `Choices in the listing:\n${values.map((value) => `- id ${value.id}: ${value.name}${value.photo ? ` (photo ${value.photo})` : ''}`).join('\n')}` : 'The listing gives no list of choices: judge from the photos and the name only.',
  ].join('\n')
}

const line = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const categoryOf = (value: unknown): BrandCategory => ((BRAND_CATEGORIES as readonly string[]).includes(String(value)) ? (value as BrandCategory) : 'other')

/** 认不出就返回 undefined，按一件商品做 */
export function parseBrandLineup(raw: string, images: string[], values: BrandSpecValue[] = []): BrandLineup | undefined {
  const json = parseLooseJson(raw) as Record<string, any> | null
  if (!json || typeof json !== 'object') return undefined
  const pick = (numbers: unknown) => Array.from(new Set(list(numbers).map((n) => images[Math.round(Number(n)) - 1]).filter(Boolean)))
  const parts = list(json.parts).slice(0, BRAND_MAX_PARTS).map((part): BrandPart => {
    const category = categoryOf(part?.category)
    const subject = line(part?.subject, 500)
    return { category, subject, sizeMm: cautiousSizeMm(category, part?.sizeMm?.value ?? part?.sizeMm, part?.sizeMm?.stated === true, subject), ...(part?.sizeMm?.stated === true ? { sizeSure: true } : {}), photos: pick(part?.photos), box: boxOf(part?.box) }
  }).filter((part) => part.subject)
  const taken = new Set<string>()
  const options = list(json.options).slice(0, 30).map((option, index): BrandOption => {
    const valueIds = list(option?.valueIds).map(String).filter((id) => values.some((value) => value.id === id) && !taken.has(id) && taken.add(id))
    const own = values.filter((value) => valueIds.includes(value.id)).map((value) => value.image).filter((path): path is string => Boolean(path))
    const kind = (BRAND_OPTION_KINDS as readonly string[]).includes(option?.kind) ? (option.kind as BrandOptionKind) : 'color'
    return { id: `o${index + 1}`, name: line(option?.name, 20), nameVi: line(option?.nameVi, 24), kind, look: line(option?.look, 160), valueIds, photos: Array.from(new Set([...pick(option?.photos), ...own])).slice(0, 3) }
  }).filter((option) => option.name)
  if (!parts.length || !options.length) return undefined
  // 商家有、AI 没提到的规格不能悄悄丢掉：列出来给人看，先不单独画
  for (const value of values) if (!taken.has(value.id)) options.push({ id: `o${options.length + 1}`, name: line(value.name, 20) || value.id, nameVi: '', kind: 'pack', look: '', photos: value.image ? [value.image] : [], valueIds: [value.id] })
  options.forEach((option, index) => { option.id = `o${index + 1}` })
  return limitOptions({ set: parts.length > 1, options, parts })
}

/** 超过 10 种的，后面的不画 */
function limitOptions(lineup: BrandLineup): BrandLineup {
  let drawn = 0
  return { ...lineup, options: lineup.options.filter((option) => option.kind === 'pack' || (drawn += 1) <= BRAND_MAX_OPTIONS) }
}

/** 用户改过的结果：图只认这个商品自己的 */
export function cleanBrandLineup(input: BrandLineup | undefined, images: string[], before?: BrandLineup): BrandLineup {
  const own = (paths: unknown) => list(paths).filter((path) => images.includes(path))
  const options = list(input?.options).slice(0, 30).map((option, index): BrandOption => ({
    id: /^o\d{1,3}$/.test(option?.id) ? option.id : `o${100 + index}`,
    name: line(option?.name, 20),
    nameVi: line(option?.nameVi, 24),
    kind: (BRAND_OPTION_KINDS as readonly string[]).includes(option?.kind) ? option.kind : 'color',
    look: line(option?.look, 160) || line(option?.name, 20),
    photos: own(option?.photos).slice(0, 3),
    valueIds: list(option?.valueIds).map(String).slice(0, 60),
  }))
  if (options.some((option) => !option.name)) throw new Error('有一种还没写名字')
  if (new Set(options.map((option) => option.id)).size !== options.length) throw new Error('颜色重复了，删掉一个再试')
  if (!options.some((option) => option.kind !== 'pack')) throw new Error('至少留一种要出图的颜色')
  const bare = options.find((option) => option.kind !== 'pack' && !option.photos.length)
  if (bare) throw new Error(`「${bare.name}」还没选照片。没有照片就改成「不单独出图」`)
  const parts = list(input?.parts).slice(0, BRAND_MAX_PARTS).map((part): BrandPart => {
    const category = categoryOf(part?.category)
    const sizeMm = cleanSizeMm(category, part?.sizeMm)
    // 没改过的 AI 估的大小，还是不算准
    const guessed = before?.parts.find((entry) => entry.category === category && !entry.sizeSure)
    return { category, subject: line(part?.subject, 500), sizeMm, ...(sizeMm && (!guessed || guessed.sizeMm !== sizeMm) ? { sizeSure: true } : {}), photos: own(part?.photos), closeup: before?.parts.find((entry) => entry.closeup && entry.closeup === part?.closeup && entry.category === category)?.closeup }
  })
  if (!parts.length) throw new Error('至少留一件商品')
  if (parts.some((part) => !part.subject)) {
    // 自己加的一件没有描述：让 AI 照着图认
    for (const part of parts) if (!part.subject) part.subject = `the ${NOUN[part.category]} shown in the reference images`
  }
  return limitOptions({ set: parts.length > 1, options, parts: parts.length ? parts : before?.parts || [] })
}

/** 单独再看一遍：每件从头到尾数清楚；好几种颜色的，每种看自己的照片写金属和石头的颜色 */
export function buildCloseupPrompt(parts: BrandPart[], colors = 0) {
  const from = parts.length + 1
  return [
    `Images 1-${parts.length} show the pieces of one jewelry product, one image per piece: ${parts.map((part, index) => `image ${index + 1} = the ${NOUN[part.category]}`).join(', ')}. Ignore other pieces at the edge of an image.`,
    'For each piece count carefully along the piece from one end to the other: every motif in order (filled or open), petals per motif, the exact number of small stones between each two neighboring motifs (plain chain is just "plain chain": never count its links), then chain type, slider, clasp and what hangs at the ends. Give exact numbers, never "several" or "single or multiple".',
    colors ? `Images ${from}-${parts.length + colors} show the ${colors} versions of this product, one image per version. For each write the color of the METAL (yellow gold, rose gold or silver: look at the plain chain and the slider) and of the stones or petals (say pale, light or deep), exactly as seen${parts.length > 1 ? '; if the pieces of the set have different metals, name the metal of each piece' : ''}.` : '',
    `Reply with JSON only: {"pieces":[{"count":"your count in order","subject":"English, under 60 words, exactly what the piece looks like with those counts${colors ? '; construction only, name no color of metal, petals or stones' : ' and colors'}"}]${colors ? ',"versions":["English, under 20 words: metal color and stone color"]' : ''}}, both in the order of the images.`,
  ].filter(Boolean).join('\n')
}
export function parseCloseups(raw: string, count: number, colors = 0): { subjects: string[]; looks: string[] } {
  const json = parseLooseJson(raw) as Record<string, any> | null
  const [pieces, versions] = [list(json?.pieces), list(json?.versions)]
  return { subjects: pieces.length === count ? pieces.map((piece) => line(piece?.subject, 500)) : [], looks: versions.length === colors ? versions.map((entry) => line(entry, 160)) : [] }
}

/** 店里的图可能是 AI 画的：回到「我的款式」里的实拍图，找出整件和装饰那一段在哪 */
export const buildRealLocatePrompt = (count: number, category: BrandCategory) =>
  [
    `${count > 1 ? `Images 1-${count} are photos` : 'Image 1 is a photo'} of one real ${NOUN[category]}.`,
    'Pick the photo that shows it largest, sharpest and most complete, and give two tight bounding boxes in that photo, as [ymin, xmin, ymax, xmax] in 0-1000:',
    '"whole": the whole product with chain, clasp and every dangle. "decor": only the decorated section from its first to its last motif or stone, without the plain chain.',
    `Reply with JSON only: {"best": <1-${count}, or 0 if none clearly shows it>, "whole": [..], "decor": [..]}`,
  ].join('\n')
export function parseRealLocate(raw: string, count: number): { index: number; whole: BrandBox; decor?: BrandBox } | null {
  const json = parseLooseJson(raw) as Record<string, any> | null
  const index = Math.round(Number(json?.best)) - 1
  const whole = boxOf(json?.whole, 0.05)
  return index >= 0 && index < count && whole ? { index, whole, decor: boxOf(json?.decor, 0.03) } : null
}
export const buildRealCountPrompt = (category: BrandCategory, closeup: boolean) =>
  [
    `Image 1 shows one real ${NOUN[category]}.${closeup ? ' Image 2 is its decorated section, enlarged: count there.' : ''} It is a casual phone photo with a warm yellowish cast: name the true colors under neutral light (metal that looks slightly yellow or beige only because of the light is silver-tone).`,
    'Count carefully along the piece from left to right: every motif and stone in order, petals per motif, the exact number of small stones between each two neighboring motifs (plain chain is just "plain chain": never count its links), then chain type, slider or clasp and what hangs at the ends. Give exact numbers, never "several".',
    'Reply with JSON only: {"count":"your count in order, left to right","subject":"English, under 70 words, exactly what the piece looks like with those counts and colors, in order from left to right"}',
  ].join('\n')
export const parseRealCount = (raw: string) => line((parseLooseJson(raw) as Record<string, any> | null)?.subject, 600)

/** 换成实拍图：出图和核对都看它，不再看店里那几张 */
export function lineupFromReal(item: Pick<BrandItem, 'lineup' | 'refs' | 'category' | 'subject' | 'sizeMm'>, real: { whole: string; decor?: string; subject: string }): BrandLineup {
  const now = lineupOf(item)
  const [option] = now.options
  const packs = (item.lineup?.options || []).filter((entry) => entry.id !== option.id)
  return { set: false, options: [{ ...option, name: option.name || '默认', look: '', photos: [real.whole] }, ...packs], parts: [{ ...now.parts[0], ...(real.subject ? { subject: real.subject } : {}), photos: [real.whole], closeup: real.decor }] }
}

/* ------------------------------------------------------------------ 参考图和提示词 */

const NOUN: Record<BrandCategory, string> = { necklace: 'necklace', bracelet: 'bracelet', earring: 'pair of earrings', ring: 'ring', other: 'product' }
const COUNT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const join = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
const pieces = (parts: BrandPart[]) => join(parts.map((part) => `one ${NOUN[part.category]}`))

export type BrandShotRefs = { paths: string[]; lines: string[]; productCount: number; scene?: number; gift?: number }

/** 这张图给 AI 看哪些参考图，按顺序写清楚每张是什么 */
export function brandShotRefs(input: { lineup: BrandLineup; state: Pick<BrandShotState, 'shot' | 'optionId' | 'part'>; scenePath?: string; giftPath?: string }): BrandShotRefs {
  const { lineup, state } = input
  const option = lineup.options.find((entry) => entry.id === state.optionId) || lineup.options[0]
  const paths: string[] = []
  const lines: string[] = []
  const add = (photos: string[], label: string) => {
    if (!photos.length) return
    const first = paths.length + 1
    paths.push(...photos)
    lines.push(`${photos.length > 1 ? `Images ${first}-${paths.length} show` : `Image ${first} shows`} ${label}.`)
  }
  // 成套的几件常常分开拍：每件都要有一张，不然没给照片的那件会被乱画
  const covering = (entry: BrandOption) => {
    const found = lineup.parts.map((part) => part.photos.find((path) => entry.photos.includes(path))).filter((path): path is string => Boolean(path))
    // 有一件没对上照片：这种颜色的照片都给
    return found.length === lineup.parts.length ? Array.from(new Set(found)) : entry.photos.slice(0, 3)
  }
  if (state.shot === 'group' && lineup.options.length > 1 && lineup.set) {
    for (const entry of lineup.options) add(covering(entry), `the real pieces of the set in version "${versionName(entry)}"`)
  } else if (state.shot === 'group' && lineup.options.length > 1) {
    // 每种一张；几种都在同一张照片里的只给一次
    const seen = new Map<string, string[]>()
    for (const entry of lineup.options) seen.set(entry.photos[0], [...(seen.get(entry.photos[0]) || []), versionName(entry)])
    for (const [photo, names] of seen) add([photo], `the real product in ${join(names.map((name) => `version "${name}"`))}`)
  } else {
    const part = state.shot === 'part' ? lineup.parts[state.part || 0] : undefined
    const focused = part ? option.photos.filter((path) => part.photos.includes(path)) : []
    const photos = focused.length ? focused : lineup.set && !part ? Array.from(new Set([...covering(option), ...option.photos])).slice(0, 3) : option.photos.slice(0, 2)
    const closeups = option === lineup.options[0] || !state.optionId ? (part ? [part] : lineup.parts).filter((entry) => entry.closeup) : []
    add(photos, `the real ${lineup.set ? 'set' : 'product'}${lineup.options.length > 1 ? ` in version "${versionName(option)}"` : ''}`)
    // 同一款不同颜色，只有一张照片时可能是叠着拍的：结构照第一种来。有两张以上就照它自己的
    const lead = lineup.options[0]
    if (option !== lead && photos.length < 2 && option.kind === 'color' && lead.kind === 'color' && lead.photos[0] && !photos.includes(lead.photos[0]) && !lineup.set) add([lead.photos[0]], `the same design in another color, laid out clearly: take the number and order of motifs, stones and links from here, but NEVER its color`)
    for (const entry of closeups) add([entry.closeup!], `the real ${NOUN[entry.category]}${lineup.set ? ' of this set' : ''}, enlarged: count its parts here`)
  }
  const refs: BrandShotRefs = { paths, lines, productCount: paths.length }
  if (input.scenePath) {
    add([input.scenePath], 'the scene to reuse: keep its surface, backdrop, colors and light, but nothing else from it')
    refs.scene = paths.length
  }
  if (input.giftPath) {
    add([input.giftPath], 'the brand gift packaging')
    refs.gift = paths.length
  }
  return refs
}
const versionName = (option: BrandOption) => option.look || option.name

const LUXE_LOOK =
  'Fine jewelry campaign photograph, square, 100mm lens, refined like a high-end jewelry house. Bright, clean and airy: one large soft daylight window from the left, fresh luminous skin, white and ivory tones that stay clean, never grey, beige-brown or dim. The jewelry is the brightest and sharpest thing in the photo with precise crisp sparkle on the stones, clearly standing out from everything around it.'
const PERSON =
  'Anonymous elegant adult woman in her late twenties, eyes outside the frame, luminous skin with real fine pores and even tone, slender neck, relaxed shoulders, natural correct anatomy, short neat sheer nude nails. Tasteful and modest. No other jewelry.'

/** 不写清楚，重画用的模型会画出青筋、皱纹、偏暗的手（2026-12-29） */
const HAND = 'Every visible hand, wrist and forearm belongs to a young adult woman of about twenty-two: slim and soft with smooth, fair, bright, even-toned skin. No bulging veins, no visible tendons, no wrinkles, no age spots, no arm hair, not tanned, not in shadow.'

type Style = { look: string; surface: string; backdrop: string; cloth: string }
export const isLuxeTemplate = (id: string) => id === 'luxe'
/** 按颜色件数写提示词、一张一张核对的模板 */
export const isCheckedTemplate = (id: string) => isLuxeTemplate(id) || isLifeTemplate(id)

/** 店里点击高的首图都像随手拍的：不修图、不摆道具，商品靠深色头发、灰墙、黑毛衣衬出来 */
const LIFE_LOOK =
  'A REAL casual photo taken by a customer or a friend on a recent phone, square, not an advertisement, not a studio photo and not a render: natural imperfect framing, true skin texture, real light with a clear direction, normal contrast with real dark tones, slight phone-lens depth. No retouched glow, no beige studio, no silk satin, no props arranged for the photo. The jewelry is in sharp focus and catches the light with small real sparkles.'
const LIFE_PERSON = 'She is an original anonymous young adult Asian woman of about twenty-two with fair, even, natural skin, eyes and upper face always outside the frame, correct natural anatomy, short natural soft pink nails. Modest everyday clothes. No other jewelry.'
function styleOf(template: BrandTemplate): Style {
  if (isLifeTemplate(template.id)) return { look: LIFE_LOOK, surface: 'a dark charcoal wool sweater laid smooth on a table by a window', backdrop: 'Behind it an ordinary room or a plain mid-grey wall, softly out of focus.', cloth: 'dark charcoal knit' }
  if (isLuxeTemplate(template.id)) return { look: LUXE_LOOK, surface: 'smooth ivory silk satin with a few soft broad folds', backdrop: 'Bright softly blurred ivory-white background.', cloth: 'ivory silk satin' }
  return {
    look: 'Photorealistic premium jewelry advertising photograph, square, 100mm lens, shallow depth of field, true-to-life metal and materials.',
    surface: template.scenePath ? 'the surface shown in the scene image' : `this setting: ${template.scene.replace(/The product rests on/gi, 'the jewelry rests on')}`,
    backdrop: `Setting: ${template.mood}.`,
    cloth: isWornTemplate(template.id) ? 'dark charcoal' : 'ivory silk',
  }
}

/** 每个商品轮着用，一店的首图别全是同一个姿势 */
const BRACELET_POSE = [
  'the forearm rises diagonally from the lower left to the upper right, back of the wrist to the camera, fingers outside the frame',
  'the forearm comes in from the right side and lies almost level, the relaxed hand going out of the frame on the left',
  'the forearm stands upright from the bottom edge, the hand softly bent and mostly outside the top of the frame',
]
/** 抽绳扣、尾珠画在手腕侧面时，链子总会断开挂着 */
const BRACELET_FIT = 'It is closed and sits snugly around the wrist: on both sides the plain chain follows the curve of the arm and disappears behind it. The clasp, slider and loose tail ends are at the back of the wrist and NOT visible; no chain hangs loose or ends in mid-air. The whole visible bracelet, plain chain included, rests flat ON the skin and follows the round shape of the wrist like a watch strap: a gentle even curve from one edge of the wrist to the other. It never sags into a deep U or V like a necklace, never stands up from the skin, never hangs from a finger. Only small charms may dangle from it.'

/** 单件戴着的近景 */
const wornCloseup = (category: BrandCategory, cloth: string, pose = 0): string =>
  ({
    necklace: `Close-up of collarbones and lower neck, cut just below the lips. A modest ${cloth} neckline runs along the bottom edge. The chain is fine and falls in a natural V, the pendant hangs by gravity in the hollow between the collarbones, slightly below the centre. Nothing covers the necklace.`,
    bracelet: `Very tight close-up of only one slender wrist, no face and no torso: ${BRACELET_POSE[pose % BRACELET_POSE.length]}. The camera is so close that the wrist is about 65% as wide as the image, and the decorated section runs across the middle of the frame facing the camera, spanning about 60% of the image width, in full focus. A little ${cloth} only at the edge. ${BRACELET_FIT}`,
    earring: `Tight side view of one ear, jawline and upper neck, dark silky hair tucked back behind the ear, a ${cloth} collar at the bottom edge. Exactly one earring is visible, hanging naturally from the lobe in the centre, the whole ear inside the frame.`,
    ring: `Close-up of one slender relaxed hand resting on ${cloth}, fingers gently together. The ring sits on the ring finger with its ornament facing the camera in the centre.`,
    other: `The product is worn or held the way it is meant to be used, in the centre and shot close, ${cloth} clothing.`,
  })[category]

const WORN_ALT: Record<BrandCategory, (cloth: string) => string> = {
  necklace: (cloth) => `Slightly wider view from the chin to the upper chest, body turned three-quarters, modest ${cloth} blouse with an open collar, the pendant in the centre. Nothing covers the necklace.`,
  bracelet: (cloth) => `Tight crop of only the forearms and hands, no face and no torso above the chest: the hand of the wrist wearing the bracelet rests lightly on the opposite forearm, ${cloth} sleeves pushed back. The wrist is about half as wide as the image and the decorated section faces the camera in the centre, spanning about 45% of the image width, in full focus. ${BRACELET_FIT}`,
  earring: (cloth) => `Three-quarter view from the cheekbone to the shoulder, eyes outside the frame, hair pinned back, ${cloth} blouse; one earring clearly visible in the centre.`,
  ring: (cloth) => `The hand holds the edge of a ${cloth} collar, fingers relaxed, the ring in the centre facing the camera.`,
  other: (cloth) => `The product in use, seen a little wider, ${cloth} clothing.`,
}
const HELD: Record<BrandCategory, string> = {
  necklace: 'A slender hand lifts the chain gently with the fingers, the pendant hangs free in front of the palm.',
  bracelet: 'A slender open hand, palm up and relaxed, seen from above, fills the frame; no neck, no torso. The closed bracelet lies on it: the decorated section stretches in one gentle curve across the fingers, facing the camera, spanning about 55% of the image width; the plain chain continues in one unbroken loop and rests in the palm. Nothing hangs in the air, nothing is threaded between the fingers.',
  earring: 'The pair lies in the open palm of a slender hand, both fronts facing the camera.',
  ring: 'A slender hand holds the ring between thumb and index finger, the ornament facing the camera.',
  other: 'A slender hand holds the product at its true size.',
}

/** 成套首图：一起戴着，每件都看得到 */
function wornSet(parts: BrandPart[], cloth: string) {
  const has = (category: BrandCategory) => parts.some((part) => part.category === category)
  const hand = has('bracelet') || has('ring')
  return [
    `Framing: from the ${has('earring') ? 'cheekbone' : 'lower lip'} to the upper chest, camera at collarbone height, head turned slightly away. A ${cloth} blouse with an open modest collar.`,
    has('necklace') ? 'The necklace is completely uncovered: a fine chain in a natural V, the pendant in the hollow between the collarbones.' : '',
    has('earring') ? 'Hair tucked back; one ear with its earring is fully visible.' : '',
    hand ? `Her hand comes up from the bottom of the frame and lightly touches the edge of the collar BELOW the necklace, never in front of it; the wrist is turned so the ${has('bracelet') ? 'bracelet' : 'ring'} faces the camera in the lower centre, fully inside the frame and not near the edge.` : '',
    has('other') ? 'Every other piece of the set is worn or used where it belongs and clearly visible.' : '',
    'All pieces are worn at the same time by the same person, all in focus.',
  ].filter(Boolean).join(' ')
}

const sizesOf = (parts: BrandPart[], place: 'worn' | 'hand' | 'alone') => parts.map((part) => productSizeRule({ kind: part.category, place: part.category === 'other' && place === 'worn' ? 'hand' : place, mm: part.sizeMm, text: part.subject })).filter(Boolean).join('\n')

/** 普通链条有几节没人数得准，也不影响款式；以前写进描述里的也去掉（C-31 的「17 links」白重画了两次） */
export const noLinkCount = (subject: string) => String(subject || '').replace(/\b(?:about |exactly )?\d+ (?:(?:plain|small|tiny|fine|oval|round|cable|box|chain|metal|silver-tone|gold-tone)[ -])*links?\b/gi, 'plain chain')

/** 这张图里该出现什么：写进出图和核对的提示词 */
export function brandShotContent(lineup: BrandLineup, state: Pick<BrandShotState, 'shot' | 'optionId' | 'part'>) {
  const option = lineup.options.find((entry) => entry.id === state.optionId) || lineup.options[0]
  const many = lineup.options.length > 1
  if (state.shot === 'group' && many) {
    const count = COUNT[lineup.options.length] || String(lineup.options.length)
    const noun = lineup.set ? `complete sets (each set is ${pieces(lineup.parts)})` : `${NOUN[lineup.parts[0].category]}s`.replace('pair of earringss', 'pairs of earrings')
    return { parts: lineup.parts, text: `exactly ${count} ${noun}: ${join(lineup.options.map((entry) => `one ${versionName(entry)}`))}` }
  }
  const parts = state.shot === 'part' ? [lineup.parts[state.part || 0] || lineup.parts[0]] : lineup.parts
  return { parts, text: `exactly ${pieces(parts)}${many ? `, ${lineup.set && parts.length > 1 ? 'all ' : ''}in the version ${versionName(option)}` : ''}` }
}

export function buildLineupImagePrompt(input: { lineup: BrandLineup; state: Pick<BrandShotState, 'shot' | 'optionId' | 'part' | 'fix' | 'look'>; template: BrandTemplate; refs: BrandShotRefs; /** 首图用第几种姿势 */ pose?: number }): string {
  const { lineup, state, template, refs } = input
  const style = styleOf(template)
  const content = brandShotContent(lineup, state)
  const category = content.parts[0].category
  const life = isLifeTemplate(template.id)
  const who = life ? LIFE_PERSON : PERSON
  const look = life && state.shot === 'cover' && !lineup.set ? LIFE_LOOKS[category].find((entry) => entry.id === state.look) || LIFE_LOOKS[category][0] : undefined
  const person = category === 'bracelet' || category === 'ring' || state.shot === 'hold' || lineup.set || look ? `${who} ${HAND}` : who
  let place = ''
  let sizes = ''
  let withPerson = true
  if (state.shot === 'cover' && !(isLuxeTemplate(template.id) || template.worn)) {
    withPerson = false
    place = `Still life: ${lineup.set ? 'all pieces of the set are arranged together with clear space between them' : 'the product is the single hero just below the centre'}, spanning about 60% of the image width, fully inside the frame, on ${style.surface}.`
    sizes = sizesOf(content.parts, 'alone')
  } else if (look) {
    place = `${look.scene}${category === 'bracelet' ? ` The BACK of the wrist faces the camera, never the inner side; no blue veins. The camera is close: the wrist alone is more than half as wide as the image. The whole decorated section faces the camera, spanning about 60% of the image width, every stone separate, in sharp focus. ${BRACELET_FIT}` : category === 'ring' ? ' The band goes straight around the finger. The camera is very close: only the fingers and knuckles are in the frame, the ring finger alone is about a quarter as wide as the image.' : ''}`
    sizes = sizesOf(content.parts, 'worn')
  } else if (state.shot === 'cover') {
    place = `${lineup.set ? wornSet(lineup.parts, style.cloth) : wornCloseup(category, style.cloth, input.pose)} ${style.backdrop}`
    sizes = sizesOf(content.parts, 'worn')
  } else if (state.shot === 'wear') {
    place = `${WORN_ALT[category](style.cloth)} ${style.backdrop}`
    sizes = sizesOf(content.parts, 'worn')
  } else if (state.shot === 'part') {
    place = `${wornCloseup(category, style.cloth)} ${style.backdrop} Only this one piece of the set is in the photo.`
    sizes = sizesOf(content.parts, 'worn')
  } else if (state.shot === 'hold') {
    place = `${HELD[category]} ${style.cloth} sleeve. ${style.backdrop}`
    sizes = sizesOf(content.parts, 'hand')
  } else {
    withPerson = false
    sizes = sizesOf(content.parts, 'alone')
    const on = `on ${style.surface}, seen from slightly above`
    if (state.shot === 'group') place = lineup.options.length > 1
      ? `Still life ${on}: the ${lineup.set ? 'sets lie side by side, each set kept together' : 'versions lie side by side in the same pose'}, evenly spaced, not touching or crossing each other, all the same real size, all fully inside the frame and all in sharp focus.`
      : `Flat lay ${on}: every piece of the set is laid out neatly, complete with chain and clasp, not touching or crossing each other, fully inside the frame and all in sharp focus.`
    else if (state.shot === 'gift') place = `Still life ${on}: the ${lineup.set ? 'pieces lie' : 'product lies'} in the lower half, large and in sharp focus, taking about 75% of the width. Behind it, further back and small, stands the brand gift packaging, slightly out of focus: the WHOLE packaging including the full loops of any ribbon handles is inside the frame with empty space above it, its total height at most 40% of the image height. Never crop the top of the bag.`
    else if (state.shot === 'macro') place = `Extreme macro ${on}: only the main ornament and the parts right next to it, the ornament fills about 60% of the frame at a slight angle, razor-sharp, resting naturally on the surface with real contact shadows; the rest of the piece runs out of the frame softly out of focus.`
    else place = `Still life ${on}: ${lineup.set ? 'the pieces of the set lie side by side, one left and one right, with clear empty space between them, never overlapping, crossing or lying inside each other' : 'the whole product is laid out in a relaxed natural curve'}, centred, spanning about 70% of the image width, fully inside the frame, in sharp focus.`
  }
  const sceneGift = Boolean(refs.gift && state.shot === 'cover')
  return [
    style.look,
    ...(withPerson ? [person] : []),
    refs.lines.join(' '),
    `The photo shows ${content.text}, and no other jewelry or product.`,
    ...content.parts.map((part) => `${content.parts.length > 1 ? `The ${NOUN[part.category]}` : 'Product'}: ${noLinkCount(part.subject) || 'as in the reference images'}.`),
    lineup.options.length > 1 ? 'The versions differ only as described above. The color words are just labels: match the real hue, lightness and saturation of the reference photo of that version (a pale color stays pale), and do not mix colors between versions.' : '',
    'Copy the jewelry EXACTLY from its reference photos: same number and order of motifs, same petal and stone counts, and between every two neighboring motifs exactly as many small stones as in the photo, no more and no fewer; plain chain between motifs only keeps about the same length; same metal color, chain type and clasp. Do not redesign, simplify, add or remove anything. If a part is not visible in the photos, keep it out of view instead of inventing it. Ignore people, hands, props, text, logos and watermarks in the product photos.',
    lineup.options.length > 1 ? '' : 'The product photos may be casual phone photos with a yellow or dark color cast: ignore the cast and show the metal and stones in clean neutral daylight, in the colors described above. Silver-tone metal is cool bright white silver, never yellowish, champagne or gold.',
    place,
    sizes,
    sceneGift ? `On the table behind the hand the brand gift packaging from image ${refs.gift} stands small and slightly out of focus, about 24% of the image width, complete and not cut off by the frame, same shape, color and printing; it never touches or covers the jewelry.` : '',
    refs.gift ? 'No text except what is printed on the brand packaging itself.' : 'No text, no letters, no logo, no watermark, no packaging.',
    `${life ? '' : 'One top corner and the bottom strip of the image are calm and free of jewelry. '}No frame, no border, no collage.`,
    state.fix ? `A previous attempt was rejected for this mistake, do not repeat it: ${state.fix}` : '',
  ].filter(Boolean).join('\n')
}

/* ------------------------------------------------------------------ 核对 */

export function buildLineupCheckPrompt(input: { lineup: BrandLineup; state: Pick<BrandShotState, 'shot' | 'optionId' | 'part'>; refs: BrandShotRefs; gift: boolean; person: boolean }) {
  const { refs } = input
  const content = brandShotContent(input.lineup, input.state)
  const names = content.parts.map((part) => NOUN[part.category])
  const worn = input.person && input.state.shot !== 'hold' && content.parts.some((part) => part.category === 'bracelet')
  const sizes = input.person ? content.parts.map((part) => productSizeRule({ kind: part.category, place: 'any', mm: part.sizeMm, text: part.subject }).split(' The product photos are macro')[0]).filter(Boolean) : []
  return [
    `${refs.lines.slice(0, refs.lines.length - (refs.scene ? 1 : 0) - (refs.gift ? 1 : 0)).join(' ')} These are the REAL product.`,
    `Image ${refs.productCount + 1} is a NEW photo to inspect. It must show ${content.text}.`,
    ...content.parts.map((part) => `The ${NOUN[part.category]}: ${noLinkCount(part.subject)}.`),
    'First count in the real photos, then count in the new photo, naming every motif along the piece one by one in order (1 filled, 2 open, ...) and the stones in every gap (2, 2, ...): how many separate pieces, how many motifs are visible, petals per motif, small stones between two neighboring motifs, strands. Also name the outline of every stone and motif in both (heart, round, oval, drop, square, flower, bow ...): a heart that became round, or any other changed outline, is a difference. Write both counts down before you judge. Parts hidden behind the body or outside the frame are fine. Never count the links of plain chain: a longer, shorter, finer or coarser stretch of plain chain is fine. Tiny plain metal connecting rings do not count: never reject for one ring more or less, nor for a slightly different tint of a single tiny stone. Ignore background, light and camera angle.',
    content.parts.some((part) => part.category === 'earring') ? 'Earrings are sold as a pair: one worn while the other ear is out of view, or one worn and the other held in the fingers, is correct.' : '',
    `Set "same" to false if a count differs where it can be seen clearly, a color or version is wrong, a piece is missing or extra, a motif or stone has another shape, the chain is broken, ${worn ? 'the bracelet does not rest on the wrist (it sags in a deep U or V, stands up from the skin or hangs in the air; small dangling charms are fine; note "链子没贴着手腕"), ' : ''}the anatomy of a hand, ear or neck is wrong, or a ring band does not go straight around the finger.`,
    `${input.gift ? 'The gift bag and gift box with their printed brand logo and name belong in this photo and are correct; any other' : 'Any'} visible text or logo in the NEW photo is also a mistake; text in the real photos does not matter.`,
    sizes.length ? `Check the size on the body too. ${sizes.join(' ')} Only if a piece is drawn more than ${content.parts.every((part) => part.sizeSure) ? '1.6' : '2.3'} times that size, set "same" to false with the note "商品画得太大".` : '',
    'Reply with one JSON object only, in this key order:',
    `{"real":"counts in the real photos","photo":"counts in the new photo","pieces":[{"piece":"${names.join('|')}","same":true|false,"box":[ymin,xmin,ymax,xmax]}],"same":true|false,"note":"if false: the problem in Simplified Chinese, under 25 characters, else empty","box":[ymin,xmin,ymax,xmax]}`,
    'pieces: one entry per separate piece in the new photo. Boxes are tight, 0-1000; for a necklace only the pendant, not the plain chain. The last box covers all pieces together.',
  ].filter(Boolean).join('\n')
}

function boxOf(value: unknown, min = 0.02): BrandBox | undefined {
  const numbers = list(value).map((n) => Number(n) / 1000)
  const [y0, x0, y1, x1] = numbers
  return numbers.length === 4 && numbers.every((n) => n >= 0 && n <= 1) && x1 - x0 > min && y1 - y0 > min ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : undefined
}

export type BrandLineupVerdict = { check: 'ok' | 'warn'; note: string; box?: BrandBox; wrong: Array<{ piece: string; box: BrandBox }> }
export function parseLineupCheck(raw: string): BrandLineupVerdict | null {
  let json: Record<string, any> | null = null
  try { json = parseLooseJson(raw) as Record<string, any> | null } catch { return null }
  if (!json || typeof json.same !== 'boolean') return null
  const wrong = list(json.pieces).flatMap((piece) => {
    const box = boxOf(piece?.box)
    return piece?.same === false && box ? [{ piece: line(piece.piece, 30), box }] : []
  })
  const same = json.same && !wrong.length
  return { check: same ? 'ok' : 'warn', note: same ? '' : line(json.note, 60), box: boxOf(json.box, 0.05), wrong }
}

/* ------------------------------------------------------------------ 太小就放大重画 */

/** 画面里这么小的首饰，整张重画多半还是错：裁出来放大单独画 */
const SMALL_SIDE = 0.46
export function zoomArea(wrong: BrandLineupVerdict['wrong']): { x: number; y: number; size: number; piece: string } | null {
  if (wrong.length !== 1) return null
  const { box, piece } = wrong[0]
  const side = Math.max(box.w, box.h)
  if (side > SMALL_SIDE) return null
  const size = Math.min(0.6, Math.max(0.28, side * 1.7))
  const clamp = (value: number) => Math.max(0, Math.min(1 - size, value))
  return { x: clamp(box.x + box.w / 2 - size / 2), y: clamp(box.y + box.h / 2 - size / 2), size, piece }
}

export function buildZoomFixPrompt(input: { lineup: BrandLineup; state: Pick<BrandShotState, 'shot' | 'optionId' | 'part'>; piece: string; note: string; refCount: number }) {
  const content = brandShotContent(input.lineup, input.state)
  const part = content.parts.find((entry) => NOUN[entry.category] === input.piece) || content.parts[0]
  const option = input.lineup.options.find((entry) => entry.id === input.state.optionId) || input.lineup.options[0]
  return [
    `Image 1 is a close crop of a jewelry photo. ${input.refCount > 1 ? `Images 2-${input.refCount + 1} are` : 'Image 2 is'} the real product.`,
    `Redraw the crop at much higher detail and correct ONLY the ${NOUN[part.category]} so that it is exactly the real one: ${noLinkCount(part.subject)}${input.lineup.options.length > 1 ? `, version ${versionName(option)}` : ''}.`,
    'Same number and order of motifs, same petal and stone counts, between every two neighboring motifs exactly as many small stones as in the real product.',
    input.note ? `What is wrong now: ${input.note}.` : '',
    'Keep the position, size, angle and drape of the jewelry, and keep the skin, hand, fabric, background, light, colors and framing of image 1 unchanged, so the crop can be put back into the photo without a visible seam.',
    'No text, no logo, no extra jewelry.',
  ].filter(Boolean).join('\n')
}

/* ------------------------------------------------------------------ 图上的小字 */

/** 合照写清楚几件、几种颜色；单独图写颜色名 */
export function brandShotCaption(lineup: BrandLineup, state: Pick<BrandShotState, 'shot' | 'optionId'>, market?: ShopMarket) {
  const words = shopMarket(market)
  if (state.shot === 'option') return lineup.options.find((entry) => entry.id === state.optionId)?.nameVi || ''
  if (state.shot !== 'group') return ''
  const names = lineup.parts.map((part) => words.pieces[part.category])
  const set = lineup.set ? `${words.set(lineup.parts.length)}${names.every(Boolean) ? `: ${names.join(' + ')}` : ''}` : ''
  const colors = lineup.options.map((option) => option.nameVi).filter(Boolean)
  const several = lineup.options.length > 1 && colors.length === lineup.options.length
  if (!several) return set
  const word = lineup.options.every((option) => option.kind === 'color') ? words.color : words.style
  // 太长印不下，只写几种
  const tail = colors.length > 4 ? '' : `: ${colors.join(' · ')}`
  return set ? `${words.set(lineup.parts.length)} · ${colors.length} ${word}${tail}` : `${colors.length} ${word}${tail}`
}

/** 做好的图对应哪些规格值；只是包装不同的用「商品+礼盒」那张 */
export function brandSpecImages(lineup: BrandLineup | undefined, outputs: Array<{ key: string; path: string }>): Record<string, string> {
  const out: Record<string, string> = {}
  const of = (key: string) => outputs.find((output) => output.key === key)?.path
  const drawn = drawnOptions(lineup)
  const single = drawn.length === 1
  for (const option of lineup?.options || []) {
    const path = option.kind === 'pack' ? of('gift') : of(`option:${option.id}`) || (single && lineup!.set ? of('group') : undefined)
    if (path) for (const id of option.valueIds) out[id] = path
  }
  return out
}
