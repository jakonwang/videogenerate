/**
 * 首饰真实大小。只写“合理大小”没用，模型会照着微距参考图把商品画得很大；
 * 写明毫米数和占耳朵、手指的比例才管用（实测小耳圈从占耳高 26% 降到 19%）。
 */
export type SizeKind = 'earring' | 'necklace' | 'bracelet' | 'ring' | 'other'
export type SizePlace = 'worn' | 'hand' | 'alone' | 'any'

/** 耳环=单只从上到下；项链=吊坠；手链=装饰部分的宽；戒指=戒面（没有毫米数就按它和戒圈的比例） */
const TYPICAL: Record<'earring' | 'necklace' | 'bracelet', number> = { earring: 12, necklace: 16, bracelet: 14 }
const MAX: Record<SizeKind, number> = { earring: 110, necklace: 80, bracelet: 45, ring: 35, other: 2000 }
const PART: Record<SizeKind, string> = {
  earring: 'one earring, top to bottom as worn,',
  necklace: 'the pendant (not the chain)',
  bracelet: 'the largest decorative motif',
  ring: 'the ornament on top of the ring',
  other: 'the product at its longest side',
}

export function sizeKindOf(value: unknown): SizeKind {
  const text = String(value || '').toLowerCase()
  if (/hair|key|发夹|发圈|钥匙/.test(text)) return 'other'
  if (/(^|[^a-z])ear(?!bud|phone|plug)|耳(?!机)/.test(text)) return 'earring'
  if (/necklace|pendant|项链/.test(text)) return 'necklace'
  if (/bracelet|bangle|手链|手镯/.test(text)) return 'bracelet'
  if (/(^|[^a-z])rings?([^a-z]|$)|戒/.test(text)) return 'ring'
  return 'other'
}

export function cleanSizeMm(kind: SizeKind, value: unknown) {
  const mm = Number(value)
  return Number.isFinite(mm) && mm >= 3 && mm <= MAX[kind] ? Math.round(mm) : undefined
}

/** 从“approximately 14-18 mm tall”这类描述里取最大的一段，区间取中间；超出这类商品可能范围的（多半是链长）不要 */
export function parseSizeMm(kind: SizeKind, text: string) {
  let best: number | undefined
  for (const match of String(text || '').matchAll(/(\d+(?:\.\d+)?)(?:\s*(?:-|–|—|~|to|至|到)\s*(\d+(?:\.\d+)?))?\s*(mm\b|millimet|毫米|cm\b|centimet|厘米)/gi)) {
    const scale = /^(cm|centi|厘)/i.test(match[3]) ? 10 : 1
    const middle = ((Number(match[1]) + Number(match[2] || match[1])) / 2) * scale
    const mm = cleanSizeMm(kind, middle)
    if (mm && (!best || mm > best)) best = mm
  }
  return best
}

/** 各款耳环常见大小（单只从上到下）。店里大多是小巧款，只有说明是大的、长的才放大 */
export const EARRING_STYLE_MM = { stud: 8, huggie: 12, tiny_drop: 14, small_drop: 18, drop: 22, long_drop: 40, large_hoop: 40 } as const

const SMALL = /\b(small|petite|tiny|dainty|compact|delicate|minimal\w*|huggies?|short|modest)\b|小巧|小款|迷你|精致/

function typicalEarringMm(value: string) {
  const small = SMALL.test(value)
  // “small-to-medium statement earring” 说的是抢眼，不是大
  if (!small && /\b(large|big|oversized|statement) (hoop|earring)|大耳[圈环]/.test(value) && !/(not|rather than|never) (an? )?(large|big|oversized|statement)/.test(value)) return EARRING_STYLE_MM.large_hoop
  if (/\b(drops?|dangl\w*|tassel|pendant|charm|suspend\w*|hanging)\b|流苏|吊坠|耳坠/.test(value)) {
    if (!small && /\b(long|shoulder-length|duster)\b|tassel|流苏|长款/.test(value)) return EARRING_STYLE_MM.long_drop
    if (/\b(tiny|very short)\b/.test(value) && !/huggie|hoop/.test(value)) return EARRING_STYLE_MM.tiny_drop
    return small ? EARRING_STYLE_MM.small_drop : EARRING_STYLE_MM.drop
  }
  if (/huggie|hoop|耳圈|耳扣/.test(value)) return EARRING_STYLE_MM.huggie
  if (/stud|耳钉/.test(value)) return EARRING_STYLE_MM.stud
  return TYPICAL.earring
}

/** 没有任何毫米数时按款式给一个常见大小 */
function typicalMm(kind: SizeKind, text: string) {
  if (kind === 'other' || kind === 'ring') return undefined
  return kind === 'earring' ? typicalEarringMm(text.toLowerCase()) : TYPICAL[kind]
}

