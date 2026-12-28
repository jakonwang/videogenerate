import { LOCALIZE_LANGUAGES, type LocalizeLanguage } from '../../../shared/localize'

const codeOf = (language: string) => String(language || 'vi').toLowerCase().split(/[-_]/)[0]!
export const languageOf = (language: string) => {
  const code = codeOf(language)
  return code in LOCALIZE_LANGUAGES ? { code: code as LocalizeLanguage, ...LOCALIZE_LANGUAGES[code as LocalizeLanguage] } : { code: 'vi' as const, ...LOCALIZE_LANGUAGES.vi }
}
const NATIONS: Record<LocalizeLanguage, string> = { vi: 'Vietnamese', th: 'Thai', id: 'Indonesian', ms: 'Malaysian', en: 'American' }
export const nationOf = (language: string) => NATIONS[languageOf(language).code]

/** 一秒能说几个词。越南语一个词一个音节，12-27 实测人物说话约 2.7 个；泰语不分词，按字母算 */
const PER_SEC: Record<LocalizeLanguage, number> = { vi: 2.6, th: 9, id: 2, ms: 2, en: 2.4 }
export const wordCount = (text: string, language: string) => languageOf(language).code === 'th' ? (text.match(/[\u0e01-\u0e2e\u0e30-\u0e33\u0e40-\u0e45]/g) ?? []).length : (text.match(/[\p{L}\p{N}]+/gu) ?? []).length
/** 旁白比人物说得快一点 */
export const speechSeconds = (text: string, language: string, narrator = false) => wordCount(text, language) / (PER_SEC[languageOf(language).code] * (narrator ? 1.2 : 1)) + (narrator ? 0.4 : 0.6)
export const maxWords = (seconds: number, language: string) => Math.floor((seconds - 0.6) * PER_SEC[languageOf(language).code])

/** 比台词用：大小写、标点、声调都不计较（听写常写错声调） */
export const plainWords = (text: string) => text.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, (mark) => (/[\u0e00-\u0e7f]/.test(mark) ? mark : '')).replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim()

/** 两句话有多像，0~1：去掉空格逐字母比 */
export function similarity(a: string, b: string): number {
  const x = plainWords(a).replace(/ /g, '')
  const y = plainWords(b).replace(/ /g, '')
  if (!x || !y) return x === y ? 1 : 0
  let row = Array.from({ length: y.length + 1 }, (_, i) => i)
  for (let i = 1; i <= x.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= y.length; j += 1) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1))
    row = next
  }
  return 1 - row[y.length]! / Math.max(x.length, y.length)
}
const spokenWords = (text: string) => text.toLowerCase().normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
/**
 * 整句像、关键的一个词却说成了别的：12-27「Vòng（手链）」说成「Váy（裙子）」照样过了，故事就讲不通。
 * 只有声调不同、少一两个字、两个字母以内的语气词不算（听写常这样）。泰语不分词，看不了
 */
export function wrongWord(heard: string, text: string): { said: string; want: string } | null {
  if (/[\u0e00-\u0e7f]/.test(text)) return null
  const [said, want] = [spokenWords(heard), spokenWords(text)]
  const off = (a: string, b: string) => 1 - similarity(a, b)
  const cost = Array.from({ length: said.length + 1 }, (_, i) => Array.from({ length: want.length + 1 }, (_, j) => i + j))
  for (let i = 1; i <= said.length; i += 1) for (let j = 1; j <= want.length; j += 1) cost[i]![j] = Math.min(cost[i - 1]![j]! + 0.75, cost[i]![j - 1]! + 0.75, cost[i - 1]![j - 1]! + off(said[i - 1]!, want[j - 1]!))
  for (let i = said.length, j = want.length; i && j;) {
    const pair = off(said[i - 1]!, want[j - 1]!)
    if (Math.abs(cost[i]![j]! - cost[i - 1]![j - 1]! - pair) < 1e-9) {
      // 数字念成词、读成数字都对
      if (pair > 0.5 && Math.min(said[i - 1]!.length, want[j - 1]!.length) > 2 && !/\d/.test(said[i - 1]! + want[j - 1]!)) return { said: said[i - 1]!, want: want[j - 1]! }
      i -= 1
      j -= 1
    } else if (Math.abs(cost[i]![j]! - cost[i - 1]![j]! - 0.75) < 1e-9) i -= 1
    else j -= 1
  }
  return null
}
/** 真片子念对的都在 0.8 以上；中间漏一两个字也算 */
export const LINE_MATCH = 0.7
