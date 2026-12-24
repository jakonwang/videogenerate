import { parseBigIdJson } from '../../../shared/bigId'
import { BrowserWindow, session, type Cookie, type WebContents } from 'electron'
import { API_ONLY, loadWithin, openHiddenPage, pageFlow, pageTurn, touchHiddenPage, type HiddenSlot } from '../../lib/hiddenPages'
import type { ElectronCookieDetails } from './cookies'
import { backendOf, backendUrl, isAffiliatePage, isOffline, otherBackend, type Backend, type ShopTarget } from './backend'
export { backendOf, isAffiliatePage, otherBackend, sellerOrigin, type Backend, type ShopTarget } from './backend'

export const CREATOR_HUB_PARTITION_PREFIX = 'persist:tiktok-creator-hub-'
// Plain Chrome UA that matches the embedded Chromium version, so it agrees with the Sec-CH-UA client hints.
export const USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${(process.versions.chrome || '132.0.0.0').split('.')[0]}.0.0.0 Safari/537.36`
const COOKIE_DOMAINS = ['tiktok.com', 'tiktokshop.com', 'tiktokglobalshop.com', 'tiktok-shops.com']

export function partitionFor(id: string) {
  return `${CREATOR_HUB_PARTITION_PREFIX}${id.replace(/[^a-zA-Z0-9._-]/g, '_')}`
}

/** 每个店用过能用的后台，下次先试它 */
const workingBackend = new Map<string, Backend>()

export function backendFor(target: ShopTarget): Backend {
  // KM_CREATOR_HUB_BACKEND=seller：排查用，强制先走卖家中心
  if (process.env.KM_CREATOR_HUB_BACKEND === 'seller') return 'seller'
  return workingBackend.get(target.id) || 'affiliate'
}

let backendListener: ((id: string, backend: Backend) => void) | undefined

/** 店铺保存过的后台（启动时由店铺记录灌进来） */
export function setKnownBackend(id: string, backend: Backend | undefined) {
  if (backend && !workingBackend.has(id)) workingBackend.set(id, backend)
}

/** 换后台时通知（店铺页要显示当前走的是哪边） */
export function onBackendFound(listener: (id: string, backend: Backend) => void) {
  backendListener = listener
}

export function rememberBackend(target: ShopTarget, url: string) {
  const backend = backendOf(url)
  if (backend && workingBackend.get(target.id) !== backend) {
    workingBackend.set(target.id, backend)
    console.log('[creator-hub] backend', { shop: target.id, backend })
    try { backendListener?.(target.id, backend) } catch { /* 记录失败不影响当前操作 */ }
  }
  return backend
}

export function affiliateUrl(target: ShopTarget, path = 'affiliate/platform/homepage', backend = backendFor(target)) {
  return backendUrl(target, path, backend)
}

const cookieHost = (cookie: Cookie) => String(cookie.domain || '').replace(/^\./, '')
const cookieUrl = (cookie: Cookie) => `https://${cookieHost(cookie)}${cookie.path || '/'}`

/** 这个店现在的登录 Cookie（只在内存里，换登录失败时放回去） */
export async function snapshotCookies(id: string): Promise<Cookie[]> {
  const all = await session.fromPartition(partitionFor(id)).cookies.get({})
  return all.filter((cookie) => COOKIE_DOMAINS.some((item) => cookieHost(cookie) === item || cookieHost(cookie).endsWith(`.${item}`)))
}

async function removeCookies(id: string) {
  const ses = session.fromPartition(partitionFor(id))
  for (const cookie of await snapshotCookies(id)) await ses.cookies.remove(cookieUrl(cookie), cookie.name).catch(() => undefined)
}

/** 把 snapshotCookies 记下的登录原样放回去 */
export async function restoreCookies(id: string, cookies: Cookie[]) {
  closeKept(id)
  const ses = session.fromPartition(partitionFor(id))
  await removeCookies(id).catch(() => undefined)
  let failed = 0
  for (const cookie of cookies) {
    await ses.cookies.set({
      url: cookieUrl(cookie),
      name: cookie.name,
      value: cookie.value,
      domain: cookie.hostOnly ? undefined : cookie.domain,
      path: cookie.path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      sameSite: cookie.sameSite,
      expirationDate: cookie.session ? undefined : cookie.expirationDate,
    }).catch(() => { failed += 1 })
  }
  await ses.cookies.flushStore().catch(() => undefined)
  console.warn('[creator-hub] previous login restored', { total: cookies.length, failed })
}

