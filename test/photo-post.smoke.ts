import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { geelarkAccountUid } from '../src/shared/geelark'
import { normalizePhotoFields, photoLikelyBlocked, photoPostProblem } from '../src/shared/photoPost'
import { expandMatrixItems } from '../src/shared/publishMatrix'
import { resolvePublishError } from '../src/shared/publishErrors'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'vg-photo-post-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const { withPreparedPhotos, toCreatokPhotoEnvelope } = await import('../src/main/modules/tiktok-publisher/photo')
  const { buildGeelarkPhotoRequest } = await import('../src/main/modules/tiktok-publisher/geelark')
  try {
    // 校验
    const products = [{ id: '1', title: 'Gold hoop earrings' }, { id: '2', title: 'Pearl ring' }]
    const base = { connectionUid: 'acc', videoTitle: 'Hi', photoPaths: ['a', 'b'], photoMode: 'shared' as const, photoProducts: products }
    assert.equal(photoPostProblem(base), '')
    assert.match(photoPostProblem({ ...base, photoPaths: ['a'] }), /至少要 2/)
    assert.match(photoPostProblem({ ...base, photoPaths: Array(36).fill('a') }), /最多 35/)
    assert.match(photoPostProblem({ ...base, photoProducts: [] }), /没关联商品/)
    assert.match(photoPostProblem({ ...base, photoProducts: Array.from({ length: 11 }, (_, i) => ({ id: String(i) })) }), /最多挂 10/)
    assert.match(photoPostProblem({ ...base, photoMode: 'each', photoProducts: [products[0]!, null] }), /还有 1 张图/)
    assert.match(photoPostProblem({ ...base, photoMode: 'each', photoPaths: Array(16).fill('a'), photoProducts: Array(16).fill(products[0]) }), /最多 15/)
    const phone = geelarkAccountUid('phone-1', 'tiktok')
    assert.match(photoPostProblem({ ...base, connectionUid: phone }), /只能挂 1 个/)
    assert.match(photoPostProblem({ ...base, connectionUid: geelarkAccountUid('phone-1', 'instagram'), photoProducts: [] }), /TikTok/)

    // 去重、对齐、代表商品
    // 有没有图文权限：先信真实结果，再看能力列表；看不懂的列表不乱标
    const denied = { kind: 'photo', connectionUid: 'acc', state: 'failed', error: { reason: 'publish_photo_permission_required' }, updatedAt: 1 }
    assert.equal(photoLikelyBlocked({ uid: 'acc' }, [denied]), true)
    assert.equal(photoLikelyBlocked({ uid: 'other' }, [denied]), false)
    assert.equal(photoLikelyBlocked({ uid: 'acc' }, [denied, { kind: 'photo', connectionUid: 'acc', state: 'published', updatedAt: 2 }]), false)
    assert.equal(photoLikelyBlocked({ uid: 'acc', capabilities: ['publish_shoppable_video'] }, []), true)
    assert.equal(photoLikelyBlocked({ uid: 'acc', capabilities: ['publish_shoppable_video', 'publish_shoppable_photo'] }, []), false)
    assert.equal(photoLikelyBlocked({ uid: 'acc', capabilities: ['something_new'] }, []), false)
    const each = normalizePhotoFields({ photoPaths: ['a', 'b', 'c'], photoMode: 'each' as const, photoProducts: [null, products[1]!] })
    assert.deepEqual(each.photoProducts, [null, products[1], null])
    assert.equal(each.productId, '2')
    assert.equal(normalizePhotoFields({ photoPaths: ['a'], photoProducts: [products[0]!, products[0]!] }).photoProducts!.length, 1)

    // 图片处理：顺序不乱、比例合规、临时图清掉
    const files: string[] = []
    for (const [i, [width, height]] of ([[900, 1600], [400, 1600], [2400, 600], [3000, 3000]] as const).entries()) {
      const file = path.join(root, `${i}.png`)
      await sharp({ create: { width, height, channels: 4, background: { r: 200, g: 50 * i, b: 80, alpha: 0.5 } } }).png().toFile(file)
      files.push(file)
    }
    const task = { id: 't', kind: 'photo', sourceVideoPath: '', operationId: 'o', idempotencyKey: 'k', state: 'draft', createdAt: 0, updatedAt: 0, connectionUid: 'acc', videoTitle: 'Summer set', description: '#gold', photoPaths: files, photoMode: 'shared', photoProducts: products, aiGenerated: true, scheduleAt: '2030-01-01T00:00:00.000Z' } as any
    const sizes = await withPreparedPhotos(task, async (file, index) => {
      await new Promise((resolve) => setTimeout(resolve, (4 - index) * 20))
      const meta = await sharp(file).metadata()
      return { index, format: meta.format, ratio: meta.width! / meta.height!, edge: Math.max(meta.width!, meta.height!) }
    })
    assert.deepEqual(sizes.map((item) => item.index), [0, 1, 2, 3])
    for (const item of sizes) {
      assert.equal(item.format, 'jpeg')
      assert.ok(item.ratio >= 9 / 16 && item.ratio <= 16 / 9, `ratio ${item.ratio}`)
      assert.ok(item.edge <= 1920)
    }
    await assert.rejects(withPreparedPhotos(task, async () => { throw new Error('upload failed') }), /upload failed/)
    assert.deepEqual(await readdir(path.join(root, 'publish-photos')), [], 'temp photos are removed')

    // CreatOK 信封
    const envelope = toCreatokPhotoEnvelope(task, ['k1', 'k2']) as any
    assert.equal(envelope.kind, 'tiktok_shop_photo')
    assert.deepEqual(envelope.media.object_keys, ['k1', 'k2'])
    assert.equal(envelope.provider_options.post_type, 'LINK_TO_PRODUCT')
    assert.deepEqual(envelope.provider_options.product_links.map((item: any) => item.product_id), ['1', '2'])
    assert.ok(envelope.provider_options.product_links.every((item: any) => item.link_title.length <= 30))
    assert.equal(envelope.provider_options.title, 'Summer set\n#gold')
    assert.equal(envelope.provider_options.is_ai_generated, true)
    assert.deepEqual(envelope.schedule, { at: Date.parse(task.scheduleAt) })
    assert.equal((toCreatokPhotoEnvelope({ ...task, photoMode: 'each', scheduleAt: undefined }, []) as any).provider_options.post_type, 'LINK_TO_ONE_PIC_ONE_PRODUCT')

    // 云手机
    const request = buildGeelarkPhotoRequest({ ...task, connectionUid: phone, photoProducts: [products[0]] }, ['u1', 'u2'], 0) as any
    assert.equal(request.body.taskType, 3)
    assert.deepEqual(request.body.list[0].images, ['u1', 'u2'])
    assert.equal(request.body.list[0].productId, '1')
    assert.equal(request.body.list[0].markAI, true)

    // 分发：图文轮流分号，视频照旧每号一条
    assert.deepEqual(expandMatrixItems(['p1', 'v1', 'p2'], ['x', 'y'], ['p1', 'p2']).map((item) => item.key).sort(), ['p1:x', 'p2:y', 'v1:x', 'v1:y'])
    assert.deepEqual(resolvePublishError({ message: '图文至少要 2 张图' }), { code: 'photo_min', params: { n: 2 } })
    console.log('photo-post smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
