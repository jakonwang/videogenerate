/**
 * 参考自动采集：品类的参考不够就去 TikTok 搜当地语言的带货视频，挑播放高、单品实拍的，下载、体检过了才进参考库。
 * 够了以后隔几天换点新的，过时的有新的顶上就换掉。每一步先占额度再花钱，到当天上限就停，第二天接着来；
 * 搜过、看过的都记着，重启不会再付一次。不会自己开始：店长每轮调一次 collectTick()。
 */
import { aiManagerDayKey } from '../../../shared/aiManager'
import {
  COLLECT_OLD_DAYS, COLLECT_PRICES, COLLECT_REFRESH_DAYS, COLLECT_TARGET, COLLECT_TRIES, LOCAL_WHY,
  collectBlocks, collectKindOf, collectKinds, collectNeed, collectScore, collectWhy, nextSearch, normalizeCollect, queryKey, searchExtras,
  type CollectQuery, type CollectSettings, type SearchMark,
} from '../../../shared/referenceCollect'
import { searchContent } from '../../../shared/radarService'
import { vetBlocks, type ReferenceVet } from '../../../shared/referenceVet'
import type { RadarVideo } from '../../../shared/competitorRadar'
import type { ViralKind } from '../../../shared/viralKinds'
import { createJsonStore } from '../content-hub/stores'
import type { ProductionReference } from './dailyProduction'

const DAY = 86_400_000
/** 两轮之间至少隔这么久 */
export const COLLECT_EVERY_MS = 30 * 60_000
/** 一轮最多跑这么久，剩下的下一轮接着 */
const ROUND_MS = 10 * 60_000
/** 一次看几条，看完再算还差几条 */
const LOOKS = 4
const BACKOFF_MS = 10 * 60_000
const BACKOFF_MAX_MS = 6 * 3_600_000
const KEEP_DAYS = 60
/** 不合格的也记着，免得再搜到又花钱看；太多了先忘最早的 */
const KEEP_ITEMS = 10_000

export type CollectedItem = {
  id: string
  kind: ViralKind
  handle: string
  desc: string
  plays: number
  likes: number
  /** 发出来的时间；不知道就用找到的时间 */
  postedAt: number
  foundAt: number
  /** 本机早就下载好的，不花下载的钱 */
  local?: true
  region?: string
  /** new 等着看，ok 能用，no 不能用，old 过时换掉了 */
  status: 'new' | 'ok' | 'no' | 'old'
  okAt?: number
  reason?: string
  tries?: number
  retryAt?: number
}
type DayUse = { yuan: number; looks: number; searches: Partial<Record<ViralKind, number>> }
type Db = { schemaVersion: 1; items: Record<string, CollectedItem>; searches: Record<string, SearchMark>; days: Record<string, DayUse>; lastRunAt: number; failures: number; pausedUntil: number; lastError?: string }

const obj = <T extends object>(value: T | undefined): T => (value && typeof value === 'object' ? value : ({} as T))
const store = createJsonStore<Db>('ai-manager-reference-collect.json', () => ({ schemaVersion: 1, items: {}, searches: {}, days: {}, lastRunAt: 0, failures: 0, pausedUntil: 0 }), (db) => ({
  schemaVersion: 1, items: obj(db?.items), searches: obj(db?.searches), days: obj(db?.days),
  lastRunAt: Number(db?.lastRunAt) || 0, failures: Number(db?.failures) || 0, pausedUntil: Number(db?.pausedUntil) || 0, ...(db?.lastError ? { lastError: String(db.lastError) } : {}),
}))

