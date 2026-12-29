/**
 * Data for the business overview e2e: the product-spine channel data plus a bound product, two weeks of
 * GMV Max campaign metrics (GMV falling, one campaign burning money) and a creator shop.
 * CLI: VIDEOGENERATE_DATA_DIR=<dir> tsx test/business-overview.seed.ts
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { seedProductSpineChannels, seedProductWithCloneVideo } from './product-spine.seed'

const DAY = 86_400_000

function localDay(offset: number, now: number) {
  const date = new Date(now - offset * DAY)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export async function seedBusinessOverview(dataDir: string, now = Date.now()) {
  const channels = await seedProductSpineChannels(now)
  const { gmvMaxRepo } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
  const { creatorHubRepo } = await import('../src/main/modules/tiktok-creator-hub/repo')

  gmvMaxRepo.saveConnection({ id: 'conn-1', name: 'Demo', state: 'connected', serverUrl: 'https://example.test', missingTools: [], createdAt: now, updatedAt: now } as any)
  gmvMaxRepo.saveBinding({ id: 'bind-1', connectionId: 'conn-1', advertiserId: 'adv-1', advertiserName: 'Demo Ads', currency: 'USD', storeId: 'store-1', storeName: 'Demo Store', campaignType: 'PRODUCT', active: true, updatedAt: now } as any)
  gmvMaxRepo.saveCampaign({ id: 'camp-1', bindingId: 'bind-1', advertiserId: 'adv-1', storeId: 'store-1', name: '耳环主推', campaignType: 'PRODUCT', operationStatus: 'ENABLE', budget: '100', roasBid: '2', promotionDaysEnabled: false, lastSyncedAt: now, raw: {} } as any)
  gmvMaxRepo.saveCampaign({ id: 'camp-2', bindingId: 'bind-1', advertiserId: 'adv-1', storeId: 'store-1', name: '项链测款', campaignType: 'PRODUCT', operationStatus: 'ENABLE', budget: '50', roasBid: '2', promotionDaysEnabled: false, lastSyncedAt: now, raw: {} } as any)
  const metric = (campaignId: string, offset: number, cost: number, revenue: number, orders: number) => gmvMaxRepo.saveMetric({
    id: `${campaignId}:${localDay(offset, now)}`, campaignId, advertiserId: 'adv-1', storeId: 'store-1', campaignType: 'PRODUCT', statDate: localDay(offset, now),
    cost: String(cost), grossRevenue: String(revenue), roi: String(cost ? revenue / cost : 0), orders: String(orders), budgetUtilization: '0', raw: {}, syncedAt: now,
  } as any)
  for (let offset = 8; offset < 15; offset += 1) metric('camp-1', offset, 100, 400, 12)
  for (let offset = 1; offset < 8; offset += 1) {
    metric('camp-1', offset, 120, 260, 9)
    metric('camp-2', offset, 30, 0, 0)
  }

  creatorHubRepo.saveShop({ id: 'shop-1', name: 'Demo Shop', region: 'US', shopId: 'S1', loginState: 'ok', createdAt: now, updatedAt: now } as any)
  // 全店成交：本期每天 500（达人 350），上期每天 400
  const { sellerInventoryRepo } = await import('../src/main/modules/seller-inventory/repo')
  sellerInventoryRepo.upsertShopDays(Array.from({ length: 16 }, (_, offset) => ({ shopKey: 'shop-1', date: localDay(offset, now), fetchedAt: now, gmv: offset < 8 ? 500 : 400, orders: 10, affiliateLiveGmv: 100, affiliateVideoGmv: 250 })) as any)
  // 店铺商品：两个有人看没人买，一个有人看也有人买，一个看的人太少
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  const goods = [['g1', '没人买一 A-1', 900, 0], ['g2', '没人买二 A-2', 300, 0], ['g3', '卖得动 A-3', 800, 6], ['g4', '没什么人看 A-4', 40, 0]] as const
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'shop-1', now, products: goods.map(([productId, title]) => ({ productId, title, status: 'live', missing: [], imageUri: '', currency: 'USD', priceMin: 9, priceMax: 9, stock: 20, skus: [{ skuId: `${productId}-1`, code: '', name: '', price: 9, stock: 20 }], createdAt: now, updatedAt: now })) as any })
  sellerInventoryRepo.replaceProductCardDay('shop-1', localDay(2, now), goods.map(([productId, name, viewers, skuOrders]) => ({ shopKey: 'shop-1', productId, date: localDay(2, now), name, views: viewers, viewers, clicks: 1, clickUsers: 1, cartAdds: 0, cartUsers: 0, buyers: skuOrders, skuOrders, gmv: skuOrders })) as any, now)
  // 达人消息：两个没回，一个回过了
  const { inboxRepo, outreachRepo } = await import('../src/main/modules/creator-outreach/repo')
  const talk = (id: string, lastFromMe: boolean, hours: number) => ({ shopId: 'shop-1', conversationId: id, creatorId: `9${id}`, handle: `creator_${id}`, lastText: 'hello', lastAt: now - hours * 3_600_000, creatorAt: now - hours * 3_600_000, lastFromMe, unread: 0, unreply: !lastFromMe, updatedAt: now })
  inboxRepo.saveConversations([talk('1', false, 5), talk('2', false, 50), talk('3', true, 2)] as any)
  outreachRepo.saveShopValue('inboxSync', 'shop-1', { at: now })
  channels.close()

  const content = await seedProductWithCloneVideo(dataDir)
  const { productsRepo } = await import('../src/main/modules/products/repo')
  const product = (await productsRepo.list()).find((item) => item.id === content.productId)!
  await productsRepo.upsert({ id: product.id, name: product.name, type: product.type, tiktokProductIds: ['TT-1001'] })
  return content
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const dataDir = process.env.VIDEOGENERATE_DATA_DIR
  if (!dataDir) throw new Error('VIDEOGENERATE_DATA_DIR is required')
  configureAppPathRuntime({ dataDir, userDataDir: process.env.VIDEOGENERATE_USER_DATA_DIR || dataDir })
  seedBusinessOverview(dataDir).then((content) => {
    console.log(`SEED_RESULT ${JSON.stringify(content)}`)
    process.exit(0)
  }).catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
