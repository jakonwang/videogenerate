/** 一键上新用批量做图那一套出图：下单不重复、重启接着等、没过核对不能提交、看过才上架、照片分组。店铺和 AI 全是假的 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { nextStage } from '../src/shared/productLaunch'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-launch-images-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { configureProductLaunch, productLaunchService: launch, setProductLaunchTestDependencies } = await import('../src/main/modules/product-launch/service')
    const { setLaunchPublishTestDependencies } = await import('../src/main/modules/product-launch/publish')
    const { listingDraftsService: drafts, setListingDraftsTestDependencies } = await import('../src/main/modules/listing-drafts/service')
    const { NO_BRAND } = await import('../src/main/modules/product-launch/brandImages')

    // 有清楚纹理的照片：小噪点图放大
    const noise = (size: number, light = 1) => sharp(Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, i) => ((i * 7919) % 256) * light)), { raw: { width: 64, height: 64, channels: 3 } }).resize(size, size, { kernel: 'nearest' }).jpeg()
    const photo = async (name: string, image = noise(800)) => {
      const file = path.join(root, name)
      await image.toFile(file)
      return file
    }
    const [front, side, other] = [await photo('C-31 正面.jpg'), await photo('C-31 侧面.jpg'), await photo('IMG_2001.jpg')]
    const dark = await photo('dark.jpg', noise(800, 0.15))
    const blurry = await photo('blurry.jpg', sharp(await noise(800).toBuffer()).blur(30))
    const small = await photo('small.jpg', noise(200))

    // ---- 假的批量做图
    const items = new Map<string, any>()
    const created: any[] = []
    const retried: any[] = []
    let brandName = ''
    const art = async (name: string) => {
      const file = path.join(root, `${name}.jpg`)
      await writeFile(file, `picture ${name}`)
      return file
    }
    const brand: any = {
      state: async () => ({ kit: { brandName, updatedAt: brandName ? 1 : 0 }, items: [...items.values()] }),
      get: async (id: string) => structuredClone(items.get(id) || null),
      create: async (input: any) => {
        created.push(input)
        const item = { id: `b${created.length}`, launchItemId: input.launchItemId, status: 'running', held: [], ready: false, outputs: [], shots: { 'cover:life': { status: 'running', shot: 'cover' }, 'cover:life-2': { status: 'pending', shot: 'cover' }, wear: { status: 'pending', shot: 'wear' } } }
        items.set(item.id, item)
        return [item]
      },
      retry: async (input: any) => {
        retried.push(input)
        Object.assign(items.get(input.id), { status: 'running', copyError: undefined })
      },
    }
    /** 做完了；held = 被拦下的（以前排好版的还留在 outputs 里） */
    const finish = async (id: string, held: string[] = [], extra: any = {}) => {
      const outputs: any[] = []
      for (const key of ['cover:life', 'cover:life-2', 'wear']) outputs.push({ key, kind: 'main', path: await art(`${id}-${key.replace(':', '-')}`) })
      outputs.push({ key: 'detail-1', kind: 'detail', path: await art(`${id}-detail-1`) }, { key: 'detail-2', kind: 'detail', path: await art(`${id}-detail-2`) })
      Object.assign(items.get(id), { status: held.length ? 'partial' : 'done', held, ready: !(held.includes('cover:life') && held.includes('cover:life-2')), outputs, shots: Object.fromEntries(['cover:life', 'cover:life-2', 'wear'].map((key) => [key, { status: 'done', shot: key.split(':')[0], check: held.includes(key) ? 'warn' : 'ok' }])), ...extra })
    }

    const products: any[] = []
    let groupReply = ''
    const copy = { titles: ['Lắc tay dâu tây và hoa cúc xinh xắn cho nữ'], description: '• Dây mảnh, dễ phối đồ hằng ngày', detail: { headline: 'Lắc tay', subline: 'Xinh', points: [{ title: 'Nhẹ', text: 'Dễ đeo' }, { title: 'Bền', text: 'Đẹp' }], specs: [], care: '' } }
    const prompts: string[] = []
    setProductLaunchTestDependencies({
      brand,
      pricing: async () => ({ rate: 3500, markup: 2, shipping: 0, roundTo: 1000 }),
      sameProduct: async ({ code }) => (code === 'C-31' ? { shopKey: 'shop-vn', productId: 'tp9', title: 'Lắc tay C-31' } : undefined),
      credentials: async () => ({}),
      chat: (async ({ prompt }: any) => {
        if (/Group the photos/.test(prompt)) {
          if (!groupReply) throw new Error('AI 服务繁忙')
          return { content: groupReply }
        }
        prompts.push(prompt)
        return { content: JSON.stringify(copy) }
      }) as any,
      products: { list: async () => products, upsert: async (input: any) => (products.push({ ...input, id: `p${products.length + 1}` }), products.at(-1)) } as any,
      listing: { createOrUpdate: async () => assert.fail('用了旧的做图'), generate: async () => assert.fail('用了旧的做图') } as any,
      syncInbox: async () => undefined,
    })
    const published: any[] = []
    setListingDraftsTestDependencies({
      shops: async () => [{ shopKey: 'shop-vn', name: '店铺 A', region: 'VN', loggedIn: true }],
      publish: async (input: any) => {
        published.push(input)
        return { tiktokProductId: 'tp1' } as any
      },
      linkTiktokProduct: async () => undefined,
      sleep: async () => undefined,
    })
    const chooseCategory = { recommendCategories: async () => ({ recent: [{ id: 'c1', path: ['Lắc tay'] }], suggested: [] }), categoryAttributes: async () => [] }
    setLaunchPublishTestDependencies({ listing: chooseCategory as any, productStatus: async () => 'review', syncProducts: async () => undefined })

    const targets = { VN: { shopKey: 'shop-vn', shopName: '店铺 A', accounts: [] } }
    const make = ({ options, ...extra }: any = {}, item: any = {}) => launch.create({ markets: ['VN'], options: { videos: false, ...options }, publishMode: 'afterReview', targets, ...extra, items: [{ source: 'upload', imagePaths: [front, side], name: 'C-31 草莓雏菊手链', category: 'bracelet', ...item }] })
    const only = async (id: string) => (await launch.get(id))!.items[0]
    assert.equal((await launch.info()).brandImages, true)

    // ---- 没填品牌名：说清楚，不用旧的凑合
    const job = await make({ looks: ['window'], pricing: { mode: 'cost' }, stock: 10 }, { costCny: 10 })
    await launch.idle()
    let item = await only(job.id)
    assert.equal(item.stages.images.status, 'failed')
    assert.equal(item.stages.images.error, NO_BRAND)
    assert.equal(created.length, 0)
    // 成本不跟着记录出去，算好的售价在
    assert.equal(item.price, '70000')
    assert.doesNotMatch(JSON.stringify(await launch.list()), /costCny|"costs"/)
    // 几张照片都建进我的款式
    assert.deepEqual(products[0].images.map((image: any) => image.isCover), [true, false])

    // ---- 下单；不占住流水线
    brandName = 'LUMÉE'
    await launch.retry({ jobId: job.id, itemId: item.id, stage: 'images' })
    await launch.idle()
    item = await only(job.id)
    assert.equal(item.stages.images.status, 'running')
    assert.equal(item.brandItemId, 'b1')
    const order = created[0]
    assert.deepEqual([order.templateIds, order.looks, order.auto, order.launchItemId], [['life'], ['window'], true, item.id])
    assert.deepEqual([order.items[0].imagePaths, order.items[0].productId], [[front, side], 'p1'])
    const second = await make({}, { imagePaths: undefined, imagePath: other, name: '另一款' })
    await launch.idle()
    assert.equal((await only(second.id)).brandItemId, 'b2', '前一款还在画，后一款照样开始')

    // ---- 软件重启：接着等，不重新下单
    launch.resetCache()
    await launch.resume()
    await launch.idle()
    await launch.pollNow()
    item = await only(job.id)
    assert.equal(item.stages.images.status, 'running')
    assert.deepEqual([item.stages.images.done, item.stages.images.total], [0, 3])
    assert.equal(created.length, 2)
    // 刚下完单、还没记下编号就关了：按上新编号找回来
    const dbFile = [path.join(root, 'product-launch.json'), path.join(root, 'db', 'product-launch.json')].find(existsSync)!
    const saved = JSON.parse(await readFile(dbFile, 'utf8'))
    delete saved.jobs.find((entry: any) => entry.id === job.id).items[0].brandItemId
    await writeFile(dbFile, JSON.stringify(saved))
    launch.resetCache()
    await launch.resume()
    await launch.idle()
    assert.equal((await only(job.id)).brandItemId, 'b1')
    assert.equal(created.length, 2)

    // ---- 首图都被拦下：停下来等人看，不能提交
    await finish('b1', ['cover:life', 'cover:life-2'])
    await launch.pollNow()
    item = await only(job.id)
    assert.equal(item.stages.images.status, 'waiting')
    assert.equal((await launch.get(job.id))!.status, 'waiting')
    assert.equal(nextStage(item), 'images')
    await assert.rejects(launch.approveImages({ jobId: job.id, itemId: item.id }), /首图没过核对/)
    await launch.idle()
    await launch.publishRound()
    assert.equal((await only(job.id)).stages.copy.status, 'pending')
    assert.equal((await drafts.list()).length, 0)
    // 正在重画也不能提交
    items.get('b1').status = 'running'
    await assert.rejects(launch.approveImages({ jobId: job.id, itemId: item.id }), /还有图在重做/)

    // ---- 重画过了：备选首图不进主图，被拦下的佩戴图不进
    await finish('b1', ['wear'])
    await launch.approveImages({ jobId: job.id, itemId: item.id })
    await launch.idle()
    await assert.rejects(launch.approveImages({ jobId: job.id, itemId: item.id }), /不在等你看图/)
    item = await only(job.id)
    assert.equal(item.images.length, 1)
    assert.equal(await readFile(item.images[0], 'utf8'), 'picture b1-cover-life')
    assert.ok(!item.images[0].includes('b1-cover'), '拷了一份，之后重画不影响正在上架的')
    // 越南详情直接用做图带的
    assert.deepEqual(await Promise.all(item.longImages!.VN!.slices.map((slice) => readFile(slice, 'utf8'))), ['picture b1-detail-1', 'picture b1-detail-2'])
    assert.equal(item.stages.publish.status, 'running')
    assert.match(prompts[0], /70000/)

    // ---- 建草稿时软件关了（草稿有了，上新这边没记下来）：再来还是那一份
    const lost = await drafts.createFromLaunch({ jobId: job.id, itemId: item.id, market: 'VN', title: copy.titles[0], titleOptions: [], description: copy.description, images: item.images, descriptionImages: [], price: 0, costCny: 10, stock: 10, sellerSku: 'C-31', logistics: { weightKg: 0.05, lengthCm: 10, widthCm: 10, heightCm: 4 } })
    await launch.publishRound()
    await drafts.idle()
    const mine: any[] = await drafts.list()
    assert.equal(mine.length, 1)
    assert.equal(mine[0].id, lost.id)
    assert.deepEqual([mine[0].skus[0].costCny, mine[0].skus[0].stock], [10, 10])
    assert.ok(mine[0].skus[0].price > 0)
    assert.equal(published.length, 1)
    launch.resetCache()
    await launch.resume()
    await launch.publishRound()
    await drafts.idle()
    assert.equal(published.length, 1, '没有重复提交')

    // ---- 都做好了还要重做：换一单，旧的不再捡回来
    await finish('b2')
    await launch.pollNow()
    const two = await only(second.id)
    assert.equal(two.stages.images.status, 'waiting', '合格也先给人看')
    const again = { jobId: second.id, itemId: two.id, stage: 'images' as const }
    await launch.retry(again)
    await launch.idle()
    assert.equal((await only(second.id)).brandItemId, 'b3')
    assert.equal(created.length, 3)
    await assert.rejects(launch.retry(again), /还在做图/)
    // AI 没看懂：标失败，重做只接着原来那一单
    Object.assign(items.get('b3'), { status: 'failed', copyError: 'AI 没看懂这个商品，请重试' })
    await launch.pollNow()
    assert.match((await only(second.id)).stages.images.error!, /没看懂/)
    await launch.retry(again)
    await launch.idle()
    assert.deepEqual(retried, [{ id: 'b3' }])
    assert.equal(created.length, 3)
    // 做图记录被删：说清楚
    items.delete('b3')
    await launch.pollNow()
    assert.match((await only(second.id)).stages.images.error!, /被删了/)
    await launch.skip(again)
    await launch.idle()
    assert.deepEqual((await only(second.id)).images, [], '跳过后用原来的照片，没看过的图不发')
    await launch.remove(second.id)

    // ---- 合格就直接提交；两种颜色 = 两个规格各带一张图
    const auto = await make({ options: { autoApprove: true } }, { price: '99000' })
    await launch.idle()
    const [pink, blue] = [await art('pink'), await art('blue')]
    const option = (id: string, name: string, nameVi: string) => ({ id, name, nameVi, kind: 'color', look: '', photos: ['x'], valueIds: [] })
    await finish('b4', [], { lineup: { set: false, parts: [], options: [option('o1', '粉色', 'Hồng'), option('o2', '蓝色', 'Xanh')] } })
    items.get('b4').outputs.push({ key: 'option:o1', kind: 'main', path: pink }, { key: 'option:o2', kind: 'main', path: blue })
    await launch.pollNow()
    await launch.idle()
    assert.equal((await only(auto.id)).stages.images.status, 'done')
    await launch.publishRound()
    let draft: any = await drafts.get((await only(auto.id)).publish!.listings[0].draftId!)
    assert.deepEqual(draft.skuProps[0].values.map((value: any) => value.nameVi), ['Hồng', 'Xanh'])
    assert.equal(await readFile(draft.skuProps[0].values[1].image, 'utf8'), 'picture blue')
    assert.equal(draft.images.length, 4)
    assert.deepEqual(draft.skus.map((sku: any) => [sku.price, sku.stock]), [[99000, 100], [99000, 100]])
    const { draftSkuImagePaths } = await import('../src/main/modules/listing-drafts/sellerDraftBody')
    assert.equal(draftSkuImagePaths(draft).length, 2)

    // 合格就直接提交，但首图没过：还是停下来
    const stuck = await make({ options: { autoApprove: true } })
    await launch.idle()
    await finish('b5', ['cover:life', 'cover:life-2'])
    await launch.pollNow()
    assert.equal((await only(stuck.id)).stages.images.status, 'waiting')
    await launch.remove(stuck.id)

    // ---- 草稿还缺资料时重做了图：同一份草稿，图换新，价格不动
    setLaunchPublishTestDependencies({ listing: { ...chooseCategory, recommendCategories: async () => ({ recent: [], suggested: [] }) } as any })
    const redo = await make({}, { price: '88000' })
    const redoId = redo.items[0].id
    const approve = async (id: string) => {
      await launch.idle()
      await finish(id)
      await launch.pollNow()
      await launch.approveImages({ jobId: redo.id, itemId: redoId })
      await launch.idle()
      await launch.publishRound()
      return (await only(redo.id)).publish!.listings[0]
    }
    const listing = await approve('b6')
    assert.equal(listing.status, 'missing')
    await launch.retry({ jobId: redo.id, itemId: redoId, stage: 'images' })
    assert.equal((await approve('b7')).draftId, listing.draftId)
    draft = await drafts.get(listing.draftId!)
    assert.equal(await readFile(draft.images[0].path, 'utf8'), 'picture b7-cover-life')
    assert.equal(draft.skus[0].price, 88000)

    // ---- 照片分组
    groupReply = '```json\n{"groups":[{"photos":[2,1],"name":"草莓雏菊手链","category":"bracelet","note":"银色 · 草莓、雏菊"},{"photos":[4],"name":"暗的","category":"hat"}]}\n```'
    let { groups } = await launch.groupPhotos({ paths: [front, side, other, dark, blurry, small, path.join(root, 'none.jpg')] })
    assert.deepEqual(groups[0], { paths: [side, front], name: 'C-31 草莓雏菊手链', category: 'bracelet', note: '银色 · 草莓、雏菊', quality: 'ok', sameProduct: { shopKey: 'shop-vn', productId: 'tp9', title: 'Lắc tay C-31' } })
    assert.deepEqual(groups.map((group) => group.quality), ['ok', 'dark', 'ok', 'blurry', 'small'], 'AI 漏掉的照片也在')
    assert.equal(groups[1].category, 'other')
    groupReply = ''
    ;({ groups } = await launch.groupPhotos({ paths: [front, other] }))
    assert.deepEqual(groups.map((group) => group.paths), [[front], [other]])
    assert.match(groups[0].note, /没能自动认款/)
    assert.equal(groups[1].name, 'IMG_2001')
    await assert.rejects(launch.groupPhotos({ paths: [] }), /没有能用的照片/)

    configureProductLaunch({ brandImages: false })
    assert.equal((await launch.info()).brandImages, false)
    console.log('product-launch images smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