export function realSizeMm(input: { kind: SizeKind; mm?: number; text?: string }) {
  const text = String(input.text || '')
  return cleanSizeMm(input.kind, input.mm) ?? parseSizeMm(input.kind, text) ?? typicalMm(input.kind, text)
}

/** 描述里有没有能判断耳环大小的话；没有就得看图 */
export const hasSizeHint = (text: string) => Boolean(parseSizeMm('earring', text)) || /stud|huggie|hoop|drop|dangl|tassel|耳钉|耳圈|耳扣|耳坠|流苏/i.test(text)

/** AI 估的大小（不是资料里写的）常偏大：耳环最多按这个款式的常见大小算 */
export function cautiousSizeMm(kind: SizeKind, value: unknown, stated: boolean, text: string) {
  const mm = cleanSizeMm(kind, value)
  return kind === 'earring' && mm && !stated ? Math.min(mm, typicalEarringMm(text.toLowerCase())) : mm
}

const BODY: Record<'earring' | 'necklace' | 'bracelet', { worn: (mm: number) => string }> = {
  earring: { worn: (mm) => `an adult ear is about 62 mm tall, so one earring is only about ${Math.round((mm / 62) * 100)}% of the ear height` },
  necklace: { worn: (mm) => `an adult woman's neck is about 110 mm wide, so the pendant is only about ${Math.round((mm / 110) * 100)}% of the neck width` },
  bracelet: { worn: (mm) => `an adult woman's wrist is about 52 mm wide, so the motif is only about ${Math.round((mm / 52) * 100)}% of the wrist width` },
}

/** 戒指最容易画错的是戴法：戒圈顺着手指斜放、留空隙、滑到手背上 */
const RING_FIT =
  'RING FIT (most important): the ring sits on the finger segment between the knuckle and the base of the finger, clearly above the skin web and never on the back of the hand. The band runs straight across the finger, at a right angle to the direction the finger points, and wraps snugly around it with no gap; only the upper part of the band is visible, the rest is hidden behind the finger. Rotate the ring from its product photo angle to match the finger; do not paste it at the photo angle. Its ornament is centred on top of the finger.'

function ringRule(mm: number | undefined, place: SizePlace) {
  const size = `REAL SIZE: an adult woman's finger and the opening of the band are both about 16-17 mm wide.${mm ? ` The ornament is about ${mm} mm across.` : ''} Keep the ornament exactly as large relative to the band as in the product photo; never enlarge the ring to show it off, move the camera closer instead.`
  if (place === 'hand') return size
  if (place === 'alone') return `${size} Surface texture, fabric folds and props must be at the scale of a close-up of such a small object.`
  return `${place === 'any' ? 'If the ring is worn on a finger: ' : ''}${RING_FIT} ${size}`
}

export function productSizeRule(input: { kind: SizeKind; place: SizePlace; mm?: number; text?: string }) {
  const { kind, place } = input
  const mm = realSizeMm(input)
  if (kind === 'ring') return ringRule(mm, place)
  if (!mm) return ''
  const lines = [`REAL SIZE (most important): in real life ${PART[kind]} is about ${mm} mm.`]
  if (place === 'alone') {
    lines.push(`Show it as a close-up of a ${mm} mm object: fabric folds, surface texture and props around it must be at that same scale, so it never looks like a large object.`)
    return lines.join(' ')
  }
  if (kind !== 'other') {
    const worn = BODY[kind].worn(mm)
    const hand = `an adult woman's finger is about 16 mm wide and her palm about 75 mm, so it is only about ${(mm / 16).toFixed(1)} finger widths long${mm <= 20 ? ` - ${mm <= 13 ? 'about the size of her little fingernail' : 'about the size of her thumbnail'}, and it fits within a single finger segment instead of reaching across several fingers` : ''}`
    lines.push(place === 'worn' ? `For scale, ${worn}.` : place === 'hand' ? `For scale, ${hand}.` : `If the ear, neck, wrist or finger wearing it is visible: ${worn}. If it is held in a hand: ${hand}.`)
    if (place === 'hand') lines.push(`Frame it so the picture is about ${Math.max(90, Math.round(mm * 3.2))} mm wide in real life, only part of the hand; one piece then takes about ${Math.round((mm / Math.max(90, mm * 3.2)) * 100)}% of the picture height.`)
    if (kind === 'earring' && mm <= 16 && place !== 'hand') lines.push('It sits close to the earlobe and ends only a few millimeters below it.')
  }
  lines.push('The product photos are macro shots and do not show the real size. Never enlarge the product to show it off; if details become small, keep them small. To make it easier to see, move the camera closer so the body part grows together with the product.')
  return lines.join(' ')
}
