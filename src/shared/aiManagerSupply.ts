/**
 * AI 店长「补货清单」和「选品上新清单」：只列清单、给建议，不下单、不改库存、不上架。
 * 主进程算、界面和 Claude 技能共用这一份类型。后端只给类型和数字，文字在界面里翻译（aiGrowth.supply.*）。
 *
 * 建议补 = 近 7 天日均销量 ×（到货天数 + 到货后再够卖的天数）− 库存
 * 两个天数的默认值在 GROWTH_DEFAULTS（leadDays、safetyDays），店长各处共用一份设置。
 */
import type { GrowthKind, GrowthPattern, GrowthSettings } from './aiManagerGrowth'

/** 判断用的线都在这里 */
export const SUPPLY_RULES = {
  /** 第一次卖出不到这么多天：新款，看不准 */
  newDays: 14,
  /** 近 30 天不到这么多件：太少，看不准 */
  minUnits30: 10,
  /** 近 7 天里有一天占到这么多：多半是一场直播、一条视频带的，看不准 */
  burstShare: 0.6,
  /** 近 30 天扣掉广告费还亏，亏到成交的这么多才算「明显亏」 */
  lossShare: 0.1,
  /** 你盘点的数和平台差这么多：对不上，先核对 */
  mismatch: 0.3,
  /** 近 30 天卖到这么多件还没建资料的才提 */
  gapUnits30: 30,
  /** 上新清单最多几款、同一品类最多几款 */
  maxPicks: 10,
  maxPicksPerKind: 3,
  /** 「像哪个卖得好的款」：那个款近 30 天至少卖这么多件 */
  likeUnits30: 30,
  /** 不像哪个款的，品类近 30 天至少卖这么多件才列 */
  hotKindUnits30: 300,
  /** 播放到这么多的带货视频才拿来当参考 */
  minViews: 10_000,
}

/** buy 要补；check 先数实物；unsure 看不准；loss 不建议补 */
export type SupplyState = 'buy' | 'check' | 'unsure' | 'loss'
export const SUPPLY_STATES: SupplyState[] = ['buy', 'check', 'unsure', 'loss']
/** new 新款、few 卖得少、burst 靠某一天；links 几个链接各报各的库存、gap 盘点和平台对不上、never 卖得多但没盘点过 */
export type SupplyFlag = 'new' | 'few' | 'burst' | 'links' | 'gap' | 'never' | 'part'

export type SupplyRestockRow = {
  key: string
  code: string
  title: string
  image?: string
  kind: GrowthKind
  shops: string[]
  /** 几个链接合在一起算的 */
  links: number
  /** 卖出件数都按实际要发的算：2 对装算 2、买一送一算 2、单只算半对 */
  units7: number
  units30: number
  /** 只缺其中几个规格时：上面的 7 天销量、库存只说这几个规格，这里是整款近 7 天卖了几件（units30、profit30 一直是整款的） */
  whole7?: number
  /** 日均：近 7 天，不含今天 */
  daily: number
  /** 平台库存，和「库存补货」页一样；平台上没有在卖的才是你盘点的数 */
  stock: number
  /** 盘点过 */
  counted: boolean
  /** 从盘点那天往后扣，现在应该剩几件；只拿来和平台对照 */
  countedStock?: number
  daysLeft: number
  state: SupplyState
  flags: SupplyFlag[]
  /** 建议补几件；看不准、不建议补、先数实物的是 null */
  suggest: number | null
  /** 如果几个链接报的是同一堆货：库存其实只有这些、只够卖几天、要补多少 */
  shared?: { stock: number; daysLeft: number; suggest: number }
  /** 盘点过的款，平台现在写着多少（整款，不分规格） */
  backendStock?: number
  variants: Array<{ name: string; units7: number; stock: number; suggest: number }>
  /** 单件进价、按建议数算的货款（店铺币种，不含运费）；没填进价是 null */
  unitCost: number | null
  money: number | null
  /** 近 30 天大概赚多少：成交 × 真实毛利率 − 广告费；算不出是 null */
  profit30: number | null
  /** 毛利率是按填的成本估的（多半偏高） */
  profitGuess?: boolean
}

export type SupplyPick = {
  key: string
  /** goods 挑过的货源；library 商品库里有资料、还没上架 */
  source: 'goods' | 'library'
  kind: GrowthKind
  pattern?: GrowthPattern
  code?: string
  title: string
  image?: string
  url?: string
  /** 像店里哪个卖得好的款（按标题里的图案词） */
  like?: { code: string; title: string; kind: GrowthKind; units30: number }
  /** 店里这个品类近 30 天卖几件 */
  kindUnits30: number
  /** 同品类（能对上图案就同图案）播放最高的带货视频 */
  video?: { views: number; orders: number; samePattern: boolean }
  /** 店里这个品类近 30 天平均一件卖多少；没卖过是 null */
  price: number | null
  cost: number | null
  costText?: string
  /** 每件大概剩多少（没扣广告费） */
  left: { amount: number; rate: number } | null
  /** 货源上写的销量 */
  sales: number | null
  care?: 'clover'
  /** 认不出图案：要自己看图确认店里有没有 */
  unsure?: boolean
}

/** 只有方向、没有具体货的 */
export type SupplyIdea = { key: string; source: 'gap' | 'rival' | 'radar' | 'research'; kind: GrowthKind; pattern?: GrowthPattern; title?: string; keyword: string; params: Record<string, string | number> }

/** 手机品类里再分挂绳和手机壳 */
export type SupplyGapKind = GrowthKind | 'phone_strap' | 'phone_case'
/** 卖得好却没建资料 */
export type SupplyGap = {
  key: string
  kind: SupplyGapKind
  /** 有款号的是单个款；没款号的按品类合在一起 */
  code?: string
  title: string
  image?: string
  units30: number
  units7: number
  amount30: number
  links: number
  liveLinks: number
  shops: string[]
  /** 实际成交均价：最便宜、最贵、卖得最多的那个链接 */
  price: { low: number; high: number; main: number }
  /** 商品库里这个品类一个都没有 */
  noneInLibrary: boolean
}

export type SupplyView = {
  at: number
  today: string
  currency: string
  leadDays: number
  safetyDays: number
  rows: SupplyRestockRow[]
  /** 卖了很多款、分不清是哪款的链接，没法算补货 */
  skipped: number
  /** 投放数据没读到：赚没赚先不判断 */
  noAds?: boolean
  picks: SupplyPick[]
  ideas: SupplyIdea[]
  gaps: SupplyGap[]
  /** 没进清单的：缺进价、和店里重复 */
  dropped: { noCost: number; owned: number }
  staleShops: string[]
}
export type SupplyResult = SupplyView | { empty: true; offline?: true; settings?: GrowthSettings }
