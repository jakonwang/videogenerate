import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { drawHitSizeGuide } from '../src/main/modules/live-photo/hitSizeGuide'

/** 示意图里红色块的高度要等于真实毫米数：耳朵图 1 毫米 10 像素，盒子图 1 毫米 11 像素 */
async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'hit-guide-'))
  try {
    for (const [key, scale] of [['touch', 10], ['box', 11]] as const) {
      for (const [mm, hangs] of [[10, false], [15, true]] as const) {
        const path = join(dir, `${key}-${mm}.jpg`)
        await drawHitSizeGuide({ key, mm, hangs, outputPath: path })
        const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true })
        let top = Infinity
        let bottom = -1
        for (let i = 0; i < info.width * info.height; i += 1) {
          const [r, g, b] = data.subarray(i * info.channels, i * info.channels + 3)
          if (r > 190 && g < 80 && b < 140) { const y = Math.floor(i / info.width); top = Math.min(top, y); bottom = Math.max(bottom, y) }
        }
        const drawn = (bottom - top + 1) / scale
        assert.ok(Math.abs(drawn - mm) < 0.6, `${key} ${mm} 毫米画成了 ${drawn}`)
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  console.log('live photo hit size guide smoke test passed')
}
main().catch((error) => { console.error(error); process.exit(1) })
