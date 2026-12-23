import { sumSpend, type AiSpendSummary } from '../../../shared/aiSpend'
import { AI_PROXY_PATH } from '../../../shared/cloud/managedSettings'
import { readSpend } from '../clone/spendLog'

const midnight = (now: number, daysAgo = 0) => { const day = new Date(now); return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysAgo).getTime() }

/** 今天出图和对话一共花了多少积分 */
export async function creditsToday(now: number) {
  const from = midnight(now)
  return sumSpend((await readSpend(from)).entries, from, 0).credits
}

export async function summarizeSpend(now: number, doneTimes: number[]): Promise<AiSpendSummary> {
  const today = midnight(now)
  const week = midnight(now, 6)
  const { entries, since } = await readSpend(week)
  // 有记录以前做好的片子没有花费可对，不能拿来平摊
  const clips = (from: number) => doneTimes.filter((at) => at >= Math.max(from, since ?? Infinity) && at <= now).length
  return { since, today: sumSpend(entries, today, clips(today)), week: sumSpend(entries, week, clips(week)) }
}

/** 店主自己（超级管理员）经云端转发，花的也是自己平台的积分；客户走云端扣点数，不显示 */
export async function spendHidden() {
  const [{ cloneRepo }, { getCloudLicenseStatus }] = await Promise.all([import('../clone/repo'), import('../../lib/cloudLicense')])
  return String((await cloneRepo.getCredentials()).grsaiHost || '').includes(AI_PROXY_PATH) && getCloudLicenseStatus().role !== 'super_admin'
}

/** 界面用 */
export async function aiSpendSummary(now = Date.now()): Promise<AiSpendSummary | null> {
  if (await spendHidden()) return null
  const { dailyProduction } = await import('./dailyProduction')
  return summarizeSpend(now, await dailyProduction.doneTimes(now))
}
