import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { StoryHeard } from '../../../shared/storyVideo'
import { extractModelMessageContent } from '../clone/aiResponse'
import { resolveCatalogPlatformAccess } from '../clone/catalogVideo'
import { noteChatSpend } from '../clone/chatModels'
import type { ModelCredentials } from '../clone/types'
import { parseLooseJson } from '../../../shared/looseJson'
import { probeMedia } from '../ffmpeg/probe'
import { runFfmpeg } from '../viral-shoot/media'

/** 12-27 实测只有高瑞这个模型真的在听；GRS.AI 会照着猜，编出没说过的话，绝不能用来听 */
const HEAR_MODEL = 'gemini-3.8-flash'
/** 不告诉它原话，免得顺着猜 */
const PROMPT = 'You transcribe short drama audio. Transcribe exactly what is spoken in this audio, in the original language, with timestamps in seconds. If a word is unclear write [?]. Wind, music, cutlery, breathing and other sounds are not speech. If nobody speaks, return no lines and never invent any. JSON only: {"speech":false,"language":"","lines":[{"start":0,"end":0,"text":""}]}'

export type Heard = { /** 没听成的原因；有它就不能当没人说话 */ missed?: string; lines: StoryHeard[] }

export async function transcribe(credentials: ModelCredentials, mp3Path: string): Promise<string> {
  const access = resolveCatalogPlatformAccess(credentials, 'gaorui')
  if (!access) throw new Error('没有配置高瑞平台，听不了台词，请自己听一遍')
  const data = (await readFile(mp3Path)).toString('base64')
  const res = await fetch(`${access.baseUrl.replace(/\/v1$/, '')}/v1/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: HEAR_MODEL, stream: false, messages: [{ role: 'user', content: [{ type: 'text', text: PROMPT }, { type: 'input_audio', input_audio: { data, format: 'mp3' } }] }] }),
    signal: AbortSignal.timeout(90_000),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`听写没成 HTTP ${res.status}`)
  noteChatSpend(HEAR_MODEL, PROMPT, text, 0, 'gaorui')
  return extractModelMessageContent(text)
}

/** 它有时写 1.2，有时写 00:01.2 */
const secondsOf = (value: unknown) => (typeof value === 'number' ? value : /^\d+(:\d{1,2}){0,2}(\.\d+)?s?$/.test(String(value ?? '').trim()) ? String(value).trim().replace(/s$/, '').split(':').reduce((sum, part) => sum * 60 + Number(part), 0) : NaN)

export function parseHeard(raw: string, sec: number): StoryHeard[] | null {
  let json: any
  try { json = parseLooseJson(raw) } catch { return null }
  if (!Array.isArray(json?.lines)) return null
  const lines = (json.lines as any[]).flatMap((line): StoryHeard[] => {
    const text = String(line?.text ?? '').trim()
    // 只有 [?]、[music] 这类记号的不算说话
    if (!/[\p{L}\p{N}]/u.test(text.replace(/\[[^\]]*\]|\([^)]*\)/g, ''))) return []
    const [start, end] = [secondsOf(line.start), secondsOf(line.end)]
    const from = Number.isFinite(start) ? Math.min(Math.max(0, start), sec) : 0
    return [{ from, to: Number.isFinite(end) && end > from ? Math.min(end, sec) : sec, text }]
  }).sort((a, b) => a.from - b.from)
  // 说有人说话却一句没写：没听成
  return json.speech === true && !lines.length ? null : lines
}

/** 平均、最高音量（dB）；没有声音轨返回 null */
export async function loudness(path: string): Promise<{ mean: number; max: number } | null> {
  if (!(await probeMedia(path)).hasAudio) return null
  const found = { mean: -99, max: -99 }
  await runFfmpeg({ args: ['-hide_banner', '-i', path, '-vn', '-af', 'volumedetect', '-f', 'null', '-'], onStderr: (line) => {
    const [, key, value] = /(mean|max)_volume: (-?[\d.]+) dB/.exec(line) ?? []
    if (key) found[key as 'mean' | 'max'] = Number(value)
  } })
  return found
}
/** 真正有声音的头和尾：听写给的时间常从 0 算起，照它剪会留一段干等 */
export async function voicedSpan(path: string, sec: number): Promise<{ from: number; to: number }> {
  const quiet: Array<{ from: number; to: number }> = []
  await runFfmpeg({ args: ['-hide_banner', '-i', path, '-vn', '-af', 'silencedetect=n=-32dB:d=0.25', '-f', 'null', '-'], onStderr: (line) => {
    for (const [, key, value] of line.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
      if (key === 'start') quiet.push({ from: Math.max(0, Number(value)), to: sec })
      else if (quiet.length) quiet.at(-1)!.to = Number(value)
    }
  } })
  const [first, last] = [quiet[0], quiet.at(-1)]
  const span = { from: first && first.from < 0.05 ? first.to : 0, to: last && last.to >= sec - 0.1 ? last.from : sec }
  return span.to - span.from > 0.3 ? span : { from: 0, to: sec }
}
export function tighten(lines: StoryHeard[], span: { from: number; to: number }): StoryHeard[] {
  return lines.map((line, i) => {
    const from = i === 0 ? Math.max(line.from, span.from) : line.from
    const to = i === lines.length - 1 ? Math.min(line.to, span.to) : line.to
    return to - from >= 0.3 ? { ...line, from, to } : line
  })
}

/** 有人说话那几段的响度（LUFS，停顿不算在内）；太安静、量不出返回 null */
export async function speechLevel(path: string): Promise<number | null> {
  let level = NaN
  await runFfmpeg({ args: ['-hide_banner', '-nostats', '-i', path, '-vn', '-af', 'ebur128', '-f', 'null', '-'], onStderr: (line) => {
    for (const [, value] of line.matchAll(/\bI:\s+(-?[\d.]+) LUFS/g)) level = Number(value)
  } })
  return Number.isFinite(level) && level > -50 ? level : null
}

/** 一镜到底的片子中途换了画面（12-27 手链近景跳成另一个角度）：返回第几秒，没有返回 null */
export async function cutAt(path: string, sec: number): Promise<number | null> {
  let at: number | null = null
  await runFfmpeg({ args: ['-hide_banner', '-nostats', '-i', path, '-an', '-vf', `scale=270:-2,select='gt(scene,${CUT})',showinfo`, '-f', 'null', '-'], onStderr: (line) => {
    const time = Number(/pts_time:([\d.]+)/.exec(line)?.[1])
    if (at === null && time > 0.2 && time < sec - 0.05) at = time
  } })
  return at
}
const CUT = 0.3

/** 12-27 的片子：安静的房间平均 -60 ~ -44，有人说话 -28 ~ -25 */
export const nearSilent = (volume: { mean: number; max: number } | null) => !volume || volume.mean < -42 || volume.max < -25

export async function audioOf(video: string, dir: string): Promise<string> {
  const out = join(dir, 'heard.mp3')
  await runFfmpeg({ args: ['-y', '-hide_banner', '-loglevel', 'error', '-i', video, '-vn', '-ac', '1', '-ar', '24000', '-b:a', '64k', out] })
  return out
}
