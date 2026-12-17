import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative } from 'node:path'
import type { OwnAiWindow } from '../../../shared/ownAi'
import { OwnAiError, type OwnChatInput, type OwnImageInput } from '../clone/ownAiRoute'

/**
 * 和官方 `codex app-server` 说话（每行一个 JSON）。
 *
 * 安全：Codex 本来能执行命令、读文件，而我们会传入抓来的标题、评论。所以
 *  1. 用软件自己的 CODEX_HOME：用户自己的 Codex 里可能装了能跑代码的插件（实测 node_repl 就能绕过下面的开关）；
 *  2. 启动时关掉命令、看本地文件、插件、联网等工具，只留出图，再加只读沙箱；
 *  3. 启动后确认没有任何外部工具（MCP），有就不用；
 *  4. 运行中一旦出现对话、出图以外的动作，立刻停掉并停用，等用户处理。
 */
const DISABLED = [
  'shell_tool', 'unified_exec', 'unified_exec_tty', 'shell_snapshot', 'view_image', 'apps', 'plugins', 'remote_plugin', 'plugin_sharing', 'hooks',
  'multi_agent', 'goals', 'memories', 'tool_suggest', 'sleep_tool', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'computer_use',
  'in_app_browser', 'in_app_local_automation', 'skill_mcp_dependency_install', 'workspace_dependencies', 'pets', 'pets_creation', 'auth_elicitation',
  'tool_call_mcp_elicitation', 'daemon_auto_start', 'daemon_updates', 'model_catalog_lookup',
]
export const CODEX_ARGS = [
  'app-server',
  '--strict-config',
  ...DISABLED.flatMap((name) => ['--disable', name]),
  '--enable', 'image_generation',
  '-c', 'web_search="disabled"',
  '-c', 'project_doc_max_bytes=0',
]
const SAFE_ITEMS = new Set(['userMessage', 'agentMessage', 'reasoning', 'imageGeneration', 'contextCompaction'])
const REFUSED = new Set(['cyberPolicy', 'bioPolicy', 'misalignmentPolicyViolation'])
const REFUSAL_TEXT = /content polic|safety (system|polic)|violat\w* (our|the|openai)|not allowed by our|内容政策|安全政策|违反.{0,8}(政策|规定)/i

const CHAT_TIMEOUT = 180_000
const IMAGE_TIMEOUT = 180_000

type Json = Record<string, any>
export type CodexAccount = { loggedIn: boolean; plan: string }
export type CodexLimits = { primary: OwnAiWindow | null; weekly: OwnAiWindow | null; exhausted: boolean; until?: number }
type Turn = { texts: string[]; image: Json | null; turnId?: string; finish: (error?: OwnAiError) => void }

const seconds = (value: unknown) => (Number(value) > 0 ? Number(value) * 1000 : undefined)
const windowOf = (raw: Json | null | undefined): OwnAiWindow | null =>
  raw ? { usedPercent: Math.round(Number(raw.usedPercent) || 0), resetsAt: seconds(raw.resetsAt) } : null

export function parseLimits(raw: Json): CodexLimits {
  const bucket = raw?.rateLimitsByLimitId?.codex ?? raw?.rateLimits ?? {}
  const primary = windowOf(bucket.primary)
  const weekly = windowOf(bucket.secondary)
  // 到 100% 就停：再用会扣用户另外买的 credits
  const full = [primary, weekly].filter((item): item is OwnAiWindow => Boolean(item && item.usedPercent >= 100))
  const exhausted = raw?.ordinaryUsageAllowed === false || Boolean(bucket.rateLimitReachedType) || full.length > 0
  const resets = full.map((item) => item.resetsAt ?? 0).filter(Boolean)
  return { primary, weekly, exhausted, until: exhausted && resets.length ? Math.max(...resets) : undefined }
}

export function classifyTurnError(error: Json | null | undefined): OwnAiError {
  const message = String(error?.message || 'ChatGPT 没有返回结果')
  const info = error?.codexErrorInfo
  const code = typeof info === 'string' ? info : info && typeof info === 'object' ? String(Object.keys(info)[0] || '') : ''
  if (REFUSED.has(code)) return new OwnAiError('refused', `ChatGPT 认为内容不合规，没有生成：${message}`)
  if (code === 'usageLimitExceeded') return new OwnAiError('quota', message)
  // 登录失效有时报成连接错误，只在文字里带 401
  if (code === 'unauthorized' || /\b401 Unauthorized\b/i.test(message)) return new OwnAiError('auth', message)
  if (/^(rateLimitExceeded|serverOverloaded|internalServerError|httpConnectionFailed|responseStream|responseTooManyFailedAttempts|policyCapacityUnavailable)/.test(code)) return new OwnAiError('busy', message)
  return new OwnAiError('unavailable', message)
}

export class CodexClient {
  private child: ChildProcessWithoutNullStreams | null = null
  private starting: Promise<void> | null = null
  private nextId = 0
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>()
  private turns = new Map<string, Turn>()
  private logins = new Map<string, (result: { success: boolean; error?: string }) => void>()
  private limitsCache: { at: number; value: CodexLimits } | null = null

