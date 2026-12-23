/** 手机审核的卡片文案。只管写什么，怎么画由通道翻译。纯函数。 */
import type { ChatApprovalKind } from '../../../shared/chatApproval'
import { riskOf } from './policy'
import type { Action, Card, CardButton, CardTone, Fact, Item, Notice, Row } from './types'

const KIND_NAMES: Record<ChatApprovalKind, string> = {
  review: '视频审核', manager: '店长建议', creators: '达人', ads: '投放', agentRun: '助手任务', notice: '提醒',
}
const COMPUTER_ON = '电脑要开着、软件要运行，才能办。'

// 各部分加起来不超过 6000 字
const MAX = { title: 80, body: 2500, facts: 12, label: 30, value: 200, footer: 500, images: 6 }

function cut(text: string | undefined, max: number): string {
  const value = String(text ?? '').trim()
  if (value.length <= max) return value
  return `${value.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…`
}
const lines = (...parts: (string | undefined | false)[]): string => parts.filter(Boolean).join('\n')
const two = (value: number): string => String(value).padStart(2, '0')
function clock(at: number): string {
  const date = new Date(at)
  return `${two(date.getHours())}:${two(date.getMinutes())}`
}
function dateTime(at: number): string {
  const date = new Date(at)
  return `${two(date.getMonth() + 1)}-${two(date.getDate())} ${clock(at)}`
}

function trimFacts(facts: Fact[]): Fact[] {
  const kept = facts.length > MAX.facts ? facts.slice(0, MAX.facts - 1) : facts
  const result = kept.map((fact) => ({ label: cut(fact.label, MAX.label), value: cut(fact.value, MAX.value) }))
  if (kept.length < facts.length) result.push({ label: '还有', value: `${facts.length - kept.length} 项没列出，请到电脑上看` })
  return result
}

function card(input: { title: string; tone: CardTone; body: string; facts?: Fact[]; images?: Item['media']; buttons?: CardButton[]; footer?: string }): Card {
  return {
    title: cut(input.title, MAX.title),
    tone: input.tone,
    body: cut(input.body, MAX.body),
    facts: trimFacts(input.facts || []),
    images: (input.images || []).filter((media) => media.type === 'image').slice(0, MAX.images),
    buttons: input.buttons || [],
    ...(input.footer ? { footer: cut(input.footer, MAX.footer) } : {}),
  }
}

function actionName(item: Item, action: Action): string {
  const video = item.source === 'review'
  if (action === 'approve') return video ? '通过' : '同意'
  if (action === 'daily') return '只当日常发'
  if (action === 'reject') return video ? '退回' : '不要'
  return '知道了'
}

const expiryText = (item: Item): string => (item.expiresAt ? `${dateTime(item.expiresAt)} 前有效` : '处理完之前一直有效')

export function itemCard(row: Row): Card {
  const { item } = row
  const allowed = (action: Action): boolean =>
    item.actions.includes(action) && riskOf(item, action) !== 'desktopOnly' && (row.mediaSent || (action !== 'approve' && action !== 'daily'))
  const order: Action[] = ['approve', 'daily', 'reject', 'ack']
  const shown = order.filter(allowed)
  const buttons = shown.map((action): CardButton => ({
    text: actionName(item, action),
    style: action === 'approve' ? 'primary' : 'default',
    value: { rowId: row.id, op: action },
  }))
  const wantsApprove = item.actions.some((action) => action === 'approve' || action === 'daily')
  const desktopOnly = item.actions.some((action) => riskOf(item, action) === 'desktopOnly')
  const replies = [
    allowed('approve') && '「同意」',
    allowed('reject') && '「拒绝」加原因',
    '「待办」看还有哪些',
  ].filter(Boolean).join('、')
  return card({
    title: item.title,
    tone: item.urgent ? 'warning' : 'info',
    body: item.reason || '',
    facts: item.facts,
    images: item.media,
    buttons,
    footer: lines(
      `编号 ${row.shortId} · ${expiryText(item)}`,
      wantsApprove && !row.mediaSent && '完整视频没发成功，请到电脑上看。',
      desktopOnly && cut(item.desktopReason || '这件事要在电脑上办。', 200),
      shown.some((action) => riskOf(item, action) === 'confirm') && '点了以后还会再问你一次。',
      `也可以直接回复这条消息打字：${replies}。`,
      COMPUTER_ON,
    ),
  })
}

