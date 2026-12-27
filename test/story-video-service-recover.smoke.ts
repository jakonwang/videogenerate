/** 剧情创意：做好的成片不能因为重拍、改字幕没做完就丢；换人登录、停止时的花费。引擎和平台都是假的，不联网不花钱 */
import assert from 'node:assert/strict'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { setTeamGateSource, teamGateChanged } from '../src/main/lib/teamGate'
import { withMember } from '../src/main/lib/teamMember'
import type { StoryJob } from '../src/shared/storyVideo'
import { gate, setup, wait } from './story-video-fake'

const fail = (text: string, extra: object = {}) => Object.assign(new Error(text), extra)
const never = () => new Promise<never>(() => undefined)

async function main() {
  const { root, service, bought, use, restart, get, until, at, board, review, no } = await setup()
  /** 成片、台词、用的片段都和原来一样，能再点通过 */
  const intact = async (id: string, before: StoryJob, why: RegExp) => {
    const job = await until(id, (item) => item.status === 'review')
    assert.deepEqual([job.finalPath, job.shots, job.checks, job.resume, job.working, existsSync(job.finalPath!)], [before.finalPath, before.shots, before.checks, undefined, undefined, true])
    assert.match(job.error!, why)
    return job
  }

  // ---- 1 重拍还没买就停：回到原来的成片，能再通过
  use()
  let id = await review()
  await service.approve(id)
  let before = await get(id)
  const hold = gate()
  use({ videoModels: async () => { await hold.wait; return ['m1'] } })
  await service.reshoot(id, 's1')
  await service.stop(id)
  await intact(id, before, /已停止.*再点一次通过/)
  hold.open()
  await wait(40)
  assert.equal(bought.videos.length, 0)
  assert.equal((await service.approve(id)).status, 'done')
  // 余额不够
  use({ submitVideo: async () => { throw fail('账户余额不足', { refused: true }) } })
  await service.reshoot(id, 's1')
  await intact(id, before, /余额不足/)
  // 改字幕、合成失败：台词也换回来
  use({ product: async () => { throw fail('商品库里没有这个商品了') } })
  await service.saveLines(id, [{ shotId: 's1', text: 'moi', zh: '新' }])
  await intact(id, before, /没有这个商品/)
  // 片段拍好了、合成失败：成片换回来，再点重拍直接用拍好的，不重新买
  use({ compose: async () => { throw fail('合成失败') } })
  await service.reshoot(id, 's1')
  let job = await intact(id, before, /合成失败/)
  assert.equal(bought.videos.length, 1)
  use()
  await service.reshoot(id, 's1')
  job = await at(id, 'review')
  assert.deepEqual([bought.videos.length, bought.composed, job.error], [0, 1, undefined])
  assert.notEqual(job.finalPath, before.finalPath)
  // 重新合成好了、检查时停：用新的成片
  use({ checkFinal: never })
  const first = job.finalPath
  await service.saveLines(id, [{ shotId: 's1', text: 'moi', zh: '新' }])
  await until(id, (item) => item.finalPath !== first)
  job = await service.stop(id)
  assert.deepEqual([job.status, job.shots[0]!.line!.text, job.checks!.length], ['review', 'moi', 4])

  // ---- 1 已经有编号的：先停着，再做一次接着等；一直做不下去也不丢成片，编号留着
  use()
  id = await review()
  before = await get(id)
  use({ queryVideo: async () => ({ status: 'running' }) })
  await service.reshoot(id, 's2')
  await until(id, (item) => item.takes.s2!.at(-1)!.status === 'running')
  assert.deepEqual([(await service.stop(id)).status, bought.videos.length], ['stopped', 1])
  use({ product: async () => { throw fail('坏了') } })
  await service.retry(id)
  await at(id, 'failed')
  await service.retry(id)
  await intact(id, before, /坏了/)
  use()
  await service.reshoot(id, 's2')
  await at(id, 'review')
  assert.deepEqual([bought.videos.length, bought.composed], [0, 1], '接着取上次那条，不重新买')

  // ---- 1、4 交到一半关软件：说可能扣过费，成片还在
  before = await get(id)
  use({ submitVideo: never })
  await service.reshoot(id, 's2')
  await until(id, (item) => item.takes.s2!.at(-1)!.status === 'submitting')
  await restart()
  await intact(id, before, /镜头 2.*可能已经扣过费/)
  assert.equal(bought.videos.length, 0)

  // ---- 4 停止以后才知道可能扣过费：要写出来；没有成片的、有成片的、停完又关软件的
  for (const how of ['board', 'review', 'restart']) {
    use()
    id = how === 'review' ? await review() : await board()
    before = await get(id)
    const landing = gate()
    use({ submitVideo: async ({ shot }) => { bought.videos.push(shot.id); await landing.wait; throw fail('提交时断了', { unsure: true }) } })
    await (how === 'review' ? service.reshoot(id, 's1') : service.shoot(id))
    await until(id, (item) => Object.values(item.takes).flat().some((take) => take.status === 'submitting'))
    await wait(20)
    assert.equal((await service.stop(id)).status, 'stopped')
    if (how === 'restart') await restart()
    else landing.open()
    if (how === 'review') await intact(id, before, /镜头 1.*可能已经扣过费/)
    else {
      job = await until(id, (item) => Boolean(item.error))
      assert.equal(job.status, 'stopped')
      assert.match(job.error!, /镜头 1.*可能已经扣过费/)
    }
  }

  // ---- 3 很快换了一下账号又换回来：不算失败，接着做，不重买
  use()
  id = await board()
  let kind: any = { kind: 'owner' }
  setTeamGateSource(() => kind)
  const blip = gate()
  use({ submitVideo: async ({ shot }) => { bought.videos.push(shot.id); if (shot.id === 's1') await blip.wait; return `t-${shot.id}` } })
  await service.shoot(id)
  await until(id, () => bought.videos.length === 3)
  kind = { kind: 'blocked', reason: 'x' }
  teamGateChanged()
  await wait(40)
  kind = { kind: 'owner' }
  teamGateChanged()
  blip.open()
  await at(id, 'review')
  assert.equal(bought.videos.length, 3)

  // ---- 2 成员退出又登录：页面一刷新就接着做；别人登录不会替他做
  use()
  id = await board()
  const member = (memberId: string) => ({ kind: 'member', since: Date.now(), access: { memberId, switches: [], features: {} } })
  kind = member('A')
  const query = gate()
  use({ queryVideo: async () => { await query.wait; return { status: 'running' } } })
  await withMember('A', () => service.shoot(id))
  await until(id, () => bought.videos.length === 3)
  await wait(30)
  kind = { kind: 'blocked', reason: 'x' }
  query.open()
  await wait(60)
  use()
  kind = member('B')
  for (let i = 0; i < 5; i += 1) { await wait(10); assert.equal((await get(id)).status, 'shooting') }
  kind = member('A')
  await at(id, 'review')
  assert.equal(bought.videos.length, 0)
  kind = { kind: 'owner' }

  // ---- 5 下载地址失效：不反复下，说清楚要再花钱
  let loads = 0
  use({ download: async () => { loads += 1; throw fail('下载地址已经失效', { linkGone: true }) } })
  id = await board()
  await service.shoot(id)
  assert.match((await at(id, 'failed')).error!, /地址失效了.*要再花一次钱/)
  assert.deepEqual([loads, bought.videos.length], [6, 3])

  // ---- 6 检查时平台没回答：隔一会儿再问，还不行才请用户看，听到的话留着；余额不够就停，片段留着
  let asked = 0
  use({ checkTake: async () => { asked += 1; throw fail('平台太久没回应', { heard: [{ from: 0, to: 1, text: 'hai' }] }) } })
  id = await review()
  job = await get(id)
  assert.deepEqual([asked, job.takes.s2![0]!.status, job.takes.s2![0]!.heard?.[0]?.text], [9, 'unsure', 'hai'])
  use({ checkTake: async () => { throw fail('平台余额或点数不够，充值后再试') } })
  id = await board()
  await service.shoot(id)
  assert.match((await at(id, 'failed')).error!, /余额/)
  const paid = bought.videos.length
  use()
  await service.retry(id)
  await at(id, 'review')
  assert.equal(paid + bought.videos.length, 3)

  // ---- 9 片段文件不在了：改字幕不会悄悄买，重拍才买
  before = await get(id)
  rmSync(before.takes.s1![0]!.path!)
  use()
  await service.saveLines(id, [{ shotId: 's2', text: 'ba', zh: '三' }])
  await intact(id, before, /镜头 1.*文件不在了/)
  assert.equal(bought.videos.length, 0)
  await service.reshoot(id, 's1')
  await at(id, 'review')
  assert.equal(bought.videos.length, 1)

  // ---- 5、6、8 真的引擎，平台是假的
  const { storyEngine } = await import('../src/main/modules/story-video/engine')
  const { setStoryDepsForTest } = await import('../src/main/modules/story-video/deps')
  const photo = join(root, 'photo.png')
  const picture = async (path: string) => void (await sharp({ create: { width: 90, height: 160, channels: 3, background: '#a88' } }).png().toFile(path))
  await picture(photo)
  let go = true
  const drawn: string[] = []
  const submitted: string[] = []
  const credentials = async () => ({ grsaiApiKey: 'k', xibapiHub: { apiKey: 'k', baseUrl: 'http://127.0.0.1:1' } }) as any
  const fake = (more: object = {}) => setStoryDepsForTest({ credentials, draw: async (task: any) => { drawn.push(task.outputPath); await picture(task.outputPath); go = false; return {} as any }, submit: async () => { submitted.push('x'); return { taskId: 't' } as any }, ...more } as never)
  const input = { jobId: 'j', kind: 'creative', voice: 'caption', language: 'vi', product: { id: 'p', name: '戒指', photos: [photo] }, cast: [], shot: { id: 's1', scene: '', cast: [], product: 'morph', seconds: 3, imagePrompt: 'a', lastPrompt: 'b', videoPrompt: 'c' }, mayGoOn: () => go } as never as Parameters<typeof storyEngine.drawShot>[0] & { mayGoOn: () => boolean }
  fake()
  await assert.rejects(storyEngine.drawShot({ ...input, outPath: join(root, 'a.png'), lastOutPath: join(root, 'b.png') }), (error: any) => error.images === 1 && error.maybePaid === false)
  assert.equal(drawn.length, 1, '画完尾帧就停了：首帧不再花钱')
  await assert.rejects(storyEngine.submitVideo({ ...input, path: photo, lastPath: photo, modelId: 'xibapi:omni_flash' }), (error: any) => error.refused === true)
  assert.equal(submitted.length, 0)
  for (const [error, match] of [['HTTP 402 余额不足', /余额/], ['request timeout', /没回应/]] as const) {
    fake({ vision: async () => { throw new Error(error) } })
    await assert.rejects(storyEngine.checkImage({ ...input, path: photo, lastPath: photo }), match)
  }
  const send = globalThis.fetch
  for (const [status, gone] of [[403, true], [404, true], [410, true], [500, undefined]] as const) {
    globalThis.fetch = (async () => new Response('x', { status })) as typeof fetch
    await assert.rejects(storyEngine.download('http://x', join(root, 'v.mp4')), (error: any) => error.linkGone === gone)
  }
  globalThis.fetch = send

  // ---- 7 发失败的还能再提交：它用的视频也算在用
  const { creatokPublisherRepo } = await import('../src/main/modules/tiktok-publisher/repo')
  const { storyDefaultDepsForTest } = await import('../src/main/modules/story-video/service')
  const list = creatokPublisherRepo.list
  creatokPublisherRepo.list = async () => ['failed', 'published', 'cancelled', 'draft'].map((state) => ({ id: state, state, sourceRef: 'story:x', sourceVideoPath: state })) as never
  assert.deepEqual(await storyDefaultDepsForTest.publishing('story:x', root), ['failed', 'draft'])
  creatokPublisherRepo.list = list

  await no(service.approve('没有'), /不在了/)
  rmSync(root, { recursive: true, force: true })
  console.log('story-video-service-recover ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
