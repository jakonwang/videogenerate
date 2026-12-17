import { ref } from 'vue'

/**
 * 数据页面「先给上次的内容，后台再更新」。
 *
 * 离开页面再回来、切回看过的天数或店铺时，马上有内容可看，不用等重算；最新数据一到就换上。
 * 电脑端另外存一份在本机（见 restorePageCache），重启后第一次打开也有上次的内容；网页和手机只放内存。
 * 退出账号就清空。
 */
const MAX_ENTRIES = 60
const pages = new Map<string, unknown>()
/** 退出账号后还没回来的请求，结果不能再存进来 */
let epoch = 0

/** 重启前存下的内容，还没被用到：用到时才解析，不拖慢启动 */
const saved = new Map<string, string>()

export function recallPage<T>(key: string): T | undefined {
  const text = saved.get(key)
  if (text !== undefined) {
    saved.delete(key)
    if (!pages.has(key)) {
      try { pages.set(key, JSON.parse(text)) } catch { /* 存坏了就当没有 */ }
    }
  }
  return pages.get(key) as T | undefined
}

export function rememberPage(key: string, value: unknown) {
  pages.delete(key)
  saved.delete(key)
  pages.set(key, value)
  storeLater(key)
  if (pages.size > MAX_ENTRIES) pages.delete(pages.keys().next().value as string)
}

/** 退出或换账号时清空，别让下一个账号看到上一个账号的数据 */
export function clearPageCache() {
  epoch += 1
  pages.clear()
  saved.clear()
  waiting.clear()
  if (disk) void disk.clear().catch(() => undefined)
}

/* ---------------------------------------------------------------- 电脑端：存一份在本机 */

export type PageDisk = {
  load(): Promise<Array<{ key: string; text: string; at: number }>>
  save(entry: { key: string; text: string; at: number }): Promise<void>
  remove(key: string): Promise<void>
  clear(): Promise<void>
}
/** 太旧的不再拿出来；太大的不存（几 MB 的内容存和读都会卡一下） */
const DISK_MAX_AGE_MS = 3 * 24 * 60 * 60_000
const DISK_MAX_CHARS = 3_000_000
const DISK_DELAY_MS = 4_000
let disk: PageDisk | null = null
const waiting = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined

function storeLater(key: string) {
  if (!disk) return
  waiting.add(key)
  // 几秒内反复更新的只存最后一次；一次只存一块，别挤在一起卡住页面
  timer ||= setTimeout(storeNext, DISK_DELAY_MS)
}

function storeNext() {
  timer = undefined
  const key = waiting.values().next().value as string | undefined
  if (!disk || key === undefined) return
  waiting.delete(key)
  const text = pages.has(key) ? toText(pages.get(key)) : undefined
  void (text === undefined ? disk.remove(key) : disk.save({ key, text, at: Date.now() })).catch(() => undefined)
  if (waiting.size) timer = setTimeout(storeNext, 200)
}

/** 存不准的（Map、日期这些存成文字会变样）和太大的都不存 */
function toText(value: unknown): string | undefined {
  try {
    const text = JSON.stringify(value, function (this: Record<string, unknown>, name, item) {
      if (item instanceof Map || item instanceof Set || this[name] instanceof Date) throw new Error('unsupported')
      return item
    })
    return text && text.length <= DISK_MAX_CHARS ? text : undefined
  } catch {
    return undefined
  }
}

/** 启动时调用一次：把上次存的内容读回来。读不到不影响使用 */
export async function restorePageCache(store: PageDisk) {
  disk = store
  const startedIn = epoch
  try {
    const entries = await store.load()
    if (startedIn !== epoch) return
    const usable = entries.filter((entry) => Date.now() - entry.at < DISK_MAX_AGE_MS).sort((a, b) => b.at - a.at)
    const keep = new Set(usable.slice(0, MAX_ENTRIES).map((entry) => entry.key))
    for (const entry of entries) {
      if (!keep.has(entry.key)) void store.remove(entry.key).catch(() => undefined)
      else if (!pages.has(entry.key)) saved.set(entry.key, entry.text)
    }
  } catch { /* 本机存储不可用就只用内存 */ }
}

export function indexedDbPageDisk(): PageDisk {
  const wait = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  let opened: Promise<IDBDatabase> | undefined
  const open = () => (opened ||= (() => {
    const request = indexedDB.open('klipmill-pages', 1)
    request.onupgradeneeded = () => { request.result.createObjectStore('pages', { keyPath: 'key' }) }
    return wait(request)
  })())
  const store = async (mode: IDBTransactionMode) => (await open()).transaction('pages', mode).objectStore('pages')
  return {
    load: async () => await wait((await store('readonly')).getAll()),
    save: async (entry) => { await wait((await store('readwrite')).put(entry)) },
    remove: async (key) => { await wait((await store('readwrite')).delete(key)) },
    clear: async () => { await wait((await store('readwrite')).clear()) },
  }
}

/**
 * 一块内容一个加载器。`run` 先用上次的内容填上，再取最新的；
 * 快速切换时，先发出去、后回来的旧请求会被丢掉，不会盖住新的。
 */
export function usePageLoader() {
  const loading = ref(false)
  let sequence = 0
  let shownKey = ''

  /** 返回 true 表示拿到并换上了最新内容；被后来的请求取代时返回 false */
  async function run<T>(key: string, fetch: () => Promise<T>, apply: (value: T, fresh: boolean) => void): Promise<boolean> {
    const mine = ++sequence
    const startedIn = epoch
    loading.value = true
    // 同一份内容正在屏幕上时不用再填一遍（避免把正在改的输入框冲掉）
    const last = key === shownKey ? undefined : recallPage<T>(key)
    if (last !== undefined) {
      // 升级后内容格式可能变了：旧内容摆不上就算了，等最新的
      try { apply(last, false) } catch { pages.delete(key) }
      shownKey = key
    }
    try {
      const value = await fetch()
      if (startedIn === epoch) rememberPage(key, value)
      if (mine !== sequence) return false
      apply(value, true)
      shownKey = key
      return true
    } catch (error) {
      if (mine !== sequence) return false
      throw error
    } finally {
      if (mine === sequence) loading.value = false
    }
  }

  return { loading, run }
}
