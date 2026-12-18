/**
 * 收件箱（第四期）：读达人回复、AI 分类 + 翻译、建议回复、在软件里回复、自动回复（默认关）。
 *
 * - 消息页开着时界面每分钟叫一次 refresh；不在消息页时，打开过收件箱的店每 5 分钟在后台看一次（设置里能关）
 * - 分类先按关键词分一遍（AI 不可用也有个结果），再交给 AI 分 + 翻成中文；用户自己改过的不再动
 * - 回复只让页面自己发，发前确认选中的是这个达人；自动回复同一个达人同一类只回 1 次、每天有上限、只在时间段里回
 */
import { dayStart, regionOffset, windowState } from '../../../shared/creatorOutreach'
import {
  INBOX_AUTO_DEFAULT,
  INBOX_TEXT_MAX,
  cleanAutoSettings,
  emptyCategoryCounts,
  fillReply,
  inboxView,
  isCategory,
  pickAutoReplies,
  ruleCategory,
  type InboxAutoCategory,
  type InboxAutoSettings,
  type InboxCategory,
  type InboxChange,
  type InboxConversation,
  type InboxMessage,
  type InboxPage,
  type InboxQuery,
  type InboxSuggestion,
  type InboxSummary,
  type InboxThread,
} from '../../../shared/creatorInbox'
import type { CreatorHubShop } from '../../../shared/creatorHub'
import { creatorHubRepo } from '../tiktok-creator-hub/repo'
import { ledgerService } from '../tiktok-creator-hub/ledger'
import { shopTarget } from '../tiktok-creator-hub/service'
import type { ShopTarget } from '../tiktok-creator-hub/browser'
import { inboxPages, type InboxPageHandle, type InboxRawConversation, type InboxRawMessage } from './inboxPage'
import { inboxRepo, outreachRepo } from './repo'

const LIST_MAX = 120
const WATCH_MS = 5 * 60_000
const AI_BATCH = 25

type Deps = {
  now: () => number
  shops: () => CreatorHubShop[]
  use: <T>(target: ShopTarget, work: (page: InboxPageHandle) => Promise<T>) => Promise<T>
  ai: (system: string, prompt: string) => Promise<string>
  markLogin: (id: string) => void
  wait: (ms: number) => Promise<void>
}

