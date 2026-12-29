// 达人中心第五批「选得更准」：达人适不适合卖我家的货（纯函数，主进程、界面、测试共用）。
// 主要看最近的视频卖没卖过同类；女粉占比、千次播放成交、价位用真实数据核对过看不出差别，不用。

/** 要带的货：现在认得首饰这几类 */
export type GoodsKind = 'earring' | 'necklace' | 'bracelet' | 'otherJewelry'
export const GOODS_KINDS: GoodsKind[] = ['earring', 'necklace', 'bracelet', 'otherJewelry']

/** 去掉越南语声调，统一小写 */
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase().replace(/đ/g, 'd')

const NOT_WORN = /\b(cho meo|thu cung|cho cho|cho meo|pets?|dogs?|cats?|den ring|ring light|gia do|mo hinh|gel boi|nuoc rua)\b/
const RULES: Array<[GoodsKind, RegExp]> = [
  // 不能只认 khuyen：去掉声调后和「khuyến mãi（促销）」一样
  ['earring', /\b(bong tai|hoa tai|khuyen (tai|tron|vanh|bac|nu|nam|xo)|earrings?|ear ?cuffs?|ear ?studs?|anting|subang)\b|耳环|耳環|耳钉|耳釘|耳饰|耳飾|耳夹|ต่างหู|귀걸이|ピアス|イヤリング/],
  ['necklace', /\b(day chuyen|vong co|mat day|necklaces?|chokers?|pendants?|kalung|rantai leher)\b|项链|項鍊|吊坠|สร้อยคอ|목걸이|ネックレス/],
  ['bracelet', /\b(vong tay|lac tay|lac chan|vong chan|bracelets?|bangles?|anklets?|gelang)\b|手链|手鍊|手镯|手鐲|脚链|สร้อยข้อมือ|กำไล|팔찌|ブレスレット/],
  ['otherJewelry', /\b(trang suc|jewell?e?ry|brooch(es)?|cai ao|finger rings?|rings?|cincin|perhiasan)\b|戒指|首饰|首飾|饰品|飾品|胸针|แหวน|เครื่องประดับ|반지|주얼리|指輪|ジュエリー/],
]
/** 一个商品名是哪几类首饰；不是首饰就是空的 */
export function goodsOf(title: string): GoodsKind[] {
  const raw = String(title || '')
  if (!raw) return []
  const text = plain(raw)
  if (NOT_WORN.test(text)) return []
  const kinds = RULES.filter(([, rule]) => rule.test(text)).map(([kind]) => kind)
  // 「nhẫn（戒指）」去掉声调和「标签」「仁」分不开，只认带声调的
  if (!kinds.includes('otherJewelry') && /nhẫn/i.test(raw.normalize('NFC'))) kinds.push('otherJewelry')
  // 「trang sức bông tai」这种：已经认出具体哪类，就不再算「其他首饰」
  return kinds.length > 1 ? kinds.filter((kind) => kind !== 'otherJewelry') : kinds
}

/** 这家店主要在卖哪几类首饰（占到一成以上才算）；不是首饰店就是空的 */
export function shopGoods(titles: string[]): GoodsKind[] {
  const counts = new Map<GoodsKind, number>()
  let jewelry = 0
  for (const title of titles) {
    const kinds = goodsOf(title)
    if (kinds.length) jewelry += 1
    for (const kind of kinds) counts.set(kind, (counts.get(kind) || 0) + 1)
  }
  if (!titles.length || jewelry / titles.length < 0.3) return []
  return GOODS_KINDS.filter((kind) => (counts.get(kind) || 0) >= Math.max(1, jewelry * 0.1))
}

export type SellBy = 'video' | 'live' | 'both'
/** 靠视频还是直播卖货；平台没公开就不知道 */
export function sellByOf(row: { videoGmv?: number; liveGmv?: number }): SellBy | undefined {
  const video = row.videoGmv || 0
  const live = row.liveGmv || 0
  if (video + live <= 0) return undefined
  const share = live / (video + live)
  return share >= 0.6 ? 'live' : share <= 0.4 ? 'video' : 'both'
}

