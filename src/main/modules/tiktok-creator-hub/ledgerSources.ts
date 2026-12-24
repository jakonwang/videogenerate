/** 一本账要用的本地记录：达人往来、邀约私信、谁回复过。不引用 electron，后台线程也能用 */
import { buildCrm } from '../../../shared/creatorHubAnalytics'
import type { OutreachMark } from '../../../shared/creatorOutreach'
import { inboxRepo, outreachRepo } from '../creator-outreach/repo'
import { creatorHubRepo } from './repo'
import { sampleCostList } from './sampleCosts'

export const crmRows = (shopId?: string) => buildCrm({
  perf: creatorHubRepo.listCreatorPerf(shopId),
  samples: creatorHubRepo.listSamples(shopId),
  costs: sampleCostList(shopId),
  profiles: creatorHubRepo.listProfiles(shopId),
  settings: creatorHubRepo.getSettings(),
})

/** 本店邀约 / 私信过的人（key = `${shopId}:${creatorId}`） */
export const outreachMarks = (shopId?: string): Record<string, OutreachMark> => Object.fromEntries(outreachRepo.marks(shopId).map((mark) => [`${mark.shopId}:${mark.creatorId}`, mark]))

/** 回复过的人：收件箱里达人发过话，或联系记录标了回复 */
export function repliedCreators(shopId?: string) {
  const out = new Set(creatorHubRepo.listContacts(shopId).filter((item) => item.status === 'replied' || item.status === 'agreed').map((item) => item.id))
  const shops = shopId ? [shopId] : creatorHubRepo.listShops().map((shop) => shop.id)
  for (const id of shops) for (const conv of inboxRepo.conversations(id)) if (conv.creatorId && (!conv.lastFromMe || conv.unreply)) out.add(`${id}:${conv.creatorId}`)
  return out
}
