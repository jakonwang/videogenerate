/** 一键上新 + 批量做图真的接在一起跑：被拦下的图不进店铺，看过才上架，重启不重复画。店铺、出图、看图接口是假的 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-launch-brand-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { brandTemplatesService: brand, setBrandTemplatesTestDependencies } = await import('../src/main/modules/brand-templates/service')
    const { productLaunchService: launch, setProductLaunchTestDependencies } = await import('../src/main/modules/product-launch/service')
    const { setLaunchPublishTestDependencies } = await import('../src/main/modules/product-launch/publish')
    const { listingDraftsService: drafts, setListingDraftsTestDependencies } = await import('../src/main/modules/listing-drafts/service')
    const photo = path.join(root, 'C-41.jpg')
    await sharp({ create: { width: 900, height: 900, channels: 3, background: '#887766' } }).jpeg().toFile(photo)

    const products: any[] = []
    let drawn = 0
    let good = false
    const analysis = { refs: [1], category: 'bracelet', subject: 'four hearts and a clover', name: 'Lắc tay cỏ bốn lá', moodTitle: 'Dịu dàng', moodText: 'Hợp với áo lụa.', craftTitle: 'Từng cánh hoa', craftText: 'Đá nhỏ bắt sáng.', specs: [], parts: [{ category: 'bracelet', subject: 'four hearts and a clover', photos: [1] }], options: [{ valueIds: [], name: '默认', nameVi: '', kind: 'color', look: '', photos: [1] }] }
    setBrandTemplatesTestDependencies({
      credentials: async () => ({}), sleep: async () => undefined, canPaste: async () => false, brandName: async () => '', realPhotos: async () => [], realSize: async () => undefined,
      product: async (id) => { const found = products.find((entry) => entry.id === id); return found ? { name: found.name, images: found.images.map((image: any) => image.filePath), facts: '' } : null },
      chat: async ({ prompt }) => ({ content: /is a NEW photo to inspect/.test(prompt) ? (good ? '{"same":true,"note":"","pieces":[],"box":[300,300,700,700]}' : '{"same":false,"note":"少一颗心形石","pieces":[],"box":[300,300,700,700]}') : JSON.stringify(analysis) }),
      image: async ({ outputPath }) => {
        drawn += 1
        await mkdir(path.dirname(outputPath), { recursive: true })
        await sharp({ create: { width: 1024, height: 1024, channels: 3, background: { r: 40 + drawn * 5, g: 120, b: 90 } } }).png().toFile(outputPath)
      },
    })
    await brand.saveKit({ brandName: 'LUMÉE' })

    const published: any[] = []
    const copy = { titles: ['Lắc tay cỏ bốn lá xinh xắn cho nữ'], description: '• Dây mảnh, dễ phối đồ hằng ngày', detail: { headline: 'Lắc tay', subline: 'Xinh', points: [{ title: 'Nhẹ', text: 'Dễ đeo' }, { title: 'Bền', text: 'Chắc tay' }, { title: 'Đẹp', text: 'Bắt sáng' }], specs: [], careTitle: 'Bảo quản', care: ['Lau khô'] } }
    setProductLaunchTestDependencies({
      pricing: async () => ({ rate: 3500, markup: 2, shipping: 0, roundTo: 1000 }),
      sameProduct: async () => undefined,
      credentials: async () => ({}),
      chat: (async () => ({ content: JSON.stringify(copy) })) as any,
      products: { list: async () => products, upsert: async (input: any) => (products.push({ ...input, id: `p${products.length + 1}` }), products.at(-1)) } as any,
      listing: { createOrUpdate: async () => assert.fail('用了旧的做图'), generate: async () => assert.fail('用了旧的做图') } as any,
      syncInbox: async () => undefined,
    } as any)
    setListingDraftsTestDependencies({ shops: async () => [{ shopKey: 'shop-vn', name: '店铺 A', region: 'VN', loggedIn: true }], publish: async (input: any) => { published.push(input); return { tiktokProductId: 'tp1' } as any }, linkTiktokProduct: async () => undefined, sleep: async () => undefined })
    setLaunchPublishTestDependencies({ listing: { recommendCategories: async () => ({ recent: [{ id: 'c1', path: ['Lắc tay'] }], suggested: [] }), categoryAttributes: async () => [] } as any, productStatus: async () => 'review', syncProducts: async () => undefined })

    const job = await launch.create({ markets: ['VN'], options: { videos: false }, publishMode: 'afterReview', targets: { VN: { shopKey: 'shop-vn', shopName: '店铺 A', accounts: [] } }, pricing: { mode: 'fixed', price: '99000' }, stock: 5, looks: ['grey'], items: [{ source: 'upload', imagePaths: [photo], name: 'C-41' }] } as any)
    const only = async () => (await launch.get(job.id))!.items[0]
    const until = async (done: () => Promise<boolean>) => {
      for (let i = 0; i < 60; i += 1) {
        await launch.idle()
        await brand.idle()
        await (launch as any).pollOnce?.()
        if (await done()) return
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      assert.fail(`没等到：${JSON.stringify((await only()).stages)}`)
    }
    await until(async () => (await only()).stages.images.status === 'waiting')
    let item = await only()
    let view = (await brand.get(item.brandItemId!))!
    assert.deepEqual([view.launchItemId, view.ready, view.outputs.length], [item.id, false, 0])
    assert.deepEqual([view.shots['cover:life'].look, view.shots['cover:life-2'].look], ['grey', 'grey'])
    await assert.rejects(launch.approveImages({ jobId: job.id, itemId: item.id }))
    assert.equal((await drafts.list()).length + published.length, 0, '没过核对：没有草稿，更没有提交')

    // 重启：不重复下单、不重复画
    const spent = drawn
    await brand.resume()
    await launch.resume()
    await until(async () => (await only()).stages.images.status === 'waiting')
    assert.deepEqual([(await only()).brandItemId, drawn, (await brand.state()).items.length], [item.brandItemId, spent, 1])

    // 重做首图过了；佩戴图还是被拦着
    good = true
    await brand.retry({ id: view.id, key: 'cover:life' })
    await brand.idle()
    view = (await brand.get(view.id))!
    assert.ok(view.ready && view.held.length >= 1 && !view.held.includes('cover:life'))
    await launch.approveImages({ jobId: job.id, itemId: item.id })
    await until(async () => published.length === 1 || ['failed', 'waiting'].includes((await only()).stages.publish?.status || ''))
    item = await only()
    const [draft] = await drafts.list()
    assert.ok(draft, `没建草稿：${JSON.stringify(item.stages)}`)
    // 只有过了核对的那张进了店铺
    const cover = await readFile(view.outputs.find((output) => output.key === 'cover:life')!.path)
    assert.equal(item.images.length, 1)
    assert.ok((await readFile((item.images[0] as any).path || (item.images[0] as any))).equals(cover))
    assert.equal(published.length, 1, JSON.stringify(item.stages))
    assert.equal((await drafts.list()).length, 1)
    console.log('product-launch-brand smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