export type FitLevel = 'strong' | 'maybe' | 'weak'
export const FIT_LEVELS: FitLevel[] = ['strong', 'maybe', 'weak']
/**
 * 为什么这么判：sales 给我们某家店出过单；sold 最近视频卖过要带的货；jewelry 卖过别的首饰；
 * style 卖衣服、美妆这类；live 靠直播卖别的；other 卖的东西不相干；unknown 平台没给视频和类目
 */
export type FitReason = 'sales' | 'sold' | 'jewelry' | 'style' | 'live' | 'other' | 'unknown'
export type CreatorFit = { level: FitLevel; reason: FitReason; /** 几条视频里几条卖过 */ hits?: number; total?: number; kinds?: GoodsKind[]; /** 在哪家店出过几单 */ shopId?: string; shopName?: string; orders?: number; /** 平台给的类目名（英文） */ categories?: string[] }

/** 达人和我们一家店的往来（广场上「和我们几家店」那一列） */
export type CreatorShopLink = { shopId: string; shopName: string; invitedAt?: number; messagedAt?: number; samples: number; orders: number; kinds?: GoodsKind[] }

const STYLE = /fashion|womenswear|underwear|beauty|accessor|jewel|shoes|bags/i

export function fitOf(input: { videos: Array<{ products: string[] }>; categories: string[]; videoGmv?: number; liveGmv?: number; goods: GoodsKind[]; links?: CreatorShopLink[] }): CreatorFit {
  const wanted = new Set(input.goods)
  const sold = [...(input.links || [])].filter((link) => link.orders > 0 && (!link.kinds?.length || link.kinds.some((kind) => wanted.has(kind)))).sort((a, b) => b.orders - a.orders)[0]
  if (sold) return { level: 'strong', reason: 'sales', shopId: sold.shopId, shopName: sold.shopName, orders: sold.orders, kinds: (sold.kinds || []).filter((kind) => wanted.has(kind)) }
  const perVideo = input.videos.map((video) => [...new Set(video.products.flatMap(goodsOf))])
  const total = perVideo.length
  const hits = perVideo.filter((kinds) => kinds.some((kind) => wanted.has(kind))).length
  const live = sellByOf(input) === 'live'
  if (hits) return { level: live ? 'maybe' : 'strong', reason: 'sold', hits, total, kinds: GOODS_KINDS.filter((kind) => wanted.has(kind) && perVideo.some((kinds) => kinds.includes(kind))) }
  const near = perVideo.filter((kinds) => kinds.length).length
  if (near) return { level: 'maybe', reason: 'jewelry', hits: near, total, kinds: GOODS_KINDS.filter((kind) => perVideo.some((kinds) => kinds.includes(kind))) }
  if (live) return { level: 'weak', reason: 'live' }
  const style = input.categories.filter((name) => STYLE.test(name))
  if (style.length) return { level: 'maybe', reason: 'style', categories: style.slice(0, 2) }
  if (input.categories.length || input.videos.some((video) => video.products.length)) return { level: 'weak', reason: 'other', categories: input.categories.slice(0, 2) }
  return { level: 'weak', reason: 'unknown' }
}

/** 排先后：先看适不适合，再看几条视频卖过，最后看平均播放 */
export function fitRank(fit: CreatorFit | undefined, avgViews = 0) {
  if (!fit) return 0
  const level = fit.level === 'strong' ? 3000 : fit.level === 'maybe' ? 2000 : 1000
  return level + (fit.reason === 'sales' ? 500 : fit.reason === 'sold' ? 100 * Math.min(4, fit.hits || 0) : 0) + Math.min(90, Math.log10(Math.max(1, avgViews)) * 12)
}

// ===== 给老达人发新品 =====

