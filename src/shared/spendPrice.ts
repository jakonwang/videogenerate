/**
 * AI 平台单价：小扳手（5208.ai）公开价目 + 用户自己填的。金额一律人民币。
 * 价目里的计费公式是外来文字：只认下面几种固定写法，抠出数字来用，绝不当代码执行；认不出就算没有价。
 */
export type SpendPrice =
  /** 按次 / 按张 / 按秒；tiers 是某个清晰度的另一档价，没列到的用 yuan */
  | { unit: 'time' | 'image' | 'second'; yuan: number; tiers?: Record<string, number> }
  /** 每百万字（token）：读、写、读缓存 */
  | { unit: 'token'; in: number; out: number; cached?: number }

/** 用户只填按次 / 张 / 秒的价 */
export type SpendOwnPrice = { unit: 'time' | 'image' | 'second'; yuan: number }
export type SpendPriceList = { /** 哪天取的 */ at: number; source: string; models: Record<string, SpendPrice> }

export const PRICE_SOURCE = 'https://5208.ai/api/pricing'
export const PRICE_STATUS_SOURCE = 'https://5208.ai/api/status'
/** 价目表是哪个平台的 */
export const LISTED_PLATFORM = 'xibapi'
export const priceKey = (platform: string, model: string) => `${platform}|${model}`

const N = String.raw`(\d+(?:\.\d+)?)`
const SINGLE = new RegExp(String.raw`^tier\("base", u\("(image_count|request_count|seconds)"\) \* ${N}\)$`)
const SECONDS = String.raw`(?:u\("input_video_seconds"\) \* \d+(?:\.\d+)? \+ )?u\("seconds"\) \* ${N}`
const BY_RESOLUTION = new RegExp(String.raw`^u\("resolution"\) == "(\w{1,8})" \? tier\("\1", ${SECONDS}\) : tier\("(\w{1,8})", ${SECONDS}\)$`)
const TOKENS = new RegExp(String.raw`^tier\("base", p \* ${N} \+ c \* ${N}(?: \+ cr \* ${N})?(?: \+ cc \* ${N})?(?: \+ cc1h \* ${N})?\)$`)
const MAX_YUAN = 10_000
const money = (text: string) => { const value = Number(text); return Number.isFinite(value) && value >= 0 && value <= MAX_YUAN ? value : undefined }

export function parseBillingExpr(expr: unknown): SpendPrice | undefined {
  const text = String(expr ?? '').trim()
  if (!text || text.length > 400) return undefined
  const single = SINGLE.exec(text)
  if (single) {
    const yuan = money(single[2]!)
    return yuan === undefined ? undefined : { unit: single[1] === 'seconds' ? 'second' : single[1] === 'image_count' ? 'image' : 'time', yuan }
  }
  const tiered = BY_RESOLUTION.exec(text)
  if (tiered) {
    const [low, high] = [money(tiered[2]!), money(tiered[4]!)]
    return low === undefined || high === undefined ? undefined : { unit: 'second', yuan: high, tiers: { [tiered[1]!]: low } }
  }
  const tokens = TOKENS.exec(text)
  if (tokens) {
    const [input, output, cached] = [money(tokens[1]!), money(tokens[2]!), tokens[3] === undefined ? undefined : money(tokens[3])]
    return input === undefined || output === undefined ? undefined : { unit: 'token', in: input, out: output, ...(cached === undefined ? {} : { cached }) }
  }
  return undefined
}

/** 公开价目接口的返回 → 价目；一个都认不出返回 undefined（用上次的） */
export function parsePricing(raw: unknown): Record<string, SpendPrice> | undefined {
  const rows = (raw as { data?: unknown } | null)?.data
  if (!Array.isArray(rows)) return undefined
  const out: Record<string, SpendPrice> = {}
  for (const row of rows.slice(0, 2000)) {
    const model = String(row?.model_name ?? '').trim()
    const price = /^[\w.\-:/]{1,80}$/.test(model) && !Object.hasOwn(Object.prototype, model) ? parseBillingExpr(row?.billing_expr) : undefined
    if (price) out[model] = price
  }
  return Object.keys(out).length ? out : undefined
}

/** 只有平台说按人民币一比一时才能用；换了币种就先不更新 */
export function pricingInYuan(status: unknown): boolean {
  const data = (status as { data?: Record<string, unknown> } | null)?.data
  return data?.quota_display_type === 'CNY' && Number(data?.price) === 1
}

export type SpendUsage = { seconds?: number; resolution?: string; input?: number; output?: number; cached?: number }
/** 一笔多少钱；缺秒数、缺用量就算不出 */
export function chargeOf(price: SpendPrice | undefined, usage: SpendUsage): { yuan: number; unitYuan?: number } | undefined {
  if (!price) return undefined
  const round = (value: number) => Number(value.toFixed(6))
  if (price.unit === 'token') {
    if (usage.input === undefined || usage.output === undefined) return undefined
    const cached = price.cached === undefined ? 0 : Math.min(usage.cached || 0, usage.input)
    return { yuan: round(((usage.input - cached) * price.in + cached * (price.cached || 0) + usage.output * price.out) / 1e6) }
  }
  const unitYuan = (usage.resolution && price.tiers?.[usage.resolution]) ?? price.yuan
  const each = typeof unitYuan === 'number' ? unitYuan : price.yuan
  if (price.unit !== 'second') return { yuan: each, unitYuan: each }
  return usage.seconds ? { yuan: round(each * usage.seconds), unitYuan: each } : undefined
}
