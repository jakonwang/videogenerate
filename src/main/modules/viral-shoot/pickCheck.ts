/**
 * 挑图第二关：把真货和新图裁成一样大，逐部位比哪里不一样。
 * 只看图、不出图；没答上来不算合格。提示词和解析在 shared/viralPick.ts。
 */
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { callVision, type VisionPart, type VisionTarget } from '../mix-pool/tagger'
import { parseLooseJson } from '../../../shared/looseJson'
import type { ViralKind } from '../../../shared/viralKinds'
import { parsePickConfirm, parsePickPieces, parsePickTable, pickClaims, pickComparePrompt, pickConfirmPrompt, pickCrop, nearestPiece, pickBlind, pickCutOff, pickLocatePrompt, pickSawNone, type PickPiece, type PickTable } from '../../../shared/viralPick'

const SYSTEM = 'You compare enlarged jewelry photos part by part and report only what is visible. Reply with JSON only.'
const SIDE = 1000
const TIMEOUT_MS = 150_000

export type PickAsk = (prompt: string, imagePaths: string[]) => Promise<unknown>
export type PickResult = {
  /** true 合格；false 有毛病；null 没答上来，不能当合格 */
  ok: boolean | null
  /** 核过、确实不一样的几处 */
  faults: string[]
  /** 说过不一样、核下来是角度、反光，或者买家看不出来的小出入 */
  dropped: string[]
  /** 答了，但图里的首饰看不清、找不到：再问也一样，要重画。和没回（ok 是 null）分开 */
  blind?: true
  tables: PickTable[]
}

/** 问不到、答得不是 JSON 都返回 null，再问一次 */
export const visionAsk = (target: VisionTarget, call: typeof callVision = callVision): PickAsk => async (prompt, imagePaths) => {
  const parts: VisionPart[] = [{ text: prompt }, ...imagePaths.map((imagePath) => ({ imagePath }))]
  const raw = await call(target, SYSTEM, parts, TIMEOUT_MS).catch(() => '')
  try {
    return parseLooseJson(raw)
  } catch {
    return null
  }
}

const twice = async <T>(ask: () => Promise<T | null>) => (await ask()) ?? (await ask())

async function flat(path: string) {
  return sharp(await readFile(path)).rotate().flatten({ background: '#cdcdcd' }).png().toBuffer()
}

