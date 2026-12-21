import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { PoolClip, PoolSource } from '../../../shared/mixPool'
import { extractJsonObjectText } from '../clone/aiResponse'
import { callVision, type VisionPart, type VisionTarget } from './tagger'

/**
 * 给图生视频分组：看起来是「同一个人、同一个地方、一次拍的」放一组。
 * 爆款都是一个人一次拍完的；十秒里换五六个人，一眼就假。
 * 每条视频取中间一帧，拼成带编号的大图一次问完，图少、便宜，也方便模型互相对照。
 */
const COLS = 4
const ROWS = 3
const CELL_W = 300
const CELL_H = 480
/** 一次最多分几条；再多就分批，不同批之间不合并 */
export const SCENE_BATCH = 60

const SYSTEM = 'You are a video continuity supervisor. You decide which shots could believably come from one single filming session. Reply with strict JSON only.'

function instruction(count: number) {
  return [
    `The contact sheets show ${count} numbered shots (1..${count}).`,
    'Group shots that an ordinary viewer would believe were filmed in ONE session: the same person, the same place, the same light.',
    'Compare what is visible: hair colour, length and style; skin tone; face shape; clothes; nail colour and length; background; colour temperature of the light.',
    'Rules:',
    '- Different hair colour or hairstyle, clearly different skin tone, different clothes, different nail polish, or a clearly different place (car vs. park vs. bathroom) = different groups.',
    '- A hand-only or box shot may join an ear shot only when the background and light match and nothing visible contradicts it.',
    '- Everyone wears the same jewelry: the jewelry itself is NOT a reason to group.',
    '- When unsure, keep them apart. Many shots will be alone in their group; that is expected.',
    `JSON: {"groups":[[1,5],[2],[3,4,9]]} using every number 1..${count} exactly once.`,
  ].join('\n')
}

/** 模型的分组 → 每条视频的组号；漏掉、重复或越界的编号各自单独一组 */
export function parseSceneGroups(content: string, count: number): number[] | null {
  let raw: any
  try {
    raw = JSON.parse(extractJsonObjectText(content))
  } catch {
    return null
  }
  if (!Array.isArray(raw?.groups)) return null
  const out = new Array<number>(count).fill(-1)
  raw.groups.forEach((group: unknown, g: number) => {
    for (const n of Array.isArray(group) ? group : []) {
      const i = Number(n) - 1
      if (Number.isInteger(i) && i >= 0 && i < count && out[i] === -1) out[i] = g
    }
  })
  let next = raw.groups.length
  return out.map((g) => (g === -1 ? next++ : g))
}

export async function contactSheets(frames: string[], outDir: string): Promise<string[]> {
  await mkdir(outDir, { recursive: true })
  const per = COLS * ROWS
  const sheets: string[] = []
  for (let s = 0; s * per < frames.length; s++) {
    const cells = frames.slice(s * per, (s + 1) * per)
    const layers = await Promise.all(
      cells.map(async (path, i) => {
        const label = Buffer.from(
          `<svg width="${CELL_W}" height="${CELL_H}"><rect width="64" height="44" fill="#000"/><text x="32" y="32" font-family="Arial" font-size="30" font-weight="700" fill="#fff" text-anchor="middle">${s * per + i + 1}</text></svg>`,
        )
        const input = await sharp(path).resize(CELL_W, CELL_H, { fit: 'cover' }).composite([{ input: label }]).jpeg().toBuffer()
        return { input, left: (i % COLS) * CELL_W, top: Math.floor(i / COLS) * CELL_H }
      }),
    )
    const out = join(outDir, `scene-sheet-${s + 1}.jpg`)
    await sharp({ create: { width: COLS * CELL_W, height: Math.ceil(cells.length / COLS) * CELL_H, channels: 3, background: '#000' } })
      .composite(layers)
      .jpeg({ quality: 86 })
      .toFile(out)
    sheets.push(out)
  }
  return sheets
}

/** 返回 sourceId → 组名；模型答不出来就抛错，由调用方决定怎么提示 */
export async function groupScenes(target: VisionTarget, sources: PoolSource[], clips: PoolClip[], workDir: string): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const shots = sources.flatMap((source) => {
    const frame = clips.find((c) => c.sourceId === source.id && existsSync(c.thumbnailPath))?.thumbnailPath
    return frame ? [{ source, frame }] : []
  })
  for (let i = 0; i < shots.length; i += SCENE_BATCH) {
    const batch = shots.slice(i, i + SCENE_BATCH)
    if (batch.length === 1) {
      result.set(batch[0]!.source.id, batch[0]!.source.id)
      continue
    }
    const sheets = await contactSheets(batch.map((x) => x.frame), workDir)
    const parts: VisionPart[] = [{ text: instruction(batch.length) }, ...sheets.map((imagePath) => ({ imagePath }))]
    const groups = parseSceneGroups(await callVision(target, SYSTEM, parts, 180_000), batch.length)
    if (!groups) throw new Error('看图模型没有返回可用的分组')
    // 组名用组里第一条视频的 id：重新分组时不会和别的组撞名
    const nameOf = new Map<number, string>()
    batch.forEach(({ source }, k) => {
      if (!nameOf.has(groups[k]!)) nameOf.set(groups[k]!, source.id)
      result.set(source.id, nameOf.get(groups[k]!)!)
    })
  }
  return result
}
