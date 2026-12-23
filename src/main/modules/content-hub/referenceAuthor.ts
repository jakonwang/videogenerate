/**
 * 参考视频是谁发的、是不是自家的号。
 * 建任务时只查本机；没有作者的在后台一条一条去看公开网页，查到的存下来，没查到的隔天再试。不用 AI，不花钱。
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { tiktokIdOf } from '../../../shared/dailyProduction'
import type { ViralReferenceSource } from '../../../shared/viralShoot'
import { createJsonStore } from './stores'
import { fetchVideoPage, videoPageAuthor } from './videoPage'

/** own：投放后台里这条就是自家号的 */
export type VideoAuthor = { handle?: string; nickname?: string; own?: true }
type Known = VideoAuthor & { at: number; /** 去网页看过没看到，过了这个时间再试 */ retryAt?: number }
type Db = { schemaVersion: 1; videos: Record<string, Known>; /** 连过的号 */ accounts: Record<string, string>; /** 投放、达人中心里认出来的自家号 */ own: string[]; ownAt: number }
const store = createJsonStore<Db>('reference-authors.json', () => ({ schemaVersion: 1, videos: {}, accounts: {}, own: [], ownAt: 0 }), (db) => ({
  schemaVersion: 1,
  videos: db?.videos && typeof db.videos === 'object' ? db.videos : {},
  accounts: db?.accounts && typeof db.accounts === 'object' ? db.accounts : {},
  own: Array.isArray(db?.own) ? db.own : [],
  ownAt: Number(db?.ownAt) || 0,
}))

const DAY = 86_400_000
/** 自家号名单多久更新一次 */
const OWN_FRESH_MS = 6 * 3_600_000
/** 一轮最多看几个网页，两个之间歇多久 */
const PAGES_PER_ROUND = 4
const PAGE_GAP_MS = 20_000
const USER_ID = 'desktop-local'

