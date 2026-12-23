/**
 * AI 店长「冲第一」：目标进度、今天要补的货、缺成本的款、本周新款候选、主推款三道关。
 * 主进程算、界面显示，共用这一份类型。后端只给类型和数字，文字在界面里翻译（aiGrowth.*）。
 */
import { VIRAL_KINDS, viralKindOf, type JewelryKind as ViralKind } from './viralKinds'

/** mix 直播混卖（一个链接里项链手链都有）；phone 手机挂绳、手机壳；other 认不出 */
export type GrowthKind = ViralKind | 'mix' | 'phone' | 'other'
export const GROWTH_KINDS: GrowthKind[] = [...VIRAL_KINDS, 'mix', 'phone', 'other']

const KIND_WORDS: Array<[ViralKind, RegExp]> = [
  ['earring', /bông tai|khuyên tai|hoa tai|耳环|耳钉|耳圈|耳饰|耳夹|\bearrings?\b/],
  ['anklet', /lắc chân|vòng chân|脚链|\banklets?\b/],
  ['bracelet', /lắc tay|vòng tay|手链|手镯|\bbracelets?\b|\bbangles?\b/],
  ['necklace', /dây chuyền|vòng cổ|项链|\bnecklaces?\b/],
  ['ring', /nhẫn|戒指|\brings?\b/],
]
const norm = (text: unknown) => String(text ?? '').normalize('NFC').toLowerCase()

/** 按标题认品类。没有款号、标题里写了两种首饰的算直播混卖；有款号的按先写的那种算 */
export function growthKindOf(title: string, hasCode = false): GrowthKind {
  const text = norm(title)
  if (/điện thoại|móc khóa|móc khoá|手机|\bphone\b/.test(text)) return 'phone'
  const found = KIND_WORDS.map(([kind, words]) => ({ kind, at: text.search(words) })).filter((item) => item.at >= 0).sort((a, b) => a.at - b.at)
  if (found.length > 1 && !hasCode) return 'mix'
  return found[0]?.kind || viralKindOf({ name: title }) || 'other'
}

export type GrowthPattern = 'star' | 'butterfly' | 'flower' | 'clover' | 'tassel' | 'pearl' | 'bow' | 'heart'
/** zh 是去 1688 搜的词 */
export const GROWTH_PATTERNS: Array<{ key: GrowthPattern; zh: string; words: RegExp }> = [
  { key: 'star', zh: '星星', words: /ngôi sao|sao năm cánh|trăng sao|星星|五角星/ },
  { key: 'butterfly', zh: '蝴蝶', words: /bướm|蝴蝶(?!结)/ },
  { key: 'clover', zh: '四叶草', words: /cỏ (bốn|4) lá|四叶草|四叶花/ },
  { key: 'flower', zh: '花朵', words: /hoa(?! tai| tiết)|花朵|小花|花瓣|五瓣花|雏菊/ },
  { key: 'tassel', zh: '流苏', words: /tua rua|流苏/ },
  { key: 'pearl', zh: '珍珠', words: /ngọc trai|珍珠/ },
  { key: 'bow', zh: '蝴蝶结', words: /(^|[^\p{L}])nơ([^\p{L}]|$)|蝴蝶结/u },
  { key: 'heart', zh: '爱心', words: /trái tim|爱心|心形/ },
]
/** 按标题里的词判断图案，没看过图 */
export function growthPatternsOf(title: string): GrowthPattern[] {
  const text = norm(title)
  return GROWTH_PATTERNS.filter((item) => item.words.test(text)).map((item) => item.key)
}

export const GROWTH_KIND_ZH: Record<GrowthKind, string> = { earring: '耳环', necklace: '项链', bracelet: '手链', anklet: '脚链', ring: '戒指', mix: '直播混卖', phone: '手机挂绳、手机壳', other: '其他' }

/* ------------------------------------------------------------------ 设置 */

/** 每周自动去外面搜新货源：默认都关。只能在电脑上打开 */
export type GrowthSearch = {
  /** 1688 搜索：按次扣点 */
  ali: boolean
  /** 飞瓜搜索：不扣点，要先登录 */
  feigua: boolean
  /** 一周最多搜几次 */
  perWeek: number
}
/** 一周最多几次、一次最多读几款：写死的上限 */
export const GROWTH_SEARCH_MAX = 3
export const GROWTH_SEARCH_ITEMS = 60

export type GrowthSettings = {
  search: GrowthSearch
  /** 两个台阶（30 天成交），按 currency 记 */
  targets: [number, number]
  currency: string
  /** 下单到货要几天、多备几天 */
  leadDays: number
  safetyDays: number
}
export const GROWTH_DEFAULTS: GrowthSettings = { search: { ali: false, feigua: false, perWeek: 1 }, targets: [2_000_000_000, 3_000_000_000], currency: 'VND', leadDays: 10, safetyDays: 7 }
export const GROWTH_MAX_MAINS = 2

export function normalizeGrowthSettings(input?: Partial<GrowthSettings> | null): GrowthSettings {
  const amount = (value: unknown, fallback: number) => { const n = Number(value); return Number.isFinite(n) && n > 0 && n <= 1e14 ? Math.round(n) : fallback }
  const days = (value: unknown, fallback: number, min: number) => { const n = Number(value); return value !== null && value !== '' && Number.isFinite(n) ? Math.min(90, Math.max(min, Math.round(n))) : fallback }
  const pair = Array.isArray(input?.targets) ? input!.targets : GROWTH_DEFAULTS.targets
  const first = amount(pair[0], GROWTH_DEFAULTS.targets[0])
  const second = amount(pair[1], GROWTH_DEFAULTS.targets[1])
  const perWeek = Math.round(Number(input?.search?.perWeek))
  return {
    search: { ali: input?.search?.ali === true, feigua: input?.search?.feigua === true, perWeek: perWeek >= 1 ? Math.min(GROWTH_SEARCH_MAX, perWeek) : 1 },
    targets: [Math.min(first, second), Math.max(first, second)],
    currency: /^[A-Z]{3}$/.test(String(input?.currency || '')) ? input!.currency! : GROWTH_DEFAULTS.currency,
    leadDays: days(input?.leadDays, GROWTH_DEFAULTS.leadDays, 1),
    safetyDays: days(input?.safetyDays, GROWTH_DEFAULTS.safetyDays, 0),
  }
}

