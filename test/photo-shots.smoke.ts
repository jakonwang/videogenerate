import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { DEFAULT_PHOTO_SHOT_STYLE, buildPhotoShotPrompt, normalizePhotoShotStyle, parsePhotoShotCheck, pickPhotoScene } from '../src/shared/photoShots'

const good = { same: true, size: true, body: true, clean: true, faceless: true, note: '' }

async function main() {
  // 提示词：用户写的原样发出去，固定规则在后面
  const prompt = buildPhotoShotPrompt({ kind: 'wear', scene: '海边栈道', look: '胶片感', product: { category: 'ring', subject: 'heart ring', sizeMm: 9 }, refCount: 2, avoid: '戒面太大' })
  assert.ok(prompt.indexOf('胶片感') < prompt.indexOf('FIXED RULES') && prompt.includes('场景：海边栈道') && prompt.includes('戒面太大') && prompt.includes('RING FIT'))
  const life = (turn: number) => buildPhotoShotPrompt({ kind: 'life', scene: 's', look: 'l', product: { category: 'bracelet', subject: 'b' }, refCount: 1, turn })
  assert.equal(new Set([0, 1, 2, 3, 4, 5].map(life)).size, 6, 'the hand does something else in each life photo')
  assert.ok(life(6) === life(0) && !life(-1).includes('{action}'))
  assert.deepEqual(normalizePhotoShotStyle({ look: ' a \n\n b ', wear: '  ' }), { ...DEFAULT_PHOTO_SHOT_STYLE, look: 'a\nb' }, 'an empty box falls back to the default')
  const scenes = [0, 1, 2].map((n) => pickPhotoScene(DEFAULT_PHOTO_SHOT_STYLE, 'wear', 'p1', n))
  assert.equal(new Set(scenes).size, 3, 'scenes take turns')
  assert.equal(parsePhotoShotCheck('no idea'), null)
  assert.equal(parsePhotoShotCheck('{"same":true}'), null, 'a partial answer is not a pass')
  assert.deepEqual(parsePhotoShotCheck(JSON.stringify({ ...good, size: false })), { ok: false, note: '商品画得太大' })

  const root = await mkdtemp(path.join(os.tmpdir(), 'vg-photo-shots-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const { photoShotsService, setPhotoShotDepsForTest } = await import('../src/main/modules/tiktok-publisher/photoShots')
  const real = path.join(root, 'real.png')
  await sharp({ create: { width: 900, height: 1200, channels: 3, background: '#caa' } }).png().toFile(real)
  const made: Array<{ prompt: string; outputPath: string; imagePaths: string[] }> = []
  let replies: Array<object | 'down'> = []
  let looks = 0
  let measured = 0
  let inUse: string[] = []
  let hold: Promise<void> | null = null
  let breaks: string[] = []
  setPhotoShotDepsForTest({
    credentials: async () => ({}),
    product: async (id) => (id === 'p1' ? { name: 'Pearl', facts: '', images: [real] } : { name: 'Empty', facts: '', images: [] }),
    image: async (input) => { made.push(input); await hold; const broken = breaks.shift(); if (broken) throw Object.assign(new Error(broken.replace('[扣过点]', '')), broken.includes('[扣过点]') ? { maybePaid: true, taskId: 't1' } : {}); if (input.prompt.includes('平台坏了')) throw new Error('余额不足'); await copyFile(real, input.outputPath) },
    size: async () => undefined,
    chat: async (input) => {
      if (input.prompt.includes('You prepare one product')) { looks += 1; return { content: JSON.stringify({ refs: [1], category: 'earring', subject: 'pearl bow earring', name: 'x', sizeMm: { value: 20, stated: true } }) } }
      if (input.prompt.includes('Measure this photo')) { measured += 1; return { content: '{"earring":[[500,500],[700,500]],"ear":[[0,500],[500,500]],"fingers":[]}' } }
      const reply = replies.shift() || good
      if (reply === 'down') throw new Error('timeout')
      return { content: JSON.stringify(reply) }
    },
    inUse: async () => inUse,
    wait: async () => undefined,
  })
  const settle = async () => {
    for (let i = 0; i < 400; i += 1) {
      const { shots } = await photoShotsService.state('p1')
      if (!shots.some((shot) => shot.status === 'pending' || shot.status === 'running')) return shots
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('never finished')
  }
  try {
    await assert.rejects(photoShotsService.start({ productId: 'p2', kinds: ['wear'], each: 1 }), /没有实拍图/)
    await assert.rejects(photoShotsService.start({ productId: 'p1', kinds: [], each: 1 }), /哪种图/)

    await photoShotsService.start({ productId: 'p1', kinds: ['wear', 'hold', 'life'], each: 1 })
    let shots = await settle()
    assert.ok(shots.length === 3 && shots.every((shot) => shot.status === 'done' && existsSync(shot.path!)))
    assert.ok(measured === 1 && made.every((item) => item.prompt.includes('is about 25 mm')), 'an earring without a stated size is measured on the real photo')
    assert.equal(looks, 1, 'the product is looked at once even with three at a time')
    assert.ok(made.every((item) => item.imagePaths[0] === real))

    // 不合格：带着原因重做一次；两次都不行就不给看、不留文件
    made.length = 0
    replies = [{ ...good, same: false, note: '少一颗珍珠' }, good]
    await photoShotsService.start({ productId: 'p1', kinds: ['hold'], each: 1 })
    shots = await settle()
    assert.ok(made.length === 2 && made[1]!.prompt.includes('少一颗珍珠') && !existsSync(made[0]!.outputPath) && shots.filter((shot) => shot.status === 'done').length === 4)
    replies = [{ ...good, size: false }, { ...good, size: false }]
    made.length = 0
    await photoShotsService.start({ productId: 'p1', kinds: ['hold'], each: 1 })
    const failed = (await settle()).find((shot) => shot.status === 'failed')!
    assert.ok(failed.note!.includes('商品画得太大') && !failed.path && made.length === 2 && made.every((item) => !existsSync(item.outputPath)))
    // 重做那次检查服务断了：给用户，但标明没检查成
    replies = ['down']
    await photoShotsService.retry(failed.id)
    const unchecked = (await settle()).find((shot) => shot.id === failed.id)!
    assert.ok(unchecked.status === 'done' && unchecked.unchecked)

    // 选图里能看到，标 AI；没检查成的带标记
    const { photoPicksService, setPhotoPickDepsForTest } = await import('../src/main/modules/tiktok-publisher/photoPicks')
    setPhotoPickDepsForTest({ products: async () => [{ id: 'p1', name: 'Pearl', assets: {}, images: [{ filePath: real }] }] as any })
    const photos = await photoPicksService.photos('p1')
    assert.equal(photos.filter((photo) => photo.source === 'shot' && photo.ai).length, 5)
    assert.equal(photos.filter((photo) => photo.unchecked).length, 1)

    // 图文里用着的只拿掉记录
    const [first, second] = shots.filter((shot) => shot.status === 'done')
    inUse = [first!.path!]
    await photoShotsService.remove(first!.id)
    await photoShotsService.remove(second!.id)
    assert.ok(existsSync(first!.path!) && !existsSync(second!.path!))

    // 出到一半被删：不留文件
    let release = () => undefined as void
    hold = new Promise((resolve) => { release = resolve })
    made.length = 0
    const running = (await photoShotsService.start({ productId: 'p1', kinds: ['life'], each: 1 })).shots[0]!
    while (!made.length) await new Promise((resolve) => setTimeout(resolve, 5))
    await photoShotsService.remove(running.id)
    release()
    hold = null
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.ok(!existsSync(made[0]!.outputPath))

    // 改过的要求马上用上；恢复默认后不留旧的；出错说清原因
    await photoShotsService.saveStyle({ look: '平台坏了' })
    await photoShotsService.start({ productId: 'p1', kinds: ['wear'], each: 1 })
    assert.ok((await settle()).some((shot) => shot.note === '余额不足'))
    assert.deepEqual(await photoShotsService.saveStyle({}), DEFAULT_PHOTO_SHOT_STYLE)
    const { dbFile } = await import('../src/main/lib/paths').catch(() => ({ dbFile: null })) as any
    if (dbFile) assert.equal(JSON.parse(await readFile(dbFile('photo-shots.json'), 'utf8')).style, null)
    // 平台临时失败：自动再发一次；两次都不行说中文；违规和超时不重发
    const tryWith = async (...errors: string[]) => {
      breaks = errors
      made.length = 0
      const before = new Set((await photoShotsService.state('p1')).shots.map((shot) => shot.id))
      await photoShotsService.start({ productId: 'p1', kinds: ['wear'], each: 1 })
      const shot = (await settle()).find((item) => !before.has(item.id))!
      return { tries: made.length, status: shot.status, note: shot.note }
    }
    const broken = '出图失败：generate failed'
    assert.deepEqual(await tryWith(broken), { tries: 2, status: 'done', note: undefined })
    assert.deepEqual(await tryWith('出图提交失败 HTTP 502: bad gateway'), { tries: 2, status: 'done', note: undefined })
    assert.deepEqual(await tryWith(broken, broken), { tries: 2, status: 'failed', note: '平台连着两次没出成，过几分钟再点「重做」' })
    for (const note of ['出图被平台判定内容违规，请换一张参考图', '出图超时（6 分钟没有结果），请稍后重试', '出图提交失败 HTTP 402: 点数不足']) assert.deepEqual(await tryWith(note), { tries: 1, status: 'failed', note })
    // 平台收下以后才出的错：可能扣过点了，不自动再买一张
    assert.deepEqual(await tryWith('[扣过点]出图下载失败 fetch failed'), { tries: 1, status: 'failed', note: '出图下载失败 fetch failed' })
    // 多个款一起出：没实拍图的跳过；能停掉排队的；点数用完后面的一起停
    await assert.rejects(photoShotsService.startBatch({ productIds: [], kinds: ['wear'], each: 1 }), /先勾选/)
    await assert.rejects(photoShotsService.startBatch({ productIds: Array.from({ length: 31 }, (_, i) => `x${i}`), kinds: ['wear'], each: 1 }), /最多选 30/)
    setPhotoShotDepsForTest({ product: async (id) => ({ name: id, facts: '', images: id === 'empty' ? [] : [real] }) })
    const idle = async () => { for (let i = 0; i < 400; i += 1) { const queue = await photoShotsService.queue(); if (!queue.waiting) return queue; await new Promise((resolve) => setTimeout(resolve, 10)) } throw new Error('never idle') }
    assert.deepEqual(await photoShotsService.startBatch({ productIds: ['b1', 'b2', 'empty', 'b1'], kinds: ['wear', 'hold'], each: 1 }), { queued: 4, skipped: ['empty'] })
    await idle()
    for (const id of ['b1', 'b2']) assert.equal((await photoShotsService.state(id)).shots.filter((shot) => shot.status === 'done').length, 2)
    hold = new Promise((resolve) => { release = resolve })
    made.length = 0
    await photoShotsService.startBatch({ productIds: ['b3', 'b4', 'b5'], kinds: ['wear', 'hold', 'life'], each: 1 })
    while (made.length < 3) await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal((await photoShotsService.startBatch({ productIds: ['b4'], kinds: ['wear'], each: 1 })).queued, 0, 'a style already in line is not queued twice')
    await photoShotsService.stopWaiting()
    assert.equal((await photoShotsService.queue()).waiting, 3)
    release()
    hold = null
    await idle()
    assert.equal(made.length, 3)
    await photoShotsService.saveStyle({ look: '平台坏了' })
    made.length = 0
    await photoShotsService.startBatch({ productIds: ['b6', 'b7', 'b8', 'b9'], kinds: ['wear', 'hold', 'life'], each: 3 })
    const broke = await idle()
    assert.ok(broke.products.b9!.failed === 9 && made.length <= 6, 'running out of points stops the line')
    await photoShotsService.saveStyle({})
    console.log('photo-shots smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
