/**
 * 图文带货（多图挂车）：一条帖子 2～35 张图 + 1～10 个商品。主进程提交和界面校验共用。
 * 挂法：shared = 全部图共用一组商品；each = 一张图对应一个商品（官方最多 15 张）。
 */
import { isGeelarkAccount, isManualProductTitle, parseGeelarkAccountUid } from './geelark'
import { buildProductLinkTitle } from './productLinkTitle'

export const PHOTO_MIN = 2
export const PHOTO_MAX = 35
export const PHOTO_EACH_MAX = 15
/** 官方每条最多 10 个商品（CreatOK 说明写 15，按小的来） */
export const PHOTO_PRODUCTS_MAX = 10

export type PhotoMode = 'shared' | 'each'
export type PhotoProduct = { id: string; title?: string; imageUrl?: string; linkTitle?: string }
export type PhotoPostFields = {
  kind?: 'video' | 'photo'
  photoPaths?: string[]
  photoMode?: PhotoMode
  /** shared：商品列表；each：和 photoPaths 一一对应，没选的位置是 null */
  photoProducts?: Array<PhotoProduct | null>
  connectionUid?: string
  videoTitle?: string
  description?: string
}

export const isPhotoPost = (task?: { kind?: string } | null) => task?.kind === 'photo'

export function normalizePhotoFields<T extends PhotoPostFields>(task: T): T & { productId?: string; productTitle?: string; productLinkTitle?: string } {
  const photoPaths = (task.photoPaths || []).map((path) => String(path || '').trim()).filter(Boolean)
  const photoMode: PhotoMode = task.photoMode === 'each' ? 'each' : 'shared'
  const clean = (product: PhotoProduct | null | undefined): PhotoProduct | null => {
    const id = String(product?.id || '').trim()
    if (!id) return null
    return {
      id,
      ...(product?.title ? { title: String(product.title) } : {}),
      ...(product?.imageUrl ? { imageUrl: String(product.imageUrl) } : {}),
      ...(product?.linkTitle?.trim() ? { linkTitle: product.linkTitle.trim() } : {}),
    }
  }
  const source = task.photoProducts || []
  const photoProducts = photoMode === 'each'
    ? photoPaths.map((_, index) => clean(source[index]))
    : source.map(clean).filter((item, index, list): item is PhotoProduct => Boolean(item) && list.findIndex((other) => other?.id === item!.id) === index)
  // 列表、筛选、按商品统计都看 productId：图文用第一个商品代表
  const first = photoProducts.find(Boolean) || undefined
  return { ...task, kind: 'photo', photoPaths, photoMode, photoProducts, productId: first?.id, productTitle: first?.title, productLinkTitle: first?.linkTitle }
}

/** TikTok 没给这个账号开「图文挂商品」的权限 */
export const isPhotoPermissionError = (error?: { reason?: unknown; message?: unknown } | null) =>
  /publish_photo_permission_required|PHOTO_SHOPPABLE_PERMISSION/i.test(`${error?.reason || ''} ${error?.message || ''}`)

/**
 * 这个账号是不是发不了图文：先看它最近一次发图文的真实结果，没发过再看 CreatOK 返回的能力列表。
 * 只用来提醒，不拦着发：权限随时可能开通，以 TikTok 的结果为准。
 */
export function photoLikelyBlocked(
  connection: { uid: string; capabilities?: unknown },
  tasks: Array<{ kind?: string; connectionUid?: string; state?: string; error?: { reason?: unknown; message?: unknown } | null; updatedAt?: number }>,
): boolean {
  if (isGeelarkAccount(connection.uid)) return false
  const last = tasks
    .filter((task) => isPhotoPost(task) && task.connectionUid === connection.uid && (task.state === 'published' || isPhotoPermissionError(task.error)))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]
  if (last) return last.state !== 'published'
  // 认得出视频能力才说明看懂了这份列表；看不懂就不乱标
  const names = Array.isArray(connection.capabilities) ? connection.capabilities.filter((item): item is string => typeof item === 'string') : []
  return names.includes('publish_shoppable_video') && !names.some((name) => /photo/i.test(name) && name !== 'publish_content_photo')
}

export type PhotoPostIssue = { code: 'account' | 'product' | 'photo_min' | 'photo_max' | 'photo_title' | 'photo_platform' | 'photo_one_product' | 'photo_each_max' | 'photo_each_missing' | 'photo_products_max'; params?: { n: number }; message: string }

/** 还差什么不能发（代码给界面按语言显示，message 是中文原句）；null = 可以发 */
export function photoPostIssue(task: PhotoPostFields): PhotoPostIssue | null {
  const issue = (code: PhotoPostIssue['code'], message: string, n?: number): PhotoPostIssue => ({ code, message, ...(n === undefined ? {} : { params: { n } }) })
  const count = task.photoPaths?.length || 0
  const products = task.photoProducts || []
  const picked = products.filter(Boolean)
  if (!task.connectionUid) return issue('account', '没选发布账号')
  if (count < PHOTO_MIN) return issue('photo_min', `图文至少要 ${PHOTO_MIN} 张图`, PHOTO_MIN)
  if (count > PHOTO_MAX) return issue('photo_max', `图文最多 ${PHOTO_MAX} 张图`, PHOTO_MAX)
  if (!`${task.videoTitle || ''}${task.description || ''}`.trim()) return issue('photo_title', '还没写标题')
  if (isGeelarkAccount(task.connectionUid)) {
    if (parseGeelarkAccountUid(task.connectionUid)?.platform !== 'tiktok') return issue('photo_platform', '图文只能发到 TikTok 账号')
    if (task.photoMode === 'each' || picked.length > 1) return issue('photo_one_product', '云手机发图文只能挂 1 个商品')
    return null
  }
  if (task.photoMode === 'each') {
    if (count > PHOTO_EACH_MAX) return issue('photo_each_max', `一图一商品最多 ${PHOTO_EACH_MAX} 张图`, PHOTO_EACH_MAX)
    if (picked.length < count) return issue('photo_each_missing', `还有 ${count - picked.length} 张图没选商品`, count - picked.length)
    return null
  }
  if (!picked.length) return issue('product', '还没关联商品')
  if (picked.length > PHOTO_PRODUCTS_MAX) return issue('photo_products_max', `一条图文最多挂 ${PHOTO_PRODUCTS_MAX} 个商品`, PHOTO_PRODUCTS_MAX)
  return null
}
/** 还差什么不能发的中文原句；空 = 可以发 */
export const photoPostProblem = (task: PhotoPostFields): string => photoPostIssue(task)?.message || ''

/** TikTok 图文只有一段文案：标题 + 描述 */
export function photoCaption(task: PhotoPostFields) {
  return [task.videoTitle, task.description].map((value) => String(value || '').trim()).filter(Boolean).join('\n')
}

/** CreatOK `product_links`；商品链接文字凑不出来就不传，由 TikTok 用默认的 */
export function photoProductLinks(task: PhotoPostFields) {
  return (task.photoProducts || []).filter((item): item is PhotoProduct => Boolean(item)).map((product) => {
    const title = buildProductLinkTitle({ productLinkTitle: product.linkTitle, productTitle: isManualProductTitle(product.title) ? '' : product.title })
    return { product_id: product.id, ...(title ? { link_title: title } : {}) }
  })
}
