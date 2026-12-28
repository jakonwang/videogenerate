import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { StoryGenre, StoryImage, StoryJob, StoryLine } from '../../../shared/storyVideo'
import type { StoryLast } from './types'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'

/** 交出去的一次出图：结果回来时对得上文件名才算数，停过、重画过的不会盖掉新的 */
export type StoryAttempt = { path: string; lastPath?: string; /** 画好了，还没检查 */ drawn?: true }

/** 流程自己记的账，不给页面。slot 是 cast:编号 或 shot:编号 */
export type StoryHidden = {
  /** 续集：上一集是谁、演了什么。换点子、重写都要留着 */
  last?: StoryLast
  /** 新建时用户自己选的剧情类型 */
  genre?: StoryGenre
  attempts: Record<string, StoryAttempt>
  tries: Record<string, number>
  /** 上一次为什么没画成 */
  why: Record<string, string>
  /** 下一次出图、出视频要加的英文要求 */
  fix: Record<string, string>
  redraw?: { shots: string[]; castId?: string; castDone?: true; note?: string; old: Record<string, StoryImage> }
  /** 用户每点一次，每个镜头最多自动买 2 条；stop 是不能再自动买的原因 */
  round: Record<string, { bought: number; stop?: string; /** 平台自己做失败、已经补过一次机会 */ spared?: true }>
  /** 等过 20 分钟没结果的片段：点「再做一次」接着等，还没有就不认它了 */
  waited: string[]
  /** 用户点了重拍的那条：新的拍不成就还用它 */
  replaced: Record<string, { id: string; was: 'ok' | 'unsure' }>
  /** 重拍好了、还没剪进成片就停了的那条：再点重拍直接用，不重新买 */
  spare: Record<string, { id: string; was: 'ok' | 'unsure' }>
  /** 改成片之前的样子：没改成就换回来，做好的片子不丢 */
  before?: StoryBefore
  /** 现在这条成片是用哪些片段、哪些台词合成的 */
  made?: { key: string; checked?: true }
}
export type StoryBefore = Pick<StoryJob, 'finalPath' | 'coverPath' | 'finalSec' | 'checks'> & { lines: Record<string, StoryLine | undefined>; made?: StoryHidden['made']; /** 只改台词：不买视频 */ linesOnly?: true; /** 片段还在平台上时已经失败过一次：再失败就换回来 */ failed?: true }
export type StoryRecord = StoryJob & { hidden: StoryHidden }
export const newHidden = (): StoryHidden => ({ attempts: {}, tries: {}, why: {}, fix: {}, round: {}, waited: [], replaced: {}, spare: {} })

/** 一条任务一个文件：改哪条只写哪条 */
const dir = () => join(getAppPaths().dbDir, 'story-video-jobs')
const fileOf = (id: string) => join(dir(), `${id}.json`)

let loading: Promise<Map<string, StoryRecord>> | undefined
const writing = new Set<Promise<unknown>>()

async function load() {
  const jobs = new Map<string, StoryRecord>()
  const names = await readdir(dir()).catch(() => [] as string[])
  // 写到一半断电时可能只剩 .bak，也要认得出来
  const ids = [...new Set(names.flatMap((name) => /^([\w-]+)\.json(\.bak)?$/.exec(name)?.[1] ?? []))]
  for (let start = 0; start < ids.length; start += 32) {
    await Promise.all(ids.slice(start, start + 32).map(async (id) => {
      const job = await readJsonFile<StoryRecord | null>(fileOf(id), null)
      if (job?.id === id) jobs.set(id, { ...job, hidden: { ...newHidden(), ...job.hidden } })
    }))
  }
  return jobs
}

export const storyJobStore = {
  /** 内存里的原件，只能看；要改用 service 里的 edit */
  read: () => (loading ??= load()),

  async written() {
    await Promise.allSettled([...writing])
  },

  async save(job: StoryRecord) {
    // 已经被用户删掉的，别又写回来
    if ((await this.read()).get(job.id) !== job) return
    const task = writeJsonFile(fileOf(job.id), job)
    writing.add(task)
    try {
      await task
    } finally {
      writing.delete(task)
    }
  },

  async remove(id: string) {
    ;(await this.read()).delete(id)
    await this.written()
    // 先删备份：反过来中途断电，备份会把旧内容带回来
    await rm(`${fileOf(id)}.bak`, { force: true })
    await rm(fileOf(id), { force: true })
  },

  reset() {
    loading = undefined
  },
}
