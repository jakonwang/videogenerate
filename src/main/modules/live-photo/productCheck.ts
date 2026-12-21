import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { ModelCredentials } from '../clone/types'
import { extractJsonObjectText } from '../clone/aiResponse'
import { callVision, resolveVisionTarget, type VisionPart } from '../mix-pool/tagger'
import type { LivePhotoReplacementRegion, LivePhotoStillCheck } from './types'

/**
 * 出图后、做视频前，拿每张候选图和真实照片（没有就用商品图）比款式。
 * 只提醒不拦：最后还是人挑，看图模型分不清哪张更好看，但能看出「多了一排钻」「蝴蝶结少一个圈」。
 */

/** 把握不到这么多就不提醒 */
const WARN_CONFIDENCE = 0.7

const SYSTEM = 'You are a strict jewelry QA inspector. You compare the jewelry design in product photos with generated photos of the same item. Reply with strict JSON only.'

function instruction(refs: number, count: number) {
  return [
    `Images 1-${refs} are the REAL product. The next ${count} images are CANDIDATES 1..${count}, cropped around the jewelry.`,
    'Work in this order. First list the product part by part in "product_parts": the motif, every section of the hoop / band / chain above AND below the motif, the back, the pendant; for each say its shape and surface (plain polished, rope or milgrain texture, openwork, row of round stones, row of square stones...).',
    'Then for each candidate write in "parts" what you actually SEE in those same sections, before you decide. Look closely at the lower band and the small sections, where generated images usually invent a row of stones or lose the texture.',
    'Then decide if it is the same design: outline, motif shape and number of loops / petals / points, which parts are plain metal and which have stones, stone colour, hoop, chain or band form, metal colour.',
    'A different viewing angle, hidden parts, one piece instead of a pair, lighting, reflections and small blur are fine. Do not judge beauty or size.',
    'same=false only when you can name a concrete part that changed, appeared or disappeared.',
    `JSON: {"product_parts":"...","items":[{"n":1,"parts":"...","same":true,"confidence":0.0,"reason":"一句简体中文，说哪里不一样；一样就写 一致"}]} with one entry for each of the ${count} candidates.`,
  ].join('\n')
}

export function parseStillChecks(content: string, count: number): Array<LivePhotoStillCheck | undefined> {
  const out = new Array<LivePhotoStillCheck | undefined>(count).fill(undefined)
  let raw: any
  try {
    raw = JSON.parse(extractJsonObjectText(content))
  } catch {
    return out
  }
  for (const entry of Array.isArray(raw?.items) ? raw.items : []) {
    const i = Number(entry?.n) - 1
    if (!Number.isInteger(i) || i < 0 || i >= count || typeof entry?.same !== 'boolean') continue
    const confidence = Math.max(0, Math.min(1, Number(entry.confidence) || 0))
    out[i] = { same: entry.same || confidence < WARN_CONFIDENCE, reason: String(entry.reason ?? '').trim().slice(0, 80) }
  }
  return out
}

export async function checkStillsAgainstProduct(input: {
  credentials: ModelCredentials
  productPaths: string[]
  stillPaths: string[]
  region: Pick<LivePhotoReplacementRegion, 'x' | 'y' | 'width' | 'height'>
  workDir: string
}): Promise<Array<LivePhotoStillCheck | undefined>> {
  const target = resolveVisionTarget(input.credentials)
  const products = input.productPaths.filter((path) => path && existsSync(path)).slice(0, 3)
  if (!target || !products.length || !input.stillPaths.length) return []
  await mkdir(input.workDir, { recursive: true })
  const stamp = Date.now()
  const refs = await Promise.all(products.map(async (path, i) => {
    const out = join(input.workDir, `check-${stamp}-ref${i + 1}.jpg`)
    await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toFile(out)
    return out
  }))
  const crops = await Promise.all(input.stillPaths.map(async (path, i) => {
    const meta = await sharp(path).metadata()
    const W = Number(meta.width)
    const H = Number(meta.height)
    const side = Math.round(Math.min(W, H, Math.max(input.region.width * W, input.region.height * H) * 1.7))
    const left = Math.round(Math.min(W - side, Math.max(0, (input.region.x + input.region.width / 2) * W - side / 2)))
    const top = Math.round(Math.min(H - side, Math.max(0, (input.region.y + input.region.height / 2) * H - side / 2)))
    const out = join(input.workDir, `check-${stamp}-c${i + 1}.jpg`)
    await sharp(path).extract({ left, top, width: side, height: side }).resize(768, 768).jpeg({ quality: 90 }).toFile(out)
    return out
  }))
  const parts: VisionPart[] = [
    { text: instruction(refs.length, crops.length) },
    { text: 'REAL PRODUCT:' },
    ...refs.map((imagePath) => ({ imagePath })),
    ...crops.flatMap((imagePath, i) => [{ text: `CANDIDATE ${i + 1}:` }, { imagePath }]),
  ]
  return parseStillChecks(await callVision(target, SYSTEM, parts, 90_000), crops.length)
}
