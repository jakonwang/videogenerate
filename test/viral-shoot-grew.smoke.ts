/** 耳环框外凭空长出银色的东西：长出来的抓得到、说得出从第几秒起；手指进来、镜头推近、金色的不乱报。假画面，不花钱。跑：npx tsx test/viral-shoot-grew.smoke.ts */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'grew-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

const main = async () => {
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { trackPiece } = await import('../src/main/modules/viral-shoot/trackPiece')
  const { findGrewOutside, judgeGrew } = await import('../src/main/modules/viral-shoot/grewOutside')

  // ---- 只看数字：连着、够大、旁边没变才算明显
  const run = (sizes: number[], around: number, same = 0.8, joined = true) => [0, ...sizes].map((size, i) => ({ sec: i / 12, size, joined, around, same, like: 0.9 }))
  const jump = [0, 0, 0.8, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9]
  assert.deepEqual(judgeGrew(run(jump, 5), true), { level: 'sure', fromSec: 3 / 12 })
  assert.equal(judgeGrew(run(jump, 5), false).level, 'maybe', '手拿的不直接判坏')
  assert.equal(judgeGrew(run(jump, 18), true).level, 'maybe', '旁边也变了一些')
  assert.equal(judgeGrew(run(jump, 50), true).level, 'none', '旁边全变了：手进来了')
  assert.equal(judgeGrew(run(jump, 5, 0.8, false), true).level, 'none', '没挨着耳环')
  assert.equal(judgeGrew(run([0, 0, 0.8, 0.9, 0, 0, 0, 0, 0, 0], 5), true).level, 'none', '一闪而过')
  assert.notEqual(judgeGrew(run(Array.from({ length: 30 }, (_, i) => i * 0.03), 5), true).level, 'sure', '一点一点变多：镜头推近，框没跟上')
  assert.equal(judgeGrew([], true).level, 'none')

  // ---- 真的画出来看
  const noise = await sharp({ create: { width: 90, height: 160, channels: 3, background: '#caa08c', noise: { type: 'gaussian', mean: 128, sigma: 8 } } }).png().toBuffer()
  // 左边是脖子，右边是头发
  const back = await sharp(noise).resize(720, 1280, { kernel: 'cubic' }).grayscale().toColourspace('srgb').composite([{ input: Buffer.from('<svg width="720" height="1280"><rect width="720" height="1280" fill="#cf9d86" opacity="0.88"/><path d="M380 700H720V1280H330Z" fill="#1c1512"/></svg>') }]).png().toBuffer()
  const metal = (light: string, dark: string) => ({
    ring: `<g fill="${light}" stroke="${dark}" stroke-width="4"><circle cx="60" cy="32" r="22"/><ellipse cx="28" cy="58" rx="24" ry="15"/><ellipse cx="92" cy="58" rx="24" ry="15"/><circle cx="60" cy="60" r="10"/><path d="M60 72L38 104L56 98ZM60 72L82 104L64 98Z"/></g>`,
    tail: `<g fill="${light}" stroke="${dark}" stroke-width="5"><path d="M56 104L22 190L42 180L54 196Z"/><path d="M64 104L98 190L78 180L66 196Z"/><path d="M50 130L40 165M70 130L80 165" /></g>`,
  })
  const silver = metal('#e6e6e8', '#6a6a6d')
  const gold = metal('#e0b04a', '#7a5312')
  const finger = '<g><path d="M70 125L190 120V260H90Q40 200 70 125Z" fill="#e2ab95"/><ellipse cx="78" cy="152" rx="26" ry="42" fill="#e9e4e4" stroke="#a8a0a0" stroke-width="4"/></g>'
  const clip = async (name: string, draw: (i: number) => string) => {
    await Promise.all(Array.from({ length: 48 }, async (_, i) => await sharp(back).composite([{ input: Buffer.from(`<svg width="200" height="280">${draw(i)}</svg>`), left: 300 + i, top: 600 + Math.round(6 * Math.sin(i / 6)) }]).png({ compressionLevel: 1 }).toFile(join(root, `${name}_${String(i).padStart(3, '0')}.png`))))
    const out = join(root, `${name}.mp4`)
    await runFfmpeg({ args: ['-y', '-threads', '2', '-loglevel', 'error', '-framerate', '24', '-i', join(root, `${name}_%03d.png`), '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', out] })
    return out
  }
  const box: [number, number, number, number] = [Math.round((302 / 720) * 1000), Math.round((608 / 1280) * 1000), Math.round((418 / 720) * 1000), Math.round((706 / 1280) * 1000)]
  const look = async (name: string, draw: (i: number) => string, worn = true) => await findGrewOutside({ videoPath: await clip(name, draw), box, worn })

  const grown = await look('grown', (i) => silver.ring + (i >= 16 ? silver.tail : ''))
  assert.equal(grown.level, 'sure', JSON.stringify(grown))
  assert.ok(Math.abs(grown.fromSec! - 16 / 24) < 0.13, `从 ${grown.fromSec} 秒起`)
  const calm = await look('calm', () => silver.ring)
  assert.deepEqual([calm.level, calm.fromSec, calm.skipped], ['none', undefined, undefined], JSON.stringify(calm))
  assert.ok(calm.samples.length > 15 && calm.samples.every(({ size }) => size < 0.1))
  const touched = await look('touched', (i) => silver.ring + (i >= 16 ? finger : ''))
  assert.notEqual(touched.level, 'sure', `手指带着浅色指甲进来：${JSON.stringify(touched)}`)
  const golden = await look('golden', (i) => gold.ring + (i >= 16 ? gold.tail : ''))
  assert.deepEqual([golden.level, golden.skipped], ['none', '不是银色的，看不准'])

  // 跟好的那份传进来，结果一样；没跟上的不乱说
  const path = join(root, 'grown.mp4')
  const again = await findGrewOutside({ videoPath: path, box, worn: true, untilSec: 2, track: await trackPiece(path, box, 2) })
  assert.deepEqual([again.level, again.fromSec], [grown.level, grown.fromSec])
  assert.deepEqual((await findGrewOutside({ videoPath: path, box, worn: true, track: { fps: 0, frames: [], light: [] } })).level, 'none')
  await assert.rejects(findGrewOutside({ videoPath: join(root, 'no.mp4'), box, worn: true }), '没跑成要报错，不能当没毛病')
  console.log('ok')
}
void main().finally(() => rmSync(root, { recursive: true, force: true })).catch((error) => { console.error(error); process.exit(1) })
