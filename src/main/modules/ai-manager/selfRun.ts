/**
 * 软件长期自己跑：没人看着时出了什么事，记下来、说明白。
 * - 每 5 分钟记一次「还开着」，顺手记下接着要发的几条：下次发现断了一截，就知道错过了哪些发布。
 * - 断网、授权过期、达人后台掉登录、硬盘快满、软件反复出错，合成「要你处理的」，一件事一条。
 * - 每天查一次哪类文件占多少、能清多少（只看不删）；体检结果写给 Claude 值班看（claude-desk/health.json）。
 */
import { readdir, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { aiManagerDayKey, type AiManagerAction, type AiManagerAlert, type AiManagerDigestLine, type AiManagerState } from '../../../shared/aiManager'
import { plainProblem } from '../../../shared/managerProblem'
import type { StorageCategoryId } from '../../../shared/storageManagement'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { createJsonStore } from '../content-hub/stores'
import type { Brake } from './brakes'
import { toolLabel } from './watch'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const GB = 1024 ** 3
const BEAT_MS = 5 * MINUTE
/** 断了这么久才算没开；短一点的多半是重启、更新 */
const GAP_MS = 20 * MINUTE
/** 断网这么久才说 */
const OFFLINE_MS = 10 * MINUTE
const KEEP_MS = 7 * DAY
/** 开机头 10 分钟先忙正事，再去数文件 */
const SCAN_AFTER_MS = 10 * MINUTE
/** 低于这个数，每天出片就停（dailyProduction.ts 的 MIN_FREE_BYTES） */
export const DISK_STOP_GB = 5
export const DISK_WARN_GB = 15
const ADS_ROUTE = '/plugins/tiktok-gmv-max-optimizer'
const CREATORS_ROUTE = '/plugins/tiktok-creator-hub'
const STORAGE_ROUTE = '/settings?section=storage-management'

type Gap = { from: number; to: number; missed: string[] }
type Usage = { name: string; bytes: number }
type StorageReport = { day: string; at: number; usage: Usage[]; canClean: Usage[] }
type Db = {
  schemaVersion: 1
  /** 最近一次「还开着」 */
  seenAt: number
  startedAt: number
  /** 接着要发、还没提交的 */
  due: Array<{ title: string; at: number }>
  gaps: Gap[]
  offlineSince: number
  offlines: Array<{ from: number; to: number }>
  restarts: Array<{ at: number; hang: boolean }>
  gaveUp: { at: number; why: 'hang' | 'exit' | 'unsure' } | null
  storage: StorageReport | null
}
const list = <T>(value: unknown): T[] => (Array.isArray(value) ? value : [])
const store = createJsonStore<Db>('ai-manager-self-run.json', () => ({ schemaVersion: 1, seenAt: 0, startedAt: 0, due: [], gaps: [], offlineSince: 0, offlines: [], restarts: [], gaveUp: null, storage: null }), (db) => ({
  schemaVersion: 1, seenAt: Number(db?.seenAt) || 0, startedAt: Number(db?.startedAt) || 0, due: list(db?.due), gaps: list(db?.gaps),
  offlineSince: Number(db?.offlineSince) || 0, offlines: list(db?.offlines), restarts: list(db?.restarts), gaveUp: db?.gaveUp || null, storage: db?.storage || null,
}))

/** 目录 → 是什么；没列的并进「其他」 */
const FOLDERS: Record<string, string> = {
  'plugin-live-photo': '图生视频', 'viral-clone': '爆款复刻（老做法）', 'viral-shoot': '爆款复刻', 'story-video': '剧情创意', 'tiktok-creative-studio': 'TikTok 创意室', 'muse-creative-studio': 'Muse 创意室',
  'managed-assets': '商品和素材原图', 'product-library': '商品和素材原图', 'product-image-materials': '商品图', 'brand-templates': '品牌模板', 'batch-subtitle': '批量字幕', 'batch-subtitle-preview': '字幕预览',
  'asset-library': '素材库', 'mix-pool': '混剪', 'video-parser-download': '下载的参考视频', db: '软件的数据', cache: '缓存', tmp: '临时文件', exports: '导出的成片',
}
const SAFE: Array<[StorageCategoryId, string]> = [['safe_cache', '缓存'], ['temporary_files', '临时文件'], ['preview_files', '字幕预览'], ['diagnostic_logs', '旧日志']]

type Deps = {
  now: () => number
  online: () => Promise<boolean>
  notes: () => Promise<{ restarts: number[]; hang: { at: number } | null; gaveUp: Db['gaveUp'] }>
  opensAtLogin: () => Promise<boolean | null>
  /** 排好了、还没提交的发布 */
  due: () => Promise<Db['due']>
  freeBytes: () => Promise<number | null>
  storage: () => Promise<Omit<StorageReport, 'day' | 'at'>>
  adLogin: () => Promise<{ state: string; lastOkAt?: number }>
  dir: () => string
}

/** 按最上面一层目录算大小；慢慢数，不占着软件 */
export async function folderUsage(root: string): Promise<Usage[]> {
  const totals = new Map<string, number>()
  for (const top of await readdir(root, { withFileTypes: true })) {
    if (!top.isDirectory()) continue
    let bytes = 0
    const waiting = [join(root, top.name)]
    while (waiting.length) {
      const folder = waiting.pop()!
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const path = join(folder, entry.name)
        if (entry.isDirectory()) waiting.push(path)
        else if (entry.isFile()) bytes += (await stat(path).catch(() => null))?.size || 0
      }
    }
    const name = FOLDERS[top.name] || '其他'
    totals.set(name, (totals.get(name) || 0) + bytes)
  }
  return [...totals].map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes)
}

