/**
 * 内容中心的变更通知：哪种变更会影响哪几块数据。
 * 主进程按它清缓存，界面按它决定重读哪几块。拿不准的一律算「有影响」：数字旧了比慢更糟。
 */

/** content 作品和项目；overview 经营总览；reviews 审核收件箱；brief 每日 / 每周简报 */
export const CONTENT_HUB_AREAS = ['content', 'overview', 'reviews', 'brief'] as const
export type ContentHubArea = (typeof CONTENT_HUB_AREAS)[number]

export type ContentHubCounts = { pending: number; approved: number; daily: number; redo: number; discarded: number }
/** areas：发通知的地方确切知道只动了哪几块（比 kind 更准）；没有就按 kind 查表 */
export type ContentHubChange = { kind: string; areas?: ContentHubArea[]; counts?: ContentHubCounts }

const AREAS_BY_KIND: Record<string, readonly ContentHubArea[]> = {
  // 店长做的事可能开新片、排发布、审片、动投放；简报只由内容中心自己写
  aiManager: ['content', 'overview', 'reviews'],
  // AI 制片人的计划跑完：有新产出
  run: ['content', 'overview', 'reviews'],
  // 新成片进了收件箱
  inbox: ['content', 'overview', 'reviews'],
  // 审核结论：作品本身没变
  review: ['overview', 'reviews'],
  brief: ['brief'],
  // 把作品和投放素材对上：只有商品空间显示，每次打开现算
  performance: [],
  // 商品关联 TikTok 商品：总览按商品算的那块会变
  product: ['overview'],
  // 对手监控有自己的数据
  radar: [],
}

/** 没见过的种类、没写种类的，全部刷新 */
export function contentHubAreas(change: { kind?: string; areas?: readonly ContentHubArea[] } | null | undefined): readonly ContentHubArea[] {
  if (Array.isArray(change?.areas)) return change.areas
  return AREAS_BY_KIND[change?.kind || ''] ?? CONTENT_HUB_AREAS
}

/** 审核数字对不上上次通知时的：有新片进来或旧片没了（只是换了结论的，总数不变），作品也要重读 */
export function contentHubClipsChanged(kind: string, before: ContentHubCounts | undefined, after: ContentHubCounts | undefined) {
  if (!before || !after) return true
  const total = (counts: ContentHubCounts) => counts.pending + counts.approved + counts.daily + counts.redo + counts.discarded
  if (total(before) !== total(after)) return true
  return kind !== 'review' && (['pending', 'approved', 'daily', 'redo', 'discarded'] as const).some((key) => before[key] !== after[key])
}
