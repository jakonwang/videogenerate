/**
 * 隐藏后台网页的总闸门：全软件同时最多开 2 个（每个都是一整个浏览器页面，几百 MB 到 1 GB 多）。
 *
 * - 开隐藏网页一律走 openHiddenPage：没位置就排队；用户自己打开的可见窗口不走这里，不算、不排队
 * - 干完先留着（idle），90 秒没人用就关；有人排队时，闲着的马上让位
 * - 同一件事里又要开第二个网页（嵌套）时插到最前面；如果占着位置的全都在等第二个网页，再等就是死锁，这时才多放一个
 * - 用户自己点的排在后台自动任务前面（见 pageAsk）；只读的长任务看到有用户在等，就在两步之间让位
 * - 窗口关了位置就还回来；10 分钟没有任何动静的当作卡死，关掉还位置
 * - 只能在两步之间重开：调用方在一步做完后看 tired() / wanted()，正在发送、提交时这里不会动它
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { app, type BrowserWindow } from 'electron'
import { currentAsk, PAGE_QUEUE_CANCELLED, registerPageDesk, withAsk, type PageAsk } from './pageAsk'

export const MAX_HIDDEN_PAGES = 2
/** 干完闲多久就关 */
export const HIDDEN_IDLE_MS = 90_000
/** 网页进程超过这么大，这一步做完就关掉重开 */
export const HIDDEN_MAX_MB = 700
/** 这么久没有任何动静就当卡死了 */
const STUCK_MS = 10 * 60_000
/** 有人排队时，长任务至少做这么久再让位（开一次要好几秒，别来回开） */
const TURN_MS = 45_000
/** 占着的本来就是用户点的、又有别的用户操作在等：做这么久再让 */
const USER_TURN_MS = 15_000
/** 等超过这么久才在界面上说「前面还有几件」 */
const TELL_AFTER_MS = 3_000

export type BlockedKind = 'image' | 'media' | 'font'
/** 只在页面里发接口请求、不看页面长什么样的窗口用 */
export const API_ONLY: BlockedKind[] = ['image', 'media', 'font']
/** 要在页面上点按钮、读列表的窗口：图片和字体可能影响排版，只拦视频 */
export const MEDIA_ONLY: BlockedKind[] = ['media']

type Flow = { waiting: number }
const flows = new AsyncLocalStorage<Flow>()
/** 把「一件事」包起来：里面再开第二个隐藏网页时，闸门知道是同一件事 */
export function pageFlow<T>(work: () => Promise<T>): Promise<T> {
  return flows.getStore() ? work() : flows.run({ waiting: 0 }, work)
}

type WindowLike = Pick<BrowserWindow, 'isDestroyed' | 'destroy' | 'on'> & { webContents: any }
type Waiter = { owner: string; ask?: PageAsk; flow?: Flow; nested: boolean; grant: () => void; reject: (error: Error) => void }
type Turn = { key: string; ask?: PageAsk; run: () => void; reject: (error: Error) => void }

export type QueueState = { key: string; ahead: number }

export type HiddenSlot = {
  /** 接着干活（从闲着变成在用） */
  busy: () => void
  /** 干完了，先留着；close 要关掉网页，正有人用就返回 false。keepMs：至少留这么久才让位 */
  idle: (close: () => boolean | void, keepMs?: number) => void
  /** 又做完一步 */
  step: () => void
  /** 做得够多了或内存太大：这一步做完该关掉重开 */
  tired: () => boolean
  /** 有人在排队，而且自己已经做了一阵：两步之间该让位了 */
  wanted: () => boolean
  release: () => void
  /** 网页已经关了，位置也还了 */
  gone: () => boolean
}

type Slot = HiddenSlot & { name: string; user: boolean; state: 'busy' | 'idle' | 'gone'; window?: WindowLike; flow?: Flow; touchedAt: number }

type GateOptions = { max?: number; idleMs?: number; stuckMs?: number; turnMs?: number; maxMb?: number; now?: () => number; memoryMb?: (pid: number) => number; tellAfterMs?: number }

let metrics: { at: number; rows: Electron.ProcessMetric[] } = { at: 0, rows: [] }
function processMemoryMb(pid: number) {
  // 几秒内不重复查
  if (Date.now() - metrics.at > 3000) metrics = { at: Date.now(), rows: app?.getAppMetrics?.() || [] }
  const row = metrics.rows.find((item) => item.pid === pid)
  return row ? (row.memory.privateBytes ?? row.memory.workingSetSize) / 1024 : 0
}

