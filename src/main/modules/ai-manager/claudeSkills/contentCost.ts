/** 每个任务花了多少：账本每行带任务编号的加起来。只读账本（clone/spendLog.ts 写的），不改 */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { CREDITS_PER_YUAN } from '../../../../shared/aiSpend'
import { getAppPaths } from '../../../lib/paths'

export type JobCost = {
  /** 出图和对话的积分，和折合多少元 */
  credits: number
  yuan: number
  images: number
  /** 出图、对话里不知道价钱、没算进来的次数 */
  unpriced: number
  /** 视频走别的平台，积分不是一回事，单独列；credits 没有 = 平台没说扣了多少 */
  videos: { sent: number; failed: number; byPlatform: Record<string, { sent: number; credits?: number }> }
  note?: string
}

export function sumJobCosts(lines: string[]): Map<string, JobCost> {
  const rows = lines.flatMap((line) => { try { const row = JSON.parse(line); return row && typeof row === 'object' ? [row] : [] } catch { return [] } })
  const out = new Map<string, JobCost>()
  // 同一条视频提交时、有结果时各记一行：按编号并成一条，扣了多少以后说的为准
  const videos = new Map<string, { job: string; platform: string; credits?: number; failed: boolean }>()
  const drawn = new Set<string>()
  rows.forEach((row, index) => {
    if (typeof row.job !== 'string' || !row.job) return
    // 同一张图回查到两次只算一次
    if (row.kind === 'image' && row.taskId) {
      const key = `${row.platform}|${row.taskId}`
      if (drawn.has(key)) return
      drawn.add(key)
    }
    const cost = out.get(row.job) || { credits: 0, yuan: 0, images: 0, unpriced: 0, videos: { sent: 0, failed: 0, byPlatform: {} } }
    out.set(row.job, cost)
    const credits = Number.isFinite(row.credits) ? Number(row.credits) : undefined
    if (row.kind === 'video') {
      const key = row.taskId ? `${row.platform}|${row.taskId}` : `row${index}`
      const video = videos.get(key) || { job: row.job, platform: String(row.platform || '未知平台'), failed: false }
      videos.set(key, { ...video, ...(credits === undefined ? {} : { credits }), failed: video.failed || row.end === 'failed' })
      return
    }
    if (row.kind === 'image') cost.images += 1
    if (row.own === true) return
    if (credits === undefined) cost.unpriced += 1
    else cost.credits += credits
  })
  for (const video of videos.values()) {
    const { videos: sum } = out.get(video.job)!
    const platform = (sum.byPlatform[video.platform] ||= { sent: 0 })
    sum.sent += 1
    platform.sent += 1
    if (video.failed) sum.failed += 1
    if (video.credits !== undefined) platform.credits = (platform.credits || 0) + video.credits
  }
  for (const cost of out.values()) {
    cost.yuan = Number((cost.credits / CREDITS_PER_YUAN).toFixed(2))
    const notes = [cost.unpriced ? `有 ${cost.unpriced} 次不知道价钱` : '', cost.videos.sent && Object.values(cost.videos.byPlatform).some((item) => item.credits === undefined) ? '有视频平台没说扣了多少' : ''].filter(Boolean)
    if (notes.length) cost.note = `${notes.join('，')}，没算进来`
  }
  return out
}

export async function readJobCosts() {
  const dir = join(getAppPaths().dataDir, 'diagnostics')
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => /^chat-spend-\d{4}-\d{2}\.jsonl$/.test(name)).sort()
  const lines = (await Promise.all(names.map((name) => readFile(join(dir, name), 'utf8').catch(() => '')))).flatMap((body) => body.split('\n'))
  return sumJobCosts(lines)
}
