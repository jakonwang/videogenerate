import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import sharp from 'sharp'
import { downloadImage } from '../live-photo/pasteReplace'
import { resolveCatalogPlatformAccess } from './catalogVideo'
import { carryPaid, isMaybePaid, markPaid, submitFailure, submitPaid, submitWithoutId } from './paidTask'
import { noteImageSpend } from './spendLog'
import type { ModelCredentials } from './types'
import { withUsageCharge } from './usageMeter'

/**
 * 小扳手（5208.ai）出图。同步接口，没有任务号：等到就有图，没等到（超时、524）查不回来，
 * 只标「可能已付」、不带任务号，由调用的地方按次数重画。参考图直接传文件，不走七牛云。
 */

/** GPT 系只收固定尺寸；没列的比例直接报错，不花钱 */
const GPT_SIZES: Record<string, string> = { '9:16': '1024x1792', '1:1': '1024x1024', '16:9': '1792x1024', '2:3': '1024x1536', '3:2': '1536x1024' }
const SHAPE_WORDS: Record<string, string> = { '9:16': 'vertical 9:16', '1:1': 'square 1:1' }
/** 参考图最长边：再大只是传得慢，云端代理一次最多收 64 MB */
const MAX_REF_SIDE = 2048

let timing = { timeoutMs: 300_000, restMs: 10 * 60_000 }
/** 超时过的模型先歇一会儿：接着用它多半还是超时，每次都可能白扣钱 */
const resting = new Map<string, number>()
/** 测试用：不真的等，也清掉歇着的 */
export function setXibapiTimingForTest(next: Partial<typeof timing>) {
  timing = { ...timing, ...next }
  resting.clear()
}

export const hasXibapi = (credentials: ModelCredentials) => Boolean(resolveCatalogPlatformAccess(credentials, 'xibapi'))
export const isXibapiResting = (model: string) => (resting.get(model) ?? 0) > Date.now()

const refBytes = async (path: string) =>
  await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(MAX_REF_SIDE, MAX_REF_SIDE, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer()

async function buildRequest(input: { model: string; prompt: string; imagePaths: string[]; aspectRatio: string }): Promise<{ path: string; body: FormData | string }> {
  const { model, prompt, aspectRatio } = input
  const banana = /banana/i.test(model)
  const size = GPT_SIZES[aspectRatio]
  if (!banana && !size) throw new Error(`小扳手的 ${model} 不能出 ${aspectRatio} 的图`)
  const refs = await Promise.all(input.imagePaths.map(refBytes))
  if (!banana) {
    const form = new FormData()
    form.set('model', model)
    form.set('prompt', prompt)
    form.set('size', size!)
    form.set('n', '1')
    refs.forEach((ref, index) => form.append('image', new Blob([new Uint8Array(ref)], { type: 'image/jpeg' }), `r${index}.jpg`))
    return { path: '/v1/images/edits', body: form }
  }
  return {
    path: '/v1/chat/completions',
    body: JSON.stringify({
      model,
      stream: false,
      aspect_ratio: aspectRatio,
      extra_body: { google: { image_config: { aspect_ratio: aspectRatio } } },
      messages: [{ role: 'user', content: [
        { type: 'text', text: `${prompt}\nOutput one ${SHAPE_WORDS[aspectRatio] ?? aspectRatio} photo.` },
        ...refs.map((ref) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${ref.toString('base64')}` } })),
      ] }],
    }),
  }
}

/** 两种接口的返回：data[0] 里的 b64_json / url，或者对话内容里带的图 */
export function pickXibapiImage(json: any): { base64: string } | { url: string } | null {
  const first = json?.data?.[0]
  const said = JSON.stringify(json?.choices?.[0]?.message ?? '')
  const base64 = first?.b64_json || /data:image\/[\w.+-]+;base64,([A-Za-z0-9+/=]+)/.exec(said)?.[1]
  if (base64) return { base64: String(base64) }
  const url = first?.url || /https?:\/\/[^\s"')\\]+/.exec(said)?.[0]
  return url ? { url: String(url) } : null
}

/** 出一张图存成 PNG。没连上、平台明说不行的错误不带标记，可以马上换平台；带 maybePaid 的可能扣过钱 */
export async function generateWithXibapi(input: {
  credentials: ModelCredentials
  model: string
  prompt: string
  imagePaths: string[]
  aspectRatio: string
  outputPath: string
  uploadKeyPrefix: string
}): Promise<{ model: string }> {
  const { model } = input
  const access = resolveCatalogPlatformAccess(input.credentials, 'xibapi')
  if (!access) throw new Error('小扳手没有配置')
  const { path, body } = await buildRequest(input)
  const image = await withUsageCharge({ capability: 'image', platform: 'xibapi', model }, async () => {
    const { res, text } = await submitPaid(() => fetch(`${access.baseUrl.replace(/\/v1$/, '')}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${access.apiKey}`, ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {}) },
      body,
      signal: AbortSignal.timeout(timing.timeoutMs),
    })).catch((error) => {
      if (!isMaybePaid(error)) throw error
      resting.set(model, Date.now() + timing.restMs)
      throw carryPaid(new Error(`小扳手出图超时或断网，没等到图：${String((error as Error)?.message || error).slice(0, 120)}`), error)
    })
    let json: any = null
    try { json = JSON.parse(text) } catch { /* 网关的网页，不是 JSON */ }
    const said = [json?.error?.message, json?.error, json?.message, json?.msg].find((value) => typeof value === 'string') ?? ''
    // 平台的报错里可能带着密钥
    const failure = `小扳手出图失败 HTTP ${res.status}: ${said.split(access.apiKey).join('***').slice(0, 200)}`
    if (!res.ok) {
      const error = submitFailure(failure, res.status, text)
      if (isMaybePaid(error)) resting.set(model, Date.now() + timing.restMs)
      throw error
    }
    const found = pickXibapiImage(json)
    if (!found) throw submitWithoutId(`${failure}（没有图）`, json)
    return found
  })
  // 图已经出好，钱花了：后面存不下来也不能当成没花
  noteImageSpend(model, input.uploadKeyPrefix, 'xibapi')
  try {
    if ('url' in image) await downloadImage({ url: image.url, outputPath: input.outputPath })
    else {
      await mkdir(dirname(input.outputPath), { recursive: true })
      await writeFile(input.outputPath, await sharp(Buffer.from(image.base64, 'base64')).png().toBuffer())
    }
  } catch (error) {
    throw markPaid(error)
  }
  return { model }
}
