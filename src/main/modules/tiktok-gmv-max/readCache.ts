import { gmvDataStamp } from './sqlite'

/**
 * 投放页面的读接口：库没变就直接给上次的结果，来回切标签、切店铺不用重算。
 * 只在后台线程里用（结果会复制一份给主线程，改不到这里的）。
 */
const READ_METHODS = new Set(['getDashboard', 'getV2Workspace', 'getCampaignPage', 'getCreativePage', 'getProductPage', 'getProductCostPage', 'getActionPage', 'getOutcomePage', 'getAuditPage', 'getListEntryPage', 'getCoachWorkspace', 'getCommandCenter', 'getLiveBoard'])
/** 投放节奏、今天的日期跟着时间走，所以没有新数据也隔一会儿重算一次 */
const TTL_MS = 30_000
const MAX_ENTRIES = 24

const cache = new Map<string, { stamp: string; at: number; value: unknown }>()

export function isCachedGmvRead(method: string) {
  return READ_METHODS.has(method)
}

export async function cachedGmvRead<T>(method: string, args: unknown[], run: () => Promise<T> | T, now = Date.now()): Promise<T> {
  const key = `${method}:${JSON.stringify(args)}`
  const hit = cache.get(key)
  if (hit && hit.stamp === gmvDataStamp() && now - hit.at < TTL_MS) return hit.value as T
  dropStaleGmvReads(now)
  const value = await run()
  // 读的过程里可能顺手更新了几条过期状态，所以算完再记版本
  cache.delete(key)
  cache.set(key, { stamp: gmvDataStamp(), at: now, value })
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string)
  return value
}

/** 过了时限的反正要重算，别留着占内存（看板一份就有十几 MB） */
export function dropStaleGmvReads(now = Date.now()) {
  for (const [key, hit] of cache) if (now - hit.at >= TTL_MS) cache.delete(key)
}

export function clearGmvReadCache() {
  cache.clear()
}