let deps: Deps = {
  now: () => Date.now(),
  shops: () => creatorHubRepo.listShops(),
  use: (target, work) => inboxPages.use(target, work),
  ai: async (system, prompt) => {
    const { generateChatCompletion } = await import('../clone/unifiedChat')
    const { cloneRepo } = await import('../clone/repo')
    const result = await generateChatCompletion({ credentials: await cloneRepo.getCredentials(), system, prompt, timeoutMs: 90_000 })
    return String(result.content || '')
  },
  markLogin: (id) => {
    const shop = creatorHubRepo.getShop(id)
    if (shop) creatorHubRepo.saveShop({ ...shop, loginState: 'expired', lastVerifiedAt: Date.now(), updatedAt: Date.now() })
  },
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

export function setInboxDepsForTest(next: Partial<Deps>) {
  deps = { ...deps, ...next }
}

/* ------------------------------------------------------------ 推送 */

type Listener = (payload: InboxChange) => void
const listeners = new Set<Listener>()
function push(change: InboxChange) {
  for (const listener of listeners) listener(change)
}

/* ------------------------------------------------------------ 小工具 */

function requireShop(id: string) {
  const shop = deps.shops().find((item) => item.id === id)
  if (!shop) throw new Error('CREATOR_HUB_SHOP_NOT_FOUND')
  return shop
}

const LANGS: Record<string, string> = { vi: 'Vietnamese', en: 'English', th: 'Thai', id: 'Indonesian', ms: 'Malay', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', es: 'Spanish', fil: 'Filipino', tl: 'Filipino' }
const REGION_LANG: Record<string, string> = { VN: 'vi', TH: 'th', ID: 'id', MY: 'ms', PH: 'en', SG: 'en', US: 'en', GB: 'en', MX: 'es', JP: 'ja' }
export function langOf(conversation: Pick<InboxConversation, 'locale'>, shop?: Pick<CreatorHubShop, 'region'>) {
  const code = String(conversation.locale || '').toLowerCase().split(/[-_]/)[0]
  if (code && LANGS[code]) return code
  return REGION_LANG[String(shop?.region || 'VN').toUpperCase()] || 'en'
}

function jsonOf<T>(raw: string, open: '[' | '{'): T | undefined {
  const close = open === '[' ? ']' : '}'
  const start = raw.indexOf(open)
  const end = raw.lastIndexOf(close)
  if (start < 0 || end <= start) return undefined
  try { return JSON.parse(raw.slice(start, end + 1)) as T } catch { return undefined }
}

const syncKey = 'inboxSync'
const autoKey = 'inboxAuto'
type SyncState = { at: number; unreply?: number }

/* ------------------------------------------------------------ 读平台 → 本地 */

function merge(shop: CreatorHubShop, raw: InboxRawConversation, old: InboxConversation | undefined, now: number): InboxConversation {
  const last = raw.last
  const fromCreator = last && !last.fromMe
  const creatorAt = fromCreator ? last.at : old?.creatorAt
  const newInbound = Boolean(fromCreator && last.at && last.at !== old?.creatorAt)
  const row: InboxConversation = {
    shopId: shop.id,
    conversationId: raw.conversationId,
    creatorId: raw.creatorId || old?.creatorId || '',
    handle: raw.handle,
    nickname: old?.nickname,
    avatar: raw.avatar || old?.avatar,
    locale: raw.locale || old?.locale,
    lastText: last?.text ?? old?.lastText ?? '',
    lastAt: last?.at || old?.lastAt || 0,
    lastFromMe: Boolean(last?.fromMe),
    unread: raw.unread,
    unreply: raw.unreply,
    category: old?.category,
    categoryBy: old?.categoryBy,
    categoryReason: old?.categoryReason,
    lastZh: newInbound ? undefined : old?.lastZh,
    classifiedAt: old?.classifiedAt,
    archived: newInbound ? false : old?.archived,
    autoReplied: old?.autoReplied,
    autoRepliedAt: old?.autoRepliedAt,
    creatorAt,
    updatedAt: now,
  }
  // 达人发了新消息：先按关键词给个分类，等 AI 分完再覆盖（卡片消息不分）
  if (newInbound && last) {
    const quick = last.card ? undefined : ruleCategory(last.text)
    row.category = quick || 'other'
    row.categoryBy = quick ? 'rule' : undefined
    row.categoryReason = undefined
    row.classifiedAt = quick ? creatorAt : undefined
  }
  return row
}

/** AI 一次分一批：分类 + 翻成中文 */
async function classify(rows: InboxConversation[]) {
  const todo = rows.filter((row) => !row.lastFromMe && row.creatorAt && row.categoryBy !== 'user' && (row.categoryBy !== 'ai' || row.classifiedAt !== row.creatorAt) && row.lastText && !/^\[[^\]]*\]$/.test(row.lastText)).slice(0, AI_BATCH * 2)
  for (let start = 0; start < todo.length; start += AI_BATCH) {
    const batch = todo.slice(start, start + AI_BATCH)
    const system = [
      'You sort replies that TikTok Shop creators sent to a seller who invited them to promote products.',
      'For each message pick one category:',
      '"sample" = wants or already requested a free sample;',
      '"commission" = asks about commission / rate / payment;',
      '"yes" = agrees, interested, says ok;',
      '"no" = declines, busy, not interested;',
      '"offsite" = tries to move the chat to WeChat / WhatsApp / Telegram / another app or leaves contact ids, or is an agency / middleman pitching the seller;',
      '"other" = anything else.',
      'Also translate each message into simplified Chinese, and give a short Chinese reason (under 30 characters).',
      'Reply with a JSON array only: [{"i":0,"category":"sample","zh":"...","reason":"..."}].',
    ].join('\n')
    const prompt = batch.map((row, i) => `${i}: ${row.lastText.slice(0, 500).replace(/\s+/g, ' ')}`).join('\n')
    let list: Array<{ i?: number; category?: string; zh?: string; reason?: string }> | undefined
    try { list = jsonOf(await deps.ai(system, prompt), '[') } catch (error) { console.warn('[inbox] classify failed', (error as Error)?.message); return }
    for (const item of Array.isArray(list) ? list : []) {
      const row = batch[Number(item?.i)]
      if (!row) continue
      if (isCategory(item.category)) {
        row.category = item.category
        row.categoryBy = 'ai'
        row.categoryReason = String(item.reason || '').slice(0, 80) || undefined
        row.classifiedAt = row.creatorAt
      }
      if (item.zh) row.lastZh = String(item.zh).slice(0, 1000)
    }
  }
}

async function translateMessages(rows: InboxMessage[]) {
  const todo = rows.filter((row) => !row.fromMe && !row.zh && row.kind === 'text' && row.text.trim()).slice(-AI_BATCH)
  if (!todo.length) return
  const system = 'Translate each numbered chat message into simplified Chinese. Keep emojis. Reply with a JSON array of strings only, same order.'
  const prompt = todo.map((row, i) => `${i}: ${row.text.slice(0, 800).replace(/\s+/g, ' ')}`).join('\n')
  try {
    const list = jsonOf<unknown[]>(await deps.ai(system, prompt), '[')
    if (Array.isArray(list)) todo.forEach((row, i) => { if (typeof list[i] === 'string' && list[i]) row.zh = String(list[i]).slice(0, 1500) })
  } catch (error) { console.warn('[inbox] translate failed', (error as Error)?.message) }
}

/** 中文 → 达人的语言（模板、手写回复都走这里）；本来就是那门语言就原样 */
async function toCreatorLang(text: string, lang: string) {
  const value = text.trim()
  if (!value) return ''
  if (lang === 'zh') return value
  const system = `Translate the seller's message into natural, friendly ${LANGS[lang] || 'English'} for a TikTok creator. Keep emojis, numbers, percentages and product names exactly. If it is already in ${LANGS[lang] || 'English'}, return it unchanged. Reply with the translation only.`
  const out = (await deps.ai(system, value)).trim().replace(/^["“]|["”]$/g, '')
  if (!out) throw new Error('INBOX_TRANSLATE_FAILED')
  return out.slice(0, INBOX_TEXT_MAX)
}

/** 这个达人在本店有没有待审的样品申请 / 在哪个邀约里（建议回复、自动回复用） */
function creatorFacts(shopId: string, creatorId: string) {
  const samples = creatorHubRepo.listSamples(shopId).filter((item) => item.creatorId === creatorId)
  const pending = samples.filter((item) => item.stage === 'pending_review')
  const latest = samples.slice().sort((a, b) => b.createdAt - a.createdAt)[0]
  return {
    pending: pending.map((item) => ({ applyId: item.applyId, title: item.productTitle, createdAt: item.createdAt })),
    product: latest?.productTitle,
    commission: latest?.commissionRate != null ? latest.commissionRate * 100 : undefined,
  }
}

const running = new Map<string, Promise<InboxPage>>()

async function refreshShop(shop: CreatorHubShop, options: { auto: boolean }): Promise<InboxPage> {
  const now = deps.now()
  let result: { rows: InboxRawConversation[]; unreply?: number }
  try {
    result = await deps.use(shopTarget(shop), (page) => page.list(LIST_MAX))
  } catch (error) {
    if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) deps.markLogin(shop.id)
    throw error
  }
  const old = new Map(inboxRepo.conversations(shop.id).map((row) => [row.conversationId, row]))
  const rows = result.rows.map((raw) => merge(shop, raw, old.get(raw.conversationId), now))
  const fresh = rows.filter((row) => !row.lastFromMe && row.creatorAt && row.creatorAt !== old.get(row.conversationId)?.creatorAt && (old.size > 0))
  await classify(rows)
  const settings = autoSettings(shop.id)
  if (settings.archiveRejected) for (const row of rows) if (row.category === 'no' && row.categoryBy !== 'user' && row.classifiedAt === row.creatorAt && !old.get(row.conversationId)?.archived && row.creatorAt !== old.get(row.conversationId)?.creatorAt) row.archived = true
  inboxRepo.saveConversations(rows)
  // 会话列表里最后一条就是授权码的（没打开聊天也能认出来）
  for (const row of rows) if (!row.lastFromMe && row.lastText) ledgerService.sparkFromMessage(shop.id, row.creatorId, row.lastText, row.lastAt)
  outreachRepo.saveShopValue(syncKey, shop.id, { at: now, unreply: result.unreply } satisfies SyncState)
  if (fresh.length) push({ shopId: shop.id, fresh: fresh.slice(0, 20).map((row) => ({ conversationId: row.conversationId, handle: row.handle, text: row.lastZh || row.lastText, category: row.category })) })
  if (options.auto) await autoReply(shop, settings).catch((error) => console.warn('[inbox] auto reply stopped', (error as Error)?.message))
  return list({ shopId: shop.id })
}

