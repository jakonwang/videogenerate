/**
 * 回达人消息：把「我们之前跟他说过什么、要过什么」和聊天记录拼在一起给 AI，
 * 先弄清他在回哪一句、真正问什么，再直接回答；写完再核对一遍有没有答到点子上。纯函数，有单测。
 */
import type { InboxMessage } from './creatorInbox'

const HOUR = 3_600_000
const clean = (text: string, max: number) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max)

export type ReplyVideoFact = { title: string; postedAt?: number; product?: string; status: 'requested' | 'got'; requestedAt: number }
export type ReplyFacts = {
  shopName: string
  /** 店所在地区和 UTC 的小时差 */
  utcOffset: number
  now: number
  /** 我们最近用软件发过的私信、邀约（聊天里可能读不到） */
  sent: Array<{ at: number; text: string; kind: 'message' | 'invite' }>
  /** 向他要过授权码的视频 */
  codes: ReplyVideoFact[]
  samples: Array<{ product: string; stage: string; at: number }>
  product?: string
  /** 百分数，比如 15 */
  commission?: number
}

export const dayText = (at: number, utcOffset: number) => {
  const date = new Date(at + utcOffset * HOUR)
  return `${date.getUTCDate()}/${date.getUTCMonth() + 1}`
}
const timeText = (at: number, utcOffset: number) => {
  const date = new Date(at + utcOffset * HOUR)
  return `${dayText(at, utcOffset)} ${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`
}

/** 聊天记录 + 我们发过的私信，按时间排好；同一条话两边都有的只留一条 */
export function replyTimeline(history: Array<Pick<InboxMessage, 'fromMe' | 'text' | 'at' | 'kind'>>, sent: ReplyFacts['sent'], last?: { fromMe: boolean; text: string; at: number }) {
  const same = (a: string, b: string) => clean(a, 80).toLowerCase() === clean(b, 80).toLowerCase()
  const rows = history.map((row) => ({ fromMe: row.fromMe, text: row.kind === 'card' ? `[card] ${row.text}` : row.text, at: row.at }))
  for (const item of sent) if (item.text.trim() && !rows.some((row) => row.fromMe && same(row.text, item.text))) rows.push({ fromMe: true, text: item.kind === 'invite' ? `[invitation] ${item.text}` : item.text, at: item.at })
  if (last?.text && !rows.some((row) => row.fromMe === last.fromMe && same(row.text, last.text))) rows.push(last)
  return rows.sort((a, b) => a.at - b.at).slice(-20)
}

/** TikTok 官方帮助页的取码步骤（ads.tiktok.com/help/article/spark-ads-creation-guide，2026-12 核对） */
export const SPARK_STEPS = 'open that video in the TikTok app → tap the three dots (⋯) → Ad settings (Cài đặt quảng cáo) → turn on Ad authorization (Ủy quyền quảng cáo) → Generate code (Tạo mã) → Copy code and paste it in this chat'

export function replySystemPrompt(shopName: string, language: string) {
  return [
    `You answer TikTok creators for the TikTok Shop "${shopName}". You are given facts and the whole chat, oldest first. "Seller" is us.`,
    'Work in this order:',
    '1. Find which earlier Seller message the creator is reacting to. Short replies ("ok", "which video?", "where?") almost always refer to our most recent request.',
    '2. Decide what the creator really wants to know or needs right now. Consider every creator message after our last message, not only the last one.',
    '3. Answer exactly that, first, with the concrete details from the facts. If they agreed AND asked something, just answer the question.',
    'Rules:',
    '- Never ask back something that our own earlier message or the facts already settle. Never answer a question with a generic sentence, and never bring up a different topic.',
    '- "Which video?" after we asked for an ad authorization code means which of THEIR OWN already posted videos we want the code for. Name it by its posting date, caption and product. It is not a request for ideas for a new video.',
    `- If they ask where or how to get the authorization code (mã ủy quyền / Spark code): ${SPARK_STEPS}. Also say which video it is for.`,
    '- Never invent prices, commission rates, dates, links, stock, delivery times or promises that are not in the facts. No links. Do not move the chat to another app. Do not ask them to post about a new product unless the chat is about that.',
    '- A sample with stage pending_review is only waiting for review: do not say it is approved. If they want a sample and have no application, tell them to tap "Request sample" in the invitation.',
    '- If the facts do not contain the answer, or it needs a decision from the shop owner (price, higher commission, paid booking, refund, complaint), set "sure" to false and write a short honest draft saying the shop will check that specific point.',
    '- 1 to 4 short sentences, warm and natural, matching how the creator addresses us.',
    `Reply with JSON only: {"about":"<Simplified Chinese: which of our messages they are reacting to>","asking":"<Simplified Chinese, under 40 characters: what they really want to know>","sure":true,"zh":"<the reply in Simplified Chinese>","text":"<the same reply in natural ${language}>"}`,
  ].join('\n')
}

