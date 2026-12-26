/**
 * 给图库挑图时真正去问看图模型的地方：第二关（pickCheck.ts）、像不像原片（likeness.ts），和「两张是不是同一个人、同一个地方」。
 * 什么时候问、没答上来怎么办，由 ai-manager/stockDaily.ts 管。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLooseJson } from '../../../shared/looseJson'
import type { ViralKind } from '../../../shared/viralKinds'
import { cloneRepo } from '../clone/repo'
import { withSpendOwner } from '../clone/spendLog'
import { callVision, effectiveModel, resolveVisionTarget, type VisionTarget } from '../mix-pool/tagger'
import { productPhotos } from '../products/photoQuality'
import { productsRepo } from '../products/repo'
import { imageStock } from './imageStock'
import { checkLikeness, type LikenessAsk } from './likeness'
import { checkPick, visionAsk, type PickResult } from './pickCheck'

async function visionTarget() {
  const target = resolveVisionTarget(await cloneRepo.getCredentials())
  if (!target) throw new Error('还没有配置看图模型，不能挑图')
  return target
}

const EXAM_MODEL = 'gpt-6.2-sol'
/** 挑图考卷就是用这个模型考的（12-26），换了成绩不算数；原来设的留作备用 */
export const pickTarget = (target: VisionTarget): VisionTarget => (target.kind === 'grsai' && target.model !== EXAM_MODEL ? { ...target, model: EXAM_MODEL, backup: target.model } : target)

/** 比像不像原片：也固定用考过的模型；这条通道没有、或它不行临时换了别的，照样看，记一笔 */
export const likenessAsk = (target: VisionTarget, call: typeof callVision = callVision): LikenessAsk => async (system, prompt, images) => {
  const pinned = pickTarget(target)
  const raw = await call(pinned, system, [{ text: prompt }, ...images.map((imagePath) => ({ imagePath }))], 75_000)
  const used = effectiveModel(pinned)
  if (used !== EXAM_MODEL) console.warn(`[viral-likeness] 没用上 ${EXAM_MODEL}，这次是 ${used} 看的，准不准没考过`)
  return raw
}

/** unlike：和真货一样，但和原片拍法不一样。不能用，可不是款式画错，不能算进这款的合格率 */
export type StockCheck = Pick<PickResult, 'ok' | 'faults' | 'dropped' | 'blind'> & { unlike?: string }

/** 过了第二关才比像不像原片。明显不像 = 不合格；差一点只提醒；看不清、没答上来照旧算过 */
export async function withLikeness(picked: StockCheck, input: { imagePath: string; productId: string; workDir: string; ask: LikenessAsk; stop: () => boolean }): Promise<StockCheck> {
  if (picked.ok !== true || input.stop()) return picked
  const image = (await imageStock.list(input.productId)).find((item) => item.path === input.imagePath)
  const like = image && await checkLikeness(image, input)
  if (like?.ok === false) return { ...picked, ok: false, faults: [like.reason!], unlike: like.reason! }
  return like?.doubts.length ? { ...picked, dropped: [...picked.dropped, ...like.doubts] } : picked
}

export async function checkStockImage(input: { batchId: string; productId: string; kind: ViralKind; imagePath: string; stop: () => boolean }): Promise<StockCheck> {
  const product = (await productsRepo.list()).find((item) => item.id === input.productId)
  const [realPath] = product ? await productPhotos(product) : []
  if (!realPath) throw new Error('这款没有商品图，没法比')
  const target = await visionTarget()
  const ask = visionAsk(pickTarget(target))
  const workDir = await mkdtemp(join(tmpdir(), 'videogen-pick-'))
  try {
    return await withSpendOwner({ job: `viral:${input.batchId}`, product: input.productId }, async () => await withLikeness(
      await checkPick({ realPath, imagePath: input.imagePath, kind: input.kind, workDir, ask, stop: input.stop }),
      { ...input, workDir, ask: likenessAsk(target) },
    ))
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

const SAME_PROMPT = `Two photos that should come from one phone video. Compare the woman (skin tone, hair, clothes, nails) and the place (kind of room, furniture, light). Another angle, distance or hand pose is not a difference. "unclear" when too little can be seen in one of them.
Reply JSON only: {"person":"same|different|unclear","place":"same|different|unclear"}`

export const parseSameShoot = (raw: string): boolean | null => {
  try {
    const { person, place } = (parseLooseJson(raw) ?? {}) as { person?: unknown; place?: unknown }
    const words = ['same', 'different', 'unclear']
    return words.includes(String(person)) && words.includes(String(place)) ? person === 'same' && place === 'same' : null
  } catch {
    return null
  }
}

/** 两样都说一样才算；没答上来是 null */
export async function sameShoot(input: { batchId: string; productId: string; paths: string[] }): Promise<boolean | null> {
  const target = await visionTarget()
  return await withSpendOwner({ job: `viral:${input.batchId}`, product: input.productId }, async () => {
    for (let i = 0; i < 2; i += 1) {
      const said = parseSameShoot(await callVision(target, 'You compare photos and report only what is visible. Reply with JSON only.', [{ text: SAME_PROMPT }, ...input.paths.map((imagePath) => ({ imagePath }))], 75_000).catch(() => ''))
      if (said !== null) return said
    }
    return null
  })
}
