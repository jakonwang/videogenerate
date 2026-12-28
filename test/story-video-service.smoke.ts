/** 剧情创意：正常走一遍、重试和买几条的上限、连点、改台词和重画的规则。引擎是假的，不联网不花钱 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { gate, setup, wait } from './story-video-fake'

const fail = (text: string, extra: object = {}) => Object.assign(new Error(text), extra)

async function main() {
  const { root, service, bought, notes, calls, base, use, get, until, at, create, board, review, reset, no } = await setup()
  const dir = (id: string) => join(root, 'data', 'story-video', id)

  // ---- 从头到尾：短剧、创意各一条
  for (const kind of ['drama', 'creative'] as const) {
    use()
    const made = await service.create({ kind, voice: 'speak', productId: 'p1' })
    assert.deepEqual([made.status, made.language, made.productName, 'hidden' in made], ['thinking', 'vi', '雪花戒指 E-33', false])
    let job = await at(made.id, 'pick')
    assert.equal(job.ideas.length, 3)
    await service.moreIdeas(made.id)
    job = await at(made.id, 'pick')
    assert.deepEqual([job.oldTitles, calls.avoid[1]], [['点子1-1', '点子1-2', '点子1-3'], ['点子1-1', '点子1-2', '点子1-3']])
    await service.choose(made.id, 'i2')
    job = await at(made.id, 'board')
    assert.equal(job.title, '点子2-2')
    assert.deepEqual([bought.cast.sort(), bought.shots.sort(), job.usage], [['c1', 'c2'], ['s1', 's2', 's3'], { images: 6, videos: 0 }], 'morph 算两张')
    await no(service.approve(made.id), /还没有成片/)
    await service.shoot(made.id)
    job = await at(made.id, 'review')
    assert.deepEqual([bought.videos.length, job.usage.videos, bought.composed, job.checks?.length, job.finalSec], [3, 3, 1, 4, 9])
    assert.deepEqual(job.takes.s2![0]!.heard, [{ from: 0, to: 1, text: 'x' }])
    job = await service.approve(made.id)
    assert.deepEqual([job.status, calls.inbox], ['done', [`story:${made.id}`]])
    await service.remove(made.id)
    assert.deepEqual([(await service.list()).length, existsSync(dir(made.id)), readdirSync(join(root, 'data', 'db', 'story-video-jobs')).length], [0, false, 0])
  }

  // ---- 续集：人物的图抄过来不重画，集数往后排；换点子、删掉上一集都不影响
  let brief: any
  use({ think: async (input) => { brief = input; return [{ id: 'i1', title: `第${input.last?.no ?? 1}集的事`, hook: '', twist: '', product: '', shots: 3, seconds: 9, people: 2, genre: 'office' }] }, write: async (input) => { brief = input; const made = await base.write(input); return input.last ? { ...made, cast: input.last.cast } : made } })
  const one = await review()
  assert.equal((await get(one)).genre, 'office', '挑了点子就归类')
  await no(service.create({ kind: 'drama', voice: 'speak', productId: 'p2', from: await board() }), /还没有拍好/)
  bought.cast = []
  const two = (await service.create({ kind: 'creative', voice: 'caption', productId: 'p2', from: one })).id
  let ep = await at(two, 'pick')
  assert.deepEqual([ep.kind, ep.voice, ep.series, brief.last.cast.length, brief.last.story.length], ['drama', 'speak', { id: one, no: 2, name: '第1集的事' }, 2, 3])
  await no(service.create({ kind: 'drama', voice: 'speak', productId: 'p2', from: one }), /第 2 集还没做完/)
  await service.choose(two, 'i1')
  await at(two, 'board')
  await service.backToIdeas(two)
  await service.choose(two, 'i1')
  ep = await at(two, 'board')
  assert.equal(bought.cast.length, 0, '老人物不花钱重画')
  await service.remove(one)
  assert.ok(ep.cast.every((item) => item.path!.startsWith(dir(two)) && existsSync(item.path!)))
  await service.shoot(two)
  await at(two, 'review')
  ep = await at((await service.create({ kind: 'drama', voice: 'speak', productId: 'p1', from: two })).id, 'pick')
  assert.deepEqual(ep.series, { id: one, no: 3, name: '第1集的事' }, '第 1 集删了还认得这部剧')
  for (const item of await service.list()) await service.remove(item.id)

  // ---- 图：不合格最多画 3 次，留最后一张给用户看；没查成的不重画
  use({ checkImage: async ({ shot }) => (shot.id === 's1' ? { ok: false, problem: '手指多了', fix: 'five fingers' } : shot.id === 's2' ? { ok: false, unsure: true } : { ok: true }) })
  let id = await board()
  let job = await get(id)
  assert.deepEqual(bought.shots.sort(), ['s1', 's1', 's1', 's2', 's3'])
  assert.deepEqual([job.images.s1!.status, job.images.s1!.problem, job.images.s1!.tries, job.images.s2!.status, job.usage.images], ['bad', '手指多了', 3, 'unsure', 8])
  assert.equal(notes.filter((note) => note === 'five fingers').length, 2, '重画时带上哪里不对')
  await wait(50)
  assert.equal(readdirSync(dir(id)).filter((name) => name.startsWith('image_')).length, 4, '换下来的图删掉')
  await service.shoot(id)
  await at(id, 'review')

  // ---- 图可能扣了钱但没拿到：占次数，3 次就停；平台没收的不算钱
  use({ drawShot: async ({ shot }) => { bought.shots.push(shot.id); throw fail('HTTP 504', { maybePaid: true }) } })
  id = await create()
  await at(id, 'pick')
  await service.choose(id, 'i1')
  job = await at(id, 'failed')
  assert.deepEqual([bought.shots.length, job.resume, job.usage.images], [9, 'drawing', 2 + 3 + 3 + 6])
  assert.match(job.error!, /镜头 1没画出来/)
  use()
  await service.retry(id)
  await at(id, 'board')
  assert.deepEqual([bought.cast, bought.shots.length], [[], 3], '画好的人物接着用')
  use({ drawCast: async ({ cast }) => { bought.cast.push(cast.id); throw fail('内容不合规', { maybePaid: false }) } })
  id = await create()
  await at(id, 'pick')
  await service.choose(id, 'i1')
  job = await at(id, 'failed')
  assert.deepEqual([job.usage.images, bought.cast.length], [0, 8])

  // ---- 余额不够：马上停，不再试
  use({ submitVideo: async ({ shot }) => { bought.videos.push(shot.id); throw fail('账户余额不足', { refused: true }) } })
  id = await board()
  await service.shoot(id)
  job = await at(id, 'failed')
  assert.ok(bought.videos.length <= 3)
  assert.deepEqual([job.usage.videos, job.error, Object.values(job.takes).flat().length], [0, '账户余额不足', 0])

  // ---- 平台自己没做出来：不算拍得不好，每个镜头多给一次，一直坏也会停
  let down = 1
  use({ queryVideo: async () => (down-- > 0 ? { status: 'failed', error: '平台故障' } : { status: 'done', url: 'u' }), checkTake: async ({ shot }) => (shot.id === 's1' ? { ok: false, problem: '戒指变形', fix: '' } : { ok: true }) })
  id = await board()
  await service.shoot(id)
  await at(id, 'failed')
  assert.equal(bought.videos.length, 5, `坏一次多拍一条：${bought.videos}`)
  use({ queryVideo: async () => ({ status: 'failed', error: '平台故障' }) })
  id = await board()
  await service.shoot(id)
  await at(id, 'failed')
  assert.equal(bought.videos.length, 9, '一直坏：每个镜头 3 次就停')
  use({ queryVideo: async () => ({ status: 'failed', error: '平台已查不到这个任务', gone: true }) })
  id = await board()
  await service.shoot(id)
  assert.match((await at(id, 'failed')).error!, /可能已经扣过费/)
  assert.equal(bought.videos.length, 3, '查不到的不自动重买')

  // ---- 视频：每个镜头自动最多买 2 条，都不行就说是哪个镜头；再做一次只补那个
  use({ checkTake: async ({ shot }) => (shot.id === 's2' ? { ok: false, problem: '戒指变形', fix: 'keep ring' } : { ok: true }) })
  id = await board()
  await service.shoot(id)
  job = await at(id, 'failed')
  assert.deepEqual([bought.videos.length, bought.composed, job.usage.videos], [4, 0, 4])
  assert.match(job.error!, /镜头 2.*戒指变形/)
  assert.ok(!job.error!.includes('镜头 1'))
  use()
  await service.retry(id)
  job = await at(id, 'review')
  assert.deepEqual([bought.videos, job.usage.videos], [['s2:m1'], 5])

  // ---- 没查成的片段照用，不重买
  use({ checkTake: async () => { throw new Error('看图平台没回应') } })
  id = await review()
  assert.deepEqual([bought.videos.length, (await get(id)).takes.s1![0]!.status], [3, 'unsure'])

  // ---- 平台没收：不花钱再交，换模型；一直不收才停
  let refusals = 0
  use({ submitVideo: async ({ shot, modelId }) => { if (shot.id === 's1' && refusals++ < 2) throw fail('平台忙', { refused: true }); bought.videos.push(`${shot.id}:${modelId}`); return 't' } })
  id = await review()
  job = await get(id)
  assert.deepEqual([bought.videos.length, job.usage.videos, job.takes.s1!.length], [3, 3, 1])
  use({ submitVideo: async ({ shot }) => { if (shot.id === 's1') { bought.videos.push('no'); throw fail('不让拍', { refused: true }) } return 't' } })
  id = await board()
  await service.shoot(id)
  job = await at(id, 'failed')
  assert.deepEqual([bought.videos.length, job.usage.videos], [4, 2])
  assert.match(job.error!, /镜头 1.*不让拍/)

  // ---- 交到一半断了，可能扣过费：不自动重买；用户点了才买
  use({ submitVideo: async ({ shot }) => { bought.videos.push(shot.id); if (shot.id === 's3') throw fail('连接断开', { unsure: true }); return 't' } })
  id = await board()
  await service.shoot(id)
  job = await at(id, 'failed')
  assert.deepEqual([bought.videos.length, job.usage.videos, job.takes.s3!.length, job.takes.s3![0]!.maybePaid], [3, 3, 1, true])
  assert.match(job.error!, /镜头 3.*可能已经扣过费/)
  use()
  await service.retry(id)
  await at(id, 'review')
  assert.deepEqual(bought.videos.map((item) => item.slice(0, 2)), ['s3'])

  // ---- 等太久：不重买，再做一次接着等；还没有才重新买。查进度断网不算失败
  let mode: 'running' | 'done' = 'running'
  const offline = new Set<string>()
  use({ queryVideo: async ({ taskId }) => { if (taskId === 'task1' && mode === 'running') return { status: 'running' }; if (!offline.has(taskId)) { offline.add(taskId); throw new Error('fetch failed') }; return { status: 'done', url: 'u' } } }, { timeoutMs: 300 })
  id = await board()
  await service.shoot(id)
  job = await at(id, 'failed')
  assert.match(job.error!, /20 分钟/)
  assert.equal(bought.videos.length, 3)
  mode = 'done'
  await service.retry(id)
  await at(id, 'review')
  assert.equal(bought.videos.length, 3)
  mode = 'running'
  use({ queryVideo: async ({ taskId }) => ({ status: taskId === 'task1' ? 'running' : 'done', url: 'u' }) }, { timeoutMs: 300 })
  id = await board()
  await service.shoot(id)
  await at(id, 'failed')
  await service.retry(id)
  job = await at(id, 'failed')
  assert.match(job.error!, /要再花一次钱/)
  assert.equal(bought.videos.length, 3, '说好接着等的，不偷偷重买')
  await service.retry(id)
  await at(id, 'review')
  assert.equal(bought.videos.length, 4)

  // ---- 一直下载不下来：第一次说接着下载，第二次说清楚要再花钱
  use({ download: async () => { throw new Error('下载地址可能失效了') } })
  id = await board()
  await service.shoot(id)
  assert.match((await at(id, 'failed')).error!, /不重新花钱/)
  await service.retry(id)
  assert.match((await at(id, 'failed')).error!, /要再花一次钱/)
  assert.equal(bought.videos.length, 3)

  // ---- 变身镜头先画的尾帧花了钱、首帧没画成：花的照记，占一次次数
  use({ drawShot: async ({ shot }) => { bought.shots.push(shot.id); if (shot.id === 's3') throw fail('没画成', { maybePaid: false, images: 1 }); return { images: 1 } } })
  id = await create()
  await at(id, 'pick')
  await service.choose(id, 'i1')
  await at(id, 'failed')
  assert.equal(bought.shots.filter((one) => one === 's3').length, 3)

  // ---- 连点两下：只做一次
  use()
  // 语言：不选用店铺市场的；选了就用选的；不认识的不收
  assert.equal((await service.create({ kind: 'drama', voice: 'speak', productId: 'p1', wish: '语言' })).language, 'vi')
  assert.equal((await service.create({ kind: 'drama', voice: 'speak', productId: 'p1', wish: '语言', language: 'th' })).language, 'th', '同样的内容换了语言是新的一条')
  await assert.rejects(service.create({ kind: 'drama', voice: 'speak', productId: 'p1', language: 'xx' as never }), /还不支持/)
  const twice = await Promise.allSettled([1, 2].map(() => service.create({ kind: 'drama', voice: 'speak', productId: 'p1', wish: '连点' })))
  assert.equal(twice.filter((item) => item.status === 'fulfilled').length, 1)
  id = (twice.find((item) => item.status === 'fulfilled') as PromiseFulfilledResult<{ id: string }>).value.id
  await at(id, 'pick')
  const double = async (task: () => Promise<unknown>) => assert.equal((await Promise.allSettled([task(), task()])).filter((item) => item.status === 'fulfilled').length, 1)
  await double(() => service.choose(id, 'i1'))
  await at(id, 'board')
  assert.equal(bought.shots.length, 3)
  await double(() => service.shoot(id))
  await at(id, 'review')
  assert.equal(bought.videos.length, 3)
  await double(() => service.reshoot(id, 's1'))
  await no(service.saveLines(id, []), /正在做/)
  await at(id, 'review')
  assert.equal(bought.videos.length, 4)

  // ---- 分镜上重画、换人物
  use()
  id = await board()
  const before = await get(id)
  reset()
  const hold = gate()
  use({ drawShot: async ({ shot, outPath }) => { bought.shots.push(shot.id); await hold.wait; (await import('node:fs')).writeFileSync(outPath, 'n'); return { images: 1 } } })
  job = await service.redrawShot(id, 's1', '近一点')
  assert.deepEqual([job.status, job.working, job.images.s1!.status], ['board', ['s1'], 'drawing'])
  await no(service.shoot(id), /正在做/)
  await no(service.redrawShot(id, 's2'), /正在做/)
  await no(service.backToIdeas(id), /正在做/)
  hold.open()
  job = await at(id, 'board')
  assert.deepEqual(bought.shots, ['s1'])
  assert.notEqual(job.images.s1!.path, before.images.s1!.path)
  assert.equal(job.images.s2!.path, before.images.s2!.path)
  use()
  await service.redrawCast(id, 'c2', '年轻一点')
  job = await at(id, 'board')
  assert.deepEqual([bought.cast, bought.shots], [['c2'], ['s1']], '只重画有他的镜头')
  assert.notEqual(job.cast[1]!.path, before.cast[1]!.path)
  // 重画没成：原来那张还在，说明原因
  use({ drawShot: async () => { throw fail('余额不足') } })
  const kept = job.images.s2!.path
  await service.redrawShot(id, 's2')
  job = await at(id, 'board')
  assert.deepEqual([job.images.s2!.path, job.images.s2!.status, job.error], [kept, 'ok', '余额不足'])
  // 人物换好了、镜头没画成：那张标出来还是原来的人
  await service.redrawCast(id, 'c2')
  job = await at(id, 'board')
  assert.deepEqual([job.images.s1!.status, job.images.s1!.problem], ['bad', '还是原来的人物，请重画这个镜头'])
  rmSync(job.images.s1!.path!)
  await no(service.shoot(id), /镜头 1还没有图/)
  // 换点子：点子和花费还在
  const { usage } = job
  job = await service.backToIdeas(id)
  assert.deepEqual([job.status, job.ideas.length, job.shots, job.usage, job.title], ['pick', 3, [], usage, undefined])

  // ---- 拍到一半没成：可以改台词、重画；开口的话变了、图换了，旧片段不用
  use({ checkTake: async ({ shot }) => ({ ok: shot.id !== 's3', problem: 'x' }) })
  id = await board()
  await service.shoot(id)
  await at(id, 'failed')
  use()
  job = await service.saveLines(id, [{ shotId: 's1', zh: '改了' }])
  assert.deepEqual([job.status, job.shots[0]!.line!.text, job.takes.s1!.length], ['board', 'vi(改了)', 1], '字幕变了片段照用')
  job = await service.saveLines(id, [{ shotId: 's2', text: 'ba', zh: '二' }])
  assert.deepEqual([job.shots[1]!.line!.zh, job.takes.s2], ['zh(ba)', undefined])
  await service.redrawShot(id, 's1')
  job = await at(id, 'board')
  assert.equal(job.takes.s1, undefined)
  await service.shoot(id)
  await at(id, 'review')
  assert.deepEqual([bought.videos.map((item) => item.slice(0, 2)).sort(), calls.lines], [['s1', 's2', 's3'], ['vi(改了)', 'ba', '']])

  // ---- 成片上：改台词只重新合成，重拍只买那一条，通过后再改要先撤下
  reset()
  await service.approve(id)
  const old = (await get(id)).finalPath
  await service.saveLines(id, [{ shotId: 's2', text: 'bon' }])
  job = await at(id, 'review')
  assert.deepEqual([bought.videos.length, bought.composed, job.takes.s2!.length, calls.guard.length], [0, 1, 1, 1])
  await wait(50)
  assert.ok(old !== job.finalPath && !existsSync(old!), '换新文件名，旧的删掉')
  await service.reshoot(id, 's2')
  job = await at(id, 'review')
  assert.deepEqual([bought.videos.length, bought.composed, calls.guard.length, job.takes.s2!.map((take) => take.status)], [1, 2, 2, ['bad', 'ok']])
  // 重拍 2 次都不行：用回原来那条，成片不重新合成
  use({ checkTake: async () => ({ ok: false, problem: '脸变了' }) })
  const final = job.finalPath
  await service.reshoot(id, 's2')
  job = await at(id, 'review')
  assert.deepEqual([bought.videos.length, bought.composed, job.finalPath], [2, 0, final])
  assert.match(job.error!, /镜头 2.*先用回原来那条/)
  assert.equal(job.takes.s2!.filter((take) => take.status === 'ok').length, 1)
  // 正在发布的不让换
  use({}, { redoGuard: async () => { throw new Error('这条正在发布，不能重做') } })
  await no(service.reshoot(id, 's1'), /正在发布/)
  assert.deepEqual([(await get(id)).status, bought.videos.length], ['review', 0])
  // 收件箱没记上：这里的通过不丢
  use({}, { approveInbox: async () => { throw new Error('坏了') } })
  assert.equal((await service.approve(id)).status, 'done')
  // 还排着发布的：列表里没了，文件夹留着
  use({}, { publishing: async () => [final!] })
  await service.remove(id)
  assert.deepEqual([await get(id), existsSync(final!)], [undefined, true])

  // ---- 同时最多做 2 条
  const slow = gate()
  let most = 0
  let now = 0
  use({ think: async () => { now += 1; most = Math.max(most, now); await slow.wait; now -= 1; return [{ id: 'i1', title: 't', hook: '', twist: '', product: '', shots: 1, seconds: 3, people: 1 }] } })
  const ids = [await create(), await create(), await create()]
  await until(ids[2]!, (item) => item.queued === true)
  assert.equal((await service.list()).filter((item) => item.queued).length, 1)
  slow.open()
  for (const one of ids) await at(one, 'pick')
  assert.equal(most, 2)

  rmSync(root, { recursive: true, force: true })
  console.log('story-video-service ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
