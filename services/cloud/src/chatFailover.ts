import type { ManagedPlatformKey, ManagedSoftwareSettings } from '../../../src/shared/cloud/managedSettings'

/**
 * 「脚本分析 / 对话」的备用模型：首选平台没答成，就把同一个请求换成后台设的备用平台 + 模型再发一次。
 * 做在服务器上，电脑端、网页、手机、服务器引擎都经过这里，旧版软件也有效。
 *
 * - 只管 OpenAI 格式的 /v1/chat/completions；带声音、视频的请求不换（别的模型听不了，会编内容）。
 * - 请求本身有问题（400 且不是平台的事）不换，换了也一样失败。
 * - 首选连着失败 2 次，或让人等到放弃：接下来 3 分钟先用备用，免得每次都白等。
 */

const DEFAULT_BASE_URL: Partial<Record<ManagedPlatformKey, string>> = { grsai: 'https://grsaiapi.com' }
/** 一个平台最多等多久 */
const ATTEMPT_TIMEOUT_MS = 100_000
/** 等了这么久才断开，算平台卡住，不是用户自己取消 */
const STALL_MS = 40_000
const FAILS_BEFORE_SKIP = 2
const SKIP_MS = 3 * 60_000
/** 这次是备用模型答的：告诉电脑端，记账记对模型和平台 */
export const CHAT_SERVED_BY_HEADER = 'x-klipmill-chat-served-by'

export type ChatTarget = { platform: ManagedPlatformKey; model: string }
export type ChatServed = ChatTarget & { response: Response; usedBackup: boolean }

export function chatPlatformAccess(settings: ManagedSoftwareSettings, platform: ManagedPlatformKey) {
  const entry = settings.platforms[platform]
  const baseUrl = String(entry?.baseUrl || DEFAULT_BASE_URL[platform] || '').replace(/\/+$/, '')
  return entry?.apiKey && baseUrl ? { baseUrl, apiKey: entry.apiKey } : null
}

/** 平台自己的问题（维护、下架、没额度、没通道），不是请求写错 */
const PLATFORM_FAULT = /维护|下架|模型不存在|无可用渠道|余额|额度|欠费|积分不足|maintenance|no available channel|channel not found|model[_\s-]*not[_\s-]*found|does not exist|not supported|unsupported model|insufficient|quota|balance|saturated|overloaded|rate[\s_-]*limit|input json is empty/i

/** 没答成的原因；答成了返回空串 */
export function chatFailure(status: number, text: string): string {
  const brief = text.replace(/\s+/g, ' ').trim().slice(0, 160)
  if (status < 200 || status >= 300) {
    if ((status === 400 || status === 413 || status === 422) && !PLATFORM_FAULT.test(text)) return ''
    return `HTTP ${status} ${brief}`
  }
  if (/^\s*data:/.test(text)) return ''
  let json: any
  try {
    json = JSON.parse(text)
  } catch {
    return `返回的不是对话结果 ${brief}`
  }
  const choice = json?.choices?.[0]
  const content = choice?.message?.content ?? choice?.text
  const said = Array.isArray(content) ? content.some((part) => String(part?.text ?? '').trim()) : String(content ?? '').trim()
  if (said || choice?.message?.tool_calls?.length || choice?.finish_reason === 'content_filter') return ''
  return `没有返回内容 ${brief}`
}

