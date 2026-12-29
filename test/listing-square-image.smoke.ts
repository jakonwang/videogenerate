import assert from 'node:assert/strict'
import sharp from 'sharp'
import { squareImage } from '../src/main/modules/listing-drafts/squareImage'

const make = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer()
const sizeOf = async (data: Buffer) => { const { width, height } = await sharp(data).metadata(); return [width, height] }

async function main() {
  const square = await make(1254, 1254, '#c0a080')
  assert.equal(await squareImage(square), square)
  // 实拍竖图：居中裁
  assert.deepEqual(await sizeOf(await squareImage(await make(1024, 1536, '#c0a080'))), [1024, 1024])
  // 白底竖图：补白边，不裁
  assert.deepEqual(await sizeOf(await squareImage(await make(1024, 1536, '#fdfdfd'))), [1536, 1536])
  // 太长的不裁，补边；横图一样处理
  assert.deepEqual(await sizeOf(await squareImage(await make(900, 1600, '#c0a080'))), [1600, 1600])
  assert.deepEqual(await sizeOf(await squareImage(await make(1536, 1024, '#c0a080'))), [1024, 1024])
  // 手机照片带旋转标记也按转正后的算
  const rotated = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: '#c0a080' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
  assert.deepEqual(await sizeOf(await squareImage(rotated)), [1024, 1024])
  console.log('listing-square-image smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
