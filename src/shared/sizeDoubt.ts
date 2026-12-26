/**
 * 耳环填的尺寸会不会只量了圈、没算吊坠。这里只有提示词和算法（纯函数），看图在 main/modules/viral-shoot/sizeDoubt.ts。
 * A-286、A-264 都填 13 毫米，看图整只约 24、18 毫米：照 13 画的图不是被说太大，就是把款式压变形。
 */
import { parseLooseJson } from './looseJson'

const EAR_MM = 62
/** 按填的尺寸推出来的圈小于这么多：戴不进耳垂，填的多半只是圈 */
export const HOOP_MIN_MM = 9.5
/** 戴在耳朵上的，量出来是填的这么多倍才怀疑：按耳朵量本身有误差 */
export const WORN_TIMES = 1.4

/** 都是占图高的千分之几。没有就是没看到 */
export type SizeParts = { whole: number; /** 下面吊着东西时，光是圈有多高 */ hoop?: number; /** 戴着时整只耳朵有多高 */ ear?: number }
/** mm 填的；about 看图整只大约多少；worn 是照着耳朵量出来的 */
export type SizeDoubt = { mm: number; about: number; worn?: true }

export const SIZE_PARTS_PROMPT = `Look at ONE earring in this product photo: the one seen most completely; if one is worn in an ear, take that one.
Boxes are [left, top, right, bottom] from 0 to 1000, relative to the full picture. Fit them tightly.
"whole": the whole earring, from its very top (hoop, post or hook) to the lowest tip of everything that hangs.
"hangs": true only when a charm, bow, stone or chain hangs BELOW the lowest point of a hoop or ring. An ornament fixed on the hoop itself does not hang. A stud or hook without a hoop: false.
"hoop": the hoop or ring alone, without anything hanging from it; null when hangs is false.
"ear": the whole human ear wearing it, from the top of the helix to the bottom of the lobe; null when no ear wears it or a part of that ear is outside the picture or covered.
Reply JSON only: {"whole":[0,0,0,0],"hangs":false,"hoop":null,"ear":null}`

const heightOf = (box: unknown) => {
  if (!Array.isArray(box) || box.length !== 4) return undefined
  const [l, t, r, b] = box.map(Number) as [number, number, number, number]
  return [l, t, r, b].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && r > l && b - t >= 10 ? b - t : undefined
}

/** 答得不成样子是 null */
export function parseSizeParts(raw: string): SizeParts | null {
  let said: Record<string, unknown> | null
  try {
    said = parseLooseJson(raw) as Record<string, unknown> | null
  } catch {
    return null
  }
  const whole = heightOf(said?.whole)
  if (!whole) return null
  const hoop = said!.hangs === true ? heightOf(said!.hoop) : undefined
  const ear = heightOf(said!.ear)
  return { whole, ...(hoop && hoop < whole ? { hoop } : {}), ...(ear ? { ear } : {}) }
}

/** 填的尺寸可疑就返回看图估的整只大小。有耳朵比着的只信耳朵；没吊东西的不怀疑 */
export function sizeDoubtOf(mm: number, parts: SizeParts): SizeDoubt | null {
  if (parts.ear) {
    const about = (parts.whole / parts.ear) * EAR_MM
    return about >= mm * WORN_TIMES ? { mm, about: Math.round(about), worn: true } : null
  }
  if (!parts.hoop) return null
  return (mm * parts.hoop) / parts.whole < HOOP_MIN_MM ? { mm, about: Math.round((mm * parts.whole) / parts.hoop) } : null
}

export const sizeDoubtText = ({ mm, about, worn }: SizeDoubt) =>
  `填的 ${mm} 毫米${worn ? '可能量小了' : '可能只是圈，没算吊坠'}；看图整只约 ${about} 毫米。量一下从圈顶到坠底，改到商品库会自动接着画；确认没填错就点重新开始`
