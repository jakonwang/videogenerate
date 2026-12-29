/** 投放、达人、待批准这几个技能共用的依赖（测试可替换）和小函数 */
import type { AiManagerAction, AiManagerApproveOptions, AiManagerPause, AiManagerProposal, AiManagerSettings, AiManagerToolKey } from '../../../../shared/aiManager'
import type { InboxConversation, InboxMessage } from '../../../../shared/creatorInbox'
import type { LedgerRow } from '../../../../shared/creatorLedger'
import type { OutreachItem, OutreachMark, OutreachPlan, OutreachPlanInput, OutreachStartInput } from '../../../../shared/creatorOutreach'
import type { GmvMaxAccountBinding, GmvMaxCampaign, GmvMaxDailyMetric, GmvMaxRecommendation } from '../../tiktok-gmv-max/types'
import type { AdActionFacts } from '../adGuard'
import type { Brake } from '../brakes'
import type { ClaudeDoRecord } from '../claudeDo'
import type { CreatorAction } from '../creatorGuard'

export type ManagerSnapshot = {
  settings: AiManagerSettings
  running: boolean
  proposals: AiManagerProposal[]
  actions: AiManagerAction[]
  paused: Partial<Record<AiManagerToolKey, AiManagerPause>>
  brakes: Brake[]
}
export type AdsData = {
  campaigns: GmvMaxCampaign[]
  bindings: GmvMaxAccountBinding[]
  connections: Array<{ id: string; state: string }>
  metrics: GmvMaxDailyMetric[]
  missingStores: string[]
}
export type Shop = { id: string; name: string }
type PoolRow = { creatorId: string; handle: string; nickname: string; avatar?: string; invitedIn90d?: boolean; collaborated?: boolean; blocked?: boolean; blockedByShop?: boolean }
type SampleRow = { overdue: boolean; postedAt?: number; sample: { creatorId: string; stage: string } }
type StoredItem = OutreachItem & { unconfirmed?: boolean }
export type ShopGoods = { productId: string; title: string; thumb?: string; price?: number; currency?: string; stock?: number }

export type GrowthDeps = {
  manager: () => Promise<ManagerSnapshot>
  recordAction: (action: AiManagerAction) => Promise<unknown>
  /** 替用户批：只收还在等着的，不算用户亲手试成过 */
  approve: (id: string, options?: AiManagerApproveOptions) => Promise<AiManagerProposal>
  skip: (id: string) => Promise<AiManagerProposal>
  undo: (actionId: string) => Promise<AiManagerAction>
  /** 直接办事的全部记录，新的在前 */
  records: () => Promise<Array<Pick<ClaudeDoRecord, 'id' | 'userSaid' | 'at'> & { results: Array<Pick<ClaudeDoRecord['results'][number], 'detail'>> }>>

  adsData: (from: string, to: string, now: number) => Promise<AdsData>
  /** 各计划的保本 ROI；settled 是按结算单算的真实线 */
  breakEvens: () => Promise<Map<string, { roi: number; settled: boolean }>>
  adSuggestions: (campaignId?: string) => Promise<GmvMaxRecommendation[]>
  /** 从 TikTok 重新读一遍计划（只读，不改） */
  syncCampaigns: () => Promise<unknown>
  syncToday: () => Promise<unknown>
  adFacts: (recommendation: GmvMaxRecommendation, now: number, raisedToday: number) => Promise<AdActionFacts | null>
  /** 和投放页手动改同一条路：改前改后都到 TikTok 核对，能撤 */
  applyAd: (input: { campaignId: string; budget?: number; roasBid?: number; operationStatus?: string }) => Promise<GmvMaxRecommendation>

  shops: () => Promise<Shop[]>
  ledger: (shopId: string) => Promise<LedgerRow[]>
  pool: (shopId: string) => Promise<PoolRow[]>
  conversations: (shopId: string) => Promise<InboxConversation[]>
  messages: (shopId: string, conversationId: string) => Promise<InboxMessage[]>
  sentTo: (shopId: string, creatorId: string, since: number) => Promise<Array<{ kind: 'message' | 'invite'; text: string; at: number }>>
  marks: (shopId?: string) => Promise<OutreachMark[]>
  /** 正在排队等着发私信的达人 */
  queued: (shopId: string) => Promise<Set<string>>
  samples: (shopId: string) => Promise<SampleRow[]>
  videos: (shopId: string) => Promise<Array<{ creatorId: string; postedAt: number }>>
  goods: (shopId: string, q: string) => Promise<ShopGoods[]>
  withDelivery: (actions: AiManagerAction[], now: number) => Promise<CreatorAction[]>
  plan: (input: OutreachPlanInput) => Promise<OutreachPlan>
  create: (input: OutreachStartInput) => Promise<{ id: string }>
  task: (id: string) => Promise<{ status: string; items: StoredItem[] }>
}

const manager = async () => (await import('../service')).aiManager
const gmv = async () => (await import('../../tiktok-gmv-max/sqlite')).gmvMaxRepo
const worker = async () => (await import('../../tiktok-gmv-max/workerClient')).gmvMaxWorkerClient
const hub = async () => (await import('../../tiktok-creator-hub/repo')).creatorHubRepo
const outreach = async () => (await import('../../creator-outreach/service')).creatorOutreachService
const repo = async () => await import('../../creator-outreach/repo')

