import { parseLooseJson } from './looseJson'

/** 每隔多少秒放大看一次 */
export const CLIP_CHECK_STEP = 0.5
/** 比首帧长出这么多就算变了（人头转动、镜头远近最多差一两成） */
const GROW = 1.35

export function hitClipCheckPrompt(frames: number, design: string) {
  return [
    'Image 1 is the REAL product photo. Image 2 is a close crop of the photo a video was made from; the earring in image 2 is correct.',
    `The next ${frames} images are the same area cropped from the video, one every half second, in time order. AI video often changes a small earring after a finger has covered it: a second charm appears, a short drop becomes long, the charm becomes much bigger, a part vanishes.`,
    design ? `Real design: ${design}.` : '',
    'For EVERY video image look at the earring (at both when there is a pair, then answer for the worse one) and write:',
    '"covered": true when fingers or hair hide part of it, so that it cannot be judged.',
    '"parts": the parts from top to bottom that you really see, with their count, e.g. "hoop, 1 small star". Count hanging parts one by one.',
    '"span": [y of the very top, y of the lowest tip] of ONE earring on a 0-1000 scale of the image height, or null when covered. For a pair always use the left one.',
    '"ok": false only when the parts, their number, their order or the length clearly differ from image 2. Blur, sparkle, reflections, another angle and tiny stones that melt together are NOT a change: ok true.',
    'Also give "reference": the same "parts" and "span" for image 2.',
    `Reply with one JSON object only: {"reference":{"parts":"","span":[0,0]},"frames":[{"covered":false,"parts":"","span":[0,0]|null,"ok":true}],"reason":"one short sentence in Simplified Chinese naming what changed, or 一致"}. "frames" has exactly ${frames} entries.`,
  ].filter(Boolean).join('\n')
}

export type ClipVerdict = { badFrom: number | null; reason: string }

/** 第几张开始不对（从 0 数）；没回全、看不懂返回 null */
export function parseHitClipCheck(raw: string, frames: number): ClipVerdict | null {
  const json = parseLooseJson(raw) as Record<string, any> | null
  const list = Array.isArray(json?.frames) ? json!.frames : []
  if (list.length !== frames) return null
  const length = (value: unknown) => {
    const [top, bottom] = Array.isArray(value) && value.length === 2 ? value.map(Number) : []
    return Number.isFinite(top) && Number.isFinite(bottom) && bottom > top ? bottom - top : 0
  }
  const base = length(json!.reference?.span)
  const wrong = list.map((frame: any) => {
    if (frame?.covered === true) return { ok: true, covered: true }
    const now = length(frame?.span)
    const grown = Boolean(base && now > base * GROW)
    return { ok: frame?.ok !== false && !grown, covered: false }
  })
  // 单独一张看错很常见：连着两张都不对才算；最后一张没有下一张，不单独算
  let badFrom = wrong.findIndex((one, i) => !one.ok && wrong[i + 1] && !wrong[i + 1].ok)
  if (badFrom < 0) return { badFrom: null, reason: '一致' }
  // 变款多半发生在被手指挡住的时候：挡着的那几张也不算好的
  while (badFrom > 0 && wrong[badFrom - 1].covered) badFrom -= 1
  const said = String(json!.reason || '').trim().slice(0, 80)
  return { badFrom, reason: said && said !== '一致' ? said : '耳环比原来长了、大了' }
}
