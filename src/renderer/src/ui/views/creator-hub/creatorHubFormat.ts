import { ref } from 'vue'
import type { CreatorHubContactStatus, CreatorHubSampleFulfillment, CreatorHubSampleStage, CreatorHubShop, CreatorHubSyncStage } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_MARKET_CATEGORIES } from '../../../../../shared/creatorHub'
import type { CreatorHubMarketCategory } from '../../../../../shared/creatorHubFind'
import type { CreatorHubPoolRow } from '../../../../../shared/creatorHub'
import type { CreatorFit } from '../../../../../shared/creatorFit'
import type { SampleReason } from '../../../../../shared/creatorSamples'
import { planDisplayCurrency } from '../../../../../shared/displayCurrency'

type Translate = (key: string, values?: Record<string, unknown>) => string

/** Which creator the detail dialog shows (header data is available before the detail loads). */
export type CreatorDetailTarget = { shopId: string; creatorId: string; handle: string; nickname: string; avatar?: string; /** 在广场上判断过适不适合的，一起带过去 */ fit?: CreatorFit }

/** 找达人的三个来源 */
export type FindSource = 'market' | 'my' | 'library'
export const FIND_SOURCES: FindSource[] = ['market', 'my', 'library']

/** 邀约 / 私信弹窗用的是达人广场的行格式：手上只有一部分时补齐 */
export function poolRowOf(row: Partial<CreatorHubPoolRow> & Pick<CreatorHubPoolRow, 'shopId' | 'creatorId' | 'handle' | 'nickname'>): CreatorHubPoolRow {
  return {
    id: `${row.shopId}:${row.creatorId}`, followers: 0, categories: [], unitsSold: 0, avgViews: 0, medianViews: 0, liveAvgViewers: 0, topAges: [], risingStar: false, invitedIn90d: false, collaborated: false,
    blockedByShop: false, topVideos: [], starred: false, sources: [], firstSeenAt: 0, lastSeenAt: 0, score: 0, tier: 'C', parts: { sales: 0, content: 0, account: 0, history: 0 }, tags: [], blocked: false,
    ourSamples: 0, ourFulfilled: 0, ourOverdue: 0, ourGmv: 0, ourVideos: 0, ...row,
  }
}

/** What the detail dialog saves: the local profile plus the contact fields. */
export type DetailSavePayload = { tags: string[]; note: string; blocked: boolean; contact: { zalo: string; phone: string; email: string; status: CreatorHubContactStatus } }
/** 刚存过资料的人：id = 店:达人编号 */
export type ProfileSaved = { shopId: string; id: string; blocked: boolean }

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

/** 没头像时显示名字第一个字；表情、国旗不能从中间切开，不然是乱码 */
export function initialOf(name?: string) {
  return Array.from((name || '').trim())[0]?.toUpperCase() || '?'
}

/** 指标卡里太长的金额缩小一号，不顶出卡片 */
export const isLongValue = (text: string) => text.length > 11

