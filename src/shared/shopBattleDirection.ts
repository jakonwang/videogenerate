import type { BattleCompare, BattleProduct, BattleShopReport } from './shopBattle'
import { emptySourcingTags, SOURCING_TAG_GROUPS, type SourcingTagGroupKey, type SourcingTags } from './sourcingPick'

/**
 * 竞店分析 → 定方向 → 挑货源。
 * AI 从对比结论和两家的爆款里整理出 3 个可做的方向；用户选一个、改改细节，存成挑货源的「选品画像」带过去。
 */

export type BattleDirectionConfidence = '高' | '中' | '待验证'

export type BattleDirection = {
  /** A / B / C */
  id: string
  title: string
  why: string
  /** 目标售价区间，当地货币（和商品均价同单位） */
  priceLow: number
  priceHigh: number
  evidence: string[]
  confidence: BattleDirectionConfidence
  tags: SourcingTags
  /** 1688 搜索词（中文） */
  keyword: string
  /** 代表这个方向款式的竞店商品 ID（用作参考爆款图） */
  sampleIds: string[]
}

export type BattleDirectionSource = '1688search' | '1688shop' | 'feishu' | 'excel'

export const DIRECTION_SOURCES: Array<{ value: BattleDirectionSource; label: string }> = [
  { value: '1688search', label: '1688 搜索' },
  { value: '1688shop', label: '1688 店铺' },
  { value: 'feishu', label: '飞书表格' },
  { value: 'excel', label: 'Excel' },
]

/** 用户在「定方向」里改过的内容：存下来，下次打开还是改过的样子 */
export type BattleDirectionDraft = {
  directionId: string
  sampleIds: string[]
  tags: SourcingTags
  priceLow: number
  priceHigh: number
  /** 佣金、运费、杂费合计占售价的比例 */
  fees: number
  /** 想留的毛利比例 */
  margin: number
  quantity: number
  keyword: string
  source: BattleDirectionSource
}

export type BattleDirectionChoice = BattleDirectionDraft & {
  /** 存成的挑货源画像 */
  profileId: string
  savedAt: number
}

export type BattleDirectionPlan = {
  directions: BattleDirection[]
  currency: string
  /** 1 单位当地货币 = 多少人民币（生成方向时的汇率） */
  cnyRate: number
  createdAt: number
  chosen?: BattleDirectionChoice
  /** 每个方向存成的画像：换着选 A、B 不会互相覆盖 */
  profileIds?: Record<string, string>
}

export const DIRECTION_FEES_DEFAULT = 0.35
export const DIRECTION_MARGIN_DEFAULT = 0.3
export const DIRECTION_MAX_SAMPLES = 20

/** 进价上限：按目标售价的下限折成人民币，扣掉佣金运费杂费、留出毛利。程序算，不让 AI 估 */
export function directionCostCap(input: { priceLow: number; cnyRate: number; fees: number; margin: number }): { priceCny: number; cap: number } {
  const priceCny = Math.max(0, Number(input.priceLow) || 0) * Math.max(0, Number(input.cnyRate) || 0)
  const keep = 1 - clampRatio(input.fees) - clampRatio(input.margin)
  const cap = Math.max(0, priceCny * keep)
  return { priceCny: round1(priceCny), cap: round1(cap) }
}

const round1 = (value: number) => Math.round(value * 10) / 10
export const clampRatio = (value: unknown) => Math.min(0.9, Math.max(0, Number(value) || 0))

export function draftFromDirection(direction: BattleDirection): BattleDirectionDraft {
  return {
    directionId: direction.id,
    sampleIds: [...direction.sampleIds],
    tags: JSON.parse(JSON.stringify(direction.tags)) as SourcingTags,
    priceLow: direction.priceLow,
    priceHigh: direction.priceHigh,
    fees: DIRECTION_FEES_DEFAULT,
    margin: DIRECTION_MARGIN_DEFAULT,
    quantity: 5,
    keyword: direction.keyword,
    source: '1688search',
  }
}

// ===== AI =====

export const DIRECTION_SYSTEM = `你是做了多年跨境电商的操盘手，帮一个中国卖家决定从哪儿切进这个市场。卖家看完了几家竞争店铺的拆解和对比，接下来要去 1688 等货源里挑货。
只用给你的内容，不要编数字。用大白话，短句。只输出 JSON。`

export type DirectionShopInput = { name: string; currency: string; report: BattleShopReport; products: BattleProduct[] }

const money = (value: number) => (Number.isFinite(value) && value > 0 ? String(Math.round(value)) : '未知')

