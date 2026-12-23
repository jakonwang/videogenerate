/**
 * 发出去的视频到底到哪一步了。平台收下定时任务不等于已经发布：
 * handed 已交给平台、late 到点了还没看到作品、seen 已在 TikTok 上看到（有视频编号）。
 */
export type PostStage = 'handed' | 'late' | 'seen'

/** 平台到点后还要处理一会儿，这段时间内不算晚 */
export const POST_GRACE_MS = 10 * 60_000

type Sent = { scheduleAt?: string; updatedAt: number; tiktokVideoId?: string; geelarkShareLink?: string }

/** 该出现在 TikTok 上的时间：定时的看定时，马上发的看提交时间 */
export const postDueAt = (task: Pick<Sent, 'scheduleAt' | 'updatedAt'>) => Date.parse(task.scheduleAt || '') || task.updatedAt

export function postStage(task: Sent, now: number): PostStage {
  if (task.tiktokVideoId || task.geelarkShareLink) return 'seen'
  return now >= postDueAt(task) + POST_GRACE_MS ? 'late' : 'handed'
}
