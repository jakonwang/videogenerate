/** 手机审核（飞书机器人）：设置页和主进程共用的类型。密钥永远不出主进程 */

/** 推哪几类。notice = 只提醒、不用批的 */
export const CHAT_APPROVAL_KINDS = ['review', 'manager', 'creators', 'ads', 'agentRun', 'notice'] as const
export type ChatApprovalKind = (typeof CHAT_APPROVAL_KINDS)[number]

export type ChatApprovalSettings = {
  enabled: boolean
  kinds: Record<ChatApprovalKind, boolean>
  /** 免打扰：几点到几点（电脑时间，0–23）；两个一样 = 不设 */
  quietFrom: number
  quietTo: number
}

export const CHAT_APPROVAL_DEFAULTS: ChatApprovalSettings = {
  enabled: false,
  kinds: { review: true, manager: true, creators: true, ads: true, agentRun: true, notice: true },
  quietFrom: 23,
  quietTo: 8,
}

/** off 没开；setup 没填应用；connecting / online / error 连接状态 */
export type ChatApprovalLink = 'off' | 'setup' | 'connecting' | 'online' | 'error'

export type ChatApprovalStatus = {
  settings: ChatApprovalSettings
  appId: string
  /** 只说填没填，不给内容 */
  secretSet: boolean
  link: ChatApprovalLink
  linkError?: string
  /** 绑定的店主；没有 = 还没绑定 */
  owner?: { name?: string; boundAt: number }
  /** 正在等你在飞书里发的配对码 */
  pairing?: { code: string; until: number }
  /** 已发出、还没处理的条数 */
  waiting: number
  lastError?: string
}

/** 界面用的接口（preload：window.api.chatApproval） */
export type ChatApprovalApi = {
  status(): Promise<ChatApprovalStatus>
  saveSettings(patch: Partial<ChatApprovalSettings>): Promise<ChatApprovalStatus>
  /** secret 留空 = 不改 */
  connect(input: { appId: string; secret?: string }): Promise<ChatApprovalStatus>
  startPairing(): Promise<ChatApprovalStatus>
  sendTest(): Promise<ChatApprovalStatus>
  /** 解绑并清掉密钥，手机上的旧消息全部失效 */
  disconnect(): Promise<ChatApprovalStatus>
}
