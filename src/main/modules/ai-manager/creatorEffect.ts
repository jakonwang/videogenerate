/**
 * 达人履约和效果：近 30 天批的样品、发的私信和邀约，多少人后来发了视频、出了单。按话术、按款分开看。
 * 只看先后（发完话以后他才发的视频），不等于就是这句话带来的；人少就不下结论。
 */
import type { AiManagerCreatorEffect, AiManagerEffectRow } from '../../../shared/aiManager'
import type { CreatorHubSample, CreatorHubVideo } from '../../../shared/creatorHub'
import type { OutreachItem, OutreachTask } from '../../../shared/creatorOutreach'

const DAY = 86_400_000
export const EFFECT_DAYS = 30
/** 发完不到 7 天的还早，不算进比例；满 7 天的至少 10 个才算比例 */
export const EFFECT_RIPE_DAYS = 7
export const EFFECT_MIN = 10
const MAX_STYLES = 8

type Task = Pick<OutreachTask, 'kind' | 'name' | 'followOf' | 'auto' | 'products'>
const TALKS: Array<[string, RegExp]> = [['comeback', /请达人再拍/], ['newstyle', /请达人拍新款/], ['trynew', /请达人试新品类/], ['spark', /要授权码/]]
/** 这个任务发的是哪种话 */
export function talkOf(task: Task): string {
  if (task.kind === 'invite') return 'invite'
  if (task.followOf) return 'follow'
  const own = TALKS.find(([, test]) => test.test(task.name))?.[0]
  if (own) return own
  // 催视频：一个商品一个私信任务，任务名就是商品名
  return task.auto === 'nudge' || task.products?.length === 1 ? 'nudge' : 'other'
}

type Video = Pick<CreatorHubVideo, 'creatorId' | 'postedAt' | 'orders' | 'productIds'>
type Sample = Pick<CreatorHubSample, 'creatorId' | 'productId' | 'productTitle' | 'stage' | 'createdAt'>
type Touch = { group: 'sample' | 'talk'; key: string; label?: string; at: number; done: boolean; videos: Video[] }

export function creatorEffect(input: {
  now: number
  samples: Sample[]
  videos: Video[]
  sends: Array<{ task: Task; items: Array<Pick<OutreachItem, 'creatorId' | 'at' | 'status'>> }>
  /** 商品 → 款号；一个链接好几个款的认不出是哪款，按商品算 */
  codes: Map<string, string[]>
}): AiManagerCreatorEffect {
  const from = input.now - EFFECT_DAYS * DAY
  const byCreator = new Map<string, Video[]>()
  for (const video of input.videos) byCreator.set(video.creatorId, [...(byCreator.get(video.creatorId) || []), video])
  const styleOf = (productId: string) => { const codes = input.codes.get(productId); return codes?.length === 1 ? codes[0]! : productId }

  const touches: Touch[] = []
  for (const sample of input.samples) {
    if (sample.createdAt < from || sample.stage === 'pending_review' || sample.stage === 'cancelled') continue
    const key = styleOf(sample.productId)
    const videos = (byCreator.get(sample.creatorId) || []).filter((video) => video.postedAt > sample.createdAt && video.productIds.some((id) => styleOf(String(id)) === key))
    touches.push({ group: 'sample', key, label: key === sample.productId ? sample.productTitle : key, at: sample.createdAt, done: sample.stage === 'completed' || videos.length > 0, videos })
  }
  // 同一个人同一种话 30 天里发过几次，按最早那次算一个人
  const talks = new Map<string, Touch>()
  for (const { task, items } of input.sends) {
    const key = talkOf(task)
    for (const item of items) {
      if (item.status !== 'done' || item.at < from) continue
      const id = `${key}:${item.creatorId}`
      if ((talks.get(id)?.at ?? Infinity) <= item.at) continue
      const videos = (byCreator.get(item.creatorId) || []).filter((video) => video.postedAt > item.at)
      talks.set(id, { group: 'talk', key, at: item.at, done: videos.length > 0, videos })
    }
  }
  touches.push(...talks.values())

  const rowsOf = (list: Touch[]): AiManagerEffectRow[] => {
    const groups = new Map<string, Touch[]>()
    for (const touch of list) groups.set(touch.key, [...(groups.get(touch.key) || []), touch])
    return [...groups].map(([key, items]) => ({ key, label: items[0]!.label, ...count(items, input.now) })).sort((a, b) => b.total - a.total)
  }
  const samples = touches.filter((item) => item.group === 'sample')
  return { days: EFFECT_DAYS, samples: count(samples, input.now), styles: rowsOf(samples).slice(0, MAX_STYLES), talks: rowsOf(touches.filter((item) => item.group === 'talk')) }
}

function count(items: Touch[], now: number) {
  const ripe = items.filter((item) => now - item.at >= EFFECT_RIPE_DAYS * DAY)
  // 几份样品、几句话对上同一条视频，单量只算一次
  const videos = new Set(items.flatMap((item) => item.videos))
  return {
    total: items.length,
    posted: items.filter((item) => item.done).length,
    sold: items.filter((item) => item.videos.some((video) => video.orders > 0)).length,
    orders: [...videos].reduce((sum, video) => sum + (video.orders || 0), 0),
    rate: ripe.length >= EFFECT_MIN ? ripe.filter((item) => item.done).length / ripe.length : null,
  }
}
