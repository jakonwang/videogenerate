/**
 * 出图和对话花了多少积分：每次成功记一行（见 main/modules/clone/spendLog.ts），这里是汇总。
 * 算 GRS.AI 的出图和对话，加上别的平台（小扳手）知道单价的出图，按元折成积分；做视频走别的平台，账本里也记（kind: video），但不加进这里。用自己订阅的不花积分，单独计次。
 */
/** 平台标价：1 元 = 20000 积分 */
export const CREDITS_PER_YUAN = 20_000

export type AiSpendUse = 'image' | 'vision' | 'chat'
export const AI_SPEND_USES: AiSpendUse[] = ['image', 'vision', 'chat']

/** 账本里的一行；老的行没有 kind，都是对话 */
export type AiSpendEntry = { at: number; kind: AiSpendUse; own: boolean; /** 不知道价钱的没有 */ credits?: number }

export type AiSpendRange = {
  credits: number
  uses: Record<AiSpendUse, { count: number; credits: number }>
  /** 用自己订阅的次数 */
  own: number
  /** 不知道价钱、没算进积分的次数 */
  unpriced: number
  /** 这段时间做好的片子（从有记录开始算） */
  clips: number
  /** 平摊到每条做好的片子；不满 3 条就没有 */
  perClip?: number
}

export type AiSpendSummary = {
  /** 最早一笔的时间；没有 = 还没有记录 */
  since?: number
  today: AiSpendRange
  week: AiSpendRange
}

/** 做好的片子太少时平摊不准（没做成的花费全算在一两条头上），满 3 条才给平均 */
const MIN_CLIPS_FOR_AVERAGE = 3

export function sumSpend(entries: AiSpendEntry[], from: number, clips: number): AiSpendRange {
  const uses = { image: { count: 0, credits: 0 }, vision: { count: 0, credits: 0 }, chat: { count: 0, credits: 0 } }
  let own = 0
  let unpriced = 0
  for (const entry of entries) {
    if (entry.at < from) continue
    if (entry.own) { own += 1; continue }
    uses[entry.kind].count += 1
    if (entry.credits === undefined) unpriced += 1
    else uses[entry.kind].credits += entry.credits
  }
  const credits = uses.image.credits + uses.vision.credits + uses.chat.credits
  return { credits, uses, own, unpriced, clips, ...(clips >= MIN_CLIPS_FOR_AVERAGE ? { perClip: Math.round(credits / clips) } : {}) }
}
