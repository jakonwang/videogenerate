import { SellerApiError } from './parser'

/**
 * 分段读结算单。2026-12-22 起平台时不时回 code=98001001 internal error（HTTP 是 200，外层的重试接不住）：
 * 登录没问题、别的数据都正常，同一时间小店读得到、大店读不到。所以缓一缓、改成小份再读；
 * 还不行就这轮不读了，不接着打扰平台，下个小时的同步会再试。
 */
const PLATFORM_BUSY = /code=98001001\b|internal error/i
const SMALL_PAGE = 50
const WAITS_MS = [3_000, 8_000]

export type SettlementPage<T> = { records: T[]; count: number; total: number }

export const settlementsBusy = (error: unknown) => error instanceof SellerApiError && PLATFORM_BUSY.test(error.message)

/** 一次同步用一个：改成小份以后，这次剩下的都用小份；彻底读不到以后，还在排队的不再发请求 */
export function createSettlementReader(delay: (ms: number) => Promise<unknown>) {
  let small = false
  let gaveUp = false
  return function reader<T>(fetch: (from: number, size: number) => Promise<SettlementPage<T>>) {
    let failed: unknown
    const once = async (from: number, size: number) => {
      for (let attempt = 0; ; attempt += 1) {
        if (failed) throw failed
        try {
          return await fetch(from, size)
        } catch (error) {
          if (!settlementsBusy(error) || attempt >= (gaveUp ? 0 : WAITS_MS.length)) {
            gaveUp = true
            throw (failed = error)
          }
          await delay(WAITS_MS[attempt])
          // 大份读不到：交给外面拆成小份
          if (!small || size > SMALL_PAGE) { small = true; return null }
        }
      }
    }
    /** 读 [from, from + size)；要拆小份时一份一份读 */
    return async (from: number, size: number): Promise<SettlementPage<T>> => {
      if (!small) {
        const page = await once(from, size)
        if (page) return page
      }
      const out: SettlementPage<T> = { records: [], count: 0, total: 0 }
      for (let at = from; at < from + size; at += SMALL_PAGE) {
        const want = Math.min(SMALL_PAGE, from + size - at)
        const page = (await once(at, want))!
        out.records.push(...page.records)
        out.count += page.count
        out.total = page.total || out.total
        if (page.count < want) break
      }
      return out
    }
  }
}
