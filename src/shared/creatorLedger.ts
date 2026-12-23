// 达人一本账（第五期）：每个达人带来多少成交、花了多少（商品成本 / 样品 / 佣金）、净赚多少、走到哪一步、该升还是该降。
// 纯函数，主进程算好给界面；单测在 test/creator-ledger.smoke.ts。
import type { CreatorHubCrmRow, CreatorHubOrder, CreatorHubProductCost, CreatorHubSample, CreatorHubSettings, CreatorHubVideo } from './creatorHub'
import { classifySample, costKey, isShipped, sampleCost } from './creatorHubFulfillment'
import { messageProblem } from './creatorOutreach'

const DAY = 86_400_000

/** 往来走到哪一步（阶段看板的七列） */
export type LedgerStage = 'todo' | 'invited' | 'applied' | 'shipped' | 'posted' | 'ordered' | 'longterm'
export const LEDGER_STAGES: LedgerStage[] = ['todo', 'invited', 'applied', 'shipped', 'posted', 'ordered', 'longterm']

export type LedgerLevel = 'A' | 'B' | 'C'

/** 本地给达人记的东西（存在达人资料上） */
export type LedgerMark = {
  level?: LedgerLevel
  levelPrev?: LedgerLevel
  levelAt?: number
  /** 自己手动定的等级：规则不会改回去 */
  levelManual?: LedgerLevel
  /** 在复投名单里 */
  repeat?: boolean
  repeatAt?: number
  /** 你手动放进来的（user）不提示「不再够条件」 */
  repeatBy?: 'user' | 'rule'
  blocked?: boolean
  tags?: string[]
}

/** 在复投名单里、但现在不够条件了。unsure：成本没填全，算不准，不建议移出 */
export type LedgerRepeatOut = { kind: 'noVideo' | 'loss' | 'roi' | 'gmv' | 'unsure'; /** 几份样品没发视频 / 净赚是样品成本的几倍 */ value?: number; /** 要几倍 */ need?: number }

export type LedgerProduct = {
  productId: string
  title: string
  thumb?: string
  commissionRate?: number
  samples: number
  sampleCost: number
  videos: number
  orders: number
  gmv: number
  productCost: number
  commission: number
  net: number
  /** 净赚 / 样品成本 */
  roi?: number
}

export type LedgerRow = {
  key: string
  shopId: string
  creatorId: string
  handle: string
  nickname: string
  avatar?: string
  followers: number
  stage: LedgerStage
  /** 申请过几次样品（不算取消的） */
  applied: number
  samplesShipped: number
  /** 到期没发视频的样品数 */
  noVideo: number
  sampleCost: number
  commission: number
  gmv: number
  gmv30: number
  productCost: number
  /** 有订单的商品没填成本（净赚偏高） */
  costMissing: boolean
  net: number
  roi?: number
  orders: number
  videos: number
  level: LedgerLevel
  levelPrev?: LedgerLevel
  levelAt?: number
  levelManual?: LedgerLevel
  repeat: boolean
  repeatOut?: LedgerRepeatOut
  blocked: boolean
  /** 规则说该拉黑了（只提示） */
  blockHint: boolean
  replied: boolean
  invitedAt?: number
  /** 最近一次往来（邀约 / 私信 / 申请样品 / 视频 / 订单） */
  lastAt?: number
  lastOrderAt?: number
  /** 当前阶段从什么时候开始 */
  stageSince?: number
  tags: string[]
}

export type LedgerEvent = { kind: 'invite' | 'apply' | 'ship' | 'video' | 'order' | 'repeat'; at: number; value?: number; text?: string }
export type LedgerNext = 'inviteNew' | 'nudgeVideo' | 'tryOther' | 'drop' | 'followUp' | 'invite'
export type LedgerDetail = { row: LedgerRow; products: LedgerProduct[]; timeline: LedgerEvent[]; next: LedgerNext; currency?: string }

/* ------------------------------------------------------------ 升降级规则 */