const defaultDeps: Deps = {
  now: () => Date.now(),
  online: async () => (await import('electron')).net.isOnline(),
  notes: async () => (await import('../../lib/alwaysOn')).takeRestartNotes(),
  opensAtLogin: async () => (await import('../../lib/alwaysOn')).opensAtLogin(),
  due: async () => list<{ status?: string; title?: string; scheduleAt?: string }>((await readJsonFile<{ posts?: unknown }>(join(getAppPaths().dbDir, 'ai-manager-publish.json'), {})).posts)
    .flatMap((post) => (post.status === 'scheduled' && Date.parse(post.scheduleAt || '') ? [{ title: String(post.title || '').slice(0, 60), at: Date.parse(post.scheduleAt!) }] : [])),
  freeBytes: async () => {
    const disk = await statfs(getAppPaths().dataDir)
    return disk.bavail * disk.bsize
  },
  storage: async () => {
    const { storageManagementService } = await import('../storage-management/service')
    const canClean: Usage[] = []
    for (const [categoryId, name] of SAFE) canClean.push({ name, bytes: (await storageManagementService.getCategory({ categoryId })).sizeBytes })
    return { usage: await folderUsage(getAppPaths().dataDir), canClean }
  },
  adLogin: async () => {
    const rows = (await import('../tiktok-gmv-max/sqlite')).gmvMaxRepo.listConnections()
    const live = rows.find((item) => item.state === 'connected') || rows[0]
    return { state: live?.state || 'none', lastOkAt: live?.lastConnectedAt }
  },
  dir: () => join(getAppPaths().dataDir, 'claude-desk'),
}
let deps = defaultDeps
export function setSelfRunTestDependencies(next: Partial<Deps>) { deps = { ...defaultDeps, ...next }; store.resetCache() }

/* ------------------------------------------------------------------ 要你处理的 */

export type SelfRunNeed = { key: 'selfAuth' | 'selfStores' | 'selfLogin' | 'selfOffline' | 'selfDiskStop' | 'selfDiskLow' | 'selfMissed' | 'selfGaveUp' | 'selfNotReopened'; level: 'critical' | 'warning'; title: string; detail: string; values: Record<string, string | number>; route?: string }

const clock = (at: number) => { const d = new Date(at); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }
const gb = (bytes: number) => Number((bytes / GB).toFixed(1))
const sum = (rows: Usage[]) => rows.reduce((total, item) => total + item.bytes, 0)

