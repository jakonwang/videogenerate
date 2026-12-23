/**
 * 手机审核 · AI 店长的待批。
 *   - 只读快照，不走 state()（那个会同步、写库）
 *   - 同意、不要都走电脑上原来那条路；投放的同意前再从 TikTok 核对一遍，过不了就不批
 *   - 回达人的：对方又说了新话就不能按旧草稿发
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { AiManagerAction, AiManagerProposal, AiManagerSettings } from '../../../../shared/aiManager'
import { plainProblem } from '../../../../shared/managerProblem'
import type { ManagerScope, ManagerSolo } from '../../../../shared/managerBulk'
import type { InboxConversation } from '../../../../shared/creatorInbox'
import type { CandidatePayload } from '../../ai-manager/candidates'
import type { Action, Item, RunResult, Source } from '../types'
import { BODY_MAX, problemOf } from './review'

/** 快照里没有的：批了会动到多少、为什么要单独点、回复发给哪家店 */
export type ProposalExtra = { scopes: ManagerScope[]; solo?: ManagerSolo; replyShopId?: string; /** 旧草稿没记看到哪条消息，发之前核对不了 */ unchecked?: boolean }
export type ManagerSourceDeps = {
  snapshot: () => Promise<{ settings: AiManagerSettings; proposals: AiManagerProposal[]; actions: AiManagerAction[] }>
  extras: (proposals: AiManagerProposal[], settings: AiManagerSettings, now: number) => Promise<Map<string, ProposalExtra>>
  conversation: (shopId: string, conversationId: string) => Promise<Pick<InboxConversation, 'creatorAt' | 'lastAt' | 'lastFromMe'> | null | undefined>
  hide: (text?: string) => Promise<string | undefined>
  approve: (id: string) => Promise<AiManagerProposal>
  skip: (id: string) => Promise<AiManagerProposal>
  /** Claude 最新的意见是不是「先别做」 */
  held: (id: string) => Promise<boolean>
  /** 投放改动执行前的核对：不能做就给原因或抛错，能做返回空 */
  checkAd: (proposal: AiManagerProposal, now: () => number) => Promise<string | undefined>
  /** 投放没做成时：是不是已经提交、但说不准改没改 */
  adUnsure: (proposal: AiManagerProposal) => Promise<boolean>
  now: () => number
}

const hub = async () => (await import('../../content-hub/service')).contentHubService
const manager = async () => (await import('../../ai-manager/service')).aiManager

type StoredFile = { proposals?: Array<AiManagerProposal & { payload: CandidatePayload }> }
/** 直接读店长存的那份文件（只读）：待批的执行内容快照里去掉了 */
export async function readManagerFile<T>(): Promise<T> {
  const [{ getAppPaths }, { readJsonFile }] = await Promise.all([import('../../../lib/paths'), import('../../../lib/storeJson')])
  const file = await readJsonFile<T | null>(join(getAppPaths().dbDir, 'ai-manager.json'), null)
  if (!file) throw new Error('店长的记录暂时读不到')
  return file
}

