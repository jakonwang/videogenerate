/**
 * 谁在要网页：用户自己点的，还是后台自动跑的（总闸门 hiddenPages 按这个排队）。
 * 这里不碰 Electron，服务器上也能加载。
 *
 * - pageAsk(key, work)：用户点的事包一层，里面要网页时排在后台任务前面；key 用来在界面上显示「前面还有几件」和取消
 * - 里面顺手起的后台活（预读、自动回复）用 inBackground 包，别跟着插队
 */
import { AsyncLocalStorage } from 'node:async_hooks'

export type PageAsk = {
  key: string
  user: boolean
  /** 已经点了停下（挑货源的取消按钮） */
  stop?: () => boolean
  /** 从什么时候开始排队（闸门记的） */
  waitSince?: number
}

const asks = new AsyncLocalStorage<PageAsk | undefined>()

export function pageAsk<T>(key: string, work: () => T, options: { user?: boolean; stop?: () => boolean } = {}): T {
  return asks.run({ key, user: options.user ?? true, stop: options.stop }, work)
}
export function inBackground<T>(work: () => T): T {
  return asks.run(undefined, work)
}
/** 排着队时被提到前面的：轮到时算在提它的人头上 */
export const withAsk = <T>(ask: PageAsk | undefined, work: () => T): T => asks.run(ask, work)
export const currentAsk = () => asks.getStore()

/** 排队时点了取消 */
export const PAGE_QUEUE_CANCELLED = 'PAGE_QUEUE_CANCELLED'
export const isQueueCancelled = (error: unknown) => String((error as Error)?.message || error).includes(PAGE_QUEUE_CANCELLED)

type Desk = { cancel: (key: string) => number; promote: (owner: string) => void }
let desk: Desk | undefined
/** 总闸门登记自己 */
export function registerPageDesk(value: Desk) { desk = value }
/** 取消还在排队的（已经轮到、正在做的不动），返回取消了几件 */
export const cancelPageAsk = (key: string) => desk?.cancel(key) ?? 0
/** 用户也在等这件正在排队的事：把它提到前面 */
export const promotePage = (owner: string) => { if (currentAsk()?.user) desk?.promote(owner) }