export function confirmCard(row: Row): Card {
  const { item, confirm } = row
  const needsVideo = confirm?.action === 'approve' || confirm?.action === 'daily'
  const usable = !!confirm && riskOf(item, confirm.action) !== 'desktopOnly' && (row.mediaSent || !needsVideo)
  return card({
    title: `再确认一次：${item.title}`,
    tone: 'warning',
    body: lines(
      confirm && `你选了「${actionName(item, confirm.action)}」，确认后马上办：${cut(item.title, 200)}`,
      item.irreversible && '办了不能撤回。',
      confirm?.note && `你写的话：${cut(confirm.note, 500)}`,
      item.facts.length > 0 && '下面是店铺、对象和金额等，请核对清楚。',
      cut(item.reason, 1200),
    ),
    facts: item.facts,
    buttons: usable
      ? [
          { text: '确认办理', style: 'primary', value: { rowId: row.id, op: 'confirm', nonce: confirm.nonce } },
          { text: '再想想', style: 'default', value: { rowId: row.id, op: 'cancel', nonce: confirm.nonce } },
        ]
      : [],
    footer: lines(`编号 ${row.shortId}${confirm ? ` · 10 分钟内有效，到 ${clock(confirm.until)}` : ''}`, '不点就不会办。', COMPUTER_ON),
  })
}

function stateText(row: Row): { tone: CardTone; text: string; showResult: boolean } {
  switch (row.status) {
    case 'queued':
    case 'sending':
    case 'sent':
      return { tone: 'info', text: '等你处理', showResult: false }
    case 'deciding':
      return { tone: 'info', text: '正在核对', showResult: false }
    case 'confirming':
      return { tone: 'warning', text: '等你再确认一次，看下面那条消息', showResult: false }
    case 'executing':
      return { tone: 'info', text: '正在办', showResult: false }
    case 'running':
      return { tone: 'info', text: '已开始，办完会更新这里', showResult: true }
    case 'done':
      return { tone: 'success', text: '办好了', showResult: true }
    case 'failed':
      return { tone: 'danger', text: `没办成：${cut(row.result, 1000) || '没拿到原因，请到电脑上看'}`, showResult: false }
    case 'unknown':
      return { tone: 'warning', text: '说不准办没办成，先到电脑上核对，别重复点', showResult: true }
    case 'superseded':
      return { tone: 'neutral', text: '内容已更新，看新的一条', showResult: false }
    case 'handled_elsewhere':
      return { tone: 'neutral', text: '已在别处处理', showResult: true }
    case 'expired':
      return { tone: 'neutral', text: '已过期，没有办', showResult: false }
  }
}

export function stateCard(row: Row): Card {
  const state = stateText(row)
  const { decision } = row
  // 作废、过期、别处处理的，不提店主选过什么，免得以为是按那个办的
  const own = !['superseded', 'handled_elsewhere', 'expired'].includes(row.status)
  return card({
    title: row.item.title,
    tone: state.tone,
    body: lines(
      state.text,
      state.showResult && cut(row.result, 1000),
      own && decision && `你选了「${actionName(row.item, decision.action)}」（${dateTime(decision.at)}）`,
      own && decision?.note && `你写的话：${cut(decision.note, 500)}`,
    ),
    facts: row.item.facts,
    footer: `编号 ${row.shortId}`,
  })
}

export function digestCard(rows: Row[]): Card {
  const counts = new Map<ChatApprovalKind, number>()
  for (const row of rows) counts.set(row.item.kind, (counts.get(row.item.kind) || 0) + 1)
  const listed = rows.slice(0, 10)
  // 「待办」列表里会混着已经发过的卡
  const waitsToSend = (row: Row): boolean => row.status === 'queued' || row.status === 'sending'
  const onPhone = rows.find((row) => !waitsToSend(row))
  return card({
    title: `还有 ${rows.length} 件事等你处理`,
    tone: rows.some((row) => row.item.urgent) ? 'warning' : 'info',
    body: lines(
      [...counts].map(([kind, count]) => `${KIND_NAMES[kind]} ${count} 件`).join('，'),
      ...listed.map((row) => {
        const until = row.item.expiresAt ? `（${dateTime(row.item.expiresAt)} 前）` : ''
        return `${row.shortId} ${onPhone && waitsToSend(row) ? '（还没发给你）' : ''}${row.item.urgent ? '【急】' : ''}${cut(row.item.title.replace(/\s+/g, ' '), 60)}${until}`
      }),
      rows.length > listed.length && `另外 ${rows.length - listed.length} 件没列出`,
    ),
    footer: lines(
      onPhone && `已经发给你的，往上翻到那张卡处理；看过了也可以打字带上编号，比如「拒绝 ${onPhone.shortId}」。`,
      rows.some(waitsToSend) && `${onPhone ? '还没发的' : ''}稍后会一件一件发给你，到时再批；着急的可以先到电脑上处理。`,
      COMPUTER_ON,
    ),
  })
}

export function noticeCard(notice: Notice): Card {
  return card({ title: notice.title, tone: notice.tone, body: notice.body, footer: '这条只是提醒，不用批。' })
}
