/**
 * 爆款拍法一天做几十上百条：同时几条、谁先做、平台上限、重启不重交、旧文件兼容、清理只删该删的。
 * 假平台，不花钱；所有文件都在临时目录。
 * 运行：npx tsx test/viral-shoot-scale.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-scale-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const DAY = 24 * 3600_000

async function main() {
  const { getAppPaths } = await import('../src/main/lib/paths')
  const { dbDir, dataDir } = getAppPaths()
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest, runViralShootUpkeepForTest: upkeep } = await import('../src/main/modules/viral-shoot/service')
  const { maybeSubmitted } = await import('../src/main/modules/viral-shoot/engine')
  const { viralShootEstimate } = await import('../src/shared/viralShoot')

  const card: any = {
    suitable: true, reason: '', summary: 's', person: 'p', room: 'r', captions: ['Tiêu đề'],
    shots: [
      { id: 's1', startSec: 0, endSec: 2, frameSec: 1, action: 'worn', setup: 1, framing: '', motion: 'm', faceVisible: false },
      { id: 's2', startSec: 2, endSec: 4, frameSec: 3, action: 'pair', setup: 2, framing: '', motion: 'm', faceVisible: false },
    ],
  }
  assert.equal(viralShootEstimate(card).videos, 2, '每个镜头先出一条，手动、自动一样')

  const fetchError = (code: string) => Object.assign(new TypeError('fetch failed'), { cause: { code } })
  assert.equal(maybeSubmitted(fetchError('ECONNREFUSED')), false)
  assert.equal(maybeSubmitted(fetchError('ECONNRESET')), true, '连上之后才断，可能已经交了')
  assert.equal(maybeSubmitted(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), true)
  assert.equal(maybeSubmitted(new Error('x 提交失败（HTTP 504）：')), true)
  assert.equal(maybeSubmitted(new Error('x 提交失败（HTTP 400）：bad prompt')), false)
  assert.equal(maybeSubmitted(new Error('x 提交失败（HTTP 502）：连接平台失败，点数已退回')), false)

  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')
  const st = {
    cards: [] as string[], submits: [] as string[], models: [] as string[], queried: [] as string[], checks: 0, taskNo: 0,
    holdCard: false, holdVideo: false, submitError: null as null | (() => Error), hangSubmit: false,
    now: { image: 0, submit: 0, compose: 0, flying: new Set<string>() }, max: { image: 0, submit: 0, compose: 0, flying: 0 },
    verdict: (() => ({ same: true, confidence: 0.9, reason: '' })) as (path: string) => unknown,
    final: [] as unknown[][],
  }
  const busy = async <T>(key: 'image' | 'submit' | 'compose', run: () => T, ms = 3) => {
    st.now[key] += 1
    st.max[key] = Math.max(st.max[key], st.now[key])
    await wait(ms)
    st.now[key] -= 1
    return run()
  }
  const engine: any = {
    readCard: async (input: any) => {
      st.cards.push(input.videoPath)
      while (st.holdCard) await wait(2)
      return structuredClone(card)
    },
    readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => [],
    checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }),
    productKit: async (_p: unknown, dir: string) => {
      writeFileSync(join(dir, 'product.jpg'), 'k')
      return { images: [join(dir, 'product.jpg')], design: 'hoop' }
    },
    makeImage: (input: any) => busy('image', () => {
      for (const end of ['', '.raw.jpg', '.pose.jpg', '.check.jpg', '.zoom.jpg', '.frame.jpg']) writeFileSync(input.outPath + end, 'img')
      return { tooBig: false, images: 1 }
    }),
    checkImage: async () => ({ ok: true, reason: '', bottom: 0.6 }),
    videoModels: async () => ['m1', 'm2'],
    submitVideo: async (input: any) => {
      st.submits.push(input.shot.id)
      st.models.push(input.modelId)
      if (st.hangSubmit) await new Promise(() => undefined)
      return await busy('submit', () => {
        if (st.submitError) throw st.submitError()
        const id = `t${++st.taskNo}`
        st.now.flying.add(id)
        st.max.flying = Math.max(st.max.flying, st.now.flying.size)
        return id
      })
    },
    queryVideo: async ({ taskId }: any) => {
      st.queried.push(taskId)
      return st.holdVideo ? { status: 'running' } : { status: 'succeeded', url: taskId }
    },
    download: async (url: string, path: string) => {
      st.now.flying.delete(url)
      writeFileSync(path, 'v')
    },
    checkVideo: async (input: any) => { st.checks += 1; return st.verdict(input.videoPath) },
    compose: (input: any) => busy('compose', () => writeFileSync(input.outPath, 'final')),
    checkFinal: async () => st.final.shift() ?? [],
    clipSeconds: async () => 5,
  }
  let clock = Date.now()
  setViralShootTestDependencies({ engine, listProducts: async () => [{ id: 'p1', name: 'A-1', type: 'earring' }] as never, pollMs: 1, now: () => clock })
  const get = async (id: string) => (await service.list()).find((job) => job.id === id)!
  const until = async (id: string, ...statuses: string[]) => {
    for (let i = 0; i < 1500; i += 1) {
      const job = await get(id)
      if (statuses.includes(job?.status)) return job
      await wait(4)
    }
    throw new Error(`等不到 ${statuses}: ${JSON.stringify(await get(id))}`)
  }
  const auto = () => service.create({ referencePath: reference, productId: 'p1', autoStart: true })
  const manual = () => service.create({ referencePath: reference, productId: 'p1' })
  const idle = async () => { for (;;) { if (!(await service.list()).some((job) => ['running', 'analyzing'].includes(job.status))) return; await wait(4) } }

  // ---- 旧文件兼容：老版本留下的 viral-shoot.json 照样读，改一条不重写整个文件
  mkdirSync(dbDir, { recursive: true })
  const dirOf = (id: string) => join(dataDir, 'viral-shoot', id)
  const legacy = (id: string, extra: object) => {
    mkdirSync(dirOf(id), { recursive: true })
    writeFileSync(join(dirOf(id), 'reference.mp4'), 'r')
    return { id, createdAt: clock, updatedAt: clock, status: 'done', step: 'check', referencePath: join(dirOf(id), 'reference.mp4'), productId: 'p1', productName: 'A-1', images: {}, takes: {}, usage: { images: 1, videos: 1 }, card, ...extra }
  }
  const archive = join(dbDir, 'viral-shoot.json')
  const oldText = JSON.stringify({ schemaVersion: 1, jobs: [legacy('old-done', {}), legacy('old-stop', { status: 'stopped' })] })
  writeFileSync(archive, oldText)
  assert.deepEqual((await service.list()).map((job) => job.id).sort(), ['old-done', 'old-stop'])
  await service.retry('old-stop')
  await until('old-stop', 'done')
  assert.equal(readFileSync(archive, 'utf8'), oldText, '合并文件没被动过')
  assert.deepEqual(readdirSync(join(dbDir, 'viral-shoot-jobs')).filter((name) => name.endsWith('.json')), ['old-stop.json'])
  resetViralShootForTest()
  assert.equal((await get('old-stop')).status, 'done', '两边都有时以小文件为准')
  assert.equal((await service.list()).length, 2)
  await service.remove('old-done')
  await service.remove('old-stop')
  resetViralShootForTest()
  assert.equal((await service.list()).length, 0, '删掉的重启后不会回来')

  // ---- 同时几条：默认 2，调大马上开，调小让在做的做完
  st.holdCard = true
  st.cards.length = 0
  for (let i = 0; i < 9; i += 1) await auto()
  await wait(20)
  assert.equal(st.cards.length, 2)
  assert.equal(service.setParallel(99), 6)
  // 机器忙的时候 20 毫秒开不完：最多等 5 秒，再多看一眼有没有超过 6 条
  for (let i = 0; i < 250 && st.cards.length < 6; i += 1) await wait(20)
  await wait(20)
  assert.equal(st.cards.length, 6)
  assert.equal(service.setParallel(1), 1)
  // ---- 手动优先：排在后面开的，先轮到
  const mine = await manual()
  st.holdCard = false
  await until(mine.id, 'ready')
  assert.equal(st.cards.length, 7, '前 6 条看完后，第 7 个轮到用户的')
  assert.ok(st.cards[6]!.includes(mine.id))
  await service.start(mine.id)
  assert.equal((await until(mine.id, 'done')).takes.s1!.length, 1, '手动的也先交 1 条')
  assert.ok((await service.list()).filter((job) => job.status === 'done').length <= 2, '没让用户等店长那一堆')
  assert.equal(service.setParallel(Number.NaN), 2)
  service.setParallel(6)
  await idle()
  const autos = (await service.list()).filter((job) => job.autoStart)
  assert.ok(autos.every((job) => job.status === 'done' && job.takes.s1!.length === 1 && job.takes.s2!.length === 1), '自动的首条合格只交 1 条')
  assert.ok(autos.every((job) => job.finalTakes!.length === 2))

  // ---- 平台总量封顶
  st.holdVideo = true
  st.max = { image: 0, submit: 0, compose: 0, flying: 0 }
  const wide = structuredClone(card)
  wide.shots = Array.from({ length: 8 }, (_, i) => ({ ...card.shots[0], id: `s${i + 1}`, setup: i + 1, startSec: i * 2, endSec: i * 2 + 2 }))
  engine.readCard = async () => structuredClone(wide)
  const many = await Promise.all(Array.from({ length: 6 }, async () => { const job = await manual(); await until(job.id, 'ready'); return job.id }))
  for (const id of many) await service.start(id)
  while (st.now.flying.size < 16) await wait(4)
  await wait(60)
  assert.equal(st.now.flying.size, 16, '平台上同时最多 16 条')
  // ---- 排队时点停止，马上退出
  await service.stop(many[5]!)
  // ---- 重启：已经交的只查询，不重交；也不会一下全冲上去
  const before = st.submits.length
  resetViralShootForTest()
  await wait(60)
  st.queried.length = 0
  await service.list()
  await wait(60)
  // 停掉的那条让出了位置，可以补几条新的，但不能一下全冲上去
  assert.ok(st.submits.length - before <= 12, `重启后一下交了 ${st.submits.length - before} 条`)
  assert.ok(st.queried.length > 0)
  st.holdVideo = false
  await idle()
  for (const id of many.slice(0, 5)) assert.deepEqual([(await get(id)).status, (await get(id)).usage.videos], ['done', 8])
  assert.equal((await get(many[5]!)).status, 'stopped')
  assert.ok(st.max.image <= 6 && st.max.submit <= 4 && st.max.compose <= 2, JSON.stringify(st.max))
  engine.readCard = async () => structuredClone(card)

  // ---- 自动的首条不合格：再补 1 条，第 2 条还用最稳的模型，第 3 条才换
  const seen = new Map<string, number>()
  let badTimes = 1
  st.verdict = (path) => {
    const key = path.replace(/_t\d+\.mp4$/, '')
    seen.set(key, (seen.get(key) ?? 0) + 1)
    return { same: seen.get(key)! > badTimes, confidence: 0.9, reason: '变款' }
  }
  st.models.length = 0
  const again = await until((await auto()).id, 'done')
  assert.deepEqual([again.takes.s1!.map((take) => take.status), again.usage.videos], [['bad', 'ok'], 4])
  assert.deepEqual(st.models, ['m1', 'm1', 'm1', 'm1'])
  badTimes = 2
  const third = await until((await auto()).id, 'done')
  assert.deepEqual(third.takes.s1!.map((take) => take.modelId), ['m1', 'm1', 'm2'])
  st.verdict = () => ({ same: true, confidence: 0.9, reason: '' })
  // 成片检查挑出一个镜头：自动的只补 1 条
  st.final = [[{ shotId: 's1', text: '多了一颗钻' }]]
  const fixed = await until((await auto()).id, 'done')
  assert.deepEqual([fixed.takes.s1!.length, fixed.takes.s2!.length], [2, 1])

  // ---- 交的时候超时：可能已经扣钱，不自动再交
  st.submitError = () => Object.assign(new Error('timeout'), { unsure: true })
  st.submits.length = 0
  const unsure = await until((await auto()).id, 'failed')
  // 第一个没了，成片凑不齐：另一个还没交的就不交了；已经交出去的不重交
  const sent = st.submits.length
  assert.ok(sent === 1 || sent === 2, String(sent))
  assert.equal(new Set(st.submits.map((item) => JSON.stringify(item))).size, sent, '没有重交')
  assert.equal(unsure.usage.videos, sent)
  st.submitError = null
  await service.retry(unsure.id)
  assert.equal((await until(unsure.id, 'done')).usage.videos, sent + 2, '用户点再做一次才重交')

  // ---- 没检查成：再做一次只重新检查，不重新出视频
  st.verdict = () => null
  const blind = await until((await auto()).id, 'failed')
  assert.equal(blind.usage.videos, 2)
  st.verdict = () => ({ same: true, confidence: 0.9, reason: '' })
  await service.retry(blind.id)
  assert.equal((await until(blind.id, 'done')).usage.videos, 2)

  // ---- 一条坏了、补的一条没检查成：视频在手里，不再买第三条，再做一次先重查它
  const looked = new Map<string, number>()
  st.verdict = (path) => {
    const key = path.replace(/_t\d+\.mp4$/, '')
    looked.set(key, (looked.get(key) ?? 0) + 1)
    return looked.get(key) === 1 ? { same: false, confidence: 0.9, reason: '变款' } : null
  }
  const half = await until((await auto()).id, 'failed')
  assert.ok(half.usage.videos <= 4 && Object.values(half.takes).every((list) => list.length <= 2), JSON.stringify(half.usage))
  const kept = half.takes.s1!.find((take) => take.unsure)!.id
  st.verdict = () => ({ same: true, confidence: 0.9, reason: '' })
  await service.retry(half.id)
  assert.deepEqual((await until(half.id, 'done')).takes.s1!.map((take) => [take.id, take.status]), [[kept, 'ok']], '重查就行，不另买')

  // ---- 成片检查只答了一半时说的毛病：不拿它去重拍
  st.final = [[{ shotId: 's1', text: '多了一颗钻', half: true }, { text: '没看成', missing: 'look' }], [], []]
  const unsaid = await auto()
  const seenAs = async () => (await service.list()).find((item: any) => item.id === unsaid.id)!
  for (let i = 0; i < 400 && !['done', 'review', 'failed'].includes((await seenAs()).status); i += 1) await wait(5)
  assert.equal((await seenAs()).usage.videos, 2, '只答一半的不重拍')
  st.final = []

  // ---- 交到一半关软件：没拿到编号，不自动重交
  st.hangSubmit = true
  st.submits.length = 0
  const cut = await auto()
  while (st.submits.length < 2) await wait(4)
  await wait(30)
  resetViralShootForTest()
  st.hangSubmit = false
  const cutDone = await until(cut.id, 'failed')
  assert.equal(st.submits.length, 2)
  assert.match(cutDone.error!, /不确定平台有没有收到/)
  await service.remove(cut.id)
  await idle()

  // ---- 清理
  await service.remove(again.id)
  const files = (id: string) => (readdirSync(dirOf(id), { recursive: true }) as string[]).filter((name) => /\.\w+$/.test(name) && !name.endsWith('.count')).map((name) => name.replace(/\\/g, '/')).sort()
  const extras = (id: string) => {
    mkdirSync(join(dirOf(id), 'check'), { recursive: true })
    for (const name of ['ref_0.jpg', 'shot_1_2.jpg', 'sheet_0.jpg', 'image_9_abc.png', 's1_unused.mp4', 'check/final_0.jpg', 'my-notes.txt']) writeFileSync(join(dirOf(id), name), 'x')
  }
  const target = await get(third.id)
  const handMade = await get(mine.id)
  extras(target.id)
  extras(handMade.id)
  const handFiles = files(handMade.id)
  const outside = join(root, 's9_outside.mp4')
  writeFileSync(outside, 'keep')
  clock += 2 * DAY
  assert.equal((await upkeep())!.files, 0, '不到 3 天不清')
  clock += 1.5 * DAY
  await upkeep()
  const name = (path?: string) => path!.split(/[\\/]/).pop()!
  assert.deepEqual(files(target.id), ['final.mp4', 'my-notes.txt', 'product.jpg', 'reference.mp4', ...Object.values(target.images).map((image) => name(image.path)), ...target.finalTakes!.map(name)].sort(), '只剩该留的')
  assert.deepEqual(files(handMade.id), handFiles, '用户自己开的不清')
  assert.ok(existsSync(outside))
  resetViralShootForTest()
  const saved = JSON.parse(readFileSync(join(dbDir, 'viral-shoot-jobs', `${target.id}.json`), 'utf8'))
  assert.ok(saved.cleanedAt)
  assert.deepEqual(saved.takes.s1.map((take: any) => Boolean(take.path)), [false, false, true], '删掉的路径也清掉')
  assert.equal(saved.updatedAt, target.updatedAt, '清理不算改动，列表不会跳')
  assert.equal((await upkeep())!.files, 0, '清过的不再翻')

  // 没做成的：14 天后清，再做一次还能出；合格的画面不重出
  st.verdict = (path) => (path.includes('s2_') ? { same: false, confidence: 0.9, reason: '变款' } : null)
  const broken = await until((await auto()).id, 'failed')
  extras(broken.id)
  clock += 10 * DAY
  await upkeep()
  assert.ok(existsSync(join(dirOf(broken.id), 'ref_0.jpg')), '没做成的 14 天内不清')
  clock += 5 * DAY
  await upkeep()
  assert.deepEqual(files(broken.id), ['my-notes.txt', 'product.jpg', 'reference.mp4', ...Object.values(broken.images).map((image) => name(image.path)), name(broken.takes.s1![0]!.path)].sort())
  st.verdict = () => ({ same: true, confidence: 0.9, reason: '' })
  const imagesWere = broken.usage.images
  await service.retry(broken.id)
  const revived = await until(broken.id, 'done', 'failed')
  assert.deepEqual([revived.status, revived.usage.images, revived.usage.videos - broken.usage.videos], ['done', imagesWere, 1])

  // ---- 老任务合并存放：做好的精简，列表、审核、发布要的都在
  const archived = JSON.parse(readFileSync(archive, 'utf8')).jobs
  const slim = archived.find((job: any) => job.id === target.id)
  assert.ok(slim.light && !slim.kit && slim.card.captions[0] === 'Tiêu đề' && slim.finalPath && slim.productId && slim.usage)
  assert.ok(slim.actions.length && !slim.card.shots.length, '分镜清掉了，用过哪些动作还记得')
  assert.ok(!existsSync(join(dbDir, 'viral-shoot-jobs', `${target.id}.json`)))
  const total = (await service.list()).length
  resetViralShootForTest()
  assert.equal((await service.list()).length, total, '合并前后一条不少')
  await service.retry(target.id)
  assert.equal((await until(target.id, 'done')).light, undefined, '精简过的也能从头再做')

  // 任务编号不对、想跳出目录的，一个都不碰
  const { removeMiddleFiles } = await import('../src/main/modules/viral-shoot/cleanup')
  writeFileSync(join(dataDir, 'ref_1.jpg'), 'x')
  assert.equal((await removeMiddleFiles(join(dataDir, 'viral-shoot'), '..', new Set())).files, 0)
  assert.ok(existsSync(join(dataDir, 'ref_1.jpg')))
  console.log('viral-shoot-scale smoke OK')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 留给系统清理 */ }
    process.exit()
  })
