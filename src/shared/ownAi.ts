/** 用自己的 AI 账号优先生成（只有内部版）：设置页和主进程共用的类型。规划见 docs/chatgpt-subscription-plan.md */
export type OwnAiSourceId = 'chatgpt' | 'claude'
export type OwnAiCapability = 'chat' | 'image'

/** 没用上自己账号的原因；界面按它显示文字 */
export type OwnAiReason = 'quota' | 'daily_limit' | 'auth' | 'busy' | 'timeout' | 'empty' | 'refused' | 'unsafe' | 'unavailable' | 'queue'

export type OwnAiSourceState = { usable: boolean; reason?: OwnAiReason; until?: number; detail?: string }
export type OwnAiCounts = { chat: number; image: number }
export type OwnAiWindow = { usedPercent: number; resetsAt?: number }

export const OWN_CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
] as const
export const OWN_CLAUDE_DEFAULT_LIMIT = 200

export type OwnAiStatus = {
  chatgpt: {
    enabled: boolean
    /** 这台电脑的系统能不能用 */
    supported: boolean
    /** 打开开关时的进度：下载组件 → 启动 → 等用户在浏览器登录 */
    phase: 'idle' | 'downloading' | 'starting' | 'login'
    percent: number
    /** 等待登录时的官方登录链接：可以复制到已经登录 ChatGPT 的那个浏览器里打开 */
    loginUrl: string
    loggedIn: boolean
    plan: string
    primary: OwnAiWindow | null
    weekly: OwnAiWindow | null
    state: OwnAiSourceState
    today: OwnAiCounts
    error: string
  }
  claude: {
    /** 这个版本有没有 Claude 套餐这一项（只在内部版） */
    available: boolean
    enabled: boolean
    installed: boolean
    loggedIn: boolean
    plan: string
    model: string
    dailyLimit: number
    state: OwnAiSourceState
    today: OwnAiCounts
  }
  /** 最近几次「没用上自己的账号」 */
  recent: Array<{ at: number; capability: OwnAiCapability; source: OwnAiSourceId; reason: OwnAiReason; until?: number }>
}

export type OwnAiClaudePatch = { enabled?: boolean; model?: string; dailyLimit?: number }
