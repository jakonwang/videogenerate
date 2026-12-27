/** 花费账本：账本里的每一行 → 每天、每条片、每类花了多少。纯计算，不读文件（读写在 main/modules/clone/spendLog.ts） */
import { CREDITS_PER_YUAN } from './aiSpend'
import { chargeOf, LISTED_PLATFORM, priceKey, type SpendOwnPrice, type SpendPrice, type SpendPriceList, type SpendUsage } from './spendPrice'
import { findVideoModelSpec } from './videoModels'

/** 文件里的一行；老的行缺平台、类型、金额 */
export type SpendRow = {
  at: number
  kind?: string
  platform?: string
  model: string
  purpose?: string
  images?: number
  input?: number
  output?: number
  cached?: number
  credits?: number
  seconds?: number
  resolution?: string
  taskId?: string
  own?: boolean
  end?: 'failed' | 'done'
  job?: string
  product?: string
  /** 从哪个功能花的；老的行没有，按用途认 */
  feature?: string
  /** 记账当时算好的金额和单价：以后涨价不影响它 */
  yuan?: number
  unitYuan?: number
  /** 平台明说扣了这么多；没有这一项又不是积分算的，金额就是估算 */
  real?: true
  /** 估算时已经乘上的倍率；没有 = 当时还不知道倍率，看账本时按现在的倍率乘 */
  rate?: number
  /** 从平台用量记录补进来的，base 是退款前扣的 */
  imported?: true
  base?: number
  failed?: true
  /** 补进来的，但很像账本里已有的另一笔，分不清是不是同一笔 */
  unsure?: true
}

export type SpendUse = 'look' | 'image' | 'video' | 'chat'
export const SPEND_USES: SpendUse[] = ['video', 'image', 'look', 'chat']
export const SPEND_FEATURES = ['viral', 'livephoto', 'clone', 'story', 'brand', 'scene', 'launch', 'mix', 'creative', 'publish', 'creators', 'manager', 'research', 'ads', 'other'] as const
export type SpendFeature = (typeof SPEND_FEATURES)[number]

export type SpendItem = {
  key: string
  at: number
  use: SpendUse
  platform: string
  model: string
  own: boolean
  failed: boolean
  seconds?: number
  resolution?: string
  input?: number
  output?: number
  cached?: number
  credits?: number
  /** 没有 = 不知道多少钱 */
  yuan?: number
  /** 1 秒、1 次多少钱 */
  unitYuan?: number
  /** 按价目估的，平台没说真扣了多少 */
  est?: true
  /** 平台真实扣的（已减掉退款） */
  real?: true
  refund?: number
  /** 退款前扣的 */
  base?: number
  /** 可能和另一笔重复 */
  unsure?: true
  /** 从平台用量记录补进来的 */
  imported?: true
  taskId?: string
  job?: string
  product?: string
  feature: SpendFeature
}

/** 老的行没写是谁花的：只认只有一处会用到的开头，说不准的归「其他」 */
const PURPOSES: Array<[RegExp, SpendFeature]> = [
  [/^grsai-input\/story|^story|^You (write|check) short product dramas|^You transcribe short drama audio/i, 'story'],
  [/^grsai-input\/viral|^viral/i, 'viral'],
  [/^You are a director who studies viral|^You (check ad captions against|check continuity of AI-gen|compare the surroundings|count objects in photos|describe jewelry exactly|inspect finished short vid|inspect frames of jewelry|locate parts in jewelry|report exactly what is vis|write short TikTok caption)|^You are a strict quality inspector for jewelry/, 'viral'],
  [/^live-photo|^grsai-input\/live-photo|^You are a strict jewelry inspector/, 'livephoto'],
  [/^grsai-input\/brand|^You are a jewelry photo editor|^You translate shop policies/, 'brand'],
  [/^You are a (TikTok Shop short-video editor|video continuity supervisor)/, 'mix'],
  [/^You (sort replies that TikTok|answer TikTok creators|check a reply before a shop|rewrite short outreach)|^Translate each numbered chat/, 'creators'],
  [/^You are the GMV MAX/, 'ads'],
  [/^你是一家 TikTok 小店的 AI 店长/, 'manager'],
  [/^You (write e-commerce|translate e-commerce|pick e-commerce|fill product attributes)/, 'launch'],
]
const JOBS: Record<string, SpendFeature> = { viral: 'viral', livephoto: 'livephoto', clone: 'clone', story: 'story' }

