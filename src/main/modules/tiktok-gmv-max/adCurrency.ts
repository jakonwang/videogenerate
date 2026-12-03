import { normalizeCurrency, type MoneyPlan } from '../../../shared/displayCurrency'
import { ensureCnyRates, moneyPlan } from '../money/rates'
import { gmvMaxRepo } from './sqlite'

/**
 * 投放数据的币种：每个店铺 / 广告账户用什么钱，跨店铺加总时怎么换算。
 * 账户元数据里的币种优先；没同步到（常见）就用素材日报里 TikTok 带回来的币种。
 */

export type AdMoney = MoneyPlan & {
  storeCurrency: (storeId: unknown) => string
  advertiserCurrency: (advertiserId: unknown) => string
  /** 店铺的金额换成显示币种的系数 */
  storeFactor: (storeId: unknown) => number
  advertiserFactor: (advertiserId: unknown) => number
  /** SQL 里按店铺换算：`cost * (expr)`；没混币种时就是 `1` */
  storeFactorSql: (column?: string) => { expr: string; params: Array<string | number> }
}

const TTL_MS = 30_000
let cached: { at: number; value: AdMoney } | null = null
const lookedUp = new Map<string, string>()

function build(): AdMoney {
  const byStore = new Map<string, string>()
  const byAdvertiser = new Map<string, string>()
  let bindings: ReturnType<typeof gmvMaxRepo.listBindings> = []
  try { bindings = gmvMaxRepo.listBindings() } catch { /* 没有投放库 */ }
  for (const binding of bindings) {
    const currency = normalizeCurrency(binding.currency)
    if (currency && binding.storeId) byStore.set(String(binding.storeId), currency)
  }
  // 绑定里没币种的店铺才去素材日报里查，每个店铺本次运行只查一次（查到会补进绑定，下次启动就不用查了）
  for (const binding of bindings) {
    const storeId = String(binding.storeId || '')
    if (!storeId || byStore.has(storeId)) continue
    if (!lookedUp.has(storeId)) {
      let found = ''
      try { found = normalizeCurrency(gmvMaxRepo.creativeStoreCurrency(storeId)) } catch { /* 没有素材日报 */ }
      lookedUp.set(storeId, found)
    }
    const found = lookedUp.get(storeId)
    if (found) byStore.set(storeId, found)
  }
  for (const binding of bindings) {
    const currency = normalizeCurrency(binding.currency) || byStore.get(String(binding.storeId)) || ''
    if (currency) byAdvertiser.set(String(binding.advertiserId), currency)
    // 账户元数据没带回币种：把素材日报里的币种补进绑定，GMV MAX 自己的页面、成本设置也就有币种了
    if (currency && !normalizeCurrency(binding.currency)) {
      try { gmvMaxRepo.saveBinding({ ...binding, currency }) } catch { /* 补不上下次再补 */ }
    }
  }
  const plan = moneyPlan([...byStore.values(), ...byAdvertiser.values()])
  const storeCurrency = (storeId: unknown) => byStore.get(String(storeId ?? '')) || ''
  const advertiserCurrency = (advertiserId: unknown) => byAdvertiser.get(String(advertiserId ?? '')) || ''
  return {
    ...plan,
    storeCurrency,
    advertiserCurrency,
    storeFactor: (storeId) => plan.factor(storeCurrency(storeId)),
    advertiserFactor: (advertiserId) => plan.factor(advertiserCurrency(advertiserId)),
    storeFactorSql: (column = 'store_id') => {
      if (!plan.converted) return { expr: '1', params: [] }
      const pairs = [...byStore.entries()].map(([storeId, currency]) => [storeId, plan.factor(currency)] as const).filter(([, factor]) => factor !== 1)
      if (!pairs.length) return { expr: '1', params: [] }
      return { expr: `(CASE ${column} ${pairs.map(() => 'WHEN ? THEN ?').join(' ')} ELSE 1 END)`, params: pairs.flat() }
    },
  }
}

/** 当前投放数据的币种规则（30 秒缓存）。混了币种时汇率在后台更新，下次读到就用新的 */
export function adMoney(): AdMoney {
  const now = Date.now()
  if (cached && now - cached.at < TTL_MS) return cached.value
  const value = build()
  cached = { at: now, value }
  if (value.converted) void ensureCnyRates(value.sources).then(() => { cached = null })
  return value
}

/** 异步入口先调一次：第一次遇到某个币种时等在线汇率回来，别让首屏用兜底汇率 */
export async function prepareAdMoney(): Promise<AdMoney> {
  const first = adMoney()
  if (!first.converted) return first
  await ensureCnyRates(first.sources)
  cached = null
  return adMoney()
}