export type LevelRules = {
  upA: { on: boolean; gmv30: number; roi: number }
  atLeastB: { on: boolean }
  downC: { on: boolean; noVideo: number }
  blockHint: { on: boolean; noVideo: number }
  decayA: { on: boolean; days: number }
}
export const LEVEL_RULES_DEFAULT: LevelRules = {
  upA: { on: true, gmv30: 3_000_000, roi: 5 },
  atLeastB: { on: true },
  downC: { on: true, noVideo: 2 },
  blockHint: { on: true, noVideo: 3 },
  decayA: { on: false, days: 60 },
}

const num = (value: unknown, fallback: number, min = 0) => {
  const n = Number(value)
  return Number.isFinite(n) && n >= min ? n : fallback
}
export function cleanLevelRules(input?: Partial<LevelRules> | null): LevelRules {
  const d = LEVEL_RULES_DEFAULT
  const v = input || {}
  return {
    upA: { on: v.upA?.on ?? d.upA.on, gmv30: num(v.upA?.gmv30, d.upA.gmv30), roi: num(v.upA?.roi, d.upA.roi) },
    atLeastB: { on: v.atLeastB?.on ?? d.atLeastB.on },
    downC: { on: v.downC?.on ?? d.downC.on, noVideo: Math.round(num(v.downC?.noVideo, d.downC.noVideo, 1)) },
    blockHint: { on: v.blockHint?.on ?? d.blockHint.on, noVideo: Math.round(num(v.blockHint?.noVideo, d.blockHint.noVideo, 1)) },
    decayA: { on: v.decayA?.on ?? d.decayA.on, days: Math.round(num(v.decayA?.days, d.decayA.days, 1)) },
  }
}

/** 规则算出来的等级；起点是原来的达人分（A/B 不变，C/D 算 C） */
export function ruleLevel(row: Pick<LedgerRow, 'gmv30' | 'roi' | 'videos' | 'orders' | 'noVideo' | 'lastOrderAt'>, base: CreatorHubCrmRow['tier'], rules: LevelRules, now: number) {
  let level: LedgerLevel = base === 'A' ? 'A' : base === 'B' ? 'B' : 'C'
  let repeat = false
  if (rules.decayA.on && level === 'A' && (!row.lastOrderAt || now - row.lastOrderAt > rules.decayA.days * DAY)) level = 'B'
  if (rules.atLeastB.on && row.videos > 0 && row.orders > 0 && level === 'C') level = 'B'
  if (rules.upA.on && row.orders > 0 && (row.gmv30 >= rules.upA.gmv30 || (row.roi ?? 0) >= rules.upA.roi)) { level = 'A'; repeat = true }
  if (rules.downC.on && row.noVideo >= rules.downC.noVideo) { level = 'C'; repeat = false }
  const blockHint = rules.blockHint.on && row.noVideo >= rules.blockHint.noVideo
  return { level, repeat, blockHint }
}

/** 名单里的人按现在的规则还够不够条件；够就返回空。只提示，不自动移出 */
export function repeatOutOf(row: Pick<LedgerRow, 'gmv30' | 'roi' | 'net' | 'orders' | 'noVideo' | 'costMissing'>, rules: LevelRules, sampleCostMissing = false): LedgerRepeatOut | undefined {
  // 「升 A」规则关着：没有标准可比
  if (!rules.upA.on) return undefined
  const late = rules.downC.on && row.noVideo >= rules.downC.noVideo
  if (!late && row.orders > 0 && row.gmv30 >= rules.upA.gmv30) return undefined
  if (row.costMissing || sampleCostMissing) return { kind: 'unsure' }
  if (late) return { kind: 'noVideo', value: row.noVideo }
  if (row.orders > 0 && (row.roi ?? 0) >= rules.upA.roi) return undefined
  if (row.net < 0) return { kind: 'loss' }
  // 往下取一位小数：4.97 不写成「5 倍，没到 5 倍」
  if (row.roi != null) return { kind: 'roi', value: Math.floor(row.roi * 10) / 10, need: rules.upA.roi }
  return { kind: 'gmv' }
}

