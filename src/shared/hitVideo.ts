/**
 * 爆款拍法（耳环）：不用参考图，照店里卖得最好的视频的拍法出一条约 11 秒的成片。
 * 三段 6 秒：双手戴上 → 手托首饰盒 → 指尖碰耳朵、转头露脸；做完自动剪成 戴上 / 盒子 / 碰耳朵 / 盒子特写。
 * 只画两张图：耳朵那张裁近就是「戴上」的首帧，盒子单独画一张。
 */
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

type Look = { who: string; wear: string; place: string }
/** 都是虚构的成年人；同一批几条轮着用，不会都是一个人 */
const LOOKS: Record<HitWho, Look[]> = {
  female: [
    { who: 'a beautiful young Vietnamese woman, 23, adult, sweet girl-next-door look: small soft face, clear dewy fair-pink skin, light natural makeup, rosy cheek, glossy pink lips, long lashes; dark brown hair in a loose low bun with a few fine wisps around the ear', wear: 'a cream knit cardigan over a white top', place: 'a cosy cafe with warm yellow light, blurred wooden shelves and small flowers' },
    { who: 'a stunning young Vietnamese woman, 24, adult, chic city look: small oval face, big bright eyes, straight nose, clear glowing fair skin, fresh makeup with peach blush and soft red lips; glossy dark straight chin-length bob tucked behind the ear', wear: 'a simple black fitted knit top', place: 'a bright modern bedroom with cream walls and a soft warm lamp, blurred' },
    { who: 'a lovely young Vietnamese woman, 22, adult, fresh student look: heart-shaped face, bright smile, clear fair skin, barely-there makeup, soft pink lips; long black hair tied in a high ponytail with a few loose baby hairs', wear: 'a light blue cotton shirt', place: 'a bright living room by a window with sheer curtains and a green plant, blurred' },
    { who: 'an elegant young Vietnamese woman, 25, adult, graceful look: slim face, soft almond eyes, smooth luminous fair skin, neat natural makeup, rose lips; long dark wavy hair swept over the far shoulder so this ear is free', wear: 'a beige ribbed sweater', place: 'a tidy dressing corner with a round mirror and warm light, blurred' },
  ],
  male: [
    { who: 'a very handsome young Vietnamese man, 24, adult, K-pop idol look: sharp jawline, straight nose, clear smooth skin, thick neat eyebrows, textured black hair falling a little over the forehead', wear: 'a plain black hoodie', place: 'a bedroom in the evening with a grey wall and soft side light, blurred' },
    { who: 'a handsome young Vietnamese man, 23, adult, clean fresh look: soft jawline, bright eyes, clear fair skin, neat side-parted dark brown hair', wear: 'a white crew-neck T-shirt', place: 'a bright cafe by the window, blurred' },
    { who: 'a stylish young Vietnamese man, 25, adult, street-fashion look: defined cheekbones, smooth skin, short textured black hair with clean sides', wear: 'a grey knit sweater', place: 'a modern apartment with a warm floor lamp, blurred' },
  ],
}
export const hitLook = (who: HitWho, index: number) => LOOKS[who][Math.abs(Math.floor(index)) % LOOKS[who].length]

const nails = (who: HitWho) =>
  who === 'female'
    ? 'small slender delicate hands, thin tapered fingers, smooth fair pinkish young skin, long almond-shaped glossy sheer nude-pink nails'
    : 'slim elegant hands, long lean fingers, smooth fair young skin, neat short natural nails'

const LOOK_LINE = 'Look: like a well-lit clip from a popular beauty creator on a recent iPhone: bright flattering soft warm light, shallow background blur. A real photo of a real person with natural hair strands and slight skin sheen, not plastic, not a 3D render. No wrinkles, no bulging veins. No text, no logo, no watermark, no border, normal anatomy, five fingers per hand.'
const SOURCE_LINE = 'The attached product photos are the real earring and the only source of truth for its design: same motif, same number of stones and parts, same metal colour, plain metal stays plain. They are macro photos and do not show its real size. Do not copy any person, hand, text or background from them.'
const designLine = (facts: HitProductFacts) => (facts.design ? `Earring design: ${facts.design}. Metal that is plain silver or gold must stay bright and plain, with no black patch from dark reflections.` : 'Metal that is plain must stay bright and plain, with no black patch from dark reflections.')

/** 首帧图：touch = 耳朵 + 半张脸；box = 手托首饰盒 */
export function buildHitStillPrompt(input: { key: 'touch' | 'box'; who: HitWho; look: number; mm: number; facts: HitProductFacts }) {
  const { who, mm, facts } = input
  const look = hitLook(who, input.look)
  const share = Math.round((mm / 62) * 100)
  if (input.key === 'touch') {
    return [
      SOURCE_LINE,
      `Vertical phone photo from the side of ${look.who}, wearing ${look.wear}, in ${look.place}. Head and shoulders in three-quarter side view: part of the face, the jawline, the neck and one completely uncovered ear with ONE earring in the lobe, front side facing the camera, in sharp focus slightly above the middle of the picture. One hand comes in low from the lower right, at the same distance as the neck so it does not look large; the fingertips are near the neck and do not cover the ear or the earring.`,
      `REAL SIZE (most important): the earring is tiny and delicate, only ${mm} mm from top to bottom. The ear is about 62 mm tall, so the earring is only about ${share}% of the ear height.${mm <= 16 && !facts.hangs ? ' Its decorated front sits on the ear lobe itself and does not hang below it.' : ''}`,
      designLine(facts),
      `Hand: ${nails(who)}.`,
      LOOK_LINE,
    ].join('\n')
  }
  const boxShare = Math.round((mm / 60) * 100)
  return [
    SOURCE_LINE,
    `Vertical phone photo in ${look.place}. One hand holds a small open ${facts.dark ? 'black lacquer' : 'walnut'} jewelry box (about 60 mm wide) from below and the side; only the ends of the fingers show around the box. Inside, on ${facts.dark ? 'cream-white' : 'black'} velvet, sits one pair of tiny earrings side by side, decorated fronts facing the camera, held naturally in the velvet slot. The camera looks down at a slight angle, the box is in the middle of the picture and takes about half to two thirds of its width.`,
    `REAL SIZE (most important): each earring is only ${mm} mm long, about ${boxShare}% of the box width, with a lot of empty velvet around the pair.`,
    designLine(facts),
    `Hand: ${nails(who)}.`,
    'Exactly two earrings. Physically plausible: gravity points down, nothing floats, nothing sticks to skin.',
    LOOK_LINE,
  ].join('\n')
}

