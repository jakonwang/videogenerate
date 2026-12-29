// 达人中心第一期「找人」：达人广场实时查询、排除规则、快速选前 N 个、指定达人导入、名单、导出。
// 纯函数和类型（主进程、界面、测试共用）。
import { CREATOR_HUB_MARKET_CATEGORIES, type CreatorHubCrmRow, type CreatorHubPoolCreator, type CreatorHubPoolRow } from './creatorHub'
import type { OutreachMark } from './creatorOutreach'
import type { FitLevel, GoodsKind } from './creatorFit'

// ===== 达人广场查询 =====

/** 排序：平台「Find creators」页的排序选项和它发的 algorithm 值（12-18 在卖家中心实录） */
/** fit（适合程度）、fulfillment（履约率）是软件自己排的：平台按成交额给人，读到的人里适合的排前面 */
export type CreatorHubMarketSort = 'fit' | 'fulfillment' | 'relevance' | 'gmv' | 'units' | 'followers' | 'avgViews' | 'engagement'
export const CREATOR_HUB_MARKET_SORTS: CreatorHubMarketSort[] = ['fit', 'fulfillment', 'gmv', 'units', 'followers', 'avgViews', 'engagement', 'relevance']
export const MARKET_SORT_ALGORITHM: Record<CreatorHubMarketSort, number> = { fit: 18, fulfillment: 18, relevance: 1, gmv: 18, units: 20, followers: 26, avgViews: 24, engagement: 22 }

/** 受众年龄段（平台 follower_age_groups 的取值） */
export const CREATOR_HUB_AGE_GROUPS = [
  { id: 1, label: '18–24' },
  { id: 2, label: '25–34' },
  { id: 3, label: '35–44' },
  { id: 4, label: '45–54' },
  { id: 5, label: '55+' },
] as const

/** 达人广场的筛选条件，一一对应平台自己的 filter_params */
export type CreatorHubMarketQuery = {
  shopId: string
  keyword?: string
  /** 一级类目编号，或者「一级:二级」 */
  categoryIds?: string[]
  /** 要带的货：按这个判断适不适合（不发给平台） */
  goods?: GoodsKind[]
  followersMin?: number
  followersMax?: number
  gmvGroups?: number[]
  unitsGroups?: number[]
  starOnly?: boolean
  sort?: CreatorHubMarketSort
  /** 受众以女性 / 男性为主（≥50%） */
  gender?: 'female' | 'male'
  ageGroups?: number[]
  avgViewsMin?: number
  /** 互动率下限，单位 %（3 = 3%） */
  engagementMin?: number
  contentType?: 'video' | 'live'
  /** 平台履约率至少多少（0..1）；软件自己筛，平台没有这个条件 */
  fulfillMin?: number
  /** 只要读到履约率的人；不选时没读到的也留着，只在表里标出来 */
  fulfillKnown?: boolean
}

/** 履约率够不够：没读到的默认留下，不当成 0 */
export function fulfillmentOk(rate: number | undefined, query: Pick<CreatorHubMarketQuery, 'fulfillMin' | 'fulfillKnown'>) {
  if (rate == null) return !query.fulfillKnown
  return rate >= (query.fulfillMin || 0)
}

/** 「不发给」规则：默认全开，别把额度浪费在已经联系过的人身上 */
export type CreatorHubExclusions = {
  /** 本店在 KLIPMILL 里 N 天内邀约 / 私信过，或者正在邀约队列里（0 = 不排除） */
  contactedDays: number
  /** 平台标记「90 天内被本店邀约过」（也包括在别的工具、平台后台发的邀约） */
  platformInvited: boolean
  /** 已建联 / 已合作：申请过本店样品、和本店合作过 */
  connected: boolean
  blocked: boolean
  /** 我们别的店 N 天内邀约 / 私信过（0 = 不排除） */
  otherShopDays: number
}
export const CREATOR_HUB_DEFAULT_EXCLUSIONS: CreatorHubExclusions = { contactedDays: 30, platformInvited: true, connected: true, blocked: true, otherShopDays: 0 }
export const CREATOR_HUB_CONTACTED_DAY_OPTIONS = [7, 30, 90] as const

export type CreatorHubExcludeReason = 'contacted' | 'queued' | 'platformInvited' | 'connected' | 'blocked' | 'otherShop' | 'own'