export function buildDirectionPrompt(input: { region: string; currency: string; compare?: BattleCompare; shops: DirectionShopInput[] }) {
  const compare = input.compare
    ? `【对比结论】
格局：${input.compare.summary}
关键区别：${input.compare.insights.join('；')}
没人做透的空位：${input.compare.openSlots.join('；')}`
    : ''
  const shops = input.shops.map((shop, index) => `【店铺 ${index + 1}：${shop.name}】
价位：${shop.report.card.priceBand}；主渠道：${shop.report.card.mainChannel}
占住的位置：${shop.report.card.holds || '未取到'}
留下的空位：${shop.report.card.gap || '未取到'}
机会：${(shop.report.opportunities || []).map((item) => `${item.title}（${item.priority}，${item.evidence}）`).join('；') || '未取到'}
热销商品（商品 ID | 标题 | 成交均价 | 近 28 天销量 | 累计销量）：
${shop.products.map((product) => `${product.id} | ${product.title.slice(0, 60)} | ${money(product.avgPrice)} | ${product.sold28} | ${product.soldTotal}`).join('\n') || '未取到'}`)
  return `市场：${input.region}，货币 ${input.currency}。
${compare}

${shops.join('\n\n')}

请整理出 3 个这个卖家可以切进去的方向，按把握从高到低排，输出：
{
  "directions": [
    {
      "title": "方向名，10 字以内，说清是什么货",
      "why": "为什么能做：点名是哪家店、带 1–2 个数字，说清空位在哪，70 字以内",
      "priceLow": 目标售价下限（整数，和上面成交均价同一个单位，比如 220000，不要写万）,
      "priceHigh": 目标售价上限（整数，同上）,
      "evidence": ["依据，每条 14 字以内，最多 3 条"],
      "confidence": "高 / 中 / 待验证（数据只能推测时写待验证）",
      "tags": {
        "elements": ["这个方向的货要有的元素，比如 礼盒套装、贝母、天鹅，2–6 个"],
        "colors": ["颜色，0–3 个"],
        "craft": ["工艺或材质，0–3 个"],
        "style": ["风格，1–3 个"],
        "avoid": ["要避开的：别家已经占住或同款扎堆的元素，1–3 个，可以带括号说原因"]
      },
      "keyword": "去 1688 搜货用的中文搜索词，2–4 个词用空格隔开",
      "sampleIds": ["从上面热销商品里挑 2–6 个最能代表这个方向款式的商品 ID"]
    }
  ]
}
标签都用中文，每个 2–8 个字。三个方向不要重复。`
}

const str = (value: unknown) => (typeof value === 'string' ? value : value == null ? '' : String(value))
const asRow = (value: unknown) => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})
/** 越南盾、印尼盾这种大面额货币：AI 偶尔会把 22 万写成 22 */
const BIG_UNIT = new Set(['VND', 'IDR', 'KRW'])

function parsePrice(value: unknown, currency: string): number {
  const number = Number(str(value).replace(/[^\d.]/g, ''))
  if (!Number.isFinite(number) || number <= 0) return 0
  return BIG_UNIT.has(currency) && number < 1000 ? Math.round(number * 10_000) : Math.round(number)
}

function normalizeTags(value: unknown): SourcingTags {
  const record = asRow(value)
  const tags = emptySourcingTags()
  for (const { key } of SOURCING_TAG_GROUPS) {
    const seen = new Set<string>()
    tags[key as SourcingTagGroupKey] = (Array.isArray(record[key]) ? (record[key] as unknown[]) : [])
      .map((item) => str(item).trim().slice(0, 24))
      .filter((label) => label && !seen.has(label) && seen.add(label))
      .slice(0, 8)
      .map((label) => ({ label, on: true }))
  }
  return tags
}

export function normalizeDirections(raw: unknown, input: { currency: string; productIds: string[] }): BattleDirection[] {
  const known = new Set(input.productIds)
  const list = Array.isArray(asRow(raw).directions) ? (asRow(raw).directions as unknown[]) : Array.isArray(raw) ? raw : []
  const directions = list.flatMap((item) => {
    const row = asRow(item)
    const title = str(row.title).trim().slice(0, 20)
    if (!title) return []
    let priceLow = parsePrice(row.priceLow, input.currency)
    let priceHigh = parsePrice(row.priceHigh, input.currency)
    if (priceLow && priceHigh && priceLow > priceHigh) [priceLow, priceHigh] = [priceHigh, priceLow]
    if (!priceLow) priceLow = priceHigh
    if (!priceHigh) priceHigh = priceLow
    const level = str(row.confidence).trim()
    const confidence = (['高', '中', '待验证'] as const).find((value) => level.startsWith(value)) ?? '中'
    const sampleIds = [...new Set((Array.isArray(row.sampleIds) ? row.sampleIds : []).map((id) => str(id).replace(/\D/g, '')))].filter((id) => known.has(id)).slice(0, 8)
    return [{
      id: '',
      title,
      why: str(row.why).trim().slice(0, 160),
      priceLow,
      priceHigh,
      evidence: (Array.isArray(row.evidence) ? row.evidence : []).map((value) => str(value).trim().slice(0, 30)).filter(Boolean).slice(0, 3),
      confidence,
      tags: normalizeTags(row.tags),
      keyword: str(row.keyword).replace(/\s+/g, ' ').trim().slice(0, 40),
      sampleIds,
    }]
  }).slice(0, 3)
  if (!directions.length) throw new Error('AI 没有写出可做的方向')
  return directions.map((direction, index) => ({ ...direction, id: 'ABC'[index] }))
}
