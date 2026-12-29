import { copyFile, mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import sharp from 'sharp'
import { cleanViralImageModels } from '../../../shared/viralImageModels'
import type { ModelCredentials } from '../clone/types'
import type { generateWithGrs } from '../live-photo/pasteReplace'

type DrawInput = Parameters<typeof generateWithGrs>[0]

/** 后台「图片生成」选的平台和模型 */
export function brandImageRoute(credentials: ModelCredentials): { platform: string; model: string } {
  const saved = credentials as ModelCredentials & Record<string, any>
  if (saved.imageProviderPrimary === 'apifox_hub') {
    const platform = String(saved.imageApifoxHubProfile || '')
    const hub = { xibapi: saved.xibapiHub, ai666: saved.ai666Hub, vectorengine: saved.vectorEngineHub }[platform]
    const model = String(hub?.imageModel || '').trim()
    if (platform && model) return { platform, model }
  }
  return { platform: 'grsai', model: String(saved.grsaiImageModel || saved.livePhotoReplaceImageModel || '').trim() || 'nano-banana-2.1' }
}

/**
 * 批量做图出一张图。AI 画的跟后台「图片生成」走；融合真实商品（platformOnly）仍用「商品替换」的模型，它不挪商品位置。
 * 自己的 ChatGPT 账号打开了就先用它，和别的出图入口一样。
 */
export async function drawBrandImage({ redraw, ...input }: DrawInput & { /** 上一张没合格 */ redraw?: boolean }): Promise<{ model: string; own?: boolean }> {
  const grs = (await import('../live-photo/pasteReplace')).generateWithGrs
  if (input.platformOnly) return await grs(input)
  const route = brandImageRoute(input.credentials)
  if (route.platform === 'grsai') return await grs({ ...input, credentials: { ...input.credentials, livePhotoReplaceImageModel: route.model } })
  // 小扳手没连上、明说不行时退回 GRS（开关在后台）；同一张图还在 GRS 上等着就接着等
  if (route.platform === 'xibapi' && redraw) {
    // 用户 12-26 盲测定的：没合格重画换更准的那个，跟总后台「爆款拍法」的设置走
    const { hardModel, hardCases } = cleanViralImageModels(input.credentials.viralImageModels)
    if (hardCases.includes('redraw')) route.model = hardModel
  }
  if (route.platform === 'xibapi') return await (await import('../viral-shoot/drawImage')).drawViralImage({ ...input, xibapiModel: route.model })
  const own = await (await import('../clone/ownImageFile')).saveOwnImage(input)
  if (own) return { model: own.model, own: true }
  const { generateImage } = await import('../clone/unifiedImage')
  const outDir = join(dirname(input.outputPath), 'hub')
  await mkdir(outDir, { recursive: true })
  const made = await generateImage({
    credentials: input.credentials,
    prompt: input.prompt,
    imagePaths: input.imagePaths,
    outDir,
    filePrefix: 'brand',
    capability: input.imagePaths.length ? 'image_edit' : 'image_generate',
    size: input.aspectRatio === '1:1' ? '1024x1024' : undefined,
    aspectRatio: input.aspectRatio,
    editTimeoutMs: 300_000,
  })
  if (/\.png$/i.test(input.outputPath)) await sharp(made.outputPath).rotate().png().toFile(input.outputPath)
  else await copyFile(made.outputPath, input.outputPath)
  await rm(made.outputPath, { force: true }).catch(() => undefined)
  return { model: made.model }
}
