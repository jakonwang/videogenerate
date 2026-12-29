/** 选商品时给人看的几个数：库存、近 28 天销量、多少达人卖过、寄 1 份多少钱、卖几单回本。口径见 shared/productFacts.ts。 */
import { goodsOf } from '../../../shared/creatorFit'
import type { ProductFacts, ProductFactsInput } from '../../../shared/productFacts'
import { storeProductId } from '../../../shared/shopPlatform'
import { creatorMoneyService } from '../tiktok-creator-hub/moneyReport'

const MAX = 200

export async function productFacts(payload: ProductFactsInput): Promise<ProductFacts> {
  const shopId = String(payload?.shopId || '')
  let ids = [...new Set((Array.isArray(payload?.productIds) ? payload.productIds : []).map(String).filter(Boolean))].slice(0, MAX)
  if (!shopId) return {}
  const { storeProductsRepo } = await import('../store-products/repo')
  if (!ids.length && Array.isArray(payload?.best)) {
    // 没指定商品：这家店在卖的里卖得最好的那款，选了要带的货就只看那几类
    const wanted = payload.best
    const top = storeProductsRepo.query({ shopKey: shopId, filter: 'live', sort: 'sold', limit: 100 }, [shopId]).rows
    ids = [(wanted.length ? top.find((row) => goodsOf(row.title).some((kind) => wanted.includes(kind))) : top[0])?.productId].filter((id): id is string => Boolean(id))
  }
  if (!ids.length) return {}
  const money = await creatorMoneyService.product({ shopId, productIds: ids })
  const out: ProductFacts = {}
  for (const id of ids) out[id] = { ...money[id] }
  for (const row of storeProductsRepo.get(ids.map((id) => storeProductId('tiktok', shopId, id)))) out[row.productId] = { ...out[row.productId], title: row.title, stock: row.stock, sold28: row.sold ?? null }
  return out
}
