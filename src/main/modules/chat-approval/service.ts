/** 手机审核的总开关：管设置、连接、绑定，把飞书通道和审批核心接起来 */
import { CHAT_APPROVAL_DEFAULTS, CHAT_APPROVAL_KINDS, type ChatApprovalApi, type ChatApprovalLink, type ChatApprovalSettings, type ChatApprovalStatus } from '../../../shared/chatApproval'
import { createJsonStore } from '../content-hub/stores'
import { createPairing, isOwner } from './binding'
import { createEngine } from './engine'
import { appSecretStore } from './secret'
import { createApprovalStore } from './store'
import type { Channel, InboundText, InboundWho, Notice, Source } from './types'
import { automationAllowed } from '../../lib/teamGate'

const TICK_MS = 60_000
/** 有新成片、新待办时提前看一眼；两次之间至少隔这么久 */
const NUDGE_MS = 5_000
const NUDGE_GAP_MS = 20_000

type SecretStore = Pick<typeof appSecretStore, 'read' | 'save' | 'clear'>
export type ChatApprovalDeps = {
  createChannel(input: { appId: string; secret: string; logger(message: string): void }): Channel
  sources: Source[]
  collectNotices(): Promise<Notice[]>
  autoPublishOn?(): Promise<boolean>
  /** 软件里有变化就叫一声，返回取消 */
  onChange?(listener: () => void): () => void
  secrets?: SecretStore
  now?(): number
  logger?(message: string, error?: unknown): void
}

const hour = (value: unknown, fallback: number) => (Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 23 ? Number(value) : fallback)
function cleanSettings(value: Partial<ChatApprovalSettings> | undefined, base = CHAT_APPROVAL_DEFAULTS): ChatApprovalSettings {
  const kinds = value?.kinds as Partial<ChatApprovalSettings['kinds']> | undefined
  return {
    enabled: typeof value?.enabled === 'boolean' ? value.enabled : base.enabled,
    kinds: Object.fromEntries(CHAT_APPROVAL_KINDS.map((kind) => [kind, typeof kinds?.[kind] === 'boolean' ? kinds[kind] : base.kinds[kind]])) as ChatApprovalSettings['kinds'],
    quietFrom: hour(value?.quietFrom, base.quietFrom),
    quietTo: hour(value?.quietTo, base.quietTo),
  }
}

