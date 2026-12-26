/**
 * 爆款复刻新拍法冒烟测试：假平台、假看图，不产生真实调用和费用。
 * 覆盖：拍法卡整理、预计张数、只出图不合格的重出、视频挑好的、变款重出、整条检查只重做坏镜头、重启不重复提交、停止不再花点数。
 * 运行：npx tsx test/viral-shoot.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-shoot-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const { viralShootService, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const { buildVideoSubmitRequest, findVideoModelSpec, resolveVideoParams } = await import('../src/shared/videoModels')

  // ---- 可选秒数的 Omni：一镜到底 12 秒要真的发 12 秒
  const omni = findVideoModelSpec('xibapi:omni_flash')!
  const request = buildVideoSubmitRequest(omni, resolveVideoParams(omni, { prompt: 'x', firstFrameUrl: 'https://a/b.jpg', durationSec: 12, aspectRatio: '9:16' }))
  assert.equal(request.path, '/v1/videos')
  assert.deepEqual([request.body.model, request.body.seconds, request.body.first_last_frame], ['omni_flash', '12', true])

  // ---- 拍法卡
  const raw: any = {
    suitable: true, summary: '一镜到底', person: 'p', room: 'r', captions: ['a', 'b', 'c'],
    shots: [
      { startSec: 0, endSec: 2, frameSec: 1, action: 'puton', setup: 1, framing: 'f', motion: 'm' },
      { startSec: 2, endSec: 4, frameSec: 9, action: 'pair', setup: 1, framing: 'f', motion: 'm' },
      { startSec: 4, endSec: 4.1, action: 'pair', setup: 2, motion: 'too short' },
      { startSec: 4, endSec: 7, action: 'turn', setup: 1, framing: 'f', motion: 'm', faceVisible: true },
    ],
  }
  const card = shared.normalizeViralCard(raw, 8)!
  assert.equal(card.shots.length, 3, '太短的镜头不要')
  assert.equal(card.captions.length, 2)
  assert.equal(card.shots[1]!.frameSec, 3, '取景帧不在镜头里就取中间')
  assert.notEqual(card.shots[0]!.setup, card.shots[1]!.setup, '戴着的和手拿的不能共用一张画面')
  assert.equal(card.shots[0]!.setup, card.shots[2]!.setup)
  assert.deepEqual(shared.viralShootEstimate(card), { images: 4, videos: 3, maxImages: 14, maxVideos: 12 })
  assert.equal(shared.normalizeViralCard({ shots: [] }, 8), null)
  const long = shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 30, action: 'tray', motion: 'm' }] }, 30)!
  assert.equal(long.shots[0]!.endSec, shared.MAX_ONE_TAKE_SEC)

  const overlap = shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 6, action: 'worn', setup: 1, motion: 'Turns. It sparkles like a diamond.' }, { startSec: 1, endSec: 5, action: 'compare', setup: 2, motion: 'm' }, { startSec: 6, endSec: 8, action: 'worn', setup: 1, motion: 'm' }] }, 8)!
  assert.deepEqual(overlap.shots.map((shot) => [shot.startSec, shot.endSec]), [[0, 6], [6, 8]], '重叠的镜头不重复拍')
  assert.equal(overlap.shots[0]!.motion, 'Turns.')
  const films = shared.viralFilms(overlap.shots)
  assert.equal(films.length, 1, '同一画面同一动作只拍一条')
  assert.deepEqual(films[0]!.parts.map((part) => part.offset), [0, 6])
  assert.equal(shared.viralShootEstimate(overlap).videos, 1)

  // ---- 剪哪一段
  assert.deepEqual(shared.viralCutRange(card.shots[0]!, {}, 5), { from: 0.3, to: 2.3, reverse: true })
  const cut = shared.viralCutRange(card.shots[1]!, { goodUntilSec: 2.1 }, 5)
  assert.ok(cut.to <= 2.1 && cut.to - cut.from >= 1.9, '变款前的好画面够长就只用那一段')

  // ---- 提示词
  for (const shot of card.shots) {
    const all = shared.viralVideoPrompt({ shot, design: 'hoop' })
    assert.ok(!/sparkl|glint|diamond|facet/i.test(all), '这些词会让素圈长出钻')
  }
  const prompt = shared.viralImagePrompt({ shot: card.shots[1]!, card, design: 'hoop', mm: 14, hasPose: true, hasMaster: true, productImages: 2 })
  // 带扣的小圈拍近：不照原片的远近，也不写原片的构图
  assert.match(prompt, /Image 1 is only for the light and the angle: come clearly closer/)
  assert.match(prompt, /The one earring is in the middle/)
  assert.ok(!prompt.includes('Image 1 is the framing to copy'))
  const stud = shared.viralImagePrompt({ shot: card.shots[1]!, card, design: 'bow stud', mm: 14, hasPose: true, hasMaster: true, productImages: 2 })
  assert.match(stud, /Image 1 is the framing to copy/)
  assert.doesNotMatch(stud, /macro shot/)
  // 托盘上不写「侧着躺」：主花会跑到圈底
  assert.match(shared.viralImagePrompt({ shot: { ...card.shots[1]!, action: 'tray' }, card, design: 'hoop', hasPose: false, hasMaster: false, productImages: 1 }), /same side as in the product photo/)
  assert.match(prompt, /Image 3 and Image 4 show the real product/)
  assert.equal(shared.hasStones('plain metal hoop. There are no large or tiny stones'), false, '写明没有钻就不能提钻反光')
  assert.equal(shared.hasStones('butterfly with two marquise-cut stones'), true)
  assert.equal(shared.mirrorWords('Hand enters from the Right, moves left.'), 'Hand enters from the left, moves right.', '参考帧翻转了，文字左右也要换')
  const night = shared.viralImagePrompt({ shot: { ...card.shots[1]!, closePct: 85 }, card: { ...card, light: 'phone flash, dark background' }, design: 'hoop', hasPose: false, hasMaster: false, productImages: 1 })
  assert.match(night, /near-black/)

  assert.match(shared.viralShrinkPrompt('pair', 20, 12), /57%[\s\S]*fingertip closer together/, '捏着的要手指一起并拢')
  assert.doesNotMatch(shared.viralShrinkPrompt('rest', 20, 12), /fingertip/)

  assert.equal(shared.viralHandMm({ earring_px: 150, finger_width_px: 200 }), 12)
  assert.equal(shared.viralHandMm({ earring_px: 150, finger_width_px: 0 }), undefined)
  assert.deepEqual(shared.viralHandCrop([0, 0, 200, 100], 1000, 2000), { left: 0, top: 0, width: 440, height: 440 }, '靠边时不裁出画面外')
  assert.equal(shared.viralHandCrop([500, 500, 400, 600], 1000, 2000), undefined)

  // ---- 贴耳长镜头：手一直动到最后，镜头不拉远
  const near = shared.normalizeViralCard({ shots: [
    { startSec: 0, endSec: 8, action: 'touch', setup: 1, motion: 'A finger flicks the earring.', closePct: 60 },
    { startSec: 8, endSec: 15, action: 'worn', setup: 1, motion: 'The hand is gone.', closePct: 60 },
  ] }, 15)!
  assert.deepEqual(near.shots.map((shot) => shot.action), ['touch', 'touch'])
  assert.match(shared.viralVideoPrompt({ shot: near.shots[1]!, design: 'hoop' }), /until the very last frame[\s\S]*never backs away/)
  const calm = shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 8, action: 'worn', setup: 1, motion: 'Head tilts.', closePct: 60 }] }, 8)!
  assert.equal(calm.shots[0]!.action, 'worn', '原片从头到尾没有手，就不硬加手')

  // ---- 校肤色：黄皮肤变粉白，银色、金色、黄衣服不动
  const tone = await import('../src/main/modules/viral-shoot/skinTone')
  assert.ok(tone.skinWeight(210, 155, 135) > 0.9)
  assert.ok(tone.skinWeight(120, 76, 46) > 0.8, '脖子阴影也算皮肤，不能一块粉一块橙')
  for (const [r, g, b] of [[200, 200, 205], [215, 170, 80], [225, 205, 130], [150, 122, 72], [30, 22, 18]] as const) assert.ok(tone.skinWeight(r, g, b) < 0.1, `${r},${g},${b} 不是皮肤`)
  const sharpLib = (await import('sharp')).default
  const patch = join(root, 'skin.png')
  await sharpLib({ create: { width: 300, height: 400, channels: 3, background: { r: 210, g: 155, b: 135 } } })
    .composite([{ input: { create: { width: 60, height: 60, channels: 3, background: { r: 200, g: 200, b: 205 } } }, left: 0, top: 0 }]).png().toFile(patch)
  assert.equal(await tone.matchSkin(patch, { gr: 0.77, br: 0.74 }), true)
  const after = (await tone.measureSkin(patch))!
  assert.ok(Math.abs(after.br - 0.74) < 0.01 && Math.abs(after.gr - 0.77) < 0.01)
  const corner = await sharpLib(patch).extract({ left: 5, top: 5, width: 1, height: 1 }).raw().toBuffer()
  assert.deepEqual([...corner.subarray(0, 3)], [200, 200, 205], '首饰的银色没变')

  assert.equal(shared.viralDesignOk({ same: false, kind: 'stone_count', count_difference: 1 }), true, '一排小钻数差一颗不算变款')
  assert.equal(shared.viralDesignOk({ same: false, kind: 'stone_count', count_difference: 4 }), false)
  assert.equal(shared.viralDesignOk({ same: false, kind: 'stone_shape', count_difference: 0 }), false, '圆钻画成方钻不行')

  // ---- 字幕最多两行（出过一字一行的事故）
  const { captionStyle } = await import('../src/main/modules/viral-shoot/engine')
  const { layoutTitle } = await import('../src/shared/subtitleTitleLayout')
  const layout = layoutTitle('Điểm nhấn nhẹ nhàng cho gương mặt thật là xinh', captionStyle(0.78), (text, size) => text.length * size * 0.5)
  assert.ok(layout.lines.length <= 2, `字幕排成了 ${layout.lines.length} 行`)
  // 折成两行要匀：末行不能只剩一个词，表情跟着前面的词，一行放得下就不折；字号不变
  const split = (line: string, style = captionStyle(0.78)) => layoutTitle(line, style, (text, size) => [...text].length * size * 0.5)
  for (const [line, want] of [
    ['Một chút lấp lánh cho ngày thường', ['Một chút lấp lánh', 'cho ngày thường']],
    ['Nghiêng nhẹ, sao xinh lấp lánh', ['Nghiêng nhẹ,', 'sao xinh lấp lánh']],
    ['Đeo lên là có điểm nhấn xinh ✨', ['Đeo lên là có', 'điểm nhấn xinh ✨']],
    ['Ngắm mãi vẫn thấy mê', ['Ngắm mãi vẫn thấy mê']],
    ['一二三四五六七八九十一二三四五六七八九十一二三四五六', ['一二三四五六七八九十一二三四五六七八九十一二三四五', '六']],
  ] as Array<[string, string[]]>) {
    const { lines, scale } = split(line)
    assert.deepEqual([lines.map((item) => item.text), scale], [want, 1])
    assert.ok(lines.every((item) => item.width <= 732), '不能超出原来的宽度')
  }
  // 批量字幕没开这个，照旧一行塞满再换。这里量宽是假的（每个字半个字号），所以末行是两个音节
  const { balanceLines: _balance, ...batchStyle } = captionStyle(0.78)
  assert.deepEqual(split('Một chút lấp lánh cho ngày thường', batchStyle).lines.map((item) => item.text), ['Một chút lấp lánh cho', 'ngày thường'], '批量字幕没开这个，照旧')

  // ---- 整条流程
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')
  const products = [
    { id: 'p1', name: 'A-1', type: 'earring' },
    { id: 'p2', name: '手机壳', type: 'phone_case' },
    { id: 'p3', name: 'small photo', type: 'earring' },
  ] as never
  const calls = { image: [] as Array<{ setup: number; master?: string; retry?: string }>, submit: [] as string[], compose: 0, final: 0 }
  let hold = false
  let badFirstImage = true
  let platformDown = 0
  let offline = 0
  let kitDown: string[] = []
  const retries: number[] = []
  const made: number[] = []
  let taskNo = 0
  const captionYs: number[] = []
  let videoVerdict: (path: string) => unknown = () => ({ same: true, confidence: 0.9, reason: '一致' })
  let finalProblems: Array<Array<{ shotId?: string; kind?: string; text: string }>> = []
  const captionCalls: string[][] = []
  let captionVerdict: (captions: string[]) => unknown = (captions) => ({ ok: true, captions, reason: '' })
  const composed: string[][] = []
  let clipsUsed: Array<{ path: string; from: number; to: number }> = []
  let rewrite: (input: { captions: string[]; language: string }) => Promise<string[]> = async () => []
  const engine = {
    readyProduct: async (product: any) => ({ product, photoSmall: product.name === 'small photo' }), productFiles: async () => ['p.jpg'],
    checkCaptions: async (input: any) => {
      captionCalls.push(input.captions)
      return captionVerdict(input.captions)
    },
    readCard: async () => structuredClone(card),
    rewriteCaptions: async (input: any) => rewrite(input),
    productKit: async () => {
      if (kitDown.length) throw new Error(kitDown.shift())
      return { images: ['p.jpg', 'z.jpg'], design: 'hoop', mm: 14 }
    },
    makeImage: async (input: any) => {
      if (platformDown > 0) {
        platformDown -= 1
        retries.push(input.platformRetry)
        throw new Error('出图失败：模型维护中，正在处理')
      }
      made.push(input.platformRetry)
      calls.image.push({ setup: input.shot.setup, master: input.masterPath, retry: input.retryReason })
      writeFileSync(input.outPath, 'img')
      return { tooBig: false, images: 1 }
    },
    checkImage: async () => {
      const ok = !badFirstImage
      badFirstImage = false
      return ok ? { ok: true, reason: '', bottom: 0.6 } : { ok: false, reason: 'five stones, should be three' }
    },
    videoModels: async () => ['m1', 'm2'],
    submitVideo: async (input: any) => {
      if (offline > 0) { offline -= 1; throw new Error('无法连接云端服务：fetch failed') }
      calls.submit.push(`${input.shot.id}:${input.modelId}`)
      return `t${++taskNo}`
    },
    queryVideo: async () => (hold ? { status: 'running' } : { status: 'succeeded', url: 'u' }),
    download: async (_url: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async (input: any) => videoVerdict(input.videoPath),
    compose: async (input: any) => {
      calls.compose += 1
      captionYs.push(input.captionY)
      composed.push(input.captions)
      clipsUsed = input.clips
      writeFileSync(input.outPath, 'final')
    },
    checkFinal: async () => finalProblems[calls.final++] ?? [],
    clipSeconds: async () => 5,
  } as never
  setViralShootTestDependencies({ engine, listProducts: async () => products, pollMs: 1 })

  const until = async (id: string, statuses: string[]) => {
    for (let i = 0; i < 500; i += 1) {
      const job = (await viralShootService.list()).find((item) => item.id === id)
      if (job && statuses.includes(job.status)) return job
      await wait(5)
    }
    throw new Error(`等不到 ${statuses}: ${JSON.stringify((await viralShootService.list()).find((item) => item.id === id))}`)
  }
  const phoneCase = await viralShootService.create({ referencePath: reference, productId: 'p2' })
  assert.equal(phoneCase.kind, 'other', '不是首饰的按其他商品做')
  await until(phoneCase.id, ['ready'])
  await viralShootService.remove(phoneCase.id)
  await assert.rejects(viralShootService.create({ referencePath: join(root, 'no.mp4'), productId: 'p1' }), /找不到/)

  const tiny = await viralShootService.create({ referencePath: reference, productId: 'p3' })
  assert.equal((await until(tiny.id, ['ready'])).photoSmall, true, '商品图太小：点开始之前就提醒')
  await viralShootService.remove(tiny.id)

  const first = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  assert.equal((await until(first.id, ['ready'])).photoSmall, undefined)
  assert.equal(calls.image.length, 0, '没点开始前不能花点数')
  finalProblems = [[{ shotId: 's2', text: '钻多了一颗' }], []]
  await viralShootService.start(first.id, { captions: ['新字幕'] })
  const done = await until(first.id, ['done', 'review', 'failed'])
  assert.equal(done.status, 'done', done.error)
  assert.deepEqual(done.card!.captions, ['新字幕'])
  assert.deepEqual(calls.image.map((item) => [item.setup, Boolean(item.master), item.retry]), [[1, false, undefined], [1, false, 'five stones, should be three'], [1, false, 'five stones, should be three'], [card.shots[1]!.setup, true, undefined]])
  assert.equal(calls.submit.length, 4, '每个镜头先一条，手动的也一样；只有坏镜头补一条')
  assert.equal(calls.compose, 2)
  assert.equal(done.takes.s2!.filter((take) => take.status === 'bad').length, 1)
  assert.deepEqual(done.usage, { images: 4, videos: 4 }, '第一张不合格后两张一起画，花的都记上')
  assert.deepEqual(Object.keys(done.images).sort(), ['1', String(card.shots[1]!.setup)], '一起画的那张不留在记录里')

  // ---- 一闪而过的坏帧：视频照用，拼的时候剪掉那几帧
  videoVerdict = () => ({ same: true, confidence: 0.9, reason: '', cuts: [{ from: 1, to: 1.1 }] })
  const flicker = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(flicker.id, ['ready'])
  await viralShootService.start(flicker.id)
  assert.equal((await until(flicker.id, ['done', 'review', 'failed'])).status, 'done')
  const pieces = clipsUsed.filter((clip) => clip.path === clipsUsed[0]!.path)
  assert.ok(pieces.length >= 2 && !clipsUsed.some((clip) => clip.from < 1.05 && clip.to > 1.05), JSON.stringify(clipsUsed))
  videoVerdict = () => ({ same: true, confidence: 0.9, reason: '一致' })

  // ---- 全部变款：换模型补，最多 4 条，如实失败；重试后重新给机会且不拿旧的坏视频充数
  calls.submit.length = 0
  videoVerdict = () => ({ same: false, confidence: 0.9, reason: '变成了花' })
  const second = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(second.id, ['ready'])
  await viralShootService.start(second.id)
  const failed = await until(second.id, ['failed'])
  assert.match(failed.error!, /变成了花/)
  // 每个镜头最多 4 条；一个镜头用完 4 条还不行，成片就凑不齐了，别的镜头不再补
  assert.ok(calls.submit.length >= 4 && calls.submit.length <= 12, String(calls.submit.length))
  assert.ok(calls.submit.filter((item) => item.endsWith('m2')).length >= 3, '补的时候换模型')
  videoVerdict = () => ({ same: true, confidence: 0.9, reason: '' })
  const imagesBefore = calls.image.length
  await viralShootService.retry(second.id)
  assert.equal((await until(second.id, ['done', 'failed'])).status, 'done')
  assert.equal(calls.image.length, imagesBefore, '合格的图不重出')

  // ---- 平台维护不算画坏：等着换模型再试，连着 5 次也不会整条失败
  platformDown = 5
  const waited = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(waited.id, ['ready'])
  await viralShootService.start(waited.id)
  assert.equal((await until(waited.id, ['done', 'failed'])).status, 'done', '平台恢复后要接着做完')
  assert.deepEqual(retries, [0, 1, 2, 3, 4])
  assert.ok(made.includes(5) && made.at(-1) === 0, '画出来以后，下一张从便宜的模型重新来')

  // ---- 看商品图时平台超时：等一等再看；一直超时、或图本来就看不清，照实失败
  const looking = async (errors: string[]) => {
    kitDown = errors
    const { id } = await viralShootService.create({ referencePath: reference, productId: 'p1' })
    await until(id, ['ready'])
    await viralShootService.start(id)
    const ended = await until(id, ['done', 'failed'])
    const left = kitDown.length
    kitDown = []
    return [ended.status, left]
  }
  const slow = '视觉模型请求超时（120s）'
  assert.deepEqual(await looking([slow, slow, slow]), ['done', 0])
  assert.deepEqual(await looking([slow, slow, slow, slow, slow]), ['failed', 1])
  assert.deepEqual(await looking(['没看清商品的款式，请给商品换一张清楚的正面图', slow]), ['failed', 1])

  // ---- 交视频时断网：等一等再交，不占每个镜头的次数
  offline = 8
  calls.submit.length = 0
  const lost = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(lost.id, ['ready'])
  await viralShootService.start(lost.id)
  const back = await until(lost.id, ['done', 'failed'])
  assert.equal(back.status, 'done', back.error)
  assert.equal(offline, 0)
  assert.ok(Object.values(back.takes).flat().every((take) => take.status !== 'failed'), '断网不留下失败的视频')

  // ---- 检查没给结果不能当合格
  videoVerdict = () => null
  const unchecked = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(unchecked.id, ['ready'])
  await viralShootService.start(unchecked.id)
  assert.match((await until(unchecked.id, ['failed'])).error!, /没检查成/)
  videoVerdict = () => ({ same: true, confidence: 0.9, reason: '' })

  // ---- 重启：已提交的继续等，不重复提交
  hold = true
  calls.submit.length = 0
  const third = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(third.id, ['ready'])
  await viralShootService.start(third.id)
  while (calls.submit.length < 3) await wait(5)
  await wait(30)
  resetViralShootForTest()
  await wait(50) // 等旧的一轮停下，真实重启时它随进程一起没了
  hold = false
  assert.equal((await until(third.id, ['done', 'failed'])).status, 'done')
  assert.equal(calls.submit.length, 3, '重启后不能再提交一遍')

  // ---- 停止：不再提交
  hold = true
  calls.submit.length = 0
  const fourth = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(fourth.id, ['ready'])
  await viralShootService.start(fourth.id)
  while (calls.submit.length < 3) await wait(5)
  await viralShootService.stop(fourth.id)
  await wait(60)
  hold = false
  assert.equal((await until(fourth.id, ['stopped'])).status, 'stopped')
  await viralShootService.retry(fourth.id)
  assert.equal((await until(fourth.id, ['done', 'failed'])).status, 'done')
  assert.equal(calls.submit.length, 3, '停下前交的还能接着用')

  // ---- 整条检查说有问题但指不出镜头：留给人看，不当做好了
  finalProblems = []
  finalProblems[calls.final] = [{ text: '有一个看图模型没看成' }]
  const fifth = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(fifth.id, ['ready'])
  await viralShootService.start(fifth.id)
  const review = await until(fifth.id, ['done', 'review', 'failed'])
  assert.equal(review.status, 'review')
  assert.ok(review.finalPath)
  await viralShootService.remove(fifth.id)
  assert.ok(!(await viralShootService.list()).some((item) => item.id === fifth.id))

  // ---- 字幕挡住商品：只换字幕位置重新合成，不重出视频
  const [submitsBefore, composeBefore] = [calls.submit.length, calls.compose]
  finalProblems[calls.final] = [{ shotId: 's2', kind: 'covered', text: '字幕挡住耳环' }]
  const moved = await viralShootService.create({ referencePath: reference, productId: 'p1' })
  await until(moved.id, ['ready'])
  await viralShootService.start(moved.id)
  const movedDone = await until(moved.id, ['done', 'review', 'failed'])
  assert.equal(movedDone.status, 'done')
  assert.equal(calls.submit.length - submitsBefore, 3)
  assert.equal(calls.compose - composeBefore, 2)
  assert.ok(Object.values(movedDone.takes).flat().every((take) => take.status === 'ok'))
  assert.notEqual(captionYs.at(-1), captionYs.at(-2))

  // ---- 字幕和商品核对：说错的改写，改写的再核对一遍；改不对、核对出错都换通用句，片子照做
  assert.equal(shared.viralCaptionVerdict({ captions: ['a'] }), null, '没按格式回答不能当没问题')
  assert.equal(shared.viralCaptionVerdict({ ok: true, claims: [{ words: 'nơ', ok: false }], captions: ['a'] })!.ok, false)
  assert.match(shared.viralCardPrompt({ durationSec: 5, frameSecs: [1], cuts: [], product: 'x' }), /OUR product photos/)
  const [bow, butterfly, safe] = ['Một chiếc nơ xinh bên tai', 'Cánh bướm xinh bên tai', shared.viralSafeCaption('Vietnamese')]
  const plainCard = card.captions
  card.captions = [bow]
  const runCaption = async (verdict: typeof captionVerdict) => {
    captionVerdict = verdict
    captionCalls.length = 0
    const job = await viralShootService.create({ referencePath: reference, productId: 'p1', autoStart: true })
    const ended = await until(job.id, ['done', 'review', 'failed'])
    assert.equal(ended.status, 'done', ended.error)
    assert.deepEqual(composed.at(-1), ended.card!.captions, '烧进片子的就是核对过的')
    return ended
  }
  const fixBow = ([line]: string[]) => (line === bow ? { ok: false, captions: [butterfly], reason: '蝴蝶写成了蝴蝶结' } : { ok: true, captions: [line], reason: '' })
  const fixedJob = await runCaption(fixBow)
  assert.deepEqual(fixedJob.card!.captions, [butterfly])
  assert.deepEqual(fixedJob.captionCheck, { result: 'rewritten', reason: '蝴蝶写成了蝴蝶结', original: [bow] })
  assert.deepEqual(captionCalls, [[bow], [butterfly]])
  // 直接开拍的也查：片里没有张开手，字幕却说「摊开手」（A-282、A-68）。核对前就换掉，不拿错的去问
  const heldActions = card.shots.map((shot: any) => shot.action)
  card.shots.forEach((shot: any) => { shot.action = 'worn' })
  card.captions = ['Xòe tay là thấy']
  const offHand = await runCaption((captions) => ({ ok: true, captions, reason: '' }))
  assert.deepEqual([offHand.card!.captions, offHand.captionCheck!.result, offHand.captionCheck!.original], [[shared.viralSafeCaption('Vietnamese')], 'rewritten', ['Xòe tay là thấy']])
  assert.deepEqual(captionCalls, [[shared.viralSafeCaption('Vietnamese')]])
  card.shots.forEach((shot: any, index: number) => { shot.action = heldActions[index] })
  card.captions = ['日常也想戴上它']
  const fine = (lines: string[]) => ({ ok: true, captions: lines, reason: '' })
  // 拆解完就要是越南语：能改写就改写，改不成、改完还是中文、出错都用安全句
  for (const [reply, shown] of [
    [async () => ['Ngày thường cũng muốn đeo'], ['Ngày thường cũng muốn đeo']],
    [async () => ['还是中文'], [safe]], [async () => [], [safe]], [async () => { throw new Error('HTTP 503') }, [safe]],
  ] as Array<[typeof rewrite, string[]]>) {
    const asked: unknown[] = []
    rewrite = async (input) => (asked.push(input), reply(input))
    const waiting = await viralShootService.create({ referencePath: reference, productId: 'p1' })
    const ready = await until(waiting.id, ['ready', 'failed'])
    assert.deepEqual([ready.status, ready.card!.captions, ready.captionCheck], ['ready', shown, undefined])
    assert.deepEqual(asked, [{ captions: ['日常也想戴上它'], language: 'Vietnamese' }])
    await viralShootService.remove(waiting.id)
  }
  assert.deepEqual((await runCaption(fine)).card!.captions, [safe], '中文字幕不能烧进越南的片子')
  // 已经是越南语的不多问一次
  rewrite = async () => { throw new Error('不该改写') }
  card.captions = [butterfly]
  assert.deepEqual((await runCaption(fine)).card!.captions, [butterfly])
  // 核对时又改成了中文，也不能用
  card.captions = [bow]
  const chinese = await runCaption(() => ({ ok: false, captions: ['蝴蝶点亮日常'], reason: '写错款式' }))
  assert.deepEqual([chinese.card!.captions, chinese.captionCheck!.result], [[safe], 'safe'])
  card.captions = [bow]
  for (const verdict of [() => ({ ok: false, captions: [bow], reason: '还是不对' }), () => null, () => { throw new Error('HTTP 503') }]) {
    const job = await runCaption(verdict)
    assert.deepEqual([job.card!.captions, job.captionCheck!.result], [[safe], 'safe'])
  }
  // 「戴上马上就好看」：看图模型说没问题也不放过（A-168、A-105、A-51 漏过）；平常的夸法不动
  for (const line of ['Đeo lên là xinh liền', 'Đeo lên là thấy khác ngay', 'Đeo lên là thấy khác rồi', 'Đeo lên là thấy khác', 'Đeo vào là khác liền', 'Langsung cantik saat dipakai']) assert.ok(shared.viralCaptionOverclaims(line), line)
  for (const line of ['Đeo lên là thấy xinh', 'Đeo lên là muốn ngắm mãi', 'Vén tóc lên là thấy xinh', 'Đeo lên xinh quá trời luôn', 'Điểm nhấn xinh ngay trên tai', 'Đeo ngay hôm nay', 'Đeo lên nhìn khác biệt', safe]) assert.ok(!shared.viralCaptionOverclaims(line), line)
  assert.match(shared.viralCaptionCheckPrompt({ captions: ['Đeo lên là xinh liền'], product: 'A', design: 'd', language: 'Vietnamese' }), /instant effect/)
  card.captions = ['Đeo lên là xinh liền', butterfly]
  const bold = await runCaption(fine)
  assert.deepEqual(bold.card!.captions, [safe, butterfly], '只换说得太满的那一句')
  assert.deepEqual(bold.captionCheck, { result: 'rewritten', reason: '字幕说戴上马上就变好看，说得太满', original: ['Đeo lên là xinh liền', butterfly] })
  assert.deepEqual((await runCaption((lines) => (lines[0] === butterfly ? fine(lines) : { ok: false, captions: [butterfly], reason: '说得太满' }))).card!.captions, [butterfly], '模型改好了就用它的')
  card.captions = [bow]
  // 再做一次、重启都不重复核对；老任务没核对过的，合成前补上
  captionVerdict = fixBow
  captionCalls.length = 0
  resetViralShootForTest()
  await viralShootService.retry(fixedJob.id)
  assert.equal((await until(fixedJob.id, ['done', 'failed'])).status, 'done')
  assert.equal(captionCalls.length, 0)
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')
  await wait(80) // 等上一轮收尾写完，机器忙时它会把下面改的盖回去
  const oldJob = (await viralJobStore.read()).get(fixedJob.id)!
  Object.assign(oldJob, { status: 'running', step: 'videos', captionCheck: undefined })
  oldJob.card!.captions = [bow]
  await viralJobStore.save(oldJob)
  const paidBefore = [calls.image.length, calls.submit.length]
  resetViralShootForTest()
  assert.deepEqual((await until(fixedJob.id, ['done', 'failed'])).card!.captions, [butterfly])
  assert.deepEqual(composed.at(-1), [butterfly])
  assert.deepEqual([calls.image.length, calls.submit.length], paidBefore, '补核对不重新出图出视频')
  // 用户自己改的听用户的；没改过、只是界面原样带回来的照样核对
  for (const [typed, expected, result] of [['Tự viết', 'Tự viết', 'user'], [bow, butterfly, 'rewritten']] as const) {
    const job = await viralShootService.create({ referencePath: reference, productId: 'p1' })
    await until(job.id, ['ready'])
    await viralShootService.start(job.id, { captions: [typed, ''] })
    const ended = await until(job.id, ['done', 'failed'])
    assert.deepEqual([ended.card!.captions, ended.captionCheck!.result], [[expected], result])
  }
  card.captions = plainCard
  captionVerdict = (captions) => ({ ok: true, captions, reason: '' })

  // ---- 数耳环：手挡一下不算，真少了、多了才算
  const { viralCountVerdict } = await import('../src/shared/viralShoot')
  const at = [0, 1, 2, 3, 4]
  assert.equal(viralCountVerdict([2, 2, 1, 2, 2], at).broken, false)
  assert.deepEqual(viralCountVerdict([2, 2, 1, 1, 1], at), { broken: true, goodUntilSec: 1, reason: '耳环从 2 只变成了 1 只' })
  assert.equal(viralCountVerdict([2, 2, 2, 3, 3], at).broken, true)

  // ---- 店长开的：看完拍法自己往下做，成片进内容库；看原片时停掉就不再往下花钱
  const auto = await viralShootService.create({ referencePath: reference, productId: 'p1', autoStart: true, sourceRef: 'creative-ad:1' })
  assert.equal((await until(auto.id, ['done', 'review', 'failed'])).status, 'done')
  const { viralWorkStatus } = await import('../src/main/modules/ai-manager/viralWork')
  assert.equal((await viralWorkStatus(`viral:${auto.id}`)).status, 'done')
  assert.equal((await viralWorkStatus('viral:none')).status, 'failed')
  const { contentIndex } = await import('../src/main/modules/content-hub/contentIndex')
  contentIndex.invalidate()
  const item = (await contentIndex.listAll()).find((entry) => entry.ref === `viral:${auto.id}`)
  assert.equal(item?.line, 'clone')
  const submitted = calls.submit.length
  const halted = await viralShootService.create({ referencePath: reference, productId: 'p1', autoStart: true })
  await viralShootService.stop(halted.id)
  await wait(80)
  assert.equal((await until(halted.id, ['stopped', 'done', 'failed'])).status, 'stopped')
  assert.equal(calls.submit.length, submitted)
  console.log('viral-shoot smoke OK')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    // 内容库打开过本机数据库，Windows 上占用着删不掉，不算失败
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 留给系统清理 */ }
    process.exit()
  })