/** 和 aiManager.state() 里算 solo、scopes 同一套规则 */
async function readExtras(proposals: AiManagerProposal[], settings: AiManagerSettings, now: number) {
  const out = new Map<string, ProposalExtra>()
  if (!proposals.length) return out
  const { scopesOf, soloOf, workProduct } = await import('../../ai-manager/bulk')
  const saved = new Map(((await readManagerFile<StoredFile>()).proposals || []).map((item) => [item.id, item]))
  const stored = proposals.map((item) => {
    const row = saved.get(item.id)
    if (!row?.payload) throw new Error('店长的记录正在更新，下一轮再读')
    return row
  })
  const products = [...new Set(stored.flatMap((item) => workProduct(item) || []))]
  const waiting = new Map<string, ManagerSolo & ('need_size' | 'photo_small' | 'no_sample')>()
  if (products.length) {
    const [{ dailyProduction }, { isViralProduct }] = await Promise.all([import('../../ai-manager/dailyProduction'), import('../../ai-manager/viralWork')])
    // 读不出来就当还没准备好：宁可让你回电脑点，不白花钱
    const all = await dailyProduction.waiting(now).catch(() => null)
    for (const id of products) {
      const wait = all ? all.get(id) : 'no_sample' as const
      if (wait && await isViralProduct(id).catch(() => false)) waiting.set(id, wait)
    }
  }
  for (const item of stored) {
    const reply = item.payload.type === 'creator' && item.payload.op === 'reply' ? item.payload : undefined
    out.set(item.id, { scopes: scopesOf(item, settings.creators.commission), solo: soloOf(item, waiting), ...(reply ? { replyShopId: reply.shopId, unchecked: reply.replies.some((entry) => !entry.seenAt) } : {}) })
  }
  return out
}

/** 你在手机上确认过一次，这一条就算你点头；别的原因你没看到，不放行 */
const FIRST_TIME = '这类改动还没真做成过，第一次要你点头'
type AdCheckResult = { message?: string; detail?: unknown } | undefined
/** checkAdProposal 的结果换成「不能做的原因」；空的就是可以做 */
export function adRefusal(result: AdCheckResult): string | undefined {
  if (!result) return undefined
  const detail = result.detail as { needsConfirm?: boolean; reason?: string } | undefined
  if (detail?.needsConfirm && detail.reason === FIRST_TIME) return undefined
  return `${detail?.reason || result.message || '核对没过'}。要做请到电脑上看过再批`
}

const defaults: ManagerSourceDeps = {
  snapshot: async () => (await manager()).snapshot(),
  extras: readExtras,
  conversation: async (shopId, conversationId) => (await import('../../creator-outreach/repo')).inboxRepo.conversation(shopId, conversationId),
  hide: async (text) => (await import('../../ai-manager/claudeSkills/growthOpsDeps')).hideContacts(text),
  approve: async (id) => (await hub()).aiManagerApprove(id),
  skip: async (id) => (await hub()).aiManagerSkip(id),
  held: async (id) => (await manager()).heldByClaude(id),
  // 只从 TikTok 读，不改投放；没给 stillOn / groupOn，所以和 Claude 的开关无关
  checkAd: async (proposal, now) => {
    const { checkAdProposal } = await import('../../ai-manager/claudeSkills/growthOpsAds')
    return adRefusal(await checkAdProposal(proposal, {}, { orderId: `chat-approval:${proposal.id}`, now, wait: async () => undefined, update: async () => undefined }))
  },
  adUnsure: async (proposal) => {
    const { deps } = await import('../../ai-manager/claudeSkills/growthOpsDeps')
    const row = (await deps.adSuggestions()).find((item) => `gmv:${item.id}` === proposal.key)
    return Boolean(row?.writeAttempted && !row.platformStateVerified)
  },
  now: () => Date.now(),
}

const ADS = ['ads_stop_loss', 'ads_scale_up']
const DESKTOP_WAIT: Partial<Record<AiManagerProposal['waitReason'], string>> = {
  over_limit: '今天这类事已经到每天的上限了',
  over_monthly_cap: '这个月的生成任务已经到上限了',
  over_cap: '超出了你给店长设的额度',
  braked: '店长现在踩着刹车',
  paused_after_errors: '这类事最近连着没做成，先停了',
  ads_data_gap: '投放数据不全，数可能不准',
}
const DESKTOP_SOLO: Record<ManagerSolo, string> = {
  owner: '这条回复要你自己定，请到电脑上改好再发',
  need_size: '这款还没填真实尺寸',
  photo_small: '这款的商品图太小',
  no_sample: '这款还没通过样片',
}
const TOO_LONG = '内容太长，手机上看不全'
const ADVICE = { approve: '建议通过', reject: '建议拒绝', skip: '建议先放着' } as const
const STATUS_WORD: Partial<Record<AiManagerProposal['status'], string>> = { skipped: '你（不要）', acknowledged: '你' }
const failed = (message: string): RunResult => ({ status: 'failed', message })

