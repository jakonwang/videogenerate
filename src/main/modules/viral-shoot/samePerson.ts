import type { ViralShotAction } from '../../../shared/viralShoot'
import { VIRAL_KIND_RULES, type ViralKind } from '../../../shared/viralKinds'

/**
 * 一条片子里从头到尾是同一双手、同一个人：指甲写死成素色，后面的画面照着第一张，出视频前就核对。
 * 第一张只管人和地方，首饰永远只认商品图。
 */

/** 指甲上的花样视频里会自己长大、变形（D-12：小白花长成一整朵樱花，下个镜头又没了），一律不要 */
const ART = /\b(floral|flowers?|blossoms?|petals?|sakura|cherry|glitter\w*|holographic|flecks?|sparkl\w*|shimmer\w*|pattern\w*|art|decorat\w*|accents?|stickers?|gems?|rhinestones?|crystals?|studs?|stars?|hearts?|bows?|butterfl\w*|designs?|motifs?|marble\w*|chrome|charms?|dots?|stripes?|3d)\b/i
const NAIL = /\b(finger)?nails?\b/i

/** 人物描述里的指甲花样去掉，颜色、长短、形状留着；别的字不动 */
export function plainNails(person: string) {
  return person.split(/([,;.])/).map((part) => {
    if (!NAIL.test(part) || !ART.test(part)) return part
    const [first = '', ...rest] = part.split(/(?=\b(?:with|and|covered in)\b)/i)
    // 前面已经说了指甲，后面「其中一只带亮片」整段去掉，不留半句「with one nail」
    const kept = [first, ...rest].filter((piece, i, all) => !ART.test(piece) || (NAIL.test(piece) && !all.slice(0, i).some((before) => NAIL.test(before))))
    return kept.map((piece) => (NAIL.test(piece) ? piece.replace(new RegExp(`${ART.source}[- ]?`, 'gi'), '') : piece)).join('').replace(/ {2,}/g, ' ').replace(/ $/, '')
  }).join('')
}

/** 人物描述里说指甲的那一小段，没写就是空的 */
export const nailWords = (person: string) => plainNails(person).split(/[,;.]/).find((part) => NAIL.test(part))?.trim() ?? ''

/** 画面里本来没有手的，不能提指甲，一提就会画进来 */
const handless = (action: ViralShotAction, kind: ViralKind) => (action === 'worn' || action === 'turn') && VIRAL_KIND_RULES[kind].handsFree

/** 接在出图提示词后面。masterNo：第一张合格画面是第几张图，没有就是正在画第一张 */
export function samePersonImageLines(input: { person: string; action: ViralShotAction; kind: ViralKind; masterNo?: number }) {
  const hands = !handless(input.action, input.kind)
  const words = nailWords(input.person)
  if (!input.masterNo) return hands ? `NAILS: ${words ? `${words}. ` : ''}The same plain manicure on every finger: no flower, drawing, pattern, glitter, sticker, stone or charm on any nail.` : ''
  const master = `Image ${input.masterNo}`
  return [
    `SAME WOMAN: the viewer sees this picture right after ${master}. Skin tone, hair and clothes match ${master} exactly.${hands ? ` Nails too: same colour, length, shape and finish as in ${master}${words ? ` (if no nail is visible there: ${words})` : ''}, and no flower, pattern, glitter or stone on a nail that is not there in ${master}.` : ''}`,
    `${master} is only for the woman and the place, NEVER for the jewelry: whatever jewelry is seen in it, draw the design only from the product photos.`,
  ].join('\n')
}

/** 接在出视频提示词后面。首帧里常常只露出一点指甲边，后来伸进来的拇指它就自己配个颜色（12-23 项链片：首帧深红，拇指成了裸粉），所以没露出来的也要写死 */
export function steadyNailsLine(action: ViralShotAction, kind: ViralKind, person = '') {
  if (handless(action, kind)) return ''
  const words = nailWords(person)
  return `Every fingernail keeps exactly the colour, length and finish it has in the photo, also when a finger comes close to the phone: no flower, pattern, glitter or stone appears or grows on a nail. All her nails, the thumbs too, are the same polish as the nails seen in the photo${words ? ` (only if the photo shows no nail at all: ${words})` : ''}. A finger or thumb that is hidden or half out of the photo and comes into view later has that same nail colour, never another one.`
}

const EARRING_BROKEN = '(a) two pictures blended over each other, such as a see-through second ear or a doubled earring; (b) the view swings away from the jewelry to a face or bare skin, or lands on the other ear; (c) a hand that is badly deformed, has extra, missing or detached fingers, or in the next frame has become another hand (for example the back of the hand with painted nails turns into an open palm)'
/** 耳环视频比对原来的说法，和 matchCheck.ts 里的默认值一字不差（测试里对着比），只为了能在后面加一句指甲 */
export const EARRING_MATCH_WORDS = { example: 'the bow lost or gained loops, an earring became much bigger, extra parts appeared or disappeared', broken: EARRING_BROKEN }

