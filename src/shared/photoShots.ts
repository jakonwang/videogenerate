/**
 * 图文缺图时按商品出「手机随拍」图。
 * 用户能改的只有画面要求（PhotoShotStyle，中文，原样发给 AI）；商品款式、真实大小、不出字是固定规则，放在最后压住前面的要求。
 */
import { parseLooseJson } from './looseJson'
import { productSizeRule, type SizeKind } from './productSize'

export const PHOTO_SHOT_KINDS = ['wear', 'hold', 'life'] as const
export type PhotoShotKind = (typeof PHOTO_SHOT_KINDS)[number]
export type PhotoShotStyle = {
  /** 整体感觉 */
  look: string
  /** 每种拍法的场景，一行一个，轮着用 */
  wear: string
  hold: string
  life: string
}
export type PhotoShotStatus = 'pending' | 'running' | 'done' | 'failed'
export type PhotoShot = {
  id: string
  productId: string
  kind: PhotoShotKind
  scene: string
  status: PhotoShotStatus
  path?: string
  /** 没出成或没通过检查的原因 */
  note?: string
  /** 出好了但没检查成，要用户自己看一眼 */
  unchecked?: boolean
  createdAt: number
}
/** 全部款的出图进度：waiting 含正在出的 */
export type PhotoShotsQueue = { waiting: number; products: Record<string, { waiting: number; failed: number }> }
export type PhotoShotsState = { shots: PhotoShot[]; style: PhotoShotStyle; defaults: PhotoShotStyle }
/** AI 看过商品图后记下的样子 */
export type PhotoShotLook = { category: SizeKind; subject: string; sizeMm?: number; /** 大小是资料写明或照着耳朵量的，不是估的 */ sizeSure?: boolean }

export const PHOTO_SHOT_PER_KIND_MAX = 3
/** 一次最多给多少个款出图 */
export const PHOTO_SHOT_BATCH_MAX = 30
export const PHOTO_SHOT_RATIO = '9:16'
const STYLE_MAX = 2000

export const DEFAULT_PHOTO_SHOT_STYLE: PhotoShotStyle = {
  look: [
    '像朋友用普通手机随手拍、直接发到社交平台的照片，没有修过图，不是广告，不是影棚照。',
    '手机镜头的样子：背景只有一点点自然虚化，暗处有轻微噪点，靠窗的地方稍微过曝，颜色不调色，宝石不加闪光和星星特效。',
    '构图稍微偏一点、歪一点，像真人拍的。',
    '越南女生，二十多岁，皮肤是真实的：看得到毛孔、细纹和小绒毛，肤色不完全均匀，有一颗小痣，有几根碎发，不磨皮。',
    '穿日常的衣服，有自然褶皱。背景是真实有人住的地方，只放几样普通东西。',
  ].join('\n'),
  wear: [
    '卧室窗边，柔和的白天光，穿白色棉T恤，后面是衣柜和风扇',
    '家里客厅的白墙前，上午的光从左边照进来，穿灰米色针织上衣',
    '坐在咖啡店靠窗的位置，穿浅蓝色棉衬衫，木头桌椅在后面',
  ].join('\n'),
  hold: [
    '木桌上方，旁边放一杯冰咖啡和一块叠好的布',
    '窗台边，后面是虚化的绿植和窗框',
    '浅色亚麻床单前，早上的自然光',
  ].join('\n'),
  life: [
    '胡志明市街边的咖啡店，阴天，小金属桌，远处有虚化的摩托车',
    '家里的梳妆台前准备出门，桌上有梳子和发圈，穿白衬衫',
    '下午在公园长椅上休息，树荫下的光，穿浅色棉麻上衣',
  ].join('\n'),
}