export function createChatApprovalService(deps: ChatApprovalDeps): ChatApprovalApi & { init(): Promise<void>; stop(): Promise<void> } {
  const now = deps.now || Date.now
  const log = deps.logger || ((message: string, error?: unknown) => console.warn(`[chat-approval] ${message}`, error ?? ''))
  const secrets = deps.secrets || appSecretStore
  const settingsStore = createJsonStore<ChatApprovalSettings>('chat-approval-settings.json', () => cleanSettings(undefined), (value) => cleanSettings(value))
  const store = createApprovalStore()
  const pairing = createPairing(now)

  let settings = cleanSettings(undefined)
  let link: ChatApprovalLink = 'off'
  let linkError: string | undefined
  let lastError: string | undefined
  let current: Channel | undefined
  let timer: NodeJS.Timeout | undefined
  let nudge: NodeJS.Timeout | undefined
  let nudgedAt = 0
  let unsubscribe: (() => void) | undefined
  let queue: Promise<unknown> = Promise.resolve()

  /** 连接、换绑、断开一件一件来 */
  function inOrder<T>(work: () => Promise<T>): Promise<T> {
    const run = queue.catch(() => undefined).then(work)
    queue = run
    return run
  }

  function active(): Channel {
    if (!current || link !== 'online') throw new Error('飞书没有连上')
    return current
  }
  /** 引擎一直用这一个；换应用时只换里面的 */
  const channel: Channel = {
    start: async () => undefined,
    stop: async () => undefined,
    sendCard: async (...args) => active().sendCard(...args),
    updateCard: async (...args) => active().updateCard(...args),
    sendText: async (...args) => active().sendText(...args),
    sendMedia: async (...args) => active().sendMedia(...args),
  }
  const engine = createEngine({ store, channel, sources: deps.sources, settings: () => settings, now, autoPublishOn: deps.autoPublishOn, logger: log })
  const owner = async () => (await store.read()).owner

  // ---------------------------------------------------------------- 收消息

  async function bind(who: InboundWho): Promise<void> {
    const old = await owner()
    // 换了人或换了聊天，发给原来那边的全部作废
    if (old && !isOwner(old, who)) await engine.invalidateAll()
    await store.mutate((db) => { db.owner = { openId: who.openId, tenantKey: who.tenantKey, chatId: who.chatId, ...(who.name ? { name: who.name } : {}), boundAt: now() } })
  }

  async function onText(from: Channel, event: InboundText): Promise<void> {
    if (from !== current || !automationAllowed()) return
    const result = pairing.tryBind(event)
    if (result === 'none') return isOwner(await owner(), event.who) ? engine.handlers.onText(event) : undefined
    if (result === 'bound') await bind(event.who)
    const text = result === 'bound' ? '绑定好了。以后要你审核的，会发到这里。\n直接点按钮，或回复那条消息说「同意」「拒绝，原因」；回「待办」看还有哪些。' : '配对码不对，请看电脑上现在显示的 6 位数字。'
    await from.sendText(event.who.chatId, text, `pair-${event.eventId}`).catch((error) => log('回复配对结果失败', error))
    if (result === 'bound') void beat()
  }

  // ---------------------------------------------------------------- 连接

  async function closeLink(next: ChatApprovalLink): Promise<void> {
    const old = current
    current = undefined
    link = next
    linkError = undefined
    await old?.stop().catch((error) => log('断开飞书出错', error))
  }

  async function openLink(): Promise<void> {
    await closeLink('off')
    if (!settings.enabled) return
    const { appId, secret } = await secrets.read()
    if (!appId || !secret) { link = 'setup'; return }
    link = 'connecting'
    const mine = deps.createChannel({ appId, secret, logger: (message) => log(message) })
    current = mine
    try {
      await mine.start({
        onClick: async (event) => (!automationAllowed() ? { toast: '电脑上现在是成员在用，店主登录后再点', tone: 'warning' } : mine === current ? engine.handlers.onClick(event) : { toast: '这条已经失效', tone: 'warning' }),
        onText: (event) => onText(mine, event),
        onState(state, error) {
          if (mine !== current) return
          const came = state === 'online' && link !== 'online'
          link = state
          linkError = error
          if (came && automationAllowed()) void engine.online().catch((reason) => log('重连后整理出错', reason))
        },
      })
    } catch (error) {
      if (mine !== current) return
      link = 'error'
      linkError = (error as Error)?.message || '连不上飞书'
    }
  }

  // ---------------------------------------------------------------- 定时

  async function beat(): Promise<void> {
    if (!automationAllowed() || !settings.enabled || link !== 'online' || !await owner()) return
    try {
      await engine.tick()
      if (settings.kinds.notice) for (const notice of await deps.collectNotices()) await engine.notify(notice)
    } catch (error) {
      log('这一轮出错', error)
    }
  }
  function soon(): void {
    if (nudge || !timer) return
    nudge = setTimeout(() => {
      nudge = undefined
      nudgedAt = now()
      void beat()
    }, Math.max(NUDGE_MS, nudgedAt + NUDGE_GAP_MS - now()))
    nudge.unref?.()
  }

  // ---------------------------------------------------------------- 给界面

  async function status(): Promise<ChatApprovalStatus> {
    const [{ appId, secret }, bound, waiting] = await Promise.all([secrets.read(), owner(), engine.waiting()])
    const code = pairing.current()
    return {
      settings, appId, secretSet: Boolean(secret), link, waiting,
      ...(linkError ? { linkError } : {}),
      ...(bound ? { owner: { ...(bound.name ? { name: bound.name } : {}), boundAt: bound.boundAt } } : {}),
      ...(code ? { pairing: code } : {}),
      ...(lastError ? { lastError } : {}),
    }
  }
  async function keep(next: ChatApprovalSettings): Promise<void> {
    await settingsStore.mutate((db) => { Object.assign(db, next) })
    settings = next
  }

  return {
    status,
    saveSettings: (patch) => inOrder(async () => {
      const was = settings.enabled
      await keep(cleanSettings(patch, settings))
      if (settings.enabled !== was) await openLink()
      return status()
    }),
    connect: (input) => inOrder(async () => {
      const appId = String(input?.appId || '').trim()
      if (!appId) throw new Error('请填 App ID')
      const before = await secrets.read()
      await secrets.save({ appId, ...(input.secret ? { secret: String(input.secret) } : {}) })
      // 飞书的用户编号按应用区分：换了应用，原来的绑定和消息都不能用
      if (before.appId && before.appId !== appId) {
        pairing.clear()
        await engine.invalidateAll()
        await store.mutate((db) => { delete db.owner })
      }
      lastError = undefined
      await keep({ ...settings, enabled: true })
      await openLink()
      return status()
    }),
    startPairing: () => inOrder(async () => {
      if (link !== 'online') throw new Error('飞书还没连上，连上后再生成配对码')
      pairing.start()
      return status()
    }),
    sendTest: () => inOrder(async () => {
      const to = await owner()
      if (!to) throw new Error('还没绑定，先在飞书里发配对码')
      try {
        await channel.sendText(to.chatId, '测试消息：手机审核已经连好。', `test-${now()}`)
        lastError = undefined
      } catch (error) {
        lastError = (error as Error)?.message || '没发出去'
        throw error
      }
      return status()
    }),
    disconnect: () => inOrder(async () => {
      pairing.clear()
      await keep({ ...settings, enabled: false })
      await closeLink('off')
      await secrets.clear()
      await engine.invalidateAll()
      await store.mutate((db) => { delete db.owner })
      lastError = undefined
      return status()
    }),
    init: () => inOrder(async () => {
      settings = structuredClone(await settingsStore.read())
      await engine.start()
      timer = setInterval(() => void beat(), TICK_MS)
      timer.unref?.()
      unsubscribe = deps.onChange?.(soon)
      await openLink()
    }),
    async stop() {
      clearInterval(timer)
      clearTimeout(nudge)
      timer = undefined
      unsubscribe?.()
      engine.stop()
      await closeLink('off')
    },
  }
}
