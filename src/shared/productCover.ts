/** 商品封面：哪张是封面、加图删图后封面怎么变。商品库、商品页、给 AI 挑图都用这一份 */
type CoverImage = { id: string; filePath: string; isCover?: boolean }
type WithCover<T extends CoverImage = CoverImage> = { coverImagePath?: string; images?: T[] }

const text = (value: unknown) => String(value ?? '').trim()

/** 记着的封面已经不在图片列表里（换过图），以标着封面的那张为准 */
export function productCoverPath(product: WithCover): string {
  const images = (product.images ?? []).filter((image) => text(image?.filePath))
  const saved = text(product.coverImagePath)
  if (saved && images.some((image) => text(image.filePath) === saved)) return saved
  return text(images.find((image) => image.isCover)?.filePath) || saved || text(images[0]?.filePath)
}

/** 列表里只有封面那张带封面标记；封面不在列表里时不动 */
export function markProductCover<T extends CoverImage>(images: T[], coverPath?: string): T[] {
  const at = images.findIndex((image) => text(image.filePath) && text(image.filePath) === text(coverPath))
  return at < 0 ? images : images.map((image, index) => (Boolean(image.isCover) === (index === at) ? image : { ...image, isCover: index === at }))
}

/** 上传标准原图：新图放最前面，当封面和标准原图；原来的图都留着 */
export function withNewCover<T extends CoverImage>(product: WithCover<T>, added: T) {
  return {
    images: [{ ...added, isCover: true }, ...(product.images ?? []).map((image) => ({ ...image, isCover: false }))] as T[],
    coverImagePath: added.filePath,
    livePhotoReferenceImagePath: added.filePath,
  }
}

/** 只删这一张；删的是封面或图生视频主图，就由剩下的顶上 */
export function withoutImage<T extends CoverImage>(product: WithCover<T> & { livePhotoReferenceImagePath?: string }, imageId: string) {
  const removed = text(product.images?.find((image) => image.id === imageId)?.filePath)
  const left = (product.images ?? []).filter((image) => image.id !== imageId)
  const before = productCoverPath(product)
  const cover = left.some((image) => text(image.filePath) === before) ? before : text(left[0]?.filePath)
  const reference = text(product.livePhotoReferenceImagePath)
  return {
    images: markProductCover(left, cover),
    coverImagePath: cover,
    livePhotoReferenceImagePath: !left.length || !reference || reference === removed ? cover : reference,
  }
}
