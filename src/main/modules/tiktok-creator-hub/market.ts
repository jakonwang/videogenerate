/**
 * 达人广场：直接翻平台的达人搜索（和平台「Find creators」同一个接口），不再先存池。
 *
 * - 每个查询条件一个「会话」：记住平台给的翻页游标和已经读到的人，往回翻不用重读
 * - 平台每次最多给 20 个、只能一页页往后翻；界面一页 40 人 = 两次请求；给完这页后台再预读下一页
 * - 「不发给」规则在这里按本店记录过滤掉，界面拿到的每一页都是能发的人
 * - 平台每次搜索最多给 1300 多人：读到底了就自动拆成按类目 / 粉丝段的几次搜索接着读（同一个人只算一次）
 * - 快速选前 N 个 / 导入指定达人是后台任务，界面每秒来问一次进度
 * 全程只读：不会给达人发任何东西。
 */
import { type CreatorHubPoolCreator, type CreatorHubPoolRow, type CreatorHubShop } from '../../../shared/creatorHub'
import {
  CREATOR_HUB_DEFAULT_EXCLUSIONS,
  MARKET_PAGE_SIZE,
  MARKET_PICK_MAX,
  MARKET_SPLIT_AT,
  MARKET_SPLIT_MAX,
  marketChildQueries,
  excludeReason,
  parseCreatorTokens,
  fulfillmentOk,
  type CreatorHubExcludeReason,
  type CreatorHubExclusions,
  type CreatorHubImportProgress,
  type CreatorHubMarketCategory,
  type CreatorHubMarketPage,
  type CreatorHubMarketQuery,
  type CreatorHubPickProgress,
} from '../../../shared/creatorHubFind'
import type { OutreachMark } from '../../../shared/creatorOutreach'
import { fitOf, type CreatorShopLink, type FitLevel, type GoodsKind } from '../../../shared/creatorFit'
import type { OwnCheck } from '../../../shared/creatorOwn'
import { byPickRank, pickRank } from '../../../shared/creatorPicks'
import { cancelPageAsk, inBackground, isQueueCancelled } from '../../lib/pageAsk'
import { pageApi, type ShopTarget } from './browser'
import type { WebContents } from 'electron'
import { marketBody, parseCategoryList, parseCategoryTree, parseDiscoverPage, parseProfile, profileBody, type CategoryTree, type DiscoverCursor } from './discoverParser'

export type MarketDeps = {
  shop: (id: string) => CreatorHubShop
  target: (shop: CreatorHubShop) => ShopTarget
  /** 这个店的隐藏后台页 */
  page: <T>(target: ShopTarget, task: (contents: WebContents) => Promise<T>) => Promise<T>
  /** 平台数据 + 本店记录（样品、合作、拉黑、联系方式）→ 表格行 */
  decorate: (shopId: string, rows: CreatorHubPoolCreator[]) => CreatorHubPoolRow[]
  marks: (shopId: string) => Promise<Record<string, OutreachMark>>
  /** 正在邀约队列里的达人编号 */
  queued: (shopId: string) => Promise<Set<string>>
  /** 每位达人和我们几家店的往来（带上本店），按达人编号；没变就给同一份 */
  links: (shopId: string) => Promise<Map<string, CreatorShopLink[]>>
  /** 是不是自己的号：自己的号不推荐 */
  own?: () => OwnCheck
  onLoginExpired: (shopId: string) => Promise<void>
}

/** 联系过的 + 正在排队的 */
type Contacted = { marks: Record<string, OutreachMark>; queued: Set<string>; links: Map<string, CreatorShopLink[]> }

type Session = {
  key: string
  shopId: string
  query: CreatorHubMarketQuery
  raw: CreatorHubPoolCreator[]
  /** raw 每一行合上本店记录后的样子（读进来时算一次，不每页重算） */
  rows: CreatorHubPoolRow[]
  ids: Set<string>
  cursor?: DiscoverCursor
  done: boolean
  pages: number
  usedAt: number
}

