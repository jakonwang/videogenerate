/** 剧情创意：停止、删除、每一步关掉软件再打开，都不能白付、不能重复买。引擎是假的，不联网不花钱 */
import assert from 'node:assert/strict'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gate, setup, wait } from './story-video-fake'

const never = () => new Promise<never>(() => undefined)

async function main() {
  const { root, service, bought, use, restart, get, until, at, create, board, review, reset } = await setup()

  // ---- 想点子、画人物、画分镜、重画时关软件：接着做，画好的不重画
  use({ think: never })
  let id = await create()
  await restart()
  await at(id, 'pick')
  use({ drawShot: async (input) => { bought.shots.push(input.shot.id); if (input.shot.id === 's2') return await never(); writeFileSync(input.outPath, 'i'); if (input.lastOutPath) writeFileSync(input.lastOutPath, 'i'); return { images: 1 } } })
  await service.choose(id, 'i1')
  await until(id, (job) => job.images.s1?.status === 'ok' && job.images.s3?.status === 'ok' && job.images.s2?.tries === 1)
  await restart()
  let job = await at(id, 'board')
  assert.deepEqual([bought.cast.length, bought.shots.sort(), job.images.s2!.tries], [2, ['s1', 's2', 's2', 's3'], 2])
  // 每次都画到一半关掉：到 3 次就停，不会一直买
  use({ drawShot: async (input) => { bought.shots.push(input.shot.id); return await never() } })
  await service.redrawShot(id, 's1')
  for (let i = 0; i < 5; i += 1) await restart({ drawShot: async (input) => { bought.shots.push(input.shot.id); return await never() } })
  job = await at(id, 'board')
  assert.deepEqual([bought.shots.length, job.images.s1!.status], [3, 'ok'], '重画没成，原来那张还在')
  assert.ok(job.error)
  // 画好了、检查时关掉：只查，不重画
  use({ checkImage: never })
  await service.redrawShot(id, 's1')
  await wait(30)
  await restart()
  job = await at(id, 'board')
  assert.deepEqual([bought.shots, job.images.s1!.status], [['s1'], 'ok'])

  // ---- 拍的时候关软件：有编号的接着等，不重买
  use({ queryVideo: never })
  await service.shoot(id)
  await until(id, (item) => Object.values(item.takes).flat().filter((take) => take.status === 'running' && take.taskId).length === 3)
  await restart()
  job = await at(id, 'review')
  assert.deepEqual([bought.videos.length, job.usage.videos], [3, 3])

  // ---- 正在交的时候关软件：说不准扣没扣，停下来问；别的镜头的片段留着
  use()
  id = await board()
  use({ submitVideo: async ({ shot }) => { bought.videos.push(shot.id); return shot.id === 's1' ? await never() : `t-${shot.id}` } })
  await service.shoot(id)
  await until(id, (item) => item.takes.s2?.[0]?.status === 'ok' && item.takes.s3?.[0]?.status === 'ok')
  await restart()
  job = await get(id)
  assert.deepEqual([job.status, job.resume, job.takes.s1![0]!.status, job.takes.s1![0]!.maybePaid], ['failed', 'shooting', 'failed', true])
  assert.match(job.error!, /镜头 1.*再做一次/)
  await wait(30)
  assert.equal(bought.videos.length, 3, '没点之前不买')
  await service.retry(id)
  await at(id, 'review')
  assert.deepEqual([bought.videos.length, bought.videos.at(-1)], [4, 's1:m2'])

  // ---- 检查片段、合成、成片检查时关软件
  for (const change of [{ checkTake: never }, { compose: never }, { checkFinal: never }]) {
    use()
    id = await board()
    use(change)
    await service.shoot(id)
    await wait(60)
    await restart()
    await at(id, 'review')
    assert.equal(bought.videos.length, 3, Object.keys(change)[0])
  }
  assert.equal(bought.composed, 1, '合成好了只差检查：不重新合成')

  // ---- 停止：不再买新的；已经交出去的留着，再做一次接着等
  use()
  id = await board()
  use({ queryVideo: async () => ({ status: 'running' }), submitVideo: async ({ shot }) => { bought.videos.push(shot.id); return `t-${shot.id}` } })
  await service.shoot(id)
  await until(id, () => bought.videos.length === 3)
  await wait(20)
  job = await service.stop(id)
  assert.deepEqual([job.status, job.resume], ['stopped', 'shooting'])
  await wait(30)
  use()
  await service.retry(id)
  await at(id, 'review')
  assert.equal(bought.videos.length, 0)

  // ---- 交视频的那一刻停止：编号照样记下，不重买
  use()
  id = await board()
  const hold = gate()
  use({ submitVideo: async ({ shot }) => { bought.videos.push(shot.id); await hold.wait; return `t-${shot.id}` } })
  await service.shoot(id)
  await until(id, () => bought.videos.length === 3)
  await service.stop(id)
  const again = service.retry(id)
  await again
  assert.equal((await get(id)).queued, true, '上一轮停稳了才接着做')
  hold.open()
  await at(id, 'review')
  assert.equal(bought.videos.length, 3)

  // ---- 画图时停止：画好的那张留着，再做一次只查不重画；停止以后不改状态
  const slow = gate()
  use({ drawCast: async ({ cast, outPath }) => { bought.cast.push(cast.id); await slow.wait; writeFileSync(outPath, 'c') } })
  id = await create()
  await at(id, 'pick')
  await service.choose(id, 'i1')
  await until(id, () => bought.cast.length === 2)
  await service.stop(id)
  slow.open()
  await wait(40)
  job = await get(id)
  assert.deepEqual([job.status, job.resume, bought.shots.length, job.usage.images], ['stopped', 'drawing', 0, 2])
  await service.retry(id)
  await at(id, 'board')
  assert.deepEqual([bought.cast.length, bought.shots.length], [2, 3])

  // ---- 停止重画：回到原来那张；晚到的结果不盖掉后面重画的
  const late = gate()
  const before = job = await get(id)
  use({ drawShot: async ({ shot, outPath, note }) => { bought.shots.push(shot.id); if (note === '旧') await late.wait; writeFileSync(outPath, note!); return { images: 1 } } })
  await service.redrawShot(id, 's1', '旧')
  await until(id, () => bought.shots.length === 1)
  job = await service.stop(id)
  assert.deepEqual([job.status, job.working, job.images.s1!.path], ['board', undefined, before.images.s1!.path])
  await service.redrawShot(id, 's1', '新')
  late.open()
  job = await at(id, 'board')
  const { readFileSync } = await import('node:fs')
  assert.deepEqual([bought.shots.length, readFileSync(job.images.s1!.path!, 'utf8')], [2, '新'])

  // ---- 正在做的删掉：列表马上没了，做完了也不写回来
  const last = gate()
  use({ submitVideo: async ({ shot }) => { bought.videos.push(shot.id); await last.wait; return 't' } })
  await service.shoot(id)
  await until(id, () => bought.videos.length === 3)
  await service.remove(id)
  assert.equal(await get(id), undefined)
  last.open()
  await wait(80)
  assert.deepEqual([await get(id), existsSync(join(root, 'data', 'story-video', id)), existsSync(join(root, 'data', 'db', 'story-video-jobs', `${id}.json`)), bought.videos.length], [undefined, false, false, 3])

  // ---- 重拍到一半关软件：只补那个镜头
  use()
  id = await review()
  reset()
  use({ queryVideo: never })
  await service.reshoot(id, 's3')
  await until(id, (item) => item.takes.s3!.at(-1)!.status === 'running')
  await restart()
  await at(id, 'review')
  assert.deepEqual([bought.videos.map((item) => item.slice(0, 2)), bought.composed], [['s3'], 1])

  rmSync(root, { recursive: true, force: true })
  console.log('story-video-service-restart ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
