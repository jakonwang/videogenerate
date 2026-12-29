/**
 * 手机审核 · 只能回电脑办的事：挑图、拖滑块、店长的提醒。
 * 只读，每分钟看一次；要翻整张表的几样五分钟才真读一遍。软件不替人过验证，只提醒你去拖。
 */
import type { AiManagerAction, AiManagerAlert, AiManagerPause, AiManagerToolKey } from '../../../../shared/aiManager'
import { aiManagerDayKey } from '../../../../shared/aiManager'
import type { OutreachTask } from '../../../../shared/creatorOutreach'
import { creativeShotNeedsYou, livePhotoNeedsYou, publishTaskNeedsYou } from '../../../../shared/needsYou'
import type { LaunchJob } from '../../../../shared/productLaunch'
import type { StoreEdit } from '../../../../shared/storeEdits'
import type { LivePhotoItem } from '../../live-photo/types'
import type { TiktokCreativeTask } from '../../tiktok-creative-studio/types'
import type { CreatokPublishTask } from '../../tiktok-publisher/types'
import type { Notice } from '../types'
import { readManagerFile } from './manager'

type ManagerFile = { alerts?: AiManagerAlert[]; actions?: AiManagerAction[]; paused?: Partial<Record<AiManagerToolKey, AiManagerPause>> }
export type NoticeDeps = {
  livePhotos: () => Promise<LivePhotoItem[]>
  creativeTasks: () => Promise<TiktokCreativeTask[]>
  publishTasks: () => Promise<CreatokPublishTask[]>
  launches: () => Promise<LaunchJob[]>
  outreach: () => Promise<OutreachTask[]>
  shopNames: () => Promise<Map<string, string>>
  storeEdits: () => Promise<StoreEdit[]>
  /** 店长还没点「知道了」、也没自己好的提醒 */
  alerts: (now: number) => Promise<AiManagerAlert[]>
  now: () => number
}

const defaults: NoticeDeps = {
  livePhotos: async () => (await import('../../live-photo/repo')).livePhotoRepo.list(),
  creativeTasks: async () => (await import('../../tiktok-creative-studio/repo')).tiktokCreativeStudioRepo.list(),
  publishTasks: async () => (await import('../../tiktok-publisher/repo')).creatokPublisherRepo.list(),
  launches: async () => (await import('../../product-launch/service')).productLaunchService.list(),
  outreach: async () => (await import('../../creator-outreach/repo')).outreachRepo.activeTasks(),
  shopNames: async () => new Map((await import('../../tiktok-creator-hub/repo')).creatorHubRepo.listShops().map((shop) => [shop.id, shop.name])),
  storeEdits: async () => (await import('../../store-edits/repo')).storeEditsRepo.byStatus(['failed', 'stopped']),
  alerts: async (now) => {
    const [{ settleAlerts }, file] = await Promise.all([import('../../ai-manager/watch'), readManagerFile<ManagerFile>()])
    const actions = file.actions || []
    // 每天出片自己开的失败不算进来，和店长页面一样
    return settleAlerts(file.alerts || [], { actions: actions.filter((item) => !item.key?.startsWith('production:')), all: actions, paused: file.paused || {}, now })
  },
  now: () => Date.now(),
}

const DAY = 86_400_000
/** 放了三天没动的旧任务不再提醒，免得第一次打开刷屏 */
const RECENT = 3 * DAY
const SLOW_MS = 5 * 60_000
const GO = '请到电脑上打开 KLIPMILL'

