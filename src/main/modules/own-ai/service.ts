import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { OWN_CLAUDE_DEFAULT_LIMIT, OWN_CLAUDE_MODELS, type OwnAiClaudePatch, type OwnAiCounts, type OwnAiStatus } from '../../../shared/ownAi'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { OwnAiError, setOwnAiRoute } from '../clone/ownAiRoute'
import { ClaudeClient, type ClaudeAccount } from './claude'
import { CODEX_ARGS, CodexClient, type CodexAccount, type CodexLimits } from './codex'
import { codexExePath, codexSupported, ensureCodex } from './codexComponent'
import { createOwnAiRouter } from './router'

type Command = { file: string; args: string[] }
declare const __VG_LICENSE_MODE__: string | undefined

type Settings = { chatgpt: { enabled: boolean }; claude: { enabled: boolean; model: string; dailyLimit: number } }
type Usage = { day: string; chatgpt: OwnAiCounts; claude: OwnAiCounts }

const LIMITS_MAX_AGE = 3 * 60_000
const LOGIN_HOSTS = new Set(['auth.openai.com', 'chatgpt.com'])
const today = () => new Date().toLocaleDateString('sv-SE')
const tomorrow = () => new Date().setHours(24, 0, 0, 0)
const emptyUsage = (): Usage => ({ day: today(), chatgpt: { chat: 0, image: 0 }, claude: { chat: 0, image: 0 } })

