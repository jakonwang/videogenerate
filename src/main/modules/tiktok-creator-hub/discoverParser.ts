// Creator marketplace search (affiliate "Find creators"): request body and response parsing.
import type { CreatorHubDiscoverQuery, CreatorHubPoolCreator, CreatorHubTopVideo } from '../../../shared/creatorHub'
import { MARKET_SORT_ALGORITHM, type CreatorHubMarketCategory, type CreatorHubMarketQuery } from '../../../shared/creatorHubFind'

/** The marketplace rejects pages larger than 20 (code 98001004). */
export const DISCOVER_PAGE_SIZE = 20
export const DISCOVER_MAX_PAGES = 10

export type DiscoverCursor = { page: number; searchKey?: string; nextItemCursor?: number }

/** Platform fields are mostly wrapped as `{ value, is_authorized, status }`; a wrapper without `value` means "not disclosed". */
function val(field: unknown): any {
  if (field && typeof field === 'object' && !Array.isArray(field)) return 'value' in (field as object) ? (field as { value: unknown }).value : undefined
  return field
}
function num(value: unknown) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 平台类目树：一级类目 ID → 二级类目 ID（marketplace/option，option_type 2） */
export type CategoryTree = Record<string, string[]>

/** 类目两级列表；平台字段名没有文档，名字常见的几种写法都认，认不出就留空（界面不显示没名字的） */
export function parseCategoryList(json: any): CreatorHubMarketCategory[] {
  const list = json?.options?.['2']?.option_list ?? json?.options?.[2]?.option_list
  const nameOf = (item: any) => {
    const raw = [item?.name, item?.option_name, item?.local_name, item?.label, item?.text, item?.title, item?.value].map((one) => (one && typeof one === 'object' ? one.value : one)).find((one) => typeof one === 'string' && one.trim() && !/^\d+$/.test(one.trim()))
    return raw ? String(raw).trim().slice(0, 80) : ''
  }
  const clean = (rows: any): any[] => (Array.isArray(rows) ? rows : []).filter((item) => /^\d+$/.test(String(item?.id || '')))
  return clean(list).map((item) => ({ id: String(item.id), name: nameOf(item), children: clean(item.option_children).map((child) => ({ id: String(child.id), name: nameOf(child) })) }))
}

/** 读 marketplace/option 的返回，整理成类目树 */
export function parseCategoryTree(json: any): CategoryTree {
  const list = json?.options?.['2']?.option_list ?? json?.options?.[2]?.option_list
  const tree: CategoryTree = {}
  for (const item of Array.isArray(list) ? list : []) {
    const id = String(item?.id || '')
    if (!/^\d+$/.test(id)) continue
    tree[id] = (Array.isArray(item?.option_children) ? item.option_children : []).map((child: any) => String(child?.id || '')).filter((child: string) => /^\d+$/.test(child))
  }
  return tree
}

/**
 * 类目筛选：平台要「一级 ID + 二级 ID」成对传，只给一级 ID 会被忽略（12-18 读卖家中心页面代码确认）。
 * 选了整个一级类目 = 它下面每个二级类目各一对，和页面自己的做法一样。
 */
export function categoryFilter(ids: string[], tree?: CategoryTree) {
  const list: Array<{ string_list: string[] }> = []
  for (const id of ids) {
    // 只选了某个二级类目：「一级:二级」
    const [parent, child] = id.split(':')
    if (child) { list.push({ string_list: [parent, child] }); continue }
    const children = tree?.[id]
    if (children?.length) children.forEach((child) => list.push({ string_list: [id, child] }))
    else list.push({ string_list: [id] })
  }
  return list
}

export function discoverBody(query: CreatorHubDiscoverQuery, cursor: DiscoverCursor = { page: 0 }, tree?: CategoryTree) {
  const filter: Record<string, unknown> = {}
  const categories = (query.categoryIds || []).map(String).filter((id) => /^\d+(:\d+)?$/.test(id))
  if (categories.length) filter.category_list = categoryFilter(categories, tree)
  const min = Math.max(0, Math.round(Number(query.followersMin) || 0))
  const max = Math.round(Number(query.followersMax) || 0)
  if (min > 0 || max > 0) filter.follower_filter = { left_bound: min, right_bound: max > min ? max : -1 }
  const groups = (list?: number[], top = 5) => [...new Set((list || []).map(Number).filter((id) => Number.isInteger(id) && id >= 1 && id <= top))]
  const gmv = groups(query.gmvGroups, 5)
  if (gmv.length) filter.gmv_group_v2 = gmv
  const units = groups(query.unitsGroups, 4)
  if (units.length) filter.units_sold_group = units
  if (query.starOnly) filter.is_rising_star = true
  const pagination: Record<string, unknown> = { size: DISCOVER_PAGE_SIZE, page: cursor.page }
  if (cursor.searchKey) pagination.search_key = cursor.searchKey
  if (cursor.nextItemCursor != null) pagination.next_item_cursor = cursor.nextItemCursor
  return { query: String(query.keyword || '').trim().slice(0, 100), pagination, filter_params: filter, algorithm: 1 }
}

