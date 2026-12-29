import { CREATOR_HUB_SYNC_STAGES, type CreatorHubOrder, type CreatorHubShop, type CreatorHubSyncStage } from '../../../shared/creatorHub'

type OrderPage = { rows: CreatorHubOrder[]; hasMore: boolean; cursor?: string; total?: number }

/** 断网、超时、平台说太频繁或临时出错：等一会儿再读同一页。登录过期、接口变了这些重试没用 */
export function isPassingError(error: unknown) {
  return /CREATOR_HUB_API_HTTP_(0|-1|429|5\d\d)\b|_API_ERROR:\d+:internal error/i.test(error instanceof Error ? error.message : String(error))
}
const RETRY_WAITS_MS = [5_000, 20_000]
/** 读一页：断网、超时、太频繁就等一会儿再读同一页，最多再试 2 次 */
export async function readPage<T>(fetch: () => Promise<T>, wait: (ms: number) => Promise<void>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetch()
    } catch (error) {
      if (attempt >= RETRY_WAITS_MS.length || !isPassingError(error)) throw error
      await wait(RETRY_WAITS_MS[attempt]!)
    }
  }
}

const stageOf = (part: string) => CREATOR_HUB_SYNC_STAGES.find((stage) => part.startsWith(`${stage}: `))
/** 这次同步完，店铺上记的「每一项读到几点、哪一项没读成」：这次没读的项目照旧 */
export function stageResult(shop: Pick<CreatorHubShop, 'lastSyncAt' | 'stageSyncedAt' | 'lastSyncError'>, run: { stages: CreatorHubSyncStage[]; synced: Partial<Record<CreatorHubSyncStage, number>>; errors: Partial<Record<CreatorHubSyncStage, string>> }): Pick<CreatorHubShop, 'stageSyncedAt' | 'lastSyncError'> {
  const old = String(shop.lastSyncError || '').split('; ').filter(stageOf)
  // 旧版只记了一个总时间：先当成每一项都是那时读的，上次没读成的除外
  const failed = new Set(old.filter((part) => !part.includes('_TRUNCATED')).map(stageOf))
  const base = shop.stageSyncedAt || (shop.lastSyncAt ? Object.fromEntries(CREATOR_HUB_SYNC_STAGES.filter((stage) => !failed.has(stage)).map((stage) => [stage, shop.lastSyncAt])) : {})
  const errors = [...old.filter((part) => !run.stages.includes(stageOf(part)!)), ...run.stages.filter((stage) => run.errors[stage]).map((stage) => `${stage}: ${run.errors[stage]!.slice(0, 160)}`)]
  return { stageSyncedAt: { ...base, ...run.synced }, lastSyncError: errors.length ? errors.join('; ') : undefined }
}

export const SYNC_SHORT = 'CREATOR_HUB_SYNC_SHORT'
/**
 * 这次读到的明显偏少：比平台说的总数少一成以上，或不到上次的一半（上次至少 20 条）。
 * 上次也因为偏少没更新、这次读到的差不多，就认这个数（真的变少了），不会一直不更新。
 */
export function readShort(input: { got: number; total?: number; before: number; lastShort?: number }): string | undefined {
  const { got, total, before, lastShort } = input
  if (lastShort != null && Math.abs(got - lastShort) <= Math.max(3, lastShort * 0.1)) return undefined
  if (total && total - got > Math.max(3, total * 0.1)) return `${SYNC_SHORT}:${got}/${total}`
  if (before >= 20 && got < before * 0.5) return `${SYNC_SHORT}:${got}/${before}`
  return undefined
}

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
    const parsed: OrderPage = await readPage(() => input.fetch(cursor), input.wait)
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