/** 这个达人按规则该不该排除，排除的话是因为什么；queued = 正在邀约队列里，跟着「N 天内联系过」这条规则走 */
export function excludeReason(row: Pick<CreatorHubPoolRow, 'invitedIn90d' | 'collaborated' | 'ourSamples' | 'blocked' | 'blockedByShop' | 'links'>, mark: OutreachMark | undefined, rules: CreatorHubExclusions, now = Date.now(), queued = false): CreatorHubExcludeReason | null {
  if (rules.blocked && (row.blocked || row.blockedByShop)) return 'blocked'
  if (rules.connected && (row.collaborated || row.ourSamples > 0)) return 'connected'
  if (rules.contactedDays > 0) {
    const since = now - rules.contactedDays * 86_400_000
    const last = Math.max(mark?.invitedAt || 0, mark?.messagedAt || 0)
    if (last >= since) return 'contacted'
    if (queued) return 'queued'
  }
  if (rules.platformInvited && row.invitedIn90d) return 'platformInvited'
  if (rules.otherShopDays > 0) {
    const since = now - rules.otherShopDays * 86_400_000
    if (row.links?.some((link) => Math.max(link.invitedAt || 0, link.messagedAt || 0) >= since)) return 'otherShop'
  }
  return null
}

/** 一页的大小：平台每次最多给 20 个，界面一页 = 2 次请求 */
export const MARKET_PAGE_SIZE = 40
export const MARKET_PICK_MAX = 5000

/**
 * 平台每次搜索最多给 1300 多人（12-18 实测：不加筛选翻到 1343 人就说没有更多了）。
 * 一次搜索读到这么多还到底了，就说明是被截断了：拆成几次更窄的搜索接着读（同一个人只算一次）。
 */
export const MARKET_SPLIT_AT = 1000
/** 一个查询最多拆成这么多次搜索（够翻几十万人，再多没意义） */
export const MARKET_SPLIT_MAX = 400
const FOLLOWER_EDGES = [1_000, 3_000, 10_000, 30_000, 100_000, 300_000, 1_000_000]

/**
 * 被截断的搜索拆成更窄的几次：先按类目（没选类目 = 每个类目各搜一次，选了多个 = 一个个搜），
 * 已经是单个类目就按粉丝数分段，分段还被截断就再对半分。拆不动了返回空。
 */
export function marketChildQueries(query: CreatorHubMarketQuery): CreatorHubMarketQuery[] {
  const categories = (query.categoryIds || []).filter(Boolean)
  if (categories.length !== 1) return (categories.length ? categories : CREATOR_HUB_MARKET_CATEGORIES.map((item) => item.id)).map((id) => ({ ...query, categoryIds: [id] }))
  const min = Math.max(0, Math.round(Number(query.followersMin) || 0))
  const rawMax = Math.round(Number(query.followersMax) || 0)
  const max = rawMax > min ? rawMax : Infinity
  let edges = [min, ...FOLLOWER_EDGES.filter((edge) => edge > min && edge < max), max]
  if (edges.length === 2) {
    if (max === Infinity) edges = min > 0 ? [min, min * 3, Infinity] : []
    else if (max - min >= 200) edges = [min, Math.round(Math.sqrt(Math.max(1, min) * max)), max]
    else edges = []
    if (edges.length === 3 && !(edges[1] > edges[0] && edges[1] < edges[2])) edges = []
  }
  const out: CreatorHubMarketQuery[] = []
  for (let i = 0; i + 1 < edges.length; i += 1) out.push({ ...query, followersMin: edges[i] || undefined, followersMax: edges[i + 1] === Infinity ? undefined : edges[i + 1] })
  return out
}

export type CreatorHubMarketPage = {
  rows: CreatorHubPoolRow[]
  page: number
  pageSize: number
  /** 已经从平台读到的人数（含被排除的） */
  loaded: number
  /** 已读到的人里被排除了多少；这一页附近被排除了多少 */
  excluded: number
  excludedByReason: Record<CreatorHubExcludeReason, number>
  /** 符合条件（没被排除）的人数，读到哪算到哪 */
  kept: number
  /** 平台还有没有更多 */
  hasMore: boolean
  /** 平台一次搜索给不全，已经自动拆成几次搜索接着读（0 = 没拆） */
  splits?: number
  /** 因为履约率不够（或只看读到的）没显示的人数 */
  lowFulfillment?: number
  /** 没被排除的人里读到履约率的有几位 */
  withFulfillment?: number
  /** 先给了一页，还值得再读一点重新排 */
  unsettled?: boolean
  /** 没被排除的人里：很适合 / 可以试 / 不太适合各多少（没选要带的货就没有） */
  fit?: Record<FitLevel, number>
}

