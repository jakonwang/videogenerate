import type { ViralShootJob, ViralClipOutcome } from '../../../shared/viralShoot'
import type { StoryJob } from '../../../shared/storyVideo'
import type { CreatokPublishTask } from '../tiktok-publisher/types'
import type { ReviewRecord } from './types'

const SCHEDULED: CreatokPublishTask['state'][] = ['uploading', 'queued', 'scheduled', 'publishing']

type Clip = Pick<ViralShootJob, 'id' | 'finalPath' | 'updatedAt'> & { status: ViralShootJob['status'] | StoryJob['status'] }
/** 成片走到哪一步了；查不到的不写，界面就不显示 */
export function viralOutcomes(jobs: Clip[], records: Record<string, ReviewRecord>, tasks: CreatokPublishTask[], prefix = 'viral:') {
  const byRef = new Map<string, Set<CreatokPublishTask['state']>>()
  const note = (key: string | undefined, state: CreatokPublishTask['state']) => { if (key) byRef.set(key, (byRef.get(key) ?? new Set()).add(state)) }
  for (const task of tasks) {
    // 日常发的不算带货成片发出去了
    if (task.noCart) continue
    note(task.sourceRef, task.state)
    note(task.sourceVideoPath, task.state)
  }
  const out: Record<string, ViralClipOutcome> = {}
  for (const job of jobs) {
    if (!job.finalPath || (job.status !== 'done' && job.status !== 'review')) continue
    const record = records[`${prefix}${job.id}`]
    const states = [`${prefix}${job.id}`, job.finalPath, record?.archivedAssetId && `asset:${record.archivedAssetId}`].flatMap((key) => [...((key && byRef.get(key)) || [])])
    if (states.includes('published')) out[job.id] = 'published'
    else if (states.some((state) => SCHEDULED.includes(state))) out[job.id] = 'scheduled'
    else if (record?.decision === 'pending' || record?.decision === 'approved') out[job.id] = record.decision
    // 打回以后又重做过的，不再算打回
    else if (record && record.decision !== 'daily' && (record.decidedAt ?? 0) >= job.updatedAt) out[job.id] = 'rejected'
  }
  return out
}

/** 只读：不扫内容库，也不往审核收件箱里加东西。剧情创意的也在里面，一样按任务编号 */
export async function readViralOutcomes() {
  const [{ viralShootService }, stories, { reviewStore }, { creatokPublisherRepo }] = await Promise.all([import('../viral-shoot/service'), import('../story-video/service').then(({ storyVideoService }) => storyVideoService.list()).catch(() => [] as StoryJob[]), import('./stores'), import('../tiktok-publisher/repo')])
  const [jobs, reviews, tasks] = await Promise.all([viralShootService.list(), reviewStore.read(), creatokPublisherRepo.list()])
  return { ...viralOutcomes(stories, reviews.records, tasks, 'story:'), ...viralOutcomes(jobs, reviews.records, tasks) }
}
