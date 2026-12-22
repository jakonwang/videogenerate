import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 视频做完自动检查：有问题的标出来；看的时候用户重做了、自己恢复过的不覆盖；手拿镜头不让首饰转 */
async function run() {
  const dir = mkdtempSync(join(tmpdir(), 'vg-finished-check-'))
  process.env.VIDEOGENERATE_DATA_DIR = dir
  const { livePhotoRepo } = await import('../src/main/modules/live-photo/repo')
  const check = await import('../src/main/modules/live-photo/finishedVideoCheck')
  const { parseVerdict, shouldAutoExclude } = await import('../src/main/modules/mix-pool/matchCheck')
  const { shotMotionLine } = await import('../src/main/modules/live-photo/shotGroup')

  // 款式对但画面坏了，也算不能用；前面够长的好画面留着
  const secs = [0.1, 1, 2, 3, 4, 5, 5.9]
  const ghost = parseVerdict('{"same":true,"broken":true,"first_bad_frame":3,"confidence":0.9,"reason":"两只耳朵重影"}', secs)!
  assert.deepEqual([ghost.same, ghost.glitch, ghost.goodUntilSec], [false, true, 1])
  assert.equal(shouldAutoExclude(ghost), true)
  assert.equal(parseVerdict('{"same":true,"broken":false,"confidence":1,"reason":"一致"}', secs)!.glitch, undefined)
  assert.equal(parseVerdict('{"same":false,"broken":true,"first_bad_frame":1,"confidence":1,"reason":"变成戒指"}', secs)!.glitch, undefined)

  // 中途突然切镜头：只留跳之前的；看图模型说更早坏了就听它的
  const ok = { same: true, confidence: 1, reason: '一致' }
  assert.equal(check.withJump(ok, null), ok)
  assert.deepEqual(check.withJump(ok, 3.92), { same: false, glitch: true, confidence: 1, reason: '画面中途突然跳了一下', goodUntilSec: 3.8 })
  assert.equal(check.withJump({ same: false, confidence: 0.9, reason: '变款', goodUntilSec: 2 }, 3.92)!.goodUntilSec, 2)
  assert.equal(check.withJump({ same: false, confidence: 0.9, reason: '变款' }, 3.92)!.goodUntilSec, 0)
  assert.equal(shouldAutoExclude(check.withJump(ok, 0.5)), true)
  const { parseHitClipCheck } = await import('../src/shared/hitClipCheck')
  // 放大看耳环：连着两张不对才算；被手指挡住的那几张不算好画面；说 ok 但长了三成五以上也算变
  const frame = (extra: object = {}) => ({ covered: false, parts: 'hoop, 1 star', span: [400, 600], ok: true, ...extra })
  const clip1 = (frames: object[], reason = '一致') => parseHitClipCheck(JSON.stringify({ reference: { span: [400, 600] }, frames, reason }), frames.length)
  const hidden = frame({ covered: true, span: null, ok: false })
  assert.equal(clip1([frame(), hidden, frame(), frame()])!.badFrom, null, '挡住不算变')
  assert.equal(clip1([frame(), frame({ ok: false }), frame(), frame()])!.badFrom, null, '单独一张看错不算')
  assert.deepEqual(clip1([frame(), frame(), hidden, hidden, frame({ ok: false }), frame({ ok: false })], '多了一颗星星'), { badFrom: 2, reason: '多了一颗星星' })
  assert.deepEqual(clip1([frame(), frame({ span: [400, 720] }), frame({ span: [400, 720] })]), { badFrom: 1, reason: '耳环比原来长了、大了' })
  assert.equal(clip1([frame(), frame({ span: [400, 640] }), frame({ span: [400, 640] })])!.badFrom, null, '镜头近一点不算')
  assert.equal(parseHitClipCheck('{"frames":[]}', 3), null)
  const changed = { same: false, confidence: 0.95, reason: '多了一颗星星', goodUntilSec: 1 }
  assert.equal(check.worstVerdict(ok, changed), changed)
  assert.equal(check.worstVerdict(null, changed), changed)
  assert.equal(check.worstVerdict(ok, { ...ok }), ok)
  assert.equal(check.worstVerdict({ ...changed, goodUntilSec: 0.5 }, changed)!.goodUntilSec, 0.5)
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const clip = async (name: string, inputs: string[], filter: string) => {
    const out = join(dir, name)
    await runFfmpeg({ args: ['-y', ...inputs.flatMap((i) => ['-f', 'lavfi', '-i', i]), '-filter_complex', filter, '-pix_fmt', 'yuv420p', out] })
    return out
  }
  const cut = await clip('cut.mp4', ['color=white:s=180x320:d=2:r=24', 'testsrc=s=180x320:d=1:r=24'], '[0][1]concat=n=2')
  assert.ok(Math.abs((await check.findVideoJump(cut))! - 2) < 0.1)
  assert.equal(await check.findVideoJump(await clip('calm.mp4', ['testsrc=s=180x320:d=2:r=24'], 'null')), null)

  const file = join(dir, 'x.mp4')
  writeFileSync(file, 'x')
  const put = (id: string, extra: object = {}) =>
    livePhotoRepo.upsert({ id, sourceType: 'reference_replace', productId: 'p', productSnapshot: { id: 'p', name: 'Bow', type: 'earring' }, packagingStatus: 'completed', motionVideoPath: file, generatedStillPath: file, autoFlowStatus: { status: 'done', lastCompletedAt: 1 }, createdAt: 1, updatedAt: 1, ...extra } as any)

  const seen: string[] = []
  check.__setFinishedVideoCompareForTest(async (item) => {
    seen.push(item.id)
    if (item.id === 'redone') await put('redone', { autoFlowStatus: { status: 'done', lastCompletedAt: 2 } })
    if (item.id === 'broken') throw new Error('timeout')
    return item.id === 'ok' ? { same: true, confidence: 1, reason: '一致' } : { same: false, confidence: 0.9, reason: '变成戒指', goodUntilSec: 0 }
  })
  for (const item of [
    await put('bad'), await put('ok'), await put('redone'), await put('broken'),
    await put('restored', { mixExcluded: false }),
    await put('cloth', { productSnapshot: { id: 'c', name: 'Dress', type: 'dress' } }),
    await put('running', { packagingStatus: 'processing' }),
  ]) {
    check.queueFinishedVideoCheck(item)
    check.queueFinishedVideoCheck(item)
  }
  await check.waitFinishedVideoChecksForTest()
  assert.deepEqual(seen.sort(), ['bad', 'broken', 'broken', 'broken', 'ok', 'redone'], '只看做完的首饰视频，每条一次；没看成的再看两次')
  const get = async (id: string): Promise<any> => livePhotoRepo.get(id)
  assert.equal((await get('bad')).mixExcluded, true)
  assert.equal((await get('bad')).mixCheck.reason, '变成戒指')
  assert.equal((await get('ok')).mixCheck.same, true)
  assert.equal((await get('ok')).mixExcluded, undefined)
  assert.equal((await get('redone')).mixCheck, undefined, '看的时候重做了：旧结果作废')
  assert.equal((await get('broken')).mixCheck, undefined, '没看成的留给混剪再比')

  // 爆款拍法：变款的视频自动重做一次；重做后还是坏的才停用
  const { livePhotoService } = await import('../src/main/modules/live-photo/service')
  const realRetry = livePhotoService.retry
  const redone: any[] = []
  livePhotoService.retry = (async (input: any) => { redone.push(input); return null }) as any
  const hitItem = (id: string, videoRedone?: boolean) => put(id, { replaceMode: 'hit', hitShot: { who: 'female', look: 0, caption: 'none', videoRedone } })
  for (const item of [await hitItem('hit-first'), await hitItem('hit-again', true)]) check.queueFinishedVideoCheck(item)
  await check.waitFinishedVideoChecksForTest()
  livePhotoService.retry = realRetry
  assert.deepEqual(redone, [{ id: 'hit-first', videoOnly: true }])
  assert.equal((await get('hit-first')).hitShot.videoRedone, true)
  assert.equal((await get('hit-first')).mixExcluded, undefined)
  assert.equal((await get('hit-again')).mixExcluded, true)
  check.__setFinishedVideoCompareForTest(null)

  for (const type of ['earring', 'ring']) {
    const line = shotMotionLine(type, 'held')
    assert.match(line, /do not roll, turn, tilt/)
    assert.doesNotMatch(line, /a few degrees/)
  }
  console.log('live photo finished check smoke test passed')
  process.exit(0)
}
void run().catch((error) => { console.error(error); process.exit(1) })
