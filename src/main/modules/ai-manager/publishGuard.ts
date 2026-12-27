/**
 * 自动发布的两道关要用的数据：这条片子照着谁拍的、和哪些已经发了排了的是同一批画面、是不是同一个文件。
 * 判断规则在 shared/publishGuard.ts。只读别处的数据，自己只存文件指纹和「照样发」的记录。
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { referenceIdOf, tiktokIdOf } from '../../../shared/dailyProduction'
import { frameHash, sameFootage, type ClipKin, type ClipSource, type PublishHold } from '../../../shared/publishGuard'
import type { ViralShootJob } from '../../../shared/viralShoot'
import { authorOf, ownAccounts, ownDownloads, sourceOfReference, warmAuthors, type VideoAuthor } from '../content-hub/referenceAuthor'
import { createJsonStore } from '../content-hub/stores'
import type { LineageEdge } from '../content-hub/types'
import { postedAtOf } from '../mix-studio/postMatch'
import type { CreatokPublishTask } from '../tiktok-publisher/types'
import { refOfPost } from './ownLearning'

type Print = { size: number; mtime: number; hash?: string; frames?: string[] }
type Release = { ref: string; title: string; /** file：同一个文件说不准发出去没有、或另一条还排着，也照样发 */ codes: Array<PublishHold | 'file'>; reason: string; at: number; /** 在「视频发布」页自己点的，发到哪个号 */ manual?: { taskId: string; uid?: string } }
/** 这个文件交出去的那一次 */
type SentBy = { uid?: string; name?: string; taskId?: string }
const store = createJsonStore<{ schemaVersion: 1; files: Record<string, Print>; sent: Record<string, number>; sentBy: Record<string, SentBy>; releases: Release[] }>('ai-manager-publish-guard.json', () => ({ schemaVersion: 1, files: {}, sent: {}, sentBy: {}, releases: [] }), (db) => ({
  schemaVersion: 1,
  files: db?.files && typeof db.files === 'object' ? db.files : {},
  sent: db?.sent && typeof db.sent === 'object' ? db.sent : {},
  sentBy: db?.sentBy && typeof db.sentBy === 'object' ? db.sentBy : {},
  releases: Array.isArray(db?.releases) ? db.releases : [],
}))

const SENT = new Set<CreatokPublishTask['state']>(['published', 'queued', 'scheduled', 'publishing', 'uploading', 'result_unknown'])
const slashed = (path?: string) => String(path || '').replace(/\\/g, '/').toLowerCase()
const handleOf = (value?: string) => String(value || '').trim().replace(/^@/, '').toLowerCase()

/** 交出去的，或说不清交没交的 */
export const isHanded = (task: CreatokPublishTask) => SENT.has(task.state) || (task.state === 'failed' && Boolean(task.remoteJobId || task.error?.resultUnknown))
/** 占着号的：交出去的，和已经定了时间的 */
const isTaken = (task: CreatokPublishTask) => Boolean(task.connectionUid) && task.kind !== 'photo' && (isHanded(task) || (['draft', 'ready', 'prechecking'].includes(task.state) && Boolean(task.scheduleAt)))

const readHash = (path: string) => new Promise<string>((resolve, reject) => {
  const hash = createHash('sha256')
  createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')))
})
async function readFrames(path: string) {
  const { runFfmpegFrames } = await import('../ffmpeg/runner')
  const frames: string[] = []
  // 下面三成常压着字幕，不看
  await runFfmpegFrames({ args: ['-v', 'error', '-i', path, '-t', '40', '-vf', 'fps=1,crop=iw:ih*0.7:0:0,scale=9:8:flags=area', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], frameBytes: 72, onFrame: (frame) => { frames.push(frameHash(frame)) }, timeoutMs: 60_000 })
  return frames
}
async function printOf<K extends 'hash' | 'frames'>(path: string, key: K, read: (path: string) => Promise<NonNullable<Print[K]>>) {
  const info = await stat(path)
  const id = slashed(path)
  const kept = (await store.read()).files[id]
  const fresh = kept?.size === info.size && kept.mtime === info.mtimeMs ? kept : undefined
  if (fresh?.[key]) return fresh[key]!
  const value = await read(path)
  await store.mutate((db) => {
    const now = db.files[id]
    db.files[id] = { ...(now?.size === info.size && now.mtime === info.mtimeMs ? now : {}), size: info.size, mtime: info.mtimeMs, [key]: value }
    const all = Object.keys(db.files)
    for (const old of all.slice(0, Math.max(0, all.length - 3000))) delete db.files[old]
  })
  return value
}

