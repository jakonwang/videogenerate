import { existsSync } from 'node:fs'
import { mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import type { ModelCredentials } from '../clone/types'
import { resolveShotGroupKind, type JewelryKind, type LivePhotoShotKey } from '../../../shared/livePhotoShots'
import { generateWithGrs } from './pasteReplace'

/**
 * 一张场景图出一组镜头：同一个人、同一个地方、同一次拍的 4 个镜头，直接能混剪成一条。
 * 第 1 个镜头就是场景图本身；第 2 个（手碰首饰）先画，它定下手、指甲和背景，后面两个同时参考这两张图，才像一次拍的。
 * 这里画的还是场景图里原来的首饰，之后每张照常走「拉近 → 清首饰 → 换商品」。
 */
const SHOTS: Record<JewelryKind, Record<Exclude<LivePhotoShotKey, 'main'>, string>> = {
  ear: {
    touch: 'Close view of the same ear from the side. Her own fingertips have just come up and lightly rest on the edge of the ear lobe next to the earring. The earring is fully visible, not covered by the fingers.',
    held: 'Her hand holds the same single earring between thumb and index finger, in front of the same place, about 25 cm from the phone. Only the hand, a bit of sleeve and the blurred room are visible; no face, no ear.',
    angle: 'The same ear seen from a clearly different angle: the phone has moved to a three-quarter back view, so part of the neck and hair behind the ear is visible, and the hands are not. The earring is fully visible.',
  },
  neck: {
    touch: 'Close view of the collarbones and upper chest. Her own fingertips lightly touch the chain beside the pendant. The whole pendant is visible, not covered by the fingers.',
    held: 'Her hand holds the same necklace up, the chain over two fingers and the pendant hanging freely, in front of the same place. Only the hand, a bit of sleeve and the blurred room are visible; no face.',
    angle: 'The same neck and necklace seen from a clearly different angle: the phone has moved to the side, a three-quarter view close to the pendant. The whole pendant is visible.',
  },
  hand: {
    touch: 'Close view of the hand wearing the same jewelry, resting naturally on her own sleeve or lap, while a fingertip of the other hand lightly touches the skin next to it. The jewelry is fully visible.',
    held: 'Her fingers hold the same jewelry (taken off) between thumb and index finger, in front of the same place, about 25 cm from the phone. Only the hand, a bit of sleeve and the blurred room are visible.',
    angle: 'The same hand wearing the same jewelry seen from a clearly different angle: the wrist is turned and the phone is lower. The jewelry is fully visible.',
  },
}

/**
 * 手拿着的首饰不能让它转：写「转几度」模型会转一大圈，把图里看不到的那一面编出来
 * （2026-12-22 看了 18 条，5 条变成戒指、镶钻或多出链子）。只让整只手带着它轻轻晃一点，始终同一面朝镜头。
 * 这版最差的 3 张图保住 2 张；再加「一直捏在指尖、不戴到手指上」并删掉通用提示词里的「转几度」，3 张都没保住，别再往文字上加。
 */
const heldStill = (what: string) =>
  `the raised hand drifts very slightly, as any hand held up in the air does, and the ${what} moves with it as one piece. The fingers do not roll, turn, tilt or re-grip the ${what}: the same side faces the phone in every frame, exactly as in the photo, and its back and inner side never come into view`

/** 每个镜头只做一个真实的小动作，写进视频提示词 */
const MOTIONS: Record<JewelryKind, Record<LivePhotoShotKey, string>> = {
  ear: {
    main: 'her head turns a few degrees, slowly, once; no hand comes in',
    touch: 'the fingertips already at the ear lobe brush along its edge a tiny distance, once; they never cover or move the earring',
    held: heldStill('earring'),
    angle: 'she tilts her head a little to the side, slowly, once; no hand comes in',
  },
  neck: {
    main: 'she breathes calmly and turns her shoulders a few degrees, slowly, once; no hand comes in',
    touch: 'the fingertips already on the chain slide a tiny distance along it, once; they never cover the pendant',
    held: 'the hand stays where it is while the pendant swings very slightly, once',
    angle: 'she turns her shoulders a few degrees, slowly, once; no hand comes in',
  },
  hand: {
    main: 'the hand turns a few degrees, slowly, once',
    touch: 'the fingertip already next to the jewelry strokes the skin a tiny distance, once; it never covers the jewelry',
    held: heldStill('jewelry'),
    angle: 'the wrist turns a few degrees, slowly, once',
  },
}

export function shotMotionLine(productType: string | undefined, key: LivePhotoShotKey) {
  const kind = resolveShotGroupKind(productType)
  return kind ? `In this clip the only movement is: ${MOTIONS[kind][key]}. Nothing else moves. This replaces any other movement described above.` : ''
}

export function buildShotPrompt(kind: JewelryKind, key: Exclude<LivePhotoShotKey, 'main'>, hasAnchor: boolean) {
  return [
    hasAnchor
      ? 'Images 1 and 2 are two photos from one phone session: the same woman, the same minute, the same place. Take one more photo from that session.'
      : 'Image 1 is a photo from a phone session. Take one more photo from the same session: the same woman, the same minute, the same place.',
    `The new photo: ${SHOTS[kind][key]}`,
    'Keep identical: skin tone, hair colour, length and style, clothes and their fabric, nail shape, length and colour, the place, the light direction and its warmth, and the jewelry with its real size against the body.',
    ...(key === 'angle' && kind !== 'hand' ? [] : hasAnchor ? ['Copy the hand, nails and sleeve from image 2.'] : ['Nails: short to medium, natural, nude or plain, unless image 1 already shows nails.']),
    'It is an ordinary phone snapshot, not an advert: normal room light, a slightly messy real background that is a little out of focus, real skin with pores, fine hairs and small uneven tones, framing a bit off-centre. No studio light, no smoothing, no beauty retouch, no extra sparkle.',
    'Everyday jewelry photo of an adult: she is dressed as in image 1 and her face is not in the picture. Come closer than image 1, so the jewelry and what is right around it fill the middle of the frame.',
    key === 'angle' && kind !== 'hand'
      ? 'No hand and no fingers anywhere in this photo: her arms are down.'
      : 'Natural hands with normal fingers, only the hands described above.',
    'No other jewelry. No text, no watermark, no border, no collage: one single photo.',
  ].join('\n')
}

/** 同一组几个任务会同时要「手碰」那张：只画一次 */
const drawing = new Map<string, Promise<string>>()

/**
 * 拿到这个镜头的场景图：画过就直接用，没画过现画。`dir` 整组共用一个。
 * 「手碰」没画成时，「手拿」「换角度」只参考场景图照样画，不跟着失败。
 */
export async function ensureShotScene(input: {
  credentials: ModelCredentials
  scenePath: string
  productType?: string
  dir: string
  key: LivePhotoShotKey
}): Promise<string> {
  if (input.key === 'main') return input.scenePath
  const kind = resolveShotGroupKind(input.productType)
  if (!kind) throw new Error('只有首饰能一次出一组镜头')
  const key = input.key
  const path = join(input.dir, `${key}.png`)
  if (existsSync(path)) return path
  const running = drawing.get(path)
  if (running) return await running
  const job = (async () => {
    const touch = key === 'touch' ? null : await ensureShotScene({ ...input, key: 'touch' }).catch(() => null)
    await mkdir(input.dir, { recursive: true })
    // 每个镜头各存一份，几个任务同时写也不会互相影响
    const scene = join(input.dir, `scene-${key}.jpg`)
    await sharp(input.scenePath).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 94 }).toFile(scene)
    const refs = touch ? [scene, touch] : [scene]
    const drawn = join(input.dir, `${key}-new.png`)
    await generateWithGrs({ credentials: input.credentials, prompt: buildShotPrompt(kind, key, refs.length > 1), imagePaths: refs, aspectRatio: '9:16', outputPath: drawn, uploadKeyPrefix: 'grsai-input/live-photo/shots' })
    await rename(drawn, path)
    return path
  })().finally(() => drawing.delete(path))
  drawing.set(path, job)
  return await job
}
