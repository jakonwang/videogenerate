import assert from 'node:assert/strict'
import { mkdir, mkdtemp, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-lp-closeup-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
  await mkdir(join(root, 'data', 'db'), { recursive: true })
  const { computeCloseUpBox, livePhotoProductBox, prepareLivePhotoVideoFirstFrame, shrinkLivePhotoVideoFrame, CLOSE_UP_MAX_ZOOM } = await import('../src/main/modules/live-photo/videoCloseUp')
  const { resolveLivePhotoVideoChoice } = await import('../src/main/modules/live-photo/videoPrompts')
  const W = 1080
  const H = 1920

  // 首饰已经够大（占宽 20%）：不裁
  assert.equal(computeCloseUpBox({ x: 0.4, y: 0.4, width: 0.2, height: 0.1 }, W, H), null)

  // 耳环只占 5%：拉近，首饰占宽约 14%，保持 9:16
  const small = computeCloseUpBox({ x: 0.45, y: 0.45, width: 0.05, height: 0.03 }, W, H)!
  assert.equal(small.zoom, CLOSE_UP_MAX_ZOOM)
  assert.ok(Math.abs(small.width / small.height - 9 / 16) < 0.01)
  const share = (0.05 * W) / small.width
  assert.ok(share > 0.11 && share < 0.15, `首饰占宽 ${share}`)
  // 首饰在框里，且偏下一点（上面多留耳朵）
  const cy = 0.465 * H
  assert.ok(small.top < cy && cy < small.top + small.height && cy - small.top > small.height / 2)

  // 极小（2%）：最多 2.4 倍
  assert.equal(computeCloseUpBox({ x: 0.5, y: 0.5, width: 0.02, height: 0.01 }, W, H)!.zoom, CLOSE_UP_MAX_ZOOM)

  // 一对耳环区域宽：两只都要留在画面里
  const pair = computeCloseUpBox({ x: 0.3, y: 0.5, width: 0.11, height: 0.04 }, W, H)!
  assert.ok(pair.left <= 0.3 * W && pair.left + pair.width >= 0.41 * W)

  // 贴边的首饰：裁剪框不越界
  for (const box of [{ x: 0, y: 0, width: 0.05, height: 0.03 }, { x: 0.95, y: 0.97, width: 0.05, height: 0.03 }]) {
    const c = computeCloseUpBox(box, W, H)!
    assert.ok(c.left >= 0 && c.top >= 0 && c.left + c.width <= W && c.top + c.height <= H)
  }

  // 横图：先取图里最大的 9:16 再拉近
  const wide = computeCloseUpBox({ x: 0.5, y: 0.5, width: 0.02, height: 0.04 }, 1920, 1080)!
  assert.ok(Math.abs(wide.width / wide.height - 9 / 16) < 0.01 && wide.height <= 1080)

  // 位置来源：贴真实商品的摆放优先于替换区域
  const fromPlacement = livePhotoProductBox({ placement: { cx: 0.5, cy: 0.4, width: 0.06, rotation: 0 }, replacementRegion: { x: 0, y: 0, width: 0.5, height: 0.5, source: 'auto', revision: 1, updatedAt: 0 } }, W, H)!
  assert.ok(Math.abs(fromPlacement.x - 0.47) < 1e-6 && Math.abs(fromPlacement.width - 0.06) < 1e-6)
  assert.equal(livePhotoProductBox({}, W, H), null)

  // 真裁一张：输出 1080x1920；选「不拉近」原样返回；同一位置只裁一次
  const still = join(root, 'still.jpg')
  await sharp({ create: { width: W, height: H, channels: 3, background: { r: 200, g: 160, b: 140 } } }).jpeg().toFile(still)
  const item: any = { id: 'lp-closeup-1', replacementRegion: { x: 0.45, y: 0.45, width: 0.05, height: 0.03, source: 'auto', revision: 1, updatedAt: 0 } }
  const first = await prepareLivePhotoVideoFirstFrame({ item, stillPath: still })
  assert.notEqual(first.path, still)
  assert.ok(first.zoom && first.zoom > 2)
  const meta = await sharp(first.path).metadata()
  assert.deepEqual([meta.width, meta.height], [1080, 1920])
  assert.equal((await prepareLivePhotoVideoFirstFrame({ item, stillPath: still })).path, first.path)
  assert.deepEqual(await prepareLivePhotoVideoFirstFrame({ item: { ...item, videoCloseUp: false }, stillPath: still }), { path: still })
  // 不知道首饰在哪、也没有商品可定位：原样返回
  assert.deepEqual(await prepareLivePhotoVideoFirstFrame({ item: { id: 'lp-closeup-2' } as any, stillPath: still }), { path: still })
  // 图坏了不挡视频
  assert.deepEqual(await prepareLivePhotoVideoFirstFrame({ item, stillPath: join(root, 'missing.jpg') }), { path: join(root, 'missing.jpg') })

  // 走软件真正的「出视频」提交（没配平台 = 本地模拟出片）：发出去的首帧是拉近后的图，任务记下拉近倍数；同款模板不裁
  const { livePhotoRepo } = await import('../src/main/modules/live-photo/repo')
  const { submitLivePhotoVideoTask } = await import('../src/main/modules/live-photo/stillTasks')
  const template: any = { id: 'tpl', name: 'tpl', prompt: 'p' }
  const sentImage = async (it: any) => {
    await livePhotoRepo.upsert({ ...it })
    await submitLivePhotoVideoTask({ item: it, stillPath: still, template })
    return (await livePhotoRepo.get(it.id))?.videoPromptSent?.referenceImagePaths?.[0]
  }
  const submitItem: any = { ...item, id: 'lp-closeup-submit', sourceType: 'reference_replace', packagingStatus: 'pending', createdAt: 1, updatedAt: 1 }
  const sent = await sentImage(submitItem)
  assert.ok(sent && sent !== still, `first frame sent is the close-up, not the far still (${sent})`)
  assert.ok(submitItem.videoCloseUpZoom > 2, 'zoom recorded on the task')
  const sentMeta = await sharp(sent).metadata()
  assert.deepEqual([sentMeta.width, sentMeta.height], [1080, 1920])
  const styled: any = { ...submitItem, id: 'lp-closeup-style', videoCloseUpZoom: undefined, styleReference: { id: 'ref1' } }
  assert.equal(await sentImage(styled), still, '同款模板不裁')
  assert.equal(styled.videoCloseUpZoom, undefined)

  // 近景重构图存的是 2160x3840 的大 PNG，发给平台前必须压小（10MB 以上平台全部判失败）；小图原样发
  const bigStill = join(root, 'big.png')
  await sharp({ create: { width: 2160, height: 3840, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 20 } } }).png().toFile(bigStill)
  assert.ok((await stat(bigStill)).size > 10e6)
  const big: any = { ...submitItem, id: 'lp-closeup-big', videoCloseUp: false }
  await livePhotoRepo.upsert({ ...big })
  await submitLivePhotoVideoTask({ item: big, stillPath: bigStill, template })
  const bigSent = String((await livePhotoRepo.get(big.id))?.videoPromptSent?.referenceImagePaths?.[0])
  const bigMeta = await sharp(bigSent).metadata()
  assert.deepEqual([bigMeta.format, bigMeta.width, bigMeta.height], ['jpeg', 1080, 1920])
  assert.ok((await stat(bigSent)).size < 3e6, 'frame sent to the platform is small')
  assert.equal(await shrinkLivePhotoVideoFrame({ itemId: 'x', framePath: still }), still)

  // 任务选择：只记「不拉近」，没选模型也记
  const credentials: any = {}
  assert.equal(resolveLivePhotoVideoChoice(credentials, {}).videoCloseUp, undefined)
  assert.equal(resolveLivePhotoVideoChoice(credentials, { videoCloseUp: true }).videoCloseUp, undefined)
  assert.equal(resolveLivePhotoVideoChoice(credentials, { videoCloseUp: false }).videoCloseUp, false)

  console.log('live photo video close-up smoke ok')
  process.exit(0)
}
void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