function featureOf(row: SpendRow): SpendFeature {
  const byJob = row.job && JOBS[row.job.split(':')[0]!]
  if (byJob) return byJob
  const byPurpose = PURPOSES.find(([words]) => words.test(row.purpose || ''))
  if (byPurpose) return byPurpose[1]
  return SPEND_FEATURES.find((item) => item === row.feature) || 'other'
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
const useOf = (row: SpendRow): SpendUse => (row.kind === 'image' || row.kind === 'video' ? row.kind : row.kind === 'vision' || (row.kind !== 'chat' && (row.images || 0) > 0) ? 'look' : 'chat')

/** 当时没价、后来按价目补上的 */
export type SpendFill = { yuan: number; unitYuan?: number; rate?: number }
/** 平台用量记录里的真实扣费；base 是退款前扣的 */
export type SpendReal = { yuan: number; base?: number; refund?: number; /** 补进来的没写是哪条片，后来按任务号认出来的 */ job?: string }
export type SpendExtra = { fills?: Map<string, SpendFill>; reals?: Map<string, SpendReal>; /** 平台 → 现在的倍率 */ rates?: Record<string, number> }
const rowKey = (row: SpendRow, use: SpendUse) => (row.taskId ? `${use}|${row.taskId}` : `${use}|${row.at}|${row.model}|${row.input ?? ''}|${row.output ?? ''}`)

/** 同一张图、同一条视频记过几行的并成一笔 */
export function spendItems(rows: SpendRow[], extra: SpendExtra = {}): SpendItem[] {
  const byTask = new Map<string, SpendItem>()
  const ends: Array<{ key: string; row: SpendRow }> = []
  const out: SpendItem[] = []
  for (const row of rows) {
    const use = useOf(row)
    const key = rowKey(row, use)
    if (row.end) { ends.push({ key, row }); continue }
    if (row.taskId && byTask.has(key)) continue
    const own = row.own === true
    const job = row.job || extra.reals?.get(key)?.job
    const platform = row.platform || (own ? 'own' : 'grsai')
    const credits = num(row.credits)
    const byCredits = platform === 'grsai' && credits !== undefined ? credits / CREDITS_PER_YUAN : undefined
    const real = extra.reals?.get(key)
    const guess: SpendFill | undefined = num(row.yuan) === undefined ? extra.fills?.get(key) : { yuan: row.yuan!, unitYuan: row.unitYuan, rate: row.rate }
    const rate = guess?.rate === undefined ? extra.rates?.[platform] ?? 1 : 1
    const money: Partial<SpendItem> = own ? { yuan: 0 }
      : real ? { yuan: real.yuan, real: true, ...(real.refund ? { refund: real.refund } : {}) }
        : row.real ? { yuan: num(row.yuan), real: true }
          : byCredits !== undefined ? { yuan: byCredits }
            : guess ? { yuan: guess.yuan * rate, est: true, ...(guess.unitYuan === undefined ? {} : { unitYuan: guess.unitYuan * rate }) } : {}
    const paid = real?.base ?? row.base
    if (money.real && paid !== undefined) money.base = paid
    // 按次收的模型估价时单价就是整笔的钱；别的视频按秒算
    const perCall = guess?.unitYuan !== undefined && near(guess.unitYuan, guess.yuan)
    const charged = paid ?? money.yuan
    if (money.real && charged && (row.seconds || perCall)) money.unitYuan = perCall ? charged : charged / row.seconds!
    const item: SpendItem = {
      key, at: row.at, use, platform, model: row.model, own, failed: row.failed === true, feature: featureOf(job === row.job ? row : { ...row, job }),
      ...(num(row.seconds) ? { seconds: row.seconds } : {}), ...(row.resolution ? { resolution: row.resolution } : {}),
      ...(num(row.input) !== undefined ? { input: row.input } : {}), ...(num(row.output) !== undefined ? { output: row.output } : {}), ...(num(row.cached) ? { cached: row.cached } : {}),
      ...(credits === undefined ? {} : { credits }),
      ...money, ...(row.unsure ? { unsure: true } : {}), ...(row.imported ? { imported: true } : {}), ...(row.taskId ? { taskId: row.taskId } : {}),
      ...(job ? { job } : {}), ...(row.product ? { product: row.product } : {}),
    }
    if (row.taskId) byTask.set(key, item)
    out.push(item)
  }
  for (const { key, row } of ends) {
    const item = byTask.get(key)
    if (!item) continue
    // 没做成的会不会退看平台的用量记录；没对上记录以前钱照算，只标出来
    if (row.end === 'failed') item.failed = true
    // 平台最后明说扣了多少，以它为准
    const said = num(row.yuan)
    if (said !== undefined && row.real && !extra.reals?.has(key)) { item.yuan = said; item.real = true; delete item.est }
  }
  return out
}

export type SpendPriceBook = { list: SpendPriceList; own: Record<string, SpendOwnPrice>; /** 平台给这个账号的倍率：实际扣费 = 公开价 × 倍率 */ rates: Record<string, number> }
/** 用户自己填的优先，其次小扳手公开价目 */
export function findPrice(book: SpendPriceBook, platform: string, model: string): SpendPrice | undefined {
  const key = priceKey(platform, model)
  if (Object.hasOwn(book.own, key)) return book.own[key]
  return platform === LISTED_PLATFORM && Object.hasOwn(book.list.models, model) ? book.list.models[model] : undefined
}
/** 老的行没记清晰度：软件一直交的是这个模型的默认清晰度 */
export const resolutionOf = (platform: string, model: string, resolution?: string) => resolution || findVideoModelSpec(`${platform}:${model}`)?.defaultResolution

/** 按价目算一笔。自己填的价就是实价；公开价要乘倍率，还不知道倍率的先不乘，知道以后看账本时再乘 */
export function estimate(book: SpendPriceBook, platform: string, model: string, usage: SpendUsage): SpendFill | undefined {
  const charge = chargeOf(findPrice(book, platform, model), { ...usage, resolution: resolutionOf(platform, model, usage.resolution) })
  if (!charge) return undefined
  const rate = Object.hasOwn(book.own, priceKey(platform, model)) ? 1 : book.rates[platform]
  if (rate === undefined) return charge
  return { yuan: Number((charge.yuan * rate).toFixed(6)), ...(charge.unitYuan === undefined ? {} : { unitYuan: Number((charge.unitYuan * rate).toFixed(6)) }), rate }
}

/** 没价的里面，按现在的价能补上的 */
export function fillable(items: SpendItem[], book: SpendPriceBook): Array<{ key: string } & SpendFill> {
  const seen = new Set<string>()
  return items.flatMap((item) => {
    if (item.yuan !== undefined || seen.has(item.key)) return []
    const fill = estimate(book, item.platform, item.model, item)
    if (!fill) return []
    seen.add(item.key)
    return [{ key: item.key, ...fill }]
  })
}

/** unpriced = 不知道多少钱的次数；大于 0 时合计要写「至少」 */
export type SpendSum = { yuan: number; count: number; unpriced: number; est: boolean }
const empty = (): SpendSum => ({ yuan: 0, count: 0, unpriced: 0, est: false })
function add(sum: SpendSum, item: SpendItem) {
  sum.count += 1
  if (item.yuan === undefined) sum.unpriced += 1
  else sum.yuan += item.yuan
  if (item.est) sum.est = true
}

export type SpendRange = {
  total: SpendSum
  uses: Record<SpendUse, SpendSum>
  features: Array<{ feature: SpendFeature } & SpendSum>
  /** 用自己订阅的次数，不花钱 */
  own: number
  /** 做片子的全部花费，没通过、没做成的也在里面；花费开始记到哪条片以前的、早就做好的旧片又查一遍花的不算 */
  making: SpendSum
  /** 这段时间花钱做好、已审核通过的片子；算在做好前最后一笔花费那天，旧片今天才通过不算今天的 */
  good: number
  /** making ÷ good；一条审核通过的都没有就没有 */
  perGood?: number
}
export type SpendPeriod = 'today' | 'yesterday' | 'week' | 'month'
export const SPEND_PERIODS: SpendPeriod[] = ['today', 'yesterday', 'week', 'month']
export type SpendDay = { day: string } & Record<SpendUse, number> & { total: SpendSum }
/** good 审核收件箱通过，或已排发布、已发布；check 做好了没审；rejected 审过没通过；bad 没做成、停掉；daily 不能带货、只当日常发，不算合格也不算没通过；gone 任务已经删了 */
export type SpendClipState = 'good' | 'daily' | 'check' | 'running' | 'bad' | 'rejected' | 'gone'
export type SpendClipMeta = { name: string; title?: string; cover?: string; state: SpendClipState; /** 什么时候做好的；没有 = 不知道，当最后一笔花费时做好 */ doneAt?: number }
export type SpendPart = { use: SpendUse; platform: string; model: string; resolution?: string; seconds?: number; failed: number; /** 1 秒、1 次多少钱 */ unitYuan?: number; perSecond?: true; own?: true; /** 全是平台真实扣的 */ real?: true; refund?: number } & SpendSum
export type SpendClip = {
  job: string
  feature: SpendFeature
  name: string
  title?: string
  cover?: string
  state: SpendClipState
  /** 第一笔、最后一笔花费的时间 */
  from: number
  at: number
  images: number
  videos: number
  failedVideos: number
  uses: Record<SpendUse, SpendSum>
  total: SpendSum
  parts: SpendPart[]
}
export type SpendModelRow = { platform: string; model: string; use: SpendUse; count: number; unpriced: number; price?: SpendPrice; own: boolean }
export type SpendLedger = {
  now: number
  since?: number
  ranges: Record<SpendPeriod, SpendRange>
  /** 近 30 天，最早的在前 */
  days: SpendDay[]
  clips: SpendClip[]
  /** 出现过、不是按积分算的模型和它现在的单价 */
  models: SpendModelRow[]
  listAt: number
  listSource: string
  /** 按现价能补算的笔数 */
  fillable: number
  /** 每日上限，单位是积分，只管出图和对话 */
  cap?: { used: number; max: number }
  /** 平台 → 倍率；没有 = 还不知道，按 1 算 */
  rates: Record<string, number>
  /** 上次和平台的用量记录对账：没有 = 没对过 */
  checked?: { at: number; ok: boolean }
}

const DAYS = 30
const dayStart = (now: number, ago = 0) => { const day = new Date(now); return new Date(day.getFullYear(), day.getMonth(), day.getDate() - ago).getTime() }
export function localDay(at: number) {
  const day = new Date(at)
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
}
const uses = (): Record<SpendUse, SpendSum> => ({ video: empty(), image: empty(), look: empty(), chat: empty() })
/** 会做出一条条片子的：爆款复刻、旧版复刻、图生视频、剧情创意 */
const isMaking = (feature: SpendFeature) => feature === 'viral' || feature === 'clone' || feature === 'livephoto' || feature === 'story'
/** 花了钱没用上的 */
export const isWasted = (state: SpendClipState) => state === 'bad' || state === 'rejected'

/** 做好了不等于能用：审核收件箱点了通过、或已排发布的才算通过 */
export function clipState(made: 'made' | 'running' | 'bad', review?: 'pending' | 'approved' | 'daily' | 'rejected' | 'scheduled' | 'published'): SpendClipState {
  if (review === 'approved' || review === 'scheduled' || review === 'published') return 'good'
  if (review === 'daily') return 'daily'
  if (review === 'rejected') return 'rejected'
  return made === 'made' ? 'check' : made
}

/** 审核通过的片子各算在哪一刻：分子是花费，分母就只数有花费的片子。old = 开始记花费以前就做好的 */
function finished(items: SpendItem[], metas: Map<string, SpendClipMeta>, firstMade: number) {
  const spent = new Map<string, number[]>()
  for (const item of items) if (item.job && isMaking(item.feature) && item.at >= firstMade) spent.set(item.job, [...(spent.get(item.job) || []), item.at])
  const doneAt: number[] = []
  const old = new Set<string>()
  for (const [job, times] of spent) {
    const meta = metas.get(job)
    if (meta?.state !== 'good') continue
    const last = Math.max(...times.filter((at) => at <= (meta.doneAt ?? Infinity)))
    if (last > 0) doneAt.push(last)
    else old.add(job)
  }
  return { doneAt, old }
}

function rangeOf(items: SpendItem[], from: number, to: number, { doneAt, old }: ReturnType<typeof finished>, firstMade: number): SpendRange {
  const out: SpendRange = { total: empty(), uses: uses(), features: [], own: 0, making: empty(), good: doneAt.filter((at) => at >= from && at < to).length }
  const features = new Map<SpendFeature, SpendSum>()
  for (const item of items) {
    if (item.at < from || item.at >= to) continue
    if (item.own) { out.own += 1; continue }
    if (!features.has(item.feature)) features.set(item.feature, empty())
    for (const sum of [out.total, out.uses[item.use], features.get(item.feature)!, ...(isMaking(item.feature) && item.at >= firstMade && !old.has(item.job || '') ? [out.making] : [])]) add(sum, item)
  }
  out.features = [...features].map(([feature, sum]) => ({ feature, ...sum })).sort((a, b) => b.yuan - a.yuan || b.count - a.count)
  if (out.good && out.making.count) out.perGood = out.making.yuan / out.good
  return out
}

/** 列表里最多放这么多条片，最近花过钱的在前 */
const MAX_CLIPS = 400

/** 单价是不是按秒的：整笔的钱 = 单价 × 秒数 */
const perSecond = (item: SpendItem) => Boolean(item.unitYuan && item.seconds && item.seconds > 1 && near(item.unitYuan * item.seconds, item.base ?? item.yuan))
const near = (a?: number, b?: number) => a === b || (a !== undefined && b !== undefined && Math.abs(a - b) < 0.0005)

export function clipCosts(items: SpendItem[], metas: Map<string, SpendClipMeta> = new Map()): SpendClip[] {
  const clips = new Map<string, SpendClip>()
  for (const item of items) {
    if (!item.job) continue
    let clip = clips.get(item.job)
    if (!clip) {
      const meta = metas.get(item.job)
      clip = { job: item.job, feature: item.feature, name: meta?.name || '', ...(meta?.title ? { title: meta.title } : {}), ...(meta?.cover ? { cover: meta.cover } : {}), state: meta?.state || 'gone', from: item.at, at: item.at, images: 0, videos: 0, failedVideos: 0, uses: uses(), total: empty(), parts: [] }
      clips.set(item.job, clip)
    }
    clip.from = Math.min(clip.from, item.at)
    clip.at = Math.max(clip.at, item.at)
    if (item.use === 'image') clip.images += 1
    if (item.use === 'video') { clip.videos += 1; if (item.failed) clip.failedVideos += 1 }
    let part = clip.parts.find((one) => one.use === item.use && one.platform === item.platform && one.model === item.model && one.resolution === item.resolution && Boolean(one.real) === Boolean(item.real) && near(one.unitYuan, item.unitYuan))
    if (!part) clip.parts.push(part = { use: item.use, platform: item.platform, model: item.model, failed: 0, ...(item.resolution ? { resolution: item.resolution } : {}), ...(item.unitYuan === undefined ? {} : { unitYuan: item.unitYuan }), ...(perSecond(item) ? { perSecond: true as const } : {}), ...(item.own ? { own: true as const } : {}), ...(item.real ? { real: true as const } : {}), ...empty() })
    if (item.failed) part.failed += 1
    if (item.refund) part.refund = (part.refund || 0) + item.refund
    if (item.seconds) part.seconds = (part.seconds || 0) + item.seconds
    add(part, item)
    if (!item.own) { add(clip.total, item); add(clip.uses[item.use], item) }
  }
  for (const clip of clips.values()) clip.parts.sort((a, b) => SPEND_USES.indexOf(a.use) - SPEND_USES.indexOf(b.use) || b.yuan - a.yuan)
  return [...clips.values()].sort((a, b) => b.at - a.at)
}

export function buildLedger(items: SpendItem[], input: { now: number; metas: Map<string, SpendClipMeta>; book: SpendPriceBook; cap?: SpendLedger['cap']; checked?: SpendLedger['checked'] }): SpendLedger {
  const { now, metas, book } = input
  const since = items.reduce<number | undefined>((min, item) => (min === undefined || item.at < min ? item.at : min), undefined)
  // 花费开始记到哪条片以前做好的，出图、看图的钱没记全，不拿来平摊；平台补进来的只有视频钱，也不算开始
  const firstMade = items.reduce((min, item) => (item.job && !item.imported && isMaking(item.feature) ? Math.min(min, item.at) : min), Infinity)
  const done = finished(items, metas, firstMade)
  const today = dayStart(now)
  const end = dayStart(now, -1)
  const ranges = {
    today: rangeOf(items, today, end, done, firstMade),
    yesterday: rangeOf(items, dayStart(now, 1), today, done, firstMade),
    week: rangeOf(items, dayStart(now, 6), end, done, firstMade),
    month: rangeOf(items, new Date(new Date(now).getFullYear(), new Date(now).getMonth(), 1).getTime(), end, done, firstMade),
  }
  const days: SpendDay[] = Array.from({ length: DAYS }, (_, index) => ({ day: localDay(dayStart(now, DAYS - 1 - index)), video: 0, image: 0, look: 0, chat: 0, total: empty() }))
  const byDay = new Map(days.map((day) => [day.day, day]))
  const models = new Map<string, SpendModelRow>()
  for (const item of items) {
    if (item.own) continue
    const day = byDay.get(localDay(item.at))
    if (day) { day[item.use] += item.yuan || 0; add(day.total, item) }
    // GRS.AI 按积分算，不用填单价
    if (item.credits !== undefined && item.platform === 'grsai') continue
    const key = `${item.use}|${priceKey(item.platform, item.model)}`
    const row = models.get(key) || { platform: item.platform, model: item.model, use: item.use, count: 0, unpriced: 0, price: findPrice(book, item.platform, item.model), own: Object.hasOwn(book.own, priceKey(item.platform, item.model)) }
    row.count += 1
    if (item.yuan === undefined) row.unpriced += 1
    models.set(key, row)
  }
  return {
    now, ...(since === undefined ? {} : { since }), ranges, days,
    clips: clipCosts(items, metas).slice(0, MAX_CLIPS),
    models: [...models.values()].sort((a, b) => b.unpriced - a.unpriced || b.count - a.count),
    listAt: book.list.at, listSource: book.list.source,
    fillable: fillable(items, book).length,
    rates: book.rates,
    ...(input.cap ? { cap: input.cap } : {}), ...(input.checked ? { checked: input.checked } : {}),
  }
}
