/**
 * AI 店长「全自动额度」：你一次定好，店长和 Claude 只能在里面自己做，超出的都等你点头。
 * 护栏都在主进程代码里；大模型、Claude 的派活单、达人消息都改不了这里的数。
 */

/** 每件事自动做之前都要过一遍：auto 可以自己做，ask 留给你，block 今天不做也不提 */
export type CapVerdict = { verdict: 'auto' | 'ask' | 'block'; reason: string }

/** 给老达人的私信分三类，各有各的开关和人数（都用「催视频」那个工具发） */
export const CREATOR_PICK_KINDS = ['comeback', 'newstyle', 'trynew'] as const
export type CreatorPickKind = (typeof CREATOR_PICK_KINDS)[number]
/** 每个店每天最多几位，设置里填再大也不超过这个数 */
export const CREATOR_PICK_MAX: Record<CreatorPickKind, number> = { comeback: 20, newstyle: 20, trynew: 2 }

export type AiManagerCaps = {
  ads: {
    /** 一次最多加多少（%） */
    maxRaisePct: number
    /** 同一个计划两次改动至少隔几天 */
    cooldownDays: number
    /** 全部计划一天的花费上限（店铺币种），0 = 没填：不自动加预算 */
    maxDailySpend: number
    /** 近 7 天花费占比到这个数（%）的算主力计划，降预算、停计划都先问你 */
    mainSharePct: number
    /** 判断亏钱至少要有几单 */
    minOrders: number
  }
  creators: {
    /** 每个店每天自动通过几份样品 */
    samplesPerShop: number
    /** 自动批样品的最低履约率（0～1）；没有履约记录的留给你 */
    minFulfillment: number
    /** 每天自动发几条私信（回复、催、请再拍、要授权码合计） */
    messagesPerDay: number
    /** 停更请再拍、请拍新款、试新品类：能不能自己发、每店每天几位 */
    kinds: Record<CreatorPickKind, { auto: boolean; perShop: number }>
    /** 用店铺账号去达人广场给主推款搜新达人（每天最多 3 次）。默认关，只能在电脑上开 */
    scoutSearch: boolean
  }
  brakes: {
    /** 投放数据落后几天就停 */
    staleDays: number
    /** 利润连跌几天就停 */
    profitDownDays: number
    /** 同一件事连着失败几次就停 */
    failures: number
  }
}

export const AI_MANAGER_CAPS_DEFAULTS: AiManagerCaps = {
  ads: { maxRaisePct: 20, cooldownDays: 3, maxDailySpend: 0, mainSharePct: 20, minOrders: 10 },
  creators: { samplesPerShop: 5, minFulfillment: 0.6, messagesPerDay: 20, kinds: { comeback: { auto: false, perShop: 3 }, newstyle: { auto: false, perShop: 3 }, trynew: { auto: false, perShop: 2 } }, scoutSearch: false },
  brakes: { staleDays: 1, profitDownDays: 3, failures: 2 },
}

const clamp = (value: unknown, fallback: number, min: number, max: number) => {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

export function normalizeAiManagerCaps(input: any = {}): AiManagerCaps {
  const src = input && typeof input === 'object' ? input : {}
  const d = AI_MANAGER_CAPS_DEFAULTS
  return {
    ads: {
      maxRaisePct: Math.round(clamp(src.ads?.maxRaisePct, d.ads.maxRaisePct, 5, 30)),
      cooldownDays: Math.round(clamp(src.ads?.cooldownDays, d.ads.cooldownDays, 3, 14)),
      maxDailySpend: Math.round(clamp(src.ads?.maxDailySpend, d.ads.maxDailySpend, 0, 1e12)),
      mainSharePct: Math.round(clamp(src.ads?.mainSharePct, d.ads.mainSharePct, 5, 100)),
      minOrders: Math.round(clamp(src.ads?.minOrders, d.ads.minOrders, 5, 200)),
    },
    creators: {
      samplesPerShop: Math.round(clamp(src.creators?.samplesPerShop, d.creators.samplesPerShop, 0, 20)),
      minFulfillment: clamp(src.creators?.minFulfillment, d.creators.minFulfillment, 0.3, 1),
      messagesPerDay: Math.round(clamp(src.creators?.messagesPerDay, d.creators.messagesPerDay, 0, 50)),
      kinds: Object.fromEntries(CREATOR_PICK_KINDS.map((kind) => {
        const item = src.creators?.kinds?.[kind]
        return [kind, { auto: item?.auto === true, perShop: Math.round(clamp(item?.perShop, d.creators.kinds[kind].perShop, 0, CREATOR_PICK_MAX[kind])) }]
      })) as AiManagerCaps['creators']['kinds'],
      scoutSearch: src.creators?.scoutSearch === true,
    },
    brakes: {
      staleDays: Math.round(clamp(src.brakes?.staleDays, d.brakes.staleDays, 1, 3)),
      profitDownDays: Math.round(clamp(src.brakes?.profitDownDays, d.brakes.profitDownDays, 2, 7)),
      failures: Math.round(clamp(src.brakes?.failures, d.brakes.failures, 1, 3)),
    },
  }
}

/** 只改一类时，另外几类保持原样 */
export function mergeCreatorCaps(current: AiManagerCaps['creators'], patch: Partial<AiManagerCaps['creators']> = {}): AiManagerCaps['creators'] {
  const kinds = Object.fromEntries(CREATOR_PICK_KINDS.map((kind) => [kind, { ...current.kinds[kind], ...(patch.kinds?.[kind] || {}) }])) as AiManagerCaps['creators']['kinds']
  return { ...current, ...patch, kinds }
}

/**
 * 达人的某一类事能不能自己做。三类老达人私信看自己的开关（「催视频」设成自动也不会带上它们）；
 * 回消息、要授权码、审样品、催视频看工具权限。
 */
export function creatorAuto(settings: { permissions: Record<string, string>; caps: Pick<AiManagerCaps, 'creators'> }, tool: string, kind: string): boolean {
  const own = settings.caps.creators.kinds[kind as CreatorPickKind]
  return own ? own.auto && settings.permissions[tool] !== 'off' : settings.permissions[tool] === 'auto'
}
