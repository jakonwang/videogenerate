import type { InboxSuggestion } from '../../../../../shared/creatorInbox'

/** 写好的（或正在写的）建议，按「会话 + 对方最后一条消息」记：切走再回来不重写，不重复扣点 */
export const suggestions = new Map<string, InboxSuggestion | Promise<InboxSuggestion>>()
/** 自动写没写成的：不自动再试，要你点 */
export const suggestionFailed = new Set<string>()
