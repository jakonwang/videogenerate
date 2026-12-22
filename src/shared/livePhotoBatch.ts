/** 图生视频批量：一次先做多少条、预计出多少张图 */

/** 一次先做这么多条，其余先暂停，看过效果再继续 */
export const LIVE_PHOTO_BATCH_SIZE = 30
/** 预计出图超过这么多张，提交前再确认一次 */
export const LIVE_PHOTO_IMAGE_CONFIRM = 100

/** 先做到第几条为止：按批量大小切，同一组镜头不拆开 */
export function livePhotoBatchEnd<T>(items: T[], groupOf: (item: T) => string | undefined, size = LIVE_PHOTO_BATCH_SIZE) {
  if (items.length <= size) return items.length
  let end = size
  const group = groupOf(items[end - 1])
  while (group && end < items.length && groupOf(items[end]) === group) end += 1
  return end
}

/**
 * 预计出图张数：换商品时每条先擦掉旧商品（1 张）再出候选图；一组镜头里除了场景图本身，其他镜头还要各画 1 张。
 * 不换图（直接拿参考图做视频）不出图。失败重试不算在内，所以界面上写「约」。
 */
export function estimateLivePhotoImages(input: { tasks: number; stillCount: number; swapProduct: boolean; shotsPerGroup?: number }) {
  if (!input.swapProduct || input.tasks <= 0) return 0
  const shots = Math.max(1, input.shotsPerGroup || 1)
  return input.tasks * (1 + Math.max(1, input.stillCount)) + Math.round((input.tasks * (shots - 1)) / shots)
}