/* ------------------------------------------------------------------ 结果 */

export type GrowthChannel = 'affiliateVideo' | 'affiliateLive' | 'sellerLive' | 'card' | 'sellerVideo' | 'rest'

export type GrowthGoal = {
  gmv30: number
  /** 再往前 30 天；数据不够 30 天是 null */
  prev30: number | null
  /** 统计到哪天（含），共几天有数 */
  from: string
  to: string
  days: number
  targets: [number, number]
  channels: Array<{ key: GrowthChannel; amount: number; share: number; prev: number | null }>
}
export type GrowthKindRow = { kind: GrowthKind; units: number; amount: number; styles: number; costed: number }

export type GrowthMissingCost = { key: string; code: string; title: string; image?: string; kind: GrowthKind; units30: number; amount30: number; route: string }

export type GrowthCandidateWhy = 'gap' | 'rival' | 'radar' | 'picked' | 'research'
export type GrowthCandidate = {
  key: string
  source: GrowthCandidateWhy
  kind: GrowthKind
  pattern?: GrowthPattern
  image?: string
  title?: string
  /** 理由里的数字和名字，文字在界面里翻译 */
  params: Record<string, string | number>
  price: { low: number; high: number }
  /** 去挑货源时带上的词 */
  keyword: string
  /** 做的时候要小心什么 */
  care?: 'clover'
  /** 有具体货的才有下面这些；算不出的是 null */
  goods?: GrowthGoods
  /** 你点了要 / 不要 */
  answer?: 'yes' | 'no'
}
export type GrowthGoods = {
  /** 0～100：销量、毛利、参考视频、像不像爆款 */
  score: number
  url?: string
  /** 进价（已换成店铺币种）；货源上原来的写法在 costText */
  cost: number | null
  costText: string
  costCny: number | null
  /** 每件大概剩多少、占售价几成；扣了进价、头程、平台和达人费用，没扣广告 */
  profit: { amount: number; rate: number } | null
  /** 按多少钱卖来估的 */
  salePrice: number | null
  sales: number | null
  /** 销量涨跌：item 是这款货自己两次读到的销量比，pattern 是店里同图案近 7 天比前 7 天 */
  growth: { rate: number; from: 'item' | 'pattern' } | null
  /** 同品类能照着拍的参考视频几条；没读到是 null */
  refs: number | null
  /** 店里同图案的耳环卖得好、又缺这个品类 */
  gapUnits?: number
  /** 标题里认不出图案，没法和店里的款比 */
  unsure?: boolean
  hash?: string
  tags: string[]
  /** 放进了哪个选品方案 */
  schemeId?: string
}

export type GrowthGate = 'trial' | 'push' | 'scale'
export type GrowthVerdict = 'go' | 'wait' | 'swap' | 'cost' | 'done' | 'nodata'
export type GrowthMain = {
  code: string
  kind: GrowthKind
  title: string
  image?: string
  /** 正在过哪一关；三关都过是 scale + done */
  gate: GrowthGate
  verdict: GrowthVerdict
  videos: number
  soldVideos: number
  /** 前 10 条里几条出过单 */
  soldFirst10: number
  /** 点击后购买率（投放里有点击的部分）；没有点击是 null */
  clickToBuy: number | null
  /** 近 30 天广告 ROI；没花钱是 null */
  roi: number | null
  breakEvenRoi: number | null
  /** 结算过的单太少，保本线是按填的费率估的（偏低） */
  breakEvenGuess?: boolean
  /** 近 7 天每天几单（不含今天） */
  orders7: number[]
}
export type GrowthMainOption = { code: string; kind: GrowthKind; title: string; image?: string; units30: number }

export type GrowthView = {
  at: number
  currency: string
  settings: GrowthSettings
  goal: GrowthGoal
  kinds: GrowthKindRow[]
  missingCost: GrowthMissingCost[]
  missingCostTotal: number
  /** 卖了货、一款成本都没填的品类 */
  uncostedKinds: GrowthKind[]
  /** 候选是哪周定的（周一） */
  week: string
  candidates: GrowthCandidate[]
  /** 这周自动搜了几次；note 是上次没搜成的原因 */
  searched?: { used: number; running: boolean; note?: string }
  mains: GrowthMain[]
  mainOptions: GrowthMainOption[]
  /** 数据没跟上的店 */
  staleShops: string[]
}
/** 没有店铺数据时 */
export type GrowthResult = GrowthView | { empty: true; /** 网页上电脑没开 */ offline?: true; settings: GrowthSettings }
/** 界面能改的：两个目标、补货天数、标主推、新款要不要、自动搜货源 */
export type GrowthPatch = { targets?: [number, number]; leadDays?: number; safetyDays?: number; main?: { code: string; on: boolean }; answer?: { key: string; value: 'yes' | 'no' | 'undo' }; search?: Partial<GrowthSearch> }

/** 每周复盘里的「离目标差多少」：数字全是程序算的 */
export type GrowthReview = { gap: string; why: string[]; next: string[] }
