import sharp from 'sharp'

/** 实拍图裁掉的部分不超过这么多才裁，再多就补边，免得把商品裁没 */
const MAX_CROP = 0.35
const WHITE = 240

/**
 * 商家后台的主图必须是正方形（竖图会被退回「商品主图比例不正确」），出图平台有时不按要求给成 2:3。
 * 白底图补白边（商品一点不裁），实拍图居中裁成方的。已经是方的原样返回。
 */
export async function squareImage(input: Buffer): Promise<Buffer> {
  const upright = await sharp(input).rotate().flatten({ background: '#ffffff' }).toBuffer({ resolveWithObject: true })
  const { width, height } = upright.info
  const long = Math.max(width, height)
  const short = Math.min(width, height)
  if (long - short <= long * 0.01) return input
  if (!(await whiteEdges(upright.data, width, height)) && 1 - short / long <= MAX_CROP) {
    return await sharp(upright.data).resize(short, short, { fit: 'cover', position: 'centre' }).png().toBuffer()
  }
  return await sharp(upright.data).resize(long, long, { fit: 'contain', background: '#ffffff' }).png().toBuffer()
}

/** 四个角都是白的，当作白底图 */
async function whiteEdges(data: Buffer, width: number, height: number) {
  const size = Math.max(1, Math.round(Math.min(width, height) * 0.04))
  for (const [left, top] of [[0, 0], [width - size, 0], [0, height - size], [width - size, height - size]]) {
    const corner = await sharp(data).extract({ left, top, width: size, height: size }).toBuffer()
    const { channels } = await sharp(corner).stats()
    if (channels.slice(0, 3).some((channel) => channel.mean < WHITE)) return false
  }
  return true
}