/* ------------------------------------------------------------ 一本账 */

export type LedgerInput = {
  crm: CreatorHubCrmRow[]
  samples: CreatorHubSample[]
  orders: CreatorHubOrder[]
  costs: CreatorHubProductCost[]
  videos: CreatorHubVideo[]
  marks: Record<string, { invitedAt?: number; messagedAt?: number }>
  local: Record<string, LedgerMark>
  replied: Set<string>
  /** 名单里有、但还没往来的人（阶段 = 待联系） */
  extra?: Array<{ key: string; shopId: string; creatorId: string; handle: string; nickname: string; avatar?: string; followers: number }>
  settings: CreatorHubSettings
  rules: LevelRules
  now: number
}

type Acc = { row: LedgerRow; products: Map<string, LedgerProduct>; events: LedgerEvent[]; done: number; sampleCostMissing?: boolean; firstVideo?: number; firstOrder?: number; firstShip?: number; firstApply?: number }

const orderCommission = (order: CreatorHubOrder) => order.actualCommission ?? order.estCommission ?? 0
const orderQty = (order: CreatorHubOrder) => Math.max(0, order.quantity - (order.refundQuantity || 0) - (order.returnQuantity || 0))

/** 算全部达人的一本账；detail 给某个人的按商品拆开和时间线 */
export function buildLedger(input: LedgerInput): { rows: LedgerRow[]; detail: (key: string) => LedgerDetail | undefined } {
  const costs = new Map(input.costs.map((item) => [item.id, item]))
  const unitCost = (shopId: string, productId?: string, skuId?: string) => {
    if (!productId) return undefined
    const cost = costs.get(costKey(shopId, productId, skuId)) || costs.get(costKey(shopId, productId))
    return cost ? cost.unitCost + cost.shippingCost : undefined
  }
  const accs = new Map<string, Acc>()
  const byHandle = new Map<string, string>()
  const blank = (key: string, base: { shopId: string; creatorId: string; handle: string; nickname: string; avatar?: string; followers: number }): Acc => {
    const local = input.local[key] || {}
    return {
      row: {
        key, shopId: base.shopId, creatorId: base.creatorId, handle: base.handle, nickname: base.nickname, avatar: base.avatar, followers: base.followers,
        stage: 'todo', applied: 0, samplesShipped: 0, noVideo: 0, sampleCost: 0, commission: 0, gmv: 0, gmv30: 0, productCost: 0, costMissing: false, net: 0, orders: 0, videos: 0,
        level: 'C', levelPrev: local.levelPrev, levelAt: local.levelAt, levelManual: local.levelManual, repeat: Boolean(local.repeat), blocked: Boolean(local.blocked), blockHint: false,
        replied: input.replied.has(key), tags: local.tags || [],
      },
      products: new Map(),
      events: [],
      done: 0,
    }
  }
  const tiers = new Map<string, CreatorHubCrmRow['tier']>()
  for (const crm of input.crm) {
    const acc = blank(crm.key, { shopId: crm.shopId, creatorId: crm.creatorId, handle: crm.creatorHandle, nickname: crm.creatorNickname, avatar: crm.creatorAvatar, followers: crm.followers })
    acc.row.blocked = acc.row.blocked || crm.blocked
    acc.row.tags = crm.tags.length ? crm.tags : acc.row.tags
    acc.row.videos = crm.videos + crm.lives
    // 没有订单明细时，用达人表现里的成交和佣金
    acc.row.gmv = crm.gmv
    acc.row.commission = crm.commission
    acc.row.orders = crm.orders
    accs.set(crm.key, acc)
    tiers.set(crm.key, crm.tier)
    if (crm.creatorHandle) byHandle.set(`${crm.shopId}:${crm.creatorHandle.toLowerCase()}`, crm.key)
  }
  const find = (shopId: string, creatorId: string, handle?: string) => accs.get(`${shopId}:${creatorId}`) || (handle ? accs.get(byHandle.get(`${shopId}:${handle.toLowerCase()}`) || '') : undefined)
  const product = (acc: Acc, productId: string, title?: string, thumb?: string) => {
    let item = acc.products.get(productId)
    if (!item) {
      item = { productId, title: title || productId, thumb, samples: 0, sampleCost: 0, videos: 0, orders: 0, gmv: 0, productCost: 0, commission: 0, net: 0 }
      acc.products.set(productId, item)
    }
    if (!item.thumb && thumb) item.thumb = thumb
    if ((!item.title || item.title === productId) && title) item.title = title
    return item
  }

  // 样品
  for (const sample of input.samples) {
    const acc = find(sample.shopId, sample.creatorId, sample.creatorHandle)
    // 平台把「寄了样、到期没交视频」的也标成取消：寄出过的照样算样品和超期
    if (!acc || (sample.stage === 'cancelled' && !sample.hasSampleOrder)) continue
    acc.row.applied += 1
    acc.firstApply = Math.min(acc.firstApply ?? Infinity, sample.createdAt)
    acc.events.push({ kind: 'apply', at: sample.createdAt, text: sample.productTitle })
    const item = product(acc, sample.productId, sample.productTitle, sample.skuImage)
    if (sample.commissionRate != null) item.commissionRate = sample.commissionRate
    if (!isShipped(sample)) continue
    const known = sampleCost(sample, costs)
    if (known == null) acc.sampleCostMissing = true
    const cost = known ?? 0
    acc.row.samplesShipped += 1
    acc.row.sampleCost += cost
    item.samples += 1
    item.sampleCost += cost
    const shippedAt = sample.stageSince && sample.stage !== 'shipped' ? sample.stageSince : sample.createdAt
    acc.firstShip = Math.min(acc.firstShip ?? Infinity, shippedAt)
    acc.events.push({ kind: 'ship', at: shippedAt, value: cost, text: sample.productTitle })
    if (classifySample(sample, input.settings, input.now) === 'overdue') acc.row.noVideo += 1
    // 平台标了「已完成」= 交了视频（视频列表只有近期的，老视频不在里面）
    if (sample.stage === 'completed') { acc.done += 1; acc.firstVideo = Math.min(acc.firstVideo ?? Infinity, sample.stageSince || shippedAt) }
  }
  // 视频
  for (const video of input.videos) {
    const acc = find(video.shopId, video.creatorId, video.creatorHandle)
    if (!acc) continue
    acc.firstVideo = Math.min(acc.firstVideo ?? Infinity, video.postedAt)
    acc.events.push({ kind: 'video', at: video.postedAt, text: video.title })
    video.productIds.forEach((id, i) => { product(acc, id, video.productTitles[i]).videos += 1 })
  }
  // 订单：有明细就按明细重算成交 / 佣金 / 商品成本
  const fromOrders = new Set<string>()
  for (const order of input.orders) {
    const acc = find(order.shopId, order.creatorId, order.creatorHandle)
    if (!acc) continue
    if (!fromOrders.has(acc.row.key)) {
      fromOrders.add(acc.row.key)
      acc.row.gmv = 0
      acc.row.commission = 0
      acc.row.orders = 0
    }
    const qty = orderQty(order)
    const amount = order.unitPrice * qty
    const commission = orderCommission(order)
    const cost = unitCost(order.shopId, order.productId, order.skuId)
    if (cost == null && qty > 0) acc.row.costMissing = true
    acc.row.gmv += amount
    acc.row.commission += commission
    acc.row.orders += 1
    acc.row.productCost += (cost ?? 0) * qty
    if (input.now - order.createdAt <= 30 * DAY) acc.row.gmv30 += amount
    acc.row.lastOrderAt = Math.max(acc.row.lastOrderAt || 0, order.createdAt)
    acc.firstOrder = Math.min(acc.firstOrder ?? Infinity, order.createdAt)
    acc.events.push({ kind: 'order', at: order.createdAt, value: amount, text: order.productTitle })
    const item = product(acc, order.productId || order.skuId, order.productTitle)
    item.orders += 1
    item.gmv += amount
    item.commission += commission
    item.productCost += (cost ?? 0) * qty
    if (order.standardRate != null && item.commissionRate == null) item.commissionRate = order.standardRate
  }
  // 名单里还没往来的人
  for (const extra of input.extra || []) if (!accs.has(extra.key)) accs.set(extra.key, blank(extra.key, extra))

  const rows: LedgerRow[] = []
  for (const acc of accs.values()) {
    const row = acc.row
    const mark = input.marks[row.key]
    row.invitedAt = mark?.invitedAt || mark?.messagedAt
    if (row.invitedAt) acc.events.push({ kind: 'invite', at: row.invitedAt })
    // 没订单明细但有达人表现：近 30 天成交按表现算（表现窗口默认 28 天）
    if (!fromOrders.has(row.key) && row.gmv > 0 && input.settings.analyticsWindowDays <= 31) row.gmv30 = row.gmv
    // 交过视频的样品至少算这么多个视频
    row.videos = Math.max(row.videos, acc.done)
    row.net = row.gmv - row.productCost - row.sampleCost - row.commission
    row.roi = row.sampleCost > 0 ? row.net / row.sampleCost : undefined
    for (const item of acc.products.values()) {
      item.net = item.gmv - item.productCost - item.sampleCost - item.commission
      item.roi = item.sampleCost > 0 ? item.net / item.sampleCost : undefined
    }
    const ruled = ruleLevel(row, tiers.get(row.key) || 'C', input.rules, input.now)
    row.level = row.levelManual || ruled.level
    row.repeat = row.repeat || ruled.repeat
    row.blockHint = ruled.blockHint && !row.blocked
    if (row.repeat && !row.blocked && input.local[row.key]?.repeatBy !== 'user') row.repeatOut = repeatOutOf(row, input.rules, acc.sampleCostMissing)
    if (input.local[row.key]?.repeatAt) acc.events.push({ kind: 'repeat', at: input.local[row.key].repeatAt! })
    // 阶段：从最远的一步往回看
    const steps: Array<[LedgerStage, number | undefined, boolean]> = [
      ['longterm', input.local[row.key]?.repeatAt, row.repeat],
      ['ordered', acc.firstOrder, row.orders > 0 || row.gmv > 0],
      ['posted', acc.firstVideo, row.videos > 0],
      ['shipped', acc.firstShip, row.samplesShipped > 0],
      ['applied', acc.firstApply, row.applied > 0],
      ['invited', row.invitedAt, Boolean(row.invitedAt)],
    ]
    const hit = steps.find(([, , ok]) => ok)
    row.stage = hit ? hit[0] : 'todo'
    row.stageSince = hit?.[1] && Number.isFinite(hit[1]) ? hit[1] : undefined
    acc.events.sort((a, b) => a.at - b.at)
    row.lastAt = acc.events.length ? acc.events[acc.events.length - 1].at : undefined
    rows.push(row)
  }
  rows.sort((a, b) => b.net - a.net || b.gmv - a.gmv || (b.lastAt || 0) - (a.lastAt || 0))

  return {
    rows,
    detail(key: string) {
      const acc = accs.get(key)
      if (!acc) return undefined
      const products = [...acc.products.values()].filter((item) => item.samples || item.orders || item.videos).sort((a, b) => b.net - a.net)
      // 时间线：每种事情只留第一次（邀约、申请、寄样、视频、第一单、进复投）
      const seen = new Set<string>()
      const timeline = acc.events.filter((event) => (seen.has(event.kind) ? false : (seen.add(event.kind), true)))
      return { row: acc.row, products, timeline, next: nextStep(acc.row) }
    },
  }
}

