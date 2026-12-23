/**
 * 飞书通道：官方 SDK 长连接收消息和按钮，不需要公网地址。
 * 普通请求走 Electron 的 net.fetch（跟随系统代理）；长连接走 Node 套接字，代理由 proxyAgent 接上。
 */
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { readFile, stat } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { Agent, request as httpsRequest } from 'node:https'
import { BlockList, isIP, type Socket } from 'node:net'
import { basename, extname } from 'node:path'
import { connect as tlsConnect } from 'node:tls'
import sharp from 'sharp'
import { generateThumbnailJpg } from '../../media/thumbnail'
import type { Card, CardButton, Channel, ChannelHandlers, InboundClick, InboundText, Media } from '../types'
import { toFeishuCard, type CardImage } from './feishuCard'
import { prepareVideo, shrinkDeps, type ShrinkDeps } from './shrinkVideo'

export const IMAGE_MAX_BYTES = 10_000_000
const IMAGE_MAX_SIDE = 8000
const DOWNLOAD_MAX_BYTES = 30_000_000
/** 飞书 3 秒内要回；留点路上的时间 */
const ACK_MS = 2_300
const RETRY_DELAYS = [1_000, 2_000, 4_000]
/** 同一个人每秒最多 5 条 */
const SEND_GAP_MS = 250
const OFFLINE_WARN_MS = 30_000
const SLOW_RETRY_MS = 5 * 60_000

// ---- SDK 里用到的那一小部分 ----

type ApiResult = { code?: number; msg?: string; data?: Record<string, any> }
type Call = (payload: Record<string, any>) => Promise<any>
export type FeishuClient = {
  request(payload: Record<string, any>): Promise<any>
  im: { message: { create: Call; reply: Call; patch: Call }; file: { create: Call }; image: { create: Call } }
}
export type FeishuSdk = {
  Client: new (options: any) => FeishuClient
  WSClient: new (options: any) => { start(options: { eventDispatcher: any }): Promise<void>; close(options?: { force?: boolean }): void }
  EventDispatcher: new (options: any) => { register(handles: Record<string, (data: any) => Promise<unknown>>): any }
}

export type FeishuDeps = ShrinkDeps & {
  fetch: typeof fetch
  resolveProxy(url: string): Promise<string>
  thumbnail(input: { filePath: string; width: number; height: number }): Promise<string | null>
  lookup(host: string): Promise<{ address: string }[]>
  sleep(ms: number, signal?: AbortSignal): Promise<void>
}

export type FeishuOptions = {
  appId: string
  secret: string
  logger?: (message: string) => void
  /** 只给测试用 */
  sdk?: FeishuSdk
  deps?: Partial<FeishuDeps>
}

function electron(): typeof import('electron') | undefined {
  try {
    const loaded = require('electron') as typeof import('electron')
    return typeof loaded === 'object' && loaded.net ? loaded : undefined
  } catch {
    return undefined
  }
}

const defaultDeps: FeishuDeps = {
  ...shrinkDeps,
  fetch: ((url: string, init?: RequestInit) => {
    const net = electron()?.net
    return net ? net.fetch(url, init) : fetch(url, init)
  }) as typeof fetch,
  resolveProxy: async (url) => (await electron()?.session.defaultSession.resolveProxy(url)) || 'DIRECT',
  thumbnail: generateThumbnailJpg,
  lookup: (host) => lookup(host, { all: true }),
  sleep: (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('飞书连接已停止'))
    const stop = () => { clearTimeout(timer); reject(new Error('飞书连接已停止')) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve() }, ms)
    signal?.addEventListener('abort', stop, { once: true })
  }),
}

// ---- 错误：翻成店主看得懂的话 ----

export type FeishuTask = 'connect' | 'send' | 'update' | 'upload'
export class FeishuError extends Error {
  constructor(message: string, readonly code: number | undefined, readonly retryable = false) {
    super(message)
    this.name = 'FeishuError'
  }
}

