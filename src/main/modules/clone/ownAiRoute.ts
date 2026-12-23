import type { OwnAiReason, OwnAiSourceId } from '../../../shared/ownAi'
import { noteOwnUse } from './spendLog'

/**
 * 「先用自己的 AI 账号」挂钩：对话 / 出图先问这里，拿到 null 就照常走平台。
 *
 * 只有桌面内部版会注册（src/main/modules/own-ai）。客户版、服务器、网页版都不注册，行为和以前完全一样。
 */
export type OwnChatInput = {
  system?: string
  prompt: string
  images: Array<{ label?: string; mimeType: string; base64: string }>
  timeoutMs?: number
}
export type OwnImageInput = { prompt: string; negativePrompt?: string; imagePaths: string[]; aspectRatio: string }

export type OwnChatResult = { source: OwnAiSourceId; model: string; content: string }
export type OwnImageResult = { source: OwnAiSourceId; model: string; data: Buffer }

export type OwnAiRoute = {
  chat: (input: OwnChatInput) => Promise<OwnChatResult | null>
  image: (input: OwnImageInput) => Promise<OwnImageResult | null>
}

/** refused = 内容不合规：不换平台重试，直接告诉用户；其它原因都改走下一个 */
export class OwnAiError extends Error {
  constructor(
    readonly reason: OwnAiReason,
    message: string,
    readonly until?: number,
  ) {
    super(message)
    this.name = 'OwnAiError'
  }
}

let route: OwnAiRoute | null = null

export function setOwnAiRoute(next: OwnAiRoute | null) {
  route = next
}

async function attempt<T>(run: () => Promise<T | null>): Promise<T | null> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof OwnAiError && error.reason === 'refused') throw error
    // 自己账号这边不管出什么意外，都不能影响平台流程
    console.warn('[own-ai] 改走平台', error)
    return null
  }
}

/** 没开自己的账号就不用先把图片读进内存 */
export const hasOwnAiRoute = () => Boolean(route)

export async function tryOwnChat(input: OwnChatInput) {
  const current = route
  // 只认图片；视频等其它附件照旧走平台
  if (!current || input.images.some((image) => !image.mimeType.startsWith('image/'))) return null
  const own = await attempt(() => current.chat(input))
  if (own) noteOwnUse(input.images.length ? 'vision' : 'chat', own.model)
  return own
}

export async function tryOwnImage(input: OwnImageInput) {
  const current = route
  const own = current ? await attempt(() => current.image(input)) : null
  if (own) noteOwnUse('image', own.model)
  return own
}