/**
 * 达人广场（实时翻平台）用的请求体：在 discoverBody 的基础上加排序和受众 / 表现类筛选。
 * 字段名和取值是 12-18 在卖家中心「Find creators」页实录的：
 * 年龄 follower_age_groups（1=18-24 … 5=55+）、女性为主 gender_filter {gender:3, percentage:5000}、
 * 平均播放 video_avg_views、互动率 video_avg_engagement（3% = 300）、内容类型 content_label（1=视频）。
 */
export function marketBody(query: CreatorHubMarketQuery, cursor: DiscoverCursor = { page: 0 }, tree?: CategoryTree) {
  const body = discoverBody(query, cursor, tree) as { query: string; pagination: Record<string, unknown>; filter_params: Record<string, unknown>; algorithm: number }
  const filter = body.filter_params
  const ages = [...new Set((query.ageGroups || []).map(Number).filter((id) => Number.isInteger(id) && id >= 1 && id <= 5))]
  if (ages.length) filter.follower_age_groups = ages
  if (query.gender) filter.gender_filter = { gender: query.gender === 'female' ? 3 : 2, percentage: 5000 }
  const views = Math.round(Number(query.avgViewsMin) || 0)
  if (views > 0) filter.video_avg_views = { left_bound: views, right_bound: -1 }
  const engagement = Math.round((Number(query.engagementMin) || 0) * 100)
  if (engagement > 0) filter.video_avg_engagement = { left_bound: engagement, right_bound: -1 }
  if (query.contentType) filter.content_label = query.contentType === 'video' ? 1 : 2
  body.algorithm = MARKET_SORT_ALGORITHM[query.sort || 'gmv'] || 1
  return body
}

function topVideos(raw: unknown): CreatorHubTopVideo[] {
  const list = val(raw)
  if (!Array.isArray(list)) return []
  return list.slice(0, 5).map((item: any) => ({
    itemId: String(item?.item_id || item?.video?.id || ''),
    title: String(item?.name || '').trim().slice(0, 200),
    plays: num(item?.play_cnt) || 0,
    likes: num(item?.like_cnt) || 0,
    comments: num(item?.comment_cnt) || 0,
    postedAt: num(item?.release_date) ? Number(item.release_date) * 1000 : undefined,
    products: Array.isArray(item?.video_products) ? item.video_products.map((product: any) => String(product?.name || '')).filter(Boolean).slice(0, 3) : [],
  })).filter((video) => video.itemId)
}

/**
 * 样品履约率。写法没有文档，几种都认：「85%」、0.85、85、8500（万分之几，和互动率一样）。
 * 0 分不清是真的 0 还是没寄过，按没读到算。
 */
export function parseFulfillmentRate(raw: unknown) {
  const value = val(raw)
  const text = String((value && typeof value === 'object' ? (value as { value?: unknown }).value : value) ?? '').trim()
  const parsed = Number(text.replace('%', '').replace(',', '.'))
  if (!text || !Number.isFinite(parsed) || parsed <= 0) return undefined
  const rate = text.includes('%') ? parsed / 100 : parsed <= 1 ? parsed : parsed <= 100 ? parsed / 100 : parsed / 10_000
  return rate <= 1 ? rate : undefined
}

