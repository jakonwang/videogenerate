import { cleanViralImageModels } from '../../../shared/viralImageModels'
import { saveOwnImage } from '../clone/ownImageFile'
import { isMaybePaid } from '../clone/paidTask'
import { generateWithXibapi, hasXibapi, isXibapiResting } from '../clone/xibapiImage'
import { generateWithGrs, hasOpenGrsTask } from '../live-photo/pasteReplace'

/**
 * 退回 GRS 时用哪个模型（小扳手用哪个见 shared/viralImageModels.ts）。用户 12-23 定的：先用 600 积分一张的 GPT Image，两个都连着报平台维护才用 1200 的 nano-banana，再轮回来。
 * platformRetry 只数平台维护的次数：画得不合格重画不会换到贵的。
 */
const GRS_MODELS = ['gpt-image-2.6', 'gpt-image-2.5', 'nano-banana-2.1']
export const viralImageModel = (platformRetry = 0) => GRS_MODELS[platformRetry % GRS_MODELS.length]!

/**
 * 先小扳手，不行退回 GRS（设置里可以关）。只有没连上、平台明说不行（没扣费）才当场换；可能扣过钱的照样抛出去，算一次，由外面决定重画。
 * GRS 的模型照旧写在 credentials.livePhotoReplaceImageModel 里
 */
export async function drawViralImage(input: Parameters<typeof generateWithGrs>[0] & { /** 不传就只走 GRS */ xibapiModel?: string }): ReturnType<typeof generateWithGrs> {
  const { xibapiModel, ...task } = input
  const hasGrs = Boolean(String(task.credentials.grsaiApiKey || '').trim())
  const fallback = hasGrs && cleanViralImageModels(task.credentials.viralImageModels).fallbackToGrs
  // 同一张图还在 GRS 上没拿到：接着等那张，不去小扳手再买一张
  if (!xibapiModel || (fallback && (!hasXibapi(task.credentials) || isXibapiResting(xibapiModel))) || (hasGrs && (await hasOpenGrsTask(task)))) return await generateWithGrs(task)
  const own = task.platformOnly ? null : await saveOwnImage(task)
  if (own) return { model: own.model, own: true }
  try {
    return await generateWithXibapi({ ...task, model: xibapiModel })
  } catch (error) {
    if (isMaybePaid(error) || !fallback) throw error
    console.warn('[viral-shoot] 小扳手没画成，改用 GRS.AI', String((error as Error)?.message || error).slice(0, 200))
    return await generateWithGrs({ ...task, platformOnly: true })
  }
}
