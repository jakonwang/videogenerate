import type { SampleReviewPage } from '../../../shared/creatorSamples'
import { creatorHubRepo } from './repo'

/** 审核时要看的播放：达人广场存过的才有，只读这一页上的人，不整张读 */
export function withPlays(page: SampleReviewPage): SampleReviewPage {
  const idOf = (row: SampleReviewPage['rows'][number]) => `${row.sample.shopId}:${row.sample.creatorId}`
  const known = new Map(creatorHubRepo.poolByIds([...new Set(page.rows.map(idOf))]).map((row) => [row.id, row]))
  return {
    ...page,
    rows: page.rows.map((row) => {
      const plays = known.get(idOf(row))
      return plays ? { ...row, medianViews: plays.medianViews || undefined, avgViews: plays.avgViews || undefined } : row
    }),
  }
}
