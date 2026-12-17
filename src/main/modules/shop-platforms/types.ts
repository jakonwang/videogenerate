import type { CopyMode, InfoChoices, InfoPartial, PriceRule, RemovedRow } from '../../../shared/storeEdits'
import type { ShopPlatformId } from '../../../shared/shopPlatform'
import type { StoreImage, StoreProductInput, StoreProductStatus } from '../../../shared/storeProducts'
import type { SiPlatformSku } from '../../../shared/sellerInventory'
import type { SellerSession } from '../seller-inventory/browser'

export type PlatformShop = { shopKey: string; region: string; timezone: string; sellerId?: string }

export type PlatformContext = {
  shop: PlatformShop
  session: Pick<SellerSession, 'api'>
  now: number
  /** 给用户看的进度，比如 120/495 */
  report?: (detail: string) => void
  /** 上次读全规格的时间：规格多的要一个个读，先读最久没读的 */
  known?: Map<string, { at: number; changedAt: number }>
  /** 复制商品时用：下载原图，传到这个店；返回平台的图片编号 */
  transfer?: (url: string, sellerId: string) => Promise<{ uri: string; width: number; height: number }>
}

/** 提交前刚读到的规格。stores：每个仓库能卖多少 */
export type PlatformSku = { skuId: string; name: string; price?: number; promo?: number; stock: number; stores: Array<{ id: string; stock: number }> }

/** 改之前读到的商品。guard 是这次没打算改的内容：提交后再读一次，变了就停 */
export type PlatformDetail = {
  productId: string
  title: string
  /** ready 在售、能改；review 有修改在审核；draft 有一份改了没提交；closed 没在售 */
  state: 'ready' | 'review' | 'draft' | 'closed'
  info: InfoPartial
  guard: string
  /** 和 guard 一样，但不含价格：改价格后用它核对别的没变 */
  core: string
  status: StoreProductStatus
  skus: PlatformSku[]
  /** 详情的整段 HTML；从列表读的没有 */
  description: string
  /** 除了详情以外的内容指纹 */
  rest: string
  /** 写详情用得上的资料 */
  facts: string[]
  raw: unknown
  /** 从列表读的，内容不全；只能和同样从列表读的比 */
  brief?: boolean
}

/** product：列表里读到的那一行，恢复后先放回本机 */
export type PlatformPlace = { place: StoreProductStatus | 'gone'; product?: StoreProductInput }

/**
 * 平台插头：一个平台怎么读商品、怎么改商品。页面、批量流程、认同款不直接碰平台接口，都从这里走。
 * 现在有读、补资料、改价格库存、上下架、同平台同国家复制。
 */
export type ShopPlatformAdapter = {
  id: ShopPlatformId
  /** 店里全部商品。partial：有一部分没读到（比如草稿），不能据此删本机的 */
  /** incomplete：这些商品的规格这次没单独读（或没读到），只有列表带的第一个，其余接着用上次的 */
  readProducts(context: PlatformContext): Promise<{ products: StoreProductInput[]; skus: SiPlatformSku[]; partial: boolean; incomplete: string[] }>
  /** 一个商品的全部主图 */
  readImages(context: PlatformContext, productId: string): Promise<StoreImage[]>
  /** 改商品要用到的接口；会话只放行列出来的 */
  editPaths: readonly string[]
  readDetail(context: PlatformContext, productId: string): Promise<PlatformDetail>
  /**
   * 只看状态、价格时用：优先走不容易触发滑块的接口，没有图片和描述（brief 为真），不能拿去提交整份商品。
   * 刚改过的库存可能慢几秒，所以改库存不用它。statusOnly：规格不全也行
   */
  readBrief(context: PlatformContext, productId: string, statusOnly?: boolean): Promise<PlatformDetail>
  /** 店里全部商品的简要状态（标题、审核状态），一次读完列表，不逐个读详情；查审核结果先用它 */
  readBriefs?(context: PlatformContext): Promise<Map<string, PlatformDetail>>
  /** 补资料可以选什么、店里以前填的是什么 */
  infoChoices(context: PlatformContext, productId: string, lang: string): Promise<InfoChoices>
  /** 提交补好的资料；原来的其他资料原样带上 */
  fillInfo(context: PlatformContext, detail: PlatformDetail, values: InfoPartial): Promise<void>
  /** 只提交新标题，别的内容不带 */
  saveTitle(context: PlatformContext, detail: PlatformDetail, title: string): Promise<void>
  /** 只提交新详情（整段 HTML，图片要带齐），别的内容不带 */
  saveDescription(context: PlatformContext, detail: PlatformDetail, html: string): Promise<void>
  /** 改价格：给新价格；改库存：给加减多少（平台按加减算，期间卖出的不会被盖掉） */
  saveSkus(context: PlatformContext, detail: PlatformDetail, kind: 'price' | 'stock', changes: Array<{ skuId: string; value: number }>): Promise<void>
  setShelf(context: PlatformContext, productId: string, to: 'live' | 'off'): Promise<void>
  /** 这个商品现在在哪：平时的列表里（给状态）、「已删除」里（gone），找不到返回 undefined */
  readPlace(context: PlatformContext, productId: string): Promise<PlatformPlace | undefined>
  /** gone 删除；back 从「已删除」里恢复 */
  setRemoved(context: PlatformContext, productId: string, to: 'gone' | 'back'): Promise<void>
  /** 店里已经删除的商品，刚删的在前 */
  readRemoved(context: PlatformContext): Promise<RemovedRow[]>
  /** 在这个店照着 source 新建一个商品。productId：上次已经建了一半的，接着用它，不会多建 */
  createCopy(context: PlatformContext, source: PlatformDetail, input: { mode: CopyMode; stock: number; code: string; rule?: PriceRule; productId?: string; onSaved: (productId: string) => void }): Promise<{ productId: string; /** 没能带过去的内容 */ left: string[] }>
  /** 商家后台里这个商品的编辑页 */
  editorPath(productId: string): string
}
