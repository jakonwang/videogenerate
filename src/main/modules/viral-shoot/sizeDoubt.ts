/**
 * 给一款开画之前，先看它填的尺寸是不是只量了圈。只看图、不出图；一张商品图只问一次。
 * 怎么算可疑在 shared/sizeDoubt.ts；怀疑了怎么停、怎么放开，由 ai-manager/stockDaily.ts 管。
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { cleanSizeMm } from '../../../shared/productSize'
import { parseSizeParts, SIZE_PARTS_PROMPT, sizeDoubtOf, type SizeDoubt, type SizeParts } from '../../../shared/sizeDoubt'
import { shootKindOf } from '../../../shared/viralKinds'
import { cloneRepo } from '../clone/repo'
import { withSpendOwner } from '../clone/spendLog'
import { callVision, resolveVisionTarget } from '../mix-pool/tagger'
import { productPhotos } from '../products/photoQuality'
import { productsRepo } from '../products/repo'
import { pickTarget } from './pickGate'
import { fileHash, seenOrAsk, SHORT_KEEP_MS, visionKey } from './visionCache'

/** 返回看图模型的原话；没回是空 */
export type SizeAsk = (prompt: string, imagePath: string) => Promise<string>

const askVision: SizeAsk = async (prompt, imagePath) => {
  const target = resolveVisionTarget(await cloneRepo.getCredentials())
  return target ? await callVision(pickTarget(target), 'You locate parts in jewelry photos. Reply with JSON only.', [{ text: prompt }, { imagePath }], 75_000) : ''
}

/** 没回的不存，下次再问；回了但答得不成样子，过一天再问 */
export async function sizePartsOf(photo: string, ask: SizeAsk = askVision): Promise<SizeParts | null> {
  return await seenOrAsk<SizeParts | null>(visionKey('size-parts', await fileHash(photo), SIZE_PARTS_PROMPT), async () => {
    const dir = await mkdtemp(join(tmpdir(), 'videogen-size-'))
    try {
      const view = join(dir, 'view.jpg')
      await sharp(photo).rotate().flatten({ background: '#ffffff' }).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toFile(view)
      const raw = await ask(SIZE_PARTS_PROMPT, view).catch(() => '')
      const value = parseSizeParts(raw)
      return { value, ...(value ? {} : { keepMs: raw ? SHORT_KEEP_MS : 0 }) }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
}

/** 可疑就返回估的大小；null 没问题（不是耳环、没填尺寸的也算）；undefined 没答上来，不拦 */
export async function checkSizeDoubt(productId: string, ask?: SizeAsk): Promise<SizeDoubt | null | undefined> {
  const product = (await productsRepo.list()).find((item) => item.id === productId)
  const mm = product && shootKindOf(product) === 'earring' ? cleanSizeMm('earring', product.realSizeMm) : undefined
  if (!product || !mm) return null
  const [photo] = await productPhotos(product)
  if (!photo) return null
  const parts = await withSpendOwner({ feature: 'viral', product: productId }, () => sizePartsOf(photo, ask))
  return parts ? sizeDoubtOf(mm, parts) : undefined
}
