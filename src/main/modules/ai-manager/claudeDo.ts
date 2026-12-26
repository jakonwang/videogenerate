/**
 * Claude 直接办事：你点头之后，Claude 把要做的事写进 claude-desk/do.json，软件几秒内收走并逐条办，
 * 结果写到 claude-desk/done.json，不用再一下一下点界面。单独一个开关，默认关。
 *   - 五种老的事跟着总开关走：看清单、批 / 拒样品、回达人消息、同步投放数据、填商品成本
 *   - 其他的在 claudeSkills/ 里登记，只看不动的跟总开关，会动手的每组还有自己的开关，默认关
 *   - 每份指令一个编号，先记下编号再动手：中途断了也不会重做，免得重复寄样、重复发消息
 *   - 对不准就不做：店铺、达人、款号要完全对上；你看过之后对方又发了新消息，也不发
 */
import { mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { SampleReviewItemInput, SampleReviewRow } from '../../../shared/creatorSamples'
import type { InboxConversation } from '../../../shared/creatorInbox'
import type { AiManagerClaudeWork } from '../../../shared/aiManager'
import { plainProblem } from '../../../shared/managerProblem'
import { writeJsonFile } from '../../lib/storeJson'
import { createJsonStore } from '../content-hub/stores'
import { watched } from './stateVersion'
import { assertOnDuty } from '../moving/duty'
import type { GmvMaxProductCost } from '../tiktok-gmv-max/types'
import { claudeDeskDir } from './claudeDesk'
import { claudeSkills } from './claudeSkills'
import { hideContacts } from './claudeSkills/growthOpsDeps'
import type { ClaudeSkill, ClaudeSkillGroup } from './claudeSkills/types'

const MAX_BYTES = 200_000
/** 指令文件放久了就不算数：免得关了几天再打开，把旧指令当新的做 */
export const CLAUDE_DO_FRESH = 30 * 60_000
export const CLAUDE_DO_SAMPLES = 20
export const CLAUDE_DO_REPLIES = 10
const MAX_COMMANDS = 20
const MAX_COSTS = 200
const REPLY_MAX = 1000
const SAMPLE_WAIT = 4 * 60_000
const SYNC_WAIT = 40 * 60_000
/** 一条指令最多办这么久，卡死了也不堵后面的 */
export const CLAUDE_DO_LIMIT = 45 * 60_000
const KEEP = 300
const COST_FIELDS = ['purchaseCost', 'firstMileCost', 'lastMileCost', 'warehousingCost', 'platformCommissionRate', 'creatorCommissionRate', 'expectedReturnRate', 'returnLossRate'] as const

type Status = 'running' | 'done' | 'partial' | 'failed' | 'interrupted'
export type ClaudeDoResult = { do: string; status: Status; message: string; detail?: unknown; /** 按内容才知道归哪组的，办的时候记下 */ group?: ClaudeSkillGroup }
export type ClaudeDoRecord = { id: string; userSaid: string; at: number; finishedAt?: number; status: Status; results: ClaudeDoResult[] }
type Db = { schemaVersion: 1; stamp: number; records: ClaudeDoRecord[] }
const store = watched(createJsonStore<Db>('ai-manager-claude-do.json', () => ({ schemaVersion: 1, stamp: 0, records: [] })))

type Shop = { id: string; name: string }
type SyncProgress = { jobId: string; status: string; progress: number; error?: string }
type Deps = {
  now: () => number
  wait: (ms: number) => Promise<void>
  shops: () => Promise<Shop[]>
  refreshSamples: (shopId: string) => Promise<unknown>
  pendingSamples: (shopId: string) => Promise<SampleReviewRow[]>
  startSamples: (shopId: string, items: SampleReviewItemInput[], name: string) => Promise<string>
  sampleTask: (taskId: string) => Promise<{ status: string; items: Array<{ applyId?: string; status: string; error?: string; sampleQueued?: boolean }> }>
  refreshInbox: (shopId: string) => Promise<unknown>
  conversations: (shopId: string) => Promise<InboxConversation[]>
  reply: (shopId: string, conversationId: string, text: string, zh: string | undefined, seenAt: number) => Promise<{ unconfirmed?: boolean } | void>
  startAdSync: () => Promise<SyncProgress>
  adSync: (jobId: string) => Promise<SyncProgress | undefined>
  costs: () => Promise<GmvMaxProductCost[]>
  saveCosts: (csv: string) => Promise<unknown>
  skills: () => ClaudeSkill[]
}
const outreach = async () => (await import('../creator-outreach/service')).creatorOutreachService
const inbox = async () => (await import('../creator-outreach/inbox')).inboxService
const worker = async () => (await import('../tiktok-gmv-max/workerClient')).gmvMaxWorkerClient
const defaultDeps: Deps = {
  now: () => Date.now(),
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  shops: async () => (await import('../tiktok-creator-hub/repo')).creatorHubRepo.listShops().map((shop) => ({ id: shop.id, name: shop.name })),
  refreshSamples: async (shopId) => (await outreach()).samplesRefresh(shopId),
  pendingSamples: async (shopId) => (await outreach()).samplesReview(shopId).rows,
  startSamples: async (shopId, items, name) => (await outreach()).samplesStart({ shopId, items, name }).id,
  sampleTask: async (taskId) => {
    const { outreachRepo } = await import('../creator-outreach/repo')
    return { status: outreachRepo.getTask(taskId)?.status || 'stopped', items: outreachRepo.items(taskId) }
  },
  refreshInbox: async (shopId) => (await inbox()).refresh(shopId),
  conversations: async (shopId) => (await import('../creator-outreach/repo')).inboxRepo.conversations(shopId, 1000),
  reply: async (shopId, conversationId, text, zh, seenAt) => (await inbox()).sendChecked({ shopId, conversationId, text, zh, seenAt }),
  startAdSync: async () => (await worker()).startSyncJob({ action: 'data' }, () => undefined),
  adSync: async (jobId) => (await worker()).call('getSyncJob', [{ jobId }]) as Promise<SyncProgress | undefined>,
  costs: async () => (await import('../tiktok-gmv-max/sqlite')).gmvMaxRepo.listProductCosts(),
  saveCosts: async (csv) => (await worker()).call('importProductCosts', [{ csv }]),
  skills: claudeSkills,
}
let deps = defaultDeps
export function setClaudeDoTestDependencies(next: Partial<Deps>) { deps = { ...defaultDeps, ...next } }

const text = (value: unknown, max = 200) => String(value ?? '').trim().slice(0, max)
const list = (value: unknown): any[] => (Array.isArray(value) ? value : [])
const handleOf = (value: unknown) => text(value, 80).replace(/^@/, '').toLowerCase()
const errorText = (error: unknown) => {
  const message = text((error as Error)?.message || error, 200)
  return /LOGIN_EXPIRED/.test(message) ? '达人后台登录过期了，要你重新登录' : message || '没说原因'
}
/** 标题里要有这个款号，A-29 不能认成 A-291 */
const hasCode = (title: string, code: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(title)

async function shopOf(name: unknown): Promise<Shop> {
  const want = text(name, 120).toLowerCase()
  const hits = (await deps.shops()).filter((shop) => shop.name.trim().toLowerCase() === want || shop.id === text(name, 120))
  if (hits.length !== 1) throw new Error(hits.length ? `有 ${hits.length} 家店都叫「${text(name, 60)}」` : `没找到店铺「${text(name, 60)}」`)
  return hits[0]!
}

/** 看清单：待审样品、没回的消息（可以先从平台读一遍） */
async function doList(command: any): Promise<ClaudeDoResult> {
  const shops = command.shop ? [await shopOf(command.shop)] : await deps.shops()
  let failed = 0
  const detail = [] as unknown[]
  for (const shop of shops) {
    const problems: string[] = []
    if (command.refresh === true) {
      for (const [what, run] of [['样品', deps.refreshSamples], ['消息', deps.refreshInbox]] as const) await run(shop.id).catch((error) => { problems.push(`${what}没刷新成：${errorText(error)}`) })
    }
    if (problems.length) failed += 1
    detail.push({
      shop: shop.name,
      problems: problems.length ? problems : undefined,
      samples: (await deps.pendingSamples(shop.id)).map((row) => ({ handle: row.sample.creatorHandle, product: row.sample.productTitle, applyId: row.sample.applyId, followers: row.sample.followers, gmv: row.sample.creatorGmvText, fulfilment: row.sample.platformFulfillmentRate, commission: row.sample.commissionRate, cost: row.cost, verdict: row.verdict, appliedAt: new Date(row.sample.createdAt).toLocaleString('sv-SE'), expireAt: row.expireAt ? new Date(row.expireAt).toLocaleString('sv-SE') : undefined, queued: row.queued })),
      messages: (await deps.conversations(shop.id)).filter((row) => row.unreply && !row.lastFromMe && !row.archived).map((row) => ({ handle: row.handle, text: hideContacts(row.lastText), zh: hideContacts(row.lastZh), category: row.category, seenAt: row.lastAt, at: new Date(row.lastAt).toLocaleString('sv-SE') })),
    })
  }
  return { do: 'list', status: failed ? (failed === shops.length ? 'failed' : 'partial') : 'done', message: failed ? `${failed} 家店没刷新成，给的是上次的数据` : '清单在 detail 里', detail }
}

/** 批 / 拒样品：先从平台读一遍，全部对得上才动手；办完核对结果 */
async function doSamples(command: any, name: string): Promise<ClaudeDoResult> {
  const shop = await shopOf(command.shop)
  const wants = [...list(command.approve).map((row) => ({ row, action: 'approve' as const })), ...list(command.reject).map((row) => ({ row, action: 'reject' as const }))]
  if (!wants.length) throw new Error('没写要批谁')
  if (wants.length > CLAUDE_DO_SAMPLES) throw new Error(`一次最多 ${CLAUDE_DO_SAMPLES} 个样品`)
  await deps.refreshSamples(shop.id)
  const rows = await deps.pendingSamples(shop.id)
  const picked = new Map<string, { handle: string; product: string; action: 'approve' | 'reject' }>()
  const wrong: string[] = []
  for (const { row, action } of wants) {
    const handle = handleOf(row?.handle)
    const code = text(row?.product, 40)
    const label = `@${handle || '没写达人'} ${code}`
    // 款号必须写：同一个达人可能申请了好几款
    const hits = handle && code ? rows.filter((item) => handleOf(item.sample.creatorHandle) === handle && hasCode(item.sample.productTitle, code)) : []
    const hit = hits[0]
    if (hits.length !== 1) wrong.push(`${label}：${!code ? '没写款号' : hits.length ? '对上了好几个申请' : '不在待审里，可能过期或已处理'}`)
    else if (hit!.queued) wrong.push(`${label}：已经在处理了`)
    else if (action === 'approve' && hit!.sample.canApprove === false) wrong.push(`${label}：平台不让通过`)
    else if (picked.has(hit!.sample.applyId)) wrong.push(`${label}：写重复了`)
    else picked.set(hit!.sample.applyId, { handle, product: code, action })
  }
  // 有一个对不上就整条不做：清单是你点头的那一份，不擅自改
  if (wrong.length) return { do: 'samples', status: 'failed', message: '有对不上的，这一条整个没做', detail: { wrong } }
  const taskId = await deps.startSamples(shop.id, [...picked].map(([applyId, item]) => ({ applyId, action: item.action, ...(item.action === 'reject' ? { reason: 1 as const } : {}) })), name)
  const deadline = deps.now() + SAMPLE_WAIT
  let task = await deps.sampleTask(taskId)
  while (['running', 'verify'].includes(task.status) && deps.now() < deadline) { await deps.wait(2000); task = await deps.sampleTask(taskId) }
  const detail = task.items.map((item) => ({ ...picked.get(item.applyId || ''), status: item.status, error: item.error }))
  const ok = detail.filter((item) => item.status === 'done').length
  const waiting = detail.filter((item) => item.status === 'queued' || item.status === 'running').length
  const checking = task.items.filter((item) => item.status === 'done' && item.sampleQueued).length
  const notes = [
    waiting ? `${waiting} 个还在排队，软件会接着办，别再下一次${['paused', 'verify'].includes(task.status) ? '（任务停住了，去「邀约与消息 → 任务」看）' : ''}` : '',
    checking ? `${checking} 个已提交，平台还没处理完，要再核对` : '',
  ].filter(Boolean)
  // 还在排队的不能说没办成：说没办成会让人再批一次
  return { do: 'samples', status: ok === picked.size && !checking ? 'done' : ok || waiting ? 'partial' : 'failed', message: [`${shop.name}：${ok}/${picked.size} 个办好`, ...notes].join('，'), detail }
}

/** 回消息：文字一字不改；你看过之后对方又发了新的就不发 */
async function doReply(command: any): Promise<ClaudeDoResult> {
  const shop = await shopOf(command.shop)
  const handle = handleOf(command.handle)
  const body = String(command.text ?? '').trim()
  const seenAt = Number(command.seenAt)
  if (!handle || !body) throw new Error('没写发给谁或发什么')
  if (body.length > REPLY_MAX) throw new Error(`消息超过 ${REPLY_MAX} 字`)
  if (!(seenAt > 0)) throw new Error('没写看的是哪条消息（seenAt）')
  await deps.refreshInbox(shop.id)
  const hits = (await deps.conversations(shop.id)).filter((row) => handleOf(row.handle) === handle)
  if (hits.length !== 1) throw new Error(hits.length ? `@${handle} 有好几个会话` : `没找到和 @${handle} 的会话`)
  const row = hits[0]!
  if (row.lastFromMe) throw new Error(`@${handle} 已经回过了，没再发`)
  if (row.lastAt !== seenAt) throw new Error(`@${handle} 又发了新消息，要重新看过再回`)
  try {
    const sent = await deps.reply(shop.id, row.conversationId, body, text(command.zh, 1000) || undefined, seenAt)
    if (sent?.unconfirmed) return { do: 'reply', status: 'partial', message: `发给 @${handle} 时点了发送，但没看到消息出现，先到平台看一眼，别直接重发`, detail: { handle, text: body } }
  } catch (error) {
    const why = text((error as Error)?.message)
    if (/INBOX_NEW_MESSAGE/.test(why)) throw new Error(`@${handle} 又发了新消息，没发，要重新看过再回`)
    if (/INBOX_ALREADY_REPLIED/.test(why)) throw new Error(`@${handle} 已经回过了，没再发`)
    if (/INBOX_NOT_CHECKED/.test(why)) throw new Error(`@${handle} 的聊天记录没读出来，没发`)
    // 点发送之前就停下的，肯定没发出去
    if (/^INBOX_(WRONG_CHAT|COVERED|NO_CONVERSATION|NO_EDITOR)$/.test(why)) throw new Error(`@${handle} 没发：${plainProblem(why)}`)
    return { do: 'reply', status: 'failed', message: `发给 @${handle} 时出错：${errorText(error)}。可能已经发出去，先到平台看一眼，别直接重发` }
  }
  return { do: 'reply', status: 'done', message: `已发给 @${handle}`, detail: { handle, text: body } }
}

const VARIANT_FIELDS = ['sellingPrice', ...COST_FIELDS] as const
/** 规格只改写到的那几个、那几项，别的原样留着；对不上就不填 */
function mergeVariants(old: GmvMaxProductCost, given: any[]) {
  const have = old.variants || []
  if (!given.length) throw new Error(`商品 ${old.productId} 的规格是空的，整批没填`)
  if (!have.length) {
    if (given.length < Number(old.skuCount || 0)) throw new Error(`商品 ${old.productId} 有 ${old.skuCount} 个规格，只写了 ${given.length} 个，整批没填`)
    return given
  }
  const next = have.map((item) => ({ ...item }))
  const used = new Set<number>()
  for (const row of given) {
    const skuId = text(row?.skuId, 40)
    const name = text(row?.name, 200)
    const hits = next.flatMap((item, index) => ((skuId && item.skuId ? item.skuId === skuId : name && item.name === name) ? [index] : []))
    if (hits.length !== 1 || used.has(hits[0]!)) throw new Error(`商品 ${old.productId} 的规格「${name || skuId}」对不上，整批没填`)
    used.add(hits[0]!)
    for (const field of VARIANT_FIELDS) if (row[field] !== undefined && row[field] !== null) next[hits[0]!]![field] = text(row[field], 30)
  }
  return next
}

/** 填售价和成本：没写的项目保留原来的；改之前的值留在结果里，方便改回去 */
async function doCosts(command: any): Promise<ClaudeDoResult> {
  const rows = list(command.rows)
  if (!rows.length) throw new Error('没写要填哪些商品')
  if (rows.length > MAX_COSTS) throw new Error(`一次最多 ${MAX_COSTS} 个商品`)
  // 同一个商品有两行时，软件算利润用的是新的那行
  const current = (await deps.costs()).slice().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  const before: GmvMaxProductCost[] = []
  const lines = rows.map((row) => {
    const productId = text(row?.productId, 30)
    const storeId = text(row?.storeId, 30)
    const old = current.find((item) => item.productId === productId && item.storeId === storeId && !item.campaignId)
    if (!old) throw new Error(`没找到商品 ${productId || '（没写编号）'}，整批没填`)
    if (before.includes(old)) throw new Error(`商品 ${productId} 写了两遍，整批没填`)
    before.push(old)
    const line: Record<string, unknown> = { id: old.id, storeId, productId, sellingPrice: row.sellingPrice ?? old.sellingPrice ?? '' }
    for (const field of COST_FIELDS) line[field] = row[field] ?? old[field] ?? ''
    if (Array.isArray(row.variants)) line.variants = JSON.stringify(mergeVariants(old, row.variants))
    return line
  })
  const header = ['id', 'storeId', 'productId', 'sellingPrice', 'variants', ...COST_FIELDS]
  const cell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`
  await deps.saveCosts([header.join(','), ...lines.map((line) => header.map((key) => cell(line[key])).join(','))].join('\r\n'))
  return { do: 'costs', status: 'done', message: `填好 ${lines.length} 个商品`, detail: { before: before.map((item) => ({ storeId: item.storeId, productId: item.productId, sellingPrice: item.sellingPrice, variants: item.variants, ...Object.fromEntries(COST_FIELDS.map((field) => [field, item[field]])) })) } }
}

async function doSync(update: (result: ClaudeDoResult) => Promise<void>): Promise<ClaudeDoResult> {
  let job = await deps.startAdSync()
  const deadline = deps.now() + SYNC_WAIT
  await update({ do: 'sync_ads', status: 'running', message: '正在同步投放数据' })
  while (job.status === 'running' && deps.now() < deadline) { await deps.wait(5000); job = await deps.adSync(job.jobId) || job }
  if (job.status === 'completed') return { do: 'sync_ads', status: 'done', message: '投放数据同步好了' }
  return { do: 'sync_ads', status: 'failed', message: job.status === 'running' ? '40 分钟还没同步完' : `同步没成：${errorText(job.error)}` }
}

/** 老的五种事，和它们在界面上归到哪一类 */
const KINDS: Record<string, ClaudeSkillGroup> = { list: 'read', samples: 'creators', reply: 'creators', sync_ads: 'ads', costs: 'product' }
const isOld = (name: unknown) => typeof name === 'string' && Object.hasOwn(KINDS, name)
const skillOf = (name: unknown, skills = deps.skills()) => (isOld(name) ? undefined : skills.find((item) => item.do === name))
/** 这条该查哪组开关；按内容查不出来的就不做 */
async function groupFor(skill: ClaudeSkill, command: any): Promise<ClaudeSkillGroup> {
  if (!skill.groupOf) return skill.group
  const group = await skill.groupOf(command)
  if (!group || group === 'read' || !Object.hasOwn(CLAUDE_GROUP_NAMES, group)) throw new Error(`「${skill.do}」认不出属于哪一组，没做`)
  return group
}
const groupOf = (name: string, skills?: ClaudeSkill[]) => (isOld(name) ? KINDS[name] : skillOf(name, skills)?.group)
/** 只看不动的：不打扰你，也不进「最近办的」 */
export const claudeDoReadOnly = (name: string) => groupOf(name) === 'read'
export const CLAUDE_GROUP_NAMES: Record<ClaudeSkillGroup, string> = { read: '只看', make: '出片', review: '审成片', publish: '发布', product: '商品', store: '店铺', ads: '投放', creators: '达人' }

/** 登记的技能：先查格式和数量，有一条不对整份不做 */
function checkSkills(commands: any[], skills: ClaudeSkill[]) {
  const counts = new Map<ClaudeSkill, number>()
  for (const command of commands) {
    const skill = skillOf(command.do, skills)
    if (!skill) continue
    skill.check?.(command)
    const size = skill.count ? skill.count(command) : 1
    if (!Number.isFinite(size) || size < 0) throw new Error(`「${skill.do}」的数量不对，整份没做`)
    counts.set(skill, (counts.get(skill) || 0) + size)
  }
  for (const [skill, total] of counts) if (total > skill.max) throw new Error(`「${skill.do}」一次最多 ${skill.max} 个，写了 ${total} 个，整份没做`)
}

export function parseClaudeDo(raw: any, skills = deps.skills()): { id: string; userSaid: string; commands: any[] } {
  if (!raw || typeof raw !== 'object') throw new Error('指令不是有效内容')
  const id = text(raw.id, 60)
  if (!/^[\w.-]{6,60}$/.test(id)) throw new Error('指令没写编号')
  const commands = list(raw.commands)
  if (!commands.length || commands.length > MAX_COMMANDS) throw new Error(`指令要有 1 到 ${MAX_COMMANDS} 条`)
  const unknown = commands.find((item) => !isOld(item?.do) && !skillOf(item?.do, skills))
  if (unknown !== undefined) throw new Error(`不认识的指令「${text(unknown?.do, 30)}」，整份没做`)
  if (commands.filter((item) => item.do === 'reply').length > CLAUDE_DO_REPLIES) throw new Error(`一次最多回 ${CLAUDE_DO_REPLIES} 条消息`)
  if (commands.filter((item) => item.do === 'samples').reduce((sum, item) => sum + list(item.approve).length + list(item.reject).length, 0) > CLAUDE_DO_SAMPLES) throw new Error(`一次最多 ${CLAUDE_DO_SAMPLES} 个样品`)
  checkSkills(commands, skills)
  const userSaid = text(raw.userSaid, 300)
  // 只看不动的可以不写；要动手的必须带上你点头的原话
  if (!userSaid && commands.some((item) => item.do === 'samples' || item.do === 'reply' || item.do === 'costs' || (!isOld(item.do) && groupOf(item.do, skills) !== 'read'))) throw new Error('没写你点头的原话（userSaid），整份没做')
  return { id, userSaid, commands }
}

const doPath = () => join(claudeDeskDir(), 'do.json')
/** 结果文件被别的程序占着时等一下再写；写不出去也不算事情没办成 */
const writeDone = async (body: unknown) => {
  for (let tries = 0; tries < 5; tries += 1) {
    try {
      await mkdir(claudeDeskDir(), { recursive: true })
      return await writeJsonFile(join(claudeDeskDir(), 'done.json'), body)
    } catch (error) {
      if (tries === 4) console.warn('[claude-do] done.json not written', (error as Error)?.message)
      else await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }
}
const save = async (record: ClaudeDoRecord) => {
  await store.mutate((db) => { db.records = [record, ...db.records.filter((item) => item.id !== record.id)].slice(0, KEEP) })
  await writeDone(record)
}

/** 事情已经在办了：记录存不下只提醒，不能当成没办 */
const note = (record: ClaudeDoRecord) => save(record).catch((error) => console.warn('[claude-do] record not saved', (error as Error)?.message))
const TOO_LONG = '办了太久没有结果，可能已经办了，先看平台再说'
async function limited(work: Promise<ClaudeDoResult>, limit: number): Promise<ClaudeDoResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(TOO_LONG)), limit) })])
  } finally {
    clearTimeout(timer)
  }
}

type GroupGate = (group: ClaudeSkillGroup) => Promise<boolean>
const closedText = (group: ClaudeSkillGroup) => `「${CLAUDE_GROUP_NAMES[group]}」这一组没打开`

/** 办一个登记的技能；超时以后不再报进度，也告诉它别接着办 */
async function runSkill(skill: ClaudeSkill, group: ClaudeSkillGroup, command: any, orderId: string, groupOn: GroupGate, stillOn: () => Promise<boolean>, put: (result: ClaudeDoResult) => Promise<void>) {
  let over = false
  try {
    const result = await limited(skill.run(command, {
      orderId, now: deps.now, wait: deps.wait, groupOn,
      update: async (step) => { if (!over) await put({ ...step, do: skill.do, group }) },
      stillOn: async () => !over && await stillOn(),
    }), CLAUDE_DO_LIMIT)
    return { ...result, do: skill.do, group }
  } catch (error) {
    // 超时不知道办成没有，不能说没办成
    if ((error as Error)?.message === TOO_LONG && skill.group !== 'read') return { do: skill.do, status: 'partial' as const, message: TOO_LONG, group }
    throw error
  } finally {
    over = true
  }
}

let busy = false
export const claudeDo = {
  records: async () => (await store.read()).records,

  /** 给界面看：最近动过手的事，新的在前 */
  async recentWork(limit = 20): Promise<AiManagerClaudeWork[]> {
    return (await store.read()).records.flatMap((record) => record.results.flatMap((item, index) => {
      const group = item.group || groupOf(item.do)
      return group === 'read' ? [] : [{ id: `${record.id}:${index}`, at: record.finishedAt || record.at, group: group || 'store' as const, status: item.status, message: item.message }]
    })).slice(0, limit)
  },

  /** 上次没办完软件就关了：标成中断，不重做 */
  async recover() {
    const stuck = (await store.read()).records.filter((item) => item.status === 'running')
    for (const record of stuck) await save({ ...record, status: 'interrupted', finishedAt: deps.now(), results: record.results.map((item) => (item.status === 'running' ? { ...item, status: 'interrupted' as const, message: item.do === 'samples' ? '办到一半软件关了。已经排上队的样品软件会接着办，先看平台和「邀约与消息 → 任务」，别再批一次' : '办到一半软件关了，没有重做。先看平台上办成没有' } : item)) })
  },

  /** 每隔几秒看一眼有没有新指令；有就办，返回办完的记录 */
  async tick(enabled: boolean | (() => Promise<boolean>), groups: GroupGate = async () => false): Promise<ClaudeDoRecord | null> {
    if (busy) return null
    busy = true
    try {
      const info = await stat(doPath()).catch(() => null)
      if (!info) return null
      const db = await store.read()
      if (info.mtimeMs === db.stamp) return null
      const raw = info.size > MAX_BYTES ? '' : await readFile(doPath(), 'utf8')
      // 还在写：下一次再收
      if ((await stat(doPath())).mtimeMs !== info.mtimeMs) return null
      const isOn = typeof enabled === 'function' ? enabled : async () => enabled
      const groupOn: GroupGate = async (group) => group === 'read' || await groups(group)
      const on = await isOn()
      // 先记下看过这份文件，再动手
      await store.mutate((saved) => { saved.stamp = info.mtimeMs })
      let order: ReturnType<typeof parseClaudeDo>
      /** 每条归哪组：没办成、断在半路也按这个记 */
      const kinds: Array<ClaudeSkillGroup | undefined> = []
      try {
        if (!on) throw new Error('「Claude 直接办事」没打开，什么都没做')
        if (!raw) throw new Error('指令是空的或太长了')
        if (Math.abs(deps.now() - info.mtimeMs) > CLAUDE_DO_FRESH) throw new Error('指令放了超过 30 分钟，作废了')
        order = parseClaudeDo(JSON.parse(raw.replace(/^\uFEFF/, '')))
        if (db.records.some((item) => item.id === order.id)) throw new Error(`编号 ${order.id} 已经办过，没有重做`)
        for (const [index, command] of order.commands.entries()) {
          const skill = skillOf(command.do)
          if (!skill) continue
          const group = await groupFor(skill, command)
          kinds[index] = group
          if (!await groupOn(group)) throw new Error(`${closedText(group)}，整份没做。要在这台电脑上打开：AI 店长 → 设置 → Claude 直接办事`)
        }
      } catch (error) {
        await writeDone({ status: 'failed', at: deps.now(), message: errorText(error), results: [] })
        return null
      }
      const record: ClaudeDoRecord = { id: order.id, userSaid: order.userSaid, at: deps.now(), status: 'running', results: order.commands.map((item, index) => ({ do: item.do, status: 'running', message: '等着办', group: kinds[index] })) }
      await save(record)
      for (const [index, command] of order.commands.entries()) {
        const put = async (result: ClaudeDoResult) => { record.results[index] = { group: kinds[index], ...result }; await note(record) }
        try {
          // 办到一半你把开关关了：剩下的不做
          if (!await isOn()) throw new Error('开关关掉了，没做')
          if (!claudeDoReadOnly(command.do)) await assertOnDuty()
          const skill = skillOf(command.do)
          if (skill) {
            const group = await groupFor(skill, command)
            const stillOn = async () => await isOn() && await groupOn(group)
            if (!await groupOn(group)) throw new Error(`${closedText(group)}，没做`)
            await put(await runSkill(skill, group, command, order.id, groupOn, stillOn, put))
            continue
          }
          const work = command.do === 'list' ? doList(command)
            : command.do === 'samples' ? doSamples(command, `Claude 办的 ${order.id}`)
              : command.do === 'reply' ? doReply(command)
                : command.do === 'costs' ? doCosts(command) : doSync(put)
          await put(await limited(work, CLAUDE_DO_LIMIT))
        } catch (error) {
          await put({ do: command.do, status: 'failed', message: errorText(error) })
        }
      }
      const good = record.results.filter((item) => item.status === 'done').length
      record.status = good === record.results.length ? 'done' : good || record.results.some((item) => item.status === 'partial') ? 'partial' : 'failed'
      record.finishedAt = deps.now()
      await note(record)
      return record
    } finally {
      busy = false
    }
  },
}
