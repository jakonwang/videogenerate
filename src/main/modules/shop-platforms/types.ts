import type { InfoChoices, InfoPartial } from '../../../shared/storeEdits'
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

/** 改之前读到的商品。guard 是这次没打算改的内容：提交后再读一次，变了就停 */
export type PlatformDetail = {
  productId: string
  title: string
  /** ready 在售、能改；review 有修改在审核；draft 有一份改了没提交；closed 没在售 */
  state: 'ready' | 'review' | 'draft' | 'closed'
  info: InfoPartial
  guard: string
  raw: unknown
}

/**
 * 平台插头：一个平台怎么读商品、怎么改商品。页面、批量流程、认同款不直接碰平台接口，都从这里走。
 * 现在有「读」和「补资料」；改价格库存、复制上架在后面几期往这里加。
 */
export type ShopPlatformAdapter = {
  id: ShopPlatformId
  /** 店里全部商品。partial：有一部分没读到（比如草稿），不能据此删本机的 */
  /** incomplete：这些商品的规格没读全，只有列表带的第一个 */
  readProducts(context: PlatformContext): Promise<{ products: StoreProductInput[]; skus: SiPlatformSku[]; partial: boolean; incomplete: string[] }>
  /** 一个商品的全部主图 */
  readImages(context: PlatformContext, productId: string): Promise<StoreImage[]>
  /** 改商品要用到的接口；会话只放行列出来的 */
  editPaths: readonly string[]
  readDetail(context: PlatformContext, productId: string): Promise<PlatformDetail>
  /** 补资料可以选什么、店里以前填的是什么 */
  infoChoices(context: PlatformContext, productId: string, lang: string): Promise<InfoChoices>
  /** 提交补好的资料；原来的其他资料原样带上 */
  fillInfo(context: PlatformContext, detail: PlatformDetail, values: InfoPartial): Promise<void>
  /** 商家后台里这个商品的编辑页 */
  editorPath(productId: string): string
}
