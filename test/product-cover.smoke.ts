import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

/** 上传标准原图不顶掉旧图；封面路径和封面标记始终是同一张 */
async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-product-cover-'))
  process.env.VIDEOGENERATE_USER_DATA_DIR = root
  process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
  try {
    await mkdir(join(root, 'data', 'db'), { recursive: true })
    const { withNewCover, withoutImage, productCoverPath } = await import('../src/shared/productCover')
    const { productsRepo } = await import('../src/main/modules/products/repo')
    const { productPhotos } = await import('../src/main/modules/products/photoQuality')
    const { collectCloneProductImageRefs } = await import('../src/main/modules/clone/productSnapshot')
    const { resolveLivePhotoProductReferencePaths } = await import('../src/main/modules/live-photo/videoPrompts')

    const picture = async (name: string, color: string) => {
      const path = join(root, `${name}.png`)
      await sharp({ create: { width: 600, height: 600, channels: 3, background: color } }).png().toFile(path)
      return { id: name, productId: '', filePath: path, fileName: `${name}.png`, fileSize: 1, thumbnailPath: path, createdAt: 1, updatedAt: 1, isCover: false }
    }
    const get = async (id: string) => (await productsRepo.list()).find((item) => item.id === id)!
    const covers = (product: any) => product.images.filter((image: any) => image.isCover).map((image: any) => image.id)
    const of = (product: any, id: string) => product.images.find((image: any) => image.id === id)?.filePath

    const five = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((name, i) => picture(name, `rgb(${i * 40},90,90)`)))
    const made = await productsRepo.upsert({ name: 'D-1', type: 'earring', images: [{ ...five[0]!, isCover: true }, ...five.slice(1)], coverImagePath: five[0]!.filePath })
    assert.equal(made.images!.length, 5)

    // 上传：旧图都在，新图是封面和标准原图，各处拿到的都是新图
    let now = await get(made.id)
    await productsRepo.upsert({ ...now, ...withNewCover(now, await picture('new', 'red')) })
    now = await get(made.id)
    assert.deepEqual(now.images!.map((image) => image.id), ['new', 'a', 'b', 'c', 'd', 'e'])
    assert.deepEqual(covers(now), ['new'])
    assert.equal(now.coverImagePath, of(now, 'new'))
    assert.equal(now.livePhotoReferenceImagePath, of(now, 'new'))
    assert.equal((await productPhotos(now))[0], of(now, 'new'), '爆款拍法用新封面')
    assert.equal(collectCloneProductImageRefs(now)[0], of(now, 'new'), '多角度图照新图画')
    assert.deepEqual(resolveLivePhotoProductReferencePaths(now), [of(now, 'new')], '图生视频用新图')

    // 旧图设回封面：多角度图跟着封面走，图一张不少
    await productsRepo.upsert({ id: now.id, name: now.name, type: now.type, images: now.images!.map((image) => ({ ...image, isCover: image.id === 'c' })), coverImagePath: of(now, 'c') })
    now = await get(made.id)
    assert.deepEqual([covers(now), now.coverImagePath, now.images!.length], [['c'], of(now, 'c'), 6])
    assert.equal(collectCloneProductImageRefs(now)[0], of(now, 'c'))
    assert.equal(collectCloneProductImageRefs(now).length, 6)

    // 删图只删一张：删普通图封面不变，删封面由剩下的顶上，删主图跟着封面
    await productsRepo.upsert({ ...now, ...withoutImage(now, 'd') })
    now = await get(made.id)
    assert.deepEqual([covers(now), now.images!.length, now.livePhotoReferenceImagePath], [['c'], 5, of(now, 'new')])
    await productsRepo.upsert({ ...now, ...withoutImage(now, 'new') })
    now = await get(made.id)
    assert.deepEqual([covers(now), now.livePhotoReferenceImagePath], [['c'], of(now, 'c')])
    await productsRepo.upsert({ ...now, ...withoutImage(now, 'c') })
    now = await get(made.id)
    assert.deepEqual([covers(now), now.coverImagePath, now.images!.length], [['a'], of(now, 'a'), 3])
    for (const id of ['a', 'b', 'e']) {
      now = await get(made.id)
      await productsRepo.upsert({ ...now, ...withoutImage(now, id) })
    }
    now = await get(made.id)
    assert.deepEqual([now.images, now.coverImagePath], [[], undefined])

    // 已有的坏数据（D-11、D-20）：封面路径还是旧图。读出来就对，库文件不动，启动搬图也不改它
    const dbPath = join(root, 'data', 'db', 'products.json')
    const [old, fresh] = [await picture('old', 'blue'), await picture('fresh', 'green')]
    const good = await productsRepo.upsert({ name: 'D-11', type: 'earring', images: [{ ...fresh, isCover: true }], coverImagePath: fresh.filePath })
    const db = JSON.parse(await readFile(dbPath, 'utf8'))
    const row = db.products.find((item: any) => item.id === good.id)
    const managedOld = join(root, 'data', 'product-library', 'images', good.id, 'old.png')
    await writeFile(managedOld, await readFile(old.filePath))
    row.coverImagePath = managedOld
    await writeFile(dbPath, JSON.stringify(db))
    const broken = structuredClone(row)
    assert.equal(productCoverPath(broken), of(good, 'fresh'))
    assert.deepEqual(await productPhotos(broken), [of(good, 'fresh')], '没经过商品库读取也用标着封面的那张')
    assert.equal((await get(good.id)).coverImagePath, of(good, 'fresh'))
    await productsRepo.migrateExternalImages()
    assert.equal(JSON.parse(await readFile(dbPath, 'utf8')).products.find((item: any) => item.id === good.id).coverImagePath, managedOld)
    // 下次保存别的内容时顺带写对
    await productsRepo.upsert({ id: good.id, name: good.name, type: good.type, remark: 'x' })
    assert.equal(JSON.parse(await readFile(dbPath, 'utf8')).products.find((item: any) => item.id === good.id).coverImagePath, of(good, 'fresh'))

    // 云端/手机改了封面：只带封面路径，标记没跟着改，两边也要一致
    const two = await productsRepo.upsert({ name: 'D-2', type: 'earring', images: [{ ...await picture('x', 'black'), isCover: true }, await picture('y', 'white')] })
    await productsRepo.upsert({ id: two.id, name: two.name, type: two.type, images: two.images, coverImagePath: of(two, 'y') })
    assert.deepEqual([covers(await get(two.id)), (await get(two.id)).coverImagePath], [['y'], of(two, 'y')])
    // 没有任何标记时，记着的封面照旧
    assert.equal(productCoverPath({ coverImagePath: 'saved.jpg', images: [{ id: '1', filePath: 'one.jpg' }] }), 'saved.jpg')
    console.log('product-cover smoke: ok')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
