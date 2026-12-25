/**
 * 给图库挑图时真正去问看图模型的地方：第二关（pickCheck.ts），和「两张是不是同一个人、同一个地方」。
 * 什么时候问、没答上来怎么办，由 ai-manager/stockDaily.ts 管。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseLooseJson } from '../../../shared/looseJson'
import type { ViralKind } from '../../../shared/viralKinds'
import { cloneRepo } from '../clone/repo'
import { withSpendOwner } from '../clone/spendLog'
import { callVision, resolveVisionTarget, type VisionTarget } from '../mix-pool/tagger'
import { productPhotos } from '../products/photoQuality'
import { productsRepo } from '../products/repo'
import { checkPick, visionAsk, type PickResult } from './pickCheck'

async function visionTarget() {
  const target = resolveVisionTarget(await cloneRepo.getCredentials())
  if (!target) throw new Error('还没有配置看图模型，不能挑图')
  return target
}

/** 挑图考卷就是用这个模型考的（12-26），换了成绩不算数；原来设的留作备用 */
export const pickTarget = (target: VisionTarget): VisionTarget => (target.kind === 'grsai' && target.model !== 'gpt-6.2-sol' ? { ...target, model: 'gpt-6.2-sol', backup: target.model } : target)

export async function checkStockImage(input: { batchId: string; productId: string; kind: ViralKind; imagePath: string; stop: () => boolean }): Promise<Pick<PickResult, 'ok' | 'faults' | 'dropped'>> {
  const product = (await productsRepo.list()).find((item) => item.id === input.productId)
  const [realPath] = product ? await productPhotos(product) : []
  if (!realPath) throw new Error('这款没有商品图，没法比')
  const ask = visionAsk(pickTarget(await visionTarget()))
  const workDir = await mkdtemp(join(tmpdir(), 'videogen-pick-'))
  try {
    return await withSpendOwner({ job: `viral:${input.batchId}`, product: input.productId }, () => checkPick({ realPath, imagePath: input.imagePath, kind: input.kind, workDir, ask, stop: input.stop }))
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