export function formatCount(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}K`
  return value.toLocaleString('en-US')
}

const MONEY_SYMBOL: Record<string, string> = { VND: '₫', THB: '฿', MYR: 'RM', PHP: '₱', IDR: 'Rp', SGD: 'S$', USD: '$', GBP: '£', CNY: '¥' }
const REGION_CODE: Record<string, string> = { VN: 'VND', TH: 'THB', MY: 'MYR', PH: 'PHP', ID: 'IDR', SG: 'SGD', US: 'USD', GB: 'GBP' }

/** 大金额缩写（46.3B₫ / 1.2M฿），表格里省地方 */
export function formatMoneyShort(value: number, currency = 'VND') {
  const symbol = MONEY_SYMBOL[currency] || currency
  const abs = Math.abs(value)
  const text = abs >= 1e9 ? `${(value / 1e9).toFixed(abs >= 1e11 ? 0 : 1)}B` : abs >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : abs >= 1e4 ? `${(value / 1e3).toFixed(1)}K` : Math.round(value).toLocaleString('en-US')
  return `${text}${symbol}`
}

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

/** 几个名字连成一句：中文、日文用顿号 */
export const joinNames = (names: string[], locale: string) => names.filter(Boolean).join(/^(zh|ja)/.test(locale) ? '、' : ', ')

/** 「订单没更新，还是 12-26 08:03 的」 */
export function staleText(stages: CreatorHubSyncStage[], at: number | undefined, t: Translate, locale: string) {
  const names = joinNames(stages.map((stage) => t(`creatorHub.sync.stage.${stage}`)), locale)
  return at ? t('creatorHub.dataTime.stale', { stages: names, date: formatDateTime(at).slice(5) }) : t('creatorHub.dataTime.staleUnknown', { stages: names })
}

/** 审核建议的理由；money = 把金额写成这家店的币种 */
export function sampleReasonText(reason: SampleReason, t: Translate, money: (value: number) => string) {
  switch (reason.code) {
    case 'followers': return t('creatorHub.samples.reason.followers', { min: formatCount(reason.min) })
    case 'gmv': return reason.value > 0 ? t('creatorHub.samples.reason.gmv', { min: money(reason.min) }) : t('creatorHub.samples.reason.noGmv')
    case 'platformRate': return t('creatorHub.samples.reason.platformRate', { rate: formatPercent(reason.value, 0) })
    case 'noVideo': return reason.posted > 0 ? t('creatorHub.samples.reason.noVideoPosted', { n: reason.value, posted: reason.posted }) : t('creatorHub.samples.reason.noVideo', { n: reason.value })
    case 'blocked': return t('creatorHub.samples.reason.blocked')
    case 'cost': return t('creatorHub.samples.reason.cost', { max: money(reason.max) })
    case 'costMissing': return t('creatorHub.samples.reason.costMissing')
    case 'dailyMax': return t('creatorHub.samples.reason.dailyMax', { max: reason.max })
    case 'cannotApprove': return t('creatorHub.samples.reason.cannotApprove')
    case 'levelC': return t('creatorHub.samples.reason.levelC')
  }
  return ''
}

const KNOWN_ERRORS = [
  'MARKET_BUSY', 'MARKET_VERIFY', 'PICK_RUNNING', 'IMPORT_RUNNING', 'IMPORT_EMPTY', 'IMPORT_FILE_BAD', 'IMPORT_FILE_NO_COLUMN', 'IMPORT_FILE_ID_ROUNDED', 'LIBRARY_NOTHING', 'LIST_NAME_REQUIRED',
  'COOKIE_JSON_INVALID', 'COOKIE_EMPTY', 'COOKIE_NO_SESSION', 'COOKIE_SET_FAILED', 'COOKIE_SHOP_MISMATCH', 'LOGIN_EXPIRED',
  'SECURE_STORAGE_UNAVAILABLE', 'SHOP_NOT_FOUND', 'SYNC_RUNNING', 'SYNC_INTERRUPTED', 'SYNC_FAILED', 'SYNC_TRUNCATED', 'COST_INVALID', 'PRODUCT_REQUIRED', 'SHOP_NAME_REQUIRED', 'SHOP_NAME_TAKEN', 'CREATOR_REQUIRED', 'DISCOVER_RUNNING', 'PHONE_INVALID', 'EMAIL_INVALID', 'TEMPLATE_REQUIRED', 'SHOP_NAME_TAKEN', 'SAMPLE_NOT_FOUND', 'SPARK_UNKNOWN', 'SPARK_NO_ADS', 'SPARK_NO_TOOL', 'SPARK_REFUSED',
]

/** 平台给的错误码只留数字，英文原文不给用户看 */
function platformFailed(detail: string, t: Translate) {
  const code = detail.match(/\d{3,}/)?.[0]
  return code ? t('creatorHub.errors.PLATFORM', { code }) : t('creatorHub.errors.PLATFORM_PLAIN')
}

/** 不是我们自己定的错误码（断网、AI 没设好、程序原话）：换成大白话，不把英文原文给用户看 */
function plainError(message: string, t: Translate) {
  if (!message) return t('creatorHub.errors.UNKNOWN')
  if (/chat model or API Key|API Key (is )?(missing|required)|Missing .*API Key/i.test(message)) return t('creatorHub.errors.AI_NOT_READY')
  if (/chat request timed out/i.test(message)) return t('creatorHub.errors.AI_TIMEOUT')
  if (/net::ERR_|ERR_(INTERNET|PROXY|NAME|CONNECTION|NETWORK)|fetch failed|Failed to fetch|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|socket hang up|network ?error/i.test(message)) return t('creatorHub.errors.OFFLINE')
  if (/timed? ?out/i.test(message)) return t('creatorHub.errors.TIMEOUT')
  // 有中文、越南语这些的是写给人看的话，原样给；纯英文多半是程序原话
  if (/[^\x00-\x7F]/.test(message)) return message
  console.warn('[creator-hub]', message)
  return t('creatorHub.errors.UNKNOWN')
}

/** Maps `CREATOR_HUB_*` error codes from the main process to localised text. */
export function creatorHubError(error: unknown, t: Translate) {
  const raw = error instanceof Error ? error.message : String(error || '')
  const message = raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  // 排队时自己点的取消，不算出错
  if (message.includes('PAGE_QUEUE_CANCELLED')) return ''
  if (message.includes('LOGIN_EXPIRED')) return t('creatorHub.errors.LOGIN_EXPIRED')
  const inbox = message.match(/\b(INBOX_[A-Z_]+)\b/)
  if (inbox && !message.includes('CREATOR_HUB_')) {
    const key = `creatorHub.inbox.errors.${inbox[1]}`
    const text = t(key)
    return text !== key ? text : t('creatorHub.inbox.errors.INBOX_FAILED')
  }
  const outreach = message.match(/(OUTREACH_[A-Z0-9_]+)(?::(.*))?/)
  if (outreach && !message.includes('CREATOR_HUB_')) {
    // 邀约组操作的已知结果：OUTREACH_API:LAST_PRODUCT:…
    const api = outreach[1] === 'OUTREACH_API' ? outreach[2]?.match(/^(50001702|LAST_PRODUCT|NOT_REMOVED|NOT_APPLIED|NOT_CREATED|CONFLICT|FILL_FULL|NO_GROUP|QUOTA)\b/) : null
    // 50001702：平台说达人或商品现在不能邀约
    if (api) return t(`creatorHub.outreach.errors.API_${api[1] === '50001702' ? 'UNAVAILABLE' : api[1]}`)
    // -1：请求发出去了，等平台答复超时；0：请求根本没发出去，就是断网
    if (message.includes('OUTREACH_HTTP_-1')) return t('creatorHub.outreach.errors.OUTREACH_NO_REPLY')
    if (outreach[1] === 'OUTREACH_HTTP_0') return t('creatorHub.errors.OFFLINE')
    const key = `creatorHub.outreach.errors.${outreach[1]}`
    const text = t(key)
    if (text !== key) return text
    return platformFailed(`${outreach[1]} ${outreach[2] || ''}`, t)
  }
  const match = message.match(/CREATOR_HUB_([A-Z_]+?)(?::(.*))?$/)
  if (!match) return plainError(message, t)
  const [, code, detail] = match
  // 明显读少了，后台没拿它盖掉旧数据：把「读到 / 应有」说清楚
  if (code === 'SYNC_SHORT') {
    const [got, all] = (detail || '').split('/')
    return t('creatorHub.errors.SYNC_SHORT', { got: got || '?', all: all || '?' })
  }
  if (KNOWN_ERRORS.includes(code)) return t(`creatorHub.errors.${code}`, { detail: detail || '' })
  if (code === 'PAGE_CLOSED') return t('creatorHub.outreach.errors.OUTREACH_PAGE_CLOSED')
  if (code.startsWith('API_') || code.startsWith('SAMPLE_API_ERROR')) return platformFailed(detail || '', t)
  return plainError('', t)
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

/** 这些店的金额该用什么币种、每个店要乘多少（同币种原样，混了换人民币） */
export function moneyPlanOf(shopIds: Array<string | undefined>, shops: ShopLike[]) {
  const plan = planDisplayCurrency(shopIds.map((id) => shopMoney(shops, id)), (code) => liveRates.value[code])
  return { currency: plan.currency || shopMoney(shops, shopIds[0]), converted: plan.converted, factor: (shopId?: string) => plan.factor(shopMoney(shops, shopId)) }
}

/** 「约 5 分钟」这种给人看的时长 */
export function formatDuration(seconds: number, t: Translate) {
  const value = Math.max(0, Math.round(seconds))
  if (value < 90) return t('creatorHub.outreach.duration.seconds', { n: value })
  if (value < 3600) return t('creatorHub.outreach.duration.minutes', { n: Math.round(value / 60) })
  return t('creatorHub.outreach.duration.hours', { h: Math.floor(value / 3600), m: Math.round((value % 3600) / 60) })
}

/* ---------- 类目名：所有显示类目的地方都用这里 */
const CATEGORY_KEY = 'creatorHub.marketCategoryNames'
function readNames(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(CATEGORY_KEY) || '{}') || {} } catch { return {} }
}
/** 平台给的类目名：编号（小类是「一级:二级」）→ 名字 */
const categoryNames = ref<Record<string, string>>(readNames())
export function rememberCategories(tree: CreatorHubMarketCategory[]) {
  const next = { ...categoryNames.value }
  for (const top of tree) {
    if (top.name) next[top.id] = top.name
    for (const child of top.children) if (child.name) next[`${top.id}:${child.id}`] = child.name
  }
  categoryNames.value = next
  try { localStorage.setItem(CATEGORY_KEY, JSON.stringify(next)) } catch { /* storage unavailable */ }
}
/** 平台小类名多半是英文：常见的换成当前语言，认不出的照原样 */
const SUB_CATEGORIES: Array<[string, RegExp]> = [
  ['costume', /^(costume|fashion) jewell?e?ry( & accessories)?$/i],
  ['hair', /^hair accessories$/i],
  ['wigs', /^hair extensions? & wigs?$|^wigs?$/i],
  ['watches', /^watch(es)?( & accessories)?$/i],
  ['eyewear', /^(eyewear|eyeglasses|glasses|sunglasses)( & accessories)?$/i],
  ['clothes', /^cloth(es|ing) accessories$/i],
  ['wedding', /^wedding accessories$/i],
  ['silver', /^silver( jewell?e?ry)?$/i],
  ['gold', /^gold( jewell?e?ry)?$/i],
  ['platinum', /^platinum( & (carat|karat) gold)?( jewell?e?ry)?$/i],
  ['pearl', /^pearls?( jewell?e?ry)?$/i],
  ['crystal', /^(natural |artificial )?crystals?( jewell?e?ry)?$/i],
  ['diamond', /^diamonds?( jewell?e?ry)?$/i],
  ['jade', /^jade(ite)?( jewell?e?ry)?$/i],
  ['amber', /^(amber|mellite|amber & mellite)( jewell?e?ry)?$/i],
  ['gems', /^(ruby, sapphire & emerald|semi-?precious stones?|gemstones?)( jewell?e?ry)?$/i],
]
export function subCategoryLabel(name: string, t: Translate) {
  const found = SUB_CATEGORIES.find(([, rule]) => rule.test(name.trim()))
  return found ? t(`creatorHub.catSub.${found[0]}`) : name
}
/** 为什么适合 / 不适合，一句话 */
export function fitReasonText(fit: CreatorFit | undefined, t: Translate, locale: string) {
  if (!fit) return ''
  const kinds = joinNames((fit.kinds || []).map((kind) => t(`creatorHub.find.goods.${kind}`)), locale)
  const categories = joinNames((fit.categories || []).map((name) => categoryNameLabel(name, t)), locale)
  const say = (key: string) => t(`creatorHub.find.fit.why.${key}`, { kinds, categories, shop: fit.shopName || '', orders: fit.orders || 0, hits: fit.hits || 0, total: fit.total || 0 })
  if (fit.reason === 'sales') return say(kinds ? 'sales' : 'salesPlain')
  if (fit.reason === 'sold') return say(fit.level === 'strong' ? 'sold' : 'soldLive')
  if (fit.reason === 'other') return say(categories ? 'other' : 'otherPlain')
  return say(fit.reason)
}
export const FIT_TONE = { strong: 'success', maybe: 'info', weak: 'neutral' } as const

/** 视频是哪天发的：平台没给时间时，视频编号前半截就是发布时间 */
export function videoTime(video: { itemId: string; postedAt?: number }) {
  if (video.postedAt) return video.postedAt
  if (!/^\d{18,20}$/.test(video.itemId)) return undefined
  const at = Number(BigInt(video.itemId) >> 32n) * 1000
  return at > 1_450_000_000_000 && at <= Date.now() + 86_400_000 ? at : undefined
}
/** 「3 天前」「今天」 */
export function daysAgoText(at: number | undefined, t: Translate) {
  if (!at) return ''
  const days = Math.max(0, Math.floor((Date.now() - at) / 86_400_000))
  return days ? t('creatorHub.find.postedDays', { n: days }) : t('creatorHub.find.postedToday')
}

/** 编号 → 名字；认不出的给回编号 */
export function categoryLabel(id: string, t: Translate) {
  const [top, child] = id.split(':')
  const known = CREATOR_HUB_MARKET_CATEGORIES.some((item) => item.id === top)
  const topName = known ? t(`creatorHub.cat.${top}`) : categoryNames.value[top!] || top!
  if (!child) return topName
  const name = categoryNames.value[id]
  return name ? subCategoryLabel(name, t) : topName
}
/** 平台给的英文类目名 → 当前语言 */
export function categoryNameLabel(name: string, t: Translate) {
  const found = CREATOR_HUB_MARKET_CATEGORIES.find((item) => item.name.toLowerCase() === name.trim().toLowerCase())
  return found ? t(`creatorHub.cat.${found.id}`) : subCategoryLabel(name, t)
}
