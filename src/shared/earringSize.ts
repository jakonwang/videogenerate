import { parseLooseJson } from './looseJson'
import { cleanSizeMm, EARRING_STYLE_MM } from './productSize'

/**
 * 出图后量耳环的真实大小：让看图模型只标点，毫米数由这里按耳朵高、手指宽算，不听它估。
 * 提示词里写了毫米数，模型也常把小耳圈画大一倍，所以要量、要改小。
 */
const EAR_MM = 62
const FINGER_MM = 16
/** 大两成以上、并且差出 2.5 毫米才改：量本身有一成左右误差，别为一点点重出图 */
export const earringTooBig = (drawnMm: number, targetMm: number) => drawnMm > targetMm * 1.2 && drawnMm - targetMm > 2.5

/** 戴着要紧致：耳圈贴着耳垂，不往下垂着晃 */
export const EARRING_SNUG_LINE = 'Fit: snug and dainty. The piercing is in the middle of the ear lobe. A hoop is a tiny huggie that hugs the lobe closely: its inside nearly touches the lower edge of the lobe, with no visible gap between hoop and skin, and it does not hang loose below the lobe. A charm hangs right under the lobe on a very short link.'

export const EARRING_MEASURE_PROMPT = [
  'Measure this photo. Give points as [y, x] on a 0-1000 scale of the image height and width. Mark points exactly on the visible edges.',
  '"earring": the two ends of ONE earring along its longest direction, from the very top of the hoop, stud or hook to the lowest tip of the drop, as [[y,x],[y,x]]. If one is worn in a visible ear, always measure that one, never one held closer to the camera; otherwise choose the one seen most completely.',
  '"ear": the top and the bottom edge of the human ear wearing it (top of the helix, bottom of the lobe), or null if the whole ear is not visible.',
  '"fingers": for EACH of the index, middle and ring finger that is visible (give all three when three are visible; not the thumb or little finger), the two opposite edges straight across the finger, perpendicular to the direction it points, at its middle segment, as [[[y,x],[y,x]],...]. Empty if no finger is visible.',
  'Reply with one JSON object only: {"earring":[[y,x],[y,x]]|null,"ear":[[y,x],[y,x]]|null,"fingers":[[[y,x],[y,x]]]}',
].join('\n')

/** 画里的一只耳环相当于真实多少毫米；量不出来返回 undefined。aspect = 宽 / 高 */
export function parseEarringMm(raw: string, aspect = 1) {
  const json = (parseLooseJson(raw) || {}) as Record<string, unknown>
  const length = (value: unknown) => {
    if (!Array.isArray(value) || value.length !== 2) return 0
    const points = value.map((point) => (Array.isArray(point) ? point.map(Number) : []))
    if (points.some((point) => point.length !== 2 || point.some((n) => !Number.isFinite(n) || n < 0 || n > 1000))) return 0
    return Math.hypot(points[0][0] - points[1][0], (points[0][1] - points[1][1]) * aspect)
  }
  const earring = length(json.earring)
  const ear = length(json.ear)
  const widths = (Array.isArray(json.fingers) ? json.fingers.map(length) : []).filter((n) => n > 15).sort((a, b) => a - b)
  const finger = widths.length ? (widths[(widths.length - 1) >> 1] + widths[widths.length >> 1]) / 2 : 0
  if (!earring) return undefined
  if (ear > 40) return (earring / ear) * EAR_MM
  if (finger) return (earring / finger) * FINGER_MM
  return undefined
}

/** 这次量是照着整只耳朵比的：比照着手指准（手离镜头常常更近或更远） */
export const measuredByEar = (raw: string) => {
  const json = (parseLooseJson(raw) || {}) as Record<string, unknown>
  return Array.isArray(json.ear) && json.ear.length === 2
}

export function earringShrinkPrompt(drawnMm: number, targetMm: number) {
  // 模型总是缩得不够（实测要 34% 给 42%），多要一点
  const percent = Math.max(20, Math.round((targetMm / drawnMm) * 88))
  return [
    `Edit image 1. The earrings are drawn far too large. Shrink every earring to ${percent}% of its current height and width, as if it were a real ${targetMm} mm earring, and change nothing else.`,
    `Measured result: each earring must be only ${(targetMm / FINGER_MM).toFixed(1)} finger widths or ${Math.round((targetMm / EAR_MM) * 100)}% of the ear height from top to bottom.`,
    'Keep the same camera distance, framing, hand, fingers, ear, face, skin, hair, background and light; do not zoom. A worn earring stays at the same piercing and hangs from it; earrings in a hand stay at the same place, resting on the skin. Fill the area they no longer cover with natural skin or background and give them small, matching contact shadows.',
    'Image 2 is the real product: keep its exact design, number of parts, stones and metal color. Do not copy its size. No text, no logo.',
  ].join('\n')
}

/** 上架、换景时没有商品描述，看一眼商品图判断款式，再按款式的常见大小算 */
export const EARRING_STYLE_PROMPT = [
  'Look at the earring in this product photo and classify it. Macro photos make jewelry look big, and most products of this shop are small and delicate, so choose the smaller class when unsure.',
  'stud: sits on the lobe, nothing hanging. huggie: small hoop close to the lobe, nothing hanging. tiny_drop: stud with one tiny bead or charm just below the lobe. small_drop: small hoop or stud with a short charm. drop: clearly hangs, up to about 2-3 times its top part. long_drop: long chain, tassel or threader hanging far below the ear. large_hoop: thin wide hoop, obviously larger than an earlobe.',
  'statedMm: the height of one earring in millimeters only if it is printed as a number in the photo, else null.',
  'Reply with one JSON object only: {"style":"stud|huggie|tiny_drop|small_drop|drop|long_drop|large_hoop","statedMm":number|null}',
].join('\n')

export function parseEarringStyleMm(raw: string) {
  const json = (parseLooseJson(raw) || {}) as Record<string, unknown>
  const stated = json.statedMm ? cleanSizeMm('earring', json.statedMm) : undefined
  const style = String(json.style || '')
  return stated ?? (Object.hasOwn(EARRING_STYLE_MM, style) ? EARRING_STYLE_MM[style as keyof typeof EARRING_STYLE_MM] : undefined)
}
