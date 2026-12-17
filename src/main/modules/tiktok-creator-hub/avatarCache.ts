import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'

/**
 * 达人头像本机缓存。
 * TikTok 给的头像地址带签名和过期时间（x-expires），大约一个月后就打不开了，列表里全变成破图。
 * 所以地址还有效时在后台下载一份存到本机，之后界面显示本机这份。
 * 只在返回给桌面界面时替换（withLocalAvatars），数据库和同步到云端的数据里仍是原地址，网页 / 手机不受影响。
 */
const MAX_PARALLEL = 4
const queue: Array<{ url: string; file: string }> = []
const queued = new Set<string>()
let running = 0
let known: Set<string> | null = null

const dir = () => join(getAppPaths().cacheDir, 'creator-avatars')

function cachedNames() {
  if (!known) {
    try { known = new Set(readdirSync(dir())) } catch { known = new Set() }
  }
  return known
}

/** 同一张头像每次签名不同，只按图片本身（去掉 p16 / p19 这类节点前缀的主机 + 路径）认 */
function fileNameOf(url: URL) {
  const host = url.hostname.replace(/^p\d+-/, '')
  return `${createHash('sha1').update(host + url.pathname).digest('hex').slice(0, 24)}.webp`
}

function expired(url: URL) {
  const expires = Number(url.searchParams.get('x-expires') || 0)
  return expires > 0 && expires * 1000 < Date.now()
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
        // 原图有的是 1080×1080，列表里只显示 30 多像素：缩成 96 的小图再存，一张几 KB
        const { default: sharp } = await import('sharp')
        const bytes = await sharp(raw).resize(96, 96, { fit: 'cover' }).webp({ quality: 80 }).toBuffer()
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

/** 有本机缓存就返回本机地址；没有且原地址还有效，就排队下载，这次先用原地址 */
export function localAvatar(value: string): string {
  if (!/^https?:\/\//i.test(value)) return value
  let url: URL
  try { url = new URL(value) } catch { return value }
  const name = fileNameOf(url)
  const file = join(dir(), name)
  if (cachedNames().has(name) && existsSync(file)) return `vg://file?path=${encodeURIComponent(file)}`
  if (!expired(url) && !queued.has(value)) {
    queued.add(value)
    queue.push({ url: value, file })
    void pump()
  }
  return value
}

const AVATAR_KEY = /avatar/i

/** 把返回给界面的数据里所有 avatar / creatorAvatar 字段换成本机缓存（原对象不改） */
export function withLocalAvatars<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => withLocalAvatars(item)) as T
  if (!value || typeof value !== 'object') return value
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    out[key] = typeof item === 'string' && AVATAR_KEY.test(key) ? localAvatar(item) : item && typeof item === 'object' ? withLocalAvatars(item) : item
  }
  return out as T
}
