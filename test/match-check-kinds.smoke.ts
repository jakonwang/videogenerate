/**
 * 视频比对「有没有变款」按品类问：首饰和不知道品类的一个字不变，挂绳、其他商品用自己的问法。
 * 看图模型是假的，不产生费用。运行：npx tsx test/match-check-kinds.smoke.ts
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'match-kinds-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const JEWELRY_WORDS = /jewel|earring|\bears?\b|hoop|pavé|\bstones?\b|clasp/i

async function main() {
  const { MATCH_SYSTEM, compareWithReference, matchInstruction, matchKindOf, matchSystem } = await import('../src/main/modules/mix-pool/matchCheck')

  // ---- 首饰逐字不变：改这几个指纹之前先想清楚，首饰的话是真片子试出来的
  const words = { example: 'EXAMPLE', broken: 'BROKEN' }
  assert.deepEqual([MATCH_SYSTEM, matchInstruction(7, 1), matchInstruction(7, 2), matchInstruction(5, 2, words)].map(hash), ['48af41a81ad7a299', '6150a12d512e3b34', '785196217ea2ee11', '70a8b0246dc65a25'], '首饰的比对提示词变了')
  for (const kind of [undefined, 'earring', 'necklace', 'bracelet', 'anklet', 'ring'] as const) {
    assert.equal(matchSystem(kind), MATCH_SYSTEM, String(kind))
    assert.equal(matchInstruction(7, 2, undefined, kind), matchInstruction(7, 2), String(kind))
    assert.equal(matchInstruction(5, 2, words, kind), matchInstruction(5, 2, words), String(kind))
  }

  // ---- 挂绳
  const strap = `${matchSystem('phone_strap')}\n${matchInstruction(7, 2, undefined, 'phone_strap')}`
  assert.doesNotMatch(strap, JEWELRY_WORDS)
  for (const want of [/how many strings/, /bow/, /flower/, /charm/, /tassel/, /colour of the metal ring/, /rough colour of each section/, /Never count the small beads/, /phone case[^.]*NOT extra/, /runs through/, /melts/, /breaks/]) assert.match(strap, want)

  // ---- 其他商品
  const other = `${matchSystem('other')}\n${matchInstruction(7, 1, undefined, 'other')}`
  assert.doesNotMatch(other.replace('seams or stones', ''), JEWELRY_WORDS)
  for (const want of [/outline/, /pattern/, /logo/, /melts/, /runs through/]) assert.match(other, want)

  // 调用方自己的话照样接得上，但「小珠子不数」排在它后面、说明以它为准
  const custom = matchInstruction(7, 2, words, 'phone_strap')
  assert.ok(custom.includes('EXAMPLE') && custom.indexOf('BROKEN') < custom.indexOf('These rules stand above'))
  assert.ok(custom.indexOf('These rules stand above') < custom.indexOf('Never count the small beads'))

  // ---- 认品类：看不出来的不猜
  const kinds: Array<[string, string, string | undefined]> = [
    ['earring', 'A-1', 'earring'], ['general', 'Dây chuyền bạc nữ', 'necklace'], ['general', 'A-291', undefined], ['', '', undefined], ['饰品', 'A-291', undefined],
    ['general', 'Dây đeo điện thoại đính hạt', 'phone_strap'], ['phone_strap', 'S-1', 'phone_strap'], ['general', '水晶手机链', 'phone_strap'], ['手机挂绳', 'S-1', 'phone_strap'],
    ['phone_case', 'S-2', 'other'], ['手机壳', 'S-2', 'other'], ['clothes', 'váy', 'other'], ['general', 'Ốp lưng iPhone', 'other'], ['general', 'Móc khóa hình nhẫn', 'other'],
  ]
  for (const [type, name, want] of kinds) assert.equal(matchKindOf({ type, name }), want, `${type} ${name}`)
  assert.equal(matchKindOf(null), undefined)

  // ---- 真的发出去的话也跟着品类走；挂绳拉近过也不裁
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const videoPath = join(root, 'v.mp4')
  const still = join(root, 's.png')
  await runFfmpeg({ args: ['-y', '-f', 'lavfi', '-i', 'testsrc=s=180x320:r=24:d=2', '-pix_fmt', 'yuv420p', videoPath] })
  await sharp({ create: { width: 180, height: 320, channels: 3, background: '#e0c0b0' } }).png().toFile(still)
  const realFetch = globalThis.fetch
  let body = ''
  globalThis.fetch = (async (_url: any, init: any) => {
    body = String(init?.body || '')
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"same":true,"broken":false,"first_bad_frame":0,"confidence":0.9,"reason":"一致"}' } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  try {
    const ask = async (id: string, kind?: 'earring' | 'phone_strap') => {
      const verdict = await compareWithReference({ baseUrl: 'https://vision.test/v1', apiKey: 'k', model: 'm' } as any, { id, productId: 'p', filePath: videoPath, durationSec: 2, refImagePath: still }, undefined, true, undefined, { frames: 3 }, kind)
      assert.equal(verdict?.same, true)
      const { mixPoolFramesDir } = await import('../src/main/modules/mix-pool/repo')
      const { width, height } = await sharp(join(mixPoolFramesDir('p', `${id}-check`), 'check_1.jpg')).metadata()
      return { body, ratio: width! / height! }
    }
    const plain = await ask('plain')
    assert.ok(plain.body.includes('jewelry QA inspector') && plain.body.includes('reference jewelry section by section'))
    assert.equal((await ask('ear', 'earring')).body.replace(/data:image[^"]*/g, ''), plain.body.replace(/data:image[^"]*/g, ''))
    const hung = await ask('strap', 'phone_strap')
    assert.ok(hung.body.includes('phone strap QA inspector') && !/jewelry/.test(hung.body))
    assert.ok(Math.abs(hung.ratio - 180 / 320) < 0.01, '整张')
    assert.ok(plain.ratio > 0.6, '首饰照旧裁中间')
  } finally {
    globalThis.fetch = realFetch
  }
  console.log('match check kinds smoke test passed')
}
main().then(() => 0, (error) => { console.error(error); return 1 }).then((code) => {
  try { rmSync(root, { recursive: true, force: true }) } catch { /* 临时文件还占着就算了 */ }
  process.exit(code)
})
