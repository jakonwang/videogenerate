import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { earringTargetMm, keepEarringSize, type EarringSizeDeps } from '../src/main/modules/clone/earringSizeFix'
import { earringShrinkPrompt, parseEarringMm, parseEarringStyleMm } from '../src/shared/earringSize'

const finger = [[0, 0], [100, 0]]
const reply = (earring: number, extra = {}) => JSON.stringify({ earring: [[100, 500], [100 + earring, 500]], ear: null, fingers: [finger, finger], ...extra })

async function main() {
  assert.equal(parseEarringMm(reply(100)), 16)
  assert.equal(parseEarringMm(reply(100, { ear: [[0, 0], [620, 0]] })), 10, '看得到耳朵先按耳朵算')
  assert.equal(parseEarringMm(reply(100, { fingers: [finger, [[0, 0], [400, 0]], finger] })), 16, '标错一根手指不影响')
  assert.equal(Math.round(parseEarringMm(JSON.stringify({ earring: [[0, 0], [0, 100]], fingers: [finger] }), 9 / 16)!), 9, '竖图横向要按比例换算')
  assert.equal(parseEarringMm(reply(100, { fingers: [] })), undefined)
  assert.equal(parseEarringMm('{}'), undefined)
  assert.equal(parseEarringStyleMm('{"style":"huggie","statedMm":null}'), 12)
  assert.equal(parseEarringStyleMm('{"style":"drop","statedMm":31}'), 31)
  assert.equal(parseEarringStyleMm('{"style":"toString"}'), undefined)
  assert.match(earringShrinkPrompt(40, 13), /to 29% of its current/)

  const dir = await mkdtemp(join(tmpdir(), 'earring-size-'))
  const image = join(dir, 'a.png')
  const product = join(dir, 'p.png')
  const paint = (path: string, color: string) => sharp({ create: { width: 300, height: 300, channels: 3, background: color } }).png().toFile(path)
  const red = async () => (await sharp(image).raw().toBuffer())[0]
  try {
    await paint(product, '#ffffff')
    const run = async (sizes: Array<number | Error>, targetMm: number | undefined = 13) => {
      await paint(image, '#000000')
      let edits = 0
      const deps: EarringSizeDeps = {
        chat: async () => { const next = sizes.shift(); if (next instanceof Error) throw next; return { content: next ? reply((next / 16) * 100) : '{}' } },
        edit: async ({ outputPath, imagePaths }) => { edits += 1; assert.deepEqual(imagePaths, [image, product]); await paint(outputPath, `rgb(${edits * 100},0,0)`) },
      }
      const result = await keepEarringSize({ credentials: {} as never, imagePath: image, productImagePath: product, targetMm }, deps)
      assert.deepEqual((await readdir(dir)).sort(), ['a.png', 'p.png'], '不留临时文件')
      return { ...result, edits, red: await red() }
    }
    const ok = await run([14])
    assert.deepEqual([ok.edits, ok.fixed, ok.red], [0, false, 0], '大小对就不动')
    const once = await run([38, 15])
    assert.deepEqual([once.edits, once.fixed, once.tooBig, once.red], [1, true, false, 100])
    const twice = await run([40, 24, 14])
    assert.deepEqual([twice.edits, twice.red], [2, 200], '一次不够再改一次')
    const stubborn = await run([40, 39])
    assert.deepEqual([stubborn.edits, stubborn.fixed, stubborn.tooBig, stubborn.red], [1, false, true, 0], '没变小就保留原图并提醒')
    const gone = await run([40, 3])
    assert.deepEqual([gone.fixed, gone.red], [false, 0], '缩没了不用')
    assert.equal((await run([0])).edits, 0, '量不出来不动')
    assert.deepEqual(await run([new Error('没额度')]), { drawnMm: undefined, fixed: false, tooBig: false, edits: 0, red: 0 }, '看图失败不影响出图')

    let asked = 0
    const style = { chat: async () => ((asked += 1), { content: '{"style":"huggie"}' }), edit: async () => undefined }
    const target = (category: string, text?: string) => earringTargetMm({ credentials: {} as never, productImagePath: product, category, text }, style)
    assert.equal(await target('necklace'), undefined)
    assert.equal(await target('earring', 'approx 18 mm tall'), 18)
    assert.equal(asked, 0, '描述里写了就不看图')
    assert.equal(await target('earring'), 12)
    assert.equal(await target('earring', 'pretty'), 12)
    assert.equal(asked, 1, '同一张商品图只看一次')
    console.log('earring-size-fix ok')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
void main().catch((error) => { console.error(error); process.exitCode = 1 })
