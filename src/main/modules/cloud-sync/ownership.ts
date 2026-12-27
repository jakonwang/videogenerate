import { createHash } from 'node:crypto'
import type { AiManagerState } from '../../../shared/aiManager'
import type { AiManagerAlarmConfig } from '../../../shared/cloud/aiManagerSync'
import type { BusinessSources } from './businessBridge'
import type { GmvService } from './gmvBridge'
import { isForeign, unsettled, type TenantState } from './tenantState'

/**
 * 这台电脑登录过别的店主时，摘要、公式、选品哪些算现在这个店主的。
 * 看是什么时候建的：别人登录那段时间建的不传；看不出是谁的也不传。只登录过一个店主的不走这里。
 */
export const shared = (state: TenantState) => Boolean(state.foreign?.length)
const owns = (state: TenantState, at: unknown) => Number(at) > 0 && !isForeign(state, Number(at))
/** 从 since 到现在，有没有别的店主登录过 */
const mixedSince = (state: TenantState, since: number) => (state.foreign ?? []).some(([, to]) => to >= since)

const DAY = 86_400_000
type Dated = { createdAt?: number; updatedAt?: number }

/** 店铺是谁的：看是哪个账号登录时加进来的 */
type Origins = NonNullable<BusinessSources['origins']>
const ownShops = async (state: TenantState, origins: Origins | undefined) => {
  const all = await origins?.().catch(() => null)
  if (!all) return null
  const mine = new Set(all.filter((shop) => owns(state, shop.createdAt)).map((shop) => shop.id))
  return { mine, all: mine.size === all.length }
}

/** 经营摘要：店铺、创意室按条留自己的；达人是几个店合起来的，要全是自己的店才传 */
export function ownBusiness(state: TenantState, sources: BusinessSources, now = Date.now()): BusinessSources {
  if (!shared(state)) return sources
  const shops = ownShops(state, sources.origins)
  const none = () => { throw new Error('看不出是不是这个账号的') }
  return {
    insights: sources.insights && (async () => {
      const insights = await sources.insights!()
      return mixedSince(state, now - (insights.rangeDays + 1) * DAY) ? none() : insights
    }),
    creators: sources.creators && (async () => ((await shops)?.all ? await sources.creators!() : none())),
    creative: sources.creative && (async () => (await sources.creative!()).filter((task) => owns(state, task.createdAt))),
    shops: sources.shops && (async () => {
      const own = await shops
      const all = await sources.shops!()
      return own ? { ...all, shops: all.shops.filter((shop) => own.mine.has(shop.shopKey)) } : none()
    }),
  }
}

/** 投放：连的 TikTok 账号全是这个账号自己授权的才传 */
export function ownsAds(state: TenantState, dashboard: Awaited<ReturnType<GmvService['getDashboard']>>) {
  if (!shared(state)) return true
  const connections = dashboard.connections ?? []
  return connections.length > 0 && connections.every((item) => owns(state, item.createdAt))
}

/** 店长摘要：带日期的按条留自己的；算出来的数要看店是不是都是自己的、这几天有没有别人用过 */
export async function ownAiManager(state: TenantState, manager: AiManagerState, origins: Origins | undefined, now = Date.now()): Promise<AiManagerState | null> {
  if (!shared(state)) return manager
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  // 今天的数里混着别人的，或者店不全是自己的：整份先不传
  if (mixedSince(state, midnight) || !(await ownShops(state, origins))?.all) return null
  const at = <T extends { at: number }>(items: T[]) => items.filter((item) => owns(state, item.at))
  const created = <T extends Dated>(items: T[]) => items.filter((item) => owns(state, item.createdAt))
  const own: AiManagerState = {
    ...manager,
    pending: created(manager.pending), recentDecided: created(manager.recentDecided),
    actions: at(manager.actions), alerts: at(manager.alerts), checksToday: at(manager.checksToday), chat: at(manager.chat),
    runsToday: manager.runsToday.filter((run) => owns(state, run.startedAt)),
    latestRun: manager.latestRun && owns(state, manager.latestRun.startedAt) ? manager.latestRun : null,
    latestReview: manager.latestReview && owns(state, manager.latestReview.at) ? manager.latestReview : null,
    ...(manager.claudeWork ? { claudeWork: at(manager.claudeWork) } : {}),
  }
  if (mixedSince(state, now - 8 * DAY)) {
    Object.assign(own, { insights: undefined, creators: undefined, autoPublish: undefined, production: undefined, topFixes: undefined, digest: undefined, profitReview: undefined, lessons: [], delegationTips: [] })
  }
  return own
}

/** 提醒用的飞书机器人没有日期：换人时已经在那里的不算他的，之后改过才算 */
export type AlarmMark = { print: string; own: boolean }
export function ownAlarm(state: TenantState & { alarm?: AlarmMark }, alarm: AiManagerAlarmConfig | undefined): AiManagerAlarmConfig | undefined {
  const print = alarm ? createHash('sha256').update(`${alarm.webhookUrl}\n${alarm.secret}`).digest('hex') : ''
  const last = state.alarm
  // 刚换过来：和自己上次用的一样才算；没换过、之后才改的都算
  const own = !shared(state) || (last?.print === print ? last.own : Boolean(last) && !unsettled(state, 'alarm'))
  if (last?.print !== print || last.own !== own) state.alarm = { print, own }
  return own ? alarm : undefined
}

export const ownItems = <T>(state: TenantState, items: T[], at: (item: T) => unknown): T[] => (shared(state) ? items.filter((item) => owns(state, at(item))) : items)
