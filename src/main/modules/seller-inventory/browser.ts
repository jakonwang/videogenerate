import { BrowserWindow, type WebContents } from 'electron'
import { API_ONLY, loadWithin, openHiddenPage, touchHiddenPage, type HiddenSlot } from '../../lib/hiddenPages'
import { partitionFor } from '../tiktok-creator-hub/browser'
import { NEEDS_VERIFY, sellerPace } from './sellerPace'

/**
 * Seller center access for one shop. The shop's login lives in the same session partition as the
 * creator hub (cookies are on `.tiktok.com`), so a shop added there works here too.
 */

const USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${(process.versions.chrome || '132.0.0.0').split('.')[0]}.0.0.0 Safari/537.36`

/** Read-only seller center endpoints this module may call. */
const ALLOWED_PATHS = [
  '/api/v1/seller/workbench/get_all_sellers',
  '/api/v1/product/local/products/list',
  '/api/v1/product/local/product/skus/list',
  '/api/v1/product/local/product/get',
  '/api/fulfillment/order/list',
  '/api/v2/insights/seller/ttp/product/sku/list',
  '/api/v2/insights/seller/unified/query/us_overview_stats',
  '/api/v4/insights/seller/shop/product/card/list',
  '/api/v1/seller/home_task/get',
  '/api/v1/seller/growth_center/performance/list',
  '/api/v1/seller/growth_center/violation/overview/get',
  '/api/v1/pay/statement/order/list',
]

/** 页面上正显示着滑块验证 */
const VERIFY_SHOWN = `[...document.querySelectorAll('#captcha_container, .captcha_verify_container')].some((box) => box.offsetWidth > 0)`

export type SellerTarget = { shopKey: string; region: string }

export function sellerOrigin(region: string) {
  const code = String(region || 'VN').trim().toLowerCase().replace(/[^a-z]/g, '') || 'vn'
  return `https://seller-${code}.tiktok.com`
}

export function isLoginUrl(url: string) {
  try {
    const parsed = new URL(url)
    return !/^seller-[a-z]+\.tiktok\.com$/.test(parsed.host) || /\/account\/(login|register)|\/login/i.test(parsed.pathname)
  } catch {
    return true
  }
}

/** 一个网页发这么多次请求就换个新的 */
const PAGE_REQUESTS = 200

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** One hidden window per sync; pages are switched with `open()` so each API runs on its own page. */
export class SellerSession {
  private window: BrowserWindow | null = null
  private currentPath = ''
  private recovering: Promise<void> | null = null
  private slot: HiddenSlot | null = null
  private opening: Promise<BrowserWindow> | null = null
  private renewing: Promise<void> | null = null
  private inflight = 0
  private drained: (() => void) | null = null
  private closed = false

  /** extraPaths：别的模块（一键上新发布）自己声明要用的接口，这里的只读清单不变 */
  constructor(
    private readonly target: SellerTarget,
    private readonly extraPaths: readonly string[] = [],
    /** 只读的长同步：每次请求都是独立的，网页太大或别的事在排队时，可以在两次请求之间关掉重开 */
    private readonly longRead = false,
  ) {}

  /** 等位置、开窗口；同时要的只开一个 */
  private async ensureWindow(): Promise<BrowserWindow> {
    if (this.window && !this.window.isDestroyed()) return this.window
    this.opening ??= (async () => {
      const { window, slot } = await openHiddenPage('seller-center', () => new BrowserWindow({
        show: false,
        width: 1366,
        height: 900,
        webPreferences: { partition: partitionFor(this.target.shopKey), contextIsolation: true, nodeIntegration: false, sandbox: true },
      }), { block: API_ONLY, maxSteps: PAGE_REQUESTS, owner: `seller:${this.target.shopKey}` })
      if (this.closed) {
        window.destroy()
        slot.release()
        throw new Error('SELLER_WINDOW_CLOSED')
      }
      window.webContents.setUserAgent(USER_AGENT)
      window.webContents.setAudioMuted(true)
      this.window = window
      this.slot = slot
      return window
    })().finally(() => { this.opening = null })
    return this.opening
  }

  private dropWindow() {
    if (this.window && !this.window.isDestroyed()) this.window.destroy()
    this.slot?.release()
    this.window = null
    this.slot = null
  }

  /**
   * 两步之间叫一下：网页太大、用得够多，或别的事排队等了一阵，就关掉重开。
   * 有请求还没回来时先等它们回来，新的请求排在重开后面。
   */
  async between() {
    if (this.renewing) return await this.renewing
    if (this.closed || this.opening || this.recovering || !this.currentPath || !this.slot) return
    const lost = !this.window || this.window.isDestroyed()
    if (!lost && !this.slot.tired() && !this.slot.wanted()) return
    this.renewing = (async () => {
      if (this.inflight) await new Promise<void>((resolve) => { this.drained = resolve })
      if (this.closed) throw new Error('SELLER_WINDOW_CLOSED')
      this.dropWindow()
      await this.open(this.currentPath)
    })().finally(() => { this.renewing = null })
    await this.renewing
  }

  /** 先放着不用：别的事要用网页时会调用 onEvict 关掉；太大了就直接关 */
  rest(onEvict: () => boolean) {
    if (this.slot?.tired()) onEvict()
    else this.slot?.idle(onEvict)
  }

  wake() {
    this.slot?.busy()
  }

  get contents(): WebContents {
    if (!this.window || this.window.isDestroyed()) throw new Error('SELLER_WINDOW_CLOSED')
    return this.window.webContents
  }

