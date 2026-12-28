import { i18n } from '@/i18n'
import { STORY_REF, storyTake, type StoryJob, type StoryLine, type StoryShot, type StoryTake } from '../../../../../shared/storyVideo'

/** 剧情创意的文案：语言包 storyVideo 分组 */
export function sv(key: string, named: Record<string, unknown> = {}): string {
  return (i18n.global.t as (key: string, named: Record<string, unknown>) => string)(`storyVideo.${key}`, named)
}

/** 成片语言的叫法，跟着界面语言走 */
export function languageName(code = 'vi') {
  try {
    return new Intl.DisplayNames([String(i18n.global.locale.value)], { type: 'language' }).of(code) || code
  } catch {
    return code
  }
}

/** 预估的钱：只留一位小数，再少也写 ¥0.1 */
export const roughYuan = (value: number) => `¥${Math.max(0.1, Math.round(value * 10) / 10)}`
export const seconds = (value: number) => sv('seconds', { n: Math.round(value * 10) / 10 })

/** 走到第几步：0 挑点子，1 看分镜，2 拍视频，3 看成片，4 都做完了 */
export function stageOf(job: Pick<StoryJob, 'status' | 'resume'>) {
  const status = job.status === 'failed' || job.status === 'stopped' ? job.resume ?? 'thinking' : job.status
  return status === 'thinking' || status === 'pick' ? 0 : status === 'drawing' || status === 'board' ? 1 : status === 'shooting' ? 2 : status === 'review' ? 3 : 4
}

export const drawnCount = (job: StoryJob) => job.shots.filter((shot) => job.images[shot.id]?.path && job.images[shot.id]!.status !== 'drawing').length
export const filmedCount = (job: StoryJob) => job.shots.filter((shot) => storyTake(job.takes[shot.id])).length

export function progressText(job: StoryJob) {
  if (job.queued) return sv('progress.queued')
  if (job.status === 'thinking') return sv('progress.thinking')
  if (job.status === 'drawing') return job.shots.length ? sv('progress.drawing', { done: drawnCount(job), total: job.shots.length }) : sv('progress.writing')
  if (job.status === 'shooting') return filmedCount(job) < job.shots.length ? sv('progress.shooting', { done: filmedCount(job), total: job.shots.length }) : sv('progress.cutting')
  return sv(job.status === 'review' ? 'progress.reshoot' : 'progress.redraw')
}

/** 正在做的走到第几格：拍完在剪的算第四格 */
export const barOf = (job: StoryJob) => (job.status === 'thinking' ? 0 : job.status === 'drawing' || job.status === 'board' ? 1 : job.status === 'shooting' && filmedCount(job) < job.shots.length ? 2 : 3)

/** 短剧 · 办公室；没分类的只写短剧 */
export const kindText = (job: Pick<StoryJob, 'kind' | 'genre'>) => sv(`kind.${job.kind}`) + (job.genre ? ` · ${sv(`genre.${job.genre}`)}` : '')

/** 短剧 · 雪花戒指 · 人物开口说越南语 */
export const jobLine = (job: StoryJob) => [kindText(job), job.productName, sv(`voiceIn.${job.voice}`, { language: languageName(job.language) })].join(' · ')

/** 这句话是谁说的；给不出名字就写「人物」 */
export function speakerOf(job: StoryJob, line: StoryLine) {
  if (line.mode === 'caption') return sv('line.caption')
  if (line.mode === 'narrate') return sv('line.narrate')
  return job.cast.find((person) => person.id === line.speaker)?.name || sv('line.someone')
}

export const productTag = (shot: StoryShot) => (shot.product === 'none' ? '' : sv(`use.${shot.product}`))

/** 拍视频时一个镜头现在怎么样 */
export function takeState(takes: StoryTake[] | undefined): { key: 'wait' | 'running' | 'ok' | 'look' | 'again'; tone: string } {
  const last = takes?.at(-1)
  if (last?.status === 'submitting' || last?.status === 'running') return { key: 'running', tone: 'info' }
  const use = storyTake(takes)
  if (use) return use.status === 'ok' ? { key: 'ok', tone: 'success' } : { key: 'look', tone: 'warning' }
  return last ? { key: 'again', tone: 'warning' } : { key: 'wait', tone: 'neutral' }
}

/** 花费、发布状态按任务编号记，前面带不带 story: 都认 */
export const byJob = <T>(map: Record<string, T> | null | undefined, id: string): T | undefined => map?.[`${STORY_REF}${id}`] ?? map?.[id]