export type LocalVideo = { id: string; title: string; handle: string; at: number }
type Deps = {
  now: () => number
  /** 没登录、没配令牌就搜不了 */
  ready: () => Promise<boolean>
  search: (query: CollectQuery, next?: Record<string, string>) => Promise<{ videos: Array<RadarVideo & { seconds?: number }>; next?: Record<string, string>; fen: number }>
  /** 下载 + 体检，看过的不再看。只返回没看成的原因 */
  look: (references: Array<Pick<ProductionReference, 'creativeId' | 'source'>>) => Promise<Map<string, string>>
  vets: () => Promise<Record<string, ReferenceVet>>
  /** 「视频解析下载」里已经下好、文件还在的 */
  local: () => Promise<LocalVideo[]>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  ready: async () => (await import('../justone/client')).justoneReady(),
  search: async (query, next) => {
    const { justoneCall } = await import('../justone/client')
    let raw: unknown
    // 只搜近 30 天的
    const result = await searchContent(async (input) => { const reply = await justoneCall({ ...input, feature: 'reference-collect' }); raw = reply.data; return reply }, { platform: 'tiktok', keyword: query.keyword, region: query.region, range: '30', next })
    const extras = searchExtras(raw)
    return { videos: result.videos.map((video) => ({ ...video, ...extras.get(video.id) })), next: result.next, fen: result.cost.fen }
  },
  look: async (references) => {
    const [{ vetReferences }, { withSpendOwner }] = await Promise.all([import('./referenceVet'), import('../clone/spendLog')])
    const { failed } = await withSpendOwner({ feature: 'manager' }, () => vetReferences(references, { limit: references.length, parallel: 2 }))
    return new Map(failed.map((item) => [item.creativeId, item.error]))
  },
  vets: async () => (await import('./referenceVet')).referenceVets(),
  local: async () => {
    const [{ videoParserDownloadRepo }, { access }] = await Promise.all([import('../video-parser-download/repo'), import('node:fs/promises')])
    const items = await videoParserDownloadRepo.listItems('desktop-local')
    const found = await Promise.all(items.filter((item) => item.status === 'completed' && item.localVideoPath && /^\d{8,25}$/.test(item.videoId) && item.title).map(async (item) => ((await access(item.localVideoPath!).then(() => true, () => false)) ? [{ id: item.videoId, title: item.title!, handle: item.authorHandle || '', at: item.createdAt }] : [])))
    return found.flat()
  },
}
let deps = defaultDeps
export function setReferenceCollectTestDependencies(next: Partial<Deps> | null) {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps
  running = null
  store.resetCache()
}

const message = (error: unknown) => String((error as Error)?.message || error).slice(0, 200)
const dayOf = (db: Db, now: number): DayUse => (db.days[aiManagerDayKey(now)] ||= { yuan: 0, looks: 0, searches: {} })
const referenceOf = (item: CollectedItem): ProductionReference => ({ creativeId: item.id, productId: '', kind: item.kind, source: 'radar', orders: 0, roi: 0, why: item.local ? LOCAL_WHY : collectWhy(item) })

/* ------------------------------------------------------------------ 给参考库用 */

/**
 * 在有成绩的参考后面补上采来的，和本机早就下载过的同类视频（不花钱，开关关着也补）。
 * 本机的只给参考不够的品类补：够的品类（耳环）里那些多半是出单少、本来就没要的。
 */
export async function withCollected(references: ProductionReference[]): Promise<ProductionReference[]> {
  const [db, local] = await Promise.all([store.read(), deps.local().catch(() => [])])
  const have = new Set(references.map((item) => item.creativeId))
  const counts = countKinds(references)
  const out = [...references]
  const add = (item: CollectedItem) => { if (!have.has(item.id)) { have.add(item.id); out.push(referenceOf(item)) } }
  for (const item of Object.values(db.items).filter((one) => one.status === 'ok').sort((a, b) => b.plays - a.plays)) add(item)
  for (const item of localItems(local, counts)) if (!db.items[item.id] || db.items[item.id]!.status === 'new') add(item)
  return out
}
function countKinds(references: ProductionReference[]) {
  const counts = new Map<ViralKind, Set<string>>()
  for (const item of references) if (item.orders > 0) counts.set(item.kind, (counts.get(item.kind) || new Set()).add(item.creativeId))
  return counts
}
const localItems = (videos: LocalVideo[], counts: Map<ViralKind, Set<string>>): CollectedItem[] => videos.flatMap((video) => {
  const kind = collectKindOf(video.title)
  return kind && (counts.get(kind)?.size || 0) < COLLECT_TARGET ? [{ id: video.id, kind, handle: video.handle, desc: video.title.slice(0, 300), plays: 0, likes: 0, postedAt: video.at, foundAt: video.at, local: true as const, status: 'new' as const }] : []
})

