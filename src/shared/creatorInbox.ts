/**
 * 收件箱（第四期）：达人回复的分类、自动回复规则、挑出该自动回复的会话。纯函数，有单测。
 *
 * 平台情况（12-18 在卖家中心「Cooperation Chat」页实查）：
 * - 聊天页 affiliate.tiktok.com/seller/im：左边会话列表组件的 dataSource 就是会话数据
 *   （conversationId、达人 ID/账号/头像/语言、最后一条消息、未读数、是否没回），往下滚每次多 20 个；读它不会改已读
 * - 点开一个会话，右边每个 .chatd-message 往上几层的组件 props.message 就是消息（messageId/content/createTime/isFromMe）；
 *   点开 = 平台上标已读（和用户自己点开一样）
 * - 回复只能让页面自己发（聊天连接每一帧都有签名）：点开会话 → 输入框 "Send a message" → 发送
 */
import { cleanWindow, type OutreachWindow } from './creatorOutreach'

export const INBOX_CATEGORIES = ['sample', 'commission', 'yes', 'no', 'offsite', 'other'] as const
export type InboxCategory = (typeof INBOX_CATEGORIES)[number]
/** 可以开自动回复的类别（拒绝 / 拉去站外 / 其他 永远不自动回） */
export const INBOX_AUTO_CATEGORIES = ['sample', 'commission', 'yes'] as const
export type InboxAutoCategory = (typeof INBOX_AUTO_CATEGORIES)[number]

export type InboxConversation = {
  shopId: string
  conversationId: string
  creatorId: string
  handle: string
  nickname?: string
  avatar?: string
  /** 达人用的语言（平台给的 vi / en / th…） */
  locale?: string
  lastText: string
  lastAt: number
  lastFromMe: boolean
  unread: number
  /** 平台标的「没回」（达人最后一条我们还没回） */
  unreply: boolean
  /** 最后一条达人消息的分类（我们自己发的不分） */
  category?: InboxCategory
  categoryBy?: 'ai' | 'rule' | 'user'
  categoryReason?: string
  /** 达人最后一条消息的中文翻译 */
  lastZh?: string
  /** 分类针对的那条消息（换了新消息要重新分） */
  classifiedAt?: number
  archived?: boolean
  /** 自动回复过哪些类别（同一类只回 1 次） */
  autoReplied?: InboxCategory[]
  autoRepliedAt?: number
  /** 达人最后一条消息的时间（算「等你回」多久） */
  creatorAt?: number
  /** 有一条点了发送、但没看到消息出现的回复（还没核对清楚） */
  unsureAt?: number
  updatedAt: number
}

export type InboxMessage = {
  shopId: string
  conversationId: string
  messageId: string
  fromMe: boolean
  /** 文字；卡片之类的非文字消息是页面上显示的那几个字，比如 [Plan card] */
  text: string
  kind: 'text' | 'card'
  at: number
  /** 达人消息的中文翻译 */
  zh?: string
  /** 我们这边由软件发的：手动回复 / 自动回复 */
  by?: 'app' | 'auto'
  /** unsure：点了发送但没确认发出去；lost：核对过，平台上没有这条，可以重发 */
  state?: 'unsure' | 'lost'
}

export type InboxFilter = 'all' | 'unread' | 'unreply' | 'archived'
export type InboxQuery = { shopId: string; filter?: InboxFilter; category?: InboxCategory | 'all'; q?: string; limit?: number }

export type InboxPage = {
  rows: InboxConversation[]
  counts: Record<InboxFilter, number>
  categories: Record<InboxCategory, number>
  /** 上次从平台读会话列表的时间 */
  syncedAt?: number
  /** 平台标的没回总数（列表只读了最近的一部分会话） */
  platformUnreply?: number
  /** 平台上还有更早的会话没读进来 */
  more?: boolean
}

export type InboxDeal = { title: string; thumb?: string; commission: number; more: number; at: number }

export type InboxThread = {
  conversation: InboxConversation
  messages: InboxMessage[]
  /** 这次是从平台读的（false = 只有本地存的） */
  fresh: boolean
  /** 这次谈的货：最近一次发成功的邀约里的第一个商品 */
  deal?: InboxDeal
}

export type InboxSuggestion = {
  category: InboxCategory
  zh: string
  text: string
  lang: string
  /** 他真正问什么、在回我们哪句话（中文） */
  asking?: string
  about?: string
  /** 资料里有答案，也核对过答到点子上；false = 要你看 */
  sure: boolean
  /** 写的时候看到的最后一条达人消息的时间 */
  seenAt?: number
}