/** 能换平台重发的请求体；看不懂或带声音、视频的返回 null */
function switchableBody(body: string): Record<string, unknown> | null {
  let json: any
  try {
    json = JSON.parse(body)
  } catch {
    return null
  }
  if (!json || !Array.isArray(json.messages)) return null
  for (const message of json.messages) {
    if (!Array.isArray(message?.content)) continue
    for (const part of message.content) {
      if (part?.type !== 'text' && part?.type !== 'image_url') return null
      if (/^data:(audio|video)\//i.test(String(part?.image_url?.url ?? ''))) return null
    }
  }
  return json
}

export function createChatFailover(deps: { readManagedSettings: () => ManagedSoftwareSettings; fetchImpl?: typeof fetch; now?: () => number }) {
  const doFetch = deps.fetchImpl ?? fetch
  const now = deps.now ?? Date.now
  const health = new Map<string, { fails: number; skipUntil: number }>()
  const keyOf = (target: ChatTarget) => `${target.platform}|${target.model}`

  function noteFailure(target: ChatTarget, stalled = false) {
    const row = health.get(keyOf(target)) ?? { fails: 0, skipUntil: 0 }
    row.fails += 1
    if (stalled || row.fails >= FAILS_BEFORE_SKIP) row.skipUntil = now() + SKIP_MS
    // 模型名来自请求，别让它无限长大
    if (health.size > 200) health.clear()
    health.set(keyOf(target), row)
  }

  /** 这个请求能用的备用；没设、没填 Key、和首选一样、请求不能换，都返回 null */
  function backupFor(primary: ChatTarget, body: string) {
    const settings = deps.readManagedSettings()
    const backup = settings.capabilities.chat.backup
    if (!backup?.model || (backup.platform === primary.platform && backup.model === primary.model)) return null
    const access = chatPlatformAccess(settings, backup.platform)
    const json = access && switchableBody(body)
    if (!access || !json) return null
    const target: ChatTarget = { platform: backup.platform, model: backup.model }
    const send = (signal: AbortSignal) =>
      doFetch(`${access.baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: /^bearer\s+/i.test(access.apiKey) ? access.apiKey : `Bearer ${access.apiKey}`,
          'x-api-key': access.apiKey,
        },
        body: JSON.stringify({ ...json, model: backup.model }),
        signal,
      })
    return { target, send }
  }

  /** 发一次并看答成没有。流式的只看状态码，内容原样往下传 */
  async function attempt(target: ChatTarget, usedBackup: boolean, send: (signal: AbortSignal) => Promise<Response>, outer: AbortSignal | undefined, timeoutMs: number) {
    const startedAt = now()
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(new Error(`${Math.round(timeoutMs / 1000)} 秒没有答复`)), timeoutMs)
    try {
      const res = await send(outer ? AbortSignal.any([outer, timeout.signal]) : timeout.signal)
      if (res.ok && /text\/event-stream/i.test(res.headers.get('content-type') || '')) {
        health.delete(keyOf(target))
        return { response: res, failure: '' }
      }
      const bytes = Buffer.from(await res.arrayBuffer())
      const text = bytes.toString('utf8')
      // 备用报任何错都不算答成：可能只是它不认这个请求，别把它的报错当成结果
      const failure = chatFailure(res.status, text) || (usedBackup && !res.ok ? `HTTP ${res.status} ${text.slice(0, 160)}` : '')
      if (failure) noteFailure(target)
      else if (res.ok) health.delete(keyOf(target))
      return { response: new Response(bytes.length ? new Uint8Array(bytes) : null, { status: res.status, headers: res.headers }), failure }
    } catch (error) {
      if (outer?.aborted) {
        if (now() - startedAt >= STALL_MS) noteFailure(target, true)
        throw error
      }
      const stalled = timeout.signal.aborted
      noteFailure(target, stalled)
      const cause = stalled ? timeout.signal.reason : error
      return { error: cause, failure: `连接失败：${(cause as Error)?.message ?? cause}` }
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 先首选、再备用（首选刚连着失败就反过来）。两个都没答成，给回首选的结果，报错说的是首选的原因。
   * 没有可用的备用时返回 null，调用的地方照原来的方式发。
   */
  async function send(input: { primary: ChatTarget; body: string; sendPrimary: (signal: AbortSignal) => Promise<Response>; signal?: AbortSignal; timeoutMs?: number }): Promise<ChatServed | null> {
    const backup = backupFor(input.primary, input.body)
    if (!backup) return null
    const routes = [
      { target: input.primary, send: input.sendPrimary, usedBackup: false },
      { ...backup, usedBackup: true },
    ]
    if ((health.get(keyOf(input.primary))?.skipUntil ?? 0) > now()) routes.reverse()
    const failed: Array<{ usedBackup: boolean; target: ChatTarget; response?: Response; error?: unknown }> = []
    for (const route of routes) {
      const result = await attempt(route.target, route.usedBackup, route.send, input.signal, input.timeoutMs ?? ATTEMPT_TIMEOUT_MS)
      if (!result.failure && result.response) return { ...route.target, response: result.response, usedBackup: route.usedBackup }
      console.warn(`[chat-failover] ${route.usedBackup ? '备用' : '首选'} ${keyOf(route.target)} 没答成：${result.failure.slice(0, 200)}`)
      failed.push({ usedBackup: route.usedBackup, target: route.target, response: result.response, error: result.error })
    }
    const last = failed.find((item) => !item.usedBackup)!
    if (last.response) return { ...last.target, response: last.response, usedBackup: false }
    throw last.error
  }

  return { send }
}
