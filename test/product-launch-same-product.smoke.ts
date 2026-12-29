/** 上新：照片对应的款店里是不是已经有了（先看款号，再比主图；只看本机存过的） */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'vg-same-product-'))
process.env.VIDEOGENERATE_DATA_DIR = root
for (const name of ['db', 'cache']) mkdirSync(join(root, name), { recursive: true })

async function main() {
  await import('./seller-inventory.seed')
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  const { storeProductsService, imageHash, setStoreProductsTestDependencies } = await import('../src/main/modules/store-products/service')
  const { findSameProduct } = await import('../src/main/modules/product-launch/groupPhotos')
  const { readFile } = await import('node:fs/promises')
  const [shop] = await storeProductsService.shops()
  const picture = async (name: string, seed: number) => {
    const file = join(root, `${name}.jpg`)
    await sharp(Buffer.from(Array.from({ length: 12 * 12 * 3 }, (_, i) => (i * seed) % 256)), { raw: { width: 12, height: 12, channels: 3 } }).resize(600, 600).jpeg().toFile(file)
    return file
  }
  const [mine, stranger] = [await picture('mine', 7919), await picture('stranger', 4241)]
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: shop.shopKey, now: Date.now(), products: [{ productId: 'same-1', title: 'Lắc tay', status: 'live', imageUri: 'uri-1', image: { thumb: 't', url: 't' }, stock: 1, skus: [{ skuId: 's', code: 'Z-77', name: '', stock: 1 }] }] } as any)
  storeProductsRepo.saveHashes([{ uri: 'uri-1', hash: await imageHash(await readFile(mine)) }])
  setStoreProductsTestDependencies({ knownCodes: async () => ['Z-77'] })
  await storeProductsService.list({})
  const same = { shopKey: shop.shopKey, productId: 'same-1', title: 'Lắc tay' }
  assert.deepEqual(await findSameProduct({ paths: [stranger, mine] }), same)
  assert.equal(await findSameProduct({ paths: [stranger] }), undefined)
  assert.deepEqual(await findSameProduct({ paths: [stranger], code: 'Z-77' }), same)
  console.log('product-launch same product smoke ok')
}
main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
