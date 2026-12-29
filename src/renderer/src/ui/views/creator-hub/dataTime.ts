import { CREATOR_HUB_SYNC_STAGES, type CreatorHubShop, type CreatorHubSyncStage } from '../../../../../shared/creatorHub'

/** 数据超过一天没更新就提醒 */
export const DATA_OLD_MS = 24 * 3_600_000
const HOUR = 3_600_000

type SyncedShop = Pick<CreatorHubShop, 'id' | 'name' | 'lastSyncAt' | 'lastSyncError' | 'stageSyncedAt' | 'updatedAt'>

/** 每一页的数字靠哪几项；没列的页面自己有时间（选达人、邀约与消息） */
export const TAB_STAGES: Record<string, CreatorHubSyncStage[]> = {
  overview: ['creators', 'samples', 'orders'],
  samples: ['samples', 'videos'],
  videos: ['videos'],
  creators: ['creators'],
  orders: ['orders'],
  money: ['creators', 'samples', 'orders'],
}

/** 上次同步哪几项没读成、各是什么原因。「数据太多没读全」的已经存下了，不算没更新 */
export function syncProblems(shop: SyncedShop): Partial<Record<CreatorHubSyncStage, string>> {
  const text = shop.lastSyncError
  if (!text) return {}
  const parts = text.split(/(?:^|; )(samples|creators|videos|orders): /)
  const out: Partial<Record<CreatorHubSyncStage, string>> = {}
  if (parts.length > 1) {
    for (let i = 1; i < parts.length; i += 2) if (!parts[i + 1]!.includes('SYNC_TRUNCATED')) out[parts[i] as CreatorHubSyncStage] = parts[i + 1]!
    return out
  }
  // 中途整个停下（登录过期、断网）：停之前刚读成的那几项不算
  for (const stage of CREATOR_HUB_SYNC_STAGES) {
    const at = shop.stageSyncedAt?.[stage]
    if (!at || shop.updatedAt - at > HOUR) out[stage] = text
  }
  return out
}

/** 这一项的数据是什么时候的。没读成、又没记下时间的说不准，返回 undefined */
export function stageTime(shop: SyncedShop, stage: CreatorHubSyncStage) {
  if (Object.keys(shop.stageSyncedAt || {}).length) return shop.stageSyncedAt![stage]
  // 旧数据只有一个时间：有几项没读成时它也会更新，那几项就不能信
  return shop.lastSyncError?.includes(`${stage}: `) && syncProblems(shop)[stage] ? undefined : shop.lastSyncAt
}

const neverSynced = (shop: SyncedShop) => !shop.lastSyncAt && !Object.values(shop.stageSyncedAt || {}).some(Boolean)

export type DataTime = {
  /** 所选店、所需各项里最旧的 */
  at?: number
  old: boolean
  /** 没更新的项（几家店合在一起）和它们最旧的时间 */
  failed: { stages: CreatorHubSyncStage[]; shops: string[]; at?: number } | null
  /** 从没同步过的店 */
  never: string[]
  /** 该重新同步的店 */
  shopIds: string[]
}

const oldest = (times: Array<number | undefined>) => (times.every(Boolean) && times.length ? Math.min(...(times as number[])) : undefined)

export function dataTimeOf(shops: SyncedShop[], stages: CreatorHubSyncStage[], now: number): DataTime {
  const synced = shops.filter((shop) => !neverSynced(shop))
  const failedStages = new Set<CreatorHubSyncStage>()
  const failedShops: string[] = []
  const failedTimes: Array<number | undefined> = []
  const times: number[] = []
  const shopIds = new Set(shops.filter(neverSynced).map((shop) => shop.id))
  for (const shop of synced) {
    const problems = syncProblems(shop)
    let bad = false
    for (const stage of stages) {
      const at = stageTime(shop, stage)
      if (at) times.push(at)
      if (problems[stage] || !at) { failedStages.add(stage); failedTimes.push(at); bad = true }
      if (bad || (at && now - at > DATA_OLD_MS)) shopIds.add(shop.id)
    }
    if (bad) failedShops.push(shop.name)
  }
  const at = times.length ? Math.min(...times) : undefined
  return {
    at,
    old: at != null && now - at > DATA_OLD_MS,
    failed: failedStages.size ? { stages: stages.filter((stage) => failedStages.has(stage)), shops: failedShops, at: oldest(failedTimes) } : null,
    never: shops.filter(neverSynced).map((shop) => shop.name),
    shopIds: [...shopIds],
  }
}
