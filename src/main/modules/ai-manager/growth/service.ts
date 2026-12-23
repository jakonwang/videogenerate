/**
 * AI 店长「冲第一」：读一次存着，10 分钟后台重算一次；设置、主推款、本周候选存 ai-manager-growth.json。
 * 只看、只列清单：不下单、不付款、不改投放。自动搜新货源默认关，每周次数写死上限。
 */
import {
  GROWTH_DEFAULTS, GROWTH_KIND_ZH, GROWTH_MAX_MAINS, GROWTH_SEARCH_MAX, normalizeGrowthSettings,
  type GrowthCandidate, type GrowthKind, type GrowthPatch, type GrowthResult, type GrowthReview, type GrowthSettings, type GrowthView,
} from '../../../../shared/aiManagerGrowth'
import type { SupplyRestockRow } from '../../../../shared/aiManagerSupply'
import { createJsonStore } from '../../content-hub/stores'
import { growthGaps, growthGoal, growthKinds, growthMain, growthMissingCost, growthReview, growthStyles, GROWTH_CANDIDATES, pickCandidates, staleShops, VIDEO_PRICE_VND, type GrowthAdFacts, type GrowthHint, type GrowthSource } from './compute'
import { adoptPick, loadPickFacts, loadPickItems, prepareSearch, searchStatus } from './pickSource'
import { isRejected, rankPicks, searchPlan, type PickFacts, type PickItem, type Rejected } from './picks'
import { loadBreakEvens, loadGrowthHints, loadGrowthSource, readGrowthAds } from './source'

type Db = { settings: GrowthSettings; mains: Array<{ code: string; at: number }>; week: string; candidates: GrowthCandidate[]
  /** 候选是照哪些资料定的：换了周、自动搜到新货源就重定 */
  basis: string
  rejected: Rejected[]
  /** 自动搜货源：先记一笔再搜，一周最多几次看它 */
  searches: Array<{ week: string; at: number; keyword: string; runId?: string; error?: string }>
  /** 没搜成的原因（没登录、没画像） */
  searchNote: string
  /** 这周点「要」的放在哪个选品方案 */
  scheme: { week: string; id: string } | null
}
const KEEP_REJECTED = 1000
const store = createJsonStore<Db>('ai-manager-growth.json', () => ({ settings: normalizeGrowthSettings(), mains: [], week: '', candidates: [], basis: '', rejected: [], searches: [], searchNote: '', scheme: null }), (db) => ({
  settings: normalizeGrowthSettings(db?.settings),
  mains: Array.isArray(db?.mains) ? db.mains.filter((item) => item?.code) : [],
  week: String(db?.week || ''),
  candidates: Array.isArray(db?.candidates) ? db.candidates : [],
  basis: String(db?.basis || ''),
  rejected: Array.isArray(db?.rejected) ? db.rejected.filter((item) => item?.key).map((item) => ({ ...item, tags: Array.isArray(item.tags) ? item.tags : [] })) : [],
  searches: Array.isArray(db?.searches) ? db.searches : [],
  searchNote: String(db?.searchNote || ''),
  scheme: db?.scheme?.id ? db.scheme : null,
}))