/** 给这个人的下一步建议 */
export function nextStep(row: LedgerRow): LedgerNext {
  if (row.blockHint || (row.noVideo >= 2 && row.orders === 0)) return 'drop'
  if (row.stage === 'shipped' && row.noVideo > 0) return 'nudgeVideo'
  if (row.level === 'A' || row.repeat) return 'inviteNew'
  if (row.stage === 'posted') return 'tryOther'
  if (row.stage === 'invited' || row.stage === 'applied') return 'followUp'
  if (row.stage === 'todo') return 'invite'
  return row.net > 0 ? 'inviteNew' : 'tryOther'
}

/* ------------------------------------------------------------ 名单 */

export type LedgerSmartList = 'sold30' | 'repeat' | 'roi3' | 'noVideo' | 'repliedNoDeal' | 'bigNoSale'
export const LEDGER_SMART_LISTS: LedgerSmartList[] = ['sold30', 'repeat', 'roi3', 'noVideo', 'repliedNoDeal', 'bigNoSale']

/** 按条件建的名单：条件都是「且」 */
export type LedgerFilter = { stage?: LedgerStage; level?: LedgerLevel; gmvMin?: number; roiMin?: number; followersMin?: number; noVideo?: boolean; repeat?: boolean }

export function inSmartList(row: LedgerRow, list: LedgerSmartList) {
  if (row.blocked) return false
  if (list === 'sold30') return row.gmv30 > 0
  if (list === 'repeat') return row.repeat
  if (list === 'roi3') return (row.roi ?? 0) >= 3
  if (list === 'noVideo') return row.samplesShipped > 0 && row.videos === 0 && row.noVideo > 0
  if (list === 'repliedNoDeal') return row.replied && row.applied === 0 && row.orders === 0
  return row.followers >= 10_000 && row.videos > 0 && row.orders === 0
}