async function autoReply(shop: CreatorHubShop, settings: InboxAutoSettings) {
  if (!settings.enabled) return
  if (!windowState(settings.window, deps.now(), regionOffset(shop.region)).open) return
  const day = dayStart(deps.now())
  const picks = pickAutoReplies(inboxRepo.conversations(shop.id, 300), settings, outreachRepo.usedToday(shop.id, 'inboxAuto', day))
  for (const [index, pick] of picks.entries()) {
    const row = pick.conversation
    const facts = creatorFacts(shop.id, row.creatorId)
    let template = settings.rules[pick.category].text
    // 想要样品但还没申请：换成「去申请」的说法
    if (pick.category === 'sample' && !facts.pending.length) template = '你好 {name}！在邀约里点「Request sample」申请免费样品就行，我这边马上审核～'
    // 模板要用的佣金 / 商品查不到：不自动回，留给人回（别发出「佣金是 ，」这种话）
    if ((/\{commission\}/.test(template) && facts.commission == null) || (/\{product\}/.test(template) && !facts.product)) continue
    const zh = fillReply(template, { name: row.nickname || row.handle, commission: facts.commission, product: facts.product, shop: shop.name })
    const text = await toCreatorLang(zh, langOf(row, shop))
    await sendReply(shop, row, text, 'auto', zh)
    const fresh = inboxRepo.conversation(shop.id, row.conversationId)
    if (fresh) inboxRepo.saveConversations([{ ...fresh, autoReplied: [...new Set([...(fresh.autoReplied || []), pick.category as InboxCategory])], autoRepliedAt: deps.now() }])
    outreachRepo.addUsed(shop.id, 'inboxAuto', day, 1)
    if (index < picks.length - 1) await deps.wait(8000 + Math.round(Math.random() * 7000))
  }
}

