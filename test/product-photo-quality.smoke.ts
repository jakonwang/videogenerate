/** 小图换原图、出片挑最清楚的图、图小的款往后排。店铺、下载都是假的，不联网。 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { normalizeDailyProduction } from '../src/shared/dailyProduction'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { toPlatformSku } from '../src/main/modules/seller-inventory/parser'
import type { ProductionWork } from '../src/main/modules/ai-manager/dailyProduction'

const DAY = 86_400_000

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-photo-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { productsRepo } = await import('../src/main/modules/products/repo')
    const { photosTooSmall, productPhotos, samePicture, shortEdge } = await import('../src/main/modules/products/photoQuality')
    const { clearLibraryImages, setClearImagesTestDependencies, withClearImage } = await import('../src/main/modules/product-codes/clearImages')
    const { productCodesService, setProductCodesTestDependencies } = await import('../src/main/modules/product-codes/service')
    const { viralEngine } = await import('../src/main/modules/viral-shoot/engine')

    /** 同一个模特同样构图，只有耳朵上那一小块不一样 */
    const draw = (size: number, charm = '<circle cx="640" cy="560" r="34" fill="#f5f5f5"/>') => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="#caa58c"/><path d="M0 0H1200V260Q600 420 0 300Z" fill="#2a1d18"/><ellipse cx="620" cy="430" rx="90" ry="140" fill="#e0b79c"/>${charm}</svg>`)).resize(size, size).jpeg({ quality: size > 400 ? 92 : 75 }).toBuffer()
    const large = await draw(1200)
    const thumb = await draw(300)
    const star = await draw(1200, '<path d="M640 500l20 44 48 5-36 32 10 47-42-24-42 24 10-47-36-32 48-5z" fill="#c9a227"/>')

    /* ---------- 同一张图：只认同一张，换了耳环的不认 */
    assert.equal(await samePicture(thumb, large), true)
    assert.equal(await samePicture(thumb, star), false, '只有耳环不一样也要认出来')
    assert.equal(await samePicture(thumb, await sharp(large).extract({ left: 0, top: 0, width: 1200, height: 900 }).toBuffer()), false, '裁过的不算')

    /* ---------- 同步：缩略图和原图地址都记下 */
    const sku = toPlatformSku('s', { product_id: '1', product_name: 'A-1', image: { thumb_url_list: ['https://img/x~300'], url_list: ['https://img/x~origin'] } }, { id: 'k' }, 1)!
    assert.deepEqual([sku.image, sku.imageLarge], ['https://img/x~300', 'https://img/x~origin'])
    assert.equal(toPlatformSku('s', { product_id: '1', image: { thumb_url_list: ['https://img/x~300'] } }, { id: 'k' }, 1)!.imageLarge, undefined, '平台没给就不编')

    /* ---------- 一键建档：先存原图，原图下不来才存缩略图 */
    let down = ''
    const fetched: string[] = []
    const skuOf = (code: string) => ({ id: `s:${code}`, shopKey: 's', skuId: code, productId: `p-${code}`, productName: `Bông tai ${code}`, skuName: '', sellerSku: code, image: `https://img/${code}~300`, imageLarge: `https://img/${code}~origin`, price: 1, stockTotal: 1, stockAvailable: 1, updatedAt: 1 })
    setProductCodesTestDependencies({
      store: async () => ({ skus: ['A-1', 'A-2'].map(skuOf), mappings: new Map(), shopNames: new Map() }), researchCodes: async () => [], researchRows: async () => [], live: async () => [], ads: async () => new Map(), dataVersion: async () => 1,
      fetchImage: async (url) => { fetched.push(url); if (url.includes(down) && down) throw new Error('HTTP_500'); return url.endsWith('~origin') ? large : thumb },
    })
    const get = async (id: string) => (await productsRepo.list()).find((item) => item.id === id)!
    const one = await get((await productCodesService.archive('A-1')).productId)
    assert.deepEqual([await shortEdge(one.coverImagePath!), fetched], [1200, ['https://img/A-1~origin']])
    down = '~origin'
    const two = await get((await productCodesService.archive('A-2')).productId)
    assert.equal(await shortEdge(two.coverImagePath!), 300, '拿不到原图也照样建档')
    assert.equal(await photosTooSmall(two), true)

    /* ---------- 自动补换 */
    let pictures: Record<string, Buffer> = {}
    let downloads = 0
    let during: (() => Promise<unknown>) | undefined
    const offer = (next: Record<string, Buffer>) => {
      pictures = next
      downloads = 0
      setClearImagesTestDependencies({ pictures: async () => Object.keys(pictures), download: async (url) => { downloads += 1; await during?.(); if (!pictures[url]) throw new Error('HTTP_404'); return pictures[url]! } })
    }
    offer({ 'https://img/other': star, 'https://img/small': thumb })
    assert.equal((await withClearImage(two)).coverImagePath, two.coverImagePath, '别款的大图、一样小的图都不换')
    assert.equal(downloads, 3)
    await withClearImage(two)
    assert.equal(downloads, 3, '几小时内不反复下载')

    // 正在下载时用户换了封面：听用户的
    const mine = path.join(root, 'mine.png')
    await writeFile(mine, await sharp(star).resize(320, 320).png().toBuffer())
    offer({ 'https://img/same': large })
    during = async () => { during = undefined; await productsRepo.upsert({ id: two.id, name: two.name, type: two.type, images: [...two.images!.map((image) => ({ ...image, isCover: false })), { id: 'mine', productId: two.id, filePath: mine, fileName: 'mine.png', fileSize: 1, createdAt: 1, updatedAt: 1, isCover: true }], coverImagePath: mine }) }
    const changed = await withClearImage(two)
    assert.equal(changed.images!.length, 2)
    assert.equal(changed.coverImagePath, changed.images![1]!.filePath, '用户刚换的封面不动')
    offer({ 'https://img/same': large })
    assert.equal((await withClearImage(changed)).coverImagePath, changed.coverImagePath, '用户自己传的小封面不自动换')
    assert.equal(downloads, 0)

    await productsRepo.upsert({ id: two.id, name: two.name, type: two.type, images: two.images, coverImagePath: two.coverImagePath })
    offer({ 'https://img/other': star, 'https://img/same': large })
    assert.equal(await clearLibraryImages(), 1)
    const better = await get(two.id)
    assert.deepEqual([await shortEdge(better.coverImagePath!), better.images!.length, better.images![0]!.filePath === better.coverImagePath, better.livePhotoReferenceImagePath === better.coverImagePath, better.code], [1200, 1, true, true, 'A-2'])
    assert.ok(existsSync(two.coverImagePath!), '原来的小图还在硬盘上')
    assert.equal((await get(one.id)).coverImagePath, one.coverImagePath, '本来就清楚的不动')
    assert.equal(await clearLibraryImages(), 0)

    /* ---------- 出片挑图：只在自己的图里挑 */
    const file = async (name: string, data: Buffer) => { const out = path.join(root, name); await writeFile(out, data); return out }
    const cover = await file('cover.jpg', thumb)
    const same = await file('same.jpg', large)
    const chart = await file('chart.jpg', star)
    const real = await file('real.jpg', await sharp(star).flop().jpeg().toBuffer())
    const image = (filePath: string) => ({ id: filePath, productId: 'x', filePath, fileName: '', fileSize: 1, createdAt: 1, updatedAt: 1 })
    const item = (coverImagePath: string, images: string[], realPhotoPaths: string[] = []) => ({ id: 'x', name: 'x', type: 'earring', coverImagePath, images: images.map(image), realPhotoPaths }) as any
    assert.equal((await productPhotos(item(same, [same, chart], [real])))[0], same, '封面够清楚就用封面')
    assert.equal((await productPhotos(item(cover, [cover, chart, same], [real])))[0], same, '封面太小：先找同一张的大图')
    assert.equal((await productPhotos(item(cover, [cover, chart], [real])))[0], real, '再用实拍图')
    assert.equal((await productPhotos(item(cover, [cover, chart])))[0], chart)
    assert.deepEqual(await productPhotos(item(cover, [cover])), [cover], '只有小图就用小图')
    assert.deepEqual([await photosTooSmall(item(cover, [cover])), await photosTooSmall(item(cover, [cover], [real])), await photosTooSmall(item('', []))], [true, false, false])
    setClearImagesTestDependencies({ pictures: async () => [], download: async () => { throw new Error('offline') } })
    assert.deepEqual((await viralEngine.readyProduct(item(cover, [cover]))).photoSmall, true)

    /* ---------- 全自动：清楚的在前，小图的轮得到，每天的条数不少 */
    const { planProduction } = await import('../src/main/modules/ai-manager/dailyProduction')
    const start = new Date(2026, 11, 1, 9).getTime()
    const simulate = (perDay: number, days: number) => {
      const products = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, name: `p${i}`, kind: 'earring' as const, hasImage: true, photoSmall: i >= 8, tiktokIds: [`t${i}`] }))
      const works: ProductionWork[] = []
      const small: number[] = []
      let first = ''
      for (let day = 0; day < days; day += 1) {
        for (let n = 0; ; n += 1) {
          const plan = planProduction({ settings: normalizeDailyProduction({ enabled: true, perDay }), products, stock: new Map(), works, startFailures: [], references: null, bad: {}, now: start + day * DAY + n * 60_000, adRows: [], margins: new Map(), minOrders: 3 } as any)
          if (!plan.next.length) { assert.equal(plan.total, perDay, '每天的条数不能少'); assert.equal(plan.rows.filter((row) => row.photoSmall).length, 4); break }
          first ||= plan.next[0]!.id
          works.push({ ref: `w${works.length}`, productId: plan.next[0]!.id, at: start + day * DAY + n * 60_000, status: 'done', images: 1, videos: 1 })
        }
        small.push(works.filter((work) => work.at >= start + day * DAY && Number(work.productId.slice(1)) >= 8).length)
      }
      return { small, first, made: new Set(works.map((work) => work.productId)).size }
    }
    const busy = simulate(8, 6)
    assert.equal(busy.small[0], 0, '第一天先做图清楚的')
    assert.equal(busy.made, 12, '小图的几天内都轮到')
    const slow = simulate(1, 12)
    assert.ok(slow.small.reduce((a, b) => a + b, 0) >= 2, `一天只做 1 条也轮得到小图的：${slow.small}`)
    assert.ok(slow.small.slice(0, 4).every((count) => !count))
    console.log('product photo quality smoke: ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