export function matchFilter(row: LedgerRow, filter: LedgerFilter) {
  if (filter.stage && row.stage !== filter.stage) return false
  if (filter.level && row.level !== filter.level) return false
  if (filter.gmvMin != null && row.gmv < filter.gmvMin) return false
  if (filter.roiMin != null && (row.roi ?? -Infinity) < filter.roiMin) return false
  if (filter.followersMin != null && row.followers < filter.followersMin) return false
  if (filter.noVideo && !(row.noVideo > 0)) return false
  if (filter.repeat && !row.repeat) return false
  return true
}

export type LedgerTotals = { creators: number; gmv: number; sampleCost: number; commission: number; productCost: number; net: number; roi?: number; costMissing: number }
export function ledgerTotals(rows: LedgerRow[]): LedgerTotals {
  const t: LedgerTotals = { creators: rows.length, gmv: 0, sampleCost: 0, commission: 0, productCost: 0, net: 0, costMissing: 0 }
  for (const row of rows) {
    t.gmv += row.gmv
    t.sampleCost += row.sampleCost
    t.commission += row.commission
    t.productCost += row.productCost
    t.net += row.net
    if (row.costMissing) t.costMissing += 1
  }
  t.roi = t.sampleCost > 0 ? t.net / t.sampleCost : undefined
  return t
}