export function createOwnAiService(options: {
  dir: string
  version: string
  fetch: typeof fetch
  openExternal: (url: string) => Promise<unknown>
  /** 测试用：换成假程序 */
  codexCommand?: () => Command
  claudeCommand?: () => Command | null
}) {
  const settingsFile = join(options.dir, 'settings.json')
  const usageFile = join(options.dir, 'usage.json')
  const codexRoot = join(options.dir, 'codex')
  const workDir = join(options.dir, 'empty')
  let settings: Settings = { chatgpt: { enabled: false }, claude: { enabled: false, model: OWN_CLAUDE_MODELS[0].id, dailyLimit: OWN_CLAUDE_DEFAULT_LIMIT } }
  let usage = emptyUsage()
  let account: CodexAccount | null = null
  let limits: CodexLimits | null = null
  let claudeAccount: ClaudeAccount | null = null
  let phase: OwnAiStatus['chatgpt']['phase'] = 'idle'
  let percent = 0
  let chatgptError = ''
  let loginId = ''
  let loginUrl = ''
  /** 每次开关加一：用户中途取消后，之前那次的后续步骤作废 */
  let setup = 0
  const recent: OwnAiStatus['recent'] = []

  const codex = new CodexClient({
    command: options.codexCommand ?? (() => ({ file: codexExePath(codexRoot), args: CODEX_ARGS })),
    home: join(options.dir, 'codex-home'),
    workDir,
    version: options.version,
  })
  // Claude 套餐（调本机 claude -p）只给内部版：Anthropic 不允许第三方软件让客户用套餐登录代发请求。
  // 客户版这里是编译期常量 false，ClaudeClient 整个不会打进安装包
  const claude = typeof __VG_LICENSE_MODE__ === 'undefined' || __VG_LICENSE_MODE__ === 'off' ? new ClaudeClient({ workDir, find: options.claudeCommand }) : null

  const counts = () => {
    if (usage.day !== today()) usage = emptyUsage()
    return usage
  }
  const componentReady = () => Boolean(options.codexCommand) || existsSync(codexExePath(codexRoot))
  const save = () => writeJsonFile(settingsFile, settings)

  /** 额度用完的报错里常常没有恢复时间，补查一次 */
  async function withResetTime(error: unknown): Promise<never> {
    if (error instanceof OwnAiError && error.reason === 'quota' && !error.until) {
      const fresh = await codex.limits().catch(() => null)
      if (fresh) limits = fresh
      throw new OwnAiError('quota', error.message, fresh?.until)
    }
    throw error
  }

  const router = createOwnAiRouter({
    sources: [
      ...(claude ? [{
        id: 'claude' as const,
        enabled: () => settings.claude.enabled,
        concurrency: { chat: 2 },
        check: async () => {
          if (counts().claude.chat >= settings.claude.dailyLimit) throw new OwnAiError('daily_limit', '到了今天的条数上限', tomorrow())
          // 每条都查一遍登录太慢：启动后第一次查，之后靠报错发现
          claudeAccount ??= await claude.account()
          if (!claudeAccount.loggedIn) throw new OwnAiError('auth', claudeAccount.installed ? 'Claude Code 还没有用套餐登录' : '没有找到 Claude Code')
        },
        chat: (input: Parameters<typeof claude.chat>[0]) => claude.chat(input, settings.claude.model),
      }] : []),
      {
        id: 'chatgpt',
        enabled: () => settings.chatgpt.enabled,
        concurrency: { chat: 3, image: 2 },
        check: async () => {
          if (!componentReady()) throw new OwnAiError('auth', '组件不见了，请重新打开开关')
          const current = await codex.limits(LIMITS_MAX_AGE).catch((error: unknown) => {
            if (error instanceof OwnAiError && ['auth', 'unsafe'].includes(error.reason)) throw error
            return null // 查不到额度不拦，先试一次
          })
          if (current) limits = current
          if (current?.exhausted) throw new OwnAiError('quota', 'ChatGPT 额度用完了', current.until)
        },
        chat: (input) => codex.chat(input).catch(withResetTime),
        image: (input) => codex.image(input).catch(withResetTime),
      },
    ],
    onUsed: (source, capability) => {
      counts()[source][capability] += 1
      void writeJsonFile(usageFile, usage).catch(() => undefined)
    },
    onSkipped: (event) => {
      const same = recent.find((item) => item.source === event.source && item.capability === event.capability && item.reason === event.reason && item.until === event.until)
      // 一批图连续走平台只记一条
      if (same) same.at = Date.now()
      else recent.unshift({ at: Date.now(), ...event })
      recent.length = Math.min(recent.length, 5)
    },
  })

  async function refreshChatgpt() {
    if (!componentReady()) return
    try {
      account = await codex.account()
      limits = account.loggedIn ? await codex.limits() : null
      chatgptError = ''
    } catch (error) {
      chatgptError = (error as Error).message
    }
  }

  async function enableChatgpt(run: number) {
    const stale = () => run !== setup
    try {
      if (!componentReady()) {
        phase = 'downloading'
        await ensureCodex(codexRoot, { fetch: options.fetch, onPercent: (value) => (percent = value) })
        if (stale()) return
      }
      phase = 'starting'
      account = await codex.account()
      if (stale()) return
      if (!account.loggedIn) {
        const login = await codex.login()
        if (stale()) return void codex.cancelLogin(login.id)
        loginId = login.id
        const url = new URL(login.url)
        if (url.protocol !== 'https:' || !LOGIN_HOSTS.has(url.hostname)) throw new Error('登录地址不对，已停止')
        loginUrl = login.url
        phase = 'login'
        await options.openExternal(login.url)
        const result = await login.done
        if (stale()) return
        loginUrl = ''
        if (result.success) account = await codex.account()
        if (stale()) return
        if (!account.loggedIn) throw new Error(result.error || '登录没有完成，请重试')
      }
      settings.chatgpt.enabled = true
      router.reset('chatgpt')
      await save()
      limits = await codex.limits().catch(() => null)
    } catch (error) {
      if (!stale()) chatgptError = (error as Error).message
    } finally {
      if (!stale()) {
        phase = 'idle'
        loginId = ''
        loginUrl = ''
      }
    }
  }

  const service = {
    async init() {
      const saved = await readJsonFile<Partial<Settings>>(settingsFile, {})
      settings = { chatgpt: { ...settings.chatgpt, ...saved.chatgpt }, claude: { ...settings.claude, ...saved.claude } }
      usage = { ...emptyUsage(), ...(await readJsonFile<Partial<Usage>>(usageFile, {})) }
      setOwnAiRoute({ chat: router.chat, image: router.image })
    },

    async status(refresh = false): Promise<OwnAiStatus> {
      if (refresh) {
        router.reset('chatgpt')
        router.reset('claude')
        const [, next] = await Promise.all([phase === 'idle' ? refreshChatgpt() : undefined, claude ? claude.account() : null])
        claudeAccount = next
      }
      const used = counts()
      return {
        chatgpt: {
          enabled: settings.chatgpt.enabled,
          supported: Boolean(options.codexCommand) || codexSupported(),
          phase,
          percent,
          loginUrl,
          loggedIn: Boolean(account?.loggedIn),
          plan: account?.plan ?? '',
          primary: limits?.primary ?? null,
          weekly: limits?.weekly ?? null,
          state: router.state('chatgpt'),
          today: used.chatgpt,
          error: chatgptError,
        },
        claude: {
          available: Boolean(claude),
          enabled: Boolean(claude) && settings.claude.enabled,
          installed: Boolean(claudeAccount?.installed),
          loggedIn: Boolean(claudeAccount?.loggedIn),
          plan: claudeAccount?.plan ?? '',
          model: settings.claude.model,
          dailyLimit: settings.claude.dailyLimit,
          state: router.state('claude'),
          today: used.claude,
        },
        recent: [...recent],
      }
    },

    /** 打开要下载、登录，可能几分钟：立刻返回，界面看 phase */
    async setChatgpt(enabled: boolean) {
      setup += 1
      chatgptError = ''
      if (loginId) void codex.cancelLogin(loginId)
      loginId = ''
      loginUrl = ''
      phase = 'idle'
      if (enabled) {
        phase = 'starting'
        percent = 0
        void enableChatgpt(setup)
      } else {
        settings.chatgpt.enabled = false
        await save()
      }
      return await service.status()
    },

    async logoutChatgpt() {
      await service.setChatgpt(false)
      await codex.logout()
      account = null
      limits = null
      codex.stop()
      return await service.status()
    },

    async setClaude(patch: OwnAiClaudePatch) {
      const next = { ...settings.claude }
      if (OWN_CLAUDE_MODELS.some((item) => item.id === patch.model)) next.model = String(patch.model)
      if (patch.dailyLimit !== undefined) next.dailyLimit = Math.min(10_000, Math.max(1, Math.round(Number(patch.dailyLimit)) || OWN_CLAUDE_DEFAULT_LIMIT))
      if (patch.enabled !== undefined) {
        if (patch.enabled) claudeAccount = claude ? await claude.account() : null
        // 没登录就打不开，界面会提示怎么登录
        next.enabled = Boolean(patch.enabled && claudeAccount?.loggedIn)
      }
      settings.claude = next
      router.reset('claude')
      await save()
      return await service.status()
    },

    stop() {
      setOwnAiRoute(null)
      codex.stop()
    },
  }
  return service
}
