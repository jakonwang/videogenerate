/**
 * 给「商品管理」界面测试造数据：4 个店、COUNT 个商品（默认两万），图片是本地画的小图，不联网。
 * Uses VIDEOGENERATE_DATA_DIR from the environment.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getAppPaths } from '../src/main/lib/paths'
import { storeEditsRepo } from '../src/main/modules/store-edits/repo'
import { creatorHubRepo } from '../src/main/modules/tiktok-creator-hub/repo'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { storeProductsRepo } from '../src/main/modules/store-products/repo'
import { shiftDate, zonedDate } from '../src/shared/sellerInventory'
import type { StoreProductInput, StoreProductStatus } from '../src/shared/storeProducts'

const TZ = 'Asia/Ho_Chi_Minh'
const COUNT = Number(process.env.STORE_PRODUCTS_COUNT || 20_000)
const now = Date.now()
const shops = [['s1', 'LUMÉE JEWELRY', 'VN'], ['s2', 'ARUA VN', 'VN'], ['s3', 'Muse Accessories', 'VN'], ['s4', 'LUMÉE Thailand', 'TH']]
const perShop = Math.ceil(COUNT / shops.length)
/** 每个款一张不一样的图；同款在不同店用同一张 */
const picture = (seed: number, part = 0) => {
  const a = (seed * 47) % 360
  // 每个款的底纹都不一样，比图时才不会几千个互相像
  let random = (seed + 1) * 2654435761
  const next = () => { random = (Math.imul(random ^ (random >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return random / 4294967296 }
  const tiles = Array.from({ length: 16 }, (_, at) => `<rect x="${(at % 4) * 25}" y="${Math.floor(at / 4) * 25}" width="25" height="25" opacity="${(next() * 0.5).toFixed(2)}"/>`).join('')
  const r = 12 + ((seed * 7) % 22)
  const x = 24 + ((seed * 13) % 50)
  const y = 24 + ((seed * 29) % 50)
  const url = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 100 100"><rect width="100" height="100" fill="hsl(${a} 14% ${part ? 74 : 88}%)"/><g fill="hsl(${a} 18% 46%)">${tiles}</g><circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#b98b3d" stroke-width="5"/><rect x="${100 - x}" y="${100 - y}" width="${r}" height="${r / 2}" rx="3" fill="#8f6424" transform="rotate(${a} 50 50)"/></svg>`)}`
  return { thumb: url, url }
}
for (const [shopAt, [id, name, region]] of shops.entries()) {
  creatorHubRepo.saveShop({ id, name, region, shopId: `9${shopAt}`, timezone: TZ, loginState: 'valid', createdAt: now, updatedAt: now })
  const products = Array.from({ length: perShop }, (_, n): StoreProductInput => {
    const coded = n % 6 !== 5
    const code = coded ? `A-${n + 1}` : ''
    // 第 13 个：标题和商家编码写的不一样；第 19 个：同一个店里和第 1 个重复
    const title = `${n % 2 ? 'Bông tai bạc 925 đính đá' : 'Dây chuyền nhành hoa thanh lịch'} mẫu ${n} ${n === 18 ? 'A-1' : code}`.trim()
    const status: StoreProductStatus = n % 10 === 9 ? 'off' : n % 400 === 7 ? 'draft' : 'live'
    const price = 39000 + (n % 40) * 3000 + shopAt * 2000
    const stock = n % 25 === 3 ? 0 : (n * 37) % 300
    const skus = (n === 12 ? [0] : [0, 1]).map((at) => ({ skuId: `${id}-${n}-${at}`, code: n === 12 ? 'B-99' : n === 18 ? 'A-1' : code, name: at ? 'Vàng' : 'Bạc', price: region === 'TH' ? price / 700 : price + at * 4000, stock: Math.floor(stock / 2) + (at ? stock % 2 : 0), ...(n % 4 === 2 && region !== 'TH' ? { promo: price - 5000 } : {}) }))
    return { productId: `${shopAt + 1}${String(n).padStart(12, '0')}`, title, status, missing: n % 9 === 4 ? ['origin'] : [], image: picture(n === 18 ? 0 : n), imageUri: `u${n === 18 ? 0 : n}`, currency: region === 'TH' ? 'THB' : 'VND', priceMin: skus[0].price, priceMax: skus[skus.length - 1].price, stock, skus, skuCount: skus.length, createdAt: now - n * 3600_000, changedAt: now - n * 60_000 }
  })
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: id, products, now })
  for (const item of products.slice(0, 200)) storeProductsRepo.saveImages(`tiktok:${id}:${item.productId}`, [item.image!, ...[1, 2, 3, 4, 5, 6].map((part) => picture(Number(item.productId.slice(-6)), part))], now)
  sellerInventoryRepo.replaceProductCardDay(id, shiftDate(zonedDate(now, TZ), -2), products.filter((_, n) => n % 3 === 0).map((item, n) => ({ shopKey: id, productId: item.productId, date: '', name: item.title, views: 9, viewers: Math.max(0, 30_000 - n * 11 - shopAt), clicks: 5, clickUsers: 5, cartAdds: 1, cartUsers: 1, buyers: n % 4, skuOrders: n % 4, gmv: 0 })), now)
  sellerInventoryRepo.saveShopState({ ...sellerInventoryRepo.getShopState(id), lastSyncAt: now - 600_000 })
}

/* ---- 操作记录：补资料、换图（一批满 14 天，一批刚换）、改价格、下架、复制各有 ---- */
const day = 86_400_000
const pid = (n: number) => `1${String(n).padStart(12, '0')}`
const INFO = { origin: 'Trung Quốc', company: 'YIWU', address: 'Nghĩa Ô' }
const edit = (batchId: string, n: number, at: number, extra: Record<string, unknown>) => ({ id: `${batchId}-${n}`, batchId, platform: 'tiktok', shopKey: 's1', productId: pid(n), title: `Bông tai bạc 925 đính đá mẫu ${n}`, thumb: picture(n).thumb, overwrite: false, values: INFO, createdAt: at, updatedAt: at, status: 'done', before: {}, ...extra }) as any
storeEditsRepo.save([
  ...Array.from({ length: 60 }, (_, n) => edit('e1', n + 100, now - 3 * 3600_000, n === 7 ? { status: 'failed', error: '这个商品在商家后台有一份没提交的修改，先到后台草稿里提交或删掉，再来补' } : n > 50 ? { status: 'stopped', error: '这个店铺的商家后台登录过期了，先到「店铺管理」重新登录，再点「重试」' } : {})),
  ...[20, 21, 22].map((n) => edit('e3', n, now - 60 * 60_000, { kind: 'price', currency: 'VND', values: undefined, before: undefined, skus: [{ skuId: 'x', name: 'Bạc', from: 99000, to: 89000 }, { skuId: 'y', name: 'Vàng', from: 103000, to: 93000 }] })),
  edit('e4', 24, now - 50 * 60_000, { kind: 'shelf', to: 'off', values: undefined, before: undefined }),
  ...[26, 27].map((n) => edit('e5', n, now - 40 * 60_000, { kind: 'copy', shopKey: 's2', values: undefined, before: undefined, source: { shopKey: 's1', productId: pid(n) }, codes: [], mode: 'draft', stock: 10, error: '没有带过去：视频，需要的话到商家后台补' })),
  ...[30, 31].map((n) => edit('e6', n, now - 30 * 60_000, { kind: 'title', status: 'review', values: undefined, before: undefined, from: '#49 Bông Tai Tòn Ten Nơ Đính Đá Lấp Lánh A-286', to: 'Bông Tai Tòn Ten Nơ Đính Đá Lấp Lánh Phong Cách Hàn Quốc A-286' })),
  edit('e7', 32, now - 20 * 60_000, { kind: 'detail', values: undefined, before: undefined, from: '<img src="a">', to: '<p>Bông tai nơ nhẹ nhàng</p><ul><li>Hợp đi làm, đi chơi</li></ul><img src="a">' }),
  edit('e2', 4, now - 2 * day, { overwrite: true, before: { ...INFO, company: 'YIWU OLD' } }),
])
for (let at = -31; at <= -3; at += 1) {
  const date = shiftDate(zonedDate(now, TZ), at)
  const card = (n: number, viewers: number, clickUsers: number, buyers: number) => ({ shopKey: 's1', productId: pid(n), date, name: '', views: viewers, viewers, clicks: clickUsers, clickUsers, cartAdds: 0, cartUsers: 0, buyers, skuOrders: buyers, gmv: 0 })
  const later = at > -17
  sellerInventoryRepo.replaceProductCardDay('s1', date, [card(0, 640, later ? 31 : 19, later ? 2 : 1), card(1, 380, later ? 9 : 12, 0), card(2, 9, 1, 0), card(6, 22_000, 700, 30)], now)
}
const swap = (n: number, at: number, batch: string, status: string) => [`s1:${pid(n)}`, { shopKey: 's1', productId: pid(n), name: `Dây chuyền nhành hoa thanh lịch mẫu ${n}`, images: [{ uri: `old${n}`, width: 1, height: 1, url: picture(n).url }], description: '', submitted: [`new${n}`], at, updatedAt: at, swap: { status, at, batch, submittedAt: at } }]
writeFileSync(join(getAppPaths().dbDir, 'brand-live-backups.json'), JSON.stringify({ schemaVersion: 1, products: Object.fromEntries([...[0, 1, 2].map((n) => swap(n, now - 17 * day, 'w1', 'done')), swap(6, now - 5 * day, 'w2', 'review')]) }))
