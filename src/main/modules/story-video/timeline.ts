import type { StoryHeard, StoryShot } from '../../../shared/storyVideo'

/** 成片的时间安排：每条片子用哪一段、旁白几秒开始、字幕几秒到几秒。只算数，不碰文件 */

export type ClipInput = { shot: Pick<StoryShot, 'seconds' | 'product' | 'line' | 'part'>; sec: number; heard?: StoryHeard[]; /** 旁白配出来多长 */ voiceSec?: number }
export type Clip = { from: number; /** 用原片几秒 */ use: number; speed: number; /** 在成片里占几秒；比原片长的定住最后一帧 */ len: number; start: number; tempo: number; volume: number }
export type Caption = { from: number; to: number; text: string; shot: number }

const FPS = 30
const frames = (sec: number) => Math.max(1, Math.round(sec * FPS)) / FPS
/** 旁白最多加快这么多，再快就不像人在讲 */
const MAX_TEMPO = 1.12
const VOICE_AT = 0.1
/** 说完留一小口气就切：干等 1~2 秒就觉得怪（12-27 用户那条） */
const BREATH = 0.3
/** 最后一个镜头多留一会儿 */
const ENDING = 0.9

/** 一条片子用哪一段 */
export function usedSpan({ shot, sec, heard, voiceSec }: ClipInput): { from: number; to: number } {
  const lines = shot.line?.mode === 'speak' ? heard ?? [] : []
  if (shot.product === 'morph') return { from: 0, to: sec }
  if (lines.length) {
    const from = Math.max(0, lines[0]!.from - 0.3)
    return { from, to: Math.min(sec, Math.max(from + 1.5, Math.max(...lines.map((line) => line.to)) + BREATH + 0.1)) }
  }
  // 开口的却没听成：不知道话说到哪，整条都留
  if (shot.line?.mode === 'speak') return { from: 0, to: sec }
  const need = Math.max(shot.seconds, voiceSec ? VOICE_AT + voiceSec + ENDING : 0)
  // 平台给的第一帧常是静止的，有多的就跳过一点
  const from = sec - need >= 0.3 ? 0.15 : 0
  return { from, to: Math.min(sec, from + need) }
}

export function planClips(input: ClipInput[]): Clip[] {
  let start = 0
  return input.map((item, i) => {
    const { shot, voiceSec = 0 } = item
    const last = i === input.length - 1
    const span = usedSpan(item)
    const from = span.from
    const speaks = shot.line?.mode === 'speak'
    // 开头那个动作是钩子（撕照片、摔门），话说完动作还没做完就切，等于没拍
    const hook = !i && !last && speaks && shot.part === 'story' ? Math.min(item.sec, from + shot.seconds) : 0
    const to = last && speaks ? Math.min(item.sec, span.to + ENDING - BREATH) : Math.max(span.to, hook)
    const room = to - from
    // 变身要从头看到尾：太长就放快，最多两倍，还长就由它长
    const speed = shot.product === 'morph' ? Math.min(2, Math.max(1, room / Math.max(shot.seconds + 0.6, voiceSec + 0.25))) : 1
    const base = shot.product === 'morph' || shot.line?.mode === 'speak' ? room / speed
      : voiceSec ? Math.min(room, Math.max(1.6, VOICE_AT + voiceSec + (last ? ENDING : BREATH))) : Math.max(Math.min(shot.seconds, room), 0.5)
    const tempo = voiceSec ? Math.min(MAX_TEMPO, Math.max(1, voiceSec / Math.max(0.5, base - VOICE_AT - 0.15))) : 1
    const len = frames(Math.max(base, voiceSec ? voiceSec / tempo + VOICE_AT + 0.15 : 0))
    const clip = { from, use: Math.min(room, len * speed), speed, len, start, tempo, volume: shot.line?.mode === 'speak' ? 1 : shot.line?.mode === 'narrate' ? 0.12 : 0.6 }
    start = frames(start + len)
    return clip
  })
}

