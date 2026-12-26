/**
 * 「参考自动采集」：某个品类的爆款参考不够时，去搜当地语言的带货视频，挑播放高、单品实拍的补进来；够了以后隔几天换点新的。
 * 这里只有关键词、单价、挑选规则和「该补谁、该搜什么」；真去搜、下载、体检在 main/modules/ai-manager/referenceCollect.ts。
 */
import type { RadarVideo } from './competitorRadar'
import { VIRAL_KIND_RULES, VIRAL_KINDS, kindOfTitle, type ViralKind } from './viralKinds'

const DAY = 86_400_000
/** 每个品类要有这么多条合适的参考 */
export const COLLECT_TARGET = 40
/** 够了以后每隔几天换新：这几天里至少进这么多条新的 */
export const COLLECT_REFRESH_DAYS = 3
export const COLLECT_REFRESH_ADD = 3
/** 发出来超过这么久算过时；有新的顶上才换掉 */
export const COLLECT_OLD_DAYS = 120
/** 同一个词隔这么久才从头再搜：没到时间搜出来还是那些 */
export const COLLECT_AGAIN_DAYS = 7
/** 一个词往后翻几页 */
export const COLLECT_PAGES = 3
/** 一个品类一天最多搜几次 */
export const COLLECT_SEARCHES_PER_DAY = 4
/** 一条下不了、看不成的最多试几次，隔一天再试 */
export const COLLECT_TRIES = 3

/**
 * 单价（元）。search：shared/justone.ts 的单价表，10 分一次，实际按接口返回的记；
 * look：2026-12-26 账本里 73 条体检平均 97 积分 ≈ 0.005 元，偶尔要问两次，按 0.01 占额度；
 * download：TikHub 公开文档没写单价，0.01 是往高里估的，没核对过。
 */
export const COLLECT_PRICES = { search: 0.1, download: 0.01, look: 0.01 } as const

export type CollectSettings = {
  /** 默认开；真跑还要「每天出片」「先挑图再拍」和这个品类都开着 */
  enabled: boolean
  /** 一天最多花多少钱（元）；0 = 不花钱，只用本机已有的 */
  maxYuan: number
  /** 一天最多下载、体检几条 */
  perDay: number
}
export const COLLECT_DEFAULTS: CollectSettings = { enabled: true, maxYuan: 2, perDay: 40 }
export const COLLECT_MAX_YUAN = 50
export const COLLECT_MAX_PER_DAY = 300

export function normalizeCollect(input: unknown): CollectSettings {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof CollectSettings, unknown>>
  const num = (value: unknown, max: number, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback)
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : COLLECT_DEFAULTS.enabled,
    maxYuan: Math.round(num(raw.maxYuan, COLLECT_MAX_YUAN, COLLECT_DEFAULTS.maxYuan) * 100) / 100,
    perDay: Math.round(num(raw.perDay, COLLECT_MAX_PER_DAY, COLLECT_DEFAULTS.perDay)),
  }
}

/** 现在能替哪些品类采；空 = 什么都不许请求。「其他商品」只照自己的视频，不采 */
export function collectKinds(production: { enabled?: boolean; pickFirst?: boolean; kinds?: Partial<Record<ViralKind, { enabled?: boolean }>>; collect?: unknown }): ViralKind[] {
  if (!production.enabled || !production.pickFirst || !normalizeCollect(production.collect).enabled) return []
  return (Object.keys(VIRAL_KIND_RULES) as ViralKind[]).filter((kind) => VIRAL_KIND_RULES[kind].references === 'kind' && production.kinds?.[kind]?.enabled)
}

/* ------------------------------------------------------------------ 搜什么 */

