import { symbolOfCurrency } from '../shops/shopFormat'
import type { StoreImage, StoreProductRow } from '../../../../../shared/storeProducts'

export type GoodsView = 'list' | 'grid' | 'style'
export const GOODS_VIEWS: GoodsView[] = ['list', 'grid', 'style']

const REGION_CURRENCY: Record<string, string> = { VN: 'VND', TH: 'THB', MY: 'MYR', PH: 'PHP', ID: 'IDR', SG: 'SGD', US: 'USD', GB: 'GBP' }
export const currencyOfRegion = (region: string) => REGION_CURRENCY[region.toUpperCase()] || ''

const numbers = new Map<string, Intl.NumberFormat>()
function format(value: number, locale: string, options: Intl.NumberFormatOptions = {}) {
  const key = `${locale}|${options.notation || ''}|${options.maximumFractionDigits ?? ''}`
  let formatter = numbers.get(key)
  if (!formatter) numbers.set(key, (formatter = new Intl.NumberFormat(locale, options)))
  return formatter.format(value)
}

/** 价格按当地写法：39.000 ₫；没有小数的币种写整数 */
export function priceText(value: number | undefined, currency: string | undefined) {
  if (value === undefined || !Number.isFinite(value)) return '—'
  const code = currency || 'VND'
  return `${format(value, code === 'VND' || code === 'IDR' ? 'vi-VN' : 'en-US', { maximumFractionDigits: value >= 1000 ? 0 : 2 })} ${symbolOfCurrency(code)}`
}
export const countText = (value: number | null | undefined, locale: string) => (value === null || value === undefined ? '—' : format(value, locale))
/** 看过的人常常上万，列表里写短一点 */
export const shortCount = (value: number | null | undefined, locale: string) =>
  value === null || value === undefined ? '—' : value >= 10_000 ? format(value, locale, { notation: 'compact', maximumFractionDigits: 1 }) : format(value, locale)

export const picturesOf = (product: StoreProductRow): StoreImage[] => (product.images.length ? product.images : product.image ? [product.image] : [])
/** 排队时自己点的取消不算出错：返回空 */
export const messageOf = (cause: unknown) => { const text = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''); return text.includes('PAGE_QUEUE_CANCELLED') ? '' : text }
/** 长列表里的图用背景图：行是循环用的，换内容时不会先闪出上一个商品的图，地址失效也不会有破图标 */
export const backdrop = (image: StoreImage | string | undefined) => {
  const url = typeof image === 'string' ? image : image?.thumb
  return url ? { backgroundImage: `url(${JSON.stringify(url)})` } : undefined
}
/** 图片地址过期或断网时不留破图标 */
export const hideBroken = (event: Event) => { (event.target as HTMLImageElement).style.visibility = 'hidden' }