async function sendReply(shop: CreatorHubShop, row: InboxConversation, text: string, by: 'app' | 'auto', zh?: string) {
  const value = text.trim().slice(0, INBOX_TEXT_MAX)
  if (!value) throw new Error('OUTREACH_MESSAGE_EMPTY')
  try {
    await deps.use(shopTarget(shop), (page) => page.reply(row.conversationId, row.handle, value))
  } catch (error) {
    if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) deps.markLogin(shop.id)
    throw error
  }
  const at = deps.now()
  inboxRepo.saveMessages([{ shopId: shop.id, conversationId: row.conversationId, messageId: `km-${at}-${Math.round(Math.random() * 1e6)}`, fromMe: true, text: value, kind: 'text', at, zh, by }])
  const fresh = inboxRepo.conversation(shop.id, row.conversationId) || row
  inboxRepo.saveConversations([{ ...fresh, lastText: value, lastAt: at, lastFromMe: true, unreply: false, unread: 0, updatedAt: at }])
  // 记一下联系过（选达人时「本店 N 天内联系过」会排除）
  if (row.creatorId) outreachRepo.markMessaged(shop.id, row.creatorId, at)
}

function autoSettings(shopId: string): InboxAutoSettings {
  return cleanAutoSettings(outreachRepo.shopValue<Partial<InboxAutoSettings>>(autoKey, shopId), INBOX_AUTO_DEFAULT)
}

function list(query: InboxQuery): InboxPage {
  const shop = requireShop(query.shopId)
  const page = inboxView(inboxRepo.conversations(shop.id), query)
  const sync = outreachRepo.shopValue<SyncState>(syncKey, shop.id)
  return { ...page, syncedAt: sync?.at, platformUnreply: sync?.unreply }
}

/* ------------------------------------------------------------ 后台：每 5 分钟看一次 */

let timer: ReturnType<typeof setInterval> | null = null
async function watchTick() {
  for (const shop of deps.shops()) {
    if (shop.loginState === 'expired') continue
    const settings = autoSettings(shop.id)
    const seen = outreachRepo.shopValue<boolean>('inboxSeen', shop.id)
    if (!seen || (!settings.watch && !settings.enabled)) continue
    if (running.has(shop.id)) continue
    await inboxService.refresh(shop.id).catch((error) => console.warn('[inbox] background check failed', { shopId: shop.id, message: (error as Error)?.message }))
  }
}