type Deps = {
  now: () => number
  load: (now: number) => Promise<GrowthSource | null>
  hints: (now: number, currency: string) => Promise<GrowthHint[]>
  /** 以前挑过的货源里的款 */
  picks: (now: number) => Promise<PickItem[]>
  pickFacts: (source: GrowthSource, now: number) => Promise<PickFacts>
  adopt: (candidate: GrowthCandidate, week: string, schemeId?: string) => Promise<string>
  prepareSearch: (kind: GrowthKind, source: '1688search' | 'feigua') => Promise<(keyword: string) => Promise<string>>
  searchStatus: (ids: string[]) => Promise<{ running: boolean; done: string[]; failed?: string }>
  ads: (groups: Map<string, string[]>, today: string) => Promise<Map<string, GrowthAdFacts>>
  /** 商品 → 真实保本 ROI */
  breakEven: (source: GrowthSource, productIds: string[]) => Promise<Map<string, { roi: number; guess: boolean }>>
  rate: (from: string, to: string) => Promise<number>
  /** 补货清单（和「商品」页同一份缓存） */
  restock: () => Promise<SupplyRestockRow[]>
  /** 成本、盘点、绑定改过就马上重算 */
  stamp: () => Promise<string>
}
const defaultDeps: Deps = {
  now: () => Date.now(),
  load: loadGrowthSource,
  hints: loadGrowthHints,
  picks: loadPickItems,
  pickFacts: loadPickFacts,
  adopt: adoptPick,
  prepareSearch,
  searchStatus,
  ads: readGrowthAds,
  breakEven: loadBreakEvens,
  rate: async (from, to) => (await import('../../money/rates')).crossRate(from, to),
  restock: async () => {
    const stock = await (await import('./supplyService')).supplyStock()
    return 'empty' in stock ? [] : stock.rows
  },
  stamp: async () => {
    const [{ tableVersion }, { readMarginSources }] = await Promise.all([import('../../seller-inventory/repo'), import('../../content-hub/productMargin')])
    const costs = readMarginSources().productCosts.reduce((last, item) => Math.max(last, Number(item.updatedAt) || 0), 0)
    return `${tableVersion('si_sku_settings', 'si_moves', 'si_mappings')}|${costs}`
  },
}
let deps = defaultDeps
const TTL = 10 * 60_000
let cache: { at: number; stamp: string; source: GrowthSource | null; styles: ReturnType<typeof growthStyles> } | null = null
let loading: Promise<void> | null = null
type MainFacts = { ads: Map<string, GrowthAdFacts>; breakEven: Map<string, { roi: number; guess: boolean }> }
/** 主推款的投放数和保本线：换了主推款或数据重算了才重新查 */
let factsCache: { key: string; value: Promise<MainFacts> } | null = null
function mainFacts(groups: Map<string, string[]>, source: GrowthSource, at: number): Promise<MainFacts> {
  const key = `${at}|${[...groups.keys()].join(',')}`
  if (factsCache?.key === key) return factsCache.value
  const value = groups.size
    ? (async () => ({ ads: await deps.ads(groups, source.today), breakEven: await deps.breakEven(source, [...groups.values()].flat()) }))()
    : Promise.resolve({ ads: new Map(), breakEven: new Map() })
  factsCache = { key, value }
  value.catch(() => { if (factsCache?.value === value) factsCache = null })
  return value
}

export function setGrowthDependenciesForTest(next?: Partial<Deps>) {
  deps = { ...defaultDeps, ...next }
  cache = null
  factsCache = null
  store.resetCache()
}

function refresh(stamp: string) {
  loading ||= deps.load(deps.now())
    .then((source) => { cache = { at: deps.now(), stamp, source, styles: source ? growthStyles(source) : [] } })
    .finally(() => { loading = null })
  return loading
}

async function read() {
  const stamp = await deps.stamp()
  if (!cache || cache.stamp !== stamp || !cache.source) await refresh(stamp)
  // 只是到点了：先给上次的，后台算新的
  else if (deps.now() - cache.at >= TTL) void refresh(stamp).catch((error) => console.warn('[ai-manager] growth refresh failed', String(error).slice(0, 200)))
  return cache!
}