/** 平台类目（两级）；name 是平台给的名字，没给就是空的 */
export type CreatorHubMarketCategory = { id: string; name: string; children: Array<{ id: string; name: string }> }
/** 找人页打开时要的：这家店主要卖什么、平台类目 */
export type CreatorHubMarketMeta = { goods: GoodsKind[]; categories?: CreatorHubMarketCategory[] }

// ===== 快速选前 N 个 / 导入：后台任务进度 =====

export type CreatorHubJobStatus = 'running' | 'done' | 'stopped' | 'failed'
export type CreatorHubPickProgress = {
  shopId: string
  status: CreatorHubJobStatus
  target: number
  picked: number
  excluded: number
  pages: number
  hasMore: boolean
  /** 一次搜索给不全时拆开接着读：现在是第几次搜索 / 目前一共要搜几次 */
  batch?: number
  batches?: number
  /** 平台说太频繁，正在歇一会儿 */
  waiting?: boolean
  startedAt: number
  finishedAt?: number
  error?: string
}

// ===== 指定达人导入 =====

export type CreatorHubImportToken = { raw: string; kind: 'handle' | 'id'; value: string }

/** 从粘贴的文字里认出账号（@xxx / 主页链接 / 纯账号）和达人 ID（一长串数字），去重 */
export function parseCreatorTokens(text: string): { tokens: CreatorHubImportToken[]; duplicates: number; invalid: string[] } {
  const parts = String(text || '').split(/[\s,;，；、|]+/).map((item) => item.trim()).filter(Boolean)
  const seen = new Set<string>()
  const tokens: CreatorHubImportToken[] = []
  const invalid: string[] = []
  let duplicates = 0
  for (const raw of parts) {
    let token: CreatorHubImportToken | null = null
    const link = /tiktok\.com\/@([A-Za-z0-9._]{2,24})/i.exec(raw)
    if (link) token = { raw, kind: 'handle', value: link[1].toLowerCase() }
    else if (/^\d{15,22}$/.test(raw)) token = { raw, kind: 'id', value: raw }
    else {
      const handle = raw.replace(/^@/, '')
      if (/^[A-Za-z0-9._]{2,24}$/.test(handle) && /[A-Za-z]/.test(handle)) token = { raw, kind: 'handle', value: handle.toLowerCase() }
    }
    if (!token) { if (!/^https?:/i.test(raw) || raw.length < 200) invalid.push(raw.slice(0, 60)); continue }
    const key = `${token.kind}:${token.value}`
    if (seen.has(key)) { duplicates += 1; continue }
    seen.add(key)
    tokens.push(token)
  }
  return { tokens, duplicates, invalid }
}

/** Excel / CSV 读出来的表格：找出像账号 / 链接 / ID 的那一列，把它拼成文字交给 parseCreatorTokens */
export function tokensTextFromTable(rows: unknown[][]): string {
  if (!rows.length) return ''
  const width = Math.max(...rows.map((row) => row.length))
  let best = -1
  let bestHits = 0
  for (let col = 0; col < width; col += 1) {
    let hits = 0
    for (const row of rows.slice(0, 200)) {
      const cell = String(row[col] ?? '').trim()
      if (/tiktok\.com\/@|^@[A-Za-z0-9._]{2,24}$|^\d{15,22}$/.test(cell)) hits += 1
    }
    if (hits > bestHits) { best = col; bestHits = hits }
  }
  if (best < 0) {
    // 没有明显的列：看表头里写着账号 / handle / username 的那一列
    const header = rows[0].map((cell) => String(cell ?? '').toLowerCase())
    best = header.findIndex((cell) => /handle|username|account|账号|帐号|tai khoan|tài khoản|creator/.test(cell))
    if (best < 0) return ''
    return rows.slice(1).map((row) => String(row[best] ?? '')).join('\n')
  }
  // 第一行是表头（不像账号 / 链接 / ID）就跳过，免得算成「认不出」
  const looks = (cell: unknown) => /tiktok\.com\/@|^@?[A-Za-z0-9._]{2,24}$|^\d{15,22}$/.test(String(cell ?? '').trim())
  const header = (cell: unknown) => /^(link|links|url|handle|handles|username|user|account|id|creator|creators|tiktok|name|kol|koc)$/i.test(String(cell ?? '').trim())
  return rows.filter((row, index) => index > 0 || (looks(row[best]) && !header(row[best]))).map((row) => String(row[best] ?? '')).join('\n')
}