/* ------------------------------------------------------------ 阶段看板 */

export type LedgerStuck = 'staleInvite' | 'acceptedNoSample' | 'noVideo'
export type LedgerBoardColumn = { stage: LedgerStage; count: number; rate?: number; top: LedgerRow[]; stuck?: { kind: LedgerStuck; count: number }; month?: number }

/**
 * 七列：每列人数、到下一步的转化率（已经走过这一步的人里有多少走到了下一步）、列里最近的几个人、卡住的人。
 * 「已邀约超 14 天没接受」「申请了样品但没寄」「到货超 7 天没发视频」三种卡点给一键处理。
 */
export function ledgerBoard(rows: LedgerRow[], now: number, top = 6): LedgerBoardColumn[] {
  // 转化率按真实往来算：被邀约的人里有多少申请了样品、申请的里有多少寄出了……（有人没被邀约就自己来申请，不能按列数相除）
  const ratio = (from: (row: LedgerRow) => boolean, to: (row: LedgerRow) => boolean) => {
    const base = rows.filter(from)
    return base.length ? base.filter(to).length / base.length : undefined
  }
  const rates: Partial<Record<LedgerStage, number | undefined>> = {
    invited: ratio((row) => Boolean(row.invitedAt), (row) => row.applied > 0),
    applied: ratio((row) => row.applied > 0, (row) => row.samplesShipped > 0),
    shipped: ratio((row) => row.samplesShipped > 0, (row) => row.videos > 0),
    posted: ratio((row) => row.videos > 0, (row) => row.orders > 0 || row.gmv > 0),
    ordered: ratio((row) => row.orders > 0 || row.gmv > 0, (row) => row.repeat),
  }
  return LEDGER_STAGES.map((stage) => {
    const list = rows.filter((row) => row.stage === stage)
    const column: LedgerBoardColumn = {
      stage,
      count: list.length,
      rate: rates[stage],
      top: [...list].sort((a, b) => (b.stageSince || 0) - (a.stageSince || 0) || b.gmv - a.gmv).slice(0, top),
    }
    const old = (row: LedgerRow, days: number) => Boolean(row.stageSince && now - row.stageSince > days * DAY)
    if (stage === 'invited') column.stuck = { kind: 'staleInvite', count: list.filter((row) => old(row, 14)).length }
    if (stage === 'applied') column.stuck = { kind: 'acceptedNoSample', count: list.length }
    if (stage === 'shipped') column.stuck = { kind: 'noVideo', count: list.filter((row) => row.noVideo > 0).length }
    if (column.stuck && !column.stuck.count) delete column.stuck
    if (stage === 'longterm') column.month = list.reduce((sum, row) => sum + row.gmv30, 0)
    return column
  })
}

