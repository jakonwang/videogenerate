/**
 * 自动发布配乐。用户定的规矩：先用当地市场爆款正在用的，里面没有合适的再按片子风格去音乐库搜；
 * 发布账号在音乐库里找得到的就能用，都找不到就不发，不拿以前用过的凑。
 */
export type PublishMusic = { id: string; title: string; author?: string; duration?: number | string; cover_url?: string; play_url?: string }

const STYLES = {
  dark: ['dreamy piano', 'romantic piano', 'soft piano', 'lofi chill'],
  bright: ['cute piano', 'acoustic guitar', 'happy ukulele', 'soft piano'],
  cosy: ['soft piano', 'lofi chill', 'acoustic guitar', 'cute piano'],
}

/** 看成片的房间和光线描述（英文，拍法卡里写的）选风格；没有描述就用温馨的。seed 让同风格的片子错开搜 */
export function musicQueries(look: string, seed: string): string[] {
  const style = /\b(dark (?:room|scene|background|setting)|dim|dimly|night|evening|moody|low[- ]light|candle)/i.test(look) ? 'dark' : /\b(bright|daylight|sun|morning|outdoor|white wall|airy)/i.test(look) ? 'bright' : 'cosy'
  const list = STYLES[style]
  const from = [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0) % list.length
  return [...list.slice(from), ...list.slice(0, from)]
}

/** 搜出来的里和首饰片子不搭的曲风；热门的不管曲风，当地人正爱听 */
const HARSH = /remix|\bedm\b|phonk|\btrap\b|\brap\b|hip.?hop|techno|house mix|rock|metal|workout|gym|sped up|speed up/i
/** 不管热不热都不要：音效、恐怖搞笑、难过、节日歌 */
const WRONG = /horror|scary|suspense|funny|comedy|comical|meme|prank|sound effect|\bsfx\b|sad|funeral|battle|epic|christmas|xmas|noel|jingle|halloween|birthday/i
/** 别人视频里的原声：搜出来的可能是有人说话，不要；上了热门的多半是歌，可以要 */
const ORIGINAL_SOUND = /^(original sound|âm thanh gốc|nhạc nền|som original|sonido original|原声|suara asli|เสียงต้นฉบับ)/i

export const musicSuits = (music: PublishMusic, videoSec: number, hot = false) => {
  const sec = Number(music.duration)
  return Boolean(music.id && music.title && music.play_url)
    && (hot || !ORIGINAL_SOUND.test(music.title.trim()) && !HARSH.test(`${music.title} ${music.author || ''}`))
    && !WRONG.test(`${music.title} ${music.author || ''}`)
    && Number.isFinite(sec) && sec >= Math.max(10, videoSec)
}

/** 没用过的先上，都用过就用最久没用的 */
export function pickMusic<T extends PublishMusic>(found: T[], used: Map<string, number>, videoSec: number): T | undefined {
  return found.filter((item) => musicSuits(item, videoSec)).sort((a, b) => (used.get(String(a.id)) || 0) - (used.get(String(b.id)) || 0))[0]
}
