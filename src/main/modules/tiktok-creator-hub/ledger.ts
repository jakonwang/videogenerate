// 第五期：达人一本账、智能名单、阶段看板、升降级规则、授权码（Spark Code）。
// 都是本地算的，不往平台写东西；要授权码 / 催视频等发私信走已有的私信任务（发之前用户自己确认）。
import { randomUUID } from 'node:crypto'
import type { CreatorHubCreatorProfile, CreatorHubCrmRow } from '../../../shared/creatorHub'
import type { CreatorHubList } from '../../../shared/creatorHubFind'
import {
  buildLedger,
  cleanLevelRules,
  findSparkCode,
  inSmartList,
  LEDGER_SMART_LISTS,
  levelChanges,
  matchFilter,
  previewRules,
  worthAds,
  type LedgerDetail,
  type LedgerFilter,
  type LedgerLevel,
  type LedgerMark,
  type LedgerRow,
  type LedgerSmartList,
  type LevelRules,
  type SparkRecord,
} from '../../../shared/creatorLedger'
import { creatorHubRepo } from './repo'

const DAY = 86_400_000
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)

export type LedgerListInfo = { id: string; name: string; count: number; added: number; filter?: LedgerFilter; manual?: boolean }
export type LedgerPage = {
  rows: LedgerRow[]
  /** 自动名单：每个名单今天新进来的人数 */
  smart: Array<{ id: LedgerSmartList; count: number; added: number }>
  /** 我的名单：手动加人的（达人库名单）+ 按条件建的 */
  lists: LedgerListInfo[]
  /** 手动名单里的人（key） */
  members: Record<string, string[]>
  rules: LevelRules
  /** 原来的达人分等级（预览规则用） */
  tiers: Record<string, CreatorHubCrmRow['tier']>
  updatedAt: number
}

type Snap = { day: string; lists: Record<string, string[]>; prev?: Record<string, string[]> }

let crmLoader: ((shopId?: string) => CreatorHubCrmRow[]) | null = null
let marksLoader: ((shopId?: string) => Promise<Record<string, { invitedAt?: number; messagedAt?: number }>>) | null = null
let repliedLoader: ((shopId?: string) => Promise<Set<string>>) | null = null
export function setLedgerLoaders(input: { crm: typeof crmLoader; marks: typeof marksLoader; replied: typeof repliedLoader }) {
  crmLoader = input.crm
  marksLoader = input.marks
  repliedLoader = input.replied
}

const rulesKey = (shopId: string) => `levelRules:${shopId}`
const snapKey = (shopId: string) => `ledgerSnap:${shopId || 'all'}`
const SPARK_KEY = 'sparkCodes'

function localMarks(profiles: CreatorHubCreatorProfile[]): Record<string, LedgerMark> {
  return Object.fromEntries(profiles.map((p) => [p.id, { level: p.level, levelPrev: p.levelPrev, levelAt: p.levelAt, levelManual: p.levelManual, repeat: p.repeat, repeatAt: p.repeatAt, repeatBy: p.repeatBy, blocked: p.blocked, tags: p.tags }]))
}

function profileOf(profiles: Map<string, CreatorHubCreatorProfile>, row: { key: string; shopId: string; creatorId: string }): CreatorHubCreatorProfile {
  return profiles.get(row.key) || { id: row.key, shopId: row.shopId, creatorId: row.creatorId, tags: [], blocked: false, updatedAt: Date.now() }
}

async function computeShop(shopId: string, now: number, rulesOverride?: LevelRules) {
  const settings = creatorHubRepo.getSettings()
  // 订单和达人库最大：先分段读完，再一次读其余的，免得读到一半别处改了对不上
  const orders = await creatorHubRepo.readOrders(shopId, now - Math.max(settings.orderWindowDays, 30) * DAY)
  const pool = await creatorHubRepo.readPool(shopId)
  await breathe()
  const crm = crmLoader ? crmLoader(shopId) : []
  await breathe()
  const profiles = creatorHubRepo.listProfiles(shopId)
  const rules = rulesOverride || ledgerService.rules(shopId)
  const built = buildLedger({
    crm,
    samples: creatorHubRepo.listSamples(shopId),
    orders,
    costs: creatorHubRepo.listCosts(shopId),
    videos: creatorHubRepo.listVideos(shopId),
    marks: marksLoader ? await marksLoader(shopId) : {},
    local: localMarks(profiles),
    replied: repliedLoader ? await repliedLoader(shopId) : new Set(),
    extra: pool.filter((row) => row.starred || row.lists?.length).map((row) => ({ key: row.id, shopId: row.shopId, creatorId: row.creatorId, handle: row.handle, nickname: row.nickname, avatar: row.avatar, followers: row.followers })),
    settings,
    rules,
    now,
  })
  return { built, crm, pool, profiles }
}

