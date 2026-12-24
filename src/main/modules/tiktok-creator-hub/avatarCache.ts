import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'

/**
 * 达人头像 / 视频封面本机缓存。
 * TikTok 给的地址带签名和过期时间（x-expires）：头像大约一个月、视频封面大约 1 天后就打不开了，列表里全变成破图。
 * 所以地址还有效时在后台下载一份存到本机，之后界面显示本机这份。
 * 只在返回给桌面界面时替换（withLocalAvatars），数据库和同步到云端的数据里仍是原地址，网页 / 手机不受影响。
 */
const MAX_PARALLEL = 4
type Kind = 'avatar' | 'cover'
/** 存的尺寸：头像列表里只显示 30 多像素；封面是 3:4 的小缩略图 */
const SIZE: Record<Kind, { width: number; height: number }> = { avatar: { width: 96, height: 96 }, cover: { width: 120, height: 160 } }
const queue: Array<{ url: string; file: string; kind: Kind }> = []
const queued = new Set<string>()
let running = 0
let known: Set<string> | null = null
let knownAt = 0
/** 每分钟重新看一眼文件夹（缓存被清掉也能发现），不用每张图都去查一次硬盘 */
const KNOWN_MS = 60_000
/** 原地址 → 文件名、过期时间：几千张头像每次刷新都重算会卡 */
const parsed = new Map<string, { name: string; expires: number } | null>()

const dir = () => join(getAppPaths().cacheDir, 'creator-avatars')

function cachedNames() {
  if (!known || Date.now() - knownAt > KNOWN_MS) {
    knownAt = Date.now()
    try { known = new Set(readdirSync(dir())) } catch { known = new Set() }
  }
  return known
}

/** 同一张头像每次签名不同，只按图片本身（去掉 p16 / p19 这类节点前缀的主机 + 路径）认 */
function fileNameOf(url: URL, kind: Kind = 'avatar') {
  const host = url.hostname.replace(/^p\d+-/, '')
  return `${kind === 'cover' ? 'c-' : ''}${createHash('sha1').update(host + url.pathname).digest('hex').slice(0, 24)}.webp`
}

function parseImage(value: string, kind: Kind) {
  const key = `${kind}:${value}`
  let hit = parsed.get(key)
  if (hit === undefined) {
    try {
      const url = new URL(value)
      hit = { name: fileNameOf(url, kind), expires: Number(url.searchParams.get('x-expires') || 0) * 1000 }
    } catch { hit = null }
    if (parsed.size > 20_000) parsed.clear()
    parsed.set(key, hit)
  }
  return hit
}

async function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const job = queue.shift()!
    running += 1
    void (async () => {
      try {
        const response = await fetch(job.url, { signal: AbortSignal.timeout(15_000) })
        const type = response.headers.get('content-type') || ''
        if (!response.ok || !type.startsWith('image/')) return
        const raw = Buffer.from(await response.arrayBuffer())
        if (raw.length < 100) return
        // 原图有的是 1080×1080，列表里只显示很小：缩成小图再存，一张几 KB
        const { default: sharp } = await import('sharp')
        const bytes = await sharp(raw).resize(SIZE[job.kind].width, SIZE[job.kind].height, { fit: 'cover' }).webp({ quality: 80 }).toBuffer()
        await mkdir(dir(), { recursive: true })
        const temp = `${job.file}.part`
        await writeFile(temp, bytes)
        await rename(temp, job.file)
        cachedNames().add(job.file.slice(dir().length + 1))
      } catch {
        // 下载失败就算了：界面上还是原地址，打不开会显示名字首字母
      } finally {
        running -= 1
        queued.delete(job.url)
        void pump()
      }
    })()
  }
}

/**
 * 有本机缓存就返回本机地址；没有且原地址还有效，就排队下载，这次先用原地址。
 * 已经过期又没存下来的返回空：反正打不开，界面直接显示占位，不会先空着再闪一下。
 */
export function localAvatar(value: string, kind: Kind = 'avatar'): string {
  if (!/^https?:\/\//i.test(value)) return value
  const image = parseImage(value, kind)
  if (!image) return value
  const file = join(dir(), image.name)
  if (cachedNames().has(image.name)) return `vg://file?path=${encodeURIComponent(file)}`
  if (image.expires > 0 && image.expires < Date.now()) return ''
  if (wantedOnly) { wantedOnly.add(value); return value }
  if (!queued.has(value)) {
    queued.add(value)
    queue.push({ url: value, file, kind })
    void pump()
  }
  return value
}

/** 已经下载到本机的封面文件；没有就是 undefined（不会触发下载） */
export function cachedCoverFile(value: string | undefined): string | undefined {
  try {
    const name = fileNameOf(new URL(String(value || '')), 'cover')
    return cachedNames().has(name) ? join(dir(), name) : undefined
  } catch {
    return undefined
  }
}

/** 后台线程里不下载，只记下要哪些，交回主线程排队 */
let wantedOnly: Set<string> | null = null
export function collectWantedAvatars() { wantedOnly = new Set() }
export function takeWantedAvatars() { const urls = [...(wantedOnly || [])]; wantedOnly?.clear(); return urls }

const AVATAR_KEY = /avatar/i
const COVER_KEY = /^cover$/

/** 视频同步完就把封面排队下载（封面地址约 1 天就过期，等用户打开列表时可能已经打不开了） */
export function prefetchCovers(covers: Array<string | undefined>) {
  for (const cover of covers) if (cover) localAvatar(cover, 'cover')
}

/** 把返回给界面的数据里所有 avatar / creatorAvatar / cover 字段换成本机缓存（原对象不改） */
export function withLocalAvatars<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withLocalAvatars(item)) as T
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = typeof item === 'string' && AVATAR_KEY.test(key) ? localAvatar(item) : typeof item === 'string' && COVER_KEY.test(key) ? localAvatar(item, 'cover') : item && typeof item === 'object' ? withLocalAvatars(item) : item
  }
  return out as T
}
