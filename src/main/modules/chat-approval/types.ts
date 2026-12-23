import type { ChatApprovalKind } from '../../../shared/chatApproval'

export type SourceName = 'review' | 'manager' | 'agentRun'
export type Action = 'approve' | 'daily' | 'reject' | 'ack'
/** plain 点一下就办；confirm 要再确认一次；desktopOnly 只提醒，不给同意按钮 */
export type Risk = 'plain' | 'confirm' | 'desktopOnly'

export type Media = { type: 'video' | 'image'; path: string } | { type: 'image'; url: string }
export type Fact = { label: string; value: string }

export type Item = {
  source: SourceName
  sourceId: string
  kind: ChatApprovalKind
  /** 同一件事换了版本，用它认出来（旧卡作废、发新卡） */
  topic: string
  /** 影响判断和执行的内容的指纹；变了就不能按旧卡执行 */
  version: string
  title: string
  reason?: string
  facts: Fact[]
  media: Media[]
  actions: Action[]
  /** 每个动作的风险；没写 = plain */
  risk: Partial<Record<Action, Risk>>
  /** 为什么只能回电脑批 */
  desktopReason?: string
  /** 能不能撤回（确认卡上写） */
  irreversible?: boolean
  urgent: boolean
  expiresAt?: number
}

export type RunResult = {
  status: 'done' | 'running' | 'failed' | 'unknown'
  /** 给店主看的一句话 */
  message: string
  /** running 时用来跟到底 */
  followId?: string
}

export interface Source {
  name: SourceName
  /** 现在等着处理的。只读，不许改业务数据 */
  list(): Promise<Item[]>
  get(sourceId: string): Promise<{ state: 'open'; item: Item } | { state: 'handled' | 'gone'; by?: string }>
  /** 调软件原有的同意 / 拒绝；执行前自己再核一遍 item.version */
  run(item: Item, action: Action, input: { note?: string }): Promise<RunResult>
  follow?(followId: string): Promise<RunResult>
}

export type RowStatus =
  | 'queued' | 'sending' | 'sent' | 'deciding' | 'confirming' | 'executing' | 'running'
  | 'done' | 'failed' | 'unknown'
  | 'superseded' | 'handled_elsewhere' | 'expired'
export const OPEN_STATUSES: RowStatus[] = ['queued', 'sending', 'sent', 'deciding', 'confirming', 'executing', 'running']

export type Row = {
  id: string
  /** 4 位短编号，文字回复用 */
  shortId: string
  source: SourceName
  sourceId: string
  topic: string
  version: string
  item: Item
  status: RowStatus
  messageId?: string
  mediaMessageIds: string[]
  /** 完整视频真的发到了；没有就不给「通过」 */
  mediaSent: boolean
  sendUuid: string
  confirm?: { nonce: string; action: Action; note?: string; until: number }
  decision?: { action: Action; note?: string; via: 'button' | 'text'; at: number }
  followId?: string
  result?: string
  cardDirty: boolean
  tries: number
  nextTryAt?: number
  createdAt: number
  updatedAt: number
}

export type Owner = { openId: string; tenantKey: string; chatId: string; name?: string; boundAt: number }

export type Db = {
  schemaVersion: 1
  owner?: Owner
  rows: Row[]
  /** 处理过的事件编号，留 7 天 */
  seenEvents: { id: string; at: number }[]
  /** 发过的提醒，防重复 */
  notices: { key: string; at: number }[]
  lastOnlineAt: number
}

// ---- 卡片（和平台无关，channel 负责翻译） ----

export type CardTone = 'info' | 'success' | 'warning' | 'danger' | 'neutral'
export type CardButton = {
  text: string
  style: 'primary' | 'default' | 'danger'
  /** 原样带回来 */
  value: { rowId: string; op: Action | 'confirm' | 'cancel'; nonce?: string }
}
export type Card = {
  title: string
  tone: CardTone
  body: string
  facts: Fact[]
  /** 卡片里的图：本机路径或 https 地址 */
  images: Media[]
  buttons: CardButton[]
  footer?: string
}

// ---- 通道 ----

export type InboundWho = { openId: string; tenantKey: string; chatId: string; chatType: 'p2p' | 'group'; name?: string }
export type InboundClick = { eventId: string; at: number; who: InboundWho; messageId: string; value: CardButton['value'] }
export type InboundText = { eventId: string; at: number; who: InboundWho; messageId: string; replyTo?: string; text: string }

export type ChannelHandlers = {
  /** 3 秒内要返回：只做登记，返回给用户看的一句话，真正执行放后面 */
  onClick(event: InboundClick): Promise<{ toast: string; tone: 'info' | 'success' | 'warning' | 'error' }>
  onText(event: InboundText): Promise<void>
  onState(state: 'connecting' | 'online' | 'error', error?: string): void
}

export interface Channel {
  start(handlers: ChannelHandlers): Promise<void>
  stop(): Promise<void>
  sendCard(chatId: string, card: Card, uuid: string, replyTo?: string): Promise<{ messageId: string }>
  updateCard(messageId: string, card: Card): Promise<void>
  sendText(chatId: string, text: string, uuid: string, replyTo?: string): Promise<{ messageId: string }>
  /** 视频超过 30MB 自己先压；发不成就抛错 */
  sendMedia(chatId: string, media: Media, uuid: string): Promise<{ messageId: string }>
}

// ---- 规则（policy.ts / parse.ts / cards.ts，纯函数） ----

export type TextIntent =
  | { type: 'approve' }
  | { type: 'reject'; note?: string }
  | { type: 'list' }
  | { type: 'unclear' }
/** 短编号没写就是 undefined */
export type ParsedText = { shortId?: string; intent: TextIntent }

/**
 * 各文件必须导出的东西（名字别改）：
 * store.ts    createApprovalStore(): { read(); mutate(fn) }，文件名 chat-approval.json
 * engine.ts   createEngine(deps: { store; channel: Channel; sources: Source[]; settings(): ChatApprovalSettings; now(): number; autoPublishOn?(): Promise<boolean> })
 *             → { start(); stop(); tick(); notify(notice: Notice); handlers: Pick<ChannelHandlers, 'onClick' | 'onText'>; online(); waiting(): Promise<number>; invalidateAll() }
 * policy.ts   isQuiet(settings, now), quietEndsAt(settings, now), riskOf(item, action), pickToSend(rows, settings, now): { single: Row[]; digest: Row[] }
 * parse.ts    parseReply(text): ParsedText
 * cards.ts    itemCard(row), confirmCard(row), stateCard(row), digestCard(rows), noticeCard(notice)
 * binding.ts  createPairing(now): { start(): { code; until }; current(); tryBind(event: InboundText): 'bound' | 'wrong' | 'none' ; clear() }, isOwner(owner, who): boolean
 * sources/index.ts   createSources(): Source[]
 * channels/feishu.ts createFeishuChannel(input: { appId; secret; logger? }): Channel；channels/fake.ts createFakeChannel()
 */
export type Notice = { key: string; title: string; body: string; tone: CardTone; urgent: boolean }