/** 一个店或全部店（全部店时每个店用自己的规则，免得两种看法下等级来回变） */
async function compute(shopId: string | undefined, now: number, rulesOverride?: LevelRules) {
  const ids = shopId ? [shopId] : creatorHubRepo.listShops().map((shop) => shop.id)
  const parts = await Promise.all(ids.map((id) => computeShop(id, now, rulesOverride)))
  return {
    rows: parts.flatMap((part) => part.built.rows).sort((a, b) => b.net - a.net || b.gmv - a.gmv),
    detail: (key: string) => parts.map((part) => part.built.detail(key)).find(Boolean),
    crm: parts.flatMap((part) => part.crm),
    pool: parts.flatMap((part) => part.pool),
    profiles: parts.flatMap((part) => part.profiles),
    rules: rulesOverride || ledgerService.rules(shopId || ''),
  }
}

/** 规则算出的等级变了、或者规则把人放进复投名单：记到达人资料上（谁升谁降、什么时候） */
function persistLevels(rows: LedgerRow[], profiles: CreatorHubCreatorProfile[], now: number, before: CreatorHubCreatorProfile[]) {
  // 算的时候在名单里、现在不在：是你刚移出的，别又放回去
  const removed = new Set(before.filter((p) => p.repeat).map((p) => p.id))
  const byId = new Map(profiles.map((p) => [p.id, p]))
  const stored = localMarks(profiles)
  const changed = new Map(levelChanges(rows, stored).map((change) => [change.key, change]))
  for (const row of rows) {
    const current = byId.get(row.key)
    const change = changed.get(row.key)
    const needLevel = !row.levelManual && (change || (!current?.level && row.stage !== 'todo'))
    const needRepeat = row.repeat && !current?.repeat && !removed.has(row.key)
    if (!needLevel && !needRepeat) continue
    const next = { ...profileOf(byId, row), updatedAt: now }
    if (needLevel) {
      next.level = row.level
      if (change) { next.levelPrev = change.from; next.levelAt = now; row.levelPrev = change.from; row.levelAt = now }
    }
    if (needRepeat) { next.repeat = true; next.repeatAt = now; next.repeatBy = 'rule' }
    creatorHubRepo.saveProfile(next)
  }
}

/** 名单快照：每天第一次打开时把昨天的名单存下来，算「今天新进来几个」 */
function snapshot(shopId: string | undefined, lists: Record<string, string[]>, now: number) {
  const today = dayOf(now)
  const saved = creatorHubRepo.getKv<Snap>(snapKey(shopId || ''))
  let snap: Snap
  if (!saved) snap = { day: today, lists }
  else if (saved.day !== today) snap = { day: today, lists, prev: saved.lists }
  else snap = { ...saved, lists }
  creatorHubRepo.setKv(snapKey(shopId || ''), snap)
  return (id: string) => {
    if (!snap.prev?.[id]) return 0
    const before = new Set(snap.prev[id])
    return (lists[id] || []).filter((key) => !before.has(key)).length
  }
}

const filterLists = () => creatorHubRepo.listLists() as Array<CreatorHubList & { filter?: LedgerFilter }>

