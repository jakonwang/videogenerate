/**
 * 收件箱（第四期）：读达人回复、AI 分类 + 翻译、建议回复、在软件里回复、自动回复（默认关）。
 *
 * - 消息页开着时界面每分钟叫一次 refresh；不在消息页时，打开过收件箱的店每 5 分钟在后台看一次（设置里能关）
 * - 分类先按关键词分一遍（AI 不可用也有个结果），再交给 AI 分 + 翻成中文；用户自己改过的不再动
 * - 回复只让页面自己发，发前确认选中的是这个达人；自动回复同一个达人同一类只回 1 次、每天有上限、只在时间段里回
 */
import { regionOffset, shopDayStart, windowState } from '../../../shared/creatorOutreach'
import {
  INBOX_AUTO_DEFAULT,
  INBOX_TEXT_MAX,
  chineseFor,
  cleanAutoSettings,
  emptyCategoryCounts,
  fillReply,
  inboxView,
  isCategory,
  mentionsOwnerMatter,
  mergeSent,
  pickAutoReplies, replyNeedsOwner, unansweredTexts,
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
  type InboxDeal, type InboxThread,
} from '../../../shared/creatorInbox'
import { REPLY_CHECK_PROMPT, agreedToFilm, replyPrompt, replySystemPrompt, replyTimeline, type ReplyFacts } from '../../../shared/creatorReply'
import type { CreatorHubShop } from '../../../shared/creatorHub'
import { creatorHubRepo } from '../tiktok-creator-hub/repo'
import { ledgerService } from '../tiktok-creator-hub/ledger'
import { shopTarget } from '../tiktok-creator-hub/service'
import type { ShopTarget } from '../tiktok-creator-hub/browser'
import { inBackground, promotePage } from '../../lib/pageAsk'
import { LIST_CAP, inboxPages, isSystemNote, type InboxPageHandle, type InboxRawConversation, type InboxRawMessage, type ReplyCheck } from './inboxPage'
import { inboxRepo, outreachRepo } from './repo'
import { OffDutyError, assertOnDuty } from '../moving/duty'
import { automationAllowed } from '../../lib/teamGate'

const LIST_MAX = 120
/** 点一次「再往前读」多读几个会话 */
const LIST_MORE = 200
/** 点了发送没看到消息出现的：过这么久平台上还没有，才算没发出去 */
const LOST_AFTER_MS = 60_000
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
/** depth：往前读到过第几个会话；more：还有更早的 */
type SyncState = { at: number; unreply?: number; depth?: number; more?: boolean }

/* ------------------------------------------------------------ 读平台 → 本地 */

function merge(shop: CreatorHubShop, raw: InboxRawConversation, old: InboxConversation | undefined, now: number): InboxConversation {
  // 平台的系统提示不是他说的话：不算新消息，也不盖掉他最后那句
  const last = isSystemNote(raw.last) ? undefined : raw.last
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
    lastAt: last?.at || old?.lastAt || raw.last?.at || 0,
    lastFromMe: Boolean(last ? last.fromMe : old?.lastFromMe),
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
    unsureAt: old?.unsureAt,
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
    stage: latest?.stage,
    pending: pending.map((item) => ({ applyId: item.applyId, title: item.productTitle, createdAt: item.createdAt })),
    product: latest?.productTitle,
    commission: latest?.commissionRate != null ? latest.commissionRate * 100 : undefined,
  }
}

/** 最近一次邀约这位时带的是哪款 */
function dealOf(shopId: string, creatorId: string): InboxDeal | undefined {
  if (!creatorId) return undefined
  for (const task of outreachRepo.inviteTasks(shopId, 200)) {
    const product = task.products?.[0]
    const item = product && outreachRepo.itemOf(task.id, creatorId)
    if (product && item?.status === 'done') return { title: product.title, thumb: product.thumb, commission: product.commission, more: task.products!.length - 1, at: item.at || task.createdAt }
  }
  return undefined
}

