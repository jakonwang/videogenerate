/** 像不像原片：解析、结论、截帧、接进挑图。看图是假的，不联网、不花钱。运行：npx tsx test/viral-likeness.smoke.ts */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-likeness-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const { judgeLikeness, likenessPrompt, parseLikeness, LIKENESS_DOUBT } = await import('../src/shared/viralLikeness')
  const { checkLikeness } = await import('../src/main/modules/viral-shoot/likeness')
  const { likenessAsk, withLikeness } = await import('../src/main/modules/viral-shoot/pickGate')
  const { imageStock } = await import('../src/main/modules/viral-shoot/imageStock')
  const { stockPassRate, stockFailStreak } = await import('../src/shared/viralImageStock')
  const { runFfmpeg } = await import('../src/main/modules/viral-shoot/media')
  const sharp = (await import('sharp')).default

  const say = (first: string[], second: string[]) => JSON.stringify(Object.fromEntries([['first', first], ['second', second]].map(([key, [pose, distance, angle]]: any) => [key, { pose, distance, angle }])))
  const judge = (first: string[], second: string[], opening = false) => judgeLikeness(parseLikeness(say(first, second))!, { opening })

  // ---- 解析：只认标签；答得不成样子是没答上来
  for (const bad of ['', '不知道', '{}', say(['held', 'close', 'side'], ['worn', 'close', 'side']), '{"first":{"pose":"worn"}}']) assert.equal(parseLikeness(bad), null, bad)
  assert.deepEqual(parseLikeness(say(['Worn', 'weird', 'unclear'], ['unclear', 'close', 'side'])), { first: { pose: 'worn', distance: null, angle: null }, second: { pose: null, distance: 'close', angle: 'side' } })

  // ---- 结论：大类不同才不合格；远近、角度、碰没碰只提醒；看不清不算不合格
  assert.deepEqual(judge(['rest', 'close', 'top'], ['worn', 'macro', 'side'], true), { ok: false, reason: '和原片拍法不一样：开头原片是拿在手上，这张是戴着', doubts: [] })
  assert.equal(judge(['compare', 'close', 'side'], ['worn', 'close', 'side']).ok, false)
  assert.equal(judge(['worn', 'close', 'side'], ['tray', 'close', 'front']).ok, false)
  assert.deepEqual(judge(['worn', 'close', 'side'], ['turn', 'close', 'side']), { ok: true, doubts: [] })
  const close = judge(['touch', 'medium', 'front'], ['worn', 'macro', 'side'])
  assert.equal(close.ok, true)
  assert.deepEqual(close.doubts, ['动作不同，原片是轻碰，这张是戴着', '远近不同，原片是中景，这张是特写', '角度不同，原片是正面，这张是侧面'].map((line) => LIKENESS_DOUBT + line))
  assert.deepEqual(judge(['unclear', 'close', 'side'], ['worn', 'close', 'side']), { ok: null, doubts: [] })
  assert.match(likenessPrompt('phone_strap'), /show a phone strap/)

  // ---- 真截帧：取的是镜头那一秒；老图没有原片就跳过，不问
  const video = join(root, 'ref.mp4')
  await runFfmpeg({ args: ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=90x160:d=1:r=10', '-f', 'lavfi', '-i', 'color=blue:s=90x160:d=1:r=10', '-filter_complex', 'concat=n=2:v=1', video] })
  const picture = join(root, 'new.png')
  await sharp({ create: { width: 90, height: 160, channels: 3, background: '#0f0' } }).png().toFile(picture)
  const shot = { id: 's1', startSec: 1, endSec: 2, frameSec: 1.5, action: 'worn' as const, setup: 1, framing: '', motion: '', faceVisible: true }
  let asked = 0
  const answers = (raw: string) => async (_system: string, _prompt: string, images: string[]) => {
    asked += 1
    const { data } = await sharp(readFileSync(images[0]!)).resize(1, 1).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    assert.ok(data[2]! > 150 && data[0]! < 100, '第一张是原片 1.5 秒那一帧')
    return raw
  }
  const image = { kind: 'earring' as const, path: picture, referencePath: video, shot }
  const same = say(['worn', 'close', 'side'], ['worn', 'close', 'side'])
  assert.deepEqual(await checkLikeness(image, { workDir: root, ask: answers(same) }), { ok: true, doubts: [] })
  assert.equal(asked, 1)
  assert.equal(await checkLikeness({ ...image, referencePath: undefined }, { workDir: root, ask: answers(same) }), undefined)
  assert.equal(await checkLikeness({ ...image, shot: undefined }, { workDir: root, ask: answers(same) }), undefined)
  assert.equal(asked, 1)
  assert.deepEqual(await checkLikeness(image, { workDir: root, ask: async () => { throw new Error('断网') } }), { ok: null, doubts: [] })
  writeFileSync(join(root, 'broken.mp4'), 'x')
  assert.equal((await checkLikeness({ ...image, referencePath: join(root, 'broken.mp4') }, { workDir: root, ask: answers(same) }))!.ok, null)

  // ---- 故意换过动作的镜头（calm）：frameSec 还指着原片手拿那一帧，大类不同只提醒，不丢图；没换过的照旧不合格
  const handed = say(['pair', 'close', 'front'], ['worn', 'macro', 'side'])
  assert.deepEqual(await checkLikeness({ ...image, shot: { ...shot, calm: true } }, { workDir: root, ask: answers(handed) }), { ok: true, doubts: ['和原片比：这个镜头换过拍法，原片是拿在手上，这张是戴着'] })
  assert.equal((await checkLikeness(image, { workDir: root, ask: answers(handed) }))!.ok, false)

  // ---- 「戴上」：和原片镜头结尾那帧比；原片手里还拿着也算同一种，首饰盒照样不像，我们画成手拿也不像
  const secs: number[] = []
  const puton = { ...image, shot: { ...shot, startSec: 0.6, frameSec: 0.9, endSec: 2, action: 'puton' as const } }
  const compare = async (first: string, second: string, one: typeof image = puton) => (await checkLikeness(one, {
    workDir: root,
    ask: async () => say([first, 'close', 'side'], [second, 'close', 'side']),
    frame: async (_video, sec, out) => { secs.push(sec); await sharp({ create: { width: 9, height: 16, channels: 3, background: '#00f' } }).jpeg().toFile(out) },
  }))!.ok
  assert.deepEqual([await compare('hold', 'worn'), await compare('compare', 'touch'), await compare('worn', 'worn'), await compare('tray', 'worn'), await compare('worn', 'hold')], [true, true, true, false, false])
  assert.equal(await compare('hold', 'worn', image), false, '别的动作不放宽')
  assert.deepEqual([secs[0], secs.at(-1)], [1.8, 1.5])
  assert.deepEqual(await checkLikeness(puton, { workDir: root, ask: answers(handed) }), { ok: true, doubts: [] }, '真截帧拿到的是结尾')

  // ---- 看图模型固定用考过的；通道里没有就用原来的，记一笔
  const seen: string[] = []
  const call = (async (target: { model: string }) => { seen.push(target.model); return 'ok' }) as never
  const warns: string[] = []
  const warn = console.warn
  console.warn = (line: string) => { warns.push(line) }
  await likenessAsk({ kind: 'grsai', baseUrl: 'x', apiKey: 'x', model: 'gemini-3-flash' }, call)('s', 'p', [])
  await likenessAsk({ kind: 'hub', style: 'openai_chat', baseUrl: 'x', apiKey: 'x', model: 'other' }, call)('s', 'p', [])
  console.warn = warn
  assert.deepEqual(seen, ['gpt-6.2-sol', 'other'])
  assert.equal(warns.length, 1)
  assert.match(warns[0]!, /没用上 gpt-6.2-sol，这次是 other/)

  // ---- 接进挑图：没过第二关、关掉了都不再问；不像的带 unlike，按「不怪图」丢掉就不拖累合格率
  const [stored] = await imageStock.add({ batchId: 'b', productId: 'p', productName: 'P', kind: 'earring', card: { suitable: true, reason: '', summary: '', person: 'p', room: 'r', shots: [], captions: [] }, images: [{ shot, path: picture }], referencePath: video, now: 1 } as never)
  const input = { imagePath: stored!.path!, productId: 'p', workDir: root, stop: () => false }
  const good = { ok: true, faults: [], dropped: ['ball: x'] }
  asked = 0
  for (const picked of [{ ...good, ok: false }, { ...good, ok: null }]) assert.equal(await withLikeness(picked, { ...input, ask: answers(same) }), picked)
  assert.equal(await withLikeness(good, { ...input, stop: () => true, ask: answers(same) }), good)
  assert.equal(asked, 0)
  assert.equal(await withLikeness(good, { ...input, ask: answers('不知道') }), good, '没答上来照旧算过')
  assert.deepEqual((await withLikeness(good, { ...input, ask: answers(say(['touch', 'close', 'side'], ['worn', 'close', 'side'])) })).dropped, ['ball: x', '和原片比：动作不同，原片是轻碰，这张是戴着'])
  const unlike = await withLikeness(good, { ...input, ask: answers(say(['pair', 'close', 'front'], ['worn', 'close', 'side'])) })
  assert.deepEqual([unlike.ok, unlike.unlike, unlike.faults], [false, '和原片拍法不一样：原片是拿在手上，这张是戴着', ['和原片拍法不一样：原片是拿在手上，这张是戴着']])
  await imageStock.discard([stored!.id], unlike.unlike!, { now: 2 })
  const list = await imageStock.list('p')
  assert.deepEqual([list[0]!.verdict, list[0]!.dropped, stockFailStreak(list, 'p').length, stockPassRate(list, 'p')], [undefined, unlike.unlike, 0, 0.25])
  assert.ok(existsSync(video))
  console.log('viral-likeness smoke OK')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) }).finally(() => rmSync(root, { recursive: true, force: true }))
