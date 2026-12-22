import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { shrinkInPlace } from '../src/main/modules/live-photo/shrinkInPlace'

/** 原地收小：红块按比例变小、中心不动，框外远处一个像素都不变，旁边那只不受影响 */
async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'shrink-'))
  const path = join(dir, 'a.png')
  const W = 600
  const H = 800
  const blocks = [{ left: 180, top: 300, width: 60, height: 160 }, { left: 360, top: 280, width: 60, height: 160 }]
  const paint = async (count: number) => sharp({ create: { width: W, height: H, channels: 3, background: '#e8d8d0' } })
    .composite([{ input: { create: { width: 10, height: 10, channels: 3, background: '#0000ff' } }, left: 5, top: 5 },
      ...blocks.slice(0, count).map(({ left, top, width, height }) => ({ input: { create: { width, height, channels: 3 as const, background: '#d00000' } }, left, top }))]).png().toFile(path)
  const box = (b: typeof blocks[number]) => ({ x: b.left / W, y: b.top / H, width: b.width / W, height: b.height / H })
  const red = async (x0: number, x1: number) => {
    const data = await sharp(path).removeAlpha().raw().toBuffer()
    let [top, bottom, left, right] = [H, -1, W, -1]
    for (let y = 0; y < H; y += 1) for (let x = x0; x < x1; x += 1) {
      if (data[(y * W + x) * 3 + 1] < 110 && data[(y * W + x) * 3] > 150) { top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x) }
    }
    return { width: right - left + 1, height: bottom - top + 1, cx: (left + right + 1) / 2, cy: (top + bottom + 1) / 2, data }
  }
  const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) <= 3, `${what}: ${actual} ≠ ${expected}`)
  try {
    for (const count of [1, 2]) {
      await paint(count)
      const before = await sharp(path).removeAlpha().raw().toBuffer()
      await shrinkInPlace(path, blocks.slice(0, count).map(box), 0.7)
      for (const [i, block] of blocks.slice(0, count).entries()) {
        const now = await red(i ? 300 : 0, i ? W : 300)
        near(now.height, 112, '高')
        near(now.width, 42, '宽')
        near(now.cx, block.left + 30, '中心 x')
        near(now.cy, block.top + 80, '中心 y')
        assert.ok(now.data.subarray(0, W * 3 * 60).equals(before.subarray(0, W * 3 * 60)), '远处不变')
      }
    }
    assert.deepEqual(await readdir(dir), ['a.png'], '不留临时文件')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log('live photo shrink in place smoke test passed')
}
main().catch((error) => { console.error(error); process.exit(1) })
