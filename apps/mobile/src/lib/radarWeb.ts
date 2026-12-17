import { SYNC_COLLECTIONS } from '@shared/cloud/sync'
import { normalizeHandle, parseRadarAccount, radarPlatformOf, type RadarPlatform } from '@shared/competitorRadar'
import {
  RADAR_MAX_COMPETITORS,
  RADAR_RECORD_ID,
  applyAccountRead,
  markAccountFailed,
  normalizeSyncRadar,
  pruneBreakouts,
  radarStateView,
  readAccountViaJustone,
  searchContent,
  trendTopics,
  type ContentSearchInput,
  type RadarJustone,
  type SyncRadar,
  type TrendTopicsInput,
} from '@shared/radarService'
import { cloud } from './session'
import { getRecord, requestSync, saveRecord } from './sync'

/**
 * 网页版竞品雷达（电脑不在线时）：账号列表和爆款读写云端那条同步记录，
 * 刷新、搜视频、看话题都走云端数据网关（按次扣点，24 小时内重复免费）。
 * 电脑在线时盯账号的操作仍交给电脑（它有 30 天作品基线），这里只做兜底。
 */

const justone: RadarJustone = (input) => cloud.justoneCall(input)

async function readState(fresh = false): Promise<SyncRadar> {
  if (fresh) await requestSync().catch(() => undefined)
  const record = await getRecord(SYNC_COLLECTIONS.competitorRadar, RADAR_RECORD_ID)
  return normalizeSyncRadar(record && !record.deleted ? (record.data as SyncRadar) : null)
}

async function writeState(state: SyncRadar) {
  // 比现有的新一点，电脑上线后按 changedAt 拉走
  state.changedAt = Math.max(Date.now(), state.changedAt + 1)
  await saveRecord<SyncRadar>(SYNC_COLLECTIONS.competitorRadar, RADAR_RECORD_ID, state)
  return radarStateView(state)
}

let refreshing: Promise<ReturnType<typeof radarStateView>> | null = null

export const radarWeb = {
  async state() {
    return radarStateView(await readState(true), Boolean(refreshing))
  },

  async add(input: { handle: string; note?: string; platform?: RadarPlatform; nickname?: string }) {
    const raw = String(input?.handle || '').trim()
    const platform: RadarPlatform = input?.platform || (/^(dy|xhs):/.test(raw) ? radarPlatformOf(raw) : 'tiktok')
    const handle = /^(dy|xhs):/.test(raw) ? raw : platform === 'tiktok' ? normalizeHandle(raw) : parseRadarAccount(platform, raw)
    if (!handle) {
      throw new Error(platform === 'tiktok'
        ? '请输入 TikTok 账号，例如 @shopname 或主页链接'
        : platform === 'douyin'
          ? '没认出抖音账号：请粘贴电脑浏览器里的主页链接（douyin.com/user/MS4w…）。v.douyin.com 短链要电脑端开着才能识别'
          : '没认出小红书账号：请粘贴主页链接（xiaohongshu.com/user/profile/…）')
    }
    const state = await readState(true)
    const nickname = String(input?.nickname || '').trim().slice(0, 40)
    const label = platform === 'tiktok' ? `@${handle}` : nickname || '这个账号'
    if (state.competitors.some((item) => item.handle === handle)) throw new Error(`${label} 已经在雷达里了`)
    if (state.competitors.length >= RADAR_MAX_COMPETITORS) throw new Error(`最多盯 ${RADAR_MAX_COMPETITORS} 个账号`)
    state.competitors.push({
      handle,
      ...(platform !== 'tiktok' ? { platform } : {}),
      ...(nickname ? { nickname } : {}),
      ...(input?.note?.trim() ? { note: input.note.trim().slice(0, 40) } : {}),
      addedAt: Date.now(),
    })
    return writeState(state)
  },

  async remove(handle: string) {
    const state = await readState(true)
    state.competitors = state.competitors.filter((item) => item.handle !== handle)
    state.breakouts = state.breakouts.filter((item) => item.handle !== handle)
    return writeState(state)
  },

  async dismiss(videoId: string) {
    const state = await readState(true)
    const item = state.breakouts.find((video) => video.id === videoId)
    if (item) item.dismissed = true
    return writeState(state)
  },

  /** 在服务器上把每个账号读一遍（每个账号约 ¥0.10，TikTok 账号第一次多查一次资料） */
  async refresh(handle?: string) {
    refreshing ||= (async () => {
      try {
        const state = await readState(true)
        const now = Date.now()
        for (const competitor of state.competitors.filter((item) => !handle || item.handle === handle)) {
          try {
            applyAccountRead(state, competitor.handle, await readAccountViaJustone(justone, competitor), now)
          } catch (error) {
            markAccountFailed(state, competitor.handle, error, now)
          }
        }
        if (!handle) state.lastRunAt = now
        pruneBreakouts(state, now)
        return await writeState(state)
      } finally {
        refreshing = null
      }
    })()
    return refreshing
  },

  search: (input: ContentSearchInput) => searchContent(justone, input || ({} as ContentSearchInput)),
  topics: (input: TrendTopicsInput) => trendTopics(justone, input || { source: 'tiktok' }),

  /** 数据费用条：账号合计（网页、电脑、手机一起算） */
  async dataUsage() {
    const account = await cloud.justoneUsage()
    return { ready: true, loggedIn: true, local: account, account }
  },
}