export type CollectQuery = { kind: ViralKind; region: string; keyword: string }
/** 店开在越南，先搜越南的；再搜泰国、马来、印尼的。前面的先搜 */
const WORDS: Partial<Record<ViralKind, Record<string, string[]>>> = {
  earring: { VN: ['bông tai nữ', 'khuyên tai xinh', 'bông tai bạc'], TH: ['ต่างหู'], MY: ['anting cantik'], ID: ['anting wanita'] },
  necklace: { VN: ['dây chuyền nữ', 'vòng cổ nữ', 'dây chuyền bạc nữ', 'dây chuyền xinh'], TH: ['สร้อยคอผู้หญิง'], MY: ['rantai leher'], ID: ['kalung wanita'] },
  bracelet: { VN: ['vòng tay nữ', 'lắc tay nữ', 'lắc tay bạc', 'vòng tay xinh'], TH: ['สร้อยข้อมือ', 'กำไลข้อมือ'], MY: ['gelang tangan wanita'], ID: ['gelang wanita'] },
  ring: { VN: ['nhẫn nữ', 'nhẫn bạc nữ', 'nhẫn đính đá', 'nhẫn xinh'], TH: ['แหวนผู้หญิง'], MY: ['cincin wanita'], ID: ['cincin cantik'] },
  anklet: { VN: ['lắc chân nữ', 'vòng chân nữ', 'lắc chân bạc'], TH: ['กำไลข้อเท้า'], MY: ['gelang kaki wanita'], ID: ['gelang kaki'] },
  phone_strap: { VN: ['dây đeo điện thoại', 'móc treo điện thoại', 'charm điện thoại'], TH: ['สายคล้องโทรศัพท์'], MY: ['phone strap'], ID: ['gantungan hp'] },
}
/** 先把每个地方的第一个词搜一遍越南的，再到别的地方 */
export const collectQueries = (kind: ViralKind): CollectQuery[] => Object.entries(WORDS[kind] || {}).flatMap(([region, words]) => words.map((keyword) => ({ kind, region, keyword })))
export const queryKey = (query: CollectQuery) => `${query.kind}|${query.region}|${query.keyword}`

/** 搜过的记录。at 在请求发出去之前就记：中途关机也不会再付一次 */
export type SearchMark = { at: number; pages: number; next?: Record<string, string>; found: number; kept: number }

/** 下一个该搜的：没搜过的 → 还能往后翻的（上一页没捞到合适的就不翻）→ 隔够久的从头搜；都没有就先不搜。today：这个品类今天搜过几次 */
export function nextSearch(kind: ViralKind, searches: Record<string, SearchMark>, today: number, now: number): { query: CollectQuery; next?: Record<string, string> } | null {
  if (today >= COLLECT_SEARCHES_PER_DAY) return null
  const all = collectQueries(kind).map((query) => ({ query, mark: searches[queryKey(query)] }))
  const fresh = all.find(({ mark }) => !mark)
  if (fresh) return { query: fresh.query }
  const more = all.filter(({ mark }) => mark!.next && mark!.kept > 0 && mark!.pages < COLLECT_PAGES && now - mark!.at < COLLECT_AGAIN_DAYS * DAY).sort((a, b) => b.mark!.kept - a.mark!.kept)[0]
  if (more) return { query: more.query, next: more.mark!.next }
  const old = all.filter(({ mark }) => now - mark!.at >= COLLECT_AGAIN_DAYS * DAY).sort((a, b) => a.mark!.at - b.mark!.at)[0]
  return old ? { query: old.query } : null
}

/* ------------------------------------------------------------------ 留哪些 */

const MIN_PLAYS = 30_000
const MIN_LIKES = 1_000
/** 播放很高、几乎没人点赞的多半是投流堆出来的 */
const MIN_LIKE_RATE = 0.003
const SECONDS: [number, number] = [5, 60]

/** 视频标题里常只有不带声调的话题：#khuyentai、#vongco */
const TAGS: Partial<Record<ViralKind, RegExp>> = {
  earring: /#(bong|khuyen|hoa)tai/,
  necklace: /#(daychuyen|vongco(?!tay|chan)|matday|necklace)/,
  bracelet: /#(lactay|vongtay|vongcotay|bracelet)/,
  anklet: /#(lacchan|vongchan|vongcochan|anklet)/,
  ring: /#(nhan(?=[^a-z]|$|bac|vang|nu|doi|dep|xinh|kimcuong|cuoi|thoitrang)|rings?(?![a-z]))/,
  phone_strap: /#(daydeodienthoai|moctreodienthoai|charmdienthoai|phone(strap|charm|lanyard))/,
}
const bare = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
const MANY = /(bộ|set)\s*(trang\s*sức|phụ\s*kiện|dây\s*chuyền)|jewell?ery\s*set|套装/u
/** 教程、直播回放、讲故事的照不了 */
const NOT_SELLING = /livestream|live\s*stream|tutorial|(^|[^a-z])diy([^a-z]|$)|cách\s*làm|hướng\s*dẫn|tự\s*làm|วิธีทำ|cara\s*(buat|membuat)|教程/u