const MOTION: Record<HitShotKey, string> = {
  puton: 'In the first two seconds the hand rises to the ear lobe, and a second hand comes in from the left side. The thumb and index finger of both hands close around the earring, one finger in front of it and one behind the lobe, exactly like someone fastening a small earring. The fingers cover most of the earring and make small careful fastening movements for the rest of the clip, never letting go. The head tilts slightly toward the hands. The camera stays close on the ear.',
  box: 'The hand slowly tilts the open box a little left and right and brings it slightly closer to the phone, so the two tiny earrings catch the light from changing angles. The box stays open. The two earrings stay fixed in the velvet at the same places, standing the same way, and do not slide, turn, grow or multiply. No other hand comes in.',
  touch: 'An index fingertip gently strokes the ear lobe just beside the earring once, without covering the earring or touching its lower end, so the earring stays fully visible the whole time. Then the hand slowly lowers out of the picture. After that the head tilts very slightly to the side and back, showing the earring. The hairstyle stays exactly as in the photo. Nothing new appears on the earring or below it. The face stays the same and relaxed, with a natural blink and a very faint smile.',
}

export function buildHitVideoPrompt(key: HitShotKey, facts?: HitProductFacts) {
  return [
    'Real phone video filmed by an ordinary person in one continuous take, no cuts. The phone is hand-held with slight natural hand sway.',
    `The movement is clearly visible and calm, at natural human speed: ${MOTION[key]}`,
    [
      'The jewelry is the same real object as in the photo in every frame: same design, texture, size, metal colour and number of pieces.',
      facts?.design ? `${facts.design}.` : '',
      facts?.hangs ? 'The hanging part swings a little when it moves.' : facts ? 'Nothing hangs from it.' : '',
      'The earring is small and delicate and never gets bigger relative to the ear, box or fingers. It stays in sharp focus.',
      key === 'box'
        ? 'Same hand, same nails, same box, same place, same light.'
        : 'Same person, same nails, same clothes, same place, same light. The person is young and good-looking with clear smooth skin and slim delicate hands of normal size; no wrinkles appear.',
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
export const HIT_DARK_PROMPT = [
  'This is a close photo of one earring worn in an ear. Find every solid black or very dark filled area ON the earring itself (enamel, or a dark patch on the metal, whatever the cause).',
  'Not hair, not skin shadow, not the gap inside the hoop, not thin lines. Box each separate area tightly as [ymin, xmin, ymax, xmax] on a 0-1000 scale.',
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
        '"earrings": one box for EACH earring in the jewelry box. "tray": the velvet-lined lower half of the box including its outer rim, without the open lid.',
        'Reply with one JSON object only: {"earrings":[[..],[..]],"tray":[..]|null}',
      ].join('\n')

function toBox(value: unknown): HitBox | null {
  if (!Array.isArray(value) || value.length !== 4) return null
  const [y0, x0, y1, x1] = value.map((n) => Number(n) / 1000)
  if (![y0, x0, y1, x1].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) || x1 - x0 < 0.004 || y1 - y0 < 0.004) return null
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** 商品在图里的位置；touch 另给耳朵，box 另给一只耳环画了多少毫米。aspect = 宽 / 高 */
export function parseHitLocation(key: 'touch' | 'box', raw: string, aspect: number): { region: HitBox; ear?: HitBox; drawnMm?: number; count?: number } | null {
  const json = looseJson(raw)
  if (!json) return null
  if (key === 'touch') {
    const region = toBox(json.earring)
    return region ? { region, ear: toBox(json.ear) ?? undefined } : null
  }
  const list = (Array.isArray(json.earrings) ? json.earrings.map(toBox) : []).filter((box): box is HitBox => Boolean(box))
  if (!list.length) return null
  const x = Math.min(...list.map((b) => b.x))
  const y = Math.min(...list.map((b) => b.y))
  const region = { x, y, width: Math.max(...list.map((b) => b.x + b.width)) - x, height: Math.max(...list.map((b) => b.y + b.height)) - y }
  const tray = toBox(json.tray)
  const tallest = Math.max(...list.map((b) => b.height))
  return { region, count: list.length, drawnMm: tray ? (tallest / (tray.width * aspect)) * 60 : undefined }
}

/** 「戴上」的首帧：从耳朵那张裁近，耳环放在中间偏上，手还在画面里 */
export function hitCloseCrop(width: number, height: number, region?: HitBox | null) {
  const w = Math.round(width * 0.593)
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