export function createHiddenPageGate(options: GateOptions = {}) {
  const max = options.max ?? MAX_HIDDEN_PAGES
  const idleMs = options.idleMs ?? HIDDEN_IDLE_MS
  const stuckMs = options.stuckMs ?? STUCK_MS
  const turnMs = options.turnMs ?? TURN_MS
  const maxMb = options.maxMb ?? HIDDEN_MAX_MB
  const now = options.now ?? (() => Date.now())
  const memoryMb = options.memoryMb ?? processMemoryMb
  const slots = new Set<Slot>()
  const waiters: Waiter[] = []
  /** 同一个网页上的事一件件来：running 是正在做的，turns 是排着的 */
  const running = new Set<string>()
  const turns: Turn[] = []
  const byContents = new Map<number, Slot>()
  let watchdog: ReturnType<typeof setInterval> | undefined

  function makeSlot(name: string, maxSteps: number, flow?: Flow): Slot {
    let steps = 0
    let since = now()
    let keepUntil = 0
    let close: (() => boolean | void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const slot: Slot & { tryClose: () => boolean; keepLeft: () => number } = {
      name,
      state: 'busy',
      user: Boolean(currentAsk()?.user),
      flow,
      touchedAt: now(),
      busy() {
        if (slot.state === 'gone') return
        clearTimeout(timer)
        if (slot.state === 'idle') since = now()
        slot.state = 'busy'
        slot.user = Boolean(currentAsk()?.user)
        slot.flow = flows.getStore()
        slot.touchedAt = now()
      },
      idle(onClose, keepMs = 0) {
        if (slot.state === 'gone') return
        clearTimeout(timer)
        slot.state = 'idle'
        slot.flow = undefined
        close = onClose
        keepUntil = now() + keepMs
        timer = setTimeout(() => { slot.tryClose() }, idleMs)
        timer.unref?.()
        pump()
      },
      step() { steps += 1; slot.touchedAt = now() },
      tired() {
        if (slot.state === 'gone') return false
        if (steps >= maxSteps) return true
        if (!slot.window || slot.window.isDestroyed()) return false
        try { return memoryMb(slot.window.webContents.getOSProcessId()) > maxMb } catch { return false }
      },
      wanted() {
        if (slot.state !== 'busy' || !waiters.length) return false
        const held = now() - since
        if (waiters.some((item) => item.ask?.user)) return !slot.user || held >= Math.min(turnMs, USER_TURN_MS)
        return held >= turnMs
      },
      release() {
        if (slot.state === 'gone') return
        clearTimeout(timer)
        slot.state = 'gone'
        slots.delete(slot)
        for (const [id, item] of byContents) if (item === slot) byContents.delete(id)
        pump()
      },
      gone: () => slot.state === 'gone',
      keepLeft: () => keepUntil - now(),
      tryClose() {
        if (slot.state !== 'idle') return false
        let closed: boolean | void = true
        try { closed = close?.() } catch { /* 关的时候出错也要还位置 */ }
        if (closed === false) { slot.state = 'busy'; return false }
        if (slot.window && !slot.window.isDestroyed()) try { slot.window.destroy() } catch { /* 已经没了 */ }
        slot.release()
        return true
      },
    }
    slots.add(slot)
    return slot
  }

  function leave(waiter: Waiter) {
    waiters.splice(waiters.indexOf(waiter), 1)
    if (waiter.flow) waiter.flow.waiting -= 1
  }
  function grant(waiter: Waiter) {
    leave(waiter)
    waiter.grant()
  }
  /** 谁先：同一件事里要第二个网页的 → 用户点的 → 后台的；一样的按先来后到 */
  const rank = (item: Waiter) => (item.nested ? 0 : item.ask?.user ? 1 : 2)
  const inOrder = () => [...waiters].sort((a, b) => rank(a) - rank(b))

  let pumping = false
  let retry: ReturnType<typeof setTimeout> | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  function pump(settled = false) {
    if (pumping) return
    pumping = true
    try {
      while (waiters.length) {
        const next = inOrder()[0]!
        // 同一个网页后面还排着用户的事：前一件刚做完、位置刚空出来，先让它接上，别被后台的抢走
        if (!settled && rank(next) === 2 && turns.some((item) => item.ask?.user)) {
          settle ??= setTimeout(() => { settle = undefined; pump(true) }, 30)
          break
        }
        if (slots.size < max) { grant(next); continue }
        const idle = [...slots].filter((slot) => slot.state === 'idle') as Array<Slot & { tryClose: () => boolean; keepLeft: () => number }>
        // 先关闲得最久、又过了保留时间的
        if (idle.some((slot) => (next.ask?.user || slot.keepLeft() <= 0) && slot.tryClose())) continue
        const soon = Math.min(...idle.map((slot) => slot.keepLeft()).filter((ms) => ms > 0))
        if (Number.isFinite(soon)) {
          clearTimeout(retry)
          retry = setTimeout(() => pump(), soon + 5)
          retry.unref?.()
          break
        }
        // 占着位置的每一个都在等第二个网页：谁也不会先走，放一个过去
        if (next.nested && [...slots].every((slot) => slot.flow && slot.flow.waiting > 0)) { grant(next); continue }
        break
      }
    } finally {
      pumping = false
    }
  }

  /** 卡死的（10 分钟没动静）关掉，位置还回来。没人排队时不动它：可能只是在等平台歇口气 */
  function sweep() {
    if (!waiters.length) return
    for (const slot of [...slots]) {
      if (slot.state !== 'busy' || now() - slot.touchedAt < stuckMs) continue
      console.warn('[hidden-pages] 网页卡住了，关掉', { name: slot.name })
      if (slot.window && !slot.window.isDestroyed()) try { slot.window.destroy() } catch { /* 已经没了 */ }
      slot.release()
    }
  }

  function acquire(name: string, maxSteps: number, owner: string): Promise<Slot> {
    const flow = flows.getStore()
    const ask = currentAsk()
    if (ask?.stop?.()) return Promise.reject(new Error('CANCELLED'))
    if (slots.size < max && !waiters.length) return Promise.resolve(makeSlot(name, maxSteps, flow))
    return new Promise((resolve, reject) => {
      const nested = Boolean(flow && [...slots].some((slot) => slot.flow === flow))
      if (flow) flow.waiting += 1
      // 位置要在放行的当场占住，不能等下一轮，不然会多放
      const waiter: Waiter = {
        owner, ask, flow, nested, reject,
        grant: () => {
          const slot = makeSlot(name, maxSteps, flow)
          slot.user = Boolean(waiter.ask?.user)
          resolve(slot)
        },
      }
      waiters.push(waiter)
      pump()
      watchQueue()
    })
  }

  /* ---------------- 同一个网页上排队（用户点的先） */

  function nextTurn(key: string) {
    const mine = turns.filter((item) => item.key === key)
    const next = mine.find((item) => item.ask?.user) || mine[0]
    if (!next) return
    turns.splice(turns.indexOf(next), 1)
    next.run()
  }

  /** 同一个 key 的事一件件来；用户点的插到后台的前面，正在做的不打断 */
  function turn<T>(key: string, work: () => Promise<T>): Promise<T> {
    const ask = currentAsk()
    if (ask?.stop?.()) return Promise.reject(new Error('CANCELLED'))
    const start = async () => {
      running.add(key)
      try { return await work() } finally { running.delete(key); nextTurn(key) }
    }
    if (!running.has(key)) return start()
    return new Promise<T>((resolve, reject) => {
      // 排队期间换了上下文：轮到时要在原来那件事的上下文里跑
      const item: Turn = { key, ask, reject, run: AsyncLocalStorage.bind(() => { running.add(key); withAsk(item.ask, start).then(resolve, reject) }) }
      turns.push(item)
      // 前面那件自己也还在等位置：跟着提前（key 空的只提前，取消不到它）
      if (ask?.user) {
        for (const ahead of waiters) if (ahead.owner === key && !ahead.ask?.user) ahead.ask = { key: '', user: true }
        pump()
      }
      watchQueue()
    })
  }

  /** 有用户在等：等位置的，或者排在同一个网页（key）后面的 */
  const userWaiting = (key?: string) => waiters.some((item) => item.ask?.user) || turns.some((item) => item.key === key && item.ask?.user)

  /** 用户也在等 owner 这件排着队的事：提到前面，界面上算在用户头上 */
  function promote(owner: string) {
    const ask = currentAsk()
    if (!ask?.user) return
    for (const item of [...waiters.filter((one) => one.owner === owner), ...turns.filter((one) => one.key === owner)]) if (!item.ask?.user) item.ask = ask
    pump()
  }

  /* ---------------- 取消、告诉界面 */

  function drop(match: (ask: PageAsk) => boolean, message: string) {
    let count = 0
    for (const item of [...waiters]) if (item.ask && match(item.ask)) { leave(item); item.reject(new Error(message)); count += 1 }
    for (const item of [...turns]) if (item.ask && match(item.ask)) { turns.splice(turns.indexOf(item), 1); item.reject(new Error(message)); count += 1 }
    if (count) pump()
    return count
  }
  /** 取消还在排队的；已经轮到的不动 */
  const cancel = (key: string) => {
    const count = drop((ask) => ask.key === key, PAGE_QUEUE_CANCELLED)
    if (count) tell()
    return count
  }

  const listeners = new Set<(state: QueueState) => void>()
  const told = new Map<string, number>()
  let ticker: ReturnType<typeof setInterval> | undefined
  const seen = new Set<PageAsk>()
  function tell() {
    const state = new Map<string, number>()
    const waiting = new Set<PageAsk>()
    const note = (ask: PageAsk | undefined, ahead: number) => {
      if (!ask?.key) return
      waiting.add(ask)
      seen.add(ask)
      ask.waitSince ??= Date.now()
      if (Date.now() - ask.waitSince >= (options.tellAfterMs ?? TELL_AFTER_MS)) state.set(ask.key, Math.min(state.get(ask.key) ?? Infinity, ahead))
    }
    inOrder().forEach((item, index) => note(item.ask, index + 1))
    for (const item of turns) {
      const before = turns.filter((one) => one.key === item.key && (one.ask?.user || !item.ask?.user))
      note(item.ask, before.indexOf(item) + 1)
    }
    for (const ask of seen) if (!waiting.has(ask)) { ask.waitSince = undefined; seen.delete(ask) }
    for (const [key, ahead] of state) if (told.get(key) !== ahead) { told.set(key, ahead); listeners.forEach((fn) => fn({ key, ahead })) }
    for (const key of [...told.keys()]) if (!state.has(key)) { told.delete(key); listeners.forEach((fn) => fn({ key, ahead: 0 })) }
  }
  /** 有人排队时才转：看有没有点停下的，更新「前面还有几件」 */
  function watchQueue() {
    tell()
    if (ticker) return
    ticker = setInterval(() => {
      drop((ask) => Boolean(ask.stop?.()), 'CANCELLED')
      tell()
      if (!waiters.length && !turns.length && !told.size) { clearInterval(ticker); ticker = undefined }
    }, 200)
    ticker.unref?.()
  }

  return {
    /** 等到位置后开一个隐藏网页；窗口关了位置自动还 */
    async open<W extends WindowLike>(name: string, create: () => W, input: { block?: BlockedKind[]; maxSteps?: number; owner?: string } = {}): Promise<{ window: W; slot: HiddenSlot }> {
      const slot = await acquire(name, input.maxSteps ?? Infinity, input.owner ?? name)
      try {
        const window = create()
        slot.window = window
        slot.touchedAt = now()
        window.on('closed' as any, () => slot.release())
        byContents.set(window.webContents.id, slot)
        if (input.block?.length) blockResources(window, input.block)
        if (!watchdog) { watchdog = setInterval(sweep, Math.min(60_000, stuckMs)); watchdog.unref?.() }
        return { window, slot }
      } catch (error) {
        slot.release()
        throw error
      }
    },
    /** 网页还在干活（每次在页面里跑脚本时叫一下） */
    touch(contents: { id: number }) {
      const slot = byContents.get(contents.id)
      if (slot) slot.touchedAt = now()
    },
    turn,
    userWaiting,
    promote,
    cancel,
    /** 等久了告诉界面：ahead 是前面还有几件，0 是不用等了 */
    onQueue(listener: (state: QueueState) => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    sweep,
    stats: () => ({ open: slots.size, busy: [...slots].filter((slot) => slot.state === 'busy').length, waiting: waiters.length }),
  }
}

/* ------------------------------------------------------------ 不加载图片、视频、字体 */

/** 要拦的隐藏网页；同一个登录的可见窗口不在里面，照常显示 */
const blocked = new Map<number, Set<string>>()
const hooked = new WeakSet<object>()

/** 滑块验证的图一律放行：拦了验证框可能出不来，软件就看不到平台要验证 */
const VERIFY_URL = /captcha|verify|secsdk|bdturing/i

export function shouldBlock(details: { webContentsId?: number; resourceType: string; url: string }) {
  return Boolean(details.webContentsId !== undefined && blocked.get(details.webContentsId)?.has(details.resourceType) && !VERIFY_URL.test(details.url))
}

function blockResources(window: WindowLike, kinds: BlockedKind[]) {
  const contents = window.webContents
  const id = contents.id
  blocked.set(id, new Set(kinds))
  window.on('closed' as any, () => blocked.delete(id))
  const session = contents.session
  if (!session?.webRequest || hooked.has(session)) return
  // 一个 session 只能挂一个；这些登录分区别处都没有挂
  hooked.add(session)
  session.webRequest.onBeforeRequest((details: any, callback: (response: { cancel?: boolean }) => void) => callback({ cancel: shouldBlock(details) }))
}

/* ------------------------------------------------------------ 全软件共用的这一个 */

const gate = createHiddenPageGate()
export const openHiddenPage = gate.open
export const touchHiddenPage = gate.touch
export const hiddenPageStats = gate.stats
/** 同一个网页上的事一件件来，用户点的先 */
export const pageTurn = gate.turn
export const userWaiting = gate.userWaiting
export const onPageQueue = gate.onQueue
registerPageDesk({ cancel: gate.cancel, promote: gate.promote })

/** 载入网址最多等这么久：页面有长连接时 loadURL 可能一直不结束，位置就一直占着 */
export async function loadWithin(window: Pick<BrowserWindow, 'loadURL'>, url: string, ms = 60_000) {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([window.loadURL(url).catch(() => undefined), new Promise((resolve) => { timer = setTimeout(resolve, ms) })])
  clearTimeout(timer)
}
