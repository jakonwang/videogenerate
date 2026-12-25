/**
 * 爆款复刻：视频把款式拍变了，不再原样重拍，换成更稳的动作。假平台、假看图，不花钱。
 * 覆盖：什么时候换、换成什么、总条数不超、哪些不算款式坏、先用好的前半段、只换一次、换不成去掉镜头、
 * 共用画面不动、第一张换动作还是同一个人、停止 / 重启 / 再做一次不重复花钱、老记录照旧。
 * 运行：npx tsx test/viral-shoot-calm-retake.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-calm-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Verdict = Record<string, unknown> | null
type Submit = { shot: string; action: string; model: string; image: string }

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const { viralShootService, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const { viralJobStore } = await import('../src/main/modules/viral-shoot/jobStore')

  const good: Verdict = { same: true, confidence: 0.9, reason: '一致' }
  const changed: Verdict = { same: false, confidence: 0.9, reason: '5 颗钻变成 4 颗', goodUntilSec: 0.1, design: true }
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')

  let shots: any[] = []
  let design = 'small bow earring'
  let submits: Submit[] = []
  let images: Array<{ setup: number; action: string; master?: string; out: string }> = []
  let looks = 0
  let hold = false
  let holdImage: ((action: string) => boolean) | undefined
  /** 软件关掉时正在画的那张：再也不会回来 */
  let frozen: ((action: string) => boolean) | undefined
  let query: (submit: Submit) => unknown = () => undefined
  let video: (submit: Submit, nth: number, needSec: number) => Verdict = () => good
  let imageOk: (action: string) => boolean = () => true
  let final: () => unknown[] = () => []
  /** 视频坏了回头再查这张首帧图：它本来就画错了 */
  let frameBad: (path: string) => boolean = () => false
  let submitGate: (input: any) => void = () => undefined
  let clips: Array<{ path: string; reverse: boolean }> = []
  const tasks = new Map<string, Submit>()
  let no = 0
  /** 同一个镜头、同一个动作里的第几条 */
  const nth = (submit: Submit) => submits.filter((item) => item.shot === submit.shot && item.action === submit.action).indexOf(submit) + 1
  const engine = {
    readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => ['p.jpg'],
    readCard: async () => ({ suitable: true, reason: '', summary: 's', person: 'p', room: 'r', captions: [], shots: structuredClone(shots) }),
    rewriteCaptions: async () => [], checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }),
    productKit: async () => ({ images: ['p.jpg', 'z.jpg'], design, mm: 14, rev: 99 }),
    makeImage: async (input: any) => {
      if (frozen?.(input.shot.action)) await new Promise(() => undefined)
      while (holdImage?.(input.shot.action)) await wait(2)
      images.push({ setup: input.shot.setup, action: input.shot.action, master: input.masterPath, out: input.outPath })
      writeFileSync(input.outPath, 'img')
      return { tooBig: false, images: 1 }
    },
    checkImage: async (input: any) => (imageOk(input.shot.action) && !frameBad(input.imagePath) ? { ok: true, reason: '', bottom: 0.6 } : { ok: false, reason: '画错了' }),
    videoModels: async () => ['m1', 'm2'],
    submitVideo: async (input: any) => {
      submitGate(input)
      const submit = { shot: input.shot.id, action: input.shot.action, model: input.modelId, image: input.imagePath }
      submits.push(submit)
      tasks.set(`t${++no}`, submit)
      return `t${no}`
    },
    queryVideo: async ({ taskId }: any) => (hold ? { status: 'running' } : query(tasks.get(taskId)!) ?? { status: 'succeeded', url: taskId }),
    download: async (url: string, path: string) => writeFileSync(path, url),
    checkVideo: async (input: any) => {
      looks += 1
      const submit = tasks.get(/(t\d+)\.mp4$/.exec(input.videoPath)![1]!)!
      assert.equal(input.action, submit.action, '旧动作拍的视频不能按新动作查')
      return video(submit, nth(submit), input.needSec)
    },
    compose: async (input: any) => { clips = input.clips; writeFileSync(input.outPath, 'final') },
    checkFinal: async () => final(),
    clipSeconds: async () => 6,
  } as never
  const types: Record<string, string> = { p1: 'earring', n1: 'necklace', b1: 'bracelet' }
  setViralShootTestDependencies({ engine, listProducts: async () => Object.entries(types).map(([id, type]) => ({ id, name: id, type })) as never, pollMs: 1, redoGuard: async () => undefined })

  const get = async (id: string) => (await viralShootService.list()).find((item) => item.id === id)!
  const until = async (id: string, statuses: string[]) => {
    for (let i = 0; i < 800; i += 1) {
      const job = await get(id)
      if (job && statuses.includes(job.status)) return job
      await wait(5)
    }
    throw new Error(`等不到 ${statuses}: ${JSON.stringify(await get(id))}`)
  }
  const when = async (ok: () => boolean) => { for (let i = 0; i < 800 && !ok(); i += 1) await wait(3); assert.ok(ok(), '一直没等到') }
  const ended = ['done', 'review', 'failed']
  /** 每个镜头 2 秒；[动作, 画面号] */
  const card = (...list: Array<[string, number]>) => { shots = list.map(([action, setup], i) => ({ id: `s${i + 1}`, startSec: i * 2, endSec: i * 2 + 2, frameSec: i * 2 + 1, action, setup, framing: 'f', motion: 'm', faceVisible: false })) }
  const reset = () => {
    submits = []; images = []; looks = 0; hold = false; holdImage = undefined; frozen = undefined
    query = () => undefined; video = () => good; imageOk = () => true; final = () => []
    frameBad = () => false; submitGate = () => undefined
  }
  const begin = async (product = 'p1') => {
    const job = await viralShootService.create({ referencePath: reference, productId: product })
    await until(job.id, ['ready'])
    await viralShootService.start(job.id)
    return job.id
  }
  const run = async (product = 'p1') => await until(await begin(product), ended)
  const of = (shot: string) => submits.filter((item) => item.shot === shot).map((item) => item.action)
  const drawn = (setup: number) => images.filter((item) => item.setup === setup).map((item) => item.action)

  // ---- 换成哪个：没用过的优先；不会换成同样容易坏的；没数据的品类不换
  const one = (action: string, id = 's1') => ({ id, action, setup: 1 }) as never
  assert.equal(shared.viralCalmAction(one('worn'), [one('worn')]), 'compare')
  assert.equal(shared.viralCalmAction(one('worn'), [one('worn'), one('compare')]), 'pair')
  assert.equal(shared.viralCalmAction(one('rest'), [one('rest')]), 'pair')
  assert.equal(shared.viralCalmAction(one('hold'), [one('hold')], 'necklace'), 'rest')
  assert.equal(shared.viralCalmAction(one('hold'), [one('hold')], 'bracelet'), undefined)
  for (const action of ['compare', 'pair', 'turn', 'tray']) assert.equal(shared.viralCalmAction(one(action), [one(action)]), undefined, `${action} 本来就稳`)

  // ---- 耳环 puton，片子里还有别的戴着的：坏 1 条就换，一共只交 2 条
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  video = (submit) => (submit.action === 'puton' ? changed : good)
  let job = await run()
  assert.equal(job.status, 'done', job.error)
  assert.deepEqual(of('s2'), ['puton', 'compare'])
  assert.deepEqual([submits.length, job.usage.videos, job.usage.images], [4, 4, 4])
  assert.deepEqual(job.card!.shots.map((shot) => [shot.action, shot.calm]), [['worn', undefined], ['compare', true], ['tray', undefined]])
  assert.deepEqual([job.takes.s2![0]!.designBad, job.takes.s2![0]!.oldMove, job.takes.s2![1]!.status, job.images['2']!.swapped], [true, true, 'ok', true])
  assert.notEqual(submits.at(-1)!.image, submits.find((item) => item.action === 'puton')!.image, '用重画的首帧图')
  assert.equal(images.find((item) => item.setup === 2 && item.action === 'compare')!.master, images.find((item) => item.setup === 1)!.out, '照第一张画，同一个人、同一个地方')
  assert.deepEqual([clips.length, clips.some((clip) => clip.reverse)], [3, false], '换掉的「戴上」不再倒着放')

  // ---- 唯一戴着的：坏 2 条才换；它就是第一张，照换之前那张自己画
  reset(); card(['worn', 1], ['tray', 2])
  video = (submit, count) => (submit.action === 'worn' && count <= 2 ? changed : good)
  job = await run()
  assert.equal(job.status, 'done', job.error)
  assert.deepEqual(of('s1'), ['worn', 'worn', 'compare'])
  assert.equal(submits.at(-1)!.model, 'm1', '新动作从最稳的模型拍起')
  assert.equal(images.find((item) => item.action === 'compare')!.master, images.find((item) => item.action === 'worn')!.out)
  // 第二条就好了的，不换
  reset(); card(['worn', 1], ['tray', 2])
  video = (submit, count) => (submit.action === 'worn' && count === 1 ? changed : good)
  assert.deepEqual([(await run()).status, of('s1'), drawn(1)], ['done', ['worn', 'worn'], ['worn']])

  // ---- 两个戴着的同时坏：只换一个，剩下那个成了唯一的，再给一次
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  video = (submit, count) => (['worn', 'puton'].includes(submit.action) && count === 1 ? changed : good)
  job = await run()
  assert.equal(job.status, 'done', job.error)
  assert.equal(job.card!.shots.filter((shot) => ['worn', 'puton'].includes(shot.action)).length, 1, '留一个戴着的')
  assert.equal(submits.length, 5)

  // ---- 其他容易坏的：坏 2 条才换；本来就稳的动作照旧
  for (const [product, action, to, wants] of [['p1', 'touch', 'compare', 3], ['p1', 'rest', 'pair', 3], ['n1', 'hold', 'rest', 3], ['n1', 'tray', 'rest', 3], ['p1', 'turn', undefined, 4], ['p1', 'pair', undefined, 4], ['n1', 'touch', undefined, 4], ['b1', 'hold', undefined, 4]] as const) {
    reset(); card([action, 1])
    video = (submit) => (submit.action === action ? changed : good)
    job = await run(product)
    assert.deepEqual(of('s1'), to ? [action, action, to] : Array(4).fill(action), `${product} ${action}`)
    assert.equal(submits.length, wants)
    assert.equal(job.status, to ? 'done' : 'failed')
  }

  // ---- 圈形耳环反过来：手里那只一动就变样，坏 1 条就换成戴着的；戴着的不换成手拿
  const hoop = 'One small hinged hoop of plain polished metal'
  assert.equal(shared.viralCalmAction(one('compare'), [one('compare')], 'earring', hoop), 'worn')
  // 圈形耳环：手拿的开拍前就换掉；耳钉、别的首饰、已经画好的图不动；同一张画面的几个镜头一起换
  {
    const at = (action: string, setup: number) => ({ ...one(action), setup })
    const list = (shots: any[]) => shots.map((shot) => shot.action).join()
    const plan = [at('worn', 1), at('pair', 2), at('pair', 2), at('compare', 3), at('touch', 4)]
    assert.equal(list(shared.withoutRingInHand(plan, hoop, 'earring')), 'worn,tray,tray,turn,touch')
    assert.equal(list(shared.withoutRingInHand([at('rest', 1)], hoop, 'earring')), 'worn')
    assert.equal(list(shared.withoutRingInHand(plan, hoop, 'earring', (setup) => setup === 2)), 'worn,pair,pair,tray,touch')
    assert.equal(shared.withoutRingInHand(plan, 'Round stud with one stone', 'earring'), plan)
    assert.equal(list(shared.withoutRingInHand([1, 2, 3, 4].map((setup) => at('pair', setup)), hoop, 'earring')), 'worn,tray,turn,worn')
  }
  assert.equal(shared.viralCalmAction(one('pair'), [one('pair'), one('worn')], 'earring', hoop), 'tray')
  assert.equal(shared.viralCalmAction(one('worn'), [one('worn')], 'earring', hoop), 'tray')
  assert.equal(shared.isRingInHand(one('pair'), 'Flower stud, not a hoop', 'earring'), false)
  design = hoop
  for (const [action, wants] of [['pair', ['worn']], ['compare', ['worn']], ['touch', ['touch', 'touch', 'worn']]] as const) {
    reset(); card([action, 1])
    video = (submit) => (submit.action === action ? changed : good)
    job = await run()
    assert.deepEqual([of('s1'), job.status], [[...wants], 'done'], `圈 ${action}`)
  }
  design = 'small bow earring'

  // ---- 换了还是坏：总数还是最多 4 条，只换一次
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  video = (submit) => (submit.shot === 's2' ? changed : good)
  job = await run()
  assert.deepEqual(of('s2'), ['puton', 'compare', 'compare', 'compare'])
  assert.deepEqual(submits.filter((item) => item.shot === 's2').map((item) => item.model), ['m1', 'm1', 'm1', 'm2'])
  assert.deepEqual(drawn(2), ['puton', 'compare'])
  assert.equal(job.status, 'failed', '三个镜头少一个，不到七成')
  assert.match(job.error!, /第 2 个镜头没做出合格的/)

  // ---- 和款式无关的都不算：照旧原样补拍
  const others: Array<[string, () => void]> = [
    ['重影、指甲、切画面', () => { video = (_submit, count) => (count <= 2 ? { same: false, confidence: 0.9, reason: '重影', goodUntilSec: 0.1, glitch: true } : good) }],
    ['没有标记的', () => { video = (_submit, count) => (count <= 2 ? { same: false, confidence: 0.9, reason: '款式变了', goodUntilSec: 0.1 } : good) }],
    ['平台没做出来', () => { query = (submit) => (nth(submit) <= 2 ? { status: 'failed', error: 'Task failed' } : undefined) }],
  ]
  for (const [name, setup] of others) {
    reset(); card(['touch', 1]); setup()
    job = await run()
    assert.deepEqual([job.status, of('s1'), images.length], ['done', ['touch', 'touch', 'touch'], 1], name)
  }
  // 没查成的不再花钱，也不换
  reset(); card(['touch', 1]); video = () => null
  job = await run()
  assert.deepEqual([job.status, of('s1'), images.length], ['failed', ['touch'], 1])

  // ---- 坏的那条前面过半是好的：用那段，不换也不再花钱
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  video = (submit, _count, needSec) => (submit.action === 'puton' && needSec > 1.3 ? { ...changed, goodUntilSec: 1.55 } : good)
  job = await run()
  assert.deepEqual([job.status, of('s2'), drawn(2), job.takes.s2![0]!.status], ['done', ['puton'], ['puton'], 'ok'])

  // ---- 换了动作的首帧图画不过：去掉这个镜头，别的照样成片
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  video = (submit) => (submit.action === 'puton' ? changed : good)
  imageOk = (action) => action !== 'compare'
  job = await run()
  assert.deepEqual([job.status, submits.length, drawn(2).filter((action) => action === 'compare').length], ['failed', 3, 2], '一张画面还是最多画 3 张')
  assert.ok(job.finalPath)
  // 再做一次：不换第二回，也不再照旧动作拍
  imageOk = () => true
  await viralShootService.retry(job.id)
  job = await until(job.id, ended)
  assert.deepEqual([job.status, of('s2'), submits.length], ['done', ['puton', 'compare'], 4])

  // ---- 几个镜头共用一张画面：不换，已经合格的留着
  reset(); card(['worn', 1], ['touch', 1], ['tray', 2])
  video = (submit, count) => (submit.action === 'touch' && count <= 3 ? changed : good)
  job = await run()
  assert.deepEqual([job.status, of('s1'), of('s2'), drawn(1)], ['done', ['worn'], ['touch', 'touch', 'touch', 'touch'], ['worn']])

  // ---- 同一画面、同一动作的两个镜头本来就合拍一条：换动作不会作废别人，可以换
  reset(); card(['touch', 1], ['tray', 2], ['touch', 1])
  video = (submit) => (submit.action === 'touch' ? changed : good)
  job = await run()
  assert.deepEqual([job.status, of('s1'), of('s3'), drawn(1)], ['done', ['touch', 'touch', 'compare'], [], ['touch', 'compare']])
  assert.deepEqual(job.card!.shots.map((shot) => shot.action), ['compare', 'tray', 'compare'])
  assert.equal(clips.length, 3, '两段都剪进去了')

  // ---- 共用一张首帧图：一个镜头查出图画错、作废了，另一个不再照它花钱
  const wrongFrame: Verdict = { ...changed, goodUntilSec: 0, wrongDesign: true }
  // slow = 另一个镜头第一条做得慢，图作废时还在平台上；ok = 重画成了没有
  for (const [slow, ok] of [[false, true], [true, true], [true, false]] as const) {
    reset(); card(['worn', 1], ['touch', 1], ['tray', 2])
    let old = ''
    let late = slow
    frameBad = (path) => path === old
    // 照错图拍的：worn 从第一帧起就错；touch 中途才坏，自己看不出是图的问题
    video = (submit) => {
      if (submit.shot === 's3') return good
      old ||= submit.image
      return submit.image !== old ? good : submit.shot === 's1' ? wrongFrame : changed
    }
    query = (submit) => (submit.shot === 's2' && late ? { status: 'running' } : undefined)
    imageOk = (action) => ok || action === 'tray' || !old
    const id = await begin()
    if (slow) {
      for (let i = 0; i < 600 && !(images.filter((item) => item.setup === 1).length === (ok ? 2 : 3)); i += 1) await wait(3)
      await wait(40)
      assert.equal(of('s2').length, 1, '在等的那条照旧等，不重复交')
      late = false
    }
    job = await until(id, ended)
    const paid = submits.filter((item) => item.shot === 's2')
    const byOld = paid.filter((item) => item.image === old).length
    assert.equal(byOld, 1, `作废后又照错图交了 ${byOld - 1} 条`)
    assert.deepEqual([job.status, paid.length, of('s1').length], ok ? ['done', 2, 2] : ['failed', 1, 1], `${slow} ${ok}`)
    assert.equal(job.usage.videos, submits.length)
  }
  // 还在排队没交出去，图就作废了：一条都不照错图交
  reset(); card(['worn', 1], ['touch', 1], ['tray', 2])
  let bad = ''
  frameBad = (path) => path === bad
  submitGate = (input) => {
    // 图重画好以后网才通
    if (input.shot.id === 's2' && images.filter((item) => item.setup === 1).length < 2) throw new Error('无法连接云端服务：fetch failed')
  }
  video = (submit) => {
    if (submit.shot !== 's1' || (bad && submit.image !== bad)) return good
    bad = submit.image
    return wrongFrame
  }
  job = await run()
  assert.equal(job.status, 'done', job.error)
  assert.ok(bad)
  assert.deepEqual([of('s2').length, submits.filter((item) => item.shot === 's2' && item.image === bad).length], [1, 0], '联上网时图已作废，不能再照它交')

  // ---- 整条检查才说款式不对：重做时也换动作；片子按新动作剪
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  let checks = 0
  final = () => (checks++ ? [] : [{ shotId: 's2', kind: 'design', text: '和别的镜头不是同一件' }])
  job = await run()
  assert.deepEqual([job.status, of('s2'), clips.length, clips.some((clip) => clip.reverse)], ['done', ['puton', 'compare'], 3, false])
  // 换了人这类不是款式坏
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  checks = 0
  final = () => (checks++ ? [] : [{ shotId: 's2', kind: 'person', text: '换了个人' }])
  assert.deepEqual([(await run()).status, of('s2')], ['done', ['puton', 'puton']])

  // ---- 残片：只有前面一小段能用的镜头，再做一次要真的重拍，不能一直卡着
  reset(); card(['turn', 1])
  video = (_submit, _count, needSec) => (needSec > 0.95 ? { ...changed, goodUntilSec: 1.3 } : good)
  job = await run()
  assert.deepEqual([job.status, job.partial, job.thin, submits.length], ['failed', true, ['s1'], 4], job.error)
  assert.match(job.error!, /成片不完整：计划 2\.0 秒/)
  video = () => good
  await viralShootService.retry(job.id)
  job = await until(job.id, ended)
  assert.deepEqual([job.status, job.partial, job.thin, submits.length, job.oldFinals?.length ?? 0], ['done', undefined, undefined, 5, 0], '重拍一条就好；残片不留旧版')

  // ---- 完整的那版不会被残片盖掉，连着重做几次也还在
  reset(); card(['turn', 1], ['tray', 2])
  job = await run()
  assert.equal(job.status, 'done')
  const whole = job.finalTakes!
  assert.equal(whole.length, 2)
  video = (submit) => (submit.shot === 's2' ? changed : good)
  for (let round = 0; round < 4; round += 1) {
    const saved = (await viralJobStore.read()).get(job.id)!
    saved.takes.s2 = []
    await viralJobStore.save(saved)
    resetViralShootForTest()
    await viralShootService.retry(job.id)
    job = await until(job.id, ended)
    assert.deepEqual([job.status, job.partial, job.finalTakes], ['failed', undefined, whole], `第 ${round + 1} 次`)
  }
  assert.match(job.error!, /以前那版还在/)
  await viralShootService.restoreFinal(job.id)
  assert.equal((await get(job.id)).status, 'review')

  // ---- 重启：正在重画换了动作的第一张。接着画，不重拍旧动作、不多花；还是同一个人；画不成也不拖垮整条
  for (const works of [true, false]) {
    reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
    video = (submit) => (submit.action === 'worn' ? changed : good)
    imageOk = (action) => works || action !== 'compare'
    frozen = (action) => action === 'compare'
    const id = await begin()
    await when(() => submits.length === 3)
    for (let i = 0; i < 400 && !(await get(id)).images['1']?.swapped; i += 1) await wait(3)
    assert.equal((await get(id)).images['1']!.swapped, true)
    const old = images.find((item) => item.setup === 1)!.out
    resetViralShootForTest()
    frozen = undefined
    await wait(60)
    job = await until(id, ended)
    assert.deepEqual([job.status, of('s1')], works ? ['done', ['worn', 'compare']] : ['failed', ['worn']])
    assert.ok(job.finalPath)
    assert.equal(submits.length, works ? 4 : 3)
    const made = images.filter((item) => item.action === 'compare')
    assert.equal(made.length, works ? 1 : 2)
    assert.ok(made.every((item) => item.master === images.find((other) => other.setup === 2)!.out), '照同一个人、同一个地方的画面画')
    assert.equal(images.find((item) => item.setup === 2)!.master, old)
  }

  // ---- 重启时别的画面也还没画好：新的第一张照换之前那张画，不会变成另一个人
  reset(); card(['worn', 1], ['tray', 2])
  video = (submit) => (submit.action === 'worn' ? changed : good)
  frozen = (action) => action !== 'worn'
  let id = await begin()
  for (let i = 0; i < 400 && !(await get(id)).images['1']?.swapped; i += 1) await wait(3)
  resetViralShootForTest()
  frozen = undefined
  await wait(40)
  job = await until(id, ended)
  assert.deepEqual([job.status, of('s1'), of('s2'), images.length], ['done', ['worn', 'worn', 'compare'], ['tray'], 3])
  assert.equal(images.find((item) => item.setup === 2)!.master, images[0]!.out)

  // ---- 重启：换了动作的视频还在平台上，接着等，不再交
  reset(); card(['worn', 1], ['puton', 2], ['tray', 3])
  video = (submit) => (submit.action === 'puton' ? changed : good)
  query = (submit) => (submit.action === 'compare' && holding ? { status: 'running' } : undefined)
  let holding = true
  id = await begin()
  await when(() => submits.length === 4)
  await wait(30)
  resetViralShootForTest()
  await wait(40)
  holding = false
  job = await until(id, ended)
  assert.deepEqual([job.status, submits.length, images.length, job.usage.videos], ['done', 4, 4, 4])

  // ---- 停止后再做一次：坏过几条还记得，不再照旧动作拍
  reset(); card(['touch', 1])
  video = (submit) => (submit.action === 'touch' ? changed : good)
  query = (submit) => (nth(submit) === 2 && submit.action === 'touch' && holding ? { status: 'running' } : undefined)
  holding = true
  id = await begin()
  await when(() => submits.length === 2)
  await wait(20)
  await viralShootService.stop(id)
  await wait(40)
  holding = false
  await viralShootService.retry(id)
  job = await until(id, ended)
  assert.deepEqual([job.status, of('s1'), job.usage.videos], ['done', ['touch', 'touch', 'compare'], 3])

  // ---- 停在重画的时候：再做一次接着画，旧动作的视频不会再被拿出来查
  reset(); card(['touch', 1])
  video = (submit) => (submit.action === 'touch' ? changed : good)
  let drawing = true
  holdImage = (action) => drawing && action === 'compare'
  id = await begin()
  for (let i = 0; i < 400 && !(await get(id)).images['1']?.swapped; i += 1) await wait(3)
  await viralShootService.stop(id)
  drawing = false
  await wait(60)
  await viralShootService.retry(id)
  job = await until(id, ended)
  assert.deepEqual([job.status, of('s1')], ['done', ['touch', 'touch', 'compare']])

  // ---- 老记录没有标记：接着做时照旧原样补拍
  reset(); card(['touch', 1])
  holding = true
  query = () => (holding ? { status: 'running' } : undefined)
  id = await begin()
  await when(() => submits.length === 1)
  await wait(20)
  resetViralShootForTest()
  await wait(40)
  const stored = (await viralJobStore.read()).get(id)!
  stored.takes.s1 = [1, 2].map(() => ({ modelId: 'm1', status: 'bad', path: reference, reason: '款式变了', goodUntilSec: 0 }))
  await viralJobStore.save(stored)
  resetViralShootForTest()
  holding = false
  submits = []
  job = await until(id, ended)
  assert.deepEqual([job.status, of('s1'), images.length], ['done', ['touch'], 1])

  assert.ok(looks > 0)
  console.log('viral-shoot calm retake smoke OK')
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
