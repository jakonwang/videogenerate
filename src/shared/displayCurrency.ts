/**
 * 统计页面的金额用什么币种显示（全软件一个规则）：
 * - 参与统计的店铺 / 广告账户都是同一个币种：用当地币种原样显示（例如全是越南店就显示 VND）
 * - 混了几种币种：每笔先按汇率换成人民币再相加，显示 CNY
 * - 一个币种都不知道：不标币种
 */

export const CNY = 'CNY'

/** 店铺地区 → 当地币种 */
export const REGION_CURRENCY: Record<string, string> = { VN: 'VND', TH: 'THB', MY: 'MYR', PH: 'PHP', ID: 'IDR', SG: 'SGD', US: 'USD', GB: 'GBP', JP: 'JPY', KR: 'KRW', MX: 'MXN', BR: 'BRL', ES: 'EUR', DE: 'EUR', FR: 'EUR', IT: 'EUR', IE: 'EUR' }

/** 拉不到在线汇率时的兜底（1 单位外币 ≈ 多少人民币），只求数量级对，在线汇率一到就替换 */
export const FALLBACK_CNY_RATES: Record<string, number> = {
  CNY: 1, USD: 7.2, VND: 0.00028, THB: 0.21, MYR: 1.6, PHP: 0.125, IDR: 0.00045, SGD: 5.4, GBP: 9.2, EUR: 7.8,
  JPY: 0.048, KRW: 0.0052, HKD: 0.92, TWD: 0.22, MXN: 0.38, BRL: 1.3,
}

export function normalizeCurrency(value: unknown) {
  const code = String(value ?? '').trim().toUpperCase()
  return code === 'RMB' || code === 'CNH' ? CNY : code
}

export function regionCurrency(region: unknown) {
  return REGION_CURRENCY[String(region ?? '').trim().toUpperCase()] || ''
}

export type MoneyPlan = {
  /** 显示的币种；空 = 不知道币种 */
  currency: string
  /** true = 混了多个币种，金额已换成人民币 */
  converted: boolean
  /** 这些原始币种参与了统计 */
  sources: string[]
  /** 把某个币种的金额换成显示币种要乘的系数 */
  factor: (currency: unknown) => number
}

/** 按参与统计的币种定显示币种。rate 给 1 单位外币 = 多少人民币（没有就用兜底汇率） */
export function planDisplayCurrency(currencies: Iterable<unknown>, rate: (currency: string) => number | undefined = () => undefined): MoneyPlan {
  const sources = [...new Set([...currencies].map(normalizeCurrency).filter(Boolean))].sort()
  if (sources.length <= 1) return { currency: sources[0] || '', converted: false, sources, factor: () => 1 }
  const cache = new Map<string, number>()
  const factor = (currency: unknown) => {
    const code = normalizeCurrency(currency)
    if (!code || code === CNY) return 1
    let value = cache.get(code)
    if (value === undefined) {
      const live = rate(code)
      value = live && Number.isFinite(live) && live > 0 ? live : FALLBACK_CNY_RATES[code] || 1
      cache.set(code, value)
    }
    return value
  }
  return { currency: CNY, converted: true, sources, factor }
}