/** 回他之前要知道的：我们发过什么、要过哪条视频的授权码、样品到哪一步 */
function replyFacts(shop: CreatorHubShop, creatorId: string): ReplyFacts {
  const now = deps.now()
  const base = creatorFacts(shop.id, creatorId)
  const asked = creatorId ? ledgerService.sparkList(shop.id).filter((item) => item.creatorId === creatorId).sort((a, b) => b.requestedAt - a.requestedAt).slice(0, 5) : []
  const videos = asked.length ? new Map(creatorHubRepo.listVideos(shop.id).map((video) => [video.id, video])) : new Map()
  return {
    shopName: shop.name,
    utcOffset: regionOffset(shop.region),
    now,
    sent: outreachRepo.sentTo(shop.id, creatorId, now - 60 * 86_400_000),
    codes: asked.map((item) => {
      const video = videos.get(item.videoId)
      return { title: video?.title || '', postedAt: video?.postedAt, product: video?.productTitles?.[0], status: item.status === 'got' ? 'got' as const : 'requested' as const, requestedAt: item.requestedAt }
    }),
    samples: creatorHubRepo.listSamples(shop.id).filter((item) => item.creatorId === creatorId).slice(0, 5).map((item) => ({ product: item.productTitle, stage: item.stage, at: item.createdAt })),
    product: base.product,
    commission: base.commission,
  }
}

const running = new Map<string, Promise<InboxPage>>()

/** 读平台、AI 分类要一会儿：这期间你归档、改分类、回了话的，以你的为准 */
function keepYourEdits(row: InboxConversation, before: InboxConversation | undefined, current: InboxConversation | undefined): InboxConversation {
  if (!current || !before) return current && !before ? { ...row, archived: current.archived } : row
  const next = { ...row, nickname: current.nickname ?? row.nickname, autoReplied: current.autoReplied, autoRepliedAt: current.autoRepliedAt, unsureAt: current.unsureAt }
  if (Boolean(current.archived) !== Boolean(before.archived)) next.archived = current.archived
  if (current.categoryBy === 'user' && (before.categoryBy !== 'user' || before.category !== current.category) && current.classifiedAt === row.creatorAt) {
    Object.assign(next, { category: current.category, categoryBy: 'user', categoryReason: undefined, classifiedAt: current.classifiedAt })
  }
  if (current.unread === 0 && before.unread > 0 && current.creatorAt === row.creatorAt) next.unread = 0
  if (current.lastFromMe && current.lastAt > before.lastAt && current.lastAt > row.lastAt) {
    Object.assign(next, { lastText: current.lastText, lastAt: current.lastAt, lastFromMe: true, unreply: false, unread: 0 })
  }
  return next
}

/** 他回复过：「连发 5 条没回」从他回复之后重新数 */
function countSinceReply(shopId: string, rows: InboxConversation[]) {
  const marks = new Map(outreachRepo.marks(shopId).filter((mark) => mark.messages > 0).map((mark) => [mark.creatorId, mark]))
  for (const row of rows) {
    const mark = row.creatorAt ? marks.get(row.creatorId) : undefined
    if (!mark) continue
    const since = !mark.messagedAt || mark.messagedAt <= row.creatorAt! ? 0
      : outreachRepo.sentTo(shopId, row.creatorId, row.creatorAt!).filter((item) => item.kind === 'message').length
        + inboxRepo.messages(shopId, row.conversationId).filter((item) => item.fromMe && item.by && item.at > row.creatorAt!).length
    if (since < mark.messages) outreachRepo.markReplied(shopId, row.creatorId, since)
  }
}