/* ------------------------------------------------------------ 升降级变化 */

export type LevelChange = { key: string; from: LedgerLevel; to: LedgerLevel }

/** 和上次存下的等级比，哪些人变了（手动定的不算） */
export function levelChanges(rows: LedgerRow[], stored: Record<string, LedgerMark>): LevelChange[] {
  const out: LevelChange[] = []
  for (const row of rows) {
    if (row.levelManual) continue
    const before = stored[row.key]?.level
    if (before && before !== row.level) out.push({ key: row.key, from: before, to: row.level })
  }
  return out
}

/** 预览：换一套规则后，今天会升到 A / 降到 C / 提示拉黑的人 */
export function previewRules(rows: LedgerRow[], tiers: Record<string, CreatorHubCrmRow['tier']>, rules: LevelRules, now: number) {
  const up: LedgerRow[] = []
  const down: LedgerRow[] = []
  const block: LedgerRow[] = []
  const counts = { upA: 0, atLeastB: 0, downC: 0, blockHint: 0, decayA: 0 }
  for (const row of rows) {
    if (row.levelManual || row.blocked) continue
    const base = tiers[row.key] || 'C'
    const next = ruleLevel(row, base, rules, now)
    if (next.level === 'A' && row.level !== 'A') up.push(row)
    if (next.level === 'C' && row.level !== 'C') down.push(row)
    if (next.blockHint) block.push(row)
    if (rules.upA.on && next.level === 'A' && next.repeat) counts.upA += 1
    if (rules.atLeastB.on && row.videos > 0 && row.orders > 0 && base !== 'A' && base !== 'B') counts.atLeastB += 1
    if (rules.downC.on && row.noVideo >= rules.downC.noVideo) counts.downC += 1
    if (next.blockHint) counts.blockHint += 1
    if (rules.decayA.on && base === 'A' && (!row.lastOrderAt || now - row.lastOrderAt > rules.decayA.days * DAY)) counts.decayA += 1
  }
  return { up, down, block, counts }
}

export type LevelPreviewPerson = { key: string; handle: string; nickname: string; avatar?: string; gmv30: number; roi?: number; noVideo: number }
export type LevelPreview = { counts: Record<keyof LevelRules, number>; up: LevelPreviewPerson[]; down: LevelPreviewPerson[]; block: LevelPreviewPerson[] }

