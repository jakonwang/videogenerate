import { SHOP_CURRENCY_METRICS, type ShopMetricKey, type SiSyncProgress } from '../../../../../shared/sellerInventory'

const CURRENCY: Record<string, string> = { VN: '₫', TH: '฿', MY: 'RM', PH: '₱', ID: 'Rp', SG: 'S$', US: '$', GB: '£' }

export function currencyOf(region?: string) {
  return CURRENCY[String(region || '').toUpperCase()] || ''
}

const CODE_SYMBOL: Record<string, string> = { VND: '₫', THB: '฿', MYR: 'RM', PHP: '₱', IDR: 'Rp', SGD: 'S$', USD: '$', GBP: '£', CNY: '¥' }

/** 币种代码 → 符号（几家店合计时用：同币种是当地符号，混了币种是 ¥） */
export function symbolOfCurrency(currency?: string) {
  const code = String(currency || '').toUpperCase()
  return CODE_SYMBOL[code] || code
}

export function fmtNumber(value: number | undefined, locale: string, digits = 0) {
  if (value === undefined || value === null || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)
}

/** Large amounts read better shortened: 12.6M, 980K. */
export function fmtMoney(value: number | undefined, locale: string, region?: string, compact = false) {
  if (value === undefined || !Number.isFinite(value)) return '—'
  const text = compact && Math.abs(value) >= 10_000
    ? new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
    : new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 }).format(value)
  return `${text}${currencyOf(region)}`
}

/** 同 fmtMoney，币种按代码给（合计、全部店铺） */
export function fmtMoneyIn(value: number | undefined, locale: string, currency?: string, compact = false) {
  if (value === undefined || !Number.isFinite(value)) return '—'
  const text = compact && Math.abs(value) >= 10_000
    ? new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value)
    : new Intl.NumberFormat(locale, { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 }).format(value)
  return `${text}${symbolOfCurrency(currency)}`
}

/** 算账用的缩写：留 4 位有效数字，1.9亿 这种差几千万看不出来 */
export function fmtMoneyShort(value: number | undefined, locale: string, currency?: string) {
  if (value === undefined || !Number.isFinite(value) || Math.abs(value) < 10_000) return fmtMoneyIn(value, locale, currency)
  return `${new Intl.NumberFormat(locale, { notation: 'compact', maximumSignificantDigits: 4 }).format(value)}${symbolOfCurrency(currency)}`
}

export function fmtPercent(value: number | undefined, locale: string, digits = 1) {
  if (value === undefined || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: digits }).format(value)
}

export function fmtMetric(key: ShopMetricKey, value: number | undefined, locale: string, region?: string, compact = false) {
  if (key === 'conversion') return fmtPercent(value, locale, 2)
  if (SHOP_CURRENCY_METRICS.includes(key)) return fmtMoney(value, locale, region, compact)
  return fmtNumber(value, locale)
}

/** Relative change, or undefined when there is nothing to compare with. */
export function change(current: number, previous: number) {
  if (!previous) return undefined
  return (current - previous) / previous
}

export function fmtChange(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return ''
  const pct = Math.round(value * 1000) / 10
  return `${pct > 0 ? '+' : ''}${pct}%`
}

/** 正在同步的店做到哪一步了 */
export function syncStageText(job: Pick<SiSyncProgress, 'stage' | 'detail' | 'gapDate'>, t: (key: string, params: Record<string, string>) => string, locale: string) {
  if (job.gapDate) return t('sellerInv.stage.settlementGap', { date: new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${job.gapDate}T00:00:00Z`)) })
  return t(`sellerInv.stage.${job.stage || 'account'}`, { detail: job.detail || '' })
}