export function selfRunNeeds(input: { now: number; db: Pick<Db, 'gaps' | 'offlineSince' | 'gaveUp' | 'storage'>; freeBytes: number | null; adIssue?: AiManagerState['stats']['adIssue']; dataThrough?: string; expiredShops: string[] }): SelfRunNeed[] {
  const { now, db } = input
  const out: SelfRunNeed[] = []
  // 断着网时授权、登录都查不准，先只说断网
  if (db.offlineSince && now - db.offlineSince >= OFFLINE_MS) {
    const since = clock(db.offlineSince)
    out.push({ key: 'selfOffline', level: 'critical', title: '电脑断网了', detail: `从 ${since} 开始连不上网，发布、同步、回消息都停着。连上后自动接着做。`, values: { since } })
  }
  if (input.adIssue?.kind === 'auth_expired') out.push({ key: 'selfAuth', level: 'critical', title: 'TikTok 投放授权过期了', detail: `投放数据停在 ${input.dataThrough || '—'}，重新授权后自动接着同步。`, values: { day: input.dataThrough || '—' }, route: ADS_ROUTE })
  if (input.adIssue?.kind === 'missing_stores') {
    const shops = (input.adIssue.stores || []).slice(0, 4).join('、')
    out.push({ key: 'selfStores', level: 'critical', title: `${input.adIssue.stores?.length || 0} 个店没在投放授权里`, detail: `${shops}：重新授权，把这些店也勾上。`, values: { shops }, route: ADS_ROUTE })
  }
  if (input.expiredShops.length) {
    const shops = input.expiredShops.slice(0, 4).join('、')
    out.push({ key: 'selfLogin', level: 'critical', title: '达人后台登录过期了', detail: `${shops}：重新登录前，这些店的样品、邀约、消息都停着。`, values: { shops }, route: CREATORS_ROUTE })
  }
  if (input.freeBytes !== null && input.freeBytes < DISK_WARN_GB * GB) {
    const stop = input.freeBytes < DISK_STOP_GB * GB
    const left = gb(input.freeBytes)
    const canClean = db.storage ? gb(sum(db.storage.canClean)) : 0
    out.push({
      key: stop ? 'selfDiskStop' : 'selfDiskLow', level: stop ? 'critical' : 'warning', title: `硬盘只剩 ${left} GB`,
      detail: `${stop ? '自动出片先停了' : `少于 ${DISK_STOP_GB} GB 会停止自动出片`}。缓存和临时文件能清 ${canClean} GB；成片和原图不会自动删，要你自己挑。`,
      values: { left, canClean, stop: DISK_STOP_GB }, route: STORAGE_ROUTE,
    })
  }
  const missed = db.gaps.filter((gap) => gap.missed.length && now - gap.to < DAY)
  if (missed.length) {
    const count = missed.reduce((total, gap) => total + gap.missed.length, 0)
    const from = clock(missed[0]!.from)
    const to = clock(missed.at(-1)!.to)
    out.push({ key: 'selfMissed', level: 'warning', title: `软件没开，错过了 ${count} 条发布`, detail: `${from} 到 ${to} 软件没开或电脑睡着了。会自动改到后面的时间发，不用重发。`, values: { from, to, count }, route: '/publish' })
  }
  if (db.gaveUp && now - db.gaveUp.at < DAY) {
    const at = clock(db.gaveUp.at)
    if (db.gaveUp.why === 'unsure') out.push({ key: 'selfNotReopened', level: 'warning', title: '软件没能自动重开', detail: `${at} 软件出了问题，但查不清能不能安全重开，就没动。现在能正常用就不用管。`, values: { at } })
    else out.push({ key: 'selfGaveUp', level: 'critical', title: '软件反复出错，停止了自动重开', detail: `${at} 前一小时里已经自动重开过 2 次，又${db.gaveUp.why === 'hang' ? '卡住' : '意外退出'}了。先重启一次电脑，再出现就找技术看。`, values: { at } })
  }
  return out
}

/** 放进总览「要你处理的」：每件一条，刹车、停工里说的是同一件事就不再说 */
export function needsForDigest(needs: SelfRunNeed[], brakes: Brake[]): { needs: AiManagerDigestLine[]; brakes: Brake[]; diskStopped: boolean } {
  const auth = needs.some((item) => item.key === 'selfAuth' || item.key === 'selfStores')
  return {
    needs: needs.map((item) => ({ key: item.key, values: item.values, ...(item.route ? { links: [{ text: '', route: item.route }] } : {}) })),
    brakes: auth ? brakes.filter((item) => item.key !== 'ads_auth' && item.key !== 'ads_stale') : brakes,
    diskStopped: needs.some((item) => item.key === 'selfDiskStop'),
  }
}

/** 电脑通知、飞书：同一件事一天一次；投放授权巡检里已经有了 */
export function needsForAlerts(needs: SelfRunNeed[], now: number): Array<Omit<AiManagerAlert, 'id' | 'at'>> {
  return needs.filter((item) => item.key !== 'selfAuth' && item.key !== 'selfStores')
    .map((item) => ({ key: `${item.key}:${aiManagerDayKey(now)}`, kind: 'self_run' as const, level: item.level, title: item.title, detail: item.detail, route: item.route }))
}

/* ------------------------------------------------------------------ 每日体检 */

