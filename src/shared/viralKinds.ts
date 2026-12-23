/**
 * 爆款拍法支持哪些品类。每个品类的规则只写在这一张表里：出片、参考、每天几条、界面都从这里认。
 * 怎么拍、怎么画、怎么检查在 viralKindSpec.ts，大小范围在 productSize.ts。加新品类看 docs/viral-kinds.md。
 */
import { notJewelryTitle, sizeKindOf } from './productSize'

export type JewelryKind = 'earring' | 'necklace' | 'bracelet' | 'anklet' | 'ring'
/** phone_strap 手机挂绳；other 不是饰品的（手机壳、包、衣服），只在明说要拍时才用 */
export type ViralKind = JewelryKind | 'phone_strap' | 'other'

export type ViralKindRule = {
  jewelry: boolean
  /** 还没用真片子验过：界面标「试用」 */
  trial?: true
  /** 一份几件：没戴着时画面里该有几件（耳环是一对） */
  pieces: 1 | 2
  /** 用着、戴着的画面里本来没有手 */
  handsFree: boolean
  /** 一串东西绕一圈，有几样会转到背面看不见 */
  loops: boolean
  /** kind 借同品类的爆款；own 只照这款自己卖得好的视频，品类里什么都有，借来的对不上 */
  references: 'kind' | 'own'
  /** 每天出片的默认；main = 跟着总数走、不用先过一条样片 */
  daily: { enabled: boolean; perDay: number; main?: true }
  /** 商品名、视频标题里的叫法（越、泰、印尼、马来、中、英）。戒指的中英文太短容易误认，留给 productSize 细认 */
  words?: RegExp
}

/** 「Dây chuyền điện thoại」「Lắc tay điện thoại」也是手机挂绳：叫法后面隔几个字内就是手机。中间有「送、配、和」的是两样东西，有「形状、吊坠」的是首饰 */
const PHONE_VI = String.raw`(điện\s*thoại|đt(?!\p{L}))`
const PHONE_STRAP_WORDS = new RegExp([
  String.raw`(?<!\p{L})(dây\s*chuyền|(lắc|vòng)(\s*đeo)?\s*(tay|cổ)|charm|(phụ\s*kiện|dây|móc|vòng)\s*(treo|đeo))(\s+(?!(kèm|tặng|và|với|mặt|hình|ốp|giá|dây|điện|đt)(?!\p{L}))\p{L}+){0,4}\s*(ốp(\s*lưng)?\s*)?${PHONE_VI}`,
  'สาย(คล้อง|ห้อย)(โทรศัพท์|มือถือ)|(gantungan|tali)\\s*(hp|ponsel|telefon|handphone)|手机[挂吊](绳|链|件|饰|坠)|手机[链绳]',
  String.raw`(^|[^a-z])phone[\s_-]*([a-z]+[\s_-]+){0,2}(strap|charm|lanyard|chain)s?(?![a-z])|(?<![a-z])(strap|charm|lanyard)s?\s+for\s+(your\s+)?(i|smart|cell\s*)?phones?(?![a-z])`,
].join('|'), 'u')

const JEWELRY_DAILY = { enabled: false, perDay: 3 }
/** 顺序就是界面上的顺序 */
export const VIRAL_KIND_RULES: Record<ViralKind, ViralKindRule> = {
  earring: {
    jewelry: true, pieces: 2, handsFree: true, loops: false, references: 'kind', daily: { enabled: true, perDay: 200, main: true },
    words: /(bông|khuyên|hoa|khoen|kẹp)\s*tai|ต่างหู|anting|subang|耳[环钉圈扣饰坠夹]|earrings?(?![a-z])/,
  },
  necklace: {
    jewelry: true, pieces: 1, handsFree: true, loops: false, references: 'kind', daily: JEWELRY_DAILY,
    words: /dây\s*chuyền|vòng\s*cổ(?!\s*(tay|chân))|mặt\s*dây|สร้อยคอ|kalung|rantai leher|项链|necklaces?(?![a-z])/,
  },
  bracelet: {
    jewelry: true, pieces: 1, handsFree: false, loops: true, references: 'kind', daily: JEWELRY_DAILY,
    words: /(vòng(\s*cổ|\s*đeo)?|lắc)\s*tay|สร้อยข้อมือ|กำไล(?!ข้อเท้า)|gelang(?! kaki)|手[链镯]|bracelets?(?![a-z])/,
  },
  anklet: {
    jewelry: true, pieces: 1, handsFree: true, loops: true, references: 'kind', daily: JEWELRY_DAILY,
    words: /(lắc|vòng(\s*cổ|\s*đeo)?)\s*chân|กำไลข้อเท้า|gelang kaki|脚[链镯]|足链|anklets?(?![a-z])/,
  },
  ring: {
    jewelry: true, pieces: 1, handsFree: false, loops: false, references: 'kind', daily: JEWELRY_DAILY,
    words: /nhẫn|แหวน|cincin/,
  },
  phone_strap: {
    jewelry: false, trial: true, pieces: 1, handsFree: false, loops: true, references: 'kind', daily: { enabled: false, perDay: 1 },
    words: PHONE_STRAP_WORDS,
  },
  other: { jewelry: false, trial: true, pieces: 1, handsFree: false, loops: false, references: 'own', daily: { enabled: false, perDay: 1 } },
}

