/** 店长用的投放合计。后台线程也会跑：不能引用 electron 或别的服务，只读库 */
import { aiManagerDayKey, type AiManagerStats } from '../../../shared/aiManager'
import { adMoney } from '../tiktok-gmv-max/adCurrency'
import { readAdCoverage } from '../tiktok-gmv-max/coverage'
import { gmvMaxRepo } from '../tiktok-gmv-max/sqlite'
import { shiftDay } from './insights'

type AdTotals = { gmv: number; cost: number }
export type AdSnapshot = AdTotals & Pick<AiManagerStats, 'adSource' | 'dataThrough' | 'currency' | 'recent' | 'adIssue'>

function campaignTotals(from: string, to: string) {
  const money = adMoney()
  const totals: AdTotals = { gmv: 0, cost: 0 }
  // 没在同步的店不算（不然本期少了它们，看起来像下滑）
  const skip = new Set(readAdCoverage().missing.map((item) => item.advertiserId))
  for (const row of gmvMaxRepo.listMetricsRange(from, to)) {
    if (skip.has(String(row.advertiserId))) continue
    const factor = money.advertiserFactor(row.advertiserId)
    totals.gmv += (Number(row.grossRevenue) || 0) * factor
    totals.cost += (Number(row.cost) || 0) * factor
  }
  return { currency: money.currency, ...totals }
}

function creativeTotals(from: string, to: string) {
  const row = gmvMaxRepo.creativeTotalsRange(from, to)
  return { gmv: row.revenue, cost: row.cost }
}

/** 一段日期的投放合计：计划日报优先，没有就用素材日报 */
export function adRangeTotals(from: string, to: string) {
  const byCampaign = campaignTotals(from, to)
  if (byCampaign.gmv || byCampaign.cost) return byCampaign
  return { currency: byCampaign.currency, ...creativeTotals(from, to) }
}

/** 投放数据快照：本月合计（计划日报优先，缺了用素材日报）、最近 7 天、数据是否断了 */
export function readAdSnapshot(fromDay: string, toDay: string, now: number): AdSnapshot {
  const latest = gmvMaxRepo.latestMetricDays()
  const dataThrough = [latest.campaign, latest.creative].filter(Boolean).sort().pop() || ''

  const month = campaignTotals(fromDay, toDay)
  let source: AdSnapshot['adSource'] = 'campaign'
  let totals: AdTotals = month
  if (!month.gmv && !month.cost) {
    totals = creativeTotals(fromDay, toDay)
    source = totals.gmv || totals.cost ? 'creative' : 'none'
  }
  let recent: AdSnapshot['recent'] = null
  if (dataThrough) {
    const from = shiftDay(dataThrough, -6)
    const byCampaign = campaignTotals(from, dataThrough)
    const pick = byCampaign.gmv || byCampaign.cost ? byCampaign : creativeTotals(from, dataThrough)
    if (pick.gmv || pick.cost) recent = { gmv: pick.gmv, cost: pick.cost, from, to: dataThrough }
  }
  const currency = month.currency

  // 授权过期：expiresAt 只是一天一换的通行证，同步时会自动换新；换不了时连接才会变成 expired
  let adIssue: AdSnapshot['adIssue'] = null
  const connections = gmvMaxRepo.listConnections()
  const expired = connections.filter((item) => item.state === 'expired').sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt))[0]
  const anyValid = connections.some((item) => item.state === 'connected')
  const missing = readAdCoverage(now).missing
  if (expired && !anyValid) adIssue = { kind: 'auth_expired', since: aiManagerDayKey(Number(expired.updatedAt) || now) }
  else if (missing.length) adIssue = { kind: 'missing_stores', since: missing[0]!.lastDataDate, stores: missing.map((item) => item.storeName) }
  else if (dataThrough && dataThrough < shiftDay(aiManagerDayKey(now), -2)) adIssue = { kind: 'stale', since: dataThrough }
  return { ...totals, adSource: source, dataThrough, currency, recent, adIssue }
}