const clean = (value: unknown) => String(value ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean).join('\n').slice(0, STYLE_MAX)
/** 留空的那一格用默认的 */
export function normalizePhotoShotStyle(input: Partial<PhotoShotStyle> | undefined): PhotoShotStyle {
  const defaults = DEFAULT_PHOTO_SHOT_STYLE
  return { look: clean(input?.look) || defaults.look, wear: clean(input?.wear) || defaults.wear, hold: clean(input?.hold) || defaults.hold, life: clean(input?.life) || defaults.life }
}

/** 场景轮着用：同一个款不重复，不同款从不同的开始 */
export function pickPhotoScene(style: PhotoShotStyle, kind: PhotoShotKind, productId: string, made: number) {
  const scenes = style[kind].split('\n').filter(Boolean)
  const start = [...productId].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7)
  return scenes[(start + made) % scenes.length] || ''
}

/** 生活图里手在做什么，轮着用：都写「拿杯子」的话，款一多就全是拿杯子 */
const HAND_ACTIONS = [
  'resting relaxed on the nearest surface',
  'holding the strap of a plain canvas bag',
  'holding a glass',
  'resting on her knee',
  'fastening a button of her shirt',
  'holding a piece of fruit',
]
const ACTION = '{action}'

/** 取景跟着商品走，不给用户改：改了容易拍不到商品 */
const FRAME: Record<PhotoShotKind, Record<SizeKind, string>> = {
  wear: {
    earring: 'Side view close-up of one ear, jaw and neck, eyes and mouth outside the frame, hair tucked loosely behind the ear, exactly one earring visible on the near ear.',
    necklace: 'Close view of neck and collarbone only, from the chin down, worn at the collarbone, modest neckline.',
    bracelet: 'Close view of her wrist and relaxed hand, worn on the wrist, the decorated part facing the camera.',
    anklet: 'Close view of one ankle and foot only, worn just above the ankle bone, ordinary long trousers or skirt with the hem above it, the decorated part facing the camera.',
    ring: 'The back of her relaxed hand, worn on the ring finger, the ornament facing the camera, hand filling much of the frame.',
    other: 'Worn or used the way it is meant to be used, shot close, face outside the frame.',
  },
  hold: {
    earring: 'The pair lies in her open palm, shot from above, fronts facing the camera.',
    necklace: 'The chain is draped over her fingers, the pendant hangs free and still in front of the palm.',
    bracelet: 'It rests in her open palm, shot from above, the decorated part facing the camera.',
    anklet: 'It rests in her open palm, shot from above, the decorated part facing the camera.',
    ring: 'It lies in the middle of her open palm, shot from above, the ornament facing the camera; only the hand is visible.',
    other: 'Held naturally in one hand at its true size, only the hand visible.',
  },
  life: {
    earring: 'Seen from slightly behind at about 60 cm, face turned away, the near ear with one earring clearly visible, ear and neck filling a good part of the frame.',
    necklace: 'From her chin to the upper chest, shot close so the neck and collarbone fill most of the width and the pendant is easy to see, modest clothes.',
    anklet: 'Her foot in a simple flat shoe on the floor, only ankle, foot and the hem of ordinary long trousers in the frame. Anklet just above the ankle bone, not covered by the hem, shot close, no face.',
    bracelet: `Her hand ${ACTION}, unless the scene says what the hand does. Bracelet on the wrist, not covered by the sleeve, shot close, no face.`,
    ring: `Her hand ${ACTION}, unless the scene says what the hand does. Ring on the ring finger, not hidden, shot close, no face.`,
    other: 'Being used in this place in an ordinary way, shot close, no face.',
  },
}