export type CreatorHubImportMiss = { raw: string; reason: 'not_found' | 'failed' }
export type CreatorHubImportProgress = {
  shopId: string
  status: CreatorHubJobStatus
  total: number
  checked: number
  found: CreatorHubPoolCreator[]
  missed: CreatorHubImportMiss[]
  duplicates: number
  invalid: string[]
  startedAt: number
  finishedAt?: number
  error?: string
}

// ===== 名单（达人库） =====

export type CreatorHubList = { id: string; name: string; createdAt: number; updatedAt: number; /** 按条件建的名单（第五期）：有条件就按条件自动算人 */ filter?: import('./creatorLedger').LedgerFilter }
export type CreatorHubListSummary = CreatorHubList & { count: number }

// ===== 我的达人 =====

/** 往来走到哪一步：邀约 → 样品 → 视频 → 出单 → 复投 */
export type CreatorHubJourney = { invited: boolean; sample: boolean; video: boolean; order: boolean; repeat: boolean }
export type CreatorHubMySegment = 'all' | 'sampled' | 'noVideo' | 'posted' | 'ordered' | 'replied' | 'contact' | 'quiet'
export const CREATOR_HUB_MY_SEGMENTS: CreatorHubMySegment[] = ['all', 'sampled', 'noVideo', 'posted', 'ordered', 'replied', 'contact', 'quiet']

export type CreatorHubMyRow = CreatorHubCrmRow & {
  journey: CreatorHubJourney
  lastAt?: number
  lastKind?: 'invite' | 'message' | 'sample' | 'order'
  replied: boolean
  /** 有寄过样但到现在还没发视频 */
  waitingVideo: boolean
  /** 存了 Zalo / 电话 / 邮箱，或者平台说他留了联系方式 */
  hasContact?: boolean
  /** 平台履约率（0..1），没读到就没有 */
  platformFulfillmentRate?: number
  /** 从达人库补上的类目和受众（找相似用） */
  categories?: string[]
  topGender?: { key: string; share?: number }
}

/** 我的达人：把 CRM（样品 / 带货）和邀约私信记录、联系记录合起来，算出往来进度和分组 */
export function buildMyCreators(crm: CreatorHubCrmRow[], marks: Record<string, OutreachMark>, replied: Set<string>, now = Date.now()): CreatorHubMyRow[] {
  const rows: CreatorHubMyRow[] = []
  const keys = new Set<string>()
  for (const row of crm) {
    keys.add(row.key)
    const mark = marks[row.key]
    const invited = Boolean(mark?.invitedAt || mark?.messagedAt) || row.samplesShipped > 0 || Boolean(row.lastAppliedAt)
    const sample = row.samplesShipped > 0 || Boolean(row.lastAppliedAt)
    const video = row.videos > 0 || row.lives > 0
    const order = row.orders > 0 || row.gmv > 0
    const repeat = order && row.samplesShipped >= 2
    const candidates: Array<[number | undefined, CreatorHubMyRow['lastKind']]> = [[mark?.invitedAt, 'invite'], [mark?.messagedAt, 'message'], [row.lastAppliedAt, 'sample']]
    const [lastAt, lastKind] = candidates.filter(([at]) => at).sort((a, b) => (b[0] || 0) - (a[0] || 0))[0] || [undefined, undefined]
    rows.push({ ...row, journey: { invited, sample, video, order, repeat }, lastAt, lastKind: order && !lastKind ? 'order' : lastKind, replied: replied.has(row.key), waitingVideo: sample && row.samplesShipped > 0 && !video })
  }
  // 只被我们邀约 / 私信过、还没有样品和带货记录的人也算「我的达人」
  for (const [key, mark] of Object.entries(marks)) {
    if (keys.has(key)) continue
    const lastAt = Math.max(mark.invitedAt || 0, mark.messagedAt || 0) || undefined
    rows.push({
      key, shopId: mark.shopId, creatorId: mark.creatorId, creatorHandle: '', creatorNickname: '', followers: 0, gmv: 0, commission: 0, orders: 0, videos: 0, lives: 0,
      samplesShipped: 0, fulfilled: 0, overdue: 0, sampleCost: 0, score: 0, tier: 'C', tags: [], blocked: false,
      journey: { invited: true, sample: false, video: false, order: false, repeat: false },
      lastAt, lastKind: (mark.messagedAt || 0) > (mark.invitedAt || 0) ? 'message' : 'invite', replied: replied.has(key), waitingVideo: false,
    })
  }
  void now
  return rows.sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0) || b.gmv - a.gmv)
}