  async open(path: string) {
    this.currentPath = path
    const window = await this.ensureWindow()
    const url = `${sellerOrigin(this.target.region)}${path}${path.includes('?') ? '&' : '?'}shop_region=${encodeURIComponent(this.target.region.toUpperCase())}`
    touchHiddenPage(window.webContents)
    await loadWithin(window, url)
    // The page installs its request-signing SDK on load; give it a moment before calling APIs.
    await wait(2500)
    if (window.isDestroyed()) throw new Error('SELLER_WINDOW_CLOSED')
    const landed = window.webContents.getURL()
    if (isLoginUrl(landed)) throw new Error('SELLER_LOGIN_REQUIRED')
  }

  /**
   * Calls a seller API with the page's own `fetch`, which carries the session cookies and the
   * page's request signing.
   */
  async api(input: { method: 'GET' | 'POST' | 'PUT'; path: string; query?: Record<string, string>; body?: unknown; headers?: Record<string, string>; timeoutMs?: number }) {
    if (!ALLOWED_PATHS.includes(input.path) && !this.extraPaths.includes(input.path)) throw new Error('SELLER_API_PATH_NOT_ALLOWED')
    await sellerPace.wait(this.target.shopKey, input.path)
    if (this.longRead) await this.between()
    // 同时发的另一个请求正在让网页重开：等它开好
    while (this.renewing) await this.renewing
    this.inflight += 1
    this.slot?.step()
    try {
      return await this.request(input)
    } finally {
      this.inflight -= 1
      if (!this.inflight) { this.drained?.(); this.drained = null }
    }
  }

  private async request(input: { method: 'GET' | 'POST' | 'PUT'; path: string; query?: Record<string, string>; body?: unknown; headers?: Record<string, string>; timeoutMs?: number }) {
    touchHiddenPage(this.contents)
    const query = new URLSearchParams({ locale: 'vi-VN', language: 'vi-VN', aid: '4068', app_name: 'i18n_ecom_shop', device_platform: 'web', ...(input.query || {}) })
    const request = {
      method: input.method,
      url: `${input.path}?${query.toString()}`,
      headers: { ...(input.body == null ? {} : { 'content-type': 'application/json' }), ...(input.headers || {}) },
      body: input.body == null ? null : JSON.stringify(input.body),
      timeoutMs: input.timeoutMs ?? 30_000,
    }
    const script = `(async () => {
      const req = ${JSON.stringify(request)};
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), req.timeoutMs);
      let watch;
      try {
        const init = { method: req.method, credentials: 'include', headers: req.headers, signal: controller.signal };
        if (req.body) init.body = req.body;
        // 要求拖滑块时，网页会一直等人拖，请求不会有结果
        const verify = new Promise((resolve) => { const from = Date.now(); watch = setInterval(() => { if (Date.now() - from > 3000 && ${VERIFY_SHOWN}) resolve(null); }, 500); });
        const response = await Promise.race([window.fetch(req.url, init), verify]);
        if (!response) return { status: -2, text: '', url: location.href };
        return { status: response.status, text: await response.text(), url: location.href };
      } catch (error) {
        return { status: 0, text: String(error && error.message || error), url: location.href };
      } finally {
        clearTimeout(timer);
        clearInterval(watch);
      }
    })()`
    // The page's own request wrapper can stop answering; never wait longer than the request timeout.
    let timer: ReturnType<typeof setTimeout> | null = null
    const hardLimit = new Promise<{ status: number; text: string; url: string }>((resolve) => {
      timer = setTimeout(() => resolve({ status: -1, text: '', url: this.window?.webContents.getURL() || '' }), request.timeoutMs + 10_000)
    })
    const result = await Promise.race([this.contents.executeJavaScript(script, true) as Promise<{ status: number; text: string; url: string }>, hardLimit])
    if (timer) clearTimeout(timer)
    if (result.status === -2) {
      console.warn('[seller-inventory] 平台要求滑块验证，先歇一会儿', this.target.shopKey, input.path)
      sellerPace.rest(this.target.shopKey)
      // 重新打开网页，丢掉那个还在等的请求：不能等验证过了又自己发出去
      await this.recover()
      throw new Error(NEEDS_VERIFY)
    }
    if (isLoginUrl(result.url) || result.status === 401 || result.status === 403) throw new Error('SELLER_LOGIN_REQUIRED')
    if (result.status !== 200) throw Object.assign(new Error(`SELLER_API_HTTP_${result.status}`), { detail: result.text.slice(0, 400) })
    try {
      return JSON.parse(result.text) as unknown
    } catch {
      throw Object.assign(new Error('SELLER_API_BAD_JSON'), { detail: result.text.slice(0, 400) })
    }
  }

  /** Reloads the current page so a stuck request layer starts fresh; concurrent callers share one reload. */
  async recover() {
    if (!this.currentPath) return
    this.recovering ??= this.open(this.currentPath).catch(() => undefined).finally(() => { this.recovering = null })
    await this.recovering
  }

  close() {
    this.closed = true
    this.dropWindow()
  }
}

const visibleWindows = new Map<string, BrowserWindow>()

/** Shows the shop's seller center so the user can log in or check something by hand. */
export async function openSellerCenter(target: SellerTarget, path = '/homepage') {
  let window = visibleWindows.get(target.shopKey)
  if (!window || window.isDestroyed()) {
    window = new BrowserWindow({ width: 1366, height: 900, show: true, title: 'TikTok Shop Seller Center', webPreferences: { partition: partitionFor(target.shopKey), contextIsolation: true, nodeIntegration: false, sandbox: true } })
    window.webContents.setUserAgent(USER_AGENT)
    window.on('closed', () => visibleWindows.delete(target.shopKey))
    visibleWindows.set(target.shopKey, window)
  }
  await window.loadURL(`${sellerOrigin(target.region)}${path}`).catch(() => undefined)
  window.show()
  window.focus()
  return { loggedIn: !isLoginUrl(window.webContents.getURL()) }
}
