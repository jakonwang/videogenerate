import { ref } from 'vue'
import type { CreatorHubContactStatus, CreatorHubSampleFulfillment, CreatorHubSampleStage, CreatorHubShop } from '../../../../../shared/creatorHub'
import { planDisplayCurrency } from '../../../../../shared/displayCurrency'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Which creator the detail dialog shows (header data is available before the detail loads). */
export type CreatorDetailTarget = { shopId: string; creatorId: string; handle: string; nickname: string; avatar?: string }

/** What the detail dialog saves: the local profile plus the contact fields. */
export type DetailSavePayload = { tags: string[]; note: string; blocked: boolean; contact: { zalo: string; phone: string; email: string; status: CreatorHubContactStatus } }

export const SAMPLE_STAGES: CreatorHubSampleStage[] = ['pending_review', 'ready_to_ship', 'shipped', 'awaiting_content', 'completed', 'cancelled']

export function stageTone(stage: CreatorHubSampleStage) {
  if (stage === 'completed') return 'green'
  if (stage === 'awaiting_content' || stage === 'shipped') return 'blue'
  if (stage === 'pending_review' || stage === 'ready_to_ship') return 'amber'
  return ''
}

export function fulfillmentTone(state: CreatorHubSampleFulfillment) {
  if (state === 'fulfilled') return 'green'
  if (state === 'overdue') return 'red'
  if (state === 'pending') return 'blue'
  return ''
}

export function rateTone(rate?: number) {
  if (rate == null) return ''
  if (rate >= 0.8) return 'green'
  if (rate >= 0.5) return 'amber'
  return 'red'
}

export function formatPercent(rate?: number, digits = 1) {
  return rate == null ? '-' : `${(rate * 100).toFixed(digits)}%`
}

export function formatCount(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}K`
  return value.toLocaleString('en-US')
}

const MONEY_SYMBOL: Record<string, string> = { VND: '₫', THB: '฿', MYR: 'RM', PHP: '₱', IDR: 'Rp', SGD: 'S$', USD: '$', GBP: '£', CNY: '¥' }
const REGION_CODE: Record<string, string> = { VN: 'VND', TH: 'THB', MY: 'MYR', PH: 'PHP', ID: 'IDR', SG: 'SGD', US: 'USD', GB: 'GBP' }

/** 店铺地区 → 币种代码 */
export function regionMoney(region?: string) {
  return REGION_CODE[String(region || '').toUpperCase()] || ''
}

/** 金额 + 币种符号；不知道币种时按越南盾（达人中心最早只接越南店） */
export function formatMoney(value: number, currency = 'VND') {
  const code = String(currency || 'VND').toUpperCase()
  return `${Math.round(value).toLocaleString(code === 'VND' ? 'vi-VN' : 'en-US')}${MONEY_SYMBOL[code] || ` ${code}`}`
}

export function formatDate(ts?: number) {
  if (!ts) return '-'
  const date = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function formatDateTime(ts?: number) {
  if (!ts) return '-'
  const date = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${formatDate(ts)} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

const KNOWN_ERRORS = [
  'COOKIE_JSON_INVALID', 'COOKIE_EMPTY', 'COOKIE_NO_SESSION', 'COOKIE_SET_FAILED', 'COOKIE_SHOP_MISMATCH', 'LOGIN_EXPIRED',
  'SECURE_STORAGE_UNAVAILABLE', 'SHOP_NOT_FOUND', 'SYNC_RUNNING', 'SYNC_INTERRUPTED', 'SYNC_FAILED', 'COST_INVALID', 'PRODUCT_REQUIRED', 'SHOP_NAME_REQUIRED', 'CREATOR_REQUIRED', 'DISCOVER_RUNNING', 'PHONE_INVALID', 'EMAIL_INVALID', 'TEMPLATE_REQUIRED',
]

/** Maps `CREATOR_HUB_*` error codes from the main process to localised text. */
export function creatorHubError(error: unknown, t: Translate) {
  const raw = error instanceof Error ? error.message : String(error || '')
  const message = raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  const match = message.match(/CREATOR_HUB_([A-Z_]+?)(?::(.*))?$/)
  if (!match) return message
  const [, code, detail] = match
  if (KNOWN_ERRORS.includes(code)) return t(`creatorHub.errors.${code}`, { detail: detail || '' })
  if (code.startsWith('API_') || code.startsWith('SAMPLE_API_ERROR')) return t('creatorHub.errors.API', { detail: `${code}${detail ? `: ${detail}` : ''}` })
  return message
}


/* ---------------- 币种：明细行用自己店的币种；汇总按统一规则（同币种用当地币种，混了换成人民币） */

const liveRates = ref<Record<string, number>>({})

type ShopLike = Pick<CreatorHubShop, 'id' | 'region'>

/** 店铺的币种代码；不知道地区时按越南盾 */
export function shopMoney(shops: ShopLike[], shopId?: string) {
  return regionMoney(shops.find((shop) => shop.id === shopId)?.region) || 'VND'
}

/** 店铺币种不一样时，去拿在线汇率（拿不到用内置汇率） */
export async function loadMoneyRates(shops: ShopLike[]) {
  const codes = [...new Set(shops.map((shop) => regionMoney(shop.region) || 'VND'))]
  if (codes.length < 2) return
  try {
    liveRates.value = await window.api.tiktokCreatorHub.cnyRates(codes)
  } catch {
    /* 用内置汇率 */
  }
}

/** 把一组行的金额按规则加起来：返回 { value, currency } */
export function sumMoney<T>(rows: T[], pick: (row: T) => number, shopIdOf: (row: T) => string | undefined, shops: ShopLike[]) {
  const plan = planDisplayCurrency(rows.map((row) => shopMoney(shops, shopIdOf(row))), (code) => liveRates.value[code])
  const value = rows.reduce((total, row) => total + (pick(row) || 0) * plan.factor(shopMoney(shops, shopIdOf(row))), 0)
  return { value, currency: plan.currency || shopMoney(shops, rows.length ? shopIdOf(rows[0]!) : shops[0]?.id) }
}
