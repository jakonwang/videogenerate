/**
 * 整张图里耳环常只有一两百个像素，花纹、扣子画不清（12-25：碎银片画成透明方钻、绳纹画成镂空）。
 * 裁下耳环那一块放大，照商品图只重画金属，再贴回原位；别的像素一个不动。
 */
import sharp from 'sharp'

/** 已经占这么宽就不用再放大了 */
const BIG_ENOUGH = 600
/** 贴回去的边和原图差太多，是整块画跑了位 */
const MAX_SEAM = 36
/** 挪开后的差不到原位的这么多，就是画偏了（12-25 拿 17 张真图试：没偏的最低 0.73，偏一成的都在 0.7 以下） */
const MAX_DRIFT = 0.72

export type MetalArea = { left: number; top: number; side: number; /** 耳环在裁下那块里的位置 */ box: { x: number; y: number; w: number; h: number } }

/** 好几只的框并成一个大框，再往外留一圈皮肤、背景给它对照 */
export function metalArea(boxes: number[][], width: number, height: number, /** 够大也要裁：不只是为了看清 */ always = false): MetalArea | null {
  if (!boxes.length || !width || !height) return null
  const at = (no: number, size: number, pick: (...values: number[]) => number) => (pick(...boxes.map((box) => box[no]!)) / 1000) * size
  const [l, t, r, b] = [at(0, width, Math.min), at(1, height, Math.min), at(2, width, Math.max), at(3, height, Math.max)]
  const [w, h] = [r - l, b - t]
  const long = Math.max(w, h)
  if (w < 12 || h < 12 || (!always && (long / width) * 1080 > BIG_ENOUGH)) return null
  const side = Math.round(Math.min(width, height, Math.max(long * 2, long + width * 0.24)))
  const keep = (middle: number, size: number) => Math.round(Math.max(0, Math.min(size - side, middle - side / 2)))
  const [left, top] = [keep((l + r) / 2, width), keep((t + b) / 2, height)]
  return { left, top, side, box: { x: l - left, y: t - top, w, h } }
}

/** 戴着的小圈至少占画面这么宽：再小，视频一动就糊成一团（12-25 A-36 主钻糊成碎钻） */
const WORN_SHARE = 0.155
const MAX_CLOSER = 1.5

/**
 * 戴着的小圈拍远了：裁近一点，最多 1.5 倍。耳环放到偏下的位置，整只耳朵都留在画面里。
 * 够大的、裁了也近不了多少的返回 null
 */
export function closerView(box: number[], width: number, height: number) {
  const [l, t, r, b] = [(box[0]! / 1000) * width, (box[1]! / 1000) * height, (box[2]! / 1000) * width, (box[3]! / 1000) * height]
  const zoom = Math.min(MAX_CLOSER, (WORN_SHARE * width) / Math.max(r - l, b - t, 1))
  if (zoom < 1.12) return null
  const [w, h] = [Math.round(width / zoom), Math.round(height / zoom)]
  const [cx, cy] = [(l + r) / 2, (t + b) / 2]
  const left = Math.round(Math.max(0, Math.min(width - w, l, cx - (cx / width) * w)))
  const top = Math.round(Math.max(0, Math.min(height - h, t, cy - h * 0.62)))
  const at = (x: number, y: number) => [((x - left) / w) * 1000, ((y - top) / h) * 1000] as const
  const [[x0, y0], [x1, y1]] = [at(l, t), at(r, b)]
  return { area: { left, top, width: w, height: h }, box: [x0, y0, x1, y1] as [number, number, number, number] }
}

export async function cutMetal(imagePath: string, area: MetalArea, outPath: string) {
  await sharp(imagePath).extract({ left: area.left, top: area.top, width: area.side, height: area.side }).resize(1024, 1024, { kernel: 'lanczos3' }).jpeg({ quality: 95 }).toFile(outPath)
}

/** 只贴耳环周围一圈，边上羽化。画跑了位的不贴，返回 false */
export async function pasteMetal(imagePath: string, patchPath: string, area: MetalArea, outPath: string, /** 圈底要被手指、绒布盖住：画面本来就要变，贴大一圈，也不比有没有挪位 */ swapped = false): Promise<boolean> {
  const { left, top, side, box } = area
  const base = await sharp(imagePath).removeAlpha().toColourspace('srgb').png().toBuffer()
  const old = await sharp(base).extract({ left, top, width: side, height: side }).raw().toBuffer({ resolveWithObject: true })
  const patch = await sharp(patchPath).resize(side, side, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().toColourspace('srgb').raw().toBuffer()
  const channels = old.info.channels
  const pad = Math.max(side * 0.02, Math.max(box.w, box.h) * (swapped ? 0.26 : 0.12))
  const [x0, y0, x1, y1] = [box.x - pad, box.y - pad, box.x + box.w + pad, box.y + box.h + pad]
  // 只比边上那圈的底色，糊一下再比：头发丝、金属边错一两个像素不算
  const soft = async (data: Buffer) => await sharp(data, { raw: { width: side, height: side, channels } }).blur(Math.max(1, side * 0.012)).raw().toBuffer()
  const [oldSoft, newSoft] = await Promise.all([soft(old.data), soft(patch)])
  // 新的一块挪开 dx、dy 再和原图比
  const gap = (dx: number, dy: number, edge: boolean) => {
    let [sum, count] = [0, 0]
    for (let y = 0; y < side; y += 2) {
      for (let x = 0; x < side; x += 2) {
        const out = Math.max(x0 - x, x - x1, y0 - y, y - y1)
        if (out > pad * 0.5 || (edge && out < -pad * 0.3)) continue
        const [px, py] = [x + dx, y + dy]
        if (px < 0 || py < 0 || px >= side || py >= side) continue
        const [a, b] = [(y * side + x) * channels, (py * side + px) * channels]
        sum += (Math.abs(oldSoft[a]! - newSoft[b]!) + Math.abs(oldSoft[a + 1]! - newSoft[b + 1]!) + Math.abs(oldSoft[a + 2]! - newSoft[b + 2]!)) / 3
        count += 1
      }
    }
    return count ? sum / count : Infinity
  }
  if (gap(0, 0, true) > MAX_SEAM) return false
  // 挪一挪反而对得更齐：耳环画偏了，贴回去会切掉一截
  const here = gap(0, 0, false)
  const steps = [0.04, 0.08, 0.14, 0.2].map((part) => Math.round(side * part))
  const moved = Math.min(...steps.flatMap((n) => [[n, 0], [-n, 0], [0, n], [0, -n], [n, n], [-n, -n], [n, -n], [-n, n]].map(([dx, dy]) => gap(dx!, dy!, false))))
  if (!swapped && here > 3 && moved < here * MAX_DRIFT) return false
  const mask = await sharp(Buffer.from(`<svg width="${side}" height="${side}"><rect width="100%" height="100%" fill="#000"/><rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${y1 - y0}" rx="${pad * 1.5}" fill="#fff"/></svg>`)).blur(Math.max(1, pad * 0.5)).extractChannel(0).raw().toBuffer()
  const over = await sharp(patch, { raw: { width: side, height: side, channels } }).joinChannel(mask, { raw: { width: side, height: side, channels: 1 } }).png().toBuffer()
  await sharp(base).composite([{ input: over, left, top }]).png().toFile(outPath)
  return true
}