/* ------------------------------------------------------------ 授权码（Spark Code） */

export type SparkStatus = 'requested' | 'got'
export type SparkRecord = { videoId: string; shopId: string; creatorId: string; status: SparkStatus; requestedAt: number; nudges: number; code?: string; codeAt?: number; expireAt?: number }

/** 达人在私信里发来的授权码：# 开头的一长串字母数字 */
const SPARK_RE = /#[A-Za-z0-9+/=]{30,}/
export function findSparkCode(text: string) {
  return String(text || '').match(SPARK_RE)?.[0]
}

/** 值得投：近 30 天成交排在前 10%，或者完播率 ≥ 8% */
export function worthAds(videos: CreatorHubVideo[], now: number) {
  const recent = videos.filter((video) => now - video.postedAt <= 30 * DAY && video.gmv > 0).sort((a, b) => b.gmv - a.gmv)
  const cut = recent.length ? recent[Math.max(0, Math.ceil(recent.length * 0.1) - 1)].gmv : Infinity
  // 完播率高也要有成交、有一定播放（播放太少完播率没意义）、是近 90 天的视频（太老的码多半过期）
  const strongFinish = (video: CreatorHubVideo) => (video.finishRate ?? 0) >= 0.08 && video.gmv > 0 && video.views >= 1000 && now - video.postedAt <= 90 * DAY
  return new Set(videos.filter((video) => (now - video.postedAt <= 30 * DAY && video.gmv > 0 && video.gmv >= cut) || strongFinish(video)).map((video) => video.id))
}

/** 默认的要码私信（发给达人，按店铺地区用当地话；越南用越南语，其他用英语） */
/** {video} 换成是哪条视频：不写清楚，达人会反问「要哪个视频」；步骤按 TikTok 官方帮助页 */
export const SPARK_REQUEST_MESSAGE = 'Video {video} của bạn bán rất tốt! Shop muốn chạy quảng cáo cho video này. Bạn mở video đó → bấm dấu ba chấm (⋯) → Cài đặt quảng cáo → bật Ủy quyền quảng cáo → Tạo mã, rồi sao chép mã gửi vào đây giúp shop nhé. Cảm ơn bạn nhiều ❤️'
export const SPARK_REQUEST_MESSAGE_EN = 'Your video {video} is selling really well! We would love to run ads on it. Could you open that video → tap the three dots (⋯) → Ad settings → turn on Ad authorization → Generate code, then copy the code and send it here? Thank you so much ❤️'
const isVn = (region?: string) => String(region || '').toUpperCase() === 'VN'
/** 达人一眼能认出来的说法：发布日期 + 标题；标题里有链接、长串数字的不带（平台会拒） */
export function sparkVideoLabel(video: { title?: string; postedAt?: number }, region?: string, utcOffset = 7) {
  const caption = String(video.title || '').replace(/[{}"“”]/g, '').replace(/\s+/g, ' ').trim()
  const short = [...caption].length > 60 ? `${[...caption].slice(0, 60).join('').trim()}…` : caption
  const usable = short && !messageProblem(short, 200) ? `"${short}"` : ''
  const date = video.postedAt ? new Date(video.postedAt + utcOffset * 3_600_000) : undefined
  const day = date ? `${isVn(region) ? 'đăng ngày' : 'posted on'} ${isVn(region) ? `${date.getUTCDate()}/${date.getUTCMonth() + 1}` : `${date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${date.getUTCDate()}`}` : ''
  return [usable, day && usable ? `(${day})` : day].filter(Boolean).join(' ')
}
/** 不带 video 时留着 {video}，由发送的地方按人换 */
export const sparkMessageFor = (region?: string, video?: { title?: string; postedAt?: number }, utcOffset = 7) => {
  const message = isVn(region) ? SPARK_REQUEST_MESSAGE : SPARK_REQUEST_MESSAGE_EN
  return video ? message.replace('{video}', () => sparkVideoLabel(video, region, utcOffset)).replace(/ {2,}/g, ' ') : message
}
