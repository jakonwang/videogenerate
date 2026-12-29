// Per-creator sample fulfilment (pure, unit tested).
//
// Definition agreed with the user (docs/creator-management-plan.md):
//  - a sample counts once it was shipped (it reached shipped / awaiting content / completed, or it was closed after arriving);
//  - it is fulfilled when the creator posted content (platform status "completed");
//  - deadline = the one the platform gives (it starts counting when the sample arrives); without it, application time + logistics buffer + window;
//  - closed before arriving (sample order, but the platform never started the countdown) does not count: the creator got nothing;
//  - still on the way without a platform deadline is pending, however long the parcel takes;
//  - shipped samples past the deadline without content are overdue;
//  - fulfilment rate = fulfilled / (fulfilled + overdue). Samples still inside the window are "pending".
import type {
  CreatorHubCreatorStat,
  CreatorHubProductCost,
  CreatorHubSample,
  CreatorHubSampleFulfillment,
  CreatorHubSettings,
} from './creatorHub'

const DAY = 86_400_000

export function sampleDeadline(sample: Pick<CreatorHubSample, 'createdAt' | 'fulfillmentExpireAt'>, settings: CreatorHubSettings) {
  return sample.fulfillmentExpireAt || sample.createdAt + (settings.logisticsBufferDays + settings.fulfillmentWindowDays) * DAY
}

export function isShipped(sample: Pick<CreatorHubSample, 'stage' | 'hasSampleOrder' | 'fulfillmentExpireAt'>) {
  // 取消的：平台给过交视频截止日 = 送到过；没给过 = 半路取消，达人没拿到
  if (sample.stage === 'cancelled') return sample.hasSampleOrder && Boolean(sample.fulfillmentExpireAt)
  // 刚通过就会有样品单，还没发货不算
  if (sample.stage === 'ready_to_ship' || sample.stage === 'pending_review') return false
  return sample.hasSampleOrder || sample.stage === 'shipped' || sample.stage === 'awaiting_content' || sample.stage === 'completed'
}

export function classifySample(sample: CreatorHubSample, settings: CreatorHubSettings, now = Date.now()): CreatorHubSampleFulfillment {
  // 平台还没改状态，但已经查到他发的视频：也算发了
  if (sample.stage === 'completed' || sample.postedAt) return 'fulfilled'
  if (!isShipped(sample)) return sample.stage === 'cancelled' ? 'excluded' : 'not_shipped'
  // 还在路上：交视频的倒计时没开始
  if (sample.stage === 'shipped' && !sample.fulfillmentExpireAt) return 'pending'
  return sampleDeadline(sample, settings) <= now || (sample.stage === 'awaiting_content' && sample.platformOverdue) ? 'overdue' : 'pending'
}

/** 还能催的样品：到货等视频（awaiting）、到期还没发（overdue）；发过的、平台已经关掉的都不算 */
export function videoTodo(sample: CreatorHubSample, settings: CreatorHubSettings, now = Date.now()): 'awaiting' | 'overdue' | undefined {
  if (sample.stage !== 'awaiting_content' || sample.postedAt) return undefined
  return classifySample(sample, settings, now) === 'overdue' ? 'overdue' : 'awaiting'
}

export function costKey(shopId: string, productId: string, skuId?: string) {
  return `${shopId}:${productId}:${skuId || '*'}`
}

/** 一份样品花了多少：货值和寄样运费分开；运费没填过是 undefined。都没填返回 undefined，绝不当 0 */
export function sampleCostParts(sample: Pick<CreatorHubSample, 'shopId' | 'productId' | 'skuId' | 'costOverride'>, costs: Map<string, CreatorHubProductCost>): { goods: number; shipping?: number; total: number } | undefined {
  if (sample.costOverride != null) return { goods: sample.costOverride, total: sample.costOverride }
  const cost = costs.get(costKey(sample.shopId, sample.productId, sample.skuId)) || costs.get(costKey(sample.shopId, sample.productId))
  if (!cost) return undefined
  return { goods: cost.unitCost, shipping: cost.shippingUnknown ? undefined : cost.shippingCost, total: cost.unitCost + cost.shippingCost }
}

