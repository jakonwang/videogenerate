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
  for (const bad of [null, {}, { parts: [] }, { parts: [row('ball', 'same')] }, { parts: [row('a', 'same'), row('b', 'ok'), row('c', ''), row('d', 'same'), row('e', 'no')] }]) assert.equal(pick.parsePickTable(bad), null, JSON.stringify(bad))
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
  // 大半看不清、一样都看不清：再问一次还这样，就是图的事（blind），和没回分开
  for (const parts of [[row('a', 'same'), row('b', 'unclear'), row('c', 'hidden')], [row('ball', 'hidden'), row('bow', 'unclear')]]) {
    const dim = await run({ table: { parts } })
    assert.deepEqual([dim.ok, dim.blind, dim.asked.filter((one) => one === 'compare').length], [null, true, 2])
  }
  let peek = 0
  const clearer = await run({ get table() { return peek++ ? same : { parts: [row('a', 'same'), row('b', 'unclear'), row('c', 'hidden')] } } })
  assert.deepEqual([clearer.ok, clearer.blind], [true, undefined], '第二次看清了照样合格')
  // 有一截在图外：放宽重裁再比一次
  const cut = await run({ table: { parts: [row('a', 'same'), row('d', 'same'), { ...row('c', 'hidden'), new: 'outside the picture' }] } })
  assert.deepEqual([cut.ok, cut.asked.filter((one) => one === 'compare').length], [true, 2])
  // 没答上来：再问一次，还是没有就 null，绝不当合格
  for (const silent of [await run({ table: null }), await run({ table: off, confirm: null }), await run({ pieces: null }), await run({ pieces: {} })]) assert.deepEqual([silent.ok, silent.blind], [null, undefined])
  assert.equal((await run({ table: null })).asked.filter((one) => one === 'compare').length, 2)

  // 新图里问两遍都说没看到首饰 = 看不清；商品图上没看到，怪不到新图
  const sight = async (blank: string) => await checkPick({ realPath, imagePath, kind: 'earring', workDir: join(root, 'work2'), ask: async (prompt, images) => (/^Find every/.test(prompt) ? { pieces: images[0]!.includes(blank) ? [] : [{ box: [450, 450, 520, 520], worn: true }] } : same) })
  assert.deepEqual([(await sight('new.view')).blind, (await sight('real.view')).blind, (await sight('real.view')).ok, (await sight('near')).ok], [true, undefined, null, true])

  // ---- 填的尺寸是不是只量了圈（框照 A-286、A-264、A-291、A-51 的商品图估）
  const size = await import('../src/shared/sizeDoubt')
  const { sizePartsOf } = await import('../src/main/modules/viral-shoot/sizeDoubt')
  const parts = (whole: number, hoop: number | null, ear: number | null = null, hangs = hoop !== null) => size.parseSizeParts(JSON.stringify({ whole: [0, 0, 100, whole], hangs, hoop: hoop && [0, 0, 100, hoop], ear: ear && [0, 0, 100, ear] }))!
  assert.deepEqual(size.sizeDoubtOf(13, parts(158, 87)), { mm: 13, about: 24 })
  assert.deepEqual(size.sizeDoubtOf(13, parts(190, 135)), { mm: 13, about: 18 })
  for (const fine of [parts(150, null), parts(150, 80, null, false)]) assert.equal(size.sizeDoubtOf(13, fine), null, '没吊着东西的不怀疑')
  assert.equal(size.sizeDoubtOf(24, parts(158, 87)), null, '改对了就不怀疑')
  assert.deepEqual(size.sizeDoubtOf(13, parts(240, null, 620)), { mm: 13, about: 24, worn: true })
  assert.equal(size.sizeDoubtOf(13, parts(170, 60, 620)), null, '戴着的只信耳朵，差不到 1.4 倍不怀疑')
  for (const poor of ['', '不知道', '{}', '{"whole":[0,0,0,0]}', '{"whole":[0,0,100,2000]}']) assert.equal(size.parseSizeParts(poor), null)
  assert.equal(size.sizeDoubtText({ mm: 13, about: 24 }), '填的 13 毫米可能只是圈，没算吊坠；看图整只约 24 毫米。量一下从圈顶到坠底，改到商品库会自动接着画；确认没填错就点重新开始')
  // 没回的下次再问；答过的同一张图不再问
  const heard: string[] = []
  const say = (reply: string) => async (_: string, path: string) => { assert.ok(existsSync(path)); heard.push(reply); if (!reply) throw new Error('超时'); return reply }
  assert.equal(await sizePartsOf(realPath, say('')), null)
  const answer = '{"whole":[0,0,100,158],"hangs":true,"hoop":[0,0,100,87],"ear":null}'
  assert.deepEqual([await sizePartsOf(realPath, say(answer)), await sizePartsOf(realPath, say('别问')), heard], [{ whole: 158, hoop: 87 }, { whole: 158, hoop: 87 }, ['', answer]])

  // 平台报错、答的不是 JSON：返回 null，不往外抛
  const target = { kind: 'grsai', baseUrl: 'http://127.0.0.1:1', apiKey: 'x', model: 'm' } as const
  assert.equal(await visionAsk(target, async () => { throw new Error('超时') })('x', []), null)
  assert.equal(await visionAsk(target, async () => 'sorry')('x', []), null)
  assert.deepEqual(await visionAsk(target, async () => '```json\n{"a":1}\n```')('x', []), { a: 1 })
  console.log('viral-pick smoke ok')
}

main().then(() => { rmSync(root, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
