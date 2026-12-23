/** 单价表：小扳手公开价目（每天更新一次）+ 用户自己填的。记账、补算都从这里拿价 */
import { parsePricing, priceKey, PRICE_SOURCE, PRICE_STATUS_SOURCE, pricingInYuan, type SpendOwnPrice, type SpendPrice, type SpendPriceList } from '../../../shared/spendPrice'
import { BUILTIN_PRICES } from '../../../shared/spendPriceBuiltin'
import { estimate, type SpendPriceBook } from '../../../shared/spendLedger'
import { createJsonStore } from '../content-hub/stores'

type Db = { schemaVersion: 1; list?: SpendPriceList; triedAt: number; own: Record<string, SpendOwnPrice>; rates: Record<string, number>; checked?: { at: number; ok: boolean }; /** 旧账已经按价目补算过一次 */ filledAt?: number }
const UNITS = ['time', 'image', 'second']
const validYuan = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000
const validRate = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 100
const plain = <T>(value: unknown) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, T>
const validPrice = (price: SpendPrice | undefined) => Boolean(price && (price.unit === 'token' ? validYuan(price.in) && validYuan(price.out) : UNITS.includes(price.unit) && validYuan(price.yuan)))
const store = createJsonStore<Db>('ai-spend-prices.json', () => ({ schemaVersion: 1, triedAt: 0, own: {}, rates: {} }), (db) => {
  const models = Object.fromEntries(Object.entries(plain<SpendPrice>(db?.list?.models)).filter(([, price]) => validPrice(price)))
  return {
    schemaVersion: 1,
    triedAt: Number(db?.triedAt) || 0,
    ...(Object.keys(models).length && Number(db?.list?.at) ? { list: { at: Number(db!.list!.at), source: PRICE_SOURCE, models } } : {}),
    own: Object.fromEntries(Object.entries(plain<SpendOwnPrice>(db?.own)).filter(([, price]) => validPrice(price))),
    rates: Object.fromEntries(Object.entries(plain<number>(db?.rates)).filter(([, rate]) => validRate(rate))),
    ...(Number(db?.checked?.at) ? { checked: { at: Number(db.checked!.at), ok: db.checked!.ok === true } } : {}),
    ...(Number(db?.filledAt) ? { filledAt: Number(db.filledAt) } : {}),
  }
})

const DAY = 24 * 3600_000
const RETRY = 2 * 3600_000
const MAX_BYTES = 5_000_000

async function readPublic(url: string): Promise<unknown> {
  // 公开网页，谁都能看：不带密钥、登录信息和任何用户信息
  const res = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'omit', signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const text = await res.text()
  if (text.length > MAX_BYTES) throw new Error('价目太大')
  return JSON.parse(text)
}

export const spendPrices = {
  async book(): Promise<SpendPriceBook> {
    const db = await store.read()
    // 软件带的比上次取到的新（刚升级）就用带的
    return { list: db.list && db.list.at >= BUILTIN_PRICES.at ? db.list : BUILTIN_PRICES, own: db.own, rates: db.rates }
  },

  /** 记账那一刻按价目估多少钱；没价返回 undefined */
  async estimate(line: { platform: string; model: string; seconds?: number; resolution?: string; input?: number; output?: number; cached?: number }) {
    return estimate(await this.book(), line.platform, line.model, line)
  },

  /** 倍率：用户填的，或平台用量记录里写的。以前不知道倍率时估的账也跟着乘 */
  async setRate(platform: string, rate: number) {
    if (!/^[a-z0-9.-]{1,60}$/.test(String(platform)) || !validRate(rate)) throw new Error('倍率要填大于 0 的数，比如 0.5')
    if ((await store.read()).rates[platform] === rate) return
    await store.mutate((db) => { db.rates = { ...db.rates, [platform]: rate } })
  },
  async checked() {
    return (await store.read()).checked
  },
  async markChecked(ok: boolean, now = Date.now()) {
    await store.mutate((db) => { db.checked = { at: now, ok } })
  },

  /** 用户自己填；yuan 为 null = 不用自己填的。只影响以后的账 */
  async save(input: { platform: string; model: string; unit?: string; yuan: number | null }) {
    const [platform, model] = [String(input?.platform || '').trim(), String(input?.model || '').trim()]
    if (!platform || !model || platform.length > 60 || model.length > 120) throw new Error('没说清是哪个模型')
    const key = priceKey(platform, model)
    if (input.yuan !== null && (!validYuan(input.yuan) || !UNITS.includes(String(input.unit)))) throw new Error('单价要填 0 到 10000 之间的数')
    await store.mutate((db) => {
      const own = new Map(Object.entries(db.own))
      if (input.yuan === null) own.delete(key)
      else own.set(key, { unit: input.unit as SpendOwnPrice['unit'], yuan: input.yuan })
      db.own = Object.fromEntries(own)
    })
  },

  /** 一天更新一次；没取到、认不出、换了币种都接着用上次的 */
  async refresh(now = Date.now()): Promise<boolean> {
    const db = await store.read()
    if (now - (db.list?.at || 0) < DAY || now - db.triedAt < RETRY) return false
    await store.mutate((next) => { next.triedAt = now })
    try {
      const [status, pricing] = await Promise.all([readPublic(PRICE_STATUS_SOURCE), readPublic(PRICE_SOURCE)])
      const models = pricingInYuan(status) ? parsePricing(pricing) : undefined
      if (!models) return false
      await store.mutate((next) => { next.list = { at: now, source: PRICE_SOURCE, models } })
      return true
    } catch (error) {
      console.warn('[spend] 价目没更新成功，用上次的', (error as Error)?.message || error)
      return false
    }
  },

  async needsFirstFill() {
    return !(await store.read()).filledAt
  },
  async markFilled(now = Date.now()) {
    await store.mutate((db) => { db.filledAt = now })
  },

  resetForTest: () => store.resetCache(),
}