/** 一个筛选条件的整串搜索：先搜原条件，被截断了再拆开搜，读到的人合在一起（去重） */
type Chain = {
  key: string
  shopId: string
  sessions: Session[]
  /** 还没开始搜的拆分条件 */
  queue: CreatorHubMarketQuery[]
  /** 每次搜索已经合进来多少行；哪些搜索已经拆过 */
  absorbed: Map<string, number>
  expanded: Set<string>
  ids: Set<string>
  rows: CreatorHubPoolRow[]
  /** rows 每一行加上适合程度和别的店往来后的样子（要带的货、往来记录、行变了就重算） */
  prepared?: { goods: string; links: unknown; source: CreatorHubPoolRow[]; rows: CreatorHubPoolRow[] }
  /** 按适合程度排时，已经给出去的先后：接着读到的人排到后面，翻页不会重复或漏人 */
  served?: { key: string; ids: string[] }
  usedAt: number
}

const SESSION_TTL_MS = 20 * 60_000
/** 翻一页最多读平台几次（被排除和重复的人太多时不至于一直读下去） */
const PAGE_READS = 12
const PAGE_READS_EMPTY = 40
/** 按适合程度排：第一页先多读几次再排，后台接着读 */
const FIT_READS = 6
const FIT_AHEAD = 80
const FIT_BACK_AHEAD = 320
/** 按适合程度快速选：每要 1 个人最多翻 6 个 */
const FIT_PICK_LOOK = 6
/** 两次请求之间至少隔这么久（再加 0–0.3 秒随机），平台自己的页面翻页也是这个节奏 */
const REQUEST_GAP_MS = 500

function sessionKey(query: CreatorHubMarketQuery) {
  const { shopId, keyword, categoryIds, followersMin, followersMax, gmvGroups, unitsGroups, starOnly, sort, gender, ageGroups, avgViewsMin, engagementMin, contentType } = query
  return JSON.stringify({ shopId, keyword: (keyword || '').trim(), categoryIds, followersMin, followersMax, gmvGroups, unitsGroups, starOnly, sort: !sort || sort === 'fit' || sort === 'fulfillment' ? 'gmv' : sort, gender, ageGroups, avgViewsMin, engagementMin, contentType })
}

function cleanRules(rules?: Partial<CreatorHubExclusions>): CreatorHubExclusions {
  const days = Math.max(0, Math.min(365, Math.round(Number(rules?.contactedDays ?? CREATOR_HUB_DEFAULT_EXCLUSIONS.contactedDays) || 0)))
  return { contactedDays: days, platformInvited: rules?.platformInvited ?? true, connected: rules?.connected ?? true, blocked: rules?.blocked ?? true, otherShopDays: Math.max(0, Math.min(365, Math.round(Number(rules?.otherShopDays) || 0))) }
}

/** 页面上正显示 TikTok 的滑块验证框（和邀约那边同一个判断） */
const VERIFY_SHOWN = `[...document.querySelectorAll('#captcha_container, .captcha_verify_container, .secsdk-captcha-drag-icon, .captcha-verify-container')].some((box) => box.offsetWidth > 0)`