/** 以前读过的指纹；文件删了也认得，没读过、文件换过的是空的 */
async function keptFrames(path: string) {
  const [info, db] = await Promise.all([stat(path).catch(() => undefined), store.read()])
  const kept = db.files[slashed(path)]
  return !info || (kept?.size === info.size && kept.mtime === info.mtimeMs) ? kept?.frames : undefined
}

/** 以前算过、文件没换过的 */
async function keptHash(path: string) {
  const [info, db] = await Promise.all([stat(path).catch(() => undefined), store.read()])
  const kept = db.files[slashed(path)]
  return info && kept?.size === info.size && kept.mtime === info.mtimeMs ? kept.hash : undefined
}

/** 同一条片子、它的分镜和重剪，来源会落到同一个编号上 */
const LINKED = new Set<LineageEdge['relation']>(['sent_to', 'archived_as', 'derived_from'])
const rootOf = (ref: string) => ref.split(':').slice(0, 2).join(':')
const isClip = (ref: string) => /^(viral|story|clone|livephoto|creative|muse|asset):/.test(ref)
function keysOf(input: { ref?: string; path?: string; assetId?: string; productId?: string; task?: CreatokPublishTask }, edges: Map<string, string[]>, jobs: Map<string, ViralShootJob>) {
  const own = [input.ref, input.assetId && `asset:${input.assetId}`, refOfPost(input.task || { id: '', sourceVideoPath: input.path }), refOfPost({ id: '', sourceVideoPath: input.path })].filter((ref): ref is string => Boolean(ref) && isClip(ref!)).map(rootOf)
  const keys = new Set(own)
  for (const key of keys) for (const next of edges.get(key) || []) keys.add(next)
  for (const key of [...keys]) {
    const job = jobs.get(key)
    const reference = referenceIdOf(job?.sourceRef) || job?.source?.videoId
    // 同一款照着同一条拍的，画面几乎一样
    if (job && reference) keys.add(`look:${job.productId}|${reference}`)
  }
  return keys
}

type Deps = {
  jobs: () => Promise<ViralShootJob[]>
  edges: () => Promise<LineageEdge[]>
  /** 视频是哪个号发的 */
  author: (videoId: string) => Promise<VideoAuthor & { tried?: true }>
  /** 连过的号、投放和达人中心里认得出的自家号 */
  own: () => Promise<{ accounts: Record<string, string>; names: string[] }>
  /** 自家号发过、本机下载过的 */
  downloads: () => Promise<Array<{ path: string; name: string; videoId: string }>>
  /** 老任务的参考文件是从哪条视频下载来的 */
  trace: (path: string) => Promise<string | undefined>
  kept: (path: string) => Promise<string[] | undefined>
  warmAuthors: (ids: string[]) => Promise<unknown>
  hash: (path: string) => Promise<string>
  size: (path: string) => Promise<number | undefined>
  frames: (path: string) => Promise<string[]>
}
/** 参考文件不会变，开着软件期间只找一次 */
const traced = new Map<string, Promise<string | undefined>>()
const defaults: Deps = {
  jobs: async () => (await import('../viral-shoot/service')).viralShootService.list(),
  edges: async () => (await import('../content-hub/stores')).lineage.all(),
  author: authorOf,
  own: ownAccounts,
  downloads: ownDownloads,
  trace: (path) => {
    const id = slashed(path)
    if (!traced.has(id)) traced.set(id, sourceOfReference({ path }).then((source) => source?.videoId))
    return traced.get(id)!
  },
  kept: keptFrames,
  warmAuthors,
  hash: (path) => printOf(path, 'hash', readHash),
  size: async (path) => (await stat(path).catch(() => undefined))?.size,
  frames: (path) => printOf(path, 'frames', readFrames),
}
let deps = defaults
/** 这次开着软件期间读不出画面的，不再等它 */
const broken = new Set<string>()
export function setPublishGuardTestDependencies(next: Partial<Deps>) { deps = { ...defaults, ...next }; broken.clear(); store.resetCache() }

