/** 把真商品照片贴到 AI 画的耳环上：在后台线程里算，一次只算一张，免得占满电脑 */
import sharp from 'sharp'
import { createMainWorker } from '../../lib/mainWorker'
import type { Box } from './realPaste'

export type RealPasteJob = { image: string; boxes: Box[]; /** 透明底的真商品照片，同一款 */ photos: string[]; /** 圈底还没被盖住的那张 */ before?: string; out: string }
export type RealPasteAnswer = { ok: boolean; score: number; reason: string }

const TOO_LONG_MS = 60_000
let last: Promise<unknown> = Promise.resolve()

const once = (job: RealPasteJob) => new Promise<RealPasteAnswer>((resolve) => {
  const worker = createMainWorker('realPasteWorker', { workerData: job })
  const end = (answer: RealPasteAnswer) => {
    clearTimeout(timer)
    resolve(answer)
    void worker.terminate()
  }
  const timer = setTimeout(() => end({ ok: false, score: 0, reason: '算太久，没贴' }), TOO_LONG_MS)
  worker.once('message', end)
  worker.once('error', (error: Error) => end({ ok: false, score: 0, reason: String(error?.message || error) }))
  worker.once('exit', () => end({ ok: false, score: 0, reason: '后台线程提前结束' }))
})

export function runRealPaste(job: RealPasteJob): Promise<RealPasteAnswer> {
  const mine = last.then(() => once(job))
  last = mine.catch(() => undefined)
  return mine
}

/** 真的抠好了底才能贴：不透明的图会连背景一起贴上去 */
export async function isCutout(path: string): Promise<boolean> {
  const { hasAlpha } = await sharp(path).metadata()
  if (!hasAlpha) return false
  const { data } = await sharp(path).resize(64, 64, { fit: 'fill' }).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true })
  const clear = data.reduce((sum, value) => sum + (value < 20 ? 1 : 0), 0) / data.length
  return clear > 0.2 && clear < 0.99
}
