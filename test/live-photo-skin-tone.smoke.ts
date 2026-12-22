import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { fairSkin, skinAverage } from '../src/main/modules/live-photo/skinTone'

/** 皮肤校白：偏黄的皮肤变白变粉，银饰、黑头发、白衣服不动；没有皮肤的图原样 */
async function run() {
  const dir = mkdtempSync(join(tmpdir(), 'vg-skin-'))
  const box = (background: string, left: number) => ({ input: { create: { width: 60, height: 300, channels: 3 as const, background } }, left, top: 0 })
  const path = join(dir, 'a.png')
  await sharp({ create: { width: 600, height: 300, channels: 3, background: 'rgb(208,165,138)' } })
    .composite([box('rgb(190,192,195)', 540), box('rgb(28,24,24)', 420), box('rgb(245,244,240)', 300)]).png().toFile(path)
  const at = async (x: number) => [...(await sharp(path).extract({ left: x, top: 150, width: 1, height: 1 }).raw().toBuffer())]
  const before = [await at(580), await at(450), await at(330)]
  assert.equal(await fairSkin(path, 'female'), true)
  const [r, g, b] = await at(100)
  assert.ok(r > 212 && b > 155 && r - b < 62, `皮肤应变白变粉：${r},${g},${b}`)
  for (const [i, x] of [580, 450, 330].entries()) (await at(x)).forEach((v, c) => assert.ok(Math.abs(v - before[i][c]) <= 3, `第 ${i} 块不该变色`))
  const again = await sharp(path).raw().toBuffer()
  assert.ok(skinAverage(again)![2] > 155)

  const plain = join(dir, 'b.png')
  await sharp({ create: { width: 200, height: 200, channels: 3, background: 'rgb(120,130,140)' } }).png().toFile(plain)
  assert.equal(await fairSkin(plain, 'male'), false)
  console.log('live photo skin tone smoke test passed')
}
void run().catch((error) => { console.error(error); process.exit(1) })
