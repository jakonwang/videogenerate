/** 测试用的通道：全在内存里，记下每次调用，可以让某一步失败 */
import type { Card, Channel, ChannelHandlers, Media } from '../types'

export type FakeOp = 'card' | 'update' | 'text' | 'media'
export type FakeCall = { op: FakeOp; ok: boolean; chatId?: string; messageId: string; uuid?: string; replyTo?: string; card?: Card; text?: string; media?: Media }

export function createFakeChannel() {
  const calls: FakeCall[] = []
  const byUuid = new Map<string, string>()
  const failures = new Map<FakeOp, number>()
  let handlers: ChannelHandlers | undefined
  let nextId = 0
  let hook: ((op: FakeOp) => Promise<void> | void) | undefined

  async function record(op: FakeOp, call: Omit<FakeCall, 'op' | 'ok' | 'messageId'>, messageId?: string) {
    await hook?.(op)
    const left = failures.get(op) || 0
    if (left > 0) {
      failures.set(op, left - 1)
      calls.push({ op, ok: false, messageId: messageId || '', ...call })
      throw new Error(`fake ${op} failed`)
    }
    // 和真平台一样：同一个 uuid 重发，拿回同一条消息
    const id = messageId || (call.uuid && byUuid.get(call.uuid)) || `m${++nextId}`
    if (call.uuid) byUuid.set(call.uuid, id)
    calls.push({ op, ok: true, messageId: id, ...structuredClone(call) })
    return { messageId: id }
  }

  const channel: Channel = {
    async start(next) { handlers = next; next.onState('online') },
    async stop() { handlers = undefined },
    sendCard: (chatId, card, uuid, replyTo) => record('card', { chatId, card, uuid, replyTo }),
    async updateCard(messageId, card) { await record('update', { card }, messageId) },
    sendText: (chatId, text, uuid, replyTo) => record('text', { chatId, text, uuid, replyTo }),
    sendMedia: (chatId, media, uuid) => record('media', { chatId, media, uuid }),
  }

  return {
    ...channel,
    calls,
    /** 接下来 times 次这种调用都失败；0 = 恢复 */
    fail(op: FakeOp, times = Infinity) { failures.set(op, times) },
    /** 每次调用前先跑它（卡住、模拟断电） */
    before(fn?: (op: FakeOp) => Promise<void> | void) { hook = fn },
    of: (op: FakeOp) => calls.filter((call) => call.op === op && call.ok),
    /** 手机上现在看到的那张卡 */
    shown: (messageId: string) => calls.filter((call) => call.ok && call.card && call.messageId === messageId).at(-1)?.card,
    clear() { calls.length = 0 },
    get handlers() { return handlers },
  }
}
export type FakeChannel = ReturnType<typeof createFakeChannel>
