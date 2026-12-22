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
  assert.deepEqual(seen.sort(), ['bad', 'broken', 'ok', 'redone'], '只看做完的首饰视频，每条一次')
  const get = async (id: string): Promise<any> => livePhotoRepo.get(id)
  assert.equal((await get('bad')).mixExcluded, true)
  assert.equal((await get('bad')).mixCheck.reason, '变成戒指')
  assert.equal((await get('ok')).mixCheck.same, true)
  assert.equal((await get('ok')).mixExcluded, undefined)
  assert.equal((await get('redone')).mixCheck, undefined, '看的时候重做了：旧结果作废')
  assert.equal((await get('broken')).mixCheck, undefined, '没看成的留给混剪再比')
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
