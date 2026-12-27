/** 手机审核 · 成片：等你审的视频。通过、只当日常发、退回都走审核收件箱原来那条路 */
import { closeSync, openSync } from 'node:fs'
import type { ReviewDecision, ReviewItem } from '../../content-hub/types'
import { clipStamp } from '../../content-hub/clipStamp'
import type { Action, Item, RunResult, Source } from '../types'

export type ReviewSourceDeps = {
  reviews: (decision: ReviewDecision | 'all') => Promise<ReviewItem[]>
  decide: (input: { ref: string; decision: Exclude<ReviewDecision, 'pending'>; reason?: string; note?: string; expect: { stamp: string } }) => Promise<unknown>
  /** 自动发布开着：通过了就会自己排时间发出去 */
  autoPublishOn: () => Promise<boolean>
  stamp: (path: string | undefined) => string | undefined
  /** 是视频、而且读得出来 */
  playable: (path: string) => boolean
}

/** 自动发布现在开没开（店长开着、发布这块开着、模式不是关） */
export async function autoPublishOn(): Promise<boolean> {
  const settings = await (await import('../../ai-manager/service')).aiManager.settings()
  return settings.enabled && settings.areas.publish && settings.autoPublish.mode !== 'off'
}

function playable(path: string) {
  if (!/\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(path)) return false
  try {
    closeSync(openSync(path, 'r'))
    return true
  } catch {
    return false
  }
}

const hub = async () => (await import('../../content-hub/service')).contentHubService
const defaults: ReviewSourceDeps = {
  reviews: async (decision) => (await hub()).listReviews({ decision }),
  // expect 会原样传给 reviewInbox.decide
  decide: async (input) => (await hub()).decideReview(input),
  autoPublishOn,
  stamp: clipStamp,
  playable,
}

const LINE: Record<string, string> = { clone: '爆款复刻', creative: 'tk创意室', muse: 'Muse创意室', livephoto: '图生视频', production: '批量混剪', publish: '视频发布' }
const DECISION: Partial<Record<Action, Exclude<ReviewDecision, 'pending'>>> = { approve: 'approved', daily: 'daily', reject: 'redo' }
/** 卡片正文最多显示这么多字：要批的内容放不下，就只能回电脑看 */
export const BODY_MAX = 1900
const failed = (message: string): RunResult => ({ status: 'failed', message })
export const problemOf = (error: unknown) => String((error as Error)?.message || error || '没说原因').slice(0, 200)

export function createReviewSource(overrides: Partial<ReviewSourceDeps> = {}): Source {
  const deps = { ...defaults, ...overrides }

  /** 看不到视频就不能审：文件不在、是空的、读不出来、不是视频、正在重做的都不出来 */
  function toItem(row: ReviewItem, publishes: boolean): Item | null {
    const version = row.review.decision === 'pending' && row.status === 'ready' ? deps.stamp(row.mediaPath) : undefined
    if (!version || version.startsWith('0-') || !row.mediaPath || row.mediaType === 'image' || !deps.playable(row.mediaPath)) return null
    const { claude } = row.review
    // Claude 看的是旧文件就不算数（它记的是文件修改时间）
    const opinion = claude && (!claude.stamp || String(Math.round(Number(claude.stamp))) === version.split('-').pop()) ? claude : undefined
    const name = row.productName || row.title
    return {
      source: 'review',
      sourceId: row.ref,
      kind: 'review',
      topic: row.ref,
      version,
      title: `成片待审：${name}`,
      facts: [
        { label: '商品', value: row.productName || '没关联商品' },
        { label: '来自', value: row.ref.startsWith('story:') ? '剧情创意' : LINE[row.line] || row.line },
        ...(row.title && row.title !== name ? [{ label: '名称', value: row.title }] : []),
        ...(opinion ? [{ label: 'Claude 的意见', value: `${opinion.look ? '拿不准，要你看一眼' : opinion.ok ? '可以' : '有问题'}：${opinion.why}` }] : []),
        ...(publishes ? [{ label: '注意', value: '自动发布开着，通过后会自己排时间发到 TikTok' }] : []),
      ],
      media: [{ type: 'video', path: row.mediaPath }],
      actions: ['approve', 'daily', 'reject'],
      risk: publishes ? { approve: 'confirm', daily: 'confirm' } : {},
      urgent: false,
    }
  }

  async function find(ref: string) {
    return (await deps.reviews('all')).find((row) => row.ref === ref)
  }

  return {
    name: 'review',
    async list() {
      const [rows, publishes] = await Promise.all([deps.reviews('pending'), deps.autoPublishOn()])
      return rows.flatMap((row) => toItem(row, publishes) || [])
    },
    async get(sourceId) {
      const row = await find(sourceId)
      if (!row) return { state: 'gone' }
      if (row.review.decision !== 'pending') return { state: 'handled', by: row.review.by === 'auto' ? '软件自动审核' : '你' }
      const item = toItem(row, await deps.autoPublishOn())
      return item ? { state: 'open', item } : { state: 'gone' }
    },
    async run(item, action, input) {
      const decision = DECISION[action]
      if (!decision) return failed('这条不能这样处理')
      const at = Date.now()
      // 要不要再确认一次由引擎按当时的设置定，这里只影响回话
      let publishes = false
      try {
        const now = await this.get(item.sourceId)
        if (now.state !== 'open') return failed(now.state === 'handled' ? '这条已经处理过了' : '这条视频找不到、读不出来，或者正在重做')
        if (now.item.version !== item.version) return failed('视频已经换过，请看新的再定')
        publishes = now.item.risk.approve === 'confirm'
        const note = input.note?.trim() || undefined
        await deps.decide({ ref: item.sourceId, decision, ...(action === 'reject' ? { reason: 'other', note } : {}), expect: { stamp: item.version } })
      } catch (error) {
        // 记下来以后才出的错（比如刷新界面失败）：其实已经办好了
        const saved = await find(item.sourceId).catch(() => undefined)
        if (saved?.review.decision !== decision || saved.review.stamp !== item.version || (saved.review.decidedAt || 0) < at) return failed(problemOf(error))
      }
      if (action === 'reject') return { status: 'done', message: `已退回，${input.note?.trim() ? '原因也记下了' : '已记下'}。不会自动重做，要重做请到电脑上点` }
      if (action === 'daily') return { status: 'done', message: publishes ? '已标成「只当日常发」（不挂车），会按自动发布的设置排' : '已标成「只当日常发」（不挂车）' }
      return { status: 'done', message: publishes ? '已通过，会按自动发布的设置排时间发' : '已通过，已存进素材库' }
    },
  }
}