export type RepeatCandidate = {
  key: string; shopId: string; creatorId: string; handle: string; nickname: string; avatar?: string; followers: number
  /** 给这家店出过几单；净赚（成本没填全的 complete = false） */
  orders: number; net?: number; complete?: boolean
  lastVideoAt?: number
  /** 给我们卖出过哪几类 */
  kinds: GoodsKind[]
  /** 拿了样品到期没发视频 */
  noVideo: boolean
  /** 软件邀约过他的商品 */
  invited: string[]
}
export type RepeatVerdict = 'ok' | 'no'
export type RepeatPage = { rows: RepeatCandidate[]; /** 平台让不让再邀约合作过的人：没试过就是空的 */ verdict?: RepeatVerdict }
export type RepeatFilters = { orders: boolean; recent: boolean; same: boolean; noVideo: boolean }
export const REPEAT_MIN_ORDERS = 3
export const REPEAT_RECENT_DAYS = 90
export function repeatMatch(row: RepeatCandidate, filters: RepeatFilters, kinds: GoodsKind[], now = Date.now()) {
  if (filters.orders && row.orders < REPEAT_MIN_ORDERS) return false
  if (filters.recent && !(row.lastVideoAt && now - row.lastVideoAt <= REPEAT_RECENT_DAYS * 86_400_000)) return false
  if (filters.same && kinds.length && !row.kinds.some((kind) => kinds.includes(kind))) return false
  if (filters.noVideo && row.noVideo) return false
  return true
}
/** 新品介绍的默认私信（平台不让再邀约、或这款已经邀约过的人） */
export const DEFAULT_REPEAT_MESSAGE = 'Chào {name}! {shop} vừa có mẫu mới {product}, hoa hồng {commission}. Lần trước bạn bán rất tốt nên shop báo bạn trước. Bạn muốn nhận mẫu thử thì nhắn shop nhé!'
/** 新品邀约的默认文案 */
export const DEFAULT_REPEAT_INVITE = 'Chào bạn! {shop} vừa có mẫu mới, hoa hồng {commission}, shop gửi mẫu miễn phí. Lần trước bạn bán rất tốt, shop mời bạn hợp tác tiếp nhé!'

export type RepeatStartInput = {
  /** 每家店：发哪个商品、发给谁（顺序就是先后，第一位先试） */
  shops: Array<{ shopId: string; product: import('./creatorOutreach').OutreachProduct; creatorIds: string[] }>
  inviteMessage: string
  message: string
}

// ===== 邀约效果：人掉在哪一步 =====

/** few 人太少；early 刚发不久；respond 回应少；ship 回应了没寄样；post 拿样不发视频；sell 发了不出单；ok 都正常 */
export type EffectStage = 'ok' | 'few' | 'early' | 'respond' | 'ship' | 'post' | 'sell'
export type EffectNumbers = { invited: number; responded: number; shipped: number; /** 拿样的人里发了视频的 */ shippedPosted: number; posted: number; /** 发视频的人里出单的 */ postedSold: number }
const MIN_INVITED = 100
const MIN_STEP = 10
const DAY = 86_400_000
/** 每一步至少等几天才下结论 */
const STEPS: Array<{ stage: EffectStage; days: number; low: number; from: keyof EffectNumbers; to: keyof EffectNumbers; min: number }> = [
  { stage: 'respond', days: 5, low: 0.06, from: 'invited', to: 'responded', min: MIN_INVITED },
  { stage: 'ship', days: 12, low: 0.4, from: 'responded', to: 'shipped', min: MIN_STEP },
  { stage: 'post', days: 25, low: 0.5, from: 'shipped', to: 'shippedPosted', min: MIN_STEP },
  { stage: 'sell', days: 32, low: 0.3, from: 'posted', to: 'postedSold', min: MIN_STEP },
]
/** 一批或几批合起来看：最先掉人的是哪一步。每一步只算已经等够天数的批次 */
export function effectStage(batches: Array<EffectNumbers & { at: number }>, now: number): EffectStage {
  const invited = batches.reduce((sum, item) => sum + item.invited, 0)
  if (invited < MIN_INVITED) return 'few'
  let judged = false
  for (const step of STEPS) {
    const ripe = batches.filter((item) => now - item.at >= step.days * DAY)
    const from = ripe.reduce((sum, item) => sum + item[step.from], 0)
    if (from < step.min) continue
    judged = true
    if (ripe.reduce((sum, item) => sum + item[step.to], 0) / from < step.low) return step.stage
  }
  return judged ? 'ok' : 'early'
}