/** 找首饰在哪，框小的再凑近框一次（整张图上框小首饰常偏一截）。问两遍都说没看到返回空；没答上来返回 null */
export async function locatePieces(ask: PickAsk, imagePath: string, kind: ViralKind, workDir: string, name: string): Promise<PickPiece[] | null> {
  await mkdir(workDir, { recursive: true })
  const image = await flat(imagePath)
  const { width = 1, height = 1 } = await sharp(image).metadata()
  const find = async (view: string): Promise<PickPiece[] | null> => {
    let none = 0
    for (let i = 0; i < 2; i += 1) {
      const raw = await ask(pickLocatePrompt(kind), [view])
      const found = parsePickPieces(raw)
      if (found.length) return found
      none += Number(pickSawNone(raw))
    }
    return none === 2 ? [] : null
  }
  const view = join(workDir, `${name}.view.jpg`)
  await sharp(image).resize(900, 900, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(view)
  const found = await find(view)
  if (!found) return null
  return Promise.all(found.slice(0, 2).map(async (piece, i) => {
    const area = pickCrop(piece.box, width, height, 3)
    if (area.width > Math.min(width, height) * 0.9) return piece
    const near = join(workDir, `${name}.near${i}.jpg`)
    await sharp(image).extract(area).resize(900, 900, { kernel: 'lanczos3' }).jpeg({ quality: 88 }).toFile(near)
    return nearestPiece((await find(near)) ?? [], piece, area, width, height)
  }))
}

/** 裁成一样大的正方形 */
export async function cropPiece(imagePath: string, piece: PickPiece, kind: ViralKind, out: string, wider = 1) {
  const image = await flat(imagePath)
  const { width = 1, height = 1 } = await sharp(image).metadata()
  await sharp(image).extract(pickCrop(piece.box, width, height, (kind === 'earring' && piece.worn ? 1.5 : 1.25) * wider)).resize(SIDE, SIDE, { kernel: 'lanczos3' }).sharpen().jpeg({ quality: 93 }).toFile(out)
  return out
}

export type PickInput = { realPath: string; imagePath: string; kind: ViralKind; workDir: string; ask: PickAsk; /** 核对用另一个模型；不给就同一个 */ confirm?: PickAsk; /** 已经知道在哪就不用再找 */ realPieces?: PickPiece[]; pieces?: PickPiece[]; stop?: () => boolean }

/** 裁好的几张图：真货在前，新图在后。新图里看不到首饰是 blind；没答上来是 null */
export async function pickViews(input: PickInput, wider = 1) {
  await mkdir(input.workDir, { recursive: true })
  const [real, now] = await Promise.all([
    input.realPieces ?? locatePieces(input.ask, input.realPath, input.kind, input.workDir, 'real'),
    input.pieces ?? locatePieces(input.ask, input.imagePath, input.kind, input.workDir, 'new'),
  ])
  // 商品图上没找到，怪不到新图
  if (!real?.length || !now) return null
  if (!now.length) return 'blind' as const
  const most = input.kind === 'earring' ? 2 : 1
  // 戴着的先和戴着的比
  const ordered = [...real].sort((a, b) => Number(b.worn === now[0]!.worn) - Number(a.worn === now[0]!.worn))
  // 真图两只一个样就不多给；一只戴着一只拿着才各给一张
  const reals = ordered.filter((one, i) => i === 0 || one.worn !== ordered[0]!.worn).slice(0, most)
  const news = now.slice(0, most)
  const crops = await Promise.all([
    ...reals.map((one, i) => cropPiece(input.realPath, one, input.kind, join(input.workDir, `real-${i}.jpg`), wider)),
    ...news.map((one, i) => cropPiece(input.imagePath, one, input.kind, join(input.workDir, `new-${i}.jpg`), wider)),
  ])
  return { crops, views: { real: reals.length, now: news.length }, found: { realPieces: real, pieces: now } }
}

export async function checkPick(input: PickInput): Promise<PickResult> {
  const none: PickResult = { ok: null, faults: [], dropped: [], tables: [] }
  let seen = await pickViews(input)
  if (!seen || input.stop?.()) return none
  if (seen === 'blind') return { ...none, blind: true }
  type Seen = Exclude<typeof seen, null | 'blind'>
  const compare = (seen: Seen) => twice(async () => parsePickTable(await input.ask(pickComparePrompt(input.kind, seen.views), seen.crops)))
  let table = await compare(seen)
  if (!table) return none
  // 耳环整只都该在图里；手链项链本来就有一截在画面外，不重裁
  if (input.kind === 'earring' && pickCutOff(table) && !input.stop?.()) {
    seen = (await pickViews({ ...input, ...seen.found }, 1.6)) as Seen
    table = await compare(seen)
    if (!table) return none
  }
  // 大半看不清：再问一次，免得只是那次没看仔细
  if (pickBlind(table) && !input.stop?.()) {
    table = await compare(seen)
    if (!table) return none
  }
  const clean: PickResult = { ...none, ...(pickBlind(table) ? { blind: true as const } : { ok: true }), tables: [table] }
  const claims = pickClaims(table)
  if (!claims.length) return clean
  const { crops, views } = seen
  // 同一张图核两遍常有一遍说没事（C-24 多一颗尖钻就这样漏过）：有疑点的要两遍都说没事才放行
  for (let look = 0; look < 2; look++) {
    if (input.stop?.()) return { ...none, tables: [table] }
    const checks = await twice(async () => parsePickConfirm(await (input.confirm ?? input.ask)(pickConfirmPrompt(input.kind, claims, views), crops), claims.length))
    if (!checks) return { ...none, tables: [table] }
    const faults = claims.filter((_, i) => checks[i] === 'wrong')
    if (faults.length) return { ...none, tables: [table], ok: false, faults, dropped: claims.filter((_, i) => checks[i] !== 'wrong') }
  }
  return { ...clean, dropped: claims }
}