/** 20261223、20261223195600 是日期时间，不是编号 */
const COMPACT_DATE = /^20\d\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(([01]\d|2[0-3])[0-5]\d([0-5]\d)?)?$/
/** 报错原文里可能带链接、账号、密钥、电话、订单号：长串一律盖掉 */
const clean = (value: string) => plainProblem(value).replace(/https?:\/\/\S+/g, '（链接）').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '（邮箱）').replace(/@[\p{L}\p{N}_.-]+/gu, '@某账号').replace(/[A-Za-z0-9_\-+/=]{20,}/g, '***')
  .replace(/(?:\+\d|(?<!\d)0)\d*(?:[\s.-]\d{2,4}){2,}(?!\d)/g, (text) => (text.replace(/\D/g, '').length >= 9 ? '***' : text))
  .replace(/\d{8,}/g, (text) => (COMPACT_DATE.test(text) ? text : '***')).slice(0, 160)
const time = (at?: number) => (at ? new Date(at).toLocaleString('sv-SE') : null)

function failures(actions: AiManagerAction[], now: number) {
  const groups = new Map<string, { what: string; why: string; count: number }>()
  for (const item of actions) {
    if (item.status !== 'failed' || item.by === 'blocked' || item.at < now - DAY) continue
    const why = clean(item.result || '没说原因')
    const what = item.key?.startsWith('production:') ? '每天出片' : toolLabel(item.tool)
    const row = groups.get(`${what}|${why}`) || { what, why, count: 0 }
    row.count += 1
    groups.set(`${what}|${why}`, row)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 15)
}

export function buildHealth(input: { now: number; db: Db; state: Pick<AiManagerState, 'settings' | 'stats' | 'creators' | 'autoPublish' | 'brakes'>; actions: AiManagerAction[]; adSync?: { at: number; status: string; error?: string; fails: number } | null; needs: SelfRunNeed[]; freeBytes: number | null; opensAtLogin: boolean | null; adLogin: { state: string; lastOkAt?: number } }) {
  const { now, db, state, needs } = input
  const { settings, stats } = state
  const through = stats.dataThrough
  const posts = (state.autoPublish?.posts || []).filter((item) => !item.daily)
  const count = (status: string) => posts.filter((item) => item.status === status).length
  const size = (rows: Usage[]) => rows.filter((item) => item.bytes > 0.05 * GB).map((item) => ({ name: item.name, gb: gb(item.bytes) }))
  return {
    day: aiManagerDayKey(now),
    checkedAt: time(now),
    level: needs.some((item) => item.level === 'critical') ? 'bad' : needs.length || input.opensAtLogin === false ? 'attention' : 'ok',
    needsUser: needs.map((item) => `${item.title}：${item.detail}`),
    data: {
      ads: { through: through || null, daysBehind: through ? Math.max(0, Math.round((Date.parse(aiManagerDayKey(now)) - Date.parse(through)) / DAY) - 1) : null, lastSync: time(input.adSync?.at), lastSyncOk: input.adSync ? input.adSync.status === 'done' : null, failsInARow: input.adSync?.fails || 0, error: input.adSync?.error ? clean(input.adSync.error) : undefined },
      creatorShops: (state.creators?.shops || []).map((shop) => ({ shop: shop.shopName, state: shop.sync.state, lastSync: time(shop.sync.at) })),
    },
    // 投放授权会自动续，达人后台平台不说什么时候到期：只能说现在行不行、上次什么时候是好的
    logins: { ads: { state: input.adLogin.state, lastOk: time(input.adLogin.lastOkAt), expires: '会自动续期，平台没给最后期限' }, creatorBackend: { expiredShops: (state.creators?.shops || []).filter((shop) => shop.sync.state === 'expired').map((shop) => shop.shopName), expires: '平台不告诉到期时间' } },
    switches: {
      manager: settings.enabled, mode: settings.mode, areas: settings.areas, permissions: settings.permissions, hourlyCheck: settings.hourly, syncAds: settings.syncAds, syncCreators: settings.creators.autoSync,
      autoPublish: settings.autoPublish.mode, dailyVideos: settings.production.enabled ? settings.production.perDay : 0, claudeDesk: settings.claudeDesk, claudeDirect: settings.claudeDirect,
      alwaysOn: settings.alwaysOn, opensAtLogin: input.opensAtLogin,
    },
    brakes: (state.brakes || []).map((item) => item.reason),
    failedLast24h: failures(input.actions, now),
    posts: { waitingToSend: count('scheduled'), blocked: count('blocked'), failed: count('failed') },
    disk: {
      freeGb: input.freeBytes === null ? null : gb(input.freeBytes), warnBelowGb: DISK_WARN_GB, stopBelowGb: DISK_STOP_GB,
      scannedAt: time(db.storage?.at), usage: size(db.storage?.usage || []), canClean: size(db.storage?.canClean || []), canCleanGb: db.storage ? gb(sum(db.storage.canClean)) : null,
    },
    app: {
      startedAt: time(db.startedAt), restartsLast7Days: db.restarts.map((item) => ({ at: time(item.at), why: item.hang ? '卡死' : '意外退出' })),
      notRunningLast7Days: db.gaps.map((gap) => ({ from: time(gap.from), to: time(gap.to), missedPosts: gap.missed.length })), offlineLast7Days: db.offlines.map((item) => ({ from: time(item.from), to: time(item.to) })),
    },
  }
}

