/** 贴真商品照片：同款对得上才贴，别款不贴，圈底被盖住的不露出来。跑：npx tsx test/viral-shoot-real-paste.smoke.ts */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { isCutout, runRealPaste } from '../src/main/modules/viral-shoot/realPasteRun'

const root = mkdtempSync(join(tmpdir(), 'real-paste-'))
const at = (name: string) => join(root, name)
/** 一只斜着看的圈，外面一颗花；beads 换一换就是另一款 */
const ring = (petals: number, fat: number) => {
  const flower = Array.from({ length: petals }, (_, i) => {
    const turn = (i / petals) * Math.PI * 2
    return `<ellipse cx="${70 + Math.cos(turn) * 34}" cy="${150 + Math.sin(turn) * 34}" rx="20" ry="13" transform="rotate(${(turn * 180) / Math.PI} ${70 + Math.cos(turn) * 34} ${150 + Math.sin(turn) * 34})" fill="#eee" stroke="#444" stroke-width="4"/>`
  }).join('')
  return `<ellipse cx="150" cy="160" rx="80" ry="125" fill="none" stroke="#777" stroke-width="${fat}"/><ellipse cx="150" cy="160" rx="80" ry="125" fill="none" stroke="#ddd" stroke-width="${fat - 10}"/>${flower}<circle cx="70" cy="150" r="13" fill="#333"/>`
}
const svg = (body: string, w: number, h: number) => Buffer.from(`<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`)
const main = async () => {
  const [mine, other, solid] = [at('mine.png'), at('other.png'), at('solid.png')]
  await sharp(svg(ring(6, 30), 300, 320)).png().toFile(mine)
  await sharp(svg(`<rect x="60" y="20" width="60" height="280" fill="#ddd" stroke="#444" stroke-width="8"/><circle cx="200" cy="220" r="70" fill="#999" stroke="#222" stroke-width="10"/>`, 300, 320)).png().toFile(other)
  await sharp(mine).flatten({ background: '#fff' }).png().toFile(solid)
  assert.deepEqual([await isCutout(mine), await isCutout(solid)], [true, false], '没抠底的不能贴')

  const scene = at('scene.png')
  const piece = await sharp(mine).resize(225, 240).toBuffer()
  await sharp({ create: { width: 1080, height: 1920, channels: 3, background: { r: 214, g: 172, b: 156 } } }).composite([{ input: piece, left: 430, top: 840 }]).blur(0.8).png().toFile(scene)
  const box: [number, number, number, number] = [(430 / 1080) * 1000, (842 / 1920) * 1000, (655 / 1080) * 1000, (1080 / 1920) * 1000]
  const out = at('out.png')
  const same = await runRealPaste({ image: scene, boxes: [box], photos: [mine], out })
  assert.ok(same.ok && existsSync(out), `同款要贴得上：${same.reason} ${same.score}`)
  const corner = async (path: string) => [...(await sharp(path).extract({ left: 20, top: 20, width: 1, height: 1 }).removeAlpha().raw().toBuffer())]
  assert.deepEqual(await corner(out), await corner(scene), '别处不动')

  const wrong = await runRealPaste({ image: scene, boxes: [box], photos: [other], out: at('wrong.png') })
  assert.ok(!wrong.ok && !existsSync(at('wrong.png')), '别款不贴，也不留文件')
  const broken = await runRealPaste({ image: at('none.png'), boxes: [box], photos: [mine], out: at('none-out.png') })
  assert.equal(broken.ok, false, '图坏了不报错，只是不贴')
  console.log('ok', same.score.toFixed(2), wrong.score.toFixed(2))
}
void main().then(() => 0, (error) => (console.error(error), 1)).then((code) => { rmSync(root, { recursive: true, force: true }); process.exit(code) })
