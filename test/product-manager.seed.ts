/**
 * 给「商品管理」四个标签的界面测试造数据：1 个店 36 个商品，图片用 PM_IMAGES 里的本地图（缩成小图）。
 * Uses VIDEOGENERATE_DATA_DIR and PM_IMAGES (JSON: string[][], one product per row) from the environment.
 */
import sharp from 'sharp'
import { creatorHubRepo } from '../src/main/modules/tiktok-creator-hub/repo'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { storeProductsRepo } from '../src/main/modules/store-products/repo'
import { shiftDate, zonedDate } from '../src/shared/sellerInventory'
import type { StoreProductInput } from '../src/shared/storeProducts'

const TZ = 'Asia/Ho_Chi_Minh'
const now = Date.now()
const thumb = async (file: string) => { const url = `data:image/jpeg;base64,${(await sharp(file).resize(160, 160, { fit: 'cover' }).jpeg({ quality: 70 }).toBuffer()).toString('base64')}`; return { thumb: url, url } }
async function main() {
const pictures = await Promise.all((JSON.parse(process.env.PM_IMAGES!) as string[][]).map((row) => Promise.all(row.map(thumb))))

for (const [id, name] of [['s1', 'LUMÉE JEWELRY'], ['s2', 'ARUA VN']]) {
  creatorHubRepo.saveShop({ id, name, region: 'VN', shopId: `9${id}`, timezone: TZ, loginState: 'valid', createdAt: now, updatedAt: now })
  const products = Array.from({ length: id === 's1' ? 30 : 6 }, (_, n): StoreProductInput => {
    const code = `C-${n + 10}`
    const title = `${n % 3 ? 'Lắc tay đính đá thanh lịch phong cách Hàn Quốc' : 'Bông tai bạc 925 đính đá nhẹ nhàng'} ${code}`
    const price = 89000 + n * 5000
    return { productId: `${id === 's1' ? 1 : 2}${String(n).padStart(12, '0')}`, title, status: n % 10 === 9 ? 'off' : 'live', missing: n === 4 ? ['origin'] : [], image: pictures[n % pictures.length][0], imageUri: `u${n}`, currency: 'VND', priceMin: price, priceMax: price + 4000, stock: n * 7, skus: [{ skuId: `${id}-${n}`, code, name: 'Vàng', price, stock: n * 7 }], skuCount: 1, createdAt: now - n * 86_400_000 } as StoreProductInput
  })
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: id, products, now })
  products.forEach((item, n) => storeProductsRepo.saveImages(`tiktok:${id}:${item.productId}`, pictures[n % pictures.length], now))
  for (let at = -28; at <= -1; at += 1) { const date = shiftDate(zonedDate(now, TZ), at); sellerInventoryRepo.replaceProductCardDay(id, date, products.map((item, n) => ({ shopKey: id, productId: item.productId, date, name: item.title, views: 900 - n * 20, viewers: 700 - n * 20, clicks: 40, clickUsers: Math.max(1, 34 - n), cartAdds: 4, cartUsers: 4, buyers: 2, skuOrders: 2, gmv: 180000 })), now) }
  sellerInventoryRepo.saveShopState({ ...sellerInventoryRepo.getShopState(id), lastSyncAt: now - 600_000 })
}
}

void main().catch((error) => { console.error(error); process.exit(1) })