async function refreshShop(shop: CreatorHubShop, options: { auto: boolean; more?: boolean }): Promise<InboxPage> {
  const now = deps.now()
  const synced = outreachRepo.shopValue<SyncState>(syncKey, shop.id)
  const max = options.more ? Math.min(LIST_CAP, Math.max(LIST_MAX, synced?.depth || 0) + LIST_MORE) : LIST_MAX
  let result: { rows: InboxRawConversation[]; unreply?: number; more?: boolean }
  try {
    // 读的时候有用户在等（要回复、要打开聊天）：先让，排到后面再读一遍；让过 3 次就一口气读完
    const seen = new Map<string, InboxRawConversation>()
    for (let turn = 1; ; turn += 1) {
      const part = await deps.use(shopTarget(shop), (page) => page.list(max, turn <= 3))
      for (const row of part.rows) seen.set(row.conversationId, row)
      if (part.stopped) continue
      result = { rows: [...seen.values()], unreply: part.unreply, more: part.more }
      break
    }
  } catch (error) {
    if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) deps.markLogin(shop.id)
    throw error
  }
  const old = new Map(inboxRepo.conversations(shop.id).map((row) => [row.conversationId, row]))
  let rows = result.rows.map((raw) => merge(shop, raw, old.get(raw.conversationId), now))
  // 往前补读出来的旧会话不算新消息
  const isNew = (row: InboxConversation) => !row.lastFromMe && row.creatorAt && row.creatorAt !== old.get(row.conversationId)?.creatorAt && old.size > 0 && (old.has(row.conversationId) || !synced || row.creatorAt > synced.at - 86_400_000)
  const freshIds = new Set(rows.filter(isNew).map((row) => row.conversationId))
  await classify(rows)
  const settings = autoSettings(shop.id)
  if (settings.archiveRejected) for (const row of rows) if (row.category === 'no' && row.categoryBy === 'ai' && !mentionsOwnerMatter(row.lastText, row.lastZh) && row.classifiedAt === row.creatorAt && !old.get(row.conversationId)?.archived && row.creatorAt !== old.get(row.conversationId)?.creatorAt) row.archived = true
  const current = new Map(inboxRepo.conversations(shop.id).map((row) => [row.conversationId, row]))
  rows = rows.map((row) => keepYourEdits(row, old.get(row.conversationId), current.get(row.conversationId)))
  inboxRepo.saveConversations(rows)
  countSinceReply(shop.id, rows)
  const fresh = rows.filter((row) => freshIds.has(row.conversationId))
  // 会话列表里最后一条就是授权码的（没打开聊天也能认出来）
  for (const row of rows) if (!row.lastFromMe && row.lastText) ledgerService.sparkFromMessage(shop.id, row.creatorId, row.lastText, row.lastAt)
  outreachRepo.saveShopValue(syncKey, shop.id, {
    at: now,
    unreply: result.unreply,
    depth: Math.max(synced?.depth || 0, result.rows.length),
    // 平时只读最近的：以前往前读到头了，就还是到头了
    more: options.more || !synced?.depth || synced.depth <= result.rows.length ? result.more : synced.more,
  } satisfies SyncState)
  if (fresh.length) push({ shopId: shop.id, fresh: fresh.slice(0, 20).map((row) => ({ conversationId: row.conversationId, handle: row.handle, text: row.lastZh || row.lastText, category: row.category })) })
  if (options.auto) await inBackground(() => autoReply(shop, settings)).catch((error) => console.warn('[inbox] auto reply stopped', (error as Error)?.message))
  return list({ shopId: shop.id })
}

/** 要拖滑块、要登录、不归这台电脑办：后面的也不用试了 */
const stopsAll = (error: unknown) => error instanceof OffDutyError || /VERIFY|LOGIN_EXPIRED/.test(String((error as Error)?.message))

/** 样品按真实进度回；空 = 套不上模板，留给你回 */
function autoTemplate(category: InboxAutoCategory, template: string, stage?: string): string {
  if (category === 'yes') return stage ? '' : template
  if (category !== 'sample' || stage === 'pending_review') return template
  if (!stage) return '你好 {name}！在邀约里点「Request sample」申请免费样品就行，我这边马上审核～'
  if (stage === 'ready_to_ship') return '你好 {name}！你的样品申请已经通过啦，我们正在安排发货，发出后可以在 TikTok 里看到物流～'
  if (stage === 'shipped') return '你好 {name}！你的样品已经发出，正在路上，收到后告诉我一声哦～'
  return ''
}