const RETRY_CODES = new Set([99991400, 230020, 230049, 232096, 234044])
const BAD_TOKEN_CODES = new Set([99991661, 99991663, 99991664])
const BAD_LOGIN_CODES = new Set([10003, 10012, 10013, 10015, 99991543, 11209])
const PERMISSION: Record<FeishuTask, string> = {
  connect: '机器人相关权限',
  send: '「以应用的身份发消息」（im:message:send_as_bot）',
  update: '「以应用的身份发消息」（im:message:send_as_bot）',
  upload: '「获取与上传图片或文件资源」（im:resource）',
}

export function explainFeishuError(code: number, detail: string, task: FeishuTask): string {
  if (BAD_LOGIN_CODES.has(code) || (code === 10014 && /secret|app id/i.test(detail))) return 'App ID 或 App Secret 不对，请到飞书开放平台重新复制'
  if ([10014, 99991662, 99991673, 11207, 11210, 20009].includes(code)) return '飞书应用没启用或没发布，请到飞书开放平台发布新版本'
  if ([11205, 11240, 230006, 234007].includes(code)) return '飞书应用没开「机器人」能力，请到飞书开放平台添加，再发布新版本'
  if ([99991672, 99991679, 230027].includes(code)) return `飞书应用缺权限：${PERMISSION[task]}，请到飞书开放平台开通，再发布新版本`
  if (code === 99991403) return '飞书本月的接口次数用完了，要下个月或升级飞书版本才能再发'
  if ([99991400, 230020].includes(code)) return '飞书说发得太快了，稍后再试'
  if (code === 99991401) return '飞书应用开了 IP 白名单，没包含这台电脑，请到飞书开放平台关掉或加上'
  if ([230013, 230029, 230053, 11225].includes(code)) return '飞书说发不到你这里：请确认你在应用的可用范围内，也没停用这个机器人'
  if ([230002, 230034, 230035, 232009, 230038].includes(code)) return '飞书不让往这个聊天里发，请解绑后重新绑定'
  if ([230011, 230110, 230031].includes(code)) return '这条飞书消息已撤回、已删除或超过 14 天，改不了'
  if ([230022, 230028].includes(code)) return '飞书的内容检查没让这条消息通过，请到电脑上看'
  if ([230025, 234006].includes(code)) return '内容超过飞书的大小上限，请到电脑上看'
  if (code === 1000040350) return '这个飞书应用的长连接太多了，请关掉别的电脑上的连接'
  return `飞书返回错误 ${code}${detail ? `：${detail.slice(0, 200)}` : ''}`
}

// ---- 普通请求 ----

type HttpOptions = { url: string; method?: string; data?: any; params?: Record<string, any>; headers?: Record<string, any>; timeout?: number }

