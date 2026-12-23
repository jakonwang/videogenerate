/**
 * 当地爆款正在用的音乐：我们照着拍的参考视频都是当地真在出单的爆款，直接看它们配的是哪首、有多少播放。
 * （TikTok 官方热门榜要发布平台的付费套餐，没有就用不了。）
 */
import { tiktokIdOf } from '../../../shared/dailyProduction'
import type { ViralShootJob } from '../../../shared/viralShoot'
import type { CreatokMusic } from '../tiktok-publisher/types'
import { rememberAuthor } from './referenceAuthor'
import { createJsonStore } from './stores'
import { fetchVideoPage, videoPageAuthor, videoPageItem } from './videoPage'

export type HitMusic = { musicId: string; title: string; plays: number }
type Known = HitMusic & { region: string; at: number; /** 借用的音乐，而且没有人说话 */ music: boolean }
/** 在发布账号的音乐库里查过的：有就存下来，没有的过几天再看，没查成的过 20 分钟再查 */
type Song = { at: number; music?: CreatokMusic; retryAt?: number; error?: string }
type Db = { schemaVersion: 1; videos: Record<string, Known>; library: Record<string, Song> }
const table = <T>(value: Record<string, T> | undefined) => (value && typeof value === 'object' ? value : {})
const store = createJsonStore<Db>('hit-music.json', () => ({ schemaVersion: 1, videos: {}, library: {} }), (db) => ({ schemaVersion: 1, videos: table(db?.videos), library: table(db?.library) }))

const DAY = 24 * 3_600_000
/** 播放量隔几天重新看一次 */
const FRESH_MS = 3 * DAY
/** 播放不到这么多的不算热门 */
export const HOT_PLAYS = 100_000
/** 最多看多少条爆款 */
const MAX_VIDEOS = 60
const SONG_FRESH_MS = 7 * DAY
const RETRY_MS = 20 * 60_000
/** 手上备够这么多首就不再主动去查 */
const ENOUGH = 12

type Deps = {
  now: () => number
  jobs: () => Promise<Array<Pick<ViralShootJob, 'id' | 'sourceRef' | 'createdAt'>>>
  /** 店里出单多的带货视频 */
  sellers: () => Promise<string[]>
  page: (creativeId: string) => Promise<string>
  /** 音乐链接在这个号的音乐库里对应哪首 */
  resolve: (link: string, uid: string) => Promise<CreatokMusic[]>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  jobs: async () => (await import('../viral-shoot/service')).viralShootService.list(),
  sellers: async () => (await import('../ai-manager/dailyProduction')).dailyProduction.bestSellers(),
  page: fetchVideoPage,
  resolve: async (link, uid) => (await import('../tiktok-publisher/service')).creatokPublisherService.music(link, uid),
}
let deps = defaultDeps
export function setHitMusicTestDependencies(next: Partial<Deps> | null) { deps = next ? { ...defaultDeps, ...next } : defaultDeps }

/**
 * 从 TikTok 视频网页里读它配的音乐、播放量、在哪个国家发的。
 * TikTok 会听每条视频，有人说话就自动配字幕；没有字幕、声音又是借用别人的，才是能拿来配的音乐。
 */
export function readVideoPage(html: string): Omit<Known, 'at'> | null {
  try {
    const item = videoPageItem(html)
    const musicId = String(item?.music?.id || '')
    if (!/^\d{8,25}$/.test(musicId)) return null
    const talks = Boolean(item.video?.subtitleInfos?.length || item.video?.claInfo?.captionInfos?.length)
    return { musicId, title: String(item.music.title || ''), plays: Number(item.stats?.playCount) || 0, region: String(item.locationCreated || ''), music: !talks && item.music.authorName !== item.author?.nickname }
  } catch {
    return null
  }
}

async function videoOf(creativeId: string): Promise<Known | null> {
  const known = (await store.read()).videos[creativeId]
  if (known && known.music !== undefined && deps.now() - known.at < FRESH_MS) return known
  const page = await deps.page(creativeId).then(async (html) => {
    await rememberAuthor(creativeId, videoPageAuthor(html, creativeId)).catch(() => undefined)
    return readVideoPage(html)
  }).catch(() => null)
  if (!page) return known || null
  const next: Known = { ...page, at: deps.now() }
  await store.mutate((db) => { db.videos[creativeId] = next })
  return next
}

const musicLink = (musicId: string) => `https://www.tiktok.com/music/original-sound-${musicId}`

export const hitMusic = {
  /** 当地爆款的音乐：这条片子照着拍的那条排最前，其他按播放量排；同一首只留一次 */
  async list(market: string, ref = ''): Promise<HitMusic[]> {
    const jobs = (await deps.jobs()).filter((job) => tiktokIdOf(job.sourceRef)).sort((a, b) => b.createdAt - a.createdAt)
    const idOf = (job: { sourceRef?: string }) => tiktokIdOf(job.sourceRef)!
    const own = jobs.find((job) => `viral:${job.id}` === ref)
    const ids = [...new Set([...(own ? [idOf(own)] : []), ...jobs.slice(0, 20).map(idOf), ...await deps.sellers().catch(() => [])])].slice(0, MAX_VIDEOS)
    const waiting = [...ids]
    const found: Array<Known & { own: boolean }> = []
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let id = waiting.shift(); id; id = waiting.shift()) {
        const video = await videoOf(id)
        if (video && video.music && video.region === market && video.plays >= HOT_PLAYS) found.push({ ...video, own: Boolean(own) && id === ids[0] })
      }
    }))
    found.sort((a, b) => Number(b.own) - Number(a.own) || b.plays - a.plays)
    const seen = new Set<string>()
    return found.filter((item) => !seen.has(item.musicId) && seen.add(item.musicId)).map(({ musicId, title, plays }) => ({ musicId, title, plays }))
  },

  /** 只看以前查过的，不去查。没查过、该重查了返回 null */
  async known(musicId: string): Promise<Song | null> {
    const song = (await store.read()).library[musicId]
    if (!song) return null
    return song.retryAt ? (deps.now() < song.retryAt ? song : null) : deps.now() - song.at < SONG_FRESH_MS ? song : null
  },

  /** 音乐库里有没有这首。later = 这会儿没查成，不是没有 */
  async song(musicId: string, uid: string): Promise<{ music?: CreatokMusic; later?: boolean }> {
    const before = await this.known(musicId)
    if (before) return before.retryAt ? { later: true } : { music: before.music }
    const next: Song = { at: deps.now() }
    try {
      next.music = (await deps.resolve(musicLink(musicId), uid)).find((item) => String(item.id) === musicId && item.play_url)
    } catch (error) {
      next.error = String((error as Error)?.message || error).slice(0, 200)
      console.warn('[hit-music] 这首没查成，过会儿再试', musicId, next.error)
      next.retryAt = deps.now() + RETRY_MS
    }
    await store.mutate((db) => { db.library[musicId] = next })
    return next.retryAt ? { later: true } : { music: next.music }
  },

  /** 平时先备着：一次只查两首，连着查平台会不让查 */
  async warm(market: string, uid: string, tries = 2) {
    const ready: CreatokMusic[] = []
    let later = 0
    for (const hit of await this.list(market)) {
      if (ready.length >= ENOUGH) break
      const asked = !(await this.known(hit.musicId))
      if (asked && tries <= 0) continue
      if (asked) tries -= 1
      const song = await this.song(hit.musicId, uid)
      if (song.music) ready.push(song.music)
      if (song.later) later += 1
    }
    return { ready, later }
  },
}