/** 店铺当地这一周的周一 */
export function weekOf(day: string) {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

let picking: Promise<GrowthCandidate[]> | null = null
/** 候选一周定一次：周内数字变了也不换来换去 */
async function weekCandidates(source: GrowthSource, styles: ReturnType<typeof growthStyles>, week: string) {
  const db = await store.read()
  const found = db.searches.filter((item) => item.week === week && item.runId).map((item) => item.runId!)
  const { done } = found.length ? await deps.searchStatus(found) : { done: [] }
  const basis = [week, ...done.sort()].join('|')
  if (db.basis === basis && db.candidates.length) return db.candidates
  picking ||= (async () => {
    const factor = await deps.rate('VND', source.currency || 'VND')
    const price = { low: VIDEO_PRICE_VND.low * factor, high: VIDEO_PRICE_VND.high * factor }
    const gaps = growthGaps(styles).filter((gap) => !isRejected(gap, db.rejected))
    // 你这周答过的留着，只换没答的
    const kept = db.week === week ? db.candidates.filter((item) => item.answer) : []
    const items = await deps.picks(source.now).catch((error) => { console.warn('[ai-manager] growth picks', String(error).slice(0, 200)); return [] as PickItem[] })
    const taken = new Set(kept.flatMap((item) => [item.key, `${item.kind}:${item.pattern || item.key}`]))
    const fresh = (item: GrowthCandidate) => !taken.has(item.key) && !taken.has(`${item.kind}:${item.pattern || item.key}`)
    const goods = items.length ? rankPicks({ items, styles, gaps, rejected: db.rejected, facts: await deps.pickFacts(source, source.now), today: source.today, price, limit: GROWTH_CANDIDATES }).filter(fresh) : []
    for (const item of goods) taken.add(item.key).add(`${item.kind}:${item.pattern || item.key}`)
    // 具体的货不够 5 个，才拿「该做什么方向」补上
    const ideas = pickCandidates({ gaps, others: (await deps.hints(source.now, source.currency)).filter((hint) => !isRejected(hint, db.rejected)), price }).filter(fresh)
    const candidates = [...kept, ...[...goods, ...ideas].slice(0, Math.max(0, GROWTH_CANDIDATES - kept.length))]
    return store.mutate((state) => {
      // 算的时候你刚点过的，以你点的为准
      const answers = new Map(state.week === week ? state.candidates.filter((item) => item.answer).map((item) => [item.key, item]) : [])
      state.week = week
      state.basis = basis
      state.candidates = candidates.map((item) => answers.get(item.key) || item)
      return state.candidates
    })
  })().finally(() => { picking = null })
  return picking
}

let searching: Promise<void> | null = null
/** 一次只搜一个；没条件搜的不算次数，搜过没成的也算（可能已经扣点） */
function runSearches(source: GrowthSource, styles: ReturnType<typeof growthStyles>, week: string) {
  searching ||= (async () => {
    const start = await store.read()
    const { ali, feigua, perWeek } = start.settings.search
    const kinds = [...(ali ? ['1688search' as const] : []), ...(feigua ? ['feigua' as const] : [])]
    if (!kinds.length) return
    const limit = Math.min(GROWTH_SEARCH_MAX, perWeek)
    const mine = start.searches.filter((item) => item.week === week)
    const plan = searchPlan(growthGaps(styles), start.rejected, mine.map((item) => item.keyword))
    let used = mine.length
    let note = ''
    for (const { kind, keyword } of plan) {
      if (used >= limit) break
      let run: ((keyword: string) => Promise<string>) | undefined
      // 两个来源都开了就轮着用，这个用不了换另一个
      for (const from of used % 2 ? [...kinds].reverse() : kinds) {
        try { run = await deps.prepareSearch(kind, from); break } catch (error) { note = String((error as Error)?.message || error).slice(0, 120) }
      }
      if (!run) continue
      const at = deps.now()
      // 开工前再看一眼开关：中途关掉就停
      const open = await store.mutate((state) => {
        if (!state.settings.search.ali && !state.settings.search.feigua) return false
        if (state.searches.filter((item) => item.week === week).length >= Math.min(GROWTH_SEARCH_MAX, state.settings.search.perWeek)) return false
        state.searches = [{ week, at, keyword }, ...state.searches].slice(0, 60)
        return true
      })
      if (!open) break
      used += 1
      const result = await run(keyword).then((runId) => ({ runId }), (error) => ({ error: String((error as Error)?.message || error).slice(0, 120) }))
      await store.mutate((state) => { const item = state.searches.find((entry) => entry.at === at && entry.keyword === keyword); if (item) Object.assign(item, result) })
    }
    await store.mutate((state) => { state.searchNote = used < limit ? note : '' })
  })().finally(() => { searching = null })
  return searching
}

const MAX_ROWS = 100
const REVIEW_WAIT_MS = 20_000
async function view(): Promise<GrowthResult> {
  const { source, styles, at } = await read()
  const { settings: saved, mains, searches, searchNote } = await store.read()
  if (!source) return { empty: true, settings: saved }
  // 目标按店铺的币种显示：存的是别的币种就换算
  const currency = source.currency || saved.currency
  const factor = saved.currency === currency ? 1 : await deps.rate(saved.currency, currency)
  const settings: GrowthSettings = { ...saved, currency, targets: [Math.round(saved.targets[0] * factor), Math.round(saved.targets[1] * factor)] }
  const kinds = growthKinds(styles, source)
  const missing = growthMissingCost(styles, source)
  const byCode = new Map(styles.filter((style) => style.code).map((style) => [style.code, style]))
  const mainStyles = mains.map((item) => byCode.get(item.code)).filter((style) => style !== undefined)
  const groups = new Map(mainStyles.map((style) => [style.code, [...style.products.keys()]]))
  const { ads, breakEven } = await mainFacts(groups, source, at)
  const week = weekOf(source.today)
  return {
    at, currency, settings,
    goal: growthGoal(source, settings.targets),
    kinds,
    missingCost: missing.slice(0, MAX_ROWS),
    missingCostTotal: missing.length,
    uncostedKinds: kinds.filter((row) => row.kind !== 'other' && row.styles > 0 && !row.costed).map((row) => row.kind),
    week,
    candidates: await weekCandidates(source, styles, week),
    searched: await searchedView(searches.filter((item) => item.week === week), searchNote),
    mains: mainStyles.map((style) => {
      // 几个链接保本线不一样：按最高的算，宁可严一点
      const lines = [...style.products.keys()].map((id) => breakEven.get(id)).filter((value) => value !== undefined)
      const line = lines.sort((a, b) => b.roi - a.roi)[0]
      return { ...growthMain({ style, ads: ads.get(style.code), breakEvenRoi: line?.roi ?? null }), breakEvenGuess: line?.guess }
    }),
    mainOptions: styles.filter((style) => style.code && style.live && !groups.has(style.code) && MAIN_KINDS.has(style.kind)).sort((a, b) => b.units30 - a.units30 || a.code.localeCompare(b.code)).slice(0, 400).map((style) => ({ code: style.code, kind: style.kind, title: style.title, image: style.image, units30: style.units30 })),
    staleShops: staleShops(source),
  }
}
async function searchedView(searches: Db['searches'], note: string) {
  const ids = searches.flatMap((item) => (item.runId ? [item.runId] : []))
  const status = ids.length ? await deps.searchStatus(ids) : undefined
  return { used: searches.length, running: Boolean(status?.running), note: note || searches.find((item) => item.error)?.error || status?.failed || undefined }
}
const MAIN_KINDS = new Set<GrowthKind>(['earring', 'necklace', 'bracelet', 'anklet', 'ring'])

const reject = (item: GrowthCandidate, at: number): Rejected => ({ key: item.key, kind: item.kind, pattern: item.pattern, hash: item.goods?.hash, url: item.goods?.url, tags: item.goods?.tags || [], keyword: item.goods ? undefined : item.keyword, whole: !item.goods, at })
let answering = Promise.resolve()

export const growth = {
  view,

  /** 补货、上新清单共用同一份数：只读，不会动本周候选 */
  async basis() {
    const { source, styles, at } = await read()
    const { settings, rejected } = await store.read()
    return { source, styles, at, settings, rejected }
  },

  /** 新款要不要：要的放进选品方案，不要的记住、相似的以后不再推。都不下单 */
  async answer(key: string, value: 'yes' | 'no' | 'undo') {
    const work = answering.then(async () => {
      const db = await store.read()
      const item = db.candidates.find((entry) => entry.key === key)
      if (!item) throw new Error('这款已经不在这周的单子里了，刷新一下')
      if (value === 'undo') {
        // 已经放进选品方案的，到选品方案里删
        if (item.answer !== 'no') return
        await store.mutate((state) => {
          state.rejected = state.rejected.filter((entry) => entry.key !== key)
          for (const entry of state.candidates) if (entry.key === key) delete entry.answer
        })
        return
      }
      if (item.answer === value || item.answer === 'yes') return
      const schemeId = value === 'yes' && item.goods ? await deps.adopt(item, db.week, db.scheme?.week === db.week ? db.scheme.id : undefined) : undefined
      await store.mutate((state) => {
        for (const entry of state.candidates) if (entry.key === key) Object.assign(entry, { answer: value }, schemeId ? { goods: { ...entry.goods!, schemeId } } : {})
        if (schemeId) state.scheme = { week: state.week, id: schemeId }
        state.rejected = state.rejected.filter((entry) => entry.key !== key)
        if (value === 'no') state.rejected = [reject(item, deps.now()), ...state.rejected].slice(0, KEEP_REJECTED)
      })
    })
    answering = work.catch(() => undefined)
    await work
    return view()
  },

  /**
   * 店长每天看店时来一次：开了自动搜就按每周次数搜（先记一笔再搜），
   * 再告诉店长这周还有几款等你点「要 / 不要」。正在搜的先不提。
   */
  async weekly(): Promise<{ week: string; waiting: GrowthCandidate[] } | null> {
    const { source, styles } = await read()
    if (!source) return null
    const week = weekOf(source.today)
    await runSearches(source, styles, week)
    const db = await store.read()
    const ids = db.searches.filter((item) => item.week === week && item.runId && deps.now() - item.at < 86_400_000).map((item) => item.runId!)
    if (ids.length && (await deps.searchStatus(ids)).running) return null
    return { week, waiting: (await weekCandidates(source, styles, week)).filter((item) => !item.answer) }
  },

  /** 网页、手机转来的：自动搜货源只能关，不能开、不能加次数 */
  async saveRemote({ search, ...patch }: GrowthPatch) {
    const off = { ...(search?.ali === false ? { ali: false } : {}), ...(search?.feigua === false ? { feigua: false } : {}) }
    return growth.save({ ...patch, ...(Object.keys(off).length ? { search: off } : {}) })
  },

  /** 界面来的改动：只认目标、天数、标主推、要不要、自动搜 */
  async save(patch: GrowthPatch) {
    if (patch.answer) return growth.answer(String(patch.answer.key || ''), patch.answer.value === 'yes' || patch.answer.value === 'undo' ? patch.answer.value : 'no')
    if (patch.main) return growth.setMain(String(patch.main.code || ''), patch.main.on === true)
    return growth.saveSettings({ targets: patch.targets, leadDays: patch.leadDays, safetyDays: patch.safetyDays, search: patch.search })
  },

  async saveSettings(input: Partial<Pick<GrowthSettings, 'targets' | 'leadDays' | 'safetyDays'>> & Pick<GrowthPatch, 'search'>) {
    const currency = (await read()).source?.currency
    await store.mutate((db) => {
      const next = { ...db.settings, search: { ...db.settings.search, ...input.search }, ...(input.leadDays === undefined ? {} : { leadDays: input.leadDays }), ...(input.safetyDays === undefined ? {} : { safetyDays: input.safetyDays }) }
      // 改目标时按界面上看到的币种存
      if (input.targets) Object.assign(next, { targets: input.targets, currency: currency || db.settings.currency || GROWTH_DEFAULTS.currency })
      db.settings = normalizeGrowthSettings(next)
      if (input.search) db.searchNote = ''
    })
    return view()
  },

  /** 你标的主推款号 */
  async mainCodes() {
    return (await store.read()).mains.map((item) => item.code)
  },

  /** 标成主推 / 取消；每个品类最多 2 款 */
  async setMain(code: string, on: boolean) {
    const { styles } = await read()
    const style = styles.find((item) => item.code && item.code === code)
    if (on && (!style || !MAIN_KINDS.has(style.kind))) throw new Error('没找到这个款')
    const kindOf = new Map(styles.filter((item) => item.code).map((item) => [item.code, item.kind]))
    await store.mutate((db) => {
      const rest = db.mains.filter((item) => item.code !== code)
      if (on && rest.filter((item) => kindOf.get(item.code) === style!.kind).length >= GROWTH_MAX_MAINS) throw new Error(`${GROWTH_KIND_ZH[style!.kind]}已经有 ${GROWTH_MAX_MAINS} 款主推了，先取消一款`)
      db.mains = on ? [...rest, { code, at: deps.now() }] : rest
    })
    return view()
  },

  /** 每周复盘里的「离目标差多少」；没有店铺数据就没有这一段 */
  async review(): Promise<GrowthReview | undefined> {
    const result = await view()
    if ('empty' in result) return undefined
    // 清单最多等 20 秒：没等到照样出复盘，后台算完留着下次用
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new Error('等太久')), REVIEW_WAIT_MS) })
    const restock = await Promise.race([deps.restock(), late])
      .catch((error) => { console.warn('[ai-manager] review restock', String(error).slice(0, 200)); return null })
      .finally(() => clearTimeout(timer))
    return growthReview(result as GrowthView, restock)
  },
}
