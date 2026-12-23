/** 飞书绑定：配对码只在内存里，重启就作废；绑好以后只认这一个人、这一个私聊 */
import { randomInt, timingSafeEqual } from 'node:crypto'
import type { InboundText, InboundWho, Owner } from './types'

const CODE_TTL_MS = 10 * 60_000
const MAX_WRONG = 5

export function createPairing(now: () => number) {
  let active: { code: string; until: number; wrong: number } | undefined

  function live() {
    if (active && now() >= active.until) active = undefined
    return active
  }

  return {
    /** 重新生成会让旧码作废，错误次数也重新算 */
    start() {
      active = { code: String(randomInt(0, 1_000_000)).padStart(6, '0'), until: now() + CODE_TTL_MS, wrong: 0 }
      return { code: active.code, until: active.until }
    },
    current() {
      const pairing = live()
      return pairing && { code: pairing.code, until: pairing.until }
    },
    /** none = 不是在配对（群里的、不是 6 位数字的、没有有效的码），不算次数 */
    tryBind(event: InboundText): 'bound' | 'wrong' | 'none' {
      const { who } = event
      if (who.chatType !== 'p2p' || !who.openId || !who.tenantKey || !who.chatId) return 'none'
      // 手机输入法可能打出全角数字
      const text = event.text.normalize('NFKC').trim()
      if (!/^[0-9]{6}$/.test(text)) return 'none'
      const pairing = live()
      if (!pairing) return 'none'
      if (timingSafeEqual(Buffer.from(text), Buffer.from(pairing.code))) {
        active = undefined
        return 'bound'
      }
      pairing.wrong += 1
      if (pairing.wrong >= MAX_WRONG) active = undefined
      return 'wrong'
    },
    clear() {
      active = undefined
    },
  }
}

export function isOwner(owner: Owner | undefined, who: InboundWho): boolean {
  return Boolean(
    owner?.openId && owner.tenantKey && owner.chatId
    && who.chatType === 'p2p'
    && who.openId === owner.openId
    && who.tenantKey === owner.tenantKey
    && who.chatId === owner.chatId,
  )
}