export function inMySegment(row: CreatorHubMyRow, segment: CreatorHubMySegment, now = Date.now()) {
  if (segment === 'sampled') return row.journey.sample
  if (segment === 'noVideo') return row.waitingVideo
  if (segment === 'posted') return row.journey.video
  if (segment === 'ordered') return row.journey.order
  if (segment === 'replied') return row.replied
  if (segment === 'contact') return Boolean(row.hasContact)
  if (segment === 'quiet') return !row.lastAt || now - row.lastAt > 30 * 86_400_000
  return true
}

// ===== 找相似 =====

/**
 * 找相似：拿一个好达人当样子，去达人广场找同类目、粉丝差不多（一半到两倍）、受众性别一样的人。
 * 平台没有现成的「相似达人」接口，就用达人广场的筛选来找。
 */
export function similarQuery(seed: { followers?: number; categories?: string[]; topGender?: { key: string; share?: number } }): Partial<CreatorHubMarketQuery> {
  const query: Partial<CreatorHubMarketQuery> = {}
  const names = new Set((seed.categories || []).map((name) => name.trim().toLowerCase()))
  const ids = CREATOR_HUB_MARKET_CATEGORIES.filter((item) => names.has(item.name.toLowerCase())).map((item) => item.id).slice(0, 2)
  if (ids.length) query.categoryIds = ids
  const followers = Math.round(Number(seed.followers) || 0)
  if (followers > 0) {
    query.followersMin = Math.max(0, Math.round(followers / 2 / 100) * 100)
    query.followersMax = Math.round((followers * 2) / 100) * 100
  }
  const share = seed.topGender?.share
  if (seed.topGender && share != null && share >= 0.6) query.gender = /female|女|nữ/i.test(seed.topGender.key) ? 'female' : /male|男|nam/i.test(seed.topGender.key) ? 'male' : undefined
  if (!query.gender) delete query.gender
  return query
}

// ===== 竞品达人（竞店分析里给对手带货的人） =====

export type CreatorHubCompetitorCreator = { handle: string; name: string; followers: number; sold: number; avatar?: string }
export type CreatorHubCompetitorShop = { sellerId: string; name: string; at: number; creators: CreatorHubCompetitorCreator[] }

// ===== 导出 =====

export type CreatorHubExportField = 'name' | 'link' | 'followers' | 'categories' | 'gmv' | 'units' | 'avgViews' | 'fulfillment' | 'audience' | 'zalo' | 'phone' | 'email' | 'relation' | 'sources' | 'tags' | 'score'
export const CREATOR_HUB_EXPORT_FIELDS: CreatorHubExportField[] = ['name', 'link', 'followers', 'categories', 'gmv', 'units', 'avgViews', 'fulfillment', 'audience', 'zalo', 'phone', 'email', 'relation', 'sources', 'tags', 'score']
export const CREATOR_HUB_EXPORT_DEFAULT: CreatorHubExportField[] = ['name', 'link', 'followers', 'categories', 'gmv', 'units', 'fulfillment', 'zalo', 'phone', 'email', 'relation']

/** 导出一行：表头和值都由界面按当前语言算好，主进程只负责写文件 */
export type CreatorHubExportInput = { fileName: string; format: 'xlsx' | 'csv'; header: string[]; rows: Array<Array<string | number>> }
