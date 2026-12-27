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
/** 12-27 的片子：安静的房间平均 -60 ~ -44，有人说话 -28 ~ -25 */
export const nearSilent = (volume: { mean: number; max: number } | null) => !volume || volume.mean < -42 || volume.max < -25

export async function audioOf(video: string, dir: string): Promise<string> {
  const out = join(dir, 'heard.mp3')
  await runFfmpeg({ args: ['-y', '-hide_banner', '-loglevel', 'error', '-i', video, '-vn', '-ac', '1', '-ar', '24000', '-b:a', '64k', out] })
  return out
}