/** 标题说的是哪个品类；说了好几种、成套的、没说清的都返回空，免得花钱去看 */
export function collectKindOf(title: string): ViralKind | null {
  const text = String(title || '').normalize('NFC').toLowerCase()
  if (MANY.test(text) || NOT_SELLING.test(text)) return null
  const first = kindOfTitle(text)
  if (first === 'phone_strap') return first
  const named = VIRAL_KINDS.filter((kind) => VIRAL_KIND_RULES[kind].words?.test(text))
  // 有首饰的词却认成不是首饰：手机壳、首饰盒之类
  if (named.length && !first) return null
  const plain = bare(text)
  const kinds = new Set<ViralKind>([...named, ...(Object.keys(TAGS) as ViralKind[]).filter((kind) => TAGS[kind]!.test(plain)), ...(first ? [first] : [])])
  return kinds.size === 1 ? [...kinds][0]! : null
}

export type CollectVideo = Pick<RadarVideo, 'id' | 'handle' | 'desc' | 'createdAt' | 'plays' | 'likes' | 'isImage'> & { /** 秒；接口没给就没有 */ seconds?: number }

/** 为什么不要；能要返回空 */
export function collectBlocks(video: CollectVideo, kind: ViralKind, now: number): string {
  if (!/^\d{8,25}$/.test(video.id)) return '没有视频编号'
  if (video.isImage) return '是图文'
  if (video.seconds !== undefined && (video.seconds < SECONDS[0] || video.seconds > SECONDS[1])) return '太长或太短'
  if (video.createdAt && now - video.createdAt > COLLECT_OLD_DAYS * DAY) return '太旧'
  // 不给播放数的接口只看点赞
  if (video.plays ? video.plays < MIN_PLAYS || video.likes / video.plays < MIN_LIKE_RATE : video.likes < MIN_LIKES) return '不够火'
  return collectKindOf(video.desc) === kind ? '' : '标题说的不是单一这个品类'
}

/** 从搜索原始返回里取时长、是不是图文（通用的解析没带这两样） */
export function searchExtras(data: any): Map<string, { seconds?: number; isImage?: boolean }> {
  const list: any[] = Array.isArray(data?.search_item_list) ? data.search_item_list : []
  return new Map(list.flatMap((entry) => {
    const info = entry?.aweme_info
    const id = String(info?.aweme_id || '')
    const ms = Number(info?.video?.duration)
    return id ? [[id, { ...(ms > 0 ? { seconds: ms / 1000 } : {}), ...(info.image_post_info ? { isImage: true } : {}) }] as const] : []
  }))
}

/** 越火、越新的越先看：三十天后热度算一半 */
export const collectScore = (video: { plays: number; likes: number; postedAt: number }, now: number) =>
  Math.max(video.plays, video.likes * 20) / 2 ** (Math.max(0, now - (video.postedAt || now)) / (30 * DAY))

const short = (value: number) => (value >= 10_000 ? `${Number((value / 10_000).toFixed(1))} 万` : String(value))
/** 给人看的理由：只写播放和点赞，不知道卖了几单就照实说 */
export const collectWhy = (video: { plays: number; likes: number }) =>
  `同类热门视频，${[video.plays ? `播放 ${short(video.plays)}` : '', video.likes ? `点赞 ${short(video.likes)}` : ''].filter(Boolean).join('、')}（没有成交数据）`
export const LOCAL_WHY = '你以前下载过的同类视频（没有成交数据）'

/* ------------------------------------------------------------------ 该补多少、大概多少钱 */

/** 还要补几条：不够就补到够；够了看最近几天进了几条新的 */
export const collectNeed = (good: number, recent: number, target = COLLECT_TARGET) => (good < target ? target - good : Math.max(0, COLLECT_REFRESH_ADD - recent))

/** 估算用的比例。perSearch、pass 都是猜的，跑完第一批按真实的改 */
export const COLLECT_GUESS = { perSearch: 4, pass: 0.5 } as const
export function estimateCollect(need: number, guess: { perSearch: number; pass: number } = COLLECT_GUESS) {
  const looks = Math.ceil(need / guess.pass)
  const searches = Math.ceil(looks / guess.perSearch)
  const money = { search: searches * COLLECT_PRICES.search, download: looks * COLLECT_PRICES.download, look: looks * COLLECT_PRICES.look }
  return { searches, looks, money, yuan: Math.round((money.search + money.download + money.look) * 100) / 100 }
}