async function autoReply(shop: CreatorHubShop, settings: InboxAutoSettings) {
  if (!settings.enabled || !automationAllowed()) return
  if (!windowState(settings.window, deps.now(), regionOffset(shop.region)).open) return
  const day = shopDayStart(deps.now(), regionOffset(shop.region))
  // 砍价、投诉、退款、要更高佣金这类留给人回
  const rows = inboxRepo.conversations(shop.id, 300).filter((row) => row.unreply && !row.lastFromMe && row.category && !replyNeedsOwner(row, unansweredTexts(inboxRepo.messages(shop.id, row.conversationId))))
  const picks = pickAutoReplies(rows, settings, outreachRepo.usedToday(shop.id, 'inboxAuto', day))
  let failed = 0
  for (const [index, pick] of picks.entries()) {
    if (!automationAllowed()) return
    let row = pick.conversation
    try {
      // 先读完整聊天：本地可能漏了中间几句。又说了新话、你已经回过、话里有要你定的事：这位不自动回
      const thread = await inboxService.thread({ shopId: shop.id, conversationId: row.conversationId })
      const messages = thread.messages.filter((item) => item.state !== 'lost')
      const said = messages.at(-1)
      if (!said || said.fromMe || said.at !== row.creatorAt || replyNeedsOwner(thread.conversation, unansweredTexts(messages))) continue
      row = thread.conversation
    } catch (error) {
      if (stopsAll(error) || ++failed >= 3) throw error
      continue
    }
    // 我们请他拍、他答应了：你来安排，不套模板
    if (agreedToFilm(replyTimeline(inboxRepo.messages(shop.id, row.conversationId), outreachRepo.sentTo(shop.id, row.creatorId, deps.now() - 60 * 86_400_000), { fromMe: row.lastFromMe, text: row.lastText, at: row.lastAt }))) continue
    const facts = creatorFacts(shop.id, row.creatorId)
    const template = autoTemplate(pick.category, settings.rules[pick.category].text, facts.stage)
    if (!template) continue
    // 模板要用的佣金 / 商品查不到：不自动回，留给人回（别发出「佣金是 ，」这种话）
    if ((/\{commission\}/.test(template) && facts.commission == null) || (/\{product\}/.test(template) && !facts.product)) continue
    const zh = fillReply(template, { name: row.nickname || row.handle, commission: facts.commission, product: facts.product, shop: shop.name })
    try {
      const text = await toCreatorLang(zh, langOf(row, shop))
      await sendReply(shop, row, text, 'auto', zh, row.creatorAt || row.lastAt)
      failed = 0
    } catch (error) {
      // 可能已经发出去了：按回过算，不再回
      if (!/INBOX_SEND_UNSURE/.test(String((error as Error)?.message))) {
        if (stopsAll(error)) throw error
        // 对方刚又说了话、你已经回过、对不上是不是他：这位先不回，接着看下一位；别的错连着 3 位才停
        if (!/INBOX_(NEW_MESSAGE|ALREADY_REPLIED|NOT_CHECKED|WRONG_CHAT|CHECK_FIRST|LIMIT)/.test(String((error as Error)?.message)) && ++failed >= 3) throw error
        console.warn('[inbox] auto reply skipped one', { conversationId: row.conversationId, message: String((error as Error)?.message).slice(0, 120) })
        continue
      }
    }
    const fresh = inboxRepo.conversation(shop.id, row.conversationId)
    if (fresh) inboxRepo.saveConversations([{ ...fresh, autoReplied: [...new Set([...(fresh.autoReplied || []), pick.category as InboxCategory])], autoRepliedAt: deps.now() }])
    outreachRepo.addUsed(shop.id, 'inboxAuto', day, 1)
    if (index < picks.length - 1) await deps.wait(8000 + Math.round(Math.random() * 7000))
  }
}