/** 是不是采来的、是谁发的：下载时按 TikTok 编号下，不去竞品雷达里找 */
export async function collectedVideo(id: string): Promise<{ handle: string } | null> {
  const item = (await store.read()).items[id]
  return item ? { handle: item.handle } : null
}

/* ------------------------------------------------------------------ 采集 */

export type CollectInput = {
  settings: CollectSettings
  kinds: ViralKind[]
  /** 现在的参考库 */
  references: ProductionReference[]
  /** 下不了、说过不合适的（参考编号 → 到什么时候） */
  bad: Record<string, number>
  /** 每次搜、每批看之前重读一遍；null = 现在不许花钱了，马上停 */
  latest: () => Promise<Pick<CollectInput, 'settings' | 'kinds'> | null>
}
export type CollectResult = { searched: number; looked: number; added: number; yuan: number; stopped: 'enough' | 'limit' | 'nothing' | 'time' | 'error' | 'offline' | 'off'; error?: string }

/** 先占额度：超了当天上限返回 false。占了再去花，中途关机也不会漏记 */
async function reserve(limit: CollectSettings, yuan: number, now: number, use: { looks?: number; search?: ViralKind }) {
  return await store.mutate((db) => {
    const day = dayOf(db, now)
    if (yuan > 0 && day.yuan + yuan > limit.maxYuan + 1e-9) return false
    if (use.looks && day.looks + use.looks > limit.perDay) return false
    day.yuan += yuan
    day.looks += use.looks || 0
    if (use.search) day.searches[use.search] = (day.searches[use.search] || 0) + 1
    return true
  })
}