export const cleanHandle = (value?: string) => String(value || '').trim().replace(/^@/, '').toLowerCase()
/** 链接里的账号；软件自己拼链接时随便写的不算 */
export function handleInUrl(url?: string) {
  const handle = cleanHandle(/tiktok\.com\/@([\w.-]+)\/video\//i.exec(url || '')?.[1])
  return ['', 'x', '_', 'tiktok'].includes(handle) ? undefined : handle
}

type Local = { own: string[]; videos: Array<VideoAuthor & { id: string }> }
type Item = { videoId: string; platform: string; shareUrl: string; author?: string; authorHandle?: string; localVideoPath?: string }
type Deps = {
  now: () => number
  items: () => Promise<Item[]>
  /** 投放和达人中心里认得出的 */
  local: (ids: string[]) => Promise<Local>
  connections: () => Promise<Array<{ uid: string; name: string }>>
  page: (videoId: string) => Promise<string>
  wait: (ms: number) => Promise<unknown>
}
const defaults: Deps = {
  now: () => Date.now(),
  items: async () => (await import('../video-parser-download/repo')).videoParserDownloadRepo.listItems(USER_ID),
  local: async (ids) => {
    const { creatokPublisherRepo } = await import('../tiktok-publisher/repo')
    const posted = (await creatokPublisherRepo.list()).flatMap((task) => (task.tiktokVideoId ? [task.tiktokVideoId] : []))
    return (await import('../tiktok-gmv-max/workerClient')).gmvMaxWorkerClient.call<Local>('manager:videoAuthors', [{ ids, posted }])
  },
  connections: async () => (await import('../tiktok-publisher/service')).creatokPublisherService.connections(),
  page: fetchVideoPage,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}
let deps = defaults
export function setReferenceAuthorTestDependencies(next: Partial<Deps> | null) { deps = next ? { ...defaults, ...next } : defaults; store.resetCache() }

const hashOf = (path: string) => new Promise<string>((resolve, reject) => {
  const hash = createHash('sha256')
  createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')))
})
const authorOfItem = (item: Item): VideoAuthor => ({ handle: cleanHandle(item.authorHandle) || handleInUrl(item.shareUrl), nickname: item.author || undefined })

/** 这个文件是不是「视频解析下载」下来的：先认位置，再认内容（建任务时会另存一份） */
async function downloadOf(path: string): Promise<Item | undefined> {
  const items = (await deps.items()).filter((item) => item.localVideoPath)
  const slashed = (value: string) => value.replace(/\\/g, '/').toLowerCase()
  const same = items.find((item) => slashed(item.localVideoPath!) === slashed(path))
  if (same) return same
  const size = (await stat(path)).size
  let hash = ''
  for (const item of items) {
    if ((await stat(item.localVideoPath!).catch(() => null))?.size !== size) continue
    hash ||= await hashOf(path)
    if (await hashOf(item.localVideoPath!) === hash) return item
  }
  return undefined
}

/** 建任务时记下参考视频的编号和作者：只查本机，查不到就空着，后台再补 */
export async function sourceOfReference(input: { path?: string; sourceRef?: string }): Promise<ViralReferenceSource | undefined> {
  try {
    const listed = tiktokIdOf(input.sourceRef)
    const item = !listed && input.path ? await downloadOf(input.path) : undefined
    const videoId = listed || (item?.platform === 'tiktok' ? tiktokIdOf(item.videoId) : undefined)
    if (!videoId) return undefined
    const { handle, nickname } = await authorOf(videoId)
    return { videoId, ...(handle ? { author: handle } : {}), ...(nickname ? { nickname } : {}) }
  } catch {
    return undefined
  }
}

/** 本机知道的；tried 是去网页看过、没看到 */
export async function authorOf(videoId: string): Promise<VideoAuthor & { tried?: true }> {
  const known = (await store.read()).videos[videoId]
  const item = known?.handle ? undefined : (await deps.items().catch(() => [])).find((entry) => entry.videoId === videoId)
  const from: VideoAuthor = item ? authorOfItem(item) : {}
  const handle = known?.handle || from.handle
  const nickname = known?.nickname || from.nickname
  return { ...(handle ? { handle } : {}), ...(nickname ? { nickname } : {}), ...(known?.own ? { own: true as const } : {}), ...(known?.retryAt ? { tried: true as const } : {}) }
}

/** 连过的号、认出来的自家号 */
export async function ownAccounts(): Promise<{ accounts: Record<string, string>; names: string[] }> {
  const db = await store.read()
  return { accounts: db.accounts, names: [...new Set([...Object.values(db.accounts), ...db.own].map(cleanHandle).filter(Boolean))] }
}

/** 别处顺手读到的作者也存下来 */
export async function rememberAuthor(videoId: string, author: VideoAuthor | null) {
  if (author?.handle) await store.mutate((db) => { db.videos[videoId] = { ...db.videos[videoId], ...author, at: deps.now(), retryAt: undefined } })
}

let running = false
/** 后台慢慢补：先更新自家号名单，再给没有作者的去看网页。返回这一轮新查到几条 */
export async function warmAuthors(ids: string[]): Promise<number> {
  if (running) return 0
  running = true
  try {
    const list = [...new Set(ids)]
    const before = await store.read()
    if (deps.now() - before.ownAt >= OWN_FRESH_MS || list.some((id) => !before.videos[id])) {
      const [local, connected] = await Promise.all([
        deps.local(list).catch((error) => { console.warn('[reference-author] 投放和达人数据没读到', error?.message || error); return null }),
        deps.connections().catch(() => []),
      ])
      await store.mutate((db) => {
        // 断开、换过授权的号也一直留着
        for (const item of connected) if (item.uid && item.name) db.accounts[item.uid] = item.name
        if (!local) return
        db.own = [...new Set([...db.own, ...local.own.map(cleanHandle)])].filter(Boolean)
        db.ownAt = deps.now()
        for (const { id, ...author } of local.videos) db.videos[id] = { ...db.videos[id], ...author, at: deps.now() }
      })
    }
    let found = 0
    let read = 0
    for (const id of list) {
      if (read >= PAGES_PER_ROUND) break
      const known = (await store.read()).videos[id]
      if (known?.retryAt && known.retryAt > deps.now()) continue
      if ((await authorOf(id)).handle) continue
      if (read) await deps.wait(PAGE_GAP_MS)
      read += 1
      const author = await deps.page(id).then((html) => videoPageAuthor(html, id)).catch(() => null)
      if (author) { await rememberAuthor(id, author); found += 1 }
      else await store.mutate((db) => { db.videos[id] = { ...db.videos[id], at: deps.now(), retryAt: deps.now() + DAY } })
    }
    return found
  } finally {
    running = false
  }
}

/** 自家号发过、本机下载过的视频文件 */
export async function ownDownloads(): Promise<Array<{ path: string; name: string; videoId: string }>> {
  const [items, own] = await Promise.all([deps.items().catch(() => []), ownAccounts()])
  const videos = (await store.read()).videos
  return items.flatMap((item) => {
    if (!item.localVideoPath || item.platform !== 'tiktok' || !tiktokIdOf(item.videoId)) return []
    const author = { ...authorOfItem(item), ...videos[item.videoId] }
    const name = author.handle || author.nickname || ''
    return author.own || own.names.includes(cleanHandle(name)) ? [{ path: item.localVideoPath, name, videoId: item.videoId }] : []
  })
}