export function createNoticeCollector(overrides: Partial<NoticeDeps> = {}) {
  const deps = { ...defaults, ...overrides }
  const slow = new Map<string, { at: number; notices: Notice[] }>()

  /** 一样读不出来不影响别的 */
  async function part(name: string, read: () => Promise<Notice[]>, every = 0): Promise<Notice[]> {
    const old = slow.get(name)
    if (old && deps.now() - old.at < every) return old.notices
    try {
      const notices = await read()
      if (every) slow.set(name, { at: deps.now(), notices })
      return notices
    } catch (error) {
      console.warn('[chat-approval] notice source failed', name, (error as Error)?.message)
      return old?.notices || []
    }
  }
  const notice = (key: string, title: string, body: string, more: Partial<Notice> = {}): Notice => ({ key, title, body, tone: 'warning', urgent: false, ...more })
  const recent = (at: number) => deps.now() - at < RECENT

  async function livePhotos() {
    return (await deps.livePhotos()).filter((item) => recent(item.updatedAt) && livePhotoNeedsYou(item)).map((item) => {
      const name = item.productSnapshot?.name || '图生视频'
      const what = item.awaitingStillPick ? '图出好了，等你挑一张' : item.awaitingPlacement ? '等你确认商品摆放的位置' : '停下来了，要你看一下'
      return notice(`livePhoto:${item.id}:${item.awaitingStillPick ? 'pick' : item.awaitingPlacement ? 'place' : 'stopped'}`, `${name}：${what}`, `${GO}，进「图生视频」处理`)
    })
  }

  async function creative() {
    return (await deps.creativeTasks()).filter((task) => recent(task.updatedAt)).flatMap((task) => task.shots.filter(creativeShotNeedsYou).map((shot) => {
      const what = shot.awaitingStillPick ? '图出好了，等你挑一张' : shot.remoteStatus === 'paused_auth' ? '账号要重新登录' : '停下来了，要你看一下'
      return notice(`creative:${task.id}:${shot.id}:${shot.awaitingStillPick ? 'pick' : shot.remoteStatus === 'paused_auth' ? 'login' : 'stopped'}`, `${task.productName || 'tk创意室'}：${what}`, `${GO}，进「tk创意室」处理`)
    }))
  }

  async function publish() {
    const waiting = (await deps.publishTasks()).filter((task) => recent(task.updatedAt) && publishTaskNeedsYou(task))
    const broken = waiting.filter((task) => task.state === 'failed' || task.state === 'result_unknown')
    const drafts = waiting.length - broken.length
    return [
      ...broken.map((task) => notice(`publish:${task.id}:${task.state}`, `${task.videoTitle || task.productTitle || '一条视频'}：${task.state === 'failed' ? '没发出去' : '说不准发没发出去'}`, `${GO}，进「视频发布」${task.state === 'failed' ? '看原因' : '核对，先别重发'}`)),
      // 草稿缺东西很常见：一天只提醒一次，不一条条发
      ...(drafts ? [notice(`publish:drafts:${aiManagerDayKey(deps.now())}`, `${drafts} 条发布草稿还缺东西`, `缺图片、账号、商品、标题或音乐。${GO}，进「视频发布」补上`, { tone: 'info' })] : []),
    ]
  }

  async function launches() {
    const jobs = (await deps.launches()).filter((job) => !job.paused)
    const look = jobs.flatMap((job) => job.items.filter((item) => item.stages.images?.status === 'waiting').map((item) =>
      notice(`launch:${job.id}:${item.id}:images:${item.brandItemId || ''}`, `上新「${item.productName || job.title}」图做好了，等你看图`, `${GO}，进「商品管理」看过再提交`)))
    return look.concat(jobs.flatMap((job) => job.items.filter((item) => item.stages.pick?.status === 'waiting').map((item) =>
      notice(`launch:${job.id}:${item.id}:pick:${item.pickUntil || 0}`, `上新「${item.productName || job.title}」等你挑图`, `${GO}，进「一键上新」挑图；到时间没挑就按默认的继续`))))
  }

  async function outreach() {
    const shops = new Map<string, OutreachTask>()
    for (const task of await deps.outreach()) if (task.status === 'verify' && !shops.has(task.shopId)) shops.set(task.shopId, task)
    if (!shops.size) return []
    const names = await deps.shopNames().catch(() => new Map<string, string>())
    // 一个店拖一次就行；没拖的话每天再提醒一次
    return [...shops.values()].map((task) => notice(`verify:creators:${task.shopId}:${task.id}:${aiManagerDayKey(deps.now())}`, `「${names.get(task.shopId) || '一家店'}」要你拖一下滑块`, `平台要验证，达人的邀约和私信都先停了。${GO}，进「达人管理 → 消息」，自己拖完再点「继续」`))
  }

  async function storeEdits() {
    const batches = new Map<string, StoreEdit[]>()
    for (const row of await deps.storeEdits()) {
      if (!recent(row.updatedAt) || !/滑块/.test(row.error || '')) continue
      const key = `${row.shopKey}:${row.batchId}`
      batches.set(key, [...(batches.get(key) || []), row])
    }
    return [...batches].map(([key]) => notice(`verify:storeEdits:${key}`, '改店铺商品时，平台要你拖一下滑块', `这一批没改完。${GO}，打开这个店的商家后台自己拖完，再到「商品管理」点「重试」`))
  }

  async function alerts() {
    const now = deps.now()
    return (await deps.alerts(now)).filter((alert) => alert.kind !== 'self_run' && !alert.acknowledgedAt && now - alert.at < DAY).map((alert) =>
      notice(`alert:${alert.id}`, alert.title, `${alert.detail ? `${alert.detail}\n` : ''}${GO}，进「AI 店长」查看`, { tone: alert.level === 'critical' ? 'danger' : 'warning', urgent: alert.level === 'critical' }))
  }

  return async (): Promise<Notice[]> => (await Promise.all([
    part('livePhotos', livePhotos, SLOW_MS),
    part('creative', creative, SLOW_MS),
    part('publish', publish, SLOW_MS),
    part('launches', launches),
    part('outreach', outreach),
    part('storeEdits', storeEdits),
    part('alerts', alerts),
  ])).flat()
}

export const collectNotices = createNoticeCollector()