export type GuardClipInput = { /** 现在几点；不写就是此刻 */ now?: number; ref: string; path: string; productId?: string; assetId?: string; /** 它自己的发布任务，不和自己比 */ taskId?: string }
export type ClipFacts = { source: ClipSource; kin: ClipKin[]; /** 这一款以前发过、排过的 */ history?: ClipKin[]; /** 同一个文件：sent 已经发过，planned 另一条排着 */ twin?: 'sent' | 'planned'; hash?: string
  /** 同一个文件的别的任务 */ files?: CreatokPublishTask[]
  /** 记下来的那次交出去；任务删了、原文件删了也在 */ marked?: SentBy & { at: number }
  /** 限了时间、画面没来得及比完 */ rushed?: true }

type OwnVideo = { path: string; name?: string; uid?: string; at?: number; taskId?: string }
/** 自家发过的片，每个文件只留一条 */
async function ownFootage(tasks: CreatokPublishTask[]): Promise<OwnVideo[]> {
  const list: OwnVideo[] = [
    ...tasks.filter((task) => task.kind !== 'photo' && isHanded(task)).map((task) => ({ path: task.sourceVideoPath, name: task.connectionName, uid: task.connectionUid, at: Date.parse(task.scheduleAt || '') || task.updatedAt, taskId: task.id })),
    ...(await deps.downloads().catch(() => [])).map((item) => ({ path: item.path, name: item.name, at: postedAtOf(item.videoId) || undefined })),
  ]
  return [...new Map(list.filter((item) => item.path).map((item) => [slashed(item.path), item])).values()]
}

/** 一轮最多读这么久的画面 */
const FRAMES_BUDGET_MS = 3 * 60_000
let warming = false
/** 后台慢慢备：查参考视频是谁发的；有没编号的参考时，把自家旧片的画面指纹一条一条读好 */
export async function warmSources(tasks: () => Promise<CreatokPublishTask[]>, budgetMs = FRAMES_BUDGET_MS) {
  if (warming) return
  warming = true
  try {
    const jobs = (await deps.jobs()).filter((job) => job.finalPath)
    const ids: string[] = []
    let nameless = false
    for (const job of jobs.sort((a, b) => b.createdAt - a.createdAt)) {
      const id = tiktokIdOf(job.sourceRef) || job.source?.videoId || await deps.trace(job.referencePath)
      if (!id) nameless = true
      else if (!job.source?.author) ids.push(id)
    }
    await deps.warmAuthors(ids)
    if (!nameless) return
    const until = Date.now() + budgetMs
    for (const video of await ownFootage(await tasks())) {
      if (Date.now() >= until) break
      if (broken.has(slashed(video.path)) || await deps.kept(video.path) || !(await deps.size(video.path))) continue
      await deps.frames(video.path).catch(() => broken.add(slashed(video.path)))
    }
  } finally {
    warming = false
  }
}