/* ------------------------------------------------------------------ 跑起来 */

let timer: NodeJS.Timeout | null = null
let scanning = false
const expiredShopsOf = (creators: AiManagerState['creators']) => (creators?.shops || []).filter((shop) => shop.sync.state === 'expired').map((shop) => shop.shopName)

export const selfRun = {
  /** 软件一打开就调一次，要赶在发布重新排期之前：先认出错过了哪些 */
  async start() {
    const now = deps.now()
    const notes = await deps.notes().catch(() => ({ restarts: [], hang: null, gaveUp: null }))
    await store.mutate((db) => {
      const known = new Set(db.restarts.map((item) => item.at))
      for (const at of notes.restarts) if (!known.has(at)) db.restarts.push({ at, hang: Boolean(notes.hang && at >= notes.hang.at && at - notes.hang.at < 5 * MINUTE) })
      if (notes.gaveUp) db.gaveUp = notes.gaveUp
      db.startedAt = now
      db.offlineSince = 0
    })
    await this.beat()
    timer ||= setInterval(() => void this.beat().catch((error) => console.warn('[self-run] beat failed', (error as Error)?.message || error)), BEAT_MS)
  },
  stop() {
    if (timer) clearInterval(timer)
    timer = null
  },

  /** 还开着；和上次隔太久，中间就是没开或睡着了 */
  async beat() {
    const now = deps.now()
    const [due, online] = await Promise.all([deps.due().catch(() => null), deps.online().catch(() => true)])
    await store.mutate((db) => {
      if (db.seenAt && now - db.seenAt >= GAP_MS) db.gaps.push({ from: db.seenAt, to: now, missed: db.due.filter((item) => item.at > db.seenAt && item.at <= now).map((item) => item.title) })
      if (!online) db.offlineSince ||= now
      else if (db.offlineSince) {
        if (now - db.offlineSince >= OFFLINE_MS) db.offlines.push({ from: db.offlineSince, to: now })
        db.offlineSince = 0
      }
      db.gaps = db.gaps.filter((item) => now - item.to < KEEP_MS)
      db.offlines = db.offlines.filter((item) => now - item.to < KEEP_MS)
      db.restarts = db.restarts.filter((item) => now - item.at < KEEP_MS)
      if (due) db.due = due.filter((item) => item.at > now).slice(0, 200)
      db.seenAt = now
    })
  },

  async needs(input: Pick<AiManagerState, 'stats' | 'creators'>, now = deps.now()): Promise<SelfRunNeed[]> {
    const [db, freeBytes] = await Promise.all([store.read(), deps.freeBytes().catch(() => null)])
    return selfRunNeeds({ now, db, freeBytes, adIssue: input.stats.adIssue, dataThrough: input.stats.dataThrough, expiredShops: expiredShopsOf(input.creators) })
  },

  /** 一天数一次文件，只看不删 */
  async scanStorage() {
    const now = deps.now()
    const db = await store.read()
    if (scanning || db.storage?.day === aiManagerDayKey(now) || now - db.startedAt < SCAN_AFTER_MS) return false
    scanning = true
    try {
      const found = await deps.storage()
      await store.mutate((saved) => { saved.storage = { day: aiManagerDayKey(now), at: now, ...found } })
      return true
    } finally {
      scanning = false
    }
  },

  /** 给 Claude 值班看的体检；没打开 Claude 值班就不写 */
  async writeHealth(state: AiManagerState, extra: { actions: AiManagerAction[]; adSync?: Parameters<typeof buildHealth>[0]['adSync'] }) {
    if (!state.settings.claudeDesk) return false
    await this.scanStorage().catch((error) => console.warn('[self-run] storage scan failed', (error as Error)?.message || error))
    const now = deps.now()
    const [db, freeBytes, opensAtLogin, adLogin, needs] = await Promise.all([
      store.read(), deps.freeBytes().catch(() => null), deps.opensAtLogin().catch(() => null), deps.adLogin().catch(() => ({ state: '没读到' })), this.needs(state, now),
    ])
    await writeJsonFile(join(deps.dir(), 'health.json'), buildHealth({ now, db, state, needs, freeBytes, opensAtLogin, adLogin, ...extra }))
    return true
  },
}

