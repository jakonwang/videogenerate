import { rm, stat } from 'node:fs/promises'
import { probeMedia } from '../ffmpeg/probe'
import { deps, redact } from './deps'
import { languageOf } from './words'

const WAITS = [1500, 5000, 12_000]
let pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
export const setNarrateWaitForTest = (next: typeof pause) => void (pause = next)

/** 配一句旁白，返回有多长。微软免费配音常报 429、超时，多等几次 */
export async function narrate(input: { text: string; language: string; gender: 'female' | 'male'; outPath: string }): Promise<number> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rm(input.outPath, { force: true })
      await deps.tts({ text: input.text, outPath: input.outPath, voice: languageOf(input.language).voices[input.gender], saveSubtitles: false, timeoutMs: 20_000 })
      // 限流时会留下一个空文件，却不报错
      if ((await stat(input.outPath)).size < 1000) throw new Error('empty audio')
      const { durationSec } = await probeMedia(input.outPath)
      if (!(durationSec > 0.2)) throw new Error('empty audio')
      return durationSec
    } catch (error) {
      console.warn('[story-video] 旁白没配成', attempt + 1, redact(error))
      if (attempt >= WAITS.length) throw new Error('旁白配音没成，配音服务现在太忙，过几分钟再试')
      await pause(WAITS[attempt]!)
    }
  }
}
