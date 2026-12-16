import type { ShopPlatformId } from '../../../shared/shopPlatform'
import type { StoreImage, StoreProductInput } from '../../../shared/storeProducts'
import type { SiPlatformSku } from '../../../shared/sellerInventory'
import type { SellerSession } from '../seller-inventory/browser'

export type PlatformShop = { shopKey: string; region: string; timezone: string; sellerId?: string }

export type PlatformContext = {
  shop: PlatformShop
  session: Pick<SellerSession, 'api'>
  now: number
  /** 给用户看的进度，比如 120/495 */
  report?: (detail: string) => void
}

/**
 * 平台插头：一个平台怎么读商品、怎么改商品。页面、批量流程、认同款不直接碰平台接口，都从这里走。
 * 第一期只有「读」；改价格库存、复制上架在后面几期往这里加。
 */
export type ShopPlatformAdapter = {
  id: ShopPlatformId
  /** 店里全部商品。partial：有一部分没读到（比如草稿），不能据此删本机的 */
  readProducts(context: PlatformContext): Promise<{ products: StoreProductInput[]; skus: SiPlatformSku[]; partial: boolean }>
  /** 一个商品的全部主图 */
  readImages(context: PlatformContext, productId: string): Promise<StoreImage[]>
  /** 商家后台里这个商品的编辑页 */
  editorPath(productId: string): string
}