/** 一屏放得下的字数（两行） */
const CHUNK = 52
/** 一句话拆成几屏：先按句号、问号，太长的再按逗号，还长就按词分匀 */
export function splitCaption(text: string, max = CHUNK): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  const cut = (value: string): string[] => {
    if (value.length <= max) return value ? [value] : []
    const commas = [...value.matchAll(/(?:[,;:](?!\d)|[，；：])\s*/g)].map((match) => match.index + match[0].length).filter((at) => at > 5 && at < value.length - 5)
    const words = [...value.matchAll(/\s+/g)].map((match) => match.index)
    const middle = value.length / 2
    const nearest = (all: number[]) => [...all].sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0]
    const comma = nearest(commas)
    // 泰语不分词：没有空格就从中间断，别断在声调符号前
    let at = comma !== undefined && Math.abs(comma - middle) < value.length * 0.3 ? comma : nearest(words) ?? Math.round(middle)
    while (/^\p{M}/u.test(value.slice(at))) at += 1
    return [...cut(value.slice(0, at).trim()), ...cut(value.slice(at).trim())]
  }
  // 1.5、199.000 中间的点不是句号。「Có chứ.」这种很短的也单独一屏：和下一句隔着停顿
  return (clean.match(/[.…]*(?:[^.!?…。！？]|(?<=\d)\.(?=\d))+[.!?…。！？]*["”'’)]*/gu) ?? [clean]).map((part) => part.trim()).filter(Boolean).flatMap(cut)
}

const letters = (text: string) => Math.max(1, (text.match(/[\p{L}\p{N}]/gu) ?? []).length)

/** 说到全句的百分之几时是第几秒：照听写到的时间走，中间的停顿也对得上 */
function clock(spans: Array<{ from: number; to: number; size: number }>) {
  const total = spans.reduce((sum, span) => sum + span.size, 0)
  return (share: number, ending: boolean) => {
    let left = share * total
    for (const [i, span] of spans.entries()) {
      // 正好停在两句中间：上一屏到这句说完为止，下一屏从下一句开始
      if (left < span.size - 0.5 || (ending && left <= span.size + 0.5) || i === spans.length - 1) return span.from + (span.to - span.from) * Math.min(1, Math.max(0, left / span.size))
      left = Math.max(0, left - span.size)
    }
    return 0
  }
}

export function planCaptions(input: ClipInput[], clips: Clip[]): Caption[] {
  return input.flatMap(({ shot, heard, voiceSec }, shotIndex) => {
    const clip = clips[shotIndex]!
    const text = shot.line?.text ?? ''
    const end = clip.start + clip.len
    const chunks = splitCaption(text)
    if (!chunks.length) return []
    const place = (sec: number) => Math.min(end, Math.max(clip.start, clip.start + (sec - clip.from) / clip.speed))
    const spoken = shot.line!.mode === 'speak' && heard?.length ? heard.map((line) => ({ from: place(line.from), to: place(line.to), size: letters(line.text) })) : null
    const at = clock(spoken ?? [{ from: clip.start + (voiceSec ? VOICE_AT : 0.05), to: voiceSec ? clip.start + VOICE_AT + voiceSec / clip.tempo : end - 0.05, size: 1000 }])
    const total = chunks.reduce((sum, chunk) => sum + letters(chunk), 0)
    let done = 0
    const out = chunks.map((chunk) => {
      const from = at(done / total, false)
      done += letters(chunk)
      return { from, to: at(done / total, true), text: chunk, shot: shotIndex }
    })
    // 中间不留缝，免得闪一下；最后一屏多留一会儿，看得完
    return out.map((one, i) => {
      const next = out[i + 1]
      const until = next ? (next.from - one.to < 0.6 ? next.from : one.to + 0.3) : Math.min(end, Math.max(one.to + 0.3, one.from + 1))
      return { ...one, to: Math.min(end, Math.max(until, Math.min(next?.from ?? end, one.from + 0.4))) }
    }).filter((one) => one.to > one.from)
  })
}
