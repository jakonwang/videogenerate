// 竞品达人：从「竞店分析」（FastMoss）已经抓到的数据里，拿给对手店铺带货的达人（只读本机文件，不发请求）
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import type { CreatorHubCompetitorCreator, CreatorHubCompetitorShop } from '../../../shared/creatorHubFind'

type Capture = { name?: string; data?: { list?: unknown[] } }
type Run = { id: string; createdAt?: number; updatedAt?: number; shops?: Array<{ sellerId?: string; name?: string }> }

const num = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/** 一份竞店抓取里的达人：店铺达人榜（author）和每个爆款的带货达人（product.author） */
export function creatorsFromCaptures(captures: Capture[]): CreatorHubCompetitorCreator[] {
  const found = new Map<string, CreatorHubCompetitorCreator>()
  for (const capture of captures || []) {
    if (capture?.name !== 'author' && capture?.name !== 'product.author') continue
    for (const raw of capture.data?.list || []) {
      const item = raw as Record<string, unknown>
      const handle = String(item?.unique_id || '').trim().replace(/^@/, '').toLowerCase()
      if (!/^[a-z0-9._]{2,24}$/.test(handle)) continue
      const sold = num(item.sold_count)
      const prev = found.get(handle)
      if (prev) { prev.sold = Math.max(prev.sold, sold); continue }
      found.set(handle, { handle, name: String(item.nickname || handle).trim().slice(0, 80), followers: num(item.follower_count), sold, avatar: item.avatar ? String(item.avatar) : undefined })
    }
  }
  return [...found.values()].sort((a, b) => b.sold - a.sold || b.followers - a.followers)
}

/** 每个分析过的竞品店铺 → 给它带货的达人（同一家店分析过几次，用最新一次） */
export async function listCompetitorCreators(): Promise<CreatorHubCompetitorShop[]> {
  const root = join(getAppPaths().dataDir, 'shop-battle')
  let runs: Run[] = []
  try { runs = JSON.parse(await readFile(join(root, 'runs.json'), 'utf8')) } catch { return [] }
  if (!Array.isArray(runs)) return []
  const shops = new Map<string, CreatorHubCompetitorShop>()
  const ordered = [...runs].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
  for (const run of ordered) {
    if (!run?.id || !/^[\w-]+$/.test(run.id)) continue
    const dir = join(root, 'captures', run.id)
    const files = await readdir(dir).catch(() => [] as string[])
    for (const file of files) {
      const match = /^(\d+)\.json$/.exec(file)
      if (!match || shops.has(match[1])) continue
      let captures: Capture[] = []
      try { captures = JSON.parse(await readFile(join(dir, file), 'utf8')) } catch { continue }
      const creators = creatorsFromCaptures(captures)
      if (!creators.length) continue
      const name = run.shops?.find((shop) => String(shop.sellerId) === match[1])?.name || match[1]
      shops.set(match[1], { sellerId: match[1], name: String(name).slice(0, 80), at: run.updatedAt || run.createdAt || 0, creators })
    }
  }
  return [...shops.values()]
}