/**
 * 接在视频比对的「画面坏了」后面，和款式一次问完，不多花看图次数。这里是唯一同时看得到首帧图和视频的地方。
 * 用像素比不行：裸粉指甲和晒到光的手指几乎同一个颜色。
 */
export function videoNailsLine(action: ViralShotAction, kind: ViralKind, person = '') {
  if (handless(action, kind)) return ''
  const words = nailWords(person)
  return `; (nails) the nail polish is plainly another colour than in image 1, for example deep red in image 1 and nude pink in the video, or two nails in one frame have two different polishes that image 1 does not have. For this, look at every fingernail in image 1, also one that is only half visible at the edge, and write its colour in "reference_parts"; in "frames" also write the colour of every nail you see, thumbs above all${words ? `. Only if image 1 shows no nail at all, compare with this description, and only with a colour it names: ${JSON.stringify(words)}` : ''}. A lighter or darker look from sun, shadow, shine, blur or another angle is the same polish, and a nail that is hidden, tiny or unclear is never a fault: when in doubt, not broken`
}

/** 接在画面检查后面，和它一次问完，不多花一次看图 */
export function samePersonCheckLines(person = '') {
  const words = nailWords(person)
  return [
    `Also compare the woman in Image 1 with the woman in Image 2. nails: colour, length, shape and any painted pattern${words ? `; if Image 2 shows no nail, compare with this description: ${JSON.stringify(words)}` : ''}. skin: skin tone. Light, shadow, blur, another angle or a closer view is not a difference. "different" only when a shopper would think it is another person's hand; "unclear" when it cannot be seen.`,
    'Add to the same JSON: "nails":{"image1":"few words","image2":"few words","answer":"same|different|unclear"},"skin":"same|different|unclear"',
  ].join('\n')
}

/** 不一样就返回要改什么，写给下一次出图看 */
export function samePersonFault(reply: any): string {
  const words = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 60) : '')
  if (reply?.nails?.answer === 'different') {
    const [now, want] = [words(reply.nails.image1), words(reply.nails.image2)]
    return `her nails are not the same as in the approved photo of her${now && want ? `: they are "${now}", they must be "${want}"` : ''}`
  }
  return reply?.skin === 'different' ? 'her skin tone is not the same as in the approved photo of her' : ''
}

/** 接在整条检查后面 */
const SAME_NAILS_TEXT = 'Also kind "person": the fingernails clearly change, for example a painted flower or pattern in one shot and plain nails in another, another nail colour, or a pattern that appears or grows on a nail inside one shot. Name the shot where the nails look different from the rest. Light, blur and angle are not a change.'
/** 只说「指甲变了要报」它常常看漏：要它把每个镜头的指甲颜色写出来再下结论 */
export const SAME_NAILS_FINAL = `${SAME_NAILS_TEXT} Before answering, write the nail polish colour seen in each shot, thumbs too, and add it to the same JSON: "nails":{"seen":{"s1":"few words or none"},"odd_shot":"the one shot whose polish is plainly another colour than in the other shots, or empty"}.`

/** 有人说指甲变色时的复核 */
export const NAILS_CLAIM_LINE = 'This is about nail polish: write in frames_show the polish you see on each nail, frame by frame. A nail that looks lighter, darker, shinier or pinker because the phone came closer, the light or the angle changed, or only its tip is in view, has NOT changed. real is true only when the same nails plainly go to another polish colour or pattern.'

/** 裸色、浅粉、透明这些看着是一个颜色；说不准的返回空，交给复核 */
function polishTone(words: string) {
  if (/\b(red|burgundy|wine|maroon|crimson|scarlet|berry)\b/i.test(words)) return 'red'
  if (/\b(black|blue|green|purple|plum|brown|white|silver|gold|yellow|orange|gr[ae]y)\b/i.test(words) || /\b(hot|bright|deep|dark|neon|vivid)\b/i.test(words)) return ''
  return /\b(nude|pink|beige|clear|natural|sheer|transparent|translucent|bare|unpainted|blush|peach|pale)\b/i.test(words) ? 'light' : ''
}
/** 开头就说没有、没看见、看不清 */
const NO_NAIL = /^\s*(none|no|not|unclear|hidden|unseen|invisible|unknown|cannot|can't|n\/?a|nothing)\b|^\W*$/i

/** 整条检查里写了哪个镜头的指甲颜色不一样。那个镜头没写看到指甲，或别的镜头都没看到、都是近似色，就不算 */
export function nailsOddShot(reply: any, shotIds: Iterable<string>) {
  const odd = typeof reply?.nails?.odd_shot === 'string' ? reply.nails.odd_shot.trim() : ''
  const seen = (id: string): string => (typeof reply?.nails?.seen?.[id] === 'string' && !NO_NAIL.test(reply.nails.seen[id]) ? reply.nails.seen[id] : '')
  const ids = [...shotIds]
  const tone = polishTone(seen(odd))
  return ids.includes(odd) && seen(odd) && ids.some((id) => id !== odd && seen(id) && !(tone && polishTone(seen(id)) === tone)) ? odd : undefined
}