/** 一轮里任务会变（自己刚建的），别的只读一次。给了 until：先用存着的结果，要现读的到点就不等了（一条一条查，别同时查几条） */
export function createClipGuard(until?: number) {
  let rushed = false
  async function inTime<T>(run: () => Promise<T>): Promise<T | undefined> {
    if (!until) return await run()
    const left = until - Date.now()
    if (left > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), left) })
      try {
        const done = await Promise.race([run().then((value) => ({ value })), late])
        if (done) return done.value
      } finally { clearTimeout(timer) }
    }
    rushed = true
    return undefined
  }
  const framesOf = async (path: string) => (until ? await deps.kept(path) : undefined) ?? await inTime(() => deps.frames(path))
  const hashOf = async (path: string) => (until ? await keptHash(path) : undefined) ?? await inTime(() => deps.hash(path))

  let base: Promise<{ jobs: Map<string, ViralShootJob>; edges: Map<string, string[]> }> | undefined
  const load = () => (base ||= (async () => {
    const [jobs, links] = await Promise.all([deps.jobs(), deps.edges()])
    const edges = new Map<string, string[]>()
    const join = (from: string, to: string) => edges.set(from, [...(edges.get(from) || []), to])
    for (const edge of links) {
      if (!LINKED.has(edge.relation) || !isClip(edge.fromRef) || !isClip(edge.toRef)) continue
      join(rootOf(edge.fromRef), rootOf(edge.toRef)); join(rootOf(edge.toRef), rootOf(edge.fromRef))
    }
    return { jobs: new Map(jobs.map((job) => [`viral:${job.id}`, job])), edges }
  })())

  const sizes = new Map<string, Promise<number | undefined>>()
  const sizeOf = (path: string) => { const id = slashed(path); if (!sizes.has(id)) sizes.set(id, deps.size(path)); return sizes.get(id)! }

  const names = new Map<string, string>()
  let own: Promise<{ accounts: Record<string, string>; names: string[] }> | undefined
  let ownVideos: ReturnType<typeof ownFootage> | undefined

  /** 没有编号的本地视频：和自家发过的片比画面 */
  async function footageOf(path: string, tasks: CreatokPublishTask[], taskId?: string): Promise<Pick<ClipSource, 'footage' | 'missing' | 'own' | 'author' | 'postedAt'>> {
    const frames = (path ? await framesOf(path).catch(() => []) : undefined) || []
    // 指纹太少的比不出来
    if (!sameFootage(frames, frames)) return { footage: 'blind' }
    let wait = false
    let missing = 0
    // 刚发出去的几条当场读，不让排好的片子为了等它又退回来；欠得多的留给后台
    let spare = 5
    for (const video of await (ownVideos ||= ownFootage(tasks))) {
      if (video.taskId && video.taskId === taskId) continue
      let kept = await deps.kept(video.path)
      if (!kept && spare > 0 && !broken.has(slashed(video.path)) && await sizeOf(video.path)) {
        spare -= 1
        kept = await framesOf(video.path).catch(() => { broken.add(slashed(video.path)); return undefined })
      }
      if (kept) {
        if (sameFootage(frames, kept)) return { own: { uid: video.uid }, author: video.name, postedAt: video.at }
      } else if (broken.has(slashed(video.path)) || !(await sizeOf(video.path))) missing += 1
      else wait = true
    }
    return wait ? { footage: 'wait' } : { footage: 'clear', missing }
  }

  async function sourceOf(ref: string, tasks: CreatokPublishTask[], accounts: Array<{ uid: string; name: string }>, taskId?: string): Promise<ClipSource> {
    const { jobs } = await load()
    const job = jobs.get(ref)
    const nearCopy = job?.nearCopy
    // 图生视频、创意工坊、剧情创意的片子不是照着某条视频拍的
    if (!job && !ref.startsWith('viral:') && !ref.startsWith('clone:')) return { none: true }
    const known = await (own ||= deps.own())
    const uidOf = (name?: string) => (name ? accounts.find((item) => handleOf(item.name) === handleOf(name))?.uid || [...names, ...Object.entries(known.accounts)].find(([, value]) => handleOf(value) === handleOf(name))?.[0] : undefined)
    const id = tiktokIdOf(job?.sourceRef) || job?.source?.videoId || (job?.referencePath ? await inTime(() => deps.trace(job.referencePath)) : undefined)
    if (!id) {
      const found = await footageOf(job?.referencePath || '', tasks, taskId)
      return { ...found, ...(found.own ? { own: { uid: uidOf(found.author) || found.own.uid } } : {}), nearCopy }
    }
    const postedAt = postedAtOf(id) || undefined
    const mine = tasks.find((task) => task.tiktokVideoId === id && task.connectionUid)
    if (mine) return { id, own: { uid: uidOf(names.get(mine.connectionUid!)) || mine.connectionUid }, author: names.get(mine.connectionUid!) || mine.connectionName, postedAt, nearCopy }
    const found = await deps.author(id).catch((): VideoAuthor & { tried?: true } => ({}))
    const handle = found.handle || job?.source?.author
    const nickname = found.nickname || job?.source?.nickname
    // 昵称会重名，只在没有账号时才拿它认
    const uid = uidOf(handle || nickname)
    const isOwn = Boolean(uid || found.own || known.names.includes(handleOf(handle || nickname)))
    return { id, author: handle || (isOwn ? nickname : undefined), nickname, postedAt, nearCopy, ...(isOwn ? { own: { uid } } : {}),
      // 只知道是自家的、不知道哪个号，也等查到再定
      ...(!handle && !uid && !found.tried ? { pending: true as const } : {}) }
  }

  return {
    async facts(clip: GuardClipInput, all: CreatokPublishTask[], accounts: Array<{ uid: string; name: string }>): Promise<ClipFacts> {
      const { jobs, edges } = await load()
      rushed = false
      for (const task of all) if (task.connectionUid && task.connectionName) names.set(task.connectionUid, task.connectionName)
      for (const item of accounts) names.set(item.uid, item.name)
      const others = all.filter((task) => task.id !== clip.taskId && isTaken(task))
      const kinOf = (task: CreatokPublishTask): ClipKin => ({ uid: task.connectionUid!, name: names.get(task.connectionUid!), sent: isHanded(task), at: at(task) })
      const mine = keysOf(clip, edges, jobs)
      const at = (task: CreatokPublishTask) => Date.parse(task.scheduleAt || '') || task.updatedAt
      const [size, source] = await Promise.all([sizeOf(clip.path), sourceOf(clip.ref, all, accounts, clip.taskId)])
      const hash = size ? await hashOf(clip.path) : undefined
      const db = await store.read()
      const marked = hash && db.sent[hash] ? { at: db.sent[hash]!, ...db.sentBy[hash] } : undefined
      let twin: ClipFacts['twin'] = marked ? 'sent' : undefined
      const files: CreatokPublishTask[] = []
      const kin: ClipKin[] = []
      for (const task of others) {
        const path = task.sourceVideoPath
        const same = Boolean(size) && (slashed(path) === slashed(clip.path) || (Boolean(hash) && await sizeOf(path) === size && await hashOf(path).catch(() => '') === hash))
        if (same) files.push(task)
        if (same && twin !== 'sent') twin = isHanded(task) ? 'sent' : 'planned'
        const near = same || [...keysOf({ ref: task.sourceRef, path, productId: task.localProductId, task }, edges, jobs)].some((key) => mine.has(key))
        if (near) kin.push(kinOf(task))
      }
      // 来源对不上的再比画面：只看同一款最近发的，读过的存着
      if (!kin.length && size && clip.productId) {
        for (const task of others.filter((item) => item.localProductId === clip.productId).sort((a, b) => at(b) - at(a)).slice(0, 12)) {
          if (await sizeOf(task.sourceVideoPath) && sameFootage(await framesOf(clip.path).catch(() => []) || [], await framesOf(task.sourceVideoPath).catch(() => []) || [])) kin.push(kinOf(task))
        }
      }
      // 没交的草稿：你自己建的、过了时间没交的都不算发过；店长排着、到点会发的才算
      const history = clip.productId ? others.filter((task) => task.localProductId === clip.productId && (isHanded(task) || (task.createdBy === 'ai_producer' && at(task) > (clip.now ?? Date.now())))).map(kinOf) : []
      return { source, kin, history, twin, hash, files, marked, ...(rushed ? { rushed: true as const } : {}) }
    },
  }
}
export type ClipGuard = ReturnType<typeof createClipGuard>

/** 交出去了：记住这个文件，原文件删了以后也认得 */
export async function markFileSent(path: string, at: number, by?: SentBy) {
  const hash = await deps.hash(path).catch(() => undefined)
  if (hash) await store.mutate((db) => { db.sent[hash] = at; if (by) db.sentBy[hash] = by })
}
/** 人点了「照样发」：留一条记录 */
export async function recordRelease(release: Release) {
  await store.mutate((db) => { db.releases = [...db.releases, release].slice(-500) })
}
export const publishReleases = async () => (await store.read()).releases