export function createMarket(deps: MarketDeps) {
  const sessions = new Map<string, Session>()
  const chains = new Map<string, Chain>()
  const picks = new Map<string, CreatorHubPickProgress & { rows: CreatorHubPoolRow[]; stop: boolean }>()
  const imports = new Map<string, CreatorHubImportProgress & { stop: boolean }>()
  let lastRequestAt = 0
  /** 达人资料刚改过的店：读进来时算好的行要重算 */
  const stale = new Set<string>()

  /** 本店记录变了（拉黑、标签…）：读到的人重新合一遍 */
  function refreshRows(shopId: string) {
    if (!stale.delete(shopId)) return
    const own = [...chains.values()].filter((chain) => chain.shopId === shopId)
    const fresh = new Map<string, CreatorHubPoolRow>()
    for (const item of new Set([...sessions.values(), ...own.flatMap((chain) => chain.sessions)])) {
      if (item.shopId !== shopId) continue
      item.rows = deps.decorate(shopId, item.raw)
      for (const row of item.rows) fresh.set(row.id, row)
    }
    for (const chain of own) chain.rows = chain.rows.map((row) => fresh.get(row.id) || row)
  }

  async function contacted(shopId: string): Promise<Contacted> {
    const [marks, queued, links] = await Promise.all([deps.marks(shopId), deps.queued(shopId), deps.links(shopId)])
    return { marks, queued, links }
  }

  function session(query: CreatorHubMarketQuery) {
    const now = Date.now()
    for (const [key, item] of sessions) if (now - item.usedAt > SESSION_TTL_MS) sessions.delete(key)
    const key = sessionKey(query)
    let found = sessions.get(key)
    if (!found) {
      found = { key, shopId: query.shopId, query: { ...query }, raw: [], rows: [], ids: new Set(), cursor: { page: 0 }, done: false, pages: 0, usedAt: now }
      sessions.set(key, found)
    }
    found.usedAt = now
    return found
  }

  function chainOf(query: CreatorHubMarketQuery) {
    const now = Date.now()
    for (const [key, item] of chains) if (now - item.usedAt > SESSION_TTL_MS) chains.delete(key)
    const key = sessionKey(query)
    let found = chains.get(key)
    if (!found) {
      found = { key, shopId: query.shopId, sessions: [session(query)], queue: [], absorbed: new Map(), expanded: new Set(), ids: new Set(), rows: [], usedAt: now }
      chains.set(key, found)
    }
    found.usedAt = now
    for (const item of found.sessions) item.usedAt = now
    absorb(found)
    return found
  }

  /** 把每次搜索新读到的人合进来；读到底又被截断的搜索，拆开排到后面 */
  function absorb(chain: Chain) {
    refreshRows(chain.shopId)
    for (const item of chain.sessions) {
      const from = chain.absorbed.get(item.key) || 0
      for (const row of item.rows.slice(from)) {
        if (chain.ids.has(row.id)) continue
        chain.ids.add(row.id)
        chain.rows.push(row)
      }
      chain.absorbed.set(item.key, item.rows.length)
      if (item.done && item.raw.length >= MARKET_SPLIT_AT && !chain.expanded.has(item.key)) {
        chain.expanded.add(item.key)
        const known = new Set([...chain.sessions.map((one) => one.key), ...chain.queue.map(sessionKey)])
        for (const child of marketChildQueries(item.query)) {
          const childKey = sessionKey(child)
          if (known.has(childKey) || chain.sessions.length + chain.queue.length >= MARKET_SPLIT_MAX) continue
          known.add(childKey)
          chain.queue.push(child)
        }
      }
    }
  }

  function chainDone(chain: Chain) {
    return !chain.queue.length && chain.sessions.every((item) => item.done)
  }

  /** 接着读一页：当前这次搜索读完了就换下一个拆分条件 */
  async function readChain(chain: Chain) {
    let current = chain.sessions.find((item) => !item.done)
    while (!current && chain.queue.length) {
      const next = session(chain.queue.shift()!)
      chain.sessions.push(next)
      absorb(chain)
      if (!next.done) current = next
    }
    if (!current) return
    await readMore(current)
    absorb(chain)
  }

  /** 一分钟内读平台的时间点：快速选人这种连读，超过 30 次/分钟就放慢（12-18 实测一分钟读近 100 次会弹滑块） */
  const recentReads: number[] = []
  async function gap() {
    const now = Date.now()
    while (recentReads.length && now - recentReads[0] > 60_000) recentReads.shift()
    const slow = recentReads.length >= 30 ? 1500 : 0
    const wait = lastRequestAt + REQUEST_GAP_MS + slow + Math.round(Math.random() * (slow ? 800 : 300)) - now
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
    lastRequestAt = Date.now()
    recentReads.push(lastRequestAt)
  }


  /** 平台类目树（每个地区一份，一天刷新一次；读不到就按老写法只传一级 ID） */
  const trees = new Map<string, { at: number; tree: CategoryTree; list: CreatorHubMarketCategory[] }>()
  async function categoryTree(contents: WebContents, region: string, params: Record<string, string>) {
    const cached = trees.get(region)
    if (cached && Date.now() - cached.at < 86_400_000) return cached.tree
    try {
      const json = await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/creator/marketplace/option', query: params, body: { option_req_params_list: [{ option_type: 2 }] } })
      const tree = parseCategoryTree(json)
      if (Object.keys(tree).length) trees.set(region, { at: Date.now(), tree, list: parseCategoryList(json) })
      return tree
    } catch {
      return cached?.tree
    }
  }

  /** 平台限流：连续读太多次会回 code 10000；等一会儿重试，还不行就告诉用户过几分钟再试 */
  async function readMore(item: Session) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await readOnce(item)
      } catch (error) {
        if (!/API_DISCOVER:10000/.test(String((error as Error)?.message))) throw error
        if (attempt >= 2) throw new Error('CREATOR_HUB_MARKET_BUSY')
        console.log('[creator-hub] market busy, retry', { attempt: attempt + 1 })
        await new Promise((resolve) => setTimeout(resolve, attempt ? 8000 : 3000))
      }
    }
  }

  /** 从平台再读一页（20 人）进这个会话 */
  async function readOnce(item: Session) {
    if (item.done || !item.cursor) { item.done = true; return 0 }
    const shop = deps.shop(item.shopId)
    const params: Record<string, string> = { shop_region: shop.region }
    if (shop.shopId) params.oec_seller_id = shop.shopId
    const cursor = item.cursor
    try {
      return await deps.page(deps.target(shop), async (contents) => {
        await gap()
        const requestAt = Date.now()
        const json = await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/creator/marketplace/find', query: params, body: marketBody(item.query, cursor, item.query.categoryIds?.length ? await categoryTree(contents, shop.region, params) : undefined) })
        if (Date.now() - requestAt > 5000) console.log('[creator-hub] market read slow', { ms: Date.now() - requestAt })
        // 平台要拖滑块时搜索接口回 10000：看一眼页面上有没有验证框，有就让用户自己去验证
        if (Number(json?.code) === 10000 && await contents.mainFrame.executeJavaScript(VERIFY_SHOWN, true).catch(() => false)) throw new Error('CREATOR_HUB_MARKET_VERIFY')
        const parsed = parseDiscoverPage(json, shop.id)
        item.pages += 1
        // 平台到底公不公开履约率，看这一行就知道
        if (item.pages === 1) console.log('[creator-hub] market fulfillment', { people: parsed.rows.length, known: parsed.rows.filter((row) => row.marketFulfillmentRate != null).length, raw: JSON.stringify((json?.creator_profile_list || []).map((one: any) => one?.sample_fulfillment_rate).find((one: any) => one && typeof one === 'object' && 'value' in one) ?? null).slice(0, 80) })
        const fresh: CreatorHubPoolCreator[] = []
        for (const row of parsed.rows) {
          if (item.ids.has(row.id)) continue
          item.ids.add(row.id)
          fresh.push(row)
        }
        item.raw.push(...fresh)
        item.rows.push(...deps.decorate(shop.id, fresh))
        const added = fresh.length
        item.cursor = parsed.rows.length ? parsed.cursor : undefined
        item.done = !parsed.hasMore || !item.cursor
        return added
      })
    } catch (error) {
      if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) await deps.onLoginExpired(shop.id)
      throw error
    }
  }

  const goodsIn = (query: CreatorHubMarketQuery): GoodsKind[] => query.goods || []
  /** 读到的人加上适合程度、别的店往来；已经算过的不重算 */
  function prepare(chain: Chain, goods: GoodsKind[], known: Contacted) {
    const key = goods.join(',')
    let done = chain.prepared
    if (!done || done.goods !== key || done.links !== known.links || done.source !== chain.rows) done = chain.prepared = { goods: key, links: known.links, source: chain.rows, rows: [] }
    for (const row of chain.rows.slice(done.rows.length)) {
      const links = known.links.get(row.creatorId) || []
      const others = links.filter((link) => link.shopId !== chain.shopId)
      done.rows.push({ ...row, links: others.length ? others : undefined, fit: goods.length ? fitOf({ videos: row.topVideos, categories: row.categories, videoGmv: row.videoGmv, liveGmv: row.liveGmv, goods, links }) : undefined })
    }
    return done.rows
  }
  /** 谁排前面：规则见 shared/creatorPicks.ts */
  const byFit = (rows: CreatorHubPoolRow[]) => byPickRank(rows)
  /** 履约率高的在前，没读到的排最后；一样的看适合程度 */
  const byRate = (rows: CreatorHubPoolRow[]) => [...rows].sort((a, b) => (b.platformFulfillmentRate ?? -1) - (a.platformFulfillmentRate ?? -1) || pickRank(b) - pickRank(a))
  /** 平台排不了、要软件自己排的两种 */
  function localOrder(query: CreatorHubMarketQuery) {
    if (query.sort === 'fulfillment') return byRate
    return query.sort === 'fit' && goodsIn(query).length ? byFit : undefined
  }
  /** 每个页面现在要的是哪个条件：换了条件，旧的就不再往下读 */
  const wanted = new Map<string, string>()

  /** 按适合程度给前 want 个人：给过的不动，后读到的接在后面 */
  function inLocalOrder(chain: Chain, key: string, kept: CreatorHubPoolRow[], page: number, order: (rows: CreatorHubPoolRow[]) => CreatorHubPoolRow[]) {
    if (page === 1 || chain.served?.key !== key) chain.served = { key, ids: [] }
    const byId = new Map(kept.map((row) => [row.id, row]))
    const ids = chain.served!.ids.filter((id) => byId.has(id))
    const want = page * MARKET_PAGE_SIZE
    if (ids.length < want) {
      const given = new Set(ids)
      ids.push(...order(kept.filter((row) => !given.has(row.id))).slice(0, want - ids.length).map((row) => row.id))
    }
    chain.served!.ids = ids
    return ids.map((id) => byId.get(id)!)
  }

  function split(rows: CreatorHubPoolRow[], known: Contacted, rules: CreatorHubExclusions, query: CreatorHubMarketQuery) {
    let lowFulfillment = 0
    const kept: CreatorHubPoolRow[] = []
    const byReason: Record<CreatorHubExcludeReason, number> = { contacted: 0, queued: 0, platformInvited: 0, connected: 0, blocked: 0, otherShop: 0, own: 0 }
    const now = Date.now()
    const own = deps.own?.()
    for (const row of rows) {
      if (own?.(row)) { byReason.own += 1; continue }
      const reason = excludeReason(row, known.marks[row.id], rules, now, known.queued.has(row.creatorId))
      if (reason) byReason[reason] += 1
      else if (!fulfillmentOk(row.platformFulfillmentRate, query)) lowFulfillment += 1
      else kept.push(row)
    }
    return { kept, byReason, lowFulfillment }
  }

  const prefetching = new Set<string>()

  return {
    /** 达人广场的一页（page 从 1 开始）。不够就接着从平台读，给完后台预读下一页 */
    async browse(query: CreatorHubMarketQuery, rulesInput: Partial<CreatorHubExclusions> | undefined, page: number, options: { strong?: boolean; client?: string; quick?: boolean; settle?: boolean } = {}): Promise<CreatorHubMarketPage> {
      const { strong, client, quick, settle } = options
      const shop = deps.shop(query.shopId)
      const rules = cleanRules(rulesInput)
      const chain = chainOf({ ...query, shopId: shop.id })
      if (client && !strong) {
        if (wanted.size > 200) wanted.clear()
        wanted.set(client, chain.key)
      }
      /** 这个页面已经换了条件 */
      const gone = () => Boolean(client && wanted.has(client) && wanted.get(client) !== chain.key)
      const known = await contacted(shop.id)
      const want = Math.max(1, Math.round(page)) * MARKET_PAGE_SIZE
      const startedAt = Date.now()
      const goods = goodsIn(query)
      const order = localOrder(query)
      const look = () => split(prepare(chain, goods, known), known, rules, query)
      let view = look()
      const countFit = () => (goods.length ? view.kept.reduce((sum, row) => { sum[row.fit!.level] += 1; return sum }, { strong: 0, maybe: 0, weak: 0 } as Record<FitLevel, number>) : undefined)
      let reads = 0
      // 读够 12 次这页还不到半页（拆开后很多人重复或被排除）就再多读一些，别给一页空的
      const start0 = (Math.max(1, Math.round(page)) - 1) * MARKET_PAGE_SIZE
      if (strong) return { rows: byFit(view.kept.filter((row) => row.fit?.level === 'strong')), page: 1, pageSize: MARKET_PAGE_SIZE, loaded: chain.rows.length, excluded: chain.rows.length - view.kept.length - view.lowFulfillment, excludedByReason: view.byReason, kept: view.kept.length, hasMore: !chainDone(chain), splits: chain.sessions.length - 1, fit: countFit() }
      // quick：够一页就先给出去，界面随后用 settle 再读一点重新排
      for (; order && !quick && !gone() && reads < FIT_READS && view.kept.length < want + FIT_AHEAD && !chainDone(chain); reads += 1) {
        await readChain(chain)
        view = look()
      }
      for (; view.kept.length < want && !gone() && !chainDone(chain) && (reads < PAGE_READS || (view.kept.length < start0 + MARKET_PAGE_SIZE / 2 && reads < PAGE_READS_EMPTY)); reads += 1) {
        await readChain(chain)
        view = look()
      }
      console.log('[creator-hub] market page', { page, reads, ms: Date.now() - startedAt, loaded: chain.rows.length, kept: view.kept.length, searches: chain.sessions.length })
      const start = (Math.max(1, Math.round(page)) - 1) * MARKET_PAGE_SIZE
      const result: CreatorHubMarketPage = {
        rows: settle ? [] : (order ? inLocalOrder(chain, JSON.stringify([rules, goods, query.sort, query.fulfillMin, query.fulfillKnown]), view.kept, Math.max(1, Math.round(page)), order) : view.kept).slice(start, start + MARKET_PAGE_SIZE),
        page: Math.max(1, Math.round(page)),
        pageSize: MARKET_PAGE_SIZE,
        loaded: chain.rows.length,
        excluded: chain.rows.length - view.kept.length - view.lowFulfillment,
        lowFulfillment: view.lowFulfillment,
        withFulfillment: view.kept.reduce((sum, row) => sum + (row.platformFulfillmentRate != null ? 1 : 0), 0),
        unsettled: Boolean(order && quick && !settle && !chainDone(chain) && view.kept.length < want + FIT_AHEAD),
        excludedByReason: view.byReason,
        kept: view.kept.length,
        hasMore: !chainDone(chain),
        splits: chain.sessions.length - 1,
        fit: countFit(),
      }
      if (result.unsettled || gone()) return result
      const ahead = order ? FIT_BACK_AHEAD : MARKET_PAGE_SIZE
      // 后台预读下一页，翻页几乎不用等
      if (!chainDone(chain) && view.kept.length < want + ahead && !prefetching.has(chain.key)) {
        prefetching.add(chain.key)
        void inBackground(async () => {
          try {
            for (let reads = 0; reads < PAGE_READS && !gone() && !chainDone(chain) && look().kept.length < want + ahead; reads += 1) await readChain(chain)
          } catch { /* 预读失败不打扰用户，真翻页时会再读 */ } finally { prefetching.delete(chain.key) }
        })
      }
      return result
    },

    /** 快速选前 N 个：按当前条件在后台一页页读，边读边排除，够数就停（一次搜索给不全就拆开接着读） */
    startPick(query: CreatorHubMarketQuery, rulesInput: Partial<CreatorHubExclusions> | undefined, count: number): CreatorHubPickProgress {
      const shop = deps.shop(query.shopId)
      const running = picks.get(shop.id)
      if (running?.status === 'running') throw new Error('CREATOR_HUB_PICK_RUNNING')
      const target = Math.max(1, Math.min(MARKET_PICK_MAX, Math.round(Number(count) || 0)))
      const rules = cleanRules(rulesInput)
      const chain = chainOf({ ...query, shopId: shop.id })
      const count0 = () => ({ pages: chain.sessions.reduce((sum, item) => sum + item.pages, 0), batch: chain.sessions.length, batches: chain.sessions.length + chain.queue.length, hasMore: !chainDone(chain) })
      const job = { shopId: shop.id, status: 'running' as const, target, picked: 0, excluded: 0, ...count0(), startedAt: Date.now(), rows: [] as CreatorHubPoolRow[], stop: false }
      picks.set(shop.id, job)
      void (async () => {
        const state = picks.get(shop.id)!
        const known = await contacted(shop.id).catch((): Contacted => ({ marks: {}, queued: new Set(), links: new Map() }))
        const goods = goodsIn(query)
        const order = localOrder(query)
        const byRating = query.sort === 'fulfillment'
        const lookLimit = Math.max(600, target * FIT_PICK_LOOK)
        // 按适合程度选：不太适合的不要；很适合的够数就停，不够就翻到上限，拿可以试的补
        const look = () => {
          const value = split(prepare(chain, goods, known), known, rules, query)
          return order ? { ...value, kept: order(byRating ? value.kept : value.kept.filter((row) => row.fit!.level !== 'weak')) } : value
        }
        const enough = () => (order ? view.kept.length >= target && ((byRating ? (view.kept[target - 1]!.platformFulfillmentRate ?? 0) >= 0.8 : view.kept[target - 1]!.fit!.level === 'strong') || chain.rows.length >= lookLimit) || chain.rows.length >= lookLimit * 2 : view.kept.length >= target)
        let view = look()
        let busyRounds = 0
        const report = () => Object.assign(state, { picked: Math.min(target, view.kept.length), excluded: chain.rows.length - view.kept.length, ...count0() })
        try {
          while (!enough() && !state.stop && !chainDone(chain)) {
            try {
              await readChain(chain)
              busyRounds = 0
            } catch (error) {
              // 限流：歇 30 秒再接着读，最多歇 3 次
              if (String((error as Error)?.message) !== 'CREATOR_HUB_MARKET_BUSY' || busyRounds >= 3) throw error
              busyRounds += 1
              Object.assign(state, { waiting: true })
              for (let waited = 0; waited < 30 && !state.stop; waited += 1) await new Promise((resolve) => setTimeout(resolve, 1000))
              Object.assign(state, { waiting: false })
            }
            view = look()
            report()
          }
          state.rows = view.kept.slice(0, target)
          report()
          Object.assign(state, { picked: state.rows.length, status: state.stop ? 'stopped' : 'done', finishedAt: Date.now() })
        } catch (error) {
          // 读到一半失败：已经读到的人也给出来
          state.rows = view.kept.slice(0, target)
          Object.assign(state, isQueueCancelled(error) ? { picked: state.rows.length, status: 'stopped', finishedAt: Date.now() } : { picked: state.rows.length, status: 'failed', error: String((error as Error)?.message || error), finishedAt: Date.now() })
        }
      })()
      const { rows: _rows, stop: _stop, ...progress } = job
      return progress
    },

    pickProgress(shopId: string): CreatorHubPickProgress | null {
      const job = picks.get(shopId)
      if (!job) return null
      const { rows: _rows, stop: _stop, ...progress } = job
      return progress
    },

    stopPick(shopId: string) {
      const job = picks.get(shopId)
      if (job?.status !== 'running') return
      job.stop = true
      cancelPageAsk('market-pick')
    },

    /** 选好的人（读完或停下后拿一次） */
    pickResult(shopId: string): CreatorHubPoolRow[] {
      const job = picks.get(shopId)
      if (!job || job.status === 'running') return []
      return job.rows
    },

    /** 导入指定达人：账号按平台搜索找（账号完全一样才算），ID 先读主页拿到账号再搜 */
    startImport(shopId: string, text: string): CreatorHubImportProgress {
      const shop = deps.shop(shopId)
      const running = imports.get(shop.id)
      if (running?.status === 'running') throw new Error('CREATOR_HUB_IMPORT_RUNNING')
      const parsed = parseCreatorTokens(text)
      const tokens = parsed.tokens.slice(0, 300)
      if (!tokens.length) throw new Error('CREATOR_HUB_IMPORT_EMPTY')
      const job: CreatorHubImportProgress & { stop: boolean } = { shopId: shop.id, status: 'running', total: tokens.length, checked: 0, found: [], missed: [], duplicates: parsed.duplicates, invalid: parsed.invalid, startedAt: Date.now(), stop: false }
      imports.set(shop.id, job)
      const params: Record<string, string> = { shop_region: shop.region }
      if (shop.shopId) params.oec_seller_id = shop.shopId
      void (async () => {
        const seen = new Set<string>()
        try {
          for (const token of tokens) {
            if (job.stop) break
            try {
              const row = await deps.page(deps.target(shop), async (contents) => {
                let handle = token.kind === 'handle' ? token.value : ''
                if (token.kind === 'id') {
                  await gap()
                  handle = (parseProfile(await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/creator/marketplace/profile', query: params, body: profileBody(token.value) })).handle || '').toLowerCase()
                  if (!handle) return null
                }
                await gap()
                const json = await pageApi(contents, { method: 'POST', path: '/api/v1/oec/affiliate/creator/marketplace/find', query: params, body: marketBody({ shopId: shop.id, keyword: handle, sort: 'relevance' }) })
                return parseDiscoverPage(json, shop.id).rows.find((item) => item.handle.toLowerCase() === handle || item.creatorId === token.value) || null
              })
              if (!row) job.missed.push({ raw: token.raw, reason: 'not_found' })
              else if (seen.has(row.id)) job.duplicates += 1
              else { seen.add(row.id); job.found.push(row) }
            } catch (error) {
              // 排队时点了停下：这个人还没查，不算没找到
              if (isQueueCancelled(error)) { job.stop = true; break }
              if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) { await deps.onLoginExpired(shop.id); throw error }
              job.missed.push({ raw: token.raw, reason: 'failed' })
            }
            job.checked += 1
          }
          Object.assign(job, { status: job.stop ? 'stopped' : 'done', finishedAt: Date.now() })
        } catch (error) {
          Object.assign(job, { status: 'failed', error: String((error as Error)?.message || error), finishedAt: Date.now() })
        }
      })()
      const { stop: _stop, ...progress } = job
      return progress
    },

    importProgress(shopId: string): CreatorHubImportProgress | null {
      const job = imports.get(shopId)
      if (!job) return null
      const { stop: _stop, ...progress } = job
      return progress
    },

    stopImport(shopId: string) {
      const job = imports.get(shopId)
      if (job?.status !== 'running') return
      job.stop = true
      cancelPageAsk('market-import')
    },

    /** 导入结果交出去后清掉 */
    clearImport(shopId: string) {
      const job = imports.get(shopId)
      if (job && job.status !== 'running') imports.delete(shopId)
    },

    /** 平台的两级类目（一天读一次） */
    async categories(shopId: string): Promise<CreatorHubMarketCategory[]> {
      const shop = deps.shop(shopId)
      const cached = trees.get(shop.region)
      if (cached && Date.now() - cached.at < 86_400_000) return cached.list
      const params: Record<string, string> = { shop_region: shop.region }
      if (shop.shopId) params.oec_seller_id = shop.shopId
      await deps.page(deps.target(shop), async (contents) => { await gap(); await categoryTree(contents, shop.region, params) })
      return trees.get(shop.region)?.list || []
    },

    /** 提前打开这个店的隐藏后台页（进「选达人」时就开，第一页能快几秒） */
    async warm(shopId: string) {
      const shop = deps.shop(shopId)
      await deps.page(deps.target(shop), async () => undefined).catch(() => undefined)
    },

    /** 达人资料改了：下次翻页 / 选人按新资料来 */
    profileChanged(shopId: string) { stale.add(shopId) },

    /** 会话里读到的人（存进达人库时用平台原始数据） */
    rawRows(shopId: string, ids: string[]): CreatorHubPoolCreator[] {
      const want = new Set(ids)
      const out = new Map<string, CreatorHubPoolCreator>()
      for (const item of sessions.values()) if (item.shopId === shopId) for (const row of item.raw) if (want.has(row.id)) out.set(row.id, row)
      for (const job of imports.values()) if (job.shopId === shopId) for (const row of job.found) if (want.has(row.id)) out.set(row.id, row)
      return [...out.values()]
    },
  }
}
