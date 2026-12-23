import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ViralShootJob } from '../../../shared/viralShoot'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'

/**
 * 任务存储。一条任务从头到尾要存五六十次，一个月 1500 条全挤在一个文件里，每存一次主线程要卡两三百毫秒、写二十多 MB。
 * 所以：最近的任务一条一个小文件（viral-shoot-jobs/），改哪条只写哪条；放久了的每天合并一次进 viral-shoot.json。
 * 老版本的 viral-shoot.json 直接当「合并过的」读，不用迁移；同一条两边都有时，以小文件为准。
 */
type Db = { schemaVersion: 1; jobs: ViralShootJob[] }

const archivePath = () => join(getAppPaths().dbDir, 'viral-shoot.json')
const liveDir = () => join(getAppPaths().dbDir, 'viral-shoot-jobs')
const livePath = (id: string) => join(liveDir(), `${id}.json`)

let loading: Promise<Map<string, ViralShootJob>> | undefined
/** 有自己小文件的任务 / 在合并文件里有一份的任务 */
let live = new Set<string>()
let archived = new Set<string>()
const writing = new Set<Promise<unknown>>()
/** 改合并文件时别的写入先等着，免得刚写的小文件被当成旧的删掉 */
let locked: Promise<unknown> | undefined

async function load() {
  const jobs = new Map<string, ViralShootJob>()
  const db = await readJsonFile<Db | null>(archivePath(), null)
  for (const job of Array.isArray(db?.jobs) ? db!.jobs : []) {
    if (!job?.id) continue
    jobs.set(job.id, job)
    archived.add(job.id)
  }
  const names = await readdir(liveDir()).catch(() => [] as string[])
  // 写到一半断电时可能只剩 .bak，也要认得出来
  const ids = [...new Set(names.flatMap((name) => /^([\w-]+)\.json(\.bak)?$/.exec(name)?.[1] ?? []))]
  for (let start = 0; start < ids.length; start += 32) {
    await Promise.all(ids.slice(start, start + 32).map(async (id) => {
      const job = await readJsonFile<ViralShootJob | null>(livePath(id), null)
      if (job?.id !== id) return
      jobs.set(id, job)
      live.add(id)
    }))
  }
  return jobs
}

const read = () => (loading ??= load())

async function exclusive(run: () => Promise<void>) {
  while (locked) await locked.catch(() => undefined)
  const task = (async () => {
    await Promise.allSettled([...writing])
    await run()
  })()
  locked = task
  try {
    await task
  } finally {
    if (locked === task) locked = undefined
  }
}

const removeLive = async (id: string) => {
  // 先删备份：反过来中途断电，备份会把旧内容带回来
  await rm(`${livePath(id)}.bak`, { force: true })
  await rm(livePath(id), { force: true })
}

export const viralJobStore = {
  /** 内存里的原件，只能看；要改用 save */
  read,

  /** 等手头正在写的写完：列表里看到的，关掉软件再开也还在 */
  async written() {
    await Promise.allSettled([...writing])
  },

  async save(job: ViralShootJob) {
    const jobs = await read()
    while (locked) await locked.catch(() => undefined)
    // 等的时候被用户删掉了，别又写回来
    if (jobs.get(job.id) !== job) return
    const task = writeJsonFile(livePath(job.id), job)
    writing.add(task)
    try {
      await task
      live.add(job.id)
    } finally {
      writing.delete(task)
    }
  },

  async remove(id: string) {
    const jobs = await read()
    jobs.delete(id)
    await exclusive(async () => {
      if (archived.has(id)) await writeArchive([...jobs.values()].filter((job) => !live.has(job.id)))
      await removeLive(id)
      live.delete(id)
    })
  },

  /** 把放久了的任务合并进一个文件，小文件删掉 */
  async archive(ids: string[]) {
    const jobs = await read()
    await exclusive(async () => {
      const moving = new Set(ids.filter((id) => live.has(id) && jobs.has(id)))
      if (!moving.size) return
      await writeArchive([...jobs.values()].filter((job) => moving.has(job.id) || !live.has(job.id)))
      for (const id of moving) {
        await removeLive(id)
        live.delete(id)
      }
    })
  },

  reset() {
    loading = undefined
    live = new Set()
    archived = new Set()
  },
}

async function writeArchive(jobs: ViralShootJob[]) {
  await mkdir(getAppPaths().dbDir, { recursive: true })
  await writeJsonFile(archivePath(), { schemaVersion: 1, jobs } satisfies Db)
  archived = new Set(jobs.map((job) => job.id))
}