export const ledgerService = {
  rules(shopId: string): LevelRules {
    return cleanLevelRules(creatorHubRepo.getKv<LevelRules>(rulesKey(shopId)) || creatorHubRepo.getKv<LevelRules>(rulesKey('')))
  },
  saveRules(payload: { shopId: string; rules: Partial<LevelRules> }) {
    const rules = cleanLevelRules(payload.rules)
    creatorHubRepo.setKv(rulesKey(payload.shopId || ''), rules)
    return rules
  },

  async list(shopId?: string): Promise<LedgerPage> {
    const now = Date.now()
    const { rows, crm, pool, profiles, rules } = await compute(shopId, now)
    // 算的过程会让出：存之前重新读一遍资料，不盖掉你刚改的
    persistLevels(rows, creatorHubRepo.listProfiles(shopId), now, profiles)
    const members: Record<string, string[]> = {}
    for (const row of pool) for (const id of row.lists || []) (members[id] ||= []).push(row.id)
    const keys: Record<string, string[]> = {}
    for (const id of LEDGER_SMART_LISTS) keys[id] = rows.filter((row) => inSmartList(row, id)).map((row) => row.key)
    const lists: LedgerListInfo[] = filterLists().map((list) => {
      const filter = list.filter
      const ids = filter ? rows.filter((row) => !row.blocked && matchFilter(row, filter)).map((row) => row.key) : members[list.id] || []
      keys[list.id] = ids
      return { id: list.id, name: list.name, count: ids.length, added: 0, filter, manual: !filter }
    })
    const added = snapshot(shopId, keys, now)
    for (const list of lists) list.added = added(list.id)
    return {
      rows,
      smart: LEDGER_SMART_LISTS.map((id) => ({ id, count: keys[id].length, added: added(id) })),
      lists,
      members,
      rules,
      tiers: Object.fromEntries(crm.map((row) => [row.key, row.tier])),
      updatedAt: now,
    }
  },

  /** 别的模块要用（邀约效果）：只算不写 */
  async rowsFor(shopId?: string): Promise<LedgerRow[]> {
    return (await compute(shopId, Date.now())).rows
  },

  async detail(payload: { shopId?: string; key: string }): Promise<LedgerDetail | null> {
    const { detail } = await compute(payload.shopId || payload.key.split(':')[0], Date.now())
    return detail(payload.key) || null
  },

  async previewRules(payload: { shopId?: string; rules: Partial<LevelRules> }) {
    const now = Date.now()
    const { rows, crm } = await compute(payload.shopId, now)
    const result = previewRules(rows, Object.fromEntries(crm.map((row) => [row.key, row.tier])), cleanLevelRules(payload.rules), now)
    const brief = (row: LedgerRow) => ({ key: row.key, handle: row.handle, nickname: row.nickname, avatar: row.avatar, gmv30: row.gmv30, roi: row.roi, noVideo: row.noVideo })
    return { counts: result.counts, up: result.up.map(brief), down: result.down.map(brief), block: result.block.map(brief) }
  },

  /** 加进 / 移出复投名单（手动） */
  setRepeat(payload: { keys: string[]; repeat: boolean }) {
    const keys = new Set((payload.keys || []).map(String))
    const profiles = new Map(creatorHubRepo.listProfiles().map((p) => [p.id, p]))
    const now = Date.now()
    let changed = 0
    for (const key of keys) {
      const [shopId, ...rest] = key.split(':')
      const creatorId = rest.join(':')
      if (!shopId || !creatorId) continue
      const current = profileOf(profiles, { key, shopId, creatorId })
      // 规则放进来的人你又手动加一次：算你要留的，以后不提示移出
      if (Boolean(current.repeat) === payload.repeat && (!payload.repeat || current.repeatBy === 'user')) continue
      creatorHubRepo.saveProfile({ ...current, repeat: payload.repeat, repeatAt: payload.repeat ? (current.repeat && current.repeatAt) || now : undefined, repeatBy: payload.repeat ? 'user' : undefined, updatedAt: now })
      changed += 1
    }
    return { changed }
  },

  /** 手动定等级；level = null 交回给规则 */
  setLevel(payload: { key: string; level: LedgerLevel | null }) {
    const [shopId, ...rest] = String(payload.key || '').split(':')
    const creatorId = rest.join(':')
    if (!shopId || !creatorId) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    const profiles = new Map(creatorHubRepo.listProfiles(shopId).map((p) => [p.id, p]))
    const current = profileOf(profiles, { key: payload.key, shopId, creatorId })
    const level = payload.level && ['A', 'B', 'C'].includes(payload.level) ? payload.level : undefined
    const now = Date.now()
    return creatorHubRepo.saveProfile({ ...current, levelManual: level, levelPrev: level && current.level !== level ? current.level : current.levelPrev, level: level || current.level, levelAt: level ? now : current.levelAt, updatedAt: now })
  },

  /** 按条件建名单 */
  saveFilterList(payload: { id?: string; name: string; filter: LedgerFilter }) {
    const name = String(payload.name || '').trim().slice(0, 40)
    if (!name) throw new Error('CREATOR_HUB_LIST_NAME_REQUIRED')
    const now = Date.now()
    const filter: LedgerFilter = {}
    const f = payload.filter || {}
    if (f.stage) filter.stage = f.stage
    if (f.level) filter.level = f.level
    for (const key of ['gmvMin', 'roiMin', 'followersMin'] as const) if (f[key] != null && Number.isFinite(Number(f[key]))) filter[key] = Number(f[key])
    if (f.noVideo) filter.noVideo = true
    if (f.repeat) filter.repeat = true
    const existing = payload.id ? filterLists().find((item) => item.id === payload.id) : undefined
    const list = { ...(existing || { id: randomUUID(), createdAt: now }), name, updatedAt: now, filter }
    creatorHubRepo.saveList(list as CreatorHubList)
    return list
  },

  /* ---------------- 授权码 ---------------- */

  sparkList(shopId?: string): SparkRecord[] {
    const all = creatorHubRepo.getKv<SparkRecord[]>(SPARK_KEY) || []
    return shopId ? all.filter((item) => item.shopId === shopId) : all
  },
  /** 值得投的视频 id */
  worth(shopId?: string): string[] {
    return [...worthAds(creatorHubRepo.listVideos(shopId), Date.now())]
  },
  /** 私信任务建好以后记下「已要码」；同一个视频再要一次算催一次 */
  sparkRequested(payload: { shopId: string; videos: Array<{ videoId: string; creatorId: string }> }) {
    const all = creatorHubRepo.getKv<SparkRecord[]>(SPARK_KEY) || []
    const now = Date.now()
    for (const item of payload.videos || []) {
      const old = all.find((row) => row.videoId === item.videoId)
      if (old && old.creatorId !== String(item.creatorId)) Object.assign(old, { creatorId: String(item.creatorId), status: 'requested', requestedAt: now, nudges: 0, code: undefined, codeAt: undefined, expireAt: undefined })
      else if (old) { if (old.status === 'requested') { old.nudges += 1; old.requestedAt = now } }
      else all.push({ videoId: String(item.videoId), shopId: payload.shopId, creatorId: String(item.creatorId), status: 'requested', requestedAt: now, nudges: 0 })
    }
    creatorHubRepo.setKv(SPARK_KEY, all)
    return all.filter((row) => row.shopId === payload.shopId)
  },
  /** 手动填码 / 清掉 */
  sparkSetCode(payload: { videoId: string; code: string | null }) {
    const all = creatorHubRepo.getKv<SparkRecord[]>(SPARK_KEY) || []
    const row = all.find((item) => item.videoId === payload.videoId)
    if (!row) throw new Error('CREATOR_HUB_SPARK_UNKNOWN')
    const code = payload.code ? findSparkCode(payload.code) || String(payload.code).trim() : ''
    if (code) Object.assign(row, { status: 'got', code, codeAt: Date.now(), expireAt: Date.now() + 30 * DAY })
    else Object.assign(row, { status: 'requested', code: undefined, codeAt: undefined, expireAt: undefined })
    creatorHubRepo.setKv(SPARK_KEY, all)
    return row
  },
  /** 收件箱读到达人消息时调用：里面有授权码就填给这个达人最早一条在等的记录 */
  sparkFromMessage(shopId: string, creatorId: string, text: string, at: number) {
    const code = findSparkCode(text)
    if (!code || !creatorId) return false
    const all = creatorHubRepo.getKv<SparkRecord[]>(SPARK_KEY) || []
    if (all.some((row) => row.code === code)) return false
    const row = all.filter((item) => item.shopId === shopId && item.creatorId === creatorId && item.status === 'requested').sort((a, b) => a.requestedAt - b.requestedAt)[0]
    if (!row) return false
    Object.assign(row, { status: 'got', code, codeAt: at, expireAt: at + 30 * DAY })
    creatorHubRepo.setKv(SPARK_KEY, all)
    return true
  },
}