/** 首饰五类 */
export const VIRAL_KINDS: JewelryKind[] = ['earring', 'necklace', 'bracelet', 'anklet', 'ring']
/** 连挂绳、其他商品都算上 */
export const SHOOT_KINDS = Object.keys(VIRAL_KIND_RULES) as ViralKind[]

/** 手机壳、支架这类：名字先说的是它们，后面再提到首饰也不算首饰，送挂绳也不算挂绳 */
const PHONE_GOODS = /(?<!\p{L})ốp(?!\p{L})|giá\s*đỡ|tai\s*nghe|cường\s*lực|เคส|手机[壳套膜]|手机支架|(^|[^a-z])phone[\s_-]*(case|cover|holder|stand|grip)s?(?![a-z])/u

const clean = (value: unknown) => String(value || '').normalize('NFC').toLowerCase()
const at = (text: string, words?: RegExp) => { const index = words ? text.search(words) : -1; return index < 0 ? Infinity : index }
const jewelryAt = (text: string) => Math.min(...VIRAL_KINDS.map((kind) => at(text, VIRAL_KIND_RULES[kind].words)))
/** 名字先说的是手机挂绳（不是手机壳，也不是首饰） */
const isPhoneStrap = (text: string) => { const strap = at(text, VIRAL_KIND_RULES.phone_strap.words); return strap < Infinity && strap <= jewelryAt(text) && strap < at(text, PHONE_GOODS) }

/** 是哪种首饰；认不出、不是首饰返回 null */
export function viralKindOf(product: { type?: string; name?: string }): JewelryKind | null {
  // 商品库里分类选好了的听分类的，不再看名字
  const type = String(product.type || '').trim().toLowerCase() as JewelryKind
  if (VIRAL_KINDS.includes(type)) return type
  const text = clean(`${product.type || ''} ${product.name || ''}`)
  if (isPhoneStrap(text) || at(text, PHONE_GOODS) < jewelryAt(text)) return null
  const kind = sizeKindOf(text) as JewelryKind
  return VIRAL_KINDS.includes(kind) ? kind : null
}

/** 拍片时按哪个品类拍：首饰 > 手机挂绳 > 其他商品。总有一个，要不要拍由开关定 */
export function shootKindOf(product: { type?: string; name?: string }): ViralKind {
  const jewelry = viralKindOf(product)
  if (jewelry) return jewelry
  const type = String(product.type || '').trim().toLowerCase()
  if (type === 'phone_strap') return 'phone_strap'
  // 分类选了手机壳、衣服、包的，名字里带「挂绳」也不算
  return /^(phone_case|clothes|bag|shoes|toy)$/.test(type) || !isPhoneStrap(clean(`${product.type || ''} ${product.name || ''}`)) ? 'other' : 'phone_strap'
}

/** 从店铺商品名、视频标题认品类：同时提到好几个，按最先说的算；认不出、不是饰品返回 null */
export function kindOfTitle(title: string): ViralKind | null {
  const text = clean(title)
  if (isPhoneStrap(text)) return 'phone_strap'
  if (notJewelryTitle(text) || at(text, PHONE_GOODS) < jewelryAt(text)) return null
  const first = VIRAL_KINDS.map((kind) => ({ kind, at: at(text, VIRAL_KIND_RULES[kind].words) })).sort((a, b) => a.at - b.at)[0]!
  return first.at < Infinity ? first.kind : viralKindOf({ name: text })
}
