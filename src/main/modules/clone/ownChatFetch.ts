import { chatPlatformOf, chatServedBy, noteChatSpend } from './chatModels'
import { tryOwnChat, type OwnChatInput } from './ownAiRoute'

type ChatPart = { type?: string; text?: string; image_url?: { url?: string } }

/** 把 OpenAI 格式的请求体换成自己账号用的输入；有不认识的内容（视频、网址图片）就返回 null，照常走平台 */
export function ownInputFromChatBody(body: string): OwnChatInput | null {
  let messages: Array<{ role?: string; content?: string | ChatPart[] }>
  try {
    messages = JSON.parse(body).messages
  } catch {
    return null
  }
  if (!Array.isArray(messages)) return null
  const system: string[] = []
  const prompt: string[] = []
  const images: OwnChatInput['images'] = []
  for (const message of messages) {
    if (message.role !== 'system' && message.role !== 'user') return null
    const parts: ChatPart[] = Array.isArray(message.content) ? message.content : [{ type: 'text', text: String(message.content ?? '') }]
    for (const [index, part] of parts.entries()) {
      if (part.type === 'text') {
        const text = String(part.text || '')
        // 紧挨在图片前面的那句是这张图的说明，跟着图走；第一段是正文，不算
        if (message.role === 'user' && index > 0 && parts[index + 1]?.type === 'image_url') continue
        ;(message.role === 'system' ? system : prompt).push(text)
      } else if (part.type === 'image_url') {
        const match = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(String(part.image_url?.url || ''))
        if (!match) return null
        const before = parts[index - 1]
        images.push({ ...(index > 1 && before?.type === 'text' ? { label: String(before.text || '') } : {}), mimeType: match[1], base64: match[2] })
      } else return null
    }
  }
  return prompt.length ? { system: system.join('\n\n') || undefined, prompt: prompt.join('\n\n'), images } : null
}

/**
 * 直接请求平台 /v1/chat/completions 的地方用它代替 fetch：先问自己的账号，答了就包成一样的返回格式；
 * 没打开、没额度或失败就照常请求平台。超时写 timeoutMs（两边各算各的），不要自己传 signal。
 */
export async function fetchChat(url: string, init: { headers: Record<string, string>; body: string; method?: string; timeoutMs?: number }): Promise<Response> {
  const input = ownInputFromChatBody(init.body)
  const own = input && (await tryOwnChat({ ...input, timeoutMs: init.timeoutMs }))
  if (own) {
    return new Response(JSON.stringify({ object: 'chat.completion', model: own.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: own.content } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const res = await fetch(url, { method: 'POST', headers: init.headers, body: init.body, ...(init.timeoutMs ? { signal: AbortSignal.timeout(init.timeoutMs) } : {}) })
  if (res.ok) noteReply(res, init.body, input, chatPlatformOf(url))
  return res
}

/** 记账用一份副本读，原来的返回照常给调用的地方 */
function noteReply(res: Response, body: string, input: OwnChatInput | null, platform: string) {
  try {
    const served = chatServedBy(res, String(JSON.parse(body).model || ''), platform)
    const images = input ? input.images.length : body.split('"image_url":{').length - 1
    void res.clone().text().then((raw) => noteChatSpend(served.model, input?.system || 'chat', raw, images, served.platform)).catch(() => undefined)
  } catch {
    // 记不上不影响干活
  }
}