/** Parses one search page into pool creators (local fields left at their defaults). */
export function parseDiscoverPage(json: any, shopId: string, now = Date.now()) {
  if (Number(json?.code) !== 0) throw new Error(`CREATOR_HUB_API_DISCOVER:${json?.code ?? 'none'} ${String(json?.message || '').slice(0, 80)}`.trim())
  const rows: CreatorHubPoolCreator[] = []
  for (const item of Array.isArray(json?.creator_profile_list) ? json.creator_profile_list : []) {
    const creatorId = String(val(item?.creator_oecuid) || '')
    const handle = String(val(item?.handle) || '')
    if (!creatorId || !handle) continue
    const gpm = val(item?.ec_video_gpm)
    const gender = val(item?.top_follower_gender)
    const engagement = num(val(item?.video_engagement)) ?? num(val(item?.ec_video_engagement))
    const genderShare = Array.isArray(gender) ? num(gender[0]?.value) : undefined
    rows.push({
      id: `${shopId}:${creatorId}`,
      shopId,
      creatorId,
      handle,
      nickname: String(val(item?.nickname) || handle),
      avatar: val(item?.avatar)?.thumb_url_list?.[0] || undefined,
      region: val(item?.selection_region) || undefined,
      followers: num(val(item?.follower_cnt)) || 0,
      level: num(val(item?.creator_level)),
      categories: Array.isArray(val(item?.category)) ? val(item.category).map((cat: any) => String(cat?.name || '')).filter(Boolean) : [],
      gmv: num(val(item?.med_gmv_revenue)?.value),
      gmvRange: val(item?.med_gmv_revenue_range) ? String(val(item.med_gmv_revenue_range)) : undefined,
      videoGmv: num(val(item?.video_gmv)?.value),
      liveGmv: num(val(item?.live_gmv)?.value),
      unitsSold: num(val(item?.units_sold)) || 0,
      avgViews: num(val(item?.ec_video_avg_view_cnt)) || 0,
      medianViews: num(val(item?.ec_video_med_view_cnt)) || 0,
      // Rates come in basis points of a percent: 77 = 0.77%.
      engagementRate: engagement != null ? engagement / 10_000 : undefined,
      liveAvgViewers: num(val(item?.ec_live_avg_uv)) || 0,
      marketFulfillmentRate: parseFulfillmentRate(item?.sample_fulfillment_rate),
      videoGpmMin: num(gpm?.minimal) || undefined,
      videoGpmMax: num(gpm?.maximum) || undefined,
      topGender: Array.isArray(gender) && gender[0]?.key ? { key: String(gender[0].key), share: genderShare != null ? genderShare / 10_000 : undefined } : undefined,
      topAges: Array.isArray(val(item?.top_follower_ages)) ? val(item.top_follower_ages).map(String) : [],
      risingStar: Boolean(val(item?.is_rising_star)),
      invitedIn90d: Boolean(val(item?.has_invited_before_90d)),
      collaborated: Boolean(val(item?.has_collaborated)),
      blockedByShop: Boolean(val(item?.is_creator_blocked_by_shop)),
      topVideos: topVideos(item?.top_video_data),
      starred: false,
      sources: [],
      firstSeenAt: now,
      lastSeenAt: now,
    })
  }
  const next = json?.next_pagination || {}
  const cursor: DiscoverCursor | undefined = next.has_more
    ? { page: num(next.next_page) ?? 0, searchKey: next.search_key ? String(next.search_key) : undefined, nextItemCursor: num(next.next_item_cursor) }
    : undefined
  return { rows, hasMore: Boolean(next.has_more), cursor }
}

/** Creator profile (basic section) request: what the backend creator page loads first. */
export function profileBody(creatorId: string) {
  return { creator_oec_id: String(creatorId), profile_types: [1] }
}

/** Bio and the "creator shared contact info" flag from a profile response. */
export function parseProfile(json: any) {
  if (Number(json?.code) !== 0) throw new Error(`CREATOR_HUB_API_PROFILE:${json?.code ?? 'none'} ${String(json?.message || '').slice(0, 80)}`.trim())
  const profile = json?.creator_profile || {}
  const bio = val(profile.bio)
  return {
    bio: bio != null ? String(bio).slice(0, 500) : undefined,
    contactInfoAvailable: Boolean(val(profile.contact_info_available)),
    handle: val(profile.handle) ? String(val(profile.handle)) : undefined,
  }
}

/** Short human label of a search, kept on each creator it found. */
export function discoverLabel(query: CreatorHubDiscoverQuery, categoryName: (id: string) => string) {
  const parts: string[] = []
  if (query.keyword?.trim()) parts.push(`"${query.keyword.trim().slice(0, 30)}"`)
  if (query.categoryIds?.length) parts.push(query.categoryIds.map(categoryName).join('/'))
  if (query.followersMin || query.followersMax) parts.push(`${query.followersMin || 0}-${query.followersMax || '∞'}`)
  if (query.gmvGroups?.length) parts.push(`GMV#${query.gmvGroups.join(',')}`)
  if (query.unitsGroups?.length) parts.push(`Units#${query.unitsGroups.join(',')}`)
  if (query.starOnly) parts.push('Star')
  return (parts.join(' · ') || 'All').slice(0, 80)
}