/** 给 SDK 用的请求器，代替它自带的 axios（axios 不跟随系统代理）。strict = 飞书返回错误码就抛错 */
export function createFeishuHttp(input: { fetch: typeof fetch; signal(): AbortSignal | undefined; strict: boolean }) {
  async function request(options: HttpOptions): Promise<any> {
    const url = new URL(options.url)
    for (const [key, value] of Object.entries(options.params || {})) {
      if (value !== undefined && value !== null) url.searchParams.append(key, String(value))
    }
    const headers: Record<string, string> = {}
    let multipart = false
    for (const [key, value] of Object.entries(options.headers || {})) {
      if (key.toLowerCase() !== 'content-type') headers[key] = String(value)
      else multipart = String(value).startsWith('multipart/')
    }
    const method = (options.method || 'GET').toUpperCase()
    let body: BodyInit | undefined
    if (multipart) {
      const form = new FormData()
      for (const [key, value] of Object.entries(options.data || {})) {
        if (Buffer.isBuffer(value)) form.append(key, new Blob([new Uint8Array(value)]), String(options.data.file_name || 'image'))
        else if (value !== undefined) form.append(key, String(value))
      }
      body = form
    } else if (method !== 'GET') {
      headers['Content-Type'] = 'application/json; charset=utf-8'
      body = JSON.stringify(options.data ?? {})
    }
    const signals = [AbortSignal.timeout(options.timeout || (multipart ? 5 * 60_000 : 20_000)), input.signal()].filter((item): item is AbortSignal => !!item)
    let status = 0
    let result: ApiResult | undefined
    try {
      const response = await input.fetch(url.toString(), { method, headers, body, signal: AbortSignal.any(signals) })
      status = response.status
      result = await response.json().catch(() => undefined) as ApiResult | undefined
    } catch {
      if (input.signal()?.aborted) throw new FeishuError('飞书连接已停止', undefined)
      throw new FeishuError('连不上飞书，请检查网络', undefined, true)
    }
    if (!result || typeof result !== 'object') throw new FeishuError(`飞书没有正常回应（${status}）`, undefined, status === 429 || status >= 500)
    if (input.strict && result.code) {
      throw new FeishuError(String(result.msg || ''), result.code, RETRY_CODES.has(result.code) || status === 429)
    }
    return result
  }
  return { request, post: (url: string, data?: any, options?: HttpOptions) => request({ ...options, url, data, method: 'POST' }) }
}

/** 长连接用：每次连都重新问系统代理，换了代理重连就跟上。只支持 HTTP 代理，SOCKS 会改成直连 */
export function createProxyAgent(resolveProxy: (url: string) => Promise<string>): Agent {
  const agent = new Agent({ keepAlive: false })
  const open = async (options: any): Promise<Socket> => {
    const host = String(options.host)
    const port = Number(options.port) || 443
    const secure = { host, port, servername: options.servername || host, ALPNProtocols: ['http/1.1'] }
    const first = (await resolveProxy(`https://${host}/`).catch(() => 'DIRECT')).split(';')[0].trim()
    const proxy = /^(PROXY|HTTPS)\s+(\[[^\]]+\]|[^:\s]+):(\d+)$/i.exec(first)
    if (!proxy) return tlsConnect(secure)
    const tunnel = await new Promise<Socket>((resolve, reject) => {
      const connect = proxy[1].toUpperCase() === 'HTTPS' ? httpsRequest : httpRequest
      const target = `${host}:${port}`
      const request = connect({ host: proxy[2].replace(/^\[|\]$/g, ''), port: Number(proxy[3]), method: 'CONNECT', path: target, headers: { Host: target }, agent: false, timeout: 15_000 })
      request.once('connect', (response, socket) => {
        if (response.statusCode === 200) return resolve(socket)
        socket.destroy()
        reject(new Error(`代理拒绝连接（${response.statusCode}）`))
      })
      request.once('timeout', () => request.destroy(new Error('代理没有回应')))
      request.once('error', reject)
      request.end()
    })
    return tlsConnect({ ...secure, socket: tunnel })
  }
  ;(agent as any).createConnection = (options: any, done: (error: Error | null, socket?: Socket) => void) => {
    open(options).then((socket) => done(null, socket), (error) => done(error))
  }
  return agent
}

// ---- 图片 ----

const blocked = new BlockList()
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(address, bits, 'ipv4')
for (const [address, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) blocked.addSubnet(address, bits, 'ipv6')

/** 内网、本机地址。198.18.x.x 不算：代理软件（Clash 等）会把所有外网域名都解析成它 */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return isPrivateAddress(mapped[1])
  const version = isIP(address)
  if (!version || /^::ffff:/i.test(address)) return true
  return blocked.check(address, version === 6 ? 'ipv6' : 'ipv4')
}

