import { appendSpend } from './spendLog'

/**
 * 选的模型维护、下架时自动换谁。只在便宜的里面换：
 * 2026-12-23 gemini-3.1-pro 维护，软件照平台列表从最新的试起，用上了 gpt-6-astra，一天多花四十多万积分。
 */
export const GRSAI_CHEAP_MODELS = ['gemini-3-flash', 'gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']

/** 贵的型号只有用户自己选了才用，绝不自动顶上 */
const PRICEY = /astra|opus|fable|sonnet|ultra|terra|luna|(^|[-_.\d])(sol|pro|max)\b|gpt-[56](?!.*(mini|nano))|o\d-/i
export const isPriceyModel = (model: string) => PRICEY.test(model)

/** Providers take models offline for maintenance (GRS.AI: "该模型维护中"); these errors mean "try another model". */
export function isModelUnavailable(status: number, text: string) {
  return (
    /维护中|已下架|maintenance|please try again|no available channel|channel not found|model[_\s-]*not[_\s-]*found|does not exist|not supported|unsupported model|无可用渠道|模型不存在/i.test(text) &&
    [400, 403, 404, 429, 500, 502, 503].includes(status)
  )
}

/** GRS.AI 公开价目（2026-12-23）：每百万 token 的积分，[读, 写] */
const GRSAI_PRICE: Record<string, [number, number]> = {
  'gpt-6-astra': [80000, 400000], 'gpt-6.2-astra': [72000, 360000], 'gpt-6.3-astra': [72000, 360000],
  'gpt-6.2-sol': [18000, 90000], 'gpt-6.1-sol': [18000, 90000], 'gpt-5.6-sol': [44000, 260000],
  'gemini-3.8-flash': [12000, 70000], 'gemini-3.7-flash': [12000, 70000], 'gemini-3.5-flash': [24000, 200000],
  'gemini-3-flash': [8000, 60000], 'gemini-2.5-flash': [6000, 40000], 'gemini-3.5-flash-lite': [6000, 50000], 'gemini-3.1-flash-lite': [5000, 30000],
  'gemini-3.1-pro': [30000, 140000], 'gemini-3-pro': [30000, 140000], 'gemini-2.5-pro': [25000, 125000],
}

/** 一次对话花了多少积分；平台没报用量或不认识的模型返回 undefined */
export function grsaiCredits(model: string, raw: string): { input: number; output: number; credits?: number } | undefined {
  try {
    const usage = JSON.parse(raw)?.usage
    const input = Number(usage?.prompt_tokens ?? usage?.input_tokens)
    const output = Number(usage?.completion_tokens ?? usage?.output_tokens)
    if (!Number.isFinite(input) || !Number.isFinite(output)) return undefined
    const price = GRSAI_PRICE[model]
    return { input, output, ...(price ? { credits: Math.round((input * price[0] + output * price[1]) / 1e6) } : {}) }
  } catch {
    return undefined
  }
}

/** 记一笔账，查「钱花在哪」用。只记模型和用量，不记内容；记不上不影响干活 */
export function noteChatSpend(model: string, purpose: string, raw: string, images: number, platform = 'grsai') {
  const line = { model, purpose: purpose.slice(0, 60), images }
  // 别的平台不按 GRS.AI 的积分算，只记用量，价钱看单价表
  appendSpend(platform === 'grsai' ? { ...line, ...grsaiCredits(model, raw) } : { ...line, platform, ...chatTokens(raw) })
}

/** 各种返回格式里的用量；没报就空着，只记次数 */
function chatTokens(raw: string): { input?: number; output?: number; cached?: number } {
  try {
    const json = JSON.parse(raw)
    const usage = json?.usage ?? json?.usageMetadata
    const input = Number(usage?.prompt_tokens ?? usage?.input_tokens ?? usage?.promptTokenCount)
    const output = Number(usage?.completion_tokens ?? usage?.output_tokens ?? usage?.candidatesTokenCount)
    const cached = Number(usage?.prompt_tokens_details?.cached_tokens)
    return Number.isFinite(input) && Number.isFinite(output) ? { input, output, ...(cached > 0 ? { cached } : {}) } : {}
  } catch {
    return {}
  }
}

/** 云端换了备用模型时，返回头里写着实际是谁答的（services/cloud/src/chatFailover.ts） */
export function chatServedBy(res: Response, model: string, platform: string) {
  let raw = ''
  try { raw = decodeURIComponent(res.headers?.get?.('x-klipmill-chat-served-by') || '') } catch { /* 认不出就按原来的记 */ }
  const [servedPlatform, ...rest] = raw.split('|')
  return rest.length ? { platform: servedPlatform, model: rest.join('|') } : { platform, model }
}

/** 对话发给了哪个平台：看网址；认不出的写网址，好让人认得 */
export function chatPlatformOf(url: string) {
  if (/grsai/i.test(url)) return 'grsai'
  if (/\b5208\.ai|xibapi/i.test(url)) return 'xibapi'
  if (/gaorui/i.test(url)) return 'gaorui'
  if (/ai666/i.test(url)) return 'ai666'
  try { return new URL(url).hostname.slice(0, 60) } catch { return 'hub' }
}
