/**
 * 挑图第二关：提示词、解析、裁图、整条流程。看图是假的，不联网、不花钱。
 * 运行：npx tsx test/viral-pick.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-pick-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const pick = await import('../src/shared/viralPick')
  const { checkPick, visionAsk } = await import('../src/main/modules/viral-shoot/pickCheck')
  const sharp = (await import('sharp')).default

  // ---- 框：越界、反了、太小的不要
  assert.equal(pick.parsePickPieces({ pieces: [{ box: [100, 100, 300, 400], worn: true }, { box: [300, 100, 100, 400] }, { box: [0, 0, 1200, 5] }, { box: [1, 1, 2, 2] }, null] }).length, 1)
  assert.deepEqual([pick.parsePickPieces(null), pick.parsePickPieces({}), pick.parsePickPieces('x')], [[], [], []])

  // ---- 裁图：正方形、不出界、首饰占的比例一样
  for (const [box, w, h] of [[[0, 0, 100, 200], 1000, 2000], [[900, 900, 1000, 1000], 1080, 1920], [[480, 480, 500, 520], 4000, 3000]] as const) {
    const area = pick.pickCrop([...box] as never, w, h)
    assert.ok(area.width === area.height && area.left >= 0 && area.top >= 0 && area.left + area.width <= w && area.top + area.height <= h, JSON.stringify(area))
  }
  // 近图里的框换算回整张图；一对里挑离原来近的那只；没框到用原来的
  const piece = { box: [400, 400, 500, 500] as [number, number, number, number], worn: true }
  const near = pick.nearestPiece([{ box: [900, 900, 1000, 1000], worn: false }, { box: [400, 400, 600, 600], worn: false }], piece, { left: 300, top: 300, width: 300, height: 300 }, 1000, 1000)
  assert.deepEqual([near.box.map(Math.round), near.worn], [[420, 420, 480, 480], true])
  assert.equal(pick.nearestPiece([], piece, { left: 0, top: 0, width: 9, height: 9 }, 1000, 1000), piece)

  // ---- 提示词：该专门查的都在
  assert.match(pick.pickComparePrompt('earring'), /FRONT of the lobe[\s\S]*BEHIND/)
  assert.match(pick.pickComparePrompt('necklace'), /pendant widths/)
  assert.match(pick.pickComparePrompt('bracelet'), /EACH motif/)
  assert.match(pick.pickComparePrompt('ring'), /bracelet or a chain is different/)
  assert.match(pick.pickViewsLine('earring', { real: 1, now: 2 }), /Image 1 is the REAL[\s\S]*Images 2 and 3 are/)

  // ---- 表：答得不成样子 = 没答上来
  const row = (part: string, verdict: string) => ({ part, real: 'a', new: 'b', verdict })
  for (const bad of [null, {}, { parts: [] }, { parts: [row('ball', 'same')] }, { parts: [row('ball', 'hidden'), row('bow', 'unclear')] }, { parts: [row('a', 'same'), row('b', 'ok'), row('c', ''), row('d', 'same'), row('e', 'no')] }]) assert.equal(pick.parsePickTable(bad), null, JSON.stringify(bad))
  const table = pick.parsePickTable({ parts: [row('ball', 'same'), row('wire', 'Different')], extra: ['none', '', 'a stone beside the bow'] })!
  assert.deepEqual(pick.pickClaims(table), ['wire: the real one has a; the new picture shows b', 'extra in the new picture: a stone beside the bow'])

  // ---- 核对：漏一条就是没答上来
  assert.deepEqual(pick.parsePickConfirm({ checks: [{ no: 2, answer: 'view' }, { no: '1', answer: 'Wrong' }] }, 2), ['wrong', 'view'])
  for (const bad of [null, {}, { checks: [{ no: 1, answer: 'wrong' }] }, { checks: [{ no: 1, answer: 'wrong' }, { no: 2, answer: 'maybe' }] }]) assert.equal(pick.parsePickConfirm(bad, 2), null)

  // ---- 整条流程
  const file = async (name: string, width: number, height: number) => { const path = join(root, name); await sharp({ create: { width, height, channels: 3, background: '#888888' } }).jpeg().toFile(path); return path }
  const [realPath, imagePath] = [await file('real.jpg', 800, 800), await file('new.jpg', 1080, 1920)]
  const same = { parts: [row('ball', 'same'), row('bow', 'same')], extra: [] }
  const off = { parts: [row('ball', 'same'), row('wire', 'different')], extra: [] }
  const run = async (answers: { table?: unknown; confirm?: unknown; pieces?: unknown }) => {
    const asked: string[] = []
    const result = await checkPick({
      realPath, imagePath, kind: 'earring', workDir: join(root, 'work'),
      ask: async (prompt, images) => {
        for (const image of images) assert.ok(existsSync(image))
        if (/^Find every/.test(prompt)) { asked.push('locate'); return 'pieces' in answers ? answers.pieces : { pieces: [{ box: [450, 450, 520, 520], worn: true }] } }
        if (/Someone compared/.test(prompt)) { asked.push('confirm'); return answers.confirm }
        asked.push('compare')
        const { width, height } = await sharp(images[0]!).metadata()
        assert.deepEqual([width, height], [1000, 1000])
        return answers.table
      },
    })
    return { ...result, asked }
  }
  assert.equal((await run({ table: same })).ok, true)
  assert.equal((await run({ table: off, confirm: { checks: [{ no: 1, answer: 'wrong' }] } })).ok, false)
  for (const answer of ['view', 'small']) assert.equal((await run({ table: off, confirm: { checks: [{ no: 1, answer }] } })).ok, true)
  // 有疑点：两遍都说没事才放行，第二遍说有毛病照样拦
  let look = 0
  const wobble = await run({ table: off, get confirm() { return { checks: [{ no: 1, answer: look++ ? 'wrong' : 'view' }] } } })
  assert.deepEqual([wobble.ok, wobble.asked.filter((one) => one === 'confirm').length], [false, 2])
  // 大半看不清：没毛病也不算合格；有一截在图外：放宽重裁再比一次
  assert.equal((await run({ table: { parts: [row('a', 'same'), row('b', 'unclear'), row('c', 'hidden')] } })).ok, null)
  const cut = await run({ table: { parts: [row('a', 'same'), row('d', 'same'), { ...row('c', 'hidden'), new: 'outside the picture' }] } })
  assert.deepEqual([cut.ok, cut.asked.filter((one) => one === 'compare').length], [true, 2])
  // 没答上来：再问一次，还是没有就 null，绝不当合格
  for (const silent of [await run({ table: null }), await run({ table: off, confirm: null }), await run({ pieces: { pieces: [] } })]) assert.equal(silent.ok, null)
  assert.equal((await run({ table: null })).asked.filter((one) => one === 'compare').length, 2)

  // 平台报错、答的不是 JSON：返回 null，不往外抛
  const target = { kind: 'grsai', baseUrl: 'http://127.0.0.1:1', apiKey: 'x', model: 'm' } as const
  assert.equal(await visionAsk(target, async () => { throw new Error('超时') })('x', []), null)
  assert.equal(await visionAsk(target, async () => 'sorry')('x', []), null)
  assert.deepEqual(await visionAsk(target, async () => '```json\n{"a":1}\n```')('x', []), { a: 1 })
  console.log('viral-pick smoke ok')
}

main().then(() => { rmSync(root, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