export function sampleCost(sample: CreatorHubSample, costs: Map<string, CreatorHubProductCost>) {
  return sampleCostParts(sample, costs)?.total
}

/** 没填成本的商品：寄出过、又有样品算不出成本的，按商品数（总览、审核、样品成本都用这一种算法） */
export function missingCostProducts(samples: CreatorHubSample[], costs: Map<string, CreatorHubProductCost>): Set<string> {
  const out = new Set<string>()
  for (const sample of samples) if (isShipped(sample) && sampleCost(sample, costs) == null) out.add(costKey(sample.shopId, sample.productId))
  return out
}

/** 发视频比例：发了 ÷（发了 + 到期没发），还没到期的不算（所有页面都用这一种） */
export const postedRate = (fulfilled: number, overdue: number) => (fulfilled + overdue ? fulfilled / (fulfilled + overdue) : undefined)

export function creatorStats(samples: CreatorHubSample[], costList: CreatorHubProductCost[], settings: CreatorHubSettings, now = Date.now()): CreatorHubCreatorStat[] {
  const costs = new Map(costList.map((item) => [item.id, item]))
  const byCreator = new Map<string, CreatorHubCreatorStat>()
  const latest = new Map<string, number>()
  for (const sample of samples) {
    const key = `${sample.shopId}:${sample.creatorId || sample.creatorHandle}`
    let stat = byCreator.get(key)
    if (!stat) {
      stat = {
        shopId: sample.shopId,
        creatorId: sample.creatorId,
        creatorHandle: sample.creatorHandle,
        creatorNickname: sample.creatorNickname,
        creatorAvatar: sample.creatorAvatar,
        followers: sample.followers,
        platformFulfillmentRate: sample.platformFulfillmentRate,
        applications: 0,
        shipped: 0,
        fulfilled: 0,
        overdue: 0,
        pending: 0,
        sampleCost: 0,
        missingCost: 0,
        lastAppliedAt: 0,
      }
      byCreator.set(key, stat)
    }
    stat.applications += 1
    // Keep creator profile fields from the most recent application.
    if (sample.createdAt >= (latest.get(key) || 0)) {
      latest.set(key, sample.createdAt)
      stat.followers = sample.followers
      stat.creatorNickname = sample.creatorNickname
      stat.creatorAvatar = sample.creatorAvatar
      if (sample.platformFulfillmentRate != null) stat.platformFulfillmentRate = sample.platformFulfillmentRate
    }
    stat.lastAppliedAt = Math.max(stat.lastAppliedAt, sample.createdAt)
    const state = classifySample(sample, settings, now)
    if (state === 'fulfilled' || state === 'overdue' || state === 'pending') {
      stat.shipped += 1
      if (state === 'fulfilled') stat.fulfilled += 1
      if (state === 'overdue') stat.overdue += 1
      if (state === 'pending') stat.pending += 1
      const cost = sampleCost(sample, costs)
      if (cost == null) stat.missingCost += 1
      else stat.sampleCost += cost
    }
  }
  for (const stat of byCreator.values()) {
    stat.fulfillmentRate = postedRate(stat.fulfilled, stat.overdue)
  }
  return [...byCreator.values()]
}

export function summarize(stats: CreatorHubCreatorStat[]) {
  const total = stats.reduce((acc, item) => {
    acc.applications += item.applications
    acc.shipped += item.shipped
    acc.fulfilled += item.fulfilled
    acc.overdue += item.overdue
    acc.pending += item.pending
    acc.sampleCost += item.sampleCost
    return acc
  }, { applications: 0, shipped: 0, fulfilled: 0, overdue: 0, pending: 0, sampleCost: 0 })
  return { ...total, creators: stats.length, fulfillmentRate: postedRate(total.fulfilled, total.overdue) }
}