async function downloadImage(link: string, deps: FeishuDeps, signal: AbortSignal): Promise<Buffer> {
  let url: URL
  try { url = new URL(link) } catch { throw new Error('图片地址不对') }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('图片地址不是 https，不下载')
  const found = await deps.lookup(url.hostname.replace(/^\[|\]$/g, '')).catch(() => [])
  if (!found.length) throw new FeishuError('图片地址打不开', undefined, true)
  if (found.some(({ address }) => isPrivateAddress(address))) throw new Error('图片地址指向内网，不下载')
  let response: Response
  try {
    // 不跟跳转：跳过去的地址没核对过
    response = await deps.fetch(url.toString(), { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) })
  } catch {
    throw new FeishuError('图片下载失败', undefined, true)
  }
  if (!response.ok || !response.body) throw new FeishuError(`图片下载失败（${response.status}）`, undefined, response.status >= 500)
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > DOWNLOAD_MAX_BYTES) {
      await reader.cancel().catch(() => {})
      throw new Error('图片太大，不下载')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** 飞书收 10MB 以内的图；webp、超大的、少见格式都转成 jpg */
export async function readyImage(source: Buffer): Promise<Buffer> {
  const info = await sharp(source).metadata().catch(() => null)
  if (!info?.width || !info.height) throw new Error('图片打不开')
  const plain = ['jpeg', 'png', 'gif'].includes(String(info.format))
  if (plain && source.length <= IMAGE_MAX_BYTES && Math.max(info.width, info.height) <= IMAGE_MAX_SIDE) return source
  for (const [side, quality] of [[4096, 88], [2560, 82], [1600, 75]]) {
    const output = await sharp(source).rotate().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality }).toBuffer()
    if (output.length <= IMAGE_MAX_BYTES) return output
  }
  throw new Error('图片压不到 10MB 以内，请到电脑上看')
}

const OPS = new Set<string>(['approve', 'daily', 'reject', 'ack', 'confirm', 'cancel'])

export function readClick(data: any, chatTypes: Map<string, 'p2p' | 'group'>): InboundClick | null {
  const value = data?.action?.value as CardButton['value'] | undefined
  const chatId = String(data?.context?.open_chat_id || '')
  const click: InboundClick = {
    eventId: String(data?.event_id || ''),
    at: eventTime(data?.create_time),
    who: {
      openId: String(data?.operator?.open_id || ''),
      tenantKey: String(data?.operator?.tenant_key || data?.tenant_key || ''),
      chatId,
      // 按钮事件不带聊天类型。卡片只发进绑定的私聊、又关了转发，没见过的按私聊算；引擎还会核对 chatId
      chatType: chatTypes.get(chatId) || 'p2p',
    },
    messageId: String(data?.context?.open_message_id || ''),
    value: value as CardButton['value'],
  }
  const complete = click.eventId && click.who.openId && click.who.tenantKey && chatId && click.messageId
  return complete && value && typeof value === 'object' && typeof value.rowId === 'string' && OPS.has(value.op) ? click : null
}

/** 机器人自己发的返回 null；图片、语音这些 text 给空字符串 */
export function readText(data: any): InboundText | null {
  const { sender, message } = data || {}
  if (sender?.sender_type !== 'user' || !message?.message_id || !message.chat_id || !sender.sender_id?.open_id) return null
  let text = ''
  if (message.message_type === 'text') {
    try { text = String(JSON.parse(message.content)?.text ?? '') } catch { /* 当成空消息 */ }
    text = text.replace(/@_(user_\d+|all)\b/g, ' ').trim()
  }
  const replyTo = message.parent_id || message.root_id
  return {
    // 同一条消息可能推两次，event_id 会变，message_id 不会
    eventId: String(message.message_id),
    at: eventTime(message.create_time),
    who: {
      openId: String(sender.sender_id.open_id),
      tenantKey: String(sender.tenant_key || data.tenant_key || ''),
      chatId: String(message.chat_id),
      chatType: message.chat_type === 'p2p' ? 'p2p' : 'group',
    },
    messageId: String(message.message_id),
    ...(replyTo ? { replyTo: String(replyTo) } : {}),
    text,
  }
}

/** 按钮事件是微秒，消息是毫秒 */
function eventTime(value: unknown): number {
  const time = Number(value)
  if (!(time > 0)) return Date.now()
  return time > 1e14 ? Math.floor(time / 1000) : time
}

