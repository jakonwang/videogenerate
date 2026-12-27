import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { parseLooseJson } from '../../../shared/looseJson'
import { listAvailableCatalogVideoModels, queryCatalogVideoTask, submitCatalogVideoTask } from '../clone/catalogVideo'
import { carryPaid, isBadKey } from '../clone/paidTask'
import { cloneRepo } from '../clone/repo'
import type { ModelCredentials } from '../clone/types'
import { callVision, resolveVisionTarget, secondVisionTarget, type VisionPart, type VisionTarget } from '../mix-pool/tagger'
import { drawViralImage } from '../viral-shoot/drawImage'
import { transcribe } from './hear'
import { synthesizeEdgeTts } from '../tts/edge'

/** 真正花钱、连外网的几下；测试时换成假的 */
const real = {
  credentials: async (): Promise<ModelCredentials> => await cloneRepo.getCredentials(),
  vision: callVision,
  draw: drawViralImage,
  models: listAvailableCatalogVideoModels,
  submit: submitCatalogVideoTask,
  query: queryCatalogVideoTask,
  transcribe,
  tts: synthesizeEdgeTts,
}
export let deps = { ...real }
export const setStoryDepsForTest = (next?: Partial<typeof real>) => void (deps = { ...real, ...next })

const said = (error: unknown) => String((error as Error)?.message ?? error ?? '')

/** 写进日志前去掉密钥：平台的报错里会原样带回来 */
export const redact = (error: unknown) => said(error).replace(/Bearer\s+\S+/gi, 'Bearer ***').replace(/sk-[\w-]+/gi, '***').slice(0, 300)

/** 给用户看的错误：短、中文、不带网址和密钥；「可能花过钱」的记号照样带着 */
export function plainError(error: unknown, fallback: string): Error {
  const raw = said(error)
  const text = /E0006|访问限制/.test(raw) ? '平台暂时限制访问，这次没做成，稍后再试（E0006）'
    : /违规|不合规|violation|content.?policy|safety|sensitive|moderation|prohibited/i.test(raw) ? '平台说内容不合规，没有做。改一下说法再试'
      : /余额|点数不足|insufficient|HTTP 402/i.test(raw) ? '平台余额或点数不够，充值后再试'
        : isBadKey(error) || /密钥|unauthori[sz]ed/i.test(raw) ? '平台的密钥不对，请到「设置 → 模型与 AI」检查'
          : /超时|timed? ?out|timeout|terminated|aborted/i.test(raw) ? `${fallback}：平台太久没回应`
            : /fetch failed|ENOTFOUND|ECONN|EAI_AGAIN|network/i.test(raw) ? `${fallback}：连不上平台，请检查网络`
              : /[\u4e00-\u9fff]/.test(raw) && raw.length <= 80 && !/HTTP|https?:|ffmpeg|Bearer/i.test(raw) ? raw : fallback
  // images：出错前已经画成的张数（变身镜头先画尾帧），记账要用
  const { images, refused } = (error ?? {}) as { images?: number; refused?: boolean }
  return Object.assign(carryPaid(new Error(text), error), images ? { images } : {}, refused ? { refused } : {})
}

export async function withTemp<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'story-'))
  try {
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 送看的图先缩小：原图常有好几兆 */
export const viewsOf = (paths: string[], dir: string, name: string, side = 900) => Promise.all(paths.map(async (path, i) => {
  const out = join(dir, `${name}-${i}.jpg`)
  await sharp(path).rotate().flatten({ background: '#ffffff' }).resize(side, side, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toFile(out)
  return out
}))

/**
 * 看手、看人数、找商品在哪，用这两个：12-27 拿 9 张真图同题比过，gemini-3-flash 和 3.1-pro 把好手说成畸形、框也框偏（白重画 5 张），这两个没有错。
 * 比款式不用它们，仍走用户选的模型
 */
const EYES = { sharp: 'gemini-3.8-flash', judge: 'gpt-6.2-sol' } as const
export type StoryEyes = keyof typeof EYES
const eyesOf = (target: VisionTarget, eyes: StoryEyes): VisionTarget => target.kind === 'grsai'
  ? { ...target, model: EYES[eyes], backup: EYES[eyes === 'sharp' ? 'judge' : 'sharp'] }
  : eyes === 'sharp' ? target : secondVisionTarget(target)

/** 问一次，读不懂就返回 null；second：换一个模型问 */
export async function askJson(system: string, parts: VisionPart[], { second = false, eyes, timeoutMs = eyes ? 75_000 : 150_000 }: { second?: boolean; eyes?: StoryEyes; timeoutMs?: number } = {}): Promise<any> {
  const target = resolveVisionTarget(await deps.credentials())
  if (!target) throw new Error('还没有配置 AI 对话模型，请到「设置 → 模型与 AI」配置')
  const reply = await deps.vision(eyes ? eyesOf(target, eyes) : second ? secondVisionTarget(target) : target, system, parts, timeoutMs)
  try {
    return parseLooseJson(reply)
  } catch {
    return null
  }
}