export async function collectReferences(first: CollectInput): Promise<CollectResult> {
  let input = first
  const started = deps.now()
  const result: CollectResult = { searched: 0, looked: 0, added: 0, yuan: 0, stopped: 'nothing' }
  const spentAt = async () => (await store.read()).days[aiManagerDayKey(started)]?.yuan || 0
  const before = await spentAt()
  const done = async (stopped: CollectResult['stopped'], error?: unknown) => {
    result.stopped = stopped
    if (error) result.error = message(error)
    await store.mutate((db) => {
      db.failures = error ? db.failures + 1 : 0
      db.pausedUntil = error ? deps.now() + Math.min(BACKOFF_MAX_MS, BACKOFF_MS * 2 ** Math.min(10, db.failures - 1)) : 0
      if (error) db.lastError = result.error
      else delete db.lastError
      retire(db, input, deps.now())
      prune(db, deps.now())
    })
    result.yuan = Math.round(((await spentAt()) - before) * 1000) / 1000
    return result
  }
  if (!input.kinds.length) return result

  const known = new Set(input.references.filter((item) => item.orders > 0).map((item) => item.creativeId))
  const local = await deps.local().catch(() => [])
  await store.mutate((db) => {
    for (const item of localItems(local, countKinds(input.references))) if (!db.items[item.id] && !known.has(item.id)) db.items[item.id] = item
    // 排着队没轮到、已经过时的，不花钱看了
    for (const item of Object.values(db.items)) if (item.status === 'new' && !item.local && started - item.postedAt > COLLECT_OLD_DAYS * DAY) Object.assign(item, { status: 'no', reason: '太旧' })
  })

  const ready = await deps.ready()
  /** 这一轮没活可干的品类 */
  const idle = new Set<ViralKind>()
  let limited = false
  while (deps.now() - started < ROUND_MS) {
    // 一圈最多花一次钱（看一批或搜一次），所以每圈开头查一遍就够；读不出来也当停下
    const live = await first.latest().catch((error) => { console.warn('[reference-collect] 最新设置没读到，先停', message(error)); return null })
    if (!live?.kinds.length) return await done('off')
    input = { ...input, ...live }
    const [db, vets] = await Promise.all([store.read(), deps.vets()])
    const needs = input.kinds.map((kind) => ({ kind, need: needOf(db, input, vets, kind, deps.now()) })).filter((item) => item.need > 0)
    if (!needs.length) return await done('enough')
    // 差得最多的先补；补一点就重新比，几个品类轮着来
    const turn = needs.filter((item) => !idle.has(item.kind)).sort((a, b) => b.need - a.need)[0]
    if (!turn) return await done(limited ? 'limit' : ready ? 'nothing' : 'offline')
    const now = deps.now()

    const waiting = Object.values(db.items).filter((item) => item.kind === turn.kind && item.status === 'new' && (item.retryAt || 0) <= now)
      .sort((a, b) => Number(Boolean(b.local)) - Number(Boolean(a.local)) || collectScore(b, now) - collectScore(a, now))
    const batch: CollectedItem[] = []
    for (const item of waiting.slice(0, Math.min(LOOKS, turn.need))) {
      // 店长平时已经看过的，直接用结果
      const cost = vets[item.id] ? 0 : COLLECT_PRICES.look + (item.local ? 0 : COLLECT_PRICES.download)
      if (!(await reserve(input.settings, cost, now, cost ? { looks: 1 } : {}))) { limited = true; break }
      batch.push(item)
    }
    if (batch.length) {
      let failed: Map<string, string>
      try { failed = await deps.look(batch.map((item) => ({ creativeId: item.id, source: 'radar' }))) } catch (error) { return await done('error', error) }
      const after = await deps.vets()
      result.looked += batch.length
      result.added += await store.mutate((state) => settle(state, batch, after, failed, deps.now()))
      // 一批全没看成多半是网络或平台的事，歇会儿再来
      if (batch.length > 1 && batch.every((item) => failed.has(item.id))) return await done('error', failed.get(batch[0]!.id))
      continue
    }
    if (waiting.length) { idle.add(turn.kind); continue }

    const next = ready ? nextSearch(turn.kind, db.searches, db.days[aiManagerDayKey(now)]?.searches[turn.kind] || 0, now) : null
    if (!next) { idle.add(turn.kind); continue }
    if (!(await reserve(input.settings, COLLECT_PRICES.search, now, { search: turn.kind }))) { limited = true; idle.add(turn.kind); continue }
    const key = queryKey(next.query)
    const previous = db.searches[key] && { ...db.searches[key] }
    const pages = next.next ? (previous?.pages || 0) + 1 : 1
    await store.mutate((state) => { state.searches[key] = { at: now, pages, found: 0, kept: 0 } })
    try {
      const page = await deps.search(next.query, next.next)
      result.searched += 1
      await store.mutate((state) => {
        // 按真花的记：用了缓存就是 0
        dayOf(state, now).yuan += page.fen / 100 - COLLECT_PRICES.search
        const kept = page.videos.filter((video) => !state.items[video.id] && !known.has(video.id) && !collectBlocks(video, turn.kind, now))
        for (const video of kept) state.items[video.id] = { id: video.id, kind: turn.kind, handle: video.handle, desc: video.desc, plays: video.plays, likes: video.likes, postedAt: video.createdAt || now, foundAt: now, region: next.query.region, status: 'new' }
        state.searches[key] = { at: now, pages, found: page.videos.length, kept: kept.length, ...(page.next ? { next: page.next } : {}) }
      })
    } catch (error) {
      // 占的额度不退：说不准平台收没收。这个词歇完还能再搜
      await store.mutate((state) => { if (previous) state.searches[key] = previous; else delete state.searches[key] })
      return await done('error', error)
    }
  }
  return await done('time')
}

/** 现在能用的：有成绩的（没体检过也算）+ 采来体检过的；被拦下的、下不了的不算 */
function usable(db: Db, input: CollectInput, vets: Record<string, ReferenceVet>, kind: ViralKind, now: number) {
  const fine = (id: string) => !((input.bad[id] || 0) > now) && !vetBlocks(vets[id], kind)
  const sold = input.references.filter((item) => item.kind === kind && item.orders > 0 && fine(item.creativeId)).map((item) => item.creativeId)
  const got = Object.values(db.items).filter((item) => item.kind === kind && item.status === 'ok' && fine(item.id))
  return { good: new Set([...sold, ...got.map((item) => item.id)]).size, got }
}
function needOf(db: Db, input: CollectInput, vets: Record<string, ReferenceVet>, kind: ViralKind, now: number) {
  const { good, got } = usable(db, input, vets, kind, now)
  return collectNeed(good, got.filter((item) => (item.okAt || 0) > now - COLLECT_REFRESH_DAYS * DAY).length)
}

