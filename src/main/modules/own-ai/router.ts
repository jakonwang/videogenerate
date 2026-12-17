import type { OwnAiCapability, OwnAiReason, OwnAiSourceId, OwnAiSourceState } from '../../../shared/ownAi'
import { OwnAiError, type OwnAiRoute, type OwnChatInput, type OwnChatResult, type OwnImageInput, type OwnImageResult } from '../clone/ownAiRoute'

/** 一个「自己的账号」。失败抛 OwnAiError，别的错误当作 unavailable。 */
export type OwnAiSource = {
  id: OwnAiSourceId
  enabled: () => boolean
  /** 发请求前检查：没额度、没登录就抛 OwnAiError；查不到就放行，试一次 */
  check: (capability: OwnAiCapability) => Promise<void>
  chat?: (input: OwnChatInput) => Promise<Omit<OwnChatResult, 'source'>>
  image?: (input: OwnImageInput) => Promise<Omit<OwnImageResult, 'source'>>
  concurrency: Partial<Record<OwnAiCapability, number>>
}

type Health = { reason: OwnAiReason; until: number; detail: string }

const MINUTE = 60_000
/** 忙 / 断网 / 超时后休息多久，连续失败逐步加长 */
const BUSY_STEPS = [1, 2, 5, 15].map((n) => n * MINUTE)
const QUOTA_FALLBACK = 30 * MINUTE
/** 排队超过这个时间就不等了，改走下一个，免得整批变慢 */
const QUEUE_LIMIT_MS = 2 * MINUTE

export function createOwnAiRouter(options: {
  /** 按优先顺序 */
  sources: OwnAiSource[]
  now?: () => number
  queueLimitMs?: number
  onUsed?: (source: OwnAiSourceId, capability: OwnAiCapability) => void
  onSkipped?: (event: { source: OwnAiSourceId; capability: OwnAiCapability; reason: OwnAiReason; until?: number }) => void
}) {
  const now = options.now ?? Date.now
  const queueLimit = options.queueLimitMs ?? QUEUE_LIMIT_MS
  const health = new Map<OwnAiSourceId, Health>()
  const streak = new Map<OwnAiSourceId, number>()
  const slots = new Map<string, { active: number; waiting: Array<() => void> }>()

  const resting = (id: OwnAiSourceId) => {
    const item = health.get(id)
    if (item && item.until > now()) return item
    if (item) health.delete(id)
    return undefined
  }

  const toError = (error: unknown) =>
    error instanceof OwnAiError ? error : new OwnAiError('unavailable', String((error as Error)?.message || error))

  function markFailed(id: OwnAiSourceId, error: OwnAiError) {
    const { reason } = error
    // 这几种只影响这一条，不用让后面的也绕开
    if (reason === 'empty' || reason === 'queue') return
    // 已经在休息：同时在跑的几条一起失败，只算一次
    if (resting(id)) return
    if (reason === 'auth' || reason === 'unsafe') {
      // 等用户处理：重新登录 / 重新检查时 reset
      health.set(id, { reason, until: Number.POSITIVE_INFINITY, detail: error.message })
    } else if (reason === 'quota' || reason === 'daily_limit') {
      const until = error.until && error.until > now() ? error.until : now() + QUOTA_FALLBACK
      health.set(id, { reason, until, detail: error.message })
    } else {
      const count = streak.get(id) ?? 0
      streak.set(id, count + 1)
      health.set(id, { reason, until: now() + BUSY_STEPS[Math.min(count, BUSY_STEPS.length - 1)], detail: error.message })
    }
  }

  async function acquire(source: OwnAiSource, capability: OwnAiCapability) {
    const key = `${source.id}:${capability}`
    const slot = slots.get(key) ?? { active: 0, waiting: [] }
    slots.set(key, slot)
    const release = () => {
      const next = slot.waiting.shift()
      if (next) next()
      else slot.active -= 1
    }
    if (slot.active < (source.concurrency[capability] ?? 1)) {
      slot.active += 1
      return release
    }
    await new Promise<void>((resolve, reject) => {
      const enter = () => {
        clearTimeout(timer)
        resolve()
      }
      const timer = setTimeout(() => {
        slot.waiting.splice(slot.waiting.indexOf(enter), 1)
        reject(new OwnAiError('queue', '排队太久'))
      }, queueLimit)
      slot.waiting.push(enter)
    })
    return release
  }

  async function run<T extends object>(capability: OwnAiCapability, call: (source: OwnAiSource) => Promise<T>) {
    for (const source of options.sources) {
      if (!source[capability] || !source.enabled()) continue
      const skip = (reason: OwnAiReason) => {
        const until = resting(source.id)?.until
        options.onSkipped?.({ source: source.id, capability, reason, until: Number.isFinite(until) ? until : undefined })
      }
      const rest = resting(source.id)
      if (rest) {
        skip(rest.reason)
        continue
      }
      let release: (() => void) | undefined
      try {
        release = await acquire(source, capability)
        // 排队时前面的可能刚好把额度用完，或者用户关了开关
        const blocked = resting(source.id)
        if (blocked) throw new OwnAiError(blocked.reason, blocked.detail, blocked.until)
        if (!source.enabled()) continue
        await source.check(capability)
        const result = await call(source)
        streak.delete(source.id)
        options.onUsed?.(source.id, capability)
        return { ...result, source: source.id }
      } catch (raw) {
        const error = toError(raw)
        if (error.reason === 'refused') throw error
        console.warn(`[own-ai] ${source.id} ${capability} 没成功（${error.reason}），改走下一个：${error.message.slice(0, 300)}`)
        markFailed(source.id, error)
        skip(error.reason)
      } finally {
        release?.()
      }
    }
    return null
  }

  const route: OwnAiRoute = {
    chat: (input) => run('chat', (source) => source.chat!(input)),
    image: (input) => run('image', (source) => source.image!(input)),
  }

  return {
    ...route,
    /** 用户重新登录、点「重新检查」、改设置后，立刻重新试 */
    reset(id: OwnAiSourceId) {
      health.delete(id)
      streak.delete(id)
    },
    state(id: OwnAiSourceId): OwnAiSourceState {
      const item = resting(id)
      if (!item) return { usable: true }
      return { usable: false, reason: item.reason, until: Number.isFinite(item.until) ? item.until : undefined, detail: item.detail.slice(0, 300) }
    },
  }
}
