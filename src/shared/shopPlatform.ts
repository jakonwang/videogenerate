/**
 * 店铺平台。每个平台写一个「插头」（src/main/modules/shop-platforms），页面和批量流程共用，
 * 按 capabilities 决定显示哪些按钮。以后接新平台：在这里登记 + 写一个插头，页面不用改。
 */
export type ShopPlatformId = 'tiktok' | 'shopee' | 'lazada'

export type ShopPlatformCapabilities = {
  /** 换主图、详情图 */
  editImages: boolean
  /** 补原产国、负责单位等必填资料 */
  fillInfo: boolean
  /** 改标题、改详情文字 */
  editTitle: boolean
  /** 改价格、改库存、上架下架 */
  editSkus: boolean
  shelf: boolean
  /** 复制到同一个国家的别的店 */
  copy: boolean
  /** 删除、恢复商品 */
  remove: boolean
  /** 打开这个商品在商家后台的编辑页 */
  openEditor: boolean
  maxImages: number
  maxTitle: number
}

export type ShopPlatformInfo = { id: ShopPlatformId; name: string; /** 店铺旁边的小标记 */ short: string; capabilities: ShopPlatformCapabilities }

/** 已经接好的平台 */
export const SHOP_PLATFORMS: Partial<Record<ShopPlatformId, ShopPlatformInfo>> = {
  tiktok: { id: 'tiktok', name: 'TikTok Shop', short: 'TT', capabilities: { editImages: true, fillInfo: true, editTitle: true, editSkus: true, shelf: true, copy: true, remove: true, openEditor: true, maxImages: 9, maxTitle: 255 } },
}

/** 以前的店铺没有「平台」，都是 TikTok */
export const platformOf = (value: { platform?: string } | undefined | null): ShopPlatformId => (value?.platform && value.platform in SHOP_PLATFORMS ? (value.platform as ShopPlatformId) : 'tiktok')

/** 店铺商品的唯一编号：平台 + 店铺 + 平台商品编号 */
export const storeProductId = (platform: ShopPlatformId, shopKey: string, productId: string) => `${platform}:${shopKey}:${productId}`