/** 把看完的结果记上，返回新增几条能用的 */
function settle(db: Db, batch: CollectedItem[], vets: Record<string, ReferenceVet>, failed: Map<string, string>, now: number) {
  let added = 0
  for (const { id } of batch) {
    const item = db.items[id]
    if (!item) continue
    if (!vets[id]) {
      item.tries = (item.tries || 0) + 1
      item.reason = failed.get(id) || '没看成'
      if (item.tries >= COLLECT_TRIES) item.status = 'no'
      else item.retryAt = now + DAY
      continue
    }
    const reason = vetBlocks(vets[id], item.kind)
    item.status = reason ? 'no' : 'ok'
    if (reason) item.reason = reason
    else { item.okAt = now; delete item.reason; added += 1 }
  }
  return added
}

/** 过时的换掉：最旧的先换，换完还得够数，不够就先留着用 */
function retire(db: Db, input: CollectInput, now: number) {
  for (const kind of input.kinds) {
    let { good, got } = usable(db, input, {}, kind, now)
    for (const item of got.filter((one) => now - one.postedAt > COLLECT_OLD_DAYS * DAY).sort((a, b) => a.postedAt - b.postedAt)) {
      if (good <= COLLECT_TARGET) break
      Object.assign(item, { status: 'old', reason: '过时了，已有新的' })
      good -= 1
    }
  }
}
function prune(db: Db, now: number) {
  const oldest = aiManagerDayKey(now - KEEP_DAYS * DAY)
  for (const day of Object.keys(db.days)) if (day < oldest) delete db.days[day]
  const extra = Object.values(db.items).filter((item) => item.status === 'no' || item.status === 'old').sort((a, b) => b.foundAt - a.foundAt).slice(KEEP_ITEMS)
  for (const item of extra) delete db.items[item.id]
}

let running: Promise<CollectResult | null> | null = null
type Production = Parameters<typeof collectKinds>[0]
/**
 * 店长每轮调一次，不用等它。开关没全开、刚跑过、出错歇着时什么都不请求，返回 null。
 * latest：重读最新的出片设置；店长关了、没权限、刹车、到花费上限、磁盘满了返回 null。
 */
export function collectTick(input: { production: Production; references: ProductionReference[]; bad: Record<string, number>; latest: () => Promise<Production | null> }): Promise<CollectResult | null> {
  running ||= (async () => {
    const kinds = collectKinds(input.production)
    if (!kinds.length) return null
    const now = deps.now()
    const start = await store.mutate((db) => {
      // 电脑时间往回调过就当没跑过
      if ((db.lastRunAt <= now && now - db.lastRunAt < COLLECT_EVERY_MS) || (db.pausedUntil > now && db.pausedUntil - now <= BACKOFF_MAX_MS)) return false
      db.lastRunAt = now
      return true
    })
    if (!start) return null
    const planOf = (production: Production) => ({ settings: normalizeCollect(production.collect), kinds: collectKinds(production) })
    return await collectReferences({
      ...planOf(input.production), references: input.references, bad: input.bad,
      latest: async () => { const production = await input.latest(); return production && planOf(production) },
    })
  })().catch((error) => { console.warn('[reference-collect] 采集没跑完', message(error)); return null }).finally(() => { running = null })
  return running
}

/** 给界面看：每个品类有几条能用、等着看的，今天花了多少 */
export async function collectState(now = deps.now()) {
  const db = await store.read()
  const kinds: Partial<Record<ViralKind, { ok: number; waiting: number; no: number }>> = {}
  for (const item of Object.values(db.items)) {
    const row = (kinds[item.kind] ||= { ok: 0, waiting: 0, no: 0 })
    if (item.status === 'ok') row.ok += 1
    else if (item.status === 'new') row.waiting += 1
    else if (item.status === 'no') row.no += 1
  }
  const day = db.days[aiManagerDayKey(now)]
  return { kinds, today: { yuan: Math.round((day?.yuan || 0) * 100) / 100, looks: day?.looks || 0, searches: Object.values(day?.searches || {}).reduce((sum, count) => sum + count, 0) }, lastRunAt: db.lastRunAt, pausedUntil: db.pausedUntil > now ? db.pausedUntil : 0, lastError: db.lastError }
}