/** 飞书按 uuid 一小时内去重，最长 50 个字 */
const shortUuid = (uuid: string): string => (uuid.length <= 50 ? uuid : createHash('sha1').update(uuid).digest('hex'))

const fileMark = async (path: string): Promise<string> => {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile()) throw new Error('文件找不到了，没有发')
  return `${info.size}|${info.mtimeMs}`
}

type Run = {
  handlers: ChannelHandlers
  abort: AbortController
  client: FeishuClient
  tokens: Map<string, { value: unknown; until?: number }>
  ws?: { close(options?: { force?: boolean }): void }
  retry?: NodeJS.Timeout
  offline?: NodeJS.Timeout
}

export function createFeishuChannel(options: FeishuOptions): Channel {
  const appId = options.appId.trim()
  const secret = options.secret.trim()
  const deps: FeishuDeps = { ...defaultDeps, ...options.deps }
  const chatTypes = new Map<string, 'p2p' | 'group'>()
  const imageKeys = new Map<string, string>()
  let run: Run | undefined
  let nextSendAt = 0

  /** 密钥和令牌不进日志，也不进错误文字 */
  const scrub = (text: string): string => (secret ? text.split(secret).join('***') : text)
    .replace(/Bearer\s+\S+/gi, 'Bearer ***').replace(/\b[tua]-[\w.-]{16,}/g, '***').replace(/([?&](?:ticket|access_key|token)=)[^&\s]+/gi, '$1***')
  const log = (message: string) => options.logger?.(scrub(message))
  // SDK 的日志会带上请求内容，一律不要；要紧的事下面自己记
  const quiet = { error() {}, warn() {}, info() {}, debug() {}, trace() {} }

  const active = (): Run => {
    if (!run) throw new Error('飞书没有连接')
    return run
  }

  function plain(error: unknown, task: FeishuTask): FeishuError {
    if (error instanceof FeishuError) {
      return error.code === undefined ? error : new FeishuError(scrub(explainFeishuError(error.code, error.message, task)), error.code, error.retryable)
    }
    return new FeishuError(scrub(error instanceof Error ? error.message : String(error)), undefined)
  }

  /** 发得太快、断网：等一会儿再试。带 uuid，重试不会发重 */
  async function call<T>(task: FeishuTask, work: (client: FeishuClient) => Promise<T>): Promise<T> {
    const current = active()
    let freshToken = false
    for (let attempt = 0; ; attempt += 1) {
      try {
        if (task === 'send' || task === 'update') {
          const now = Date.now()
          const at = Math.max(now, nextSendAt)
          nextSendAt = at + SEND_GAP_MS
          if (at > now) await deps.sleep(at - now, current.abort.signal)
        }
        return await work(current.client)
      } catch (error) {
        if (error instanceof FeishuError && !freshToken && BAD_TOKEN_CODES.has(error.code ?? 0)) {
          freshToken = true
          current.tokens.clear()
          continue
        }
        const known = plain(error, task)
        if (!known.retryable || attempt >= RETRY_DELAYS.length || current.abort.signal.aborted) throw known
        await deps.sleep(RETRY_DELAYS[attempt], current.abort.signal)
      }
    }
  }

  // ---- 连接 ----

  function clearTimers(current: Run) {
    clearTimeout(current.retry)
    clearTimeout(current.offline)
  }

  function say(current: Run, state: 'connecting' | 'online' | 'error', error?: string) {
    if (run !== current) return
    clearTimeout(current.offline)
    if (state === 'connecting') {
      current.offline = setTimeout(() => say(current, 'error', '连不上飞书，还在自动重试，请检查网络'), OFFLINE_WARN_MS)
    }
    log(`[飞书] ${state}${error ? `：${error}` : ''}`)
    current.handlers.onState(state, error)
  }

  function later(current: Run, sdk: FeishuSdk, attempt: number, slow: boolean) {
    if (run !== current) return
    clearTimeout(current.retry)
    current.retry = setTimeout(() => void connect(current, sdk, attempt + 1), slow ? SLOW_RETRY_MS : Math.min(SLOW_RETRY_MS, 5_000 * 2 ** attempt))
  }

  /** 先用普通请求核对账号和机器人能力：长连接自己报不清楚这两种错 */
  async function connect(current: Run, sdk: FeishuSdk, attempt: number): Promise<void> {
    if (run !== current) return
    current.ws?.close({ force: true })
    current.ws = undefined
    try {
      const info = await call('connect', (client) => client.request({ method: 'GET', url: '/open-apis/bot/v3/info' }))
      if (!info?.bot?.open_id) throw new FeishuError('', 11205)
    } catch (error) {
      const known = plain(error, 'connect')
      say(current, 'error', known.message)
      const badLogin = known.code !== undefined && (BAD_LOGIN_CODES.has(known.code) || known.message.startsWith('App ID'))
      if (!badLogin) later(current, sdk, attempt, !known.retryable)
      return
    }
    if (run !== current) return
    const online = () => {
      say(current, 'online')
      void warnMissingScopes(current)
    }
    const ws = new sdk.WSClient({
      appId, appSecret: secret, autoReconnect: true, handshakeTimeoutMs: 20_000, wsConfig: { pingTimeout: 20 },
      logger: quiet, loggerLevel: 1,
      httpInstance: createFeishuHttp({ fetch: deps.fetch, signal: () => current.abort.signal, strict: false }),
      agent: createProxyAgent(deps.resolveProxy),
      onReady: online,
      onReconnected: online,
      onReconnecting: () => say(current, 'connecting'),
      onError: (error: Error) => {
        const code = Number(/code=(\d+)/.exec(error?.message || '')?.[1])
        say(current, 'error', code ? scrub(explainFeishuError(code, /msg=(.*)$/s.exec(error.message)?.[1] || '', 'connect')) : '飞书长连接断了，稍后自动重连')
        later(current, sdk, attempt, true)
      },
    })
    current.ws = ws
    const dispatcher = new sdk.EventDispatcher({ logger: quiet, loggerLevel: 1 })
    dispatcher.register({
      'card.action.trigger': (data) => onClick(current, data),
      'im.message.receive_v1': (data) => onText(current, data),
    })
    // 不等它：第一次连不上时 SDK 会一直在里面重试
    void Promise.resolve(ws.start({ eventDispatcher: dispatcher })).catch((error) => {
      say(current, 'error', plain(error, 'connect').message)
      later(current, sdk, attempt, false)
    })
  }

  /** 缺「收私聊消息」权限时飞书只是不推，不报错，所以主动查一下。查不到就算了 */
  async function warnMissingScopes(current: Run) {
    try {
      const result = await call('connect', (client) => client.request({ method: 'GET', url: '/open-apis/application/v6/scopes' }))
      const scopes = result?.data?.scopes
      if (!Array.isArray(scopes) || !scopes.length) return
      const granted = new Set(scopes.filter((scope: any) => scope.grant_status === 1).map((scope: any) => scope.scope_name))
      const missing = [
        !['im:message', 'im:message:send_as_bot', 'im:message:send'].some((name) => granted.has(name)) && 'im:message:send_as_bot（发消息）',
        !['im:resource', 'im:resource:upload'].some((name) => granted.has(name)) && 'im:resource（传图片和视频）',
        !['im:message.p2p_msg:readonly', 'im:message.p2p_msg'].some((name) => granted.has(name)) && 'im:message.p2p_msg:readonly（收你发的消息）',
      ].filter(Boolean)
      if (missing.length) say(current, 'online', `已连上，但飞书应用缺权限：${missing.join('、')}，请开通后发布新版本`)
    } catch { /* 只是提醒，查不到不影响用 */ }
  }

  // ---- 收 ----

  async function onClick(current: Run, data: any): Promise<unknown> {
    const reply = (content: string, type: string) => ({ toast: { type, content } })
    if (run !== current) return reply('电脑上的飞书连接已停止，没有办', 'warning')
    const click = readClick(data, chatTypes)
    if (!click) return reply('这个按钮认不出来，请到电脑上办', 'error')
    let timer: NodeJS.Timeout | undefined
    try {
      const work = current.handlers.onClick(click)
      const slow = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ACK_MS) })
      const answer = await Promise.race([work, slow])
      if (answer) return reply(answer.toast, answer.tone)
      work.catch((error) => log(`[飞书] 处理按钮出错：${error instanceof Error ? error.message : error}`))
      return reply('收到，还在登记，结果看卡片', 'info')
    } catch (error) {
      log(`[飞书] 处理按钮出错：${error instanceof Error ? error.message : error}`)
      return reply('没登记成功，请再点一次', 'error')
    } finally {
      clearTimeout(timer)
    }
  }

  async function onText(current: Run, data: any): Promise<void> {
    if (run !== current) return
    const event = readText(data)
    if (!event) return
    chatTypes.set(event.who.chatId, event.who.chatType)
    // 不等处理完：超过 3 秒飞书会重推
    void Promise.resolve().then(() => current.handlers.onText(event))
      .catch((error) => log(`[飞书] 处理消息出错：${error instanceof Error ? error.message : error}`))
  }

  // ---- 发 ----

  async function uploadImage(buffer: Buffer): Promise<string> {
    const image = await readyImage(buffer)
    const result = await call('upload', (client) => client.im.image.create({ data: { image_type: 'message', image } }))
    if (!result?.image_key) throw new Error('飞书没有返回图片编号')
    return String(result.image_key)
  }

  async function imageKey(media: Media): Promise<string> {
    if (media.type !== 'image') throw new Error('卡片里只能放图片')
    const path = 'path' in media ? media.path : undefined
    const mark = path === undefined ? '' : await fileMark(path)
    const cacheKey = 'url' in media ? media.url : `${path}|${mark}`
    const known = imageKeys.get(cacheKey)
    if (known) return known
    const key = await uploadImage('url' in media ? await downloadImage(media.url, deps, active().abort.signal) : await readFile(media.path))
    if (path !== undefined && await fileMark(path) !== mark) throw new Error('发送途中图片变了，没有发')
    imageKeys.set(cacheKey, key)
    if (imageKeys.size > 500) imageKeys.delete(imageKeys.keys().next().value as string)
    return key
  }

  async function cardContent(card: Card): Promise<string> {
    const images: CardImage[] = []
    for (const media of card.images) {
      try {
        images.push({ key: await imageKey(media) })
      } catch (error) {
        // 断网、限流让外面整张重试；图本身坏了就在卡上写明，别让整条提醒发不出去
        if (error instanceof FeishuError && (error.retryable || error.code !== undefined)) throw error
        log(`[飞书] 卡片图没发出来：${error instanceof Error ? error.message : error}`)
        images.push({})
      }
    }
    return toFeishuCard(card, images)
  }

  async function send(chatId: string, type: string, content: string, uuid: string, replyTo?: string): Promise<{ messageId: string }> {
    const data = { msg_type: type, content, uuid: shortUuid(uuid) }
    const result: ApiResult = await call('send', ({ im }) => (replyTo
      // 普通引用回复；收进话题里的话，确认卡要点进去才看得到
      ? im.message.reply({ path: { message_id: replyTo }, data: { ...data, reply_in_thread: false } })
      : im.message.create({ params: { receive_id_type: 'chat_id' }, data: { ...data, receive_id: chatId } })))
    const messageId = result?.data?.message_id
    if (!messageId) throw new Error('飞书没有返回消息编号，不确定发没发到')
    return { messageId: String(messageId) }
  }

  async function sendVideo(chatId: string, source: string, uuid: string) {
    const signal = active().abort.signal
    const mark = await fileMark(source)
    const video = await prepareVideo(source, deps, signal)
    try {
      // 封面只是好看，没有也照发
      const cover = await deps.thumbnail({ filePath: video.path, width: 720, height: 1280 })
        .then(async (path) => (path ? await uploadImage(await readFile(path)) : undefined))
        .catch((error) => { log(`[飞书] 视频封面没做成：${error instanceof Error ? error.message : error}`); return undefined })
      const file = await readFile(video.path)
      const uploaded = await call('upload', (client) => client.im.file.create({
        data: { file_type: 'mp4', file_name: `${basename(source, extname(source))}.mp4`, ...(video.durationMs ? { duration: video.durationMs } : {}), file },
      }))
      if (!uploaded?.file_key) throw new Error('飞书没有返回视频编号')
      // 传的过程中原片被换掉的话，手机上看的就不是要批的那条
      if (await fileMark(source) !== mark) throw new Error('发送途中视频变了，没有发')
      return await send(chatId, 'media', JSON.stringify({ file_key: uploaded.file_key, ...(cover ? { image_key: cover } : {}) }), uuid)
    } finally {
      await video.cleanup()
    }
  }

  async function stop() {
    const current = run
    run = undefined
    if (!current) return
    clearTimers(current)
    current.abort.abort()
    current.ws?.close({ force: true })
    current.tokens.clear()
  }

  return {
    async start(handlers) {
      await stop()
      // SDK 遇到格式不对的 App ID 只写日志、不报错，所以这里先查
      if (!/^cli_[0-9a-f]{16}$/i.test(appId)) return handlers.onState('error', 'App ID 不对，应该是 cli_ 开头加 16 位字母数字，请到飞书开放平台重新复制')
      if (!secret) return handlers.onState('error', '还没填 App Secret')
      const abort = new AbortController()
      const tokens: Run['tokens'] = new Map()
      const current: Run = { handlers, abort, tokens, client: undefined as unknown as FeishuClient }
      run = current
      say(current, 'connecting')
      let sdk: FeishuSdk
      try {
        sdk = options.sdk ?? (await import('@larksuiteoapi/node-sdk')) as unknown as FeishuSdk
        if (run !== current) return
        current.client = new sdk.Client({
          appId, appSecret: secret, logger: quiet, loggerLevel: 1,
          httpInstance: createFeishuHttp({ fetch: deps.fetch, signal: () => abort.signal, strict: true }),
          // SDK 默认的令牌缓存全局共用，换了密钥还会用旧令牌，所以每次连接各用各的
          cache: {
            get: async (key: unknown) => {
              const hit = tokens.get(String(key))
              return hit && (!hit.until || hit.until > Date.now()) ? hit.value : undefined
            },
            set: async (key: unknown, value: unknown, until?: number) => { tokens.set(String(key), { value, until }); return true },
          },
        })
      } catch (error) {
        return say(current, 'error', `飞书组件加载失败：${plain(error, 'connect').message}`)
      }
      await connect(current, sdk, 0)
    },
    stop,
    async sendCard(chatId, card, uuid, replyTo) {
      return await send(chatId, 'interactive', await cardContent(card), uuid, replyTo)
    },
    async updateCard(messageId, card) {
      const content = await cardContent(card)
      await call('update', (client) => client.im.message.patch({ path: { message_id: messageId }, data: { content } }))
    },
    async sendText(chatId, text, uuid, replyTo) {
      // 文字消息认 <at> 标签，外人写的内容不能借它 @人
      return await send(chatId, 'text', JSON.stringify({ text: text.replace(/</g, '＜').replace(/>/g, '＞') }), uuid, replyTo)
    },
    async sendMedia(chatId, media, uuid) {
      if (media.type === 'video') return await sendVideo(chatId, media.path, uuid)
      return await send(chatId, 'image', JSON.stringify({ image_key: await imageKey(media) }), uuid)
    },
  }
}