/* ------------------------------------------------------------ 对外 */

export const inboxService = {
  start() {
    if (timer) return
    timer = setInterval(() => { void watchTick() }, WATCH_MS)
    timer.unref?.()
  },
  stop() {
    if (timer) clearInterval(timer)
    timer = null
    inboxPages.closeAll()
  },
  onChanged(listener: Listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  list(query: InboxQuery): InboxPage {
    return list(query)
  },

  /** 从平台读一遍会话列表（同一个店同时只读一次） */
  refresh(shopId: string): Promise<InboxPage> {
    const shop = requireShop(shopId)
    if (!outreachRepo.shopValue<boolean>('inboxSeen', shop.id)) outreachRepo.saveShopValue('inboxSeen', shop.id, true)
    let job = running.get(shop.id)
    if (!job) {
      job = refreshShop(shop, { auto: true }).finally(() => running.delete(shop.id))
      running.set(shop.id, job)
    }
    return job
  },

  /** 打开一个会话：从平台读聊天记录（会在平台上标已读），读不了就给本地存的 */
  async thread(payload: { shopId: string; conversationId: string; local?: boolean }): Promise<InboxThread> {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, String(payload.conversationId || ''))
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    if (payload.local) return { conversation, messages: inboxRepo.messages(shop.id, conversation.conversationId), fresh: false }
    let raw: InboxRawMessage[]
    try {
      raw = await deps.use(shopTarget(shop), (page) => page.thread(conversation.conversationId))
    } catch (error) {
      if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) deps.markLogin(shop.id)
      throw error
    }
    const known = new Map(inboxRepo.messages(shop.id, conversation.conversationId).map((row) => [row.messageId, row]))
    const rows: InboxMessage[] = raw.map((item) => {
      const old = known.get(item.id)
      return { shopId: shop.id, conversationId: conversation.conversationId, messageId: item.id, fromMe: item.fromMe, text: item.text, kind: item.card ? 'card' : 'text', at: item.at, zh: old?.zh, by: old?.by }
    })
    // 软件发的那几条（本地临时 ID）：平台上出现同样的话就合并掉
    for (const old of known.values()) {
      if (!old.messageId.startsWith('km-')) continue
      const match = rows.find((row) => row.fromMe && !row.by && row.text.trim() === old.text.trim() && Math.abs(row.at - old.at) < 10 * 60_000)
      if (match) { match.by = old.by; match.zh = old.zh } else rows.push(old)
    }
    await translateMessages(rows)
    inboxRepo.saveMessages(rows)
    // 达人发来的授权码（Spark Code）：自动填到在等码的视频上
    for (const row of rows) if (!row.fromMe) ledgerService.sparkFromMessage(shop.id, conversation.creatorId, row.text, row.at)
    const fresh = { ...conversation, unread: 0, updatedAt: deps.now() }
    inboxRepo.saveConversations([fresh])
    rows.sort((a, b) => a.at - b.at)
    return { conversation: fresh, messages: rows, fresh: true }
  },

  /** AI 按分类和上下文写一条建议回复（中文 + 达人的语言） */
  async suggest(payload: { shopId: string; conversationId: string }): Promise<InboxSuggestion> {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, String(payload.conversationId || ''))
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    const lang = langOf(conversation, shop)
    const history = inboxRepo.messages(shop.id, conversation.conversationId).slice(-12)
    const facts = creatorFacts(shop.id, conversation.creatorId)
    const lines = history.length
      ? history.map((row) => `${row.fromMe ? 'Seller' : 'Creator'}: ${row.text.slice(0, 400).replace(/\s+/g, ' ')}`)
      : [`${conversation.lastFromMe ? 'Seller' : 'Creator'}: ${conversation.lastText}`]
    const system = [
      `You are the friendly affiliate manager of the TikTok Shop "${shop.name}". Write ONE short reply (1-3 sentences) to the creator's latest message.`,
      'Never invent prices, commission rates, links or promises that are not in the facts. Never ask to move the chat to another app.',
      'If the creator wants a sample and has a pending application, say we will review it soon (do not say it is approved). If they want a sample but have no application, tell them to tap "Request sample" in the invitation.',
      'If the creator tries to move the chat off TikTok or is a middleman, politely decline.',
      `Reply with JSON only: {"zh":"<the reply in simplified Chinese>","text":"<the same reply in natural ${LANGS[lang] || 'English'}>"}`,
    ].join('\n')
    const prompt = [
      `Facts: category=${conversation.category || 'other'}; pending sample applications=${facts.pending.map((item) => item.title).join(' | ') || 'none'}; product=${facts.product || 'unknown'}; commission=${facts.commission != null ? `${facts.commission}%` : 'unknown'}.`,
      'Chat (oldest first):',
      ...lines,
    ].join('\n')
    const value = jsonOf<{ zh?: string; text?: string }>(await deps.ai(system, prompt), '{')
    const zh = String(value?.zh || '').trim()
    const text = String(value?.text || '').trim()
    if (!zh || !text) throw new Error('INBOX_SUGGEST_FAILED')
    return { category: conversation.category || 'other', zh: zh.slice(0, INBOX_TEXT_MAX), text: text.slice(0, INBOX_TEXT_MAX), lang }
  },

  /** 用户用中文写的回复 → 达人的语言（发之前给用户看一眼） */
  async translate(payload: { shopId: string; conversationId: string; text: string }) {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, String(payload.conversationId || ''))
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    const lang = langOf(conversation, shop)
    return { lang, text: await toCreatorLang(String(payload.text || '').slice(0, INBOX_TEXT_MAX), lang) }
  },

  /** 在软件里回复：text 是最终发出去的话（已经是达人的语言），zh 是中文原文（只存本地） */
  async send(payload: { shopId: string; conversationId: string; text: string; zh?: string }) {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, String(payload.conversationId || ''))
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    await sendReply(shop, conversation, String(payload.text || ''), 'app', payload.zh ? String(payload.zh).slice(0, INBOX_TEXT_MAX) : undefined)
    return inboxService.thread({ shopId: shop.id, conversationId: conversation.conversationId, local: true })
  },

  setCategory(payload: { shopId: string; conversationId: string; category: InboxCategory }) {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, String(payload.conversationId || ''))
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    if (!isCategory(payload.category)) throw new Error('INBOX_BAD_CATEGORY')
    const next = { ...conversation, category: payload.category, categoryBy: 'user' as const, categoryReason: undefined, classifiedAt: conversation.creatorAt, updatedAt: deps.now() }
    inboxRepo.saveConversations([next])
    return next
  },

  archive(payload: { shopId: string; conversationId: string; archived: boolean }) {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, String(payload.conversationId || ''))
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    const next = { ...conversation, archived: Boolean(payload.archived), updatedAt: deps.now() }
    inboxRepo.saveConversations([next])
    return next
  },

  autoSettings(shopId: string): InboxAutoSettings & { usedToday: number } {
    const shop = requireShop(shopId)
    return { ...autoSettings(shop.id), usedToday: outreachRepo.usedToday(shop.id, 'inboxAuto', dayStart(deps.now())) }
  },
  saveAutoSettings(shopId: string, input: Partial<InboxAutoSettings>) {
    const shop = requireShop(shopId)
    const next = cleanAutoSettings(input, autoSettings(shop.id))
    // 不限时间段要存成 null，不然读回来又用默认时段
    outreachRepo.saveShopValue(autoKey, shop.id, { ...next, window: next.window ?? null })
    return { ...next, usedToday: outreachRepo.usedToday(shop.id, 'inboxAuto', dayStart(deps.now())) }
  },

  /** 总览「待回复」卡：按店、按类别数没回的 */
  summary(shopId?: string): InboxSummary[] {
    const now = deps.now()
    return deps.shops().filter((shop) => !shopId || shop.id === shopId).map((shop) => {
      const rows = inboxRepo.conversations(shop.id, 1000).filter((row) => !row.archived)
      const waiting = rows.filter((row) => row.unreply && !row.lastFromMe)
      const categories = emptyCategoryCounts()
      for (const row of waiting) if (row.category) categories[row.category] += 1
      const oldest = Math.min(...waiting.map((row) => row.creatorAt || row.lastAt).filter(Boolean))
      const sync = outreachRepo.shopValue<SyncState>(syncKey, shop.id)
      return { shopId: shop.id, unread: rows.filter((row) => row.unread > 0).length, unreply: waiting.length, categories, oldestWaitMs: Number.isFinite(oldest) ? now - oldest : undefined, syncedAt: sync?.at }
    }).filter((item) => item.syncedAt)
  },
}

export type { InboxAutoCategory }