export async function replaceCookies(id: string, cookies: ElectronCookieDetails[]) {
  closeKept(id)
  const ses = session.fromPartition(partitionFor(id))
  await removeCookies(id)
  const failedNames: string[] = []
  for (const cookie of cookies) {
    try { await ses.cookies.set(cookie) } catch (error) {
      failedNames.push(cookie.name)
      // Names and reasons only: cookie values are credentials and are never logged.
      console.warn('[creator-hub] cookie rejected', { name: cookie.name, domain: cookie.domain || new URL(cookie.url).host, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  await ses.cookies.flushStore().catch(() => undefined)
  console.log('[creator-hub] cookies applied', { total: cookies.length, failed: failedNames.length, failedNames })
  if (failedNames.length === cookies.length) throw new Error('CREATOR_HUB_COOKIE_SET_FAILED')
  return { set: cookies.length - failedNames.length, failed: failedNames.length }
}

export async function clearShopSession(id: string) {
  closeKept(id)
  await session.fromPartition(partitionFor(id)).clearStorageData().catch(() => undefined)
}

/**
 * Opens a hidden window on the shop's affiliate page, runs `task`, then closes it.
 * next：长任务在两步之间叫一下，网页太大或别的事在排队就关掉重开，返回接着用的网页。
 */
export function withAffiliatePage<T>(target: ShopTarget, path: string, task: (contents: WebContents, next: () => Promise<WebContents>) => Promise<T>): Promise<T> {
  return pageFlow(async () => {
    let page = await openAffiliate(target, path)
    try {
      return await task(page.window.webContents, async () => {
        if (!page.window.isDestroyed() && !page.slot.tired() && !page.slot.wanted()) return page.window.webContents
        if (!page.window.isDestroyed()) page.window.destroy()
        page.slot.release()
        page = await openAffiliate(target, path)
        return page.window.webContents
      })
    } finally {
      if (!page.window.isDestroyed()) page.window.destroy()
      page.slot.release()
    }
  })
}

/** 记住主页面是不是因为没网打不开：那不是登录失效，不能让用户白白去重新导 Cookie */
function watchOffline(window: BrowserWindow) {
  let last = false
  let count = 0
  window.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !isOffline(description)) return
    if (!last) count += 1
    last = true
  })
  return {
    begin: () => { last = false },
    failed: () => last,
    /** 两个后台都因为没网打不开 */
    always: () => count >= 2,
  }
}

async function openAffiliate(target: ShopTarget, path: string) {
  const { window, slot } = await openHiddenPage('creator-hub', () => new BrowserWindow({
    show: false,
    width: 1280,
    height: 860,
    webPreferences: { partition: partitionFor(target.id), contextIsolation: true, nodeIntegration: false, sandbox: true },
  }), { block: API_ONLY })
  window.webContents.setUserAgent(USER_AGENT)
  window.webContents.setAudioMuted(true)
  const net = watchOffline(window)
  try {
    // 先试上次能用的后台，不行再试另一个（联盟中心关了或这个店还没迁过去）
    let landed = ''
    const first = backendFor(target)
    for (const backend of [first, otherBackend(first)]) {
      net.begin()
      await loadWithin(window, affiliateUrl(target, path, backend))
      if (window.isDestroyed()) throw new Error('CREATOR_HUB_PAGE_CLOSED')
      // Let the page's own request SDK initialise before issuing API calls.
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const finalUrl = window.webContents.getURL()
      landed = (() => { try { const url = new URL(finalUrl); return `${url.host}${url.pathname}` } catch { return finalUrl || 'blank' } })()
      console.log('[creator-hub] page loaded', { requested: path, backend, landed })
      if (!net.failed() && rememberBackend(target, finalUrl)) return { window, slot }
    }
    if (net.always()) throw new Error('OUTREACH_PAGE_OFFLINE')
    throw new Error(`CREATOR_HUB_LOGIN_EXPIRED:redirect ${landed}`)
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    slot.release()
    throw error
  }
}

/**
 * 常驻的隐藏后台页（每个店一个）：达人广场翻页、快速选人、导入时一直用它，不用每次重开（开一次要好几秒）。
 * 同一个店的任务排队一个个跑；90 秒没用、或别的事要用网页时就关掉（总闸门见 lib/hiddenPages）。
 */
type KeptPage = { window: BrowserWindow; slot: HiddenSlot }
const keptPages = new Map<string, KeptPage>()
const keptOwner = (id: string) => `kept:${id}`
/** 用这么多次就换个新网页 */
const KEPT_USES = 60

function closeKept(id: string) {
  const kept = keptPages.get(id)
  keptPages.delete(id)
  if (kept && !kept.window.isDestroyed()) kept.window.destroy()
  kept?.slot.release()
}

async function openKept(target: ShopTarget): Promise<KeptPage> {
  const { window, slot } = await openHiddenPage('creator-hub-kept', () => new BrowserWindow({
    show: false,
    width: 1280,
    height: 860,
    webPreferences: { partition: partitionFor(target.id), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  }), { block: API_ONLY, maxSteps: KEPT_USES, owner: keptOwner(target.id) })
  window.webContents.setUserAgent(USER_AGENT)
  window.webContents.setAudioMuted(true)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const net = watchOffline(window)
  let landed = ''
  const first = backendFor(target)
  for (const backend of [first, otherBackend(first)]) {
    net.begin()
    // 只要页面骨架好了就能发接口请求，不用等卖家中心整页加载完（整页要 10 秒以上）
    const startedAt = Date.now()
    const ready = new Promise<void>((resolve) => {
      // did-navigate：主页面的跳转（含服务器重定向）已经落地，地址是最终地址，页面里已经能跑脚本
      const failed = (_event: unknown, code: number, _description: string, _url: string, isMainFrame: boolean) => { if (isMainFrame && code !== -3) done() }
      const done = () => { clearTimeout(timer); window.webContents.off('did-navigate', done); window.webContents.off('did-fail-load', failed); resolve() }
      const timer = setTimeout(done, 20_000)
      window.webContents.on('did-navigate', done)
      window.webContents.on('did-fail-load', failed)
    })
    void window.loadURL(affiliateUrl(target, 'affiliate/creator', backend)).catch(() => undefined)
    await ready
    await new Promise((resolve) => setTimeout(resolve, 1200))
    if (window.isDestroyed()) throw new Error('CREATOR_HUB_PAGE_CLOSED')
    console.log('[creator-hub] kept page opened', { backend, ms: Date.now() - startedAt, url: window.webContents.getURL().split('?')[0] })
    const finalUrl = window.webContents.getURL()
    landed = (() => { try { const url = new URL(finalUrl); return `${url.host}${url.pathname}` } catch { return finalUrl || 'blank' } })()
    if (!net.failed() && rememberBackend(target, finalUrl)) return { window, slot }
  }
  window.destroy()
  if (net.always()) throw new Error('OUTREACH_PAGE_OFFLINE')
  throw new Error(`CREATOR_HUB_LOGIN_EXPIRED:redirect ${landed}`)
}

async function runKept<T>(target: ShopTarget, task: (contents: WebContents) => Promise<T>): Promise<T> {
  let kept = keptPages.get(target.id)
  kept?.slot.busy()
  if (!kept || kept.window.isDestroyed()) {
    kept = await openKept(target)
    const { window } = kept
    keptPages.set(target.id, kept)
    window.on('closed', () => { if (keptPages.get(target.id)?.window === window) keptPages.delete(target.id) })
  }
  try {
    return await task(kept.window.webContents)
  } catch (error) {
    // 登录失效 / 页面坏了：关掉，下次重新开
    if (/LOGIN_EXPIRED|PAGE_CLOSED|BAD_JSON/.test(String((error as Error)?.message))) closeKept(target.id)
    throw error
  } finally {
    const still = keptPages.get(target.id)
    still?.slot.step()
    if (still?.slot.tired()) closeKept(target.id)
    else still?.slot.idle(() => closeKept(target.id))
  }
}

export function withKeptPage<T>(target: ShopTarget, task: (contents: WebContents) => Promise<T>): Promise<T> {
  return pageTurn(keptOwner(target.id), () => pageFlow(() => runKept(target, task)))
}

export function closeKeptPages() {
  for (const id of [...keptPages.keys()]) closeKept(id)
}

/**
 * Calls an affiliate API from inside the logged-in page, so the request carries the
 * page's own cookies and request signing. Read-only endpoints only.
 */
export async function pageApi(contents: WebContents, input: { method: 'GET' | 'POST'; path: string; query?: Record<string, string>; body?: unknown }) {
  if (!/^\/api\/(v1\/(affiliate|oec\/affiliate)|oec\/pay\/statement\/order\/seller)\//.test(input.path)) throw new Error('CREATOR_HUB_API_PATH_NOT_ALLOWED')
  touchHiddenPage(contents)
  const query = new URLSearchParams({ user_language: 'vi-VN', aid: '4331', app_name: 'i18n_ecom_alliance', device_platform: 'web', ...(input.query || {}) })
  const request = { method: input.method, url: `${input.path}?${query.toString()}`, body: input.body == null ? null : JSON.stringify(input.body) }
  const script = `new Promise((resolve) => {
    const req = ${JSON.stringify(request)};
    const xhr = new XMLHttpRequest();
    xhr.open(req.method, location.origin + req.url);
    xhr.timeout = 30000;
    if (req.body) xhr.setRequestHeader('content-type', 'application/json');
    xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => resolve({ status: 0, text: '' });
    xhr.ontimeout = () => resolve({ status: -1, text: '' });
    xhr.send(req.body);
  })`
  // 用 mainFrame：webContents.executeJavaScript 会等整页加载完才执行，卖家中心要多等 10 秒
  const result = await Promise.race([
    contents.mainFrame.executeJavaScript(script, true) as Promise<{ status: number; text: string }>,
    new Promise<{ status: number; text: string }>((resolve) => setTimeout(() => resolve({ status: -1, text: '' }), 40_000)),
  ])
  if (result.status === 401 || result.status === 403) throw new Error(`CREATOR_HUB_LOGIN_EXPIRED:http ${result.status}`)
  if (result.status !== 200) throw new Error(`CREATOR_HUB_API_HTTP_${result.status}`)
  try {
    return parseBigIdJson(result.text)
  } catch {
    throw new Error('CREATOR_HUB_API_BAD_JSON')
  }
}

let visibleWindows = new Map<string, BrowserWindow>()

/** Shows the shop's affiliate backend for manual work (approve / ship samples stays there). */
export async function openBackend(target: ShopTarget, path?: string) {
  let window = visibleWindows.get(target.id)
  if (!window || window.isDestroyed()) {
    window = new BrowserWindow({ width: 1320, height: 900, show: true, title: 'TikTok Shop Affiliate', webPreferences: { partition: partitionFor(target.id), contextIsolation: true, nodeIntegration: false, sandbox: true } })
    window.webContents.setUserAgent(USER_AGENT)
    window.on('closed', () => { visibleWindows.delete(target.id) })
    visibleWindows.set(target.id, window)
  }
  await window.loadURL(affiliateUrl(target, path)).catch(() => undefined)
  if (!rememberBackend(target, window.webContents.getURL())) {
    await window.loadURL(affiliateUrl(target, path, otherBackend(backendFor(target)))).catch(() => undefined)
    rememberBackend(target, window.webContents.getURL())
  }
  window.show()
  window.focus()
  return { url: window.webContents.getURL(), loggedIn: isAffiliatePage(window.webContents.getURL()), backend: backendOf(window.webContents.getURL()) }
}

export function closeBackend(id: string) {
  const window = visibleWindows.get(id)
  if (window && !window.isDestroyed()) window.close()
  visibleWindows.delete(id)
}

export function closeAllBackends() {
  for (const window of visibleWindows.values()) if (!window.isDestroyed()) window.close()
  visibleWindows = new Map()
}