export function replyPrompt(facts: ReplyFacts, timeline: ReturnType<typeof replyTimeline>) {
  const day = (at: number) => dayText(at, facts.utcOffset)
  const codes = facts.codes.map((item) => `- their video "${clean(item.title, 100) || 'no caption'}"${item.postedAt ? `, posted ${day(item.postedAt)}` : ''}${item.product ? `, product: ${clean(item.product, 80)}` : ''}; we asked on ${day(item.requestedAt)}; ${item.status === 'got' ? 'code already received' : 'code NOT received yet'}`)
  const samples = facts.samples.map((item) => `- ${clean(item.product, 80)}: ${item.stage}, applied ${day(item.at)}`)
  return [
    `Now: ${timeText(facts.now, facts.utcOffset)}`,
    'Facts:',
    `Ad authorization codes we asked this creator for:${codes.length ? `\n${codes.join('\n')}` : ' none'}`,
    `Sample applications:${samples.length ? `\n${samples.join('\n')}` : ' none'}`,
    `Latest product: ${facts.product ? clean(facts.product, 80) : 'unknown'}; its commission: ${facts.commission != null ? `${Math.round(facts.commission * 10) / 10}%` : 'unknown'}`,
    'Chat (oldest first):',
    ...timeline.map((row) => `[${timeText(row.at, facts.utcOffset)}] ${row.fromMe ? 'Seller' : 'Creator'}: ${clean(row.text, 500)}`),
  ].join('\n')
}

export const REPLY_CHECK_PROMPT = [
  'You check a reply before a shop sends it to a TikTok creator. You get the facts, the chat and the reply.',
  'It fails if: it does not directly answer what the creator asked; it misreads what they refer to; it asks back something already known from the chat or facts; it leaves out a detail they need that is in the facts (such as which video); or it states something not in the facts, except the standard in-app steps for creating an authorization code.',
  'Reply with JSON only: {"ok":true} or {"ok":false,"problem":"<one short sentence>"}',
].join('\n')

const foldText = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').normalize('NFC')
/** 我们这句是不是在请他拍视频（要授权码、道谢的不算） */
function asksToFilm(raw: string) {
  const text = foldText(raw)
  if (/uy quyen|spark|authori[sz]|\bcode\b|授权/.test(text)) return false
  const film = /\b(quay|film|shoot|record)\b|\b(lam|dang|ra|make|post|create)\b.{0,30}\b(video|clip)s?\b|拍|发.{0,6}视频/.test(text)
  return film && /[?？吗]|\b(muon|giup|hay|nhe|please|would you|could you|can you|want)\b|请|想不想|愿/.test(text)
}
/** 这句是不是答应了。带「不、但是、忙、以后」的都不算；说了答应又接着问的算 */
function saysYes(raw: string) {
  const text = raw.normalize('NFC').toLowerCase().trim()
  const plain = foldText(text)
  if (/\b(khong|ko|k|hong|chua|nhung|not|no|don t|can t|but|busy|sorry|xin loi|de sau|later|tu choi)\b/.test(plain.replace(/['’]/g, ' ').replace(/\bco\b.{0,40}\bkhong\b/g, ' ')) || /(^|[^\p{L}])bận([^\p{L}]|$)/u.test(text) || /不|没|但|忙|以后/.test(text)) return false
  const words = plain.replace(/[^\p{L}\p{N}\s]+/gu, ' ').replace(/\b(a|ah|nha|nhe|ne|shop|sop|ban|b|minh|em|e|m|chi|anh|ad|roi|luon|thoi)\b/g, ' ').replace(/\s+/g, ' ').trim()
  if (/^((ok|oke|okay|okie|oki|okela|da|vang|u|uh|duoc|dc|dong y|nhan|co|yes|yep|sure|of course)( |$))+$/.test(words)) return true
  return /^(da[\s,.]+)?(ok|oke|okay|okie|oki|okela|vâng|được|đc|đồng ý|yes|sure)(?![\p{L}\p{N}])/u.test(text.replace(/^dạ/, 'da'))
    || /\b(se|de) ((minh|em|e|m) )?(quay|lam|dang)\b|\bi ?(will|ll|d love to|would love to)\b/.test(plain.replace(/['’]/g, ' ')) || /^(好|可以|没问题|行)/.test(text)
}
/** 我们上一句请他拍视频，他答应了：要告诉店主，不能当普通寒暄。timeline 按时间排好（replyTimeline） */
export function agreedToFilm(timeline: Array<{ fromMe: boolean; text: string }>) {
  const last = timeline.map((row) => row.fromMe).lastIndexOf(true)
  return last >= 0 && asksToFilm(timeline[last]!.text) && timeline.slice(last + 1).some((row) => saysYes(row.text))
}