async function sendReply(shop: CreatorHubShop, row: InboxConversation, text: string, by: 'app' | 'auto', zh?: string, seenAt?: number, check?: ReplyCheck) {
  let unconfirmed: boolean | undefined
  const value = text.trim().slice(0, INBOX_TEXT_MAX)
  if (!value) throw new Error('OUTREACH_MESSAGE_EMPTY')
  // 中文原样发过去达人看不懂（手机上写的、改过字的都在这里拦住）
  if (chineseFor(value, langOf(row, shop))) throw new Error('INBOX_CHINESE_TEXT')
  await assertOnDuty()
  await checkUnsure(shop, row, value)
  try {
    unconfirmed = (await deps.use(shopTarget(shop), (page) => page.reply(row.conversationId, row.handle, value, seenAt, check, row.creatorAt)))?.unconfirmed
  } catch (error) {
    if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) deps.markLogin(shop.id)
    // 点了发送才出的错，多半已经发出去了：先当发过记下，标「待确认」
    if (String((error as Error)?.message).includes('INBOX_SEND_UNSURE')) record(true)
    throw error
  }
  record(Boolean(unconfirmed))
  return { unconfirmed }

  function record(unsure: boolean) {
    const at = deps.now()
    inboxRepo.saveMessages([{ shopId: shop.id, conversationId: row.conversationId, messageId: `km-${at}-${Math.round(Math.random() * 1e6)}`, fromMe: true, text: value, kind: 'text', at, zh, by, state: unsure ? 'unsure' : undefined }])
    const fresh = inboxRepo.conversation(shop.id, row.conversationId) || row
    inboxRepo.saveConversations([{ ...fresh, lastText: value, lastAt: at, lastFromMe: true, unreply: false, unread: 0, unsureAt: unsure ? at : undefined, updatedAt: at }])
    // 记一下联系过（选达人时「本店 N 天内联系过」会排除）
    if (row.creatorId) outreachRepo.markMessaged(shop.id, row.creatorId, at)
  }
}

/** 上一条还没确认发没发出去：先到平台上核对，确实没有才许再发 */
async function checkUnsure(shop: CreatorHubShop, row: InboxConversation, text: string) {
  const unsure = () => inboxRepo.messages(shop.id, row.conversationId).filter((item) => item.state === 'unsure')
  const before = unsure()
  if (!before.length) return
  const { messages } = await inboxService.thread({ shopId: shop.id, conversationId: row.conversationId })
  if (unsure().length) throw new Error('INBOX_CHECK_FIRST')
  const same = (value: string) => value.replace(/\s+/g, ' ').trim()
  if (before.some((item) => same(item.text) === same(text) && messages.some((found) => found.fromMe && found.state !== 'lost' && same(found.text) === same(text) && Math.abs(found.at - item.at) < 10 * 60_000))) throw new Error('INBOX_ALREADY_SENT')
}

function autoSettings(shopId: string): InboxAutoSettings {
  return cleanAutoSettings(outreachRepo.shopValue<Partial<InboxAutoSettings>>(autoKey, shopId), INBOX_AUTO_DEFAULT)
}

function list(query: InboxQuery): InboxPage {
  const shop = requireShop(query.shopId)
  const page = inboxView(inboxRepo.conversations(shop.id), query)
  const sync = outreachRepo.shopValue<SyncState>(syncKey, shop.id)
  return { ...page, syncedAt: sync?.at, platformUnreply: sync?.unreply, more: sync?.more }
}

/* ------------------------------------------------------------ 后台：每 5 分钟看一次 */

