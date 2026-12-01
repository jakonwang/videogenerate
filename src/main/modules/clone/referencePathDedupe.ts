import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'

const contentKeyCache = new Map<string, { size: number; mtimeMs: number; key: string }>()

/** 同一个文件内容的标识（大小 + 哈希）；文件读不到就退回路径本身。按大小和修改时间缓存。 */
function contentKey(filePath: string) {
  try {
    const stat = statSync(filePath)
    if (!stat.isFile()) return `path:${filePath}`
    const cached = contentKeyCache.get(filePath)
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.key
    const key = `file:${stat.size}:${createHash('sha1').update(readFileSync(filePath)).digest('hex')}`
    contentKeyCache.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, key })
    return key
  } catch {
    return `path:${filePath}`
  }
}

/**
 * 合并参考图路径并去重：路径相同的去掉，内容相同的也去掉（保留先出现的那个）。
 * 项目保存时商品图会被复制进托管目录、路径换成副本，而商品快照或分镜里可能还留着原路径——
 * 只按路径去重会把同一张图当成两张发给模型。
 */
export function dedupeReferencePaths(paths: Array<string | undefined | null>): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of paths) {
    const filePath = String(raw || '').trim()
    if (!filePath) continue
    const pathKey = `path:${filePath}`
    if (seen.has(pathKey)) continue
    seen.add(pathKey)
    const key = contentKey(filePath)
    if (key !== pathKey) {
      if (seen.has(key)) continue
      seen.add(key)
    }
    result.push(filePath)
  }
  return result
}