const defaults: GrowthDeps = {
  manager: async () => (await manager()).snapshot(),
  recordAction: async (action) => (await manager()).recordAction(action),
  approve: async (id, options) => (await manager()).approve(id, options, true),
  skip: async (id) => (await manager()).skip(id),
  undo: async (id) => (await manager()).undo(id),
  records: async () => (await import('../claudeDo')).claudeDo.records(),

  adsData: async (from, to, now) => {
    const db = await gmv()
    const { readAdCoverage } = await import('../../tiktok-gmv-max/coverage')
    return { campaigns: db.listCampaigns(), bindings: db.listBindings(), connections: db.listConnections(), metrics: db.listMetricsRange(from, to), missingStores: readAdCoverage(now).missing.map((item) => item.storeName) }
  },
  breakEvens: async () => {
    const view = await (await worker()).call<{ diagnoses: Array<{ campaignId: string; marginSource: string; lines: { breakEvenRoi: number | null } }> }>('getV2Workspace')
    return new Map(view.diagnoses.flatMap((item) => (item.lines.breakEvenRoi ? [[item.campaignId, { roi: item.lines.breakEvenRoi, settled: item.marginSource === 'settlement' }] as const] : [])))
  },
  adSuggestions: async (campaignId) => (campaignId ? (await gmv()).listCampaignRecommendations(campaignId) : (await gmv()).listRecommendations()),
  syncCampaigns: async () => (await worker()).call('syncCampaigns'),
  syncToday: async () => (await worker()).call('syncRealtime'),
  adFacts: async (recommendation, now, raised) => (await import('../adGuard')).buildAdActionFacts(recommendation, now, raised),
  applyAd: async (input) => (await worker()).call<GmvMaxRecommendation>('applyManualChange', [input]),

  shops: async () => (await hub()).listShops().map((shop) => ({ id: shop.id, name: shop.name })),
  ledger: async (shopId) => (await import('../../tiktok-creator-hub/ledger')).ledgerService.rowsFor(shopId),
  pool: async (shopId) => (await hub()).listPool(shopId),
  conversations: async (shopId) => (await repo()).inboxRepo.conversations(shopId),
  messages: async (shopId, conversationId) => (await repo()).inboxRepo.messages(shopId, conversationId),
  sentTo: async (shopId, creatorId, since) => (await repo()).outreachRepo.sentTo(shopId, creatorId, since),
  marks: async (shopId) => (await repo()).outreachRepo.marks(shopId),
  queued: async (shopId) => (await repo()).outreachRepo.busyCreators(shopId, 'message'),
  samples: async (shopId) => (await outreach()).samplesShip(shopId).rows,
  videos: async (shopId) => (await hub()).listVideos(shopId),
  goods: async (shopId, q) => (await outreach()).products({ shopId, q }).then((page) => page.rows),
  withDelivery: async (actions, now) => (await import('../creators')).withDelivery(actions, now),
  plan: async (input) => (await outreach()).plan(input),
  create: async (input) => (await outreach()).create(input),
  task: async (id) => {
    const { outreachRepo } = await repo()
    return { status: outreachRepo.getTask(id)?.status || 'stopped', items: outreachRepo.items(id) }
  },
}
export let deps: GrowthDeps = defaults
export function setGrowthOpsTestDependencies(next: Partial<GrowthDeps>) { deps = { ...defaults, ...next } }

export const text = (value: unknown, max = 200) => String(value ?? '').trim().slice(0, max)
export const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
export const handleOf = (value: unknown) => text(value, 80).replace(/^@/, '').toLowerCase()
export const when = (at?: number) => (at ? new Date(at).toLocaleString('sv-SE') : undefined)
export const errorText = (error: unknown) => text((error as Error)?.message || error, 200) || '没说原因'
/** 标题里要有这个款号，A-29 不能认成 A-291 */
export const hasCode = (title: string, code: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(title)

/** 聊天里的电话、邮箱、账号、地址不给出去 */
export const hideContacts = (value?: string) => (value === undefined ? undefined : String(value)
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[邮箱已隐去]')
  .replace(/(địa chỉ|dia chi|đ\/c|address|地址)[^\n:：]{0,30}?(?:[:：]|(?<![\p{L}\p{N}])(?:là|la|is)(?![\p{L}\p{N}])|是)[^\n]*/giu, '[地址已隐去]')
  .replace(/(?<![\p{L}\p{N}])(?:địa chỉ|dia chi|đ\/c|address)(?![\p{L}\p{N}])[^\n\d]{0,40}\d[^\n]*/giu, '[地址已隐去]')
  .replace(/地址[^\n\d]{0,40}\d[^\n]*/gu, '[地址已隐去]')
  .replace(/(https?:\/\/)?(www\.)?(zalo\.me|wa\.me|t\.me|m\.me|facebook\.com|instagram\.com)\/\S+/gi, '[联系方式已隐去]')
  // 号码要先整串换掉：不然后面那条只吃掉「0912」，剩下的漏出来
  .replace(/\+?\d(?:[\s.()-]{0,2}\d){7,}/g, '[号码已隐去]')
  .replace(/(zalo|telegram|whats ?app|viber|messenger|facebook|instagram|wechat|微信|sđt|sdt|stk)(?:\s*[:：]|[^\n:：.!?]{0,20}?(?:[:：]|(?<![\p{L}\p{N}])(?:là|la|is)(?![\p{L}\p{N}])|[是号]))\s*[:：]?\s*\S+/giu, '[联系方式已隐去]'))

export async function shopOf(name: unknown): Promise<Shop> {
  const want = text(name, 120)
  if (!want) throw new Error('没写哪家店')
  const hits = (await deps.shops()).filter((shop) => shop.name.trim().toLowerCase() === want.toLowerCase() || shop.id === want)
  if (hits.length !== 1) throw new Error(hits.length ? `有 ${hits.length} 家店都叫「${want}」` : `没找到店铺「${want}」`)
  return hits[0]!
}