export type InboxAutoRule = { on: boolean; text: string }
export type InboxAutoSettings = {
  enabled: boolean
  rules: Record<InboxAutoCategory, InboxAutoRule>
  dailyMax: number
  window?: OutreachWindow
  /** 「拒绝」的会话自动归档 */
  archiveRejected: boolean
  /** 不在消息页时，软件开着也每 5 分钟看一次有没有新回复 */
  watch: boolean
}

export const INBOX_AUTO_DEFAULT: InboxAutoSettings = {
  enabled: false,
  rules: {
    sample: { on: true, text: '你好 {name}！收到你的样品申请啦，我这边马上审核，通过后 1–2 天发出，到货后 7 天内发视频哦～' },
    commission: { on: true, text: '你好 {name}！这款的佣金是 {commission}，出单多的话还可以再谈～ 商品：{product}' },
    yes: { on: false, text: '太好了 {name}！在邀约里点「接受」就能申请免费样品啦，我这边马上审核～' },
  },
  dailyMax: 50,
  window: { from: '09:00', to: '22:00' },
  archiveRejected: true,
  watch: true,
}

export const INBOX_TEXT_MAX = 1000
export const INBOX_AUTO_DAILY_MAX = 500

export type InboxSummary = {
  shopId: string
  unread: number
  unreply: number
  categories: Record<InboxCategory, number>
  /** 等最久的那个等了多久（毫秒） */
  oldestWaitMs?: number
  syncedAt?: number
}

export type InboxChange = { shopId: string; fresh: Array<{ conversationId: string; handle: string; text: string; category?: InboxCategory }> }

export function cleanAutoSettings(input: Partial<InboxAutoSettings> | undefined | null, base: InboxAutoSettings = INBOX_AUTO_DEFAULT): InboxAutoSettings {
  const value = input || {}
  const rules = {} as Record<InboxAutoCategory, InboxAutoRule>
  for (const key of INBOX_AUTO_CATEGORIES) {
    const rule = value.rules?.[key]
    const text = String(rule?.text ?? base.rules[key].text).trim().slice(0, INBOX_TEXT_MAX)
    rules[key] = { on: Boolean(rule?.on ?? base.rules[key].on) && Boolean(text), text: text || base.rules[key].text }
  }
  const daily = Math.round(Number(value.dailyMax ?? base.dailyMax))
  return {
    enabled: Boolean(value.enabled ?? base.enabled),
    rules,
    dailyMax: Number.isFinite(daily) ? Math.max(1, Math.min(INBOX_AUTO_DAILY_MAX, daily)) : base.dailyMax,
    window: value.window === null ? undefined : cleanWindow(value.window ?? base.window),
    archiveRejected: Boolean(value.archiveRejected ?? base.archiveRejected),
    watch: Boolean(value.watch ?? base.watch),
  }
}

/* ---------------- 先按关键词分（AI 不可用时也有个分类；AI 结果覆盖它） */