  constructor(
    private readonly options: {
      /** 启动哪个程序；测试里换成假的 */
      command: () => { file: string; args: string[] }
      home: string
      workDir: string
      version: string
    },
  ) {}

  private async start() {
    if (!this.starting && this.child) return
    this.starting ??= this.launch().finally(() => (this.starting = null))
    await this.starting
  }

  private async launch() {
    await mkdir(this.options.home, { recursive: true })
    await mkdir(this.options.workDir, { recursive: true })
    const { file, args } = this.options.command()
    // 去掉 API Key 等变量：有它们就会改成按 API 收费，或指到别处
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(OPENAI_|CODEX_)/i.test(key)))
    const child = spawn(file, args, { cwd: this.options.workDir, env: { ...env, CODEX_HOME: this.options.home }, windowsHide: true, stdio: 'pipe' })
    this.child = child
    let buffer = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) this.receive(line)
    })
    child.stderr.on('data', (chunk) => (stderr = (stderr + String(chunk)).slice(-2000)))
    child.stdin.on('error', () => undefined)
    child.on('error', (error) => this.gone(child, error.message))
    child.on('exit', (code) => this.gone(child, `${code ?? ''} ${stderr.slice(-300)}`))
    try {
      await this.call('initialize', { clientInfo: { name: 'klipmill', title: 'KLIPMILL', version: this.options.version }, capabilities: { experimentalApi: true } })
      this.send({ method: 'initialized' })
      const servers = (await this.call('mcpServerStatus/list', {})) as Json
      const names = (servers?.data ?? []).map((item: Json) => String(item.name))
      if (names.length) throw new OwnAiError('unsafe', `检测到外部工具（${names.join('、')}），为安全起见没有使用 ChatGPT 订阅`)
    } catch (error) {
      this.stop()
      throw error
    }
  }

  private gone(child: ChildProcessWithoutNullStreams, reason: string) {
    // 停掉后又启动了新的：旧进程的退出不影响新的
    if (this.child !== child) return
    this.child = null
    this.failAll(new OwnAiError('unavailable', `ChatGPT 组件已退出：${reason}`))
  }

  private failAll(error: OwnAiError) {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer)
      item.reject(error)
    }
    this.pending.clear()
    for (const turn of [...this.turns.values()]) turn.finish(error)
    for (const done of this.logins.values()) done({ success: false, error: error.message })
    this.logins.clear()
  }

  stop() {
    const child = this.child
    if (!child) return
    this.child = null
    child.kill()
    this.failAll(new OwnAiError('unavailable', 'ChatGPT 组件已停止'))
  }

  private send(message: Json) {
    this.child?.stdin.write(`${JSON.stringify(message)}\n`)
  }

  private call(method: string, params?: Json, timeoutMs = 30_000): Promise<any> {
    if (!this.child) return Promise.reject(new OwnAiError('unavailable', 'ChatGPT 组件没有运行'))
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new OwnAiError('timeout', `ChatGPT 组件没有响应（${method}）`))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      this.send({ id, method, params })
    })
  }

  private receive(line: string) {
    let message: Json
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    const params = message.params ?? {}
    if (message.id !== undefined && message.method) {
      // 它来要权限（执行命令、改文件……）：一律拒绝
      this.send({ id: message.id, error: { code: -32601, message: 'not allowed' } })
      this.violation(params.threadId, message.method)
      return
    }
    if (message.id !== undefined) {
      const item = this.pending.get(message.id)
      if (!item) return
      this.pending.delete(message.id)
      clearTimeout(item.timer)
      if (!message.error) return item.resolve(message.result)
      const text = String(message.error.message || 'ChatGPT 组件出错')
      item.reject(new OwnAiError(/\bauth|log ?in|unauthorized|\b401\b/i.test(text) ? 'auth' : 'unavailable', text))
      return
    }
    if (message.method === 'account/login/completed') {
      const done = this.logins.get(String(params.loginId))
      this.logins.delete(String(params.loginId))
      done?.({ success: Boolean(params.success), error: params.error || undefined })
      return
    }
    const turn = this.turns.get(String(params.threadId))
    if (!turn) return
    if (message.method === 'item/started' || message.method === 'item/completed') {
      const item = params.item ?? {}
      if (!SAFE_ITEMS.has(item.type)) return this.violation(params.threadId, String(item.type))
      if (message.method === 'item/completed') {
        if (item.type === 'agentMessage') turn.texts.push(String(item.text || ''))
        if (item.type === 'imageGeneration') turn.image = item
      }
    } else if (message.method === 'turn/completed') {
      turn.finish(params.turn?.status === 'completed' ? undefined : classifyTurnError(params.turn?.error))
    }
  }

  private violation(threadId: unknown, what: string) {
    const error = new OwnAiError('unsafe', `ChatGPT 试图使用不允许的功能（${what}），已停用`)
    const turn = this.turns.get(String(threadId))
    for (const item of turn ? [turn] : [...this.turns.values()]) item.finish(error)
    this.stop()
  }

  private async runTurn(baseInstructions: string, input: Json[], timeoutMs: number) {
    await this.start()
    const started = await this.call('thread/start', { ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never', cwd: this.options.workDir, baseInstructions })
    const threadId = String(started.thread.id)
    const turn: Turn = { texts: [], image: null, finish: () => undefined }
    const finished = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        // 先取消那边，再走平台，防止出两份
        if (turn.turnId) void this.call('turn/interrupt', { threadId, turnId: turn.turnId }, 5_000).catch(() => undefined)
        turn.finish(new OwnAiError('timeout', `ChatGPT ${Math.round(timeoutMs / 1000)} 秒没有完成`))
      }, timeoutMs)
      turn.finish = (error) => {
        clearTimeout(timer)
        this.turns.delete(threadId)
        if (error) reject(error)
        else resolve()
      }
    })
    this.turns.set(threadId, turn)
    this.call('turn/start', { threadId, input, effort: 'low' }).then(
      (response) => (turn.turnId = String(response.turn.id)),
      (error) => turn.finish(error as OwnAiError),
    )
    await finished
    return turn
  }

  async chat(input: OwnChatInput) {
    const text = (value: string) => ({ type: 'text', text: value, text_elements: [] })
    const turn = await this.runTurn(
      ['Reply with the final answer only, in exactly the format requested. Do not use any tool. Do not describe your process.', input.system].filter(Boolean).join('\n\n'),
      [
        text(input.prompt),
        ...input.images.flatMap((image) => [...(image.label ? [text(image.label)] : []), { type: 'image', url: `data:${image.mimeType};base64,${image.base64}` }]),
      ],
      Math.min(CHAT_TIMEOUT, input.timeoutMs || CHAT_TIMEOUT),
    )
    const content = (turn.texts.at(-1) || '').trim()
    if (!content) throw new OwnAiError('empty', 'ChatGPT 返回了空内容')
    return { model: 'ChatGPT', content }
  }

  async image(input: OwnImageInput) {
    const negative = String(input.negativePrompt || '').trim()
    const prompt = [
      `Call the image generation tool exactly once to create ONE image${input.imagePaths.length ? ', using the attached images as references in the order given' : ''}. Do not call any other tool. Pass the prompt below unchanged.`,
      `Aspect ratio: ${input.aspectRatio}.`,
      `PROMPT:\n${input.prompt}`,
      negative ? `Avoid: ${negative}` : '',
    ].filter(Boolean).join('\n\n')
    const turn = await this.runTurn(
      'You are an image generation relay. Your only job is to call the image generation tool once.',
      [{ type: 'text', text: prompt, text_elements: [] }, ...input.imagePaths.map((path) => ({ type: 'localImage', path }))],
      IMAGE_TIMEOUT,
    )
    const item = turn.image
    if (item?.savedPath) {
      const dir = dirname(String(item.savedPath))
      const inside = relative(join(this.options.home, 'generated_images'), dir)
      // 图片内容已经拿到，组件自己存的那份删掉
      if (inside && !inside.startsWith('..') && !isAbsolute(inside)) void rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
    if (item?.failure?.type === 'usageLimitExceeded') throw new OwnAiError('quota', 'ChatGPT 出图额度用完了', seconds(item.failure.resetsAt))
    const data = item?.result ? Buffer.from(String(item.result), 'base64') : null
    if (!data?.length) {
      const said = turn.texts.join('\n').slice(0, 200)
      if (REFUSAL_TEXT.test(said)) throw new OwnAiError('refused', `ChatGPT 认为内容不合规，没有出图：${said}`)
      throw new OwnAiError('empty', `ChatGPT 没有返回图片：${said}`)
    }
    return { model: 'ChatGPT', data }
  }

  async account(): Promise<CodexAccount> {
    await this.start()
    const raw = (await this.call('account/read', { refreshToken: false })) as Json
    const loggedIn = raw?.account?.type === 'chatgpt'
    return { loggedIn, plan: loggedIn ? String(raw.account.planType || '') : '' }
  }

  async limits(maxAgeMs = 0): Promise<CodexLimits> {
    // 缓存里是「用完了」就重新查：可能已经恢复
    if (this.limitsCache && !this.limitsCache.value.exhausted && Date.now() - this.limitsCache.at < maxAgeMs) return this.limitsCache.value
    await this.start()
    const value = parseLimits(await this.call('account/rateLimits/read'))
    this.limitsCache = { at: Date.now(), value }
    return value
  }

  async login() {
    await this.start()
    const raw = (await this.call('account/login/start', { type: 'chatgpt' })) as Json
    const id = String(raw.loginId)
    const done = new Promise<{ success: boolean; error?: string }>((resolve) => this.logins.set(id, resolve))
    return { id, url: String(raw.authUrl), done }
  }

  async cancelLogin(id: string) {
    this.logins.get(id)?.({ success: false })
    this.logins.delete(id)
    await this.call('account/login/cancel', { loginId: id }).catch(() => undefined)
  }

  async logout() {
    await this.start()
    await this.call('account/logout')
    this.limitsCache = null
  }
}
