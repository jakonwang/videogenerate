/**
 * 爆款拍法（耳环）：不用参考图，照店里卖得最好的视频的拍法出一条约 11 秒的成片。
 * 三段 6 秒：双手戴上 → 手托首饰盒 → 指尖碰耳朵、微微侧头；做完自动剪成 戴上 / 盒子 / 碰耳朵 / 盒子特写。
 * 只画两张图：耳朵那张裁近就是「戴上」的首帧，盒子单独画一张。
 */
import { EARRING_SNUG_LINE } from './earringSize'
import { parseLooseJson } from './looseJson'

function looseJson(raw: string): Record<string, unknown> | null {
  try {
    const json = parseLooseJson(raw)
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** touch 排第一：先画它，「戴上」从它裁近 */
export type HitShotKey = 'touch' | 'box' | 'puton'
export const HIT_SHOT_KEYS: HitShotKey[] = ['touch', 'box', 'puton']
export const HIT_VIDEO_MODEL_ID = 'xibapi:omni_flash'
export const HIT_CLIP_SEC = 6
/** 一次最多做几条成片 */
export const HIT_MAX_COUNT = 10
/** 每条成片画几张图（重画、改小不算） */
export const HIT_IMAGES_PER_VIDEO = 2

export type HitWho = 'female' | 'male'
export type HitCaption = 'none' | 'vi-VN' | 'en-US' | 'id-ID'
export const HIT_CAPTIONS: HitCaption[] = ['vi-VN', 'en-US', 'id-ID', 'none']

export type HitProductFacts = {
  /** 款式的英文描述：几颗钻、什么图案、哪里是素银 */
  design: string
  /** 商品有黑色、深色部分：盒子用米白绒，不然看不清 */
  dark: boolean
  /** 一只耳环上本来有几块实心黑（黑珐琅、黑石头） */
  darkCount?: number
  /** 有垂下来会晃的部分 */
  hangs: boolean
}

type Look = { who: string; wear: string; place: string; light: string }
/**
 * 都是虚构的成年人；同一批几条轮着用，不会都是一个人。
 * 2026-12-22 对着店里销量前 48 的封面和前 16 的原视频写：基本不露整张脸，从侧后方贴着耳朵拍，有碎发、耳朵泛粉；
 * 场景干净有氛围（暖灯木柜配花、夜晚小店、浅色石墙、白房间一盏灯），皮肤白里透粉。
 * 写成「广告打光、完美侧脸」会一眼 AI；写成「杂乱房间、毛孔」又没氛围、皮肤发黄，用户都否掉了。
 */
const LOOKS: Record<HitWho, Look[]> = {
  female: [
    { who: 'a slim young Vietnamese woman, 23, adult, dark brown hair in a soft loose low bun, fine loose strands around the ear and nape', wear: 'a white lace-trimmed blouse', place: 'a tidy vintage-style room: pale cream wall, one small dark picture frame, a dark wood sideboard with white and pink peonies, all softly out of focus', light: 'warm lamp from the side on the background, soft clear light on the ear and neck so the ear glows a little pink' },
    { who: 'a slim young Vietnamese woman, 24, adult, glossy chestnut-brown hair pulled back with a long curved side fringe', wear: 'a pale pink fine-knit cardigan and a very thin silver chain', place: 'a cosy little restaurant in the evening: dark wood wall and only a few small warm lights far behind, uncluttered', light: 'dark warm background, the skin lit fair and clear by a soft light close to the phone' },
    { who: 'a slim young Vietnamese woman, 22, adult, long straight glossy black hair tucked behind the ear', wear: 'a simple black top and a very thin silver chain', place: 'a quiet powder room with a light grey textured stone wall and nothing else', light: 'soft cool white light from above and in front, clean and slightly moody' },
    { who: 'a slim young Vietnamese woman, 25, adult, black hair in a loose bun with airy flyaway strands', wear: 'a soft white knit sweater', place: 'a clean white room with one glowing cream pleated lamp shade far behind, softly out of focus', light: 'bright soft daylight, white and airy, a little warm glow from the lamp' },
  ],
  male: [
    { who: 'a slim young Vietnamese man, 24, adult, short textured black hair', wear: 'a black hoodie', place: 'a dark tidy bedroom at night with a plain dark curtain', light: 'one soft light from the side, fair skin against the dark background, quiet moody atmosphere' },
    { who: 'a slim young Vietnamese man, 23, adult, slightly long black hair falling beside the ear', wear: 'a plain black round-neck T-shirt', place: 'a dim room with a dark brown wall and one faint warm light far behind', light: 'soft clear light close to the phone, the background almost dark' },
    { who: 'a slim young Vietnamese man, 25, adult, neat short black hair', wear: 'a grey knit sweater', place: 'a clean room with a plain cool-grey wall', light: 'soft daylight from a window on one side, gentle shadow on the other' },
  ],
}
export const hitLook = (who: HitWho, index: number) => LOOKS[who][Math.abs(Math.floor(index)) % LOOKS[who].length]

const nails = (who: HitWho) =>
  who === 'female'
    ? 'small, slim and soft hand of a petite young woman, thin tapered fingers, small smooth knuckles, porcelain-fair skin with pink fingertips, medium-long almond-shaped sheer nude nails'
    : 'slim young hand, long lean fingers, small smooth knuckles, short natural nails'

const SKIN_LINE = 'Skin (important): very fair porcelain-white Vietnamese skin with a cool rosy-pink undertone, clean and smooth, translucent pink on the ear rim, ear lobe and fingertips, like in videos of popular Vietnamese and Korean beauty creators. Never tan, yellow, orange, brown or dull; no freckles, no moles, no blemishes, no wrinkles.'
const PHONE_LINE = 'It must still look like a paused frame of a real video that a girl filmed with her own phone, with the light beauty mode phones have, not like an advert, a studio portrait or a render: phone lens, a trace of noise in the dark parts, small bright highlights, natural fine skin texture at close range, single hairs visible, framing a little off-centre. The place is clean, tidy and pretty, with a mood; no clutter, no mess, no people, no plastic bags.'
const RULE_LINE = 'No text, no logo, no watermark, no border, normal anatomy, five fingers per hand.'
const SOURCE_LINE = 'The attached product photos (all images except the last one) are the real earring and the only source of truth for its design: same motif, same number of stones and parts, same metal colour, plain metal stays plain. They are macro photos and do not show its real size. Do not copy any person, hand, text or background from them.'
const designLine = (facts: HitProductFacts) => (facts.design ? `Earring design: ${facts.design}. Metal that is plain silver or gold must stay bright, light and plain: it reflects a bright room, so no black or dark patch on it.` : 'Metal that is plain must stay bright, light and plain: it reflects a bright room, so no black or dark patch on it.')

/** 首帧图：touch = 耳朵 + 半张脸；box = 手托首饰盒 */
const GUIDE_LINE = (key: 'touch' | 'box') => `The LAST attached image is only a flat size diagram, drawn to scale: ${key === 'touch' ? 'the pale shape is the whole ear, the red shape is the earring in the lobe' : 'the brown square is the open jewelry box seen from above, the two red shapes are the two earrings'}. Copy exactly this size relation, no bigger. Do not copy its colours, flat style or shapes.`

export function buildHitStillPrompt(input: { key: 'touch' | 'box'; who: HitWho; look: number; mm: number; facts: HitProductFacts }) {
  const { who, mm, facts } = input
  const look = hitLook(who, input.look)
  // 出图模型总会画大一点，要得小一些
  const share = Math.round((mm / 62) * 88)
  if (input.key === 'touch') {
    return [
      SOURCE_LINE,
      GUIDE_LINE('touch'),
      `Vertical phone video frame. A friend holds the phone close beside ${look.who}, wearing ${look.wear}, in ${look.place}. Light: ${look.light}.`,
      `Framing: seen from the side and a little from behind. The ear is the subject, about one third of the picture height, slightly above the middle. Below it the neck and part of the shoulder. The side edge of the picture cuts the head off at the temple, just in front of the ear: only a narrow strip of cheek beside the ear is inside the picture, and the rest of the face is outside the frame. Never draw a face with the eye or nose missing or blurred away.`,
      'The ear is small and pretty with a natural shape and a rosy rim and lobe. A few fine loose hairs of different lengths cross the upper ear and float against the background, some of them out of focus. The lobe is free, with ONE earring in it, front side facing the phone, in sharp focus.',
      facts.hangs
        ? `One hand is just coming in from the edge behind the head, at the height of the top of the ear, only one or two fingertips in the picture, slightly blurred by movement, near the hair behind the upper ear; it stays far away from the ear lobe and the earring. Hand: ${nails(who)}.`
        : `One hand is just coming in from the lower ${who === 'female' ? 'corner' : 'edge'}, only the thumb and one or two fingertips in the picture, slightly blurred by movement, clearly smaller than the distance from ear to shoulder; it does not cover the ear or the earring. Hand: ${nails(who)}.`,
      `REAL SIZE (most important): the earring is tiny and delicate, only ${mm} mm from top to bottom. The ear is about 62 mm tall, so the earring is only about ${share}% of the ear height.${mm <= 16 && !facts.hangs ? ' Its decorated front sits on the ear lobe itself and does not hang below it.' : ''}`,
      EARRING_SNUG_LINE,
      designLine(facts),
      SKIN_LINE,
      PHONE_LINE,
      RULE_LINE,
    ].join('\n')
  }
  const boxShare = Math.round((mm / 60) * 80)
  return [
    SOURCE_LINE,
    GUIDE_LINE('box'),
    `Vertical phone video frame. Somebody films their own outstretched hand holding a small open ${facts.dark ? 'ivory leather' : 'walnut'} jewelry box (about 60 mm wide), in ${look.place}, seen from slightly above; the same place is softly out of focus behind it. Only this one hand and wrist are in the picture: no head, no hair, no ear, no neck, no body, no second hand. Light: ${look.light}.`,
    `The box is tilted and a little off-centre and takes about half to two thirds of the picture width. The thumb presses on the front rim, the other fingers hold it from below, partly cut off by the edge of the picture. Inside, on ${facts.dark ? 'cream-white' : 'black'} velvet, sits one pair of tiny earrings side by side, ${facts.dark ? 'both turned slightly to the side so the hoop shape is visible' : 'decorated fronts facing the phone'}, not perfectly parallel, held naturally in the velvet slot.`,
    `REAL SIZE (most important): each earring is only ${mm} mm long, about ${boxShare}% of the box width, with a lot of empty velvet around the pair.`,
    designLine(facts),
    `Hand: ${nails(who)}.`,
    'Exactly two earrings. Physically plausible: gravity points down, nothing floats, nothing sticks to skin.',
    SKIN_LINE,
    PHONE_LINE,
    RULE_LINE,
  ].join('\n')
}

const MOTION: Record<HitShotKey, string> = {
  puton: 'In the first two seconds the hand rises to the ear lobe, and a second hand comes in from the left side. The thumb and index finger of both hands close around the earring, one finger in front of it and one behind the lobe, exactly like someone fastening a small earring. The fingers cover most of the earring and make small careful fastening movements for the rest of the clip, never letting go. The head tilts slightly toward the hands and the loose hairs move a little with it. The camera stays close on the ear.',
  box: 'The hand slowly tilts the open box a little left and right and brings it slightly closer to the phone, so the two tiny earrings catch the light from changing angles. The box stays open. The two earrings stay fixed in the velvet at the same places, standing the same way, and do not slide, turn, grow or multiply. No other hand comes in.',
  touch: 'An index fingertip comes up and lightly flicks the ear lobe just beside the earring once or twice, without covering the earring or touching its lower end, so the earring stays fully visible the whole time. Then the hand drops out of the picture. After that the head tilts by only a few degrees and comes back, and the loose hairs move a little with it. The same ear stays toward the phone at the same place in the picture for the whole clip; the other side of the head is never shown and the face never comes into the picture. The hairstyle stays the same. Nothing new appears on the earring or below it.',
}

/** 带坠的款：手指挡过坠子再露出来，视频模型常多画一颗、变长。手只在耳朵上半边撩头发，耳环全程露着 */
const TOUCH_HANGING = 'The fingertips tuck the loose hair back behind the UPPER part of the ear once, then leave the picture the same way they came, toward the back of the head. The hand stays above the middle of the ear the whole time: it never goes near the ear lobe, the earring or the space below the earring, and nothing ever passes in front of the earring, which stays completely visible in every frame. After that the head tilts by only a few degrees and comes back, and the loose hairs and the hanging part move a little with it. The same ear stays toward the phone at the same place in the picture for the whole clip; the other side of the head is never shown and the face never comes into the picture. The hairstyle stays the same. The earring keeps exactly the same parts and the same length: no second charm, no longer chain, nothing new on it or below it.'

export function buildHitVideoPrompt(key: HitShotKey, facts?: HitProductFacts) {
  return [
    'Casual phone video filmed by a friend in one single continuous take: no cut, no jump, no second angle. The phone is hand-held: small irregular shakes and drift the whole time, the framing is corrected once, never a smooth gliding or stabilised camera move.',
    `The movement is clearly visible, relaxed and a little careless, at normal human speed, never in slow motion: ${key === 'touch' && facts?.hangs ? TOUCH_HANGING : MOTION[key]}`,
    [
      'The jewelry is the same real object as in the photo in every frame: same design, texture, size, metal colour and number of pieces.',
      facts?.design ? `${facts.design}.` : '',
      facts?.hangs ? 'The hanging part swings a little when it moves.' : facts ? 'Nothing hangs from it.' : '',
      'The earring is small and delicate and never gets bigger relative to the ear, box or fingers. A worn hoop stays snug against the ear lobe with no gap; it is never pulled down or away from the lobe. It stays in sharp focus.',
      key === 'box'
        ? 'Same hand, same nails, same box, same place, same light.'
        : 'Same person, same nails, same clothes, same place, same light. Skin stays as fair and pink and the light as moody as in the photo; the loose hairs stay fine and natural. Slim young hands of normal size.',
    ].filter(Boolean).join(' '),
    'Sound: only quiet natural room tone. No speech, no voice, no singing, no music.',
  ].join('\n\n')
}

export const HIT_FACTS_PROMPT = [
  'These are photos of one earring product. Describe its design for an artist who must draw exactly the same item.',
  '"design": one English sentence, at most 45 words: the shape, the motif, the exact number and colour of stones, which parts are plain metal, metal colour. Only what is clearly visible. No brand, no size, no marketing words.',
  '"dark": true when the item itself (not its shadow or background) has black or very dark parts.',
  '"darkCount": how many separate solid black or very dark filled parts ONE earring really has (black enamel, black stones). Shadows, gaps and thin lines do not count.',
  '"hangs": true when a part hangs freely below the hoop or stud and can swing.',
  'Reply with one JSON object only: {"design":"...","dark":false,"darkCount":0,"hangs":false}',
].join('\n')

export function parseHitFacts(raw: string): HitProductFacts | null {
  const json = looseJson(raw)
  const design = String(json?.design ?? '').replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim().slice(0, 400)
  const count = Number(json?.darkCount)
  return design ? { design, dark: json?.dark === true || count > 0, hangs: json?.hangs === true, ...(Number.isInteger(count) && count >= 0 ? { darkCount: count } : {}) } : null
}

/**
 * AI 常把素银反光画成一块实心黑，做成视频就成了黑色装饰。和商品图一起比时看图模型会当成反光放过，
 * 单独看耳环近照圈黑块再数就认得出（2026-12-22 用 A-34 坏图和 3 款好图实测）。
 */
export const hitDarkPrompt = (key: 'touch' | 'box') => [
  key === 'touch'
    ? 'This is a close photo of one earring worn in an ear. Find every solid black or very dark filled area ON the earring itself (enamel, or a dark patch on the metal, whatever the cause).'
    : 'This is a close photo of a pair of earrings in a velvet jewelry box. Find every solid black or very dark filled area ON the earrings themselves (enamel, or a dark patch on the metal, whatever the cause).',
  `${key === 'touch' ? 'Not hair, not skin shadow,' : 'Not the velvet, not the box, not shadow,'} not the gap inside the hoop, not thin lines. Box each separate area tightly as [ymin, xmin, ymax, xmax] on a 0-1000 scale.`,
  'Reply with one JSON object only: {"dark":[{"part":"...","box":[..]}]}; use an empty list when there is none.',
].join('\n')

export function parseHitDark(raw: string): HitBox[] | null {
  const list = looseJson(raw)?.dark
  return Array.isArray(list) ? list.map((entry) => toBox(entry?.box)).filter((box): box is HitBox => Boolean(box)) : null
}

export type HitBox = { x: number; y: number; width: number; height: number }

export const hitLocatePrompt = (key: 'touch' | 'box') =>
  key === 'touch'
    ? [
        'Find things in this photo. Give each box as [ymin, xmin, ymax, xmax] on a 0-1000 scale, tight on the visible edges.',
        '"earring": the earring in the ear lobe. "ear": the whole ear it is worn on.',
        'Reply with one JSON object only: {"earring":[..]|null,"ear":[..]|null}',
      ].join('\n')
    : [
        'Find things in this photo. Give each box as [ymin, xmin, ymax, xmax] on a 0-1000 scale, tight on the visible edges.',
        '"earrings": one box for EACH earring in the jewelry box. "tray": the velvet-lined lower half of the box including its outer rim, without the open lid. "front": the two front corners of that lower half (the edge nearest to the camera, opposite the hinge) as [[y,x],[y,x]] points.',
        'Reply with one JSON object only: {"earrings":[[..],[..]],"tray":[..]|null,"front":[[y,x],[y,x]]|null}',
      ].join('\n')

function toBox(value: unknown): HitBox | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const [y0, x0, y1, x1] = value.map((n) => Number(n) / 1000)
  if (![y0, x0, y1, x1].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) || x1 - x0 < 0.004 || y1 - y0 < 0.004) return null
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** 商品在图里的位置；另给一只耳环画了多少毫米（耳朵高 62、盒子宽 60）。aspect = 宽 / 高 */
export function parseHitLocation(key: 'touch' | 'box', raw: string, aspect: number): { region: HitBox; earrings: HitBox[]; ear?: HitBox; drawnMm?: number; count?: number } | null {
  const json = looseJson(raw)
  if (!json) return null
  if (key === 'touch') {
    const region = toBox(json.earring)
    const ear = toBox(json.ear) ?? undefined
    return region ? { region, earrings: [region], ear, drawnMm: ear ? (region.height / ear.height) * 62 : undefined } : null
  }
  const list = (Array.isArray(json.earrings) ? json.earrings.map(toBox) : []).filter((box): box is HitBox => Boolean(box))
  if (!list.length) return null
  const x = Math.min(...list.map((b) => b.x))
  const y = Math.min(...list.map((b) => b.y))
  const region = { x, y, width: Math.max(...list.map((b) => b.x + b.width)) - x, height: Math.max(...list.map((b) => b.y + b.height)) - y }
  const tray = toBox(json.tray)
  const tallest = Math.max(...list.map((b) => b.height))
  // 盒子斜着拿时外框比盒子宽不少，按外框算会把耳环量小：有前沿两个角就按那条边算（前沿和耳环都按画面高度折算）
  const front = (Array.isArray(json.front) ? json.front : []).map((point) => (Array.isArray(point) ? point.map((n) => Number(n) / 1000) : []))
  const edge = front.length === 2 && front.every((point) => point.length === 2 && point.every((n) => n >= 0 && n <= 1)) ? Math.hypot(front[0][0] - front[1][0], (front[0][1] - front[1][1]) * aspect) : 0
  const boxWidth = tray ? (edge > tray.width * aspect * 0.55 && edge < tray.width * aspect * 1.3 ? edge : tray.width * aspect) : edge
  return { region, earrings: list.sort((p, q) => p.x - q.x), count: list.length, drawnMm: boxWidth ? (tallest / boxWidth) * 60 : undefined }
}

/** 首帧裁近：耳环放在中间偏上。耳环在画面里太小，视频模型会把它画变（2026-12-22 A-67 只有 60 个点高，多长出一颗星） */
export function hitCloseCrop(width: number, height: number, region?: HitBox | null, share = 0.8) {
  const w = Math.round(width * share)
  const h = Math.min(height, Math.round((w * 16) / 9))
  const cx = (region ? region.x + region.width / 2 : 0.62) * width
  const cy = (region ? region.y + region.height / 2 : 0.42) * height
  return {
    left: Math.round(Math.max(0, Math.min(width - w, cx - w * 0.52))),
    top: Math.round(Math.max(0, Math.min(height - h, cy - h * 0.42))),
    width: w,
    height: h,
  }
}

/** 裁近以后，耳环在新画面里的位置 */
export function regionInCrop(region: HitBox, width: number, height: number, crop: { left: number; top: number; width: number; height: number }): HitBox {
  return { x: (region.x * width - crop.left) / crop.width, y: (region.y * height - crop.top) / crop.height, width: (region.width * width) / crop.width, height: (region.height * height) / crop.height }
}

export type HitCutPart = { key: HitShotKey; start: number; length: number; close?: boolean }

/** 剪辑表：总长约 10.75 秒。某段后面变了款（good = 只有前几秒能用）就往前挪、缩短；最短的都放不下返回 null */
export function hitCutPlan(good: Partial<Record<HitShotKey, number>> = {}): HitCutPart[] | null {
  const base: HitCutPart[] = [
    { key: 'puton', start: 0.8, length: 2.5 },
    { key: 'box', start: 0.3, length: 2 },
    { key: 'touch', start: 0.4, length: 4.5 },
    { key: 'box', start: 4, length: 1.75, close: true },
  ]
  const out: HitCutPart[] = []
  for (const part of base) {
    const limit = good[part.key]
    if (!limit || part.start + part.length <= limit) {
      out.push(part)
      continue
    }
    const length = Math.min(part.length, limit)
    if (length < 1.2) return null
    out.push({ ...part, start: Math.max(0, limit - length), length })
  }
  return out
}

const CAPTION_LANGUAGE: Record<Exclude<HitCaption, 'none'>, string> = { 'vi-VN': 'Vietnamese (Vietnam, casual TikTok tone)', 'en-US': 'casual American English', 'id-ID': 'casual Indonesian' }

/** 写字幕的接口没回话时用：不提款式，哪款都说得通 */
export const HIT_CAPTION_FALLBACK: Record<Exclude<HitCaption, 'none'>, [string, string]> = {
  'vi-VN': ['Đeo thử cho mọi người xem nè', 'Nhỏ nhỏ mà cưng ghê'],
  'en-US': ['Okay, trying these on', 'So small and so cute'],
  'id-ID': ['Cobain pakai dulu ya', 'Kecil tapi manis banget'],
}

/** 同一批几条换着角度写，不会都是一句话 */
const CAPTION_ANGLES = ['a pleasant surprise on first try', 'getting ready to go out', 'telling a friend about a small find', 'noticing one tiny detail up close', 'a lazy day look that still feels neat', 'wondering which outfit to pair it with', 'being shy but happy about the look']

export function buildHitCaptionPrompt(input: { language: Exclude<HitCaption, 'none'>; design: string; who: HitWho; angle?: number }) {
  return [
    `Write two very short on-screen lines in ${CAPTION_LANGUAGE[input.language]} for an 11-second earring video by a ${input.who === 'female' ? 'girl' : 'guy'} creator.`,
    input.design ? `The earring: ${input.design}.` : '',
    `Mood: ${CAPTION_ANGLES[Math.abs(Math.floor(input.angle ?? 0)) % CAPTION_ANGLES.length]}. Avoid the most common stock phrases.`,
    'Both lines must make viewers like the earring: warm and flattering. Never say it looks strange, odd, weird, plain, cheap, big or heavy, not even as a joke.',
    'Line 1 is shown while the earring is being put on: an honest spontaneous reaction or a small curiosity. Line 2 is shown while the ear is touched and the head turns: one concrete thing about how it looks when worn.',
    'Each line: at most 30 characters, no emoji, no hashtag, no price, no discount, no product code, no material or quality claims (such as real silver, diamond, allergy-free), no question to buy.',
    'Reply with one JSON object only: {"line1":"...","line2":"..."}',
  ].filter(Boolean).join('\n')
}

export function parseHitCaptions(raw: string): [string, string] | null {
  const json = looseJson(raw)
  const lines = [json?.line1, json?.line2].map((line) => String(line ?? '').replace(/[\r\n]+/g, ' ').replace(/\p{Extended_Pictographic}/gu, '').trim())
  return lines.every((line) => line.length > 1 && [...line].length <= 36) ? (lines as [string, string]) : null
}