const RULES: Array<{ category: InboxCategory; test: RegExp }> = [
  // 拉去站外：Zalo / 微信 / WhatsApp / Telegram / Line / Facebook，或者留电话号码
  { category: 'offsite', test: /(zalo|微信|wechat|vx[:：]?|weixin|whats\s?app|telegram|\btg\b|\bline id\b|messenger|\bfb\b|facebook|sđt|số điện thoại|加个?微|加我|扫码|(?:\+?84|0)\d{8,10}\b)/i },
  { category: 'sample', test: /(mẫu|sample|样品|gửi (mẫu|hàng)|xin mẫu|yc mẫu|yêu cầu mẫu|request sample|free sample|ตัวอย่าง|sampel)/i },
  { category: 'commission', test: /(hoa hồng|commission|佣金|bao nhiêu %|%\s*(hoa hồng|hh)|\bhh\b|ค่าคอม|komisi)/i },
  { category: 'no', test: /(không (nhận(?!\s*được)|hợp tác|quan tâm)|kín lịch|bận|từ chối|xin lỗi.*không|no thanks|not interested|sorry.*(can't|cannot)|不需要|不感兴趣|没时间|ไม่สนใจ)/i },
  { category: 'yes', test: /^(ok|oke|okie|okay|dạ|vâng|được|đc|yes|sure|có|ừ|nhận|đồng ý|好的|可以|ได้)\b|(đồng ý hợp tác|em nhận|mình nhận|i'?m interested|interested|quan tâm)/i },
]

export function ruleCategory(text: string): InboxCategory | undefined {
  const value = String(text || '').trim()
  if (!value) return undefined
  for (const rule of RULES) if (rule.test.test(value)) return rule.category
  return undefined
}

export function isCategory(value: unknown): value is InboxCategory {
  return typeof value === 'string' && (INBOX_CATEGORIES as readonly string[]).includes(value)
}

/** 模板里的 {name} {commission} {product} {shop} 换掉；没有的值去掉占位，别把花括号发出去 */
export function fillReply(template: string, values: { name?: string; commission?: number; product?: string; shop?: string }) {
  return String(template || '')
    .replace(/\{name\}/g, values.name || '')
    .replace(/\{commission\}%?/g, values.commission != null ? `${Math.round(values.commission * 10) / 10}%` : '')
    .replace(/\{product\}/g, values.product || '')
    .replace(/\{shop\}/g, values.shop || '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([，,！!。.])/g, '$1')
    .trim()
}

/**
 * 这一轮该自动回复哪些会话：
 * 开了总开关、这一类开了、最后一条是达人发的且还没回、没归档、这一类没自动回过、今天还有额度。
 */
export function pickAutoReplies(rows: InboxConversation[], settings: InboxAutoSettings, usedToday: number) {
  if (!settings.enabled) return []
  const left = Math.max(0, settings.dailyMax - usedToday)
  const out: Array<{ conversation: InboxConversation; category: InboxAutoCategory }> = []
  for (const row of rows) {
    if (out.length >= left) break
    const category = row.category
    if (!category || !(INBOX_AUTO_CATEGORIES as readonly string[]).includes(category)) continue
    const rule = settings.rules[category as InboxAutoCategory]
    if (!rule?.on || !rule.text.trim()) continue
    if (row.archived || row.lastFromMe || !row.unreply) continue
    // 只认 AI 或用户定的分类（关键词分的可能不准，不拿来自动发）
    if ((row.categoryBy !== 'ai' && row.categoryBy !== 'user') || row.classifiedAt !== row.creatorAt) continue
    if (row.autoReplied?.includes(category)) continue
    out.push({ conversation: row, category: category as InboxAutoCategory })
  }
  return out
}

export function emptyCategoryCounts(): Record<InboxCategory, number> {
  return { sample: 0, commission: 0, yes: 0, no: 0, offsite: 0, other: 0 }
}

/** 收件箱列表筛选 + 计数（本地存的会话） */
export function inboxView(rows: InboxConversation[], query: InboxQuery): InboxPage {
  const counts: Record<InboxFilter, number> = { all: 0, unread: 0, unreply: 0, archived: 0 }
  const categories = emptyCategoryCounts()
  const filter = query.filter || 'all'
  const category = query.category && query.category !== 'all' ? query.category : undefined
  const q = String(query.q || '').trim().toLowerCase()
  const out: InboxConversation[] = []
  for (const row of rows) {
    if (row.archived) counts.archived += 1
    else {
      counts.all += 1
      if (row.unread > 0) counts.unread += 1
      if (row.unreply && !row.lastFromMe) counts.unreply += 1
    }
    const inFilter = filter === 'archived' ? Boolean(row.archived) : !row.archived && (filter === 'all' || (filter === 'unread' && row.unread > 0) || (filter === 'unreply' && row.unreply && !row.lastFromMe))
    if (!inFilter) continue
    if (row.category && !row.lastFromMe) categories[row.category] += 1
    if (category && (row.category !== category || row.lastFromMe)) continue
    if (q && !`${row.handle} ${row.nickname || ''} ${row.lastText} ${row.lastZh || ''}`.toLowerCase().includes(q)) continue
    out.push(row)
  }
  // 「没回」：等得最久的在前；拉去站外、已经拒绝的放最后
  const low = (row: InboxConversation) => Number(row.category === 'offsite' || row.category === 'no')
  if (filter === 'unreply') out.sort((a, b) => low(a) - low(b) || (a.creatorAt || a.lastAt) - (b.creatorAt || b.lastAt))
  else out.sort((a, b) => b.lastAt - a.lastAt)
  return { rows: out.slice(0, Math.max(1, Math.min(1000, query.limit || 300))), counts, categories }
}

/** 回完这位该看谁：接着往下，到底了从头找跳过的；都回完了就没有 */
export function nextWaiting<T extends { conversationId: string }>(before: T[], fresh: T[], doneId: string): T | undefined {
  const left = fresh.filter((row) => row.conversationId !== doneId)
  const at = before.findIndex((row) => row.conversationId === doneId)
  if (at >= 0) for (const row of before.slice(at + 1)) { const hit = left.find((item) => item.conversationId === row.conversationId); if (hit) return hit }
  return left[0]
}

/** 砍价、投诉、退款退货、要更高佣金、要付费合作这类话（越南语先去掉声调再比） */
const OWNER_WORDS = [
  /\b(mac ca|giam gia|giam them|re hon|bot (cho|gia|di|them|chut)|discount|cheaper|(lower|best|better) price)\b|便宜|砍价|降价|打折|折扣|优惠/,
  /\b(khieu nai|that vong|buc minh|lua dao|to cao|scam|fraud|complain|disappoint|terrible)|投诉|举报|骗|失望|差评/,
  /\b(hoan (tien|hang|lai)|tra (hang|lai)|doi (tra|hang)|den bu|boi thuong|bi (hong|vo|loi|gay|thieu)|hang loi|chua nhan duoc)\b|\b(refund|return|compensat|broken|damaged|defective|not received)|退款|退货|换货|赔|坏了|没收到/,
  /\d\s*%|\b(tang|cao|nang|them|thap)\b.{0,20}\b(hoa hong|hh|commission)\b|\b(hoa hong|hh|commission|rate)\b.{0,30}\b(tang|cao|nang|them|thap|it qua|high|more|increase|raise|low|better)|\b(higher|more|increase|raise|better|low)\b.{0,20}\b(commission|rate)\b|(高|加|涨|提|低|多).{0,6}佣金|佣金.{0,8}(高|加|涨|提|低|多)/,
  /\b(booking|bao gia|(?<!mien )phi|cat ?xe|thanh toan|tra (tien|cong)|fees?|paid|payment|salary|doc quyen|exclusive|hop dong|contract)\b|付费|报价|费用|付款|合同|独家|坑位/,
]
const foldWords = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').normalize('NFC')

/** 话里有砍价、投诉、没收到货、要加佣金这类要你定的事 */
export const mentionsOwnerMatter = (...texts: Array<string | undefined>) => {
  const text = foldWords(texts.filter(Boolean).join('\n'))
  return OWNER_WORDS.some((test) => test.test(text))
}

/** 等了多久没回：超过 24 小时算太久（标红） */
export const INBOX_LATE_MS = 24 * 3_600_000

/** 达人看不懂的中文：对方不说中文、日文，话里又有成句的中文 */
export function chineseFor(text: string, lang: string) {
  if (lang === 'zh' || lang === 'ja') return false
  const han = (String(text).match(/\p{Script=Han}/gu) || []).length
  const letters = (String(text).match(/\p{L}/gu) || []).length
  return han >= 2 && han / Math.max(1, letters) > 0.2
}

const sameLine = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
const SENT_NEAR_MS = 10 * 60_000
/**
 * 软件发的回复先在本地记一条（编号 km- 开头），平台上读到同一句就合成一条，不显示两遍。
 * 一条只认领一条；gone = 已经合掉的本地编号。
 */
export function mergeSent(rows: InboxMessage[]): { rows: InboxMessage[]; gone: string[] } {
  const mine = rows.filter((row) => row.messageId.startsWith('km-')).sort((a, b) => Number(a.state === 'lost') - Number(b.state === 'lost') || a.at - b.at)
  if (!mine.length) return { rows, gone: [] }
  const taken = new Set<string>()
  const gone = new Set<string>()
  const patch = new Map<string, InboxMessage>()
  for (const row of mine) {
    const match = rows
      .filter((item) => !item.messageId.startsWith('km-') && item.fromMe && !item.by && !taken.has(item.messageId) && Math.abs(item.at - row.at) < SENT_NEAR_MS && sameLine(item.text, row.text))
      .sort((a, b) => Math.abs(a.at - row.at) - Math.abs(b.at - row.at))[0]
    if (!match) continue
    taken.add(match.messageId)
    gone.add(row.messageId)
    patch.set(match.messageId, { ...match, by: row.by, zh: row.zh || match.zh })
  }
  return { rows: rows.filter((row) => !gone.has(row.messageId)).map((row) => patch.get(row.messageId) || row), gone: [...gone] }
}

/**
 * 这条要不要留给你回。只有分类清楚（要样品、问佣金多少、说好的）、话里又没有上面那些内容的才算常见问题；
 * 拒绝、拉去站外、分不清的，一律留给你。
 */
export function replyNeedsOwner(row: Pick<InboxConversation, 'category' | 'categoryBy' | 'classifiedAt' | 'creatorAt' | 'lastText' | 'lastZh'>, unanswered: string[] = []): boolean {
  if (!row.category || !(INBOX_AUTO_CATEGORIES as readonly string[]).includes(row.category)) return true
  // 只按关键词分的可能不准；分完又来了新消息的要重新看
  if ((row.categoryBy !== 'ai' && row.categoryBy !== 'user') || row.classifiedAt !== row.creatorAt) return true
  return mentionsOwnerMatter(row.lastText, row.lastZh, ...unanswered)
}

/** 上次回他之后，他说的每一句（带翻译） */
export function unansweredTexts(history: Array<{ fromMe: boolean; text: string; zh?: string }>) {
  return history.slice(history.map((item) => item.fromMe).lastIndexOf(true) + 1).flatMap((item) => [item.text, item.zh || ''])
}