let timer: ReturnType<typeof setInterval> | null = null
async function watchTick() {
  for (const shop of deps.shops()) {
    if (!automationAllowed()) return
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
  refresh(shopId: string, more = false): Promise<InboxPage> {
    const shop = requireShop(shopId)
    if (!outreachRepo.shopValue<boolean>('inboxSeen', shop.id)) outreachRepo.saveShopValue('inboxSeen', shop.id, true)
    let job = running.get(shop.id)
    // 后台正好也在读这个店：你点了刷新就提到前面
    if (job) promotePage(`inbox:${shop.id}`)
    // 要往前读的：等手上这遍读完再读一遍深的
    if (job && more) return job.catch(() => undefined).then(() => inboxService.refresh(shopId, true))
    if (!job) {
      job = refreshShop(shop, { auto: true, more }).finally(() => running.delete(shop.id))
      running.set(shop.id, job)
    }
    return job
  },

  /** 打开一个会话：从平台读聊天记录（会在平台上标已读），读不了就给本地存的 */
  async thread(payload: { shopId: string; conversationId: string; local?: boolean }): Promise<InboxThread> {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, String(payload.conversationId || ''))
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    if (payload.local) return { conversation, messages: inboxRepo.allMessages(shop.id, conversation.conversationId), fresh: false, deal: dealOf(shop.id, conversation.creatorId) }
    let raw: InboxRawMessage[]
    try {
      raw = await deps.use(shopTarget(shop), (page) => page.thread(conversation.conversationId))
    } catch (error) {
      if (String((error as Error)?.message).includes('LOGIN_EXPIRED')) deps.markLogin(shop.id)
      throw error
    }
    const known = new Map(inboxRepo.allMessages(shop.id, conversation.conversationId).map((row) => [row.messageId, row]))
    const read: InboxMessage[] = raw.map((item) => {
      const old = known.get(item.id)
      return { shopId: shop.id, conversationId: conversation.conversationId, messageId: item.id, fromMe: item.fromMe, text: item.text, kind: item.card ? 'card' : 'text', at: item.at, zh: old?.zh, by: old?.by }
    })
    // 软件发的那几条（本地临时编号）：平台上出现同样的话就合成一条；一直没出现的，就是没发出去
    const { rows, gone } = mergeSent([...read, ...[...known.values()].filter((old) => old.messageId.startsWith('km-'))])
    if (read.length) for (const row of rows) if (row.state === 'unsure' && deps.now() - row.at >= LOST_AFTER_MS) row.state = 'lost'
    await translateMessages(rows)
    inboxRepo.saveMessages(rows)
    inboxRepo.removeMessages(shop.id, conversation.conversationId, gone)
    // 达人发来的授权码（Spark Code）：自动填到在等码的视频上
    for (const row of rows) if (!row.fromMe) ledgerService.sparkFromMessage(shop.id, conversation.creatorId, row.text, row.at)
    rows.sort((a, b) => a.at - b.at)
    // 读平台要一会儿：这期间你归档、改了分类的不能盖掉
    const fresh = { ...(inboxRepo.conversation(shop.id, conversation.conversationId) || conversation), unread: 0, updatedAt: deps.now() }
    if (fresh.unsureAt && !rows.some((row) => row.state === 'unsure')) {
      fresh.unsureAt = undefined
      // 确实没发出去：会话退回「没回」
      const last = rows.filter((row) => row.state !== 'lost').at(-1)
      if (last && !last.fromMe) Object.assign(fresh, { lastText: last.text, lastZh: last.zh, lastAt: last.at, lastFromMe: false, unreply: true, creatorAt: last.at })
    }
    inboxRepo.saveConversations([fresh])
    return { conversation: fresh, messages: rows, fresh: true, deal: dealOf(shop.id, fresh.creatorId) }
  },

  /**
   * 写一条建议回复（中文 + 达人的语言）：先看完整聊天和我们发过的私信，弄清他在问什么再答；
   * 写完核对一遍，没答到点子上就重写一次，还不行就标「要你看」。
   * fresh：先从平台读一遍聊天（会标已读）；读不到就用本地的，但不算有把握。
   */
  async suggest(payload: { shopId: string; conversationId: string; fresh?: boolean }): Promise<InboxSuggestion> {
    const shop = requireShop(payload.shopId)
    const id = String(payload.conversationId || '')
    let conversation = inboxRepo.conversation(shop.id, id)
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    let complete = !payload.fresh
    if (payload.fresh) {
      try {
        complete = (await inboxService.thread({ shopId: shop.id, conversationId: id })).messages.length > 0
        conversation = inboxRepo.conversation(shop.id, id) || conversation
      } catch (error) {
        if (/VERIFY|LOGIN_EXPIRED/.test(String((error as Error)?.message))) throw error
        console.warn('[inbox] read chat before reply failed', (error as Error)?.message)
      }
    }
    const lang = langOf(conversation, shop)
    const history = inboxRepo.messages(shop.id, id)
    const facts = replyFacts(shop, conversation.creatorId)
    const timeline = replyTimeline(history, facts.sent, { fromMe: conversation.lastFromMe, text: conversation.lastText, at: conversation.lastAt })
    const seenAt = Math.max(0, ...timeline.filter((row) => !row.fromMe).map((row) => row.at)) || undefined
    const system = replySystemPrompt(shop.name, LANGS[lang] || 'English')
    const prompt = replyPrompt(facts, timeline)
    type Draft = { about?: string; asking?: string; sure?: boolean; zh?: string; text?: string }
    const write = async (extra = '') => {
      const value = jsonOf<Draft>(await deps.ai(system, prompt + extra), '{')
      const zh = String(value?.zh || '').trim()
      const text = String(value?.text || '').trim()
      if (!zh || !text) throw new Error('INBOX_SUGGEST_FAILED')
      return { ...value, zh, text }
    }
    const review = async (draft: Draft) => {
      try { return jsonOf<{ ok?: boolean; problem?: string }>(await deps.ai(REPLY_CHECK_PROMPT, `${prompt}\n\nReply to check:\n${draft.text}`), '{') } catch { return undefined }
    }
    let draft = await write()
    let checked = await review(draft)
    if (checked?.ok === false) {
      draft = await write(`\n\nYour previous draft: ${draft.text}\nProblem with it: ${String(checked.problem || 'it does not answer the question').slice(0, 300)}\nWrite a better one.`)
      checked = await review(draft)
    }
    return {
      category: conversation.category || 'other',
      zh: draft.zh.slice(0, INBOX_TEXT_MAX),
      text: draft.text.slice(0, INBOX_TEXT_MAX),
      lang,
      asking: String(draft.asking || '').trim().slice(0, 80) || undefined,
      about: String(draft.about || '').trim().slice(0, 120) || undefined,
      sure: complete && draft.sure === true && checked?.ok === true,
      seenAt,
    }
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
    try {
      await sendReply(shop, conversation, String(payload.text || ''), 'app', payload.zh ? String(payload.zh).slice(0, INBOX_TEXT_MAX) : undefined)
    } catch (error) {
      // 没确认发出去：不报「失败」（会让人重发），聊天里标「待确认」
      if (!String((error as Error)?.message).includes('INBOX_SEND_UNSURE')) throw error
    }
    return inboxService.thread({ shopId: shop.id, conversationId: conversation.conversationId, local: true })
  },

  /** Claude 直接办事用：对方在 seenAt 之后又说过话就不发；没看到发出去的气泡会说一声 */
  async sendChecked(payload: { shopId: string; conversationId: string; text: string; zh?: string; seenAt: number; check?: ReplyCheck }) {
    const shop = requireShop(payload.shopId)
    const conversation = inboxRepo.conversation(shop.id, payload.conversationId)
    if (!conversation) throw new Error('INBOX_NO_CONVERSATION')
    return sendReply(shop, conversation, payload.text, 'app', payload.zh, payload.seenAt, payload.check)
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
    return { ...autoSettings(shop.id), usedToday: outreachRepo.usedToday(shop.id, 'inboxAuto', shopDayStart(deps.now(), regionOffset(shop.region))) }
  },
  saveAutoSettings(shopId: string, input: Partial<InboxAutoSettings>) {
    const shop = requireShop(shopId)
    const next = cleanAutoSettings(input, autoSettings(shop.id))
    // 不限时间段要存成 null，不然读回来又用默认时段
    outreachRepo.saveShopValue(autoKey, shop.id, { ...next, window: next.window ?? null })
    return { ...next, usedToday: outreachRepo.usedToday(shop.id, 'inboxAuto', shopDayStart(deps.now(), regionOffset(shop.region))) }
  },

  /** 总览「待回复」卡：按店、按类别数没回的 */
  summary(shopId?: string): InboxSummary[] {
    const now = deps.now()
    return deps.shops().filter((shop) => !shopId || shop.id === shopId).map((shop) => {
      const rows = inboxRepo.conversations(shop.id, 1000).filter((row) => !row.archived)
      const waiting = rows.filter((row) => row.unreply && !row.lastFromMe)
      const categories = emptyCategoryCounts()
      for (const row of waiting) if (row.category) categories[row.category] += 1
      // 「等了多久」只看真在等你的：拉去站外的中介、已经拒绝的不算
      const oldest = Math.min(...waiting.filter((row) => row.category !== 'offsite' && row.category !== 'no').map((row) => row.creatorAt || row.lastAt).filter(Boolean))
      const sync = outreachRepo.shopValue<SyncState>(syncKey, shop.id)
      return { shopId: shop.id, unread: rows.filter((row) => row.unread > 0).length, unreply: waiting.length, categories, oldestWaitMs: Number.isFinite(oldest) ? now - oldest : undefined, syncedAt: sync?.at }
    }).filter((item) => item.syncedAt)
  },
}

export type { InboxAutoCategory }
