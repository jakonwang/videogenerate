import { stat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloneProductType, CloneQualityMode } from './types'
import { normalizeCloneProductType } from './productCategory'

export function mimeForImage(filePath: string) {
  const lower = String(filePath || '').trim().toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

export async function imageDataUrl(filePath: string) {
  const buf = await readFile(filePath)
  return `data:${mimeForImage(filePath)};base64,${buf.toString('base64')}`
}

export function now() {
  return Date.now()
}

export async function fileExists(filePath: string) {
  try {
    await stat(filePath)
    return true
  } catch {
    return false
  }
}

export async function ensureUniqueExportPath(outputDir: string, preferredName: string) {
  const safeName = String(preferredName || 'final.mp4').trim() || 'final.mp4'
  const extIndex = safeName.lastIndexOf('.')
  const baseName = extIndex > 0 ? safeName.slice(0, extIndex) : safeName
  const extName = extIndex > 0 ? safeName.slice(extIndex) : ''
  let candidate = join(outputDir, safeName)
  let cursor = 1
  while (await fileExists(candidate)) {
    candidate = join(outputDir, `${baseName}_${String(cursor).padStart(2, '0')}${extName}`)
    cursor += 1
  }
  return candidate
}

export function trimText(value: unknown) {
  return String(value ?? '').trim()
}

export function snippetText(value: unknown, limit = 320) {
  return trimText(value).slice(0, limit)
}

export function uniqueTags(values: Array<string | undefined>) {
  return Array.from(new Set(values.map((item) => String(item || '').trim()).filter(Boolean)))
}

export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const size = Math.max(1, Math.min(items.length || 1, Math.floor(Number(concurrency) || 1)))
  const results = new Array<R>(items.length)
  let cursor = 0
  const runWorker = async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: size }, () => runWorker()))
  return results
}

export function chunkArray<T>(items: T[], size: number) {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export function isImageFilePath(filePath: string) {
  return /\.(png|jpe?g|webp|bmp)$/i.test(String(filePath || '').trim())
}

export function containsCjkText(value: unknown) {
  return /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(String(value || ''))
}

export function normalizeProductType(v?: string): CloneProductType {
  return normalizeCloneProductType(v)
}

export function normalizeQualityMode(v?: string): CloneQualityMode {
  if (v === 'fast' || v === 'standard') return v
  return 'high'
}
