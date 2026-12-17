import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { OwnAiError, type OwnChatInput } from '../clone/ownAiRoute'

/**
 * 调用用户自己装好、自己登录的官方 Claude Code（claude -p），只在内部版自用。
 * 不读取、不保存登录信息；客户版不能带这个文件（见 docs/chatgpt-subscription-plan.md 第十节）。
 */
const TIMEOUT = 180_000
/** 关掉全部工具、插件和用户自己的设置；不用 --bare，它不支持套餐登录 */
const ARGS = [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--safe-mode',
  '--permission-mode', 'dontAsk', '--no-session-persistence', '--effort', 'low',
]

type Json = Record<string, any>
type Command = { file: string; args: string[] }
export type ClaudeAccount = { installed: boolean; loggedIn: boolean; plan: string }

function findClaude(): Command | null {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const npm = process.env.APPDATA ? [join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', name)] : []
  const dirs = String(process.env.PATH || '').split(delimiter).filter(Boolean)
  const file = [join(homedir(), '.local', 'bin', name), ...npm, ...dirs.map((dir) => join(dir, name))].find((item) => existsSync(item))
  return file ? { file, args: [] } : null
}

function run(file: string, args: string[], options: { cwd: string; stdin?: string; timeoutMs: number }) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    // 去掉 ANTHROPIC_API_KEY 等变量，否则会改成按 API 收费
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^CLAUDE_CONFIG_DIR$/i.test(key) || !/^(ANTHROPIC_|CLAUDE)/i.test(key)))
    const child = spawn(file, args, { cwd: options.cwd, env, windowsHide: true, stdio: 'pipe' })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr = (stderr + chunk).slice(-2000)))
    const timer = setTimeout(() => {
      child.kill()
      reject(new OwnAiError('timeout', `Claude ${Math.round(options.timeoutMs / 1000)} 秒没有完成`))
    }, options.timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new OwnAiError('unavailable', `Claude Code 启动失败：${error.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(options.stdin ?? '')
  })
}

function parseLines(text: string) {
  return text.split('\n').flatMap((line): Json[] => {
    try {
      return line.trim() ? [JSON.parse(line)] : []
    } catch {
      return []
    }
  })
}

/** 从输出里取答案；失败时按官方给的错误类型分类 */
export function parseClaudeOutput(stdout: string): { model: string; content: string } {
  const events = parseLines(stdout)
  const last = (type: string) => events.filter((item) => item.type === type).at(-1)
  const init = events.find((item) => item.type === 'system' && item.subtype === 'init')
  if (init?.tools?.length || init?.mcp_servers?.length) throw new OwnAiError('unsafe', 'Claude Code 带了不允许的工具，已停用')
  const result = last('result')
  const limit = last('rate_limit_event')?.rate_limit_info as Json | undefined
  const failed = events.filter((item) => item.type === 'assistant' && item.error).at(-1)
  const message = String(result?.result || 'Claude 没有返回结果').slice(0, 300)
  if (result?.stop_reason === 'refusal') throw new OwnAiError('refused', `Claude 拒绝了这次请求：${message}`)
  if (!result || result.is_error || result.subtype !== 'success' || failed) {
    const kind = String(failed?.error || '')
    if (limit?.status === 'rejected' || kind === 'billing_error') throw new OwnAiError('quota', message, limit?.resetsAt ? Number(limit.resetsAt) * 1000 : undefined)
    if (['authentication_failed', 'oauth_org_not_allowed', 'account_on_hold', 'verification_required'].includes(kind)) throw new OwnAiError('auth', message)
    if (['rate_limit', 'overloaded', 'server_error'].includes(kind)) throw new OwnAiError('busy', message)
    throw new OwnAiError(kind === 'max_output_tokens' ? 'empty' : 'unavailable', message)
  }
  const content = String(result.result || '').trim()
  if (!content || result.stop_reason === 'max_tokens') throw new OwnAiError('empty', 'Claude 返回了空的或不完整的内容')
  return { model: String(init?.model || 'Claude'), content }
}

export class ClaudeClient {
  constructor(private readonly options: { workDir: string; find?: () => Command | null }) {}

  private command() {
    return (this.options.find ?? findClaude)()
  }

  async account(): Promise<ClaudeAccount> {
    const command = this.command()
    if (!command) return { installed: false, loggedIn: false, plan: '' }
    await mkdir(this.options.workDir, { recursive: true })
    try {
      // 用户的设置文件里可能写了第三方接口和令牌，那样也会显示「已登录」。跳过它，只看套餐登录（和生成时一致）
      const { stdout } = await run(command.file, [...command.args, '--setting-sources', '', 'auth', 'status'], { cwd: this.options.workDir, timeoutMs: 20_000 })
      const raw = JSON.parse(stdout) as Json
      // 只认 Claude 套餐登录；Console 登录会按 API 收费，不算
      const loggedIn = raw.loggedIn === true && raw.authMethod === 'claude.ai'
      return { installed: true, loggedIn, plan: loggedIn ? String(raw.subscriptionType || '') : '' }
    } catch {
      return { installed: true, loggedIn: false, plan: '' }
    }
  }

  async chat(input: OwnChatInput, model: string) {
    const command = this.command()
    if (!command) throw new OwnAiError('auth', '没有找到 Claude Code')
    await mkdir(this.options.workDir, { recursive: true })
    const content: Json[] = [
      // 系统提示可能很长，Windows 命令行有长度限制，所以和正文一起从标准输入传
      ...(input.system ? [{ type: 'text', text: `<instructions>\n${input.system}\n</instructions>` }] : []),
      { type: 'text', text: input.prompt },
      ...input.images.flatMap((image) => [
        ...(image.label ? [{ type: 'text', text: image.label }] : []),
        { type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.base64 } },
      ]),
    ]
    const { stdout, stderr, code } = await run(
      command.file,
      [...command.args, ...ARGS, '--model', model, '--system-prompt', 'Follow the instructions in the message. Reply with the final answer only, in exactly the format requested.'],
      {
        cwd: this.options.workDir,
        timeoutMs: Math.min(TIMEOUT, input.timeoutMs || TIMEOUT),
        stdin: `${JSON.stringify({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' })}\n`,
      },
    )
    if (!stdout.trim()) throw new OwnAiError('unavailable', `Claude Code 没有输出（${code}）${stderr.slice(-200)}`)
    return parseClaudeOutput(stdout)
  }
}