type Read = { settings: AiManagerSettings; actions: AiManagerAction[]; proposal: AiManagerProposal; extra: ProposalExtra; /** 又说了新话、或已经回过的达人 */ moved: Array<{ id: string; handle: string; at: number }> }

export function createManagerSource(overrides: Partial<ManagerSourceDeps> = {}): Source {
  const deps = { ...defaults, ...overrides }
  const isOpen = (item: AiManagerProposal) => item.status === 'pending' && item.expiresAt > deps.now()

  async function movedChats(proposal: AiManagerProposal, extra: ProposalExtra) {
    const out: Read['moved'] = []
    if (!proposal.chats?.length || !extra.replyShopId) return out
    for (const chat of proposal.chats) {
      const row = await deps.conversation(extra.replyShopId, chat.id)
      const at = Math.max(row?.creatorAt || 0, row?.lastFromMe ? row.lastAt : 0)
      if (at > chat.at) out.push({ id: chat.id, handle: chat.handle, at })
    }
    return out
  }

  function versionOf({ proposal, extra, moved }: Read) {
    const { tool, change, people, chats, excluded, evidence } = proposal
    return createHash('sha256').update(JSON.stringify([
      tool, change && [change.label, change.from, change.to], people?.map((person) => [person.id, person.advice]),
      chats?.map((chat) => [chat.id, chat.at, chat.them, chat.reply]), extra.scopes, excluded, evidence?.cost, moved.map((chat) => [chat.id, chat.at]),
    ])).digest('hex')
  }

  function desktopReasonOf({ settings, proposal, extra, moved }: Read): string | undefined {
    if (proposal.tool === 'reminder') return undefined
    if (moved.length) return `${moved.map((chat) => `@${chat.handle}`).join('、')} 的聊天又有新消息，这份回复过时了，等店长重写或到电脑上回`
    if (extra.unchecked) return '这份回复没法核对对方有没有说新的话，请到电脑上看过再发'
    if (settings.claudeDesk && proposal.claude?.verdict === 'hold') return `Claude 说先别做：${proposal.claude.why}`
    if (extra.solo) return DESKTOP_SOLO[extra.solo]
    const wait = DESKTOP_WAIT[proposal.waitReason]
    return wait && (proposal.waitNote ? `${wait}：${proposal.waitNote}` : wait)
  }

  /** 要发给谁、回什么：一项最多显示 200 字，放正文里才看得全 */
  async function bodyOf({ proposal }: Read) {
    const excluded = new Set(proposal.excluded)
    const people = (proposal.people || []).filter((person) => !excluded.has(person.id)).map((person) => `@${person.handle}${person.advice ? `（${ADVICE[person.advice]}）` : ''}`)
    const chats = await Promise.all((proposal.chats || []).filter((chat) => !excluded.has(chat.id)).map(async (chat) => {
      const [them, zh] = await Promise.all([deps.hide(chat.them), deps.hide(chat.themZh)])
      return [`@${chat.handle} 说：${them}${zh ? `（${zh}）` : ''}`, `回他：${chat.reply}${chat.replyZh ? `（${chat.replyZh}）` : ''}`].join('\n')
    }))
    return { count: people.length, text: [proposal.reason, ...(chats.length ? chats : people.length ? [`达人：${people.join('、')}`] : [])].filter(Boolean).join('\n\n') }
  }

  async function toItem(read: Read): Promise<Item> {
    const { proposal, settings } = read
    const { change, evidence, claude } = proposal
    const real = proposal.tool !== 'reminder'
    const body = await bodyOf(read)
    const desktopReason = desktopReasonOf(read) || (real && body.text.length > BODY_MAX ? TOO_LONG : undefined)
    const image = proposal.imageUrl?.startsWith('https://') ? proposal.imageUrl : undefined
    return {
      source: 'manager',
      sourceId: proposal.id,
      kind: ADS.includes(proposal.tool) ? 'ads' : proposal.area === 'creators' ? 'creators' : 'manager',
      topic: proposal.topic || proposal.key,
      version: versionOf(read),
      title: proposal.title,
      reason: body.text || undefined,
      // 卡片只显示前 12 项：店铺、对象、金额放最前面
      facts: [
        ...(proposal.shopName ? [{ label: '店铺', value: proposal.shopName }] : []),
        ...(proposal.productName ? [{ label: '商品', value: proposal.productName }] : []),
        ...(body.count ? [{ label: '达人', value: `${body.count} 位` }] : []),
        ...(change ? [{ label: change.label, value: `${change.from} → ${change.to}` }] : []),
        ...(evidence?.cost ? [{ label: '要花', value: evidence.cost }] : []),
        ...read.extra.scopes.flatMap((scope) => (scope.commission?.length ? [{ label: '佣金', value: scope.commission.map((value) => `${value}%`).join('、') }] : [])),
        ...(proposal.excluded?.length ? [{ label: '你去掉过', value: `${proposal.excluded.length} 人` }] : []),
        ...(settings.claudeDesk && claude ? [{ label: 'Claude 的意见', value: `${claude.verdict === 'hold' ? '先别做' : '可以做'}：${claude.why}` }] : []),
        ...(proposal.guard ? [{ label: '护栏', value: proposal.guard }] : []),
        ...(evidence?.impact ? [{ label: evidence.impact.label, value: evidence.impact.value }] : []),
        ...(evidence?.metrics || []).map(({ label, value }) => ({ label, value })),
      ],
      media: image ? [{ type: 'image', url: image }] : [],
      actions: real ? ['approve', 'reject'] : ['ack'],
      risk: real ? { approve: desktopReason ? 'desktopOnly' : 'confirm' } : {},
      desktopReason,
      irreversible: real && !proposal.undoable ? true : undefined,
      urgent: false,
      expiresAt: proposal.expiresAt,
    }
  }

  async function read(pick: (item: AiManagerProposal) => boolean) {
    const { settings, proposals, actions } = await deps.snapshot()
    const picked = proposals.filter(pick)
    const open = picked.filter(isOpen)
    const extras = await deps.extras(open, settings, deps.now())
    const rows: Read[] = []
    for (const proposal of open) {
      const extra = extras.get(proposal.id) || { scopes: [], unchecked: true }
      rows.push({ settings, actions, proposal, extra, moved: await movedChats(proposal, extra) })
    }
    return { rows, picked, actions }
  }

  /** 店长那边办完的结果换成给店主看的一句话 */
  function resultOf(action: AiManagerAction | undefined): RunResult {
    if (!action) return { status: 'unknown', message: '没找到这件事的记录，请到电脑上看结果' }
    if (action.status === 'running') return { status: 'running', message: action.result || '已开始做', followId: action.id }
    if (action.status === 'failed' || action.status === 'blocked') return failed(`没做成：${plainProblem(action.result || '没说原因')}`)
    return { status: 'done', message: action.status === 'undone' ? '做完后又撤回了' : action.result || '已办好' }
  }

  /** 执行前最后看一眼：还在等、内容没变、手机上能批。能办返回空的 */
  async function stale(item: Item, action: Action): Promise<{ problem: string } | { proposal: AiManagerProposal }> {
    const { rows, picked } = await read((entry) => entry.id === item.sourceId)
    const row = rows[0]
    if (!row) return { problem: !picked.length || picked[0]!.status === 'pending' || picked[0]!.status === 'expired' ? '这条已经过期了' : '这条已经处理过了' }
    const reason = desktopReasonOf(row) || (await toItem(row)).desktopReason
    if (action === 'approve' && row.moved.length) return { problem: reason! }
    if (versionOf(row) !== item.version) return { problem: '内容已经变了，请看新的再定' }
    if (action === 'approve' && reason) return { problem: `只能到电脑上批：${reason}` }
    return { proposal: row.proposal }
  }

  async function decide(item: Item, action: Action): Promise<RunResult> {
    let ready = await stale(item, action)
    if ('problem' in ready) return failed(ready.problem)
    const { proposal } = ready
    const real = proposal.tool !== 'reminder'
    if (real ? action !== 'approve' && action !== 'reject' : action !== 'ack') return failed('这条不能这样处理')
    if (action === 'reject') {
      try {
        await deps.skip(item.sourceId)
      } catch (error) {
        const after = (await deps.snapshot()).proposals.find((entry) => entry.id === item.sourceId)
        if (after?.status !== 'skipped') throw error
      }
      return { status: 'done', message: '已记下不要，7 天内不再提这件事' }
    }
    if (action === 'approve') {
      if (await deps.held(item.sourceId)) return failed('Claude 刚说先别做，没有执行，请到电脑上看')
      if (ADS.includes(proposal.tool)) {
        let refusal: string | undefined
        try { refusal = await deps.checkAd(proposal, deps.now) } catch (error) { refusal = plainProblem(problemOf(error)) }
        if (refusal) return failed(`没有执行：${refusal.replace(/^没改：/, '')}`)
      }
      // 核对可能要一两分钟，这期间内容变了就不做
      ready = await stale(item, action)
      if ('problem' in ready) return failed(`没有执行：${ready.problem}`)
    }
    let done: AiManagerProposal
    try {
      done = await deps.approve(item.sourceId)
    } catch (error) {
      const after = (await deps.snapshot().catch(() => undefined))?.proposals.find((entry) => entry.id === item.sourceId)
      // 还在等着 = 没动过；已经往下走了才出错，就说不准
      if (after?.status === 'pending') return failed(plainProblem(problemOf(error)))
      return { status: 'unknown', message: `说不准做成没有（${plainProblem(problemOf(error))}），请到电脑上看结果，别重复批` }
    }
    if (done.doneToday) return { status: 'done', message: '今天已经照这条做过了，没有重复做' }
    if (!real) return { status: 'done', message: '知道了' }
    if (done.status === 'failed') {
      if (ADS.includes(proposal.tool) && await deps.adUnsure(proposal).catch(() => true)) return { status: 'unknown', message: `说不准改没改成（${plainProblem(done.error || '没说原因')}），先到投放页核对，别重复批` }
      return failed(`没做成：${plainProblem(done.error || '没说原因')}`)
    }
    // 已经动手了：结果读不出来也不能说没执行
    const after = await deps.snapshot().catch(() => undefined)
    return resultOf(after?.actions.find((entry) => entry.id === done.actionId))
  }

  return {
    name: 'manager',
    async list() {
      return Promise.all((await read(isOpen)).rows.map(toItem))
    },
    async get(sourceId) {
      const { rows, picked, actions } = await read((entry) => entry.id === sourceId)
      if (rows[0]) return { state: 'open', item: await toItem(rows[0]) }
      const proposal = picked[0]
      if (!proposal || proposal.status === 'pending' || proposal.status === 'expired') return { state: 'gone' }
      const action = actions.find((entry) => entry.id === proposal.actionId)
      return { state: 'handled', by: STATUS_WORD[proposal.status] || (action?.by === 'auto' ? '店长或 Claude' : '你') }
    },
    async run(item, action) {
      try {
        return await decide(item, action)
      } catch (error) {
        return failed(`没有执行：${plainProblem(problemOf(error))}`)
      }
    },
    async follow(followId) {
      return resultOf((await deps.snapshot()).actions.find((entry) => entry.id === followId))
    },
  }
}
