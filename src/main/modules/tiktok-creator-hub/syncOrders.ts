import type { CreatorHubOrder } from '../../../shared/creatorHub'

type OrderPage = { rows: CreatorHubOrder[]; hasMore: boolean; cursor?: string; total?: number }

/** 断网、超时、平台说太频繁或临时出错：等一会儿再读同一页。登录过期、接口变了这些重试没用 */
export function isPassingError(error: unknown) {
  return /CREATOR_HUB_API_HTTP_(0|-1|429|5\d\d)\b/.test(error instanceof Error ? error.message : String(error))
}
const RETRY_WAITS_MS = [5_000, 20_000]

/**
 * 联盟订单从新到旧一页页读，读到一页存一页：中途断了，已读到的和以前存的都还在。
 * 一次两万多单要翻四五百页，偶尔一页超时就重试，不整次作废。
 * cut：到上限了后面还有，或翻页不动了而读到的比平台说的总数少。
 */
export async function readAllOrders(input: {
  fetch: (cursor: string | undefined) => Promise<OrderPage>
  save: (rows: CreatorHubOrder[]) => void
  step: (rows: number, total?: number) => void
  /** 两页之间停一下，别读得太快 */
  pause: () => Promise<void>
  wait: (ms: number) => Promise<void>
  maxPages: number
}): Promise<{ saved: number; cut: boolean }> {
  const seen = new Set<string>()
  let cursor: string | undefined
  for (let page = 1; page <= input.maxPages; page += 1) {
    let parsed: OrderPage | undefined
    for (let attempt = 0; !parsed; attempt += 1) {
      try {
        parsed = await input.fetch(cursor)
      } catch (error) {
        if (attempt >= RETRY_WAITS_MS.length || !isPassingError(error)) throw error
        await input.wait(RETRY_WAITS_MS[attempt])
      }
    }
    const fresh = parsed.rows.filter((row) => !seen.has(row.id) && seen.add(row.id))
    if (fresh.length) input.save(fresh)
    input.step(fresh.length, parsed.total)
    if (!parsed.hasMore) return { saved: seen.size, cut: false }
    // 说还有，却没给下一页的位置、位置不动、或整页都读过：不停的话会一直转
    if (!parsed.cursor || parsed.cursor === cursor || !fresh.length) return { saved: seen.size, cut: parsed.total != null && seen.size < parsed.total * 0.98 }
    cursor = parsed.cursor
    if (page < input.maxPages) await input.pause()
  }
  return { saved: seen.size, cut: true }
}