export function buildPhotoShotPrompt(input: { kind: PhotoShotKind; scene: string; look: string; product: PhotoShotLook; refCount: number; avoid?: string; /** 第几张生活图，用来轮换手的动作 */ turn?: number }) {
  const { kind, product } = input
  return [
    'One vertical 9:16 snapshot. Art direction (Chinese), follow it for mood, light, person and place:',
    input.look,
    `场景：${input.scene}`,
    `Framing: ${FRAME[kind][product.category].replace(ACTION, HAND_ACTIONS[Math.max(0, input.turn || 0) % HAND_ACTIONS.length]!)}`,
    'FIXED RULES, they win over anything above:',
    `The ${input.refCount > 1 ? `${input.refCount} reference images show` : 'reference image shows'} the real product. Use the reference only for the product; do not reuse its person, pose, room, background, frame, logo or text. Copy the product exactly: same number and order of parts, same shapes, stone count, metal color, left-right arrangement and proportions. Do not simplify, add or remove anything; keep parts that are not visible in the reference out of view.`,
    `Product: ${product.subject}.`,
    'Show only this one product, no other jewelry. Metal and stones keep the bright clean color of the reference, not darker or greyer.',
    'Nothing in the picture carries writing: no paper, receipt, notebook, label, sign, book or lit screen, no logo, no watermark.',
    'Never show a whole face. Correct anatomy, five fingers per hand, natural short nails.',
    productSizeRule({ kind: product.category, place: kind === 'hold' ? 'hand' : 'worn', mm: product.sizeMm, text: product.subject }),
    input.avoid ? `The previous attempt was rejected because: ${input.avoid}. Do not repeat that.` : '',
  ].filter(Boolean).join('\n')
}

/** 前 refCount 张是真实商品，最后一张是新图 */
export function buildPhotoShotCheckPrompt(kind: PhotoShotKind, product: PhotoShotLook, refCount: number) {
  const size = productSizeRule({ kind: product.category, place: kind === 'hold' ? 'hand' : 'worn', mm: product.sizeMm, text: product.subject }).split(' The product photos are macro')[0]
  return [
    `Image${refCount > 1 ? `s 1-${refCount} are photos` : ' 1 is a photo'} of one real product. Image ${refCount + 1} is a new picture that must show the same product.`,
    'Inspect the new picture and answer each question strictly but fairly. Ignore differences caused only by camera angle, light or parts hidden from view.',
    '"same": the product has the same shapes, stone counts, parts, order of parts and metal color as the real one (a mirrored earring of a pair is fine).',
    `"size": the product is not drawn more than ${product.sizeSure ? 1.4 : 1.8} times too large for the body part next to it. ${size}${product.sizeSure ? '' : ' That size is only an estimate: if a real photo shows the product worn or held, judge by that proportion instead, and answer false only when it is clearly oversized.'}`,
    '"body": hands, fingers, ears and neck look anatomically correct and the product sits or hangs naturally, chain unbroken (chain ends that leave the frame or are hidden behind the hand are fine).',
    '"clean": no readable or garbled writing, logo or watermark anywhere, and no other jewelry. The two matching pieces of one pair of earrings count as one product, not as extra jewelry.',
    '"faceless": it does not show a whole face with both eyes.',
    'Reply with one JSON object only: {"same":true|false,"size":true|false,"body":true|false,"clean":true|false,"faceless":true|false,"note":"if any is false: what exactly is wrong, Simplified Chinese, under 25 characters, else empty"}',
  ].join('\n')
}

const CHECKS = { same: '款式和原图不一样', size: '商品画得太大', body: '手或身体画得不自然', clean: '画面里有字或多余首饰', faceless: '露出了整张脸' } as const
/** 看不懂回复返回 null（当作没检查成） */
export function parsePhotoShotCheck(raw: string): { ok: boolean; note: string } | null {
  let json: Record<string, unknown> | null = null
  try {
    json = parseLooseJson(raw) as Record<string, unknown> | null
  } catch {
    return null
  }
  if (!json || typeof json !== 'object') return null
  const keys = Object.keys(CHECKS) as Array<keyof typeof CHECKS>
  if (keys.some((key) => typeof json[key] !== 'boolean')) return null
  const bad = keys.filter((key) => json[key] === false)
  return { ok: !bad.length, note: bad.length ? String(json.note || '').trim().slice(0, 60) || CHECKS[bad[0]!] : '' }
}
