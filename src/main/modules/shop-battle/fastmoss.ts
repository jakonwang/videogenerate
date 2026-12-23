import { BrowserWindow, type WebContents } from 'electron'
import { MEDIA_ONLY, openHiddenPage, pageFlow, touchHiddenPage } from '../../lib/hiddenPages'
import {
  BATTLE_PRODUCT_APIS,
  candidatesFromSearch,
  captureKey,
  captureVerdict,
  factsFromCaptures,
  historyEndDates,
  parseCaptureUrl,
  topProductIds,
  type BattleCapture,
  type BattleShopCandidate,
  type FastmossStatus,
} from '../../../shared/shopBattle'

/**
 * FastMoss 的接口带页面自己算的签名，软件不去仿造请求：
 * 只打开用户登录过的页面，让页面自己加载，软件在旁边读它拿到的结果。
 * 直接发请求会触发 FastMoss 的安全验证，所以这里没有任何主动调用接口的代码。
 */
const PARTITION = 'persist:fastmoss'
const ORIGIN = 'https://www.fastmoss.com'
const USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${(process.versions.chrome || '132.0.0.0').split('.')[0]}.0.0.0 Safari/537.36`

export class FastmossLoginError extends Error {}
export class FastmossVerifyError extends Error {}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const debug = (...args: unknown[]) => { if (process.env.KLIPMILL_FASTMOSS_DEBUG) console.log('[fastmoss]', ...args) }

function createWindow(show: boolean) {
  const window = new BrowserWindow({
    show,
    width: 1360,
    height: 900,
    title: 'FastMoss',
    autoHideMenuBar: true,
    webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  })
  window.webContents.setUserAgent(USER_AGENT)
  window.webContents.setAudioMuted(true)
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/([a-z0-9-]+\.)?fastmoss\.com\//i.test(url)) void window.loadURL(url).catch(() => undefined)
    return { action: 'deny' }
  })
  return window
}

type Seen = { url: string; body: unknown }

/** 读页面自己发出的接口返回（只读，不改请求） */
async function watchResponses(contents: WebContents, onResponse: (seen: Seen) => void) {
  const dbg = contents.debugger
  if (!dbg.isAttached()) dbg.attach('1.3')
  const pending = new Map<string, string>()
  dbg.on('message', (_event, method: string, params: { requestId?: string; response?: { url?: string } }) => {
    const requestId = String(params?.requestId || '')
    if (method === 'Network.responseReceived') {
      const url = String(params.response?.url || '')
      if (/^https:\/\/([a-z0-9-]+\.)?fastmoss\.com\/api\//i.test(url)) pending.set(requestId, url)
      return
    }
    if (method !== 'Network.loadingFinished') return
    const url = pending.get(requestId)
    if (!url) return
    pending.delete(requestId)
    void dbg.sendCommand('Network.getResponseBody', { requestId }).then((result: { body?: string; base64Encoded?: boolean }) => {
      const text = result.base64Encoded ? Buffer.from(String(result.body || ''), 'base64').toString('utf8') : String(result.body || '')
      try {
        debug('response', url.replace(/[?&]_time=.*$/, '').slice(0, 130), text.slice(0, 40).replace(/\s+/g, ' '), (text.match(/"is_login":\s*\d/) || [''])[0])
        onResponse({ url, body: JSON.parse(text) })
      } catch {
        // 不是 JSON 的返回不管
      }
    }).catch((error) => debug('body failed', url.replace(/[?&]_time=.*$/, '').slice(0, 110), String(error).slice(0, 80)))
  })
  await dbg.sendCommand('Network.enable')
}

/** next(url)：两步之间叫一下。有用户在等就关掉让位，轮到了再开 url，返回新网页；不用让就返回 null */
type NextPage = (url: string) => Promise<WebContents | null>

function withHiddenPage<T>(url: string, onResponse: (seen: Seen) => void, task: (contents: WebContents, next: NextPage) => Promise<T>): Promise<T> {
  return pageFlow(() => hiddenPage(url, onResponse, task))
}

async function openWatched(url: string, onResponse: (seen: Seen) => void) {
  // 板块要滚到了才加载、还可能要过验证：图片不拦，只拦视频
  const page = await openHiddenPage('fastmoss', () => createWindow(false), { block: MEDIA_ONLY })
  const { window } = page
  debug('window created')
  try {
    // 调试通道要等页面进程起来才能用，先开一个空白页
    await window.loadURL('about:blank').catch(() => undefined)
    await watchResponses(window.webContents, onResponse)
    debug('watching')
    // 页面有长连接时 loadURL 迟迟不结束，最多等 20 秒就往下走
    await Promise.race([window.loadURL(url).catch(() => undefined), sleep(20_000)])
    debug('loaded', window.webContents.getURL())
    return page
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    page.slot.release()
    throw error
  }
}

async function hiddenPage<T>(url: string, onResponse: (seen: Seen) => void, task: (contents: WebContents, next: NextPage) => Promise<T>): Promise<T> {
  let page = await openWatched(url, onResponse)
  const close = () => {
    if (!page.window.isDestroyed()) page.window.destroy()
    page.slot.release()
  }
  try {
    return await task(page.window.webContents, async (nextUrl) => {
      if (!page.slot.tired() && !page.slot.wanted()) return null
      close()
      page = await openWatched(nextUrl, onResponse)
      return page.window.webContents
    })
  } finally {
    close()
  }
}

async function waitFor(check: () => boolean, timeoutMs: number, stop?: () => boolean) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check() || stop?.()) return check()
    await sleep(250)
  }
  return check()
}

/**
 * 登录状态只看账号接口（/api/user/）的返回。
 * 别的接口不可靠：国家列表这类公共接口登录了也返回 is_login: 0，会被误判成没登录。
 */
const loginFlag = (seen: Seen) => {
  if (!/^https:\/\/www\.fastmoss\.com\/api\/user\//i.test(seen.url)) return undefined
  const flag = (seen.body as { ext?: { is_login?: unknown } } | null)?.ext?.is_login
  return flag === undefined ? undefined : Number(flag) === 1
}

let lastStatus: FastmossStatus = { loggedIn: false, checkedAt: 0 }

export async function checkFastmossLogin(): Promise<FastmossStatus> {
  let loggedIn: boolean | undefined
  try {
    await withHiddenPage(`${ORIGIN}/zh/dashboard`, (seen) => {
      const flag = loginFlag(seen)
      if (flag !== undefined) loggedIn = flag
    }, () => waitFor(() => loggedIn !== undefined, 15_000))
    lastStatus = loggedIn === undefined
      ? { loggedIn: false, checkedAt: Date.now(), error: '没连上 FastMoss，请检查网络后重试' }
      : { loggedIn, checkedAt: Date.now() }
  } catch (error) {
    lastStatus = { loggedIn: false, checkedAt: Date.now(), error: error instanceof Error ? error.message : String(error) }
  }
  return lastStatus
}

export const fastmossStatus = () => lastStatus

let visible: BrowserWindow | null = null

/**
 * 打开 FastMoss 让用户自己登录或过验证；窗口关掉后返回最新登录状态。
 * closeOnLogin：检测到已登录就自动关窗口，用户不用自己关。
 */
export async function openFastmoss(path = '/zh/dashboard', options: { closeOnLogin?: boolean } = {}): Promise<FastmossStatus> {
  if (visible && !visible.isDestroyed()) {
    visible.focus()
  } else {
    visible = createWindow(true)
    const window = visible
    void (async () => {
      await window.loadURL('about:blank').catch(() => undefined)
      if (options.closeOnLogin) {
        let closing = false
        await watchResponses(window.webContents, (seen) => {
          if (closing || loginFlag(seen) !== true) return
          closing = true
          setTimeout(() => { if (!window.isDestroyed()) window.close() }, 1200)
        }).catch(() => undefined)
      }
      if (!window.isDestroyed()) await window.loadURL(`${ORIGIN}${path}`).catch(() => undefined)
    })()
  }
  const window = visible
  await new Promise<void>((resolve) => window.once('closed', () => resolve()))
  if (visible === window) visible = null
  return checkFastmossLogin()
}

export function closeFastmoss() {
  if (visible && !visible.isDestroyed()) visible.close()
  visible = null
}

export async function searchFastmossShops(words: string, region: string): Promise<BattleShopCandidate[]> {
  let result: BattleShopCandidate[] | undefined
  let guest = false
  let verify = false
  const url = `${ORIGIN}/zh/shop-marketing/search?region=${encodeURIComponent(region)}&words=${encodeURIComponent(words)}`
  await withHiddenPage(url, (seen) => {
    if (loginFlag(seen) === false) guest = true
    if (!/\/api\/shop\/v\d+\/search/i.test(seen.url)) return
    const verdict = captureVerdict(seen.body)
    if (verdict === 'verify') verify = true
    if (verdict === 'ok') result = candidatesFromSearch((seen.body as { data?: unknown }).data)
  }, () => waitFor(() => result !== undefined || verify, 20_000))
  if (verify) throw new FastmossVerifyError('FastMoss 要求安全验证')
  if (result === undefined) throw new Error(guest ? '还没登录 FastMoss，请先登录' : '没搜到结果，FastMoss 页面没有加载出来，请重试')
  return result
}

/**
 * 装到页面里的小工具：像人一样往下滚、点统计周期，让各板块自己加载。
 * 每一步之间留间隔，不抢着点。
 */
const PAGE_HELPERS = `(() => {
  if (window.__km) return true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const leaves = (label) => [...document.querySelectorAll('main *')].filter((el) => !el.children.length && el.textContent.trim() === label && el.offsetParent !== null);
  const isPeriod = (el) => {
    let box = el.parentElement;
    for (let i = 0; i < 3 && box; i += 1, box = box.parentElement) {
      if ([...box.querySelectorAll('*')].some((node) => !node.children.length && node.textContent.trim() === '近28天')) return true;
    }
    return false;
  };
  const dateInputs = () => [...document.querySelectorAll('main input[placeholder="开始日期"], main input[placeholder="结束日期"]')];
  window.__km = {
    async scrollAll() {
      const step = Math.max(400, Math.round(window.innerHeight * 0.8));
      for (let y = 0; y <= document.documentElement.scrollHeight; y += step) { window.scrollTo(0, y); await sleep(650); }
      window.scrollTo(0, 0);
      return true;
    },
    async clickAll(label, onlyPeriod, max) {
      let count = 0;
      for (const el of leaves(label)) {
        if (onlyPeriod && !isPeriod(el)) continue;
        if (max && count >= max) break;
        el.scrollIntoView({ block: 'center' });
        await sleep(450);
        el.click();
        count += 1;
        await sleep(1600);
      }
      return count;
    },
    dateValue(index) { const el = dateInputs()[index]; return el ? el.value : ''; },
    focusDate(index) {
      const el = dateInputs()[index];
      if (!el) return false;
      el.scrollIntoView({ block: 'center' });
      el.click(); el.focus(); el.select();
      return true;
    },
  };
  return true;
})()`

const inPage = (contents: WebContents, code: string) => (touchHiddenPage(contents), contents).executeJavaScript(`${PAGE_HELPERS} && ${code}`, true).catch((error) => { debug('page error', String(error)); return undefined })

/** 在页面的日期框里打字（和人手打一样，走键盘事件），第 index 个日期框 */
async function typeDate(contents: WebContents, index: number, text: string) {
  if (!(await inPage(contents, `window.__km.focusDate(${index})`))) return false
  const dbg = contents.debugger
  await sleep(400)
  for (const type of ['keyDown', 'keyUp']) await dbg.sendCommand('Input.dispatchKeyEvent', { type, key: 'a', code: 'KeyA', modifiers: 2, windowsVirtualKeyCode: 65 })
  await dbg.sendCommand('Input.insertText', { text })
  await sleep(350)
  for (const type of ['keyDown', 'keyUp']) await dbg.sendCommand('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await sleep(800)
  return true
}

export type ShopCaptureResult = { captures: BattleCapture[]; denied: string[] }
type CaptureOptions = { onStage?: (text: string) => void; cancelled?: () => boolean; allowGuest?: boolean; maxProducts?: number }

/**
 * 打开一家店的详情页，读它各板块加载出来的数据：
 * 1. 各板块近 28 天、近 90 天、全部时间；2. 用自选日期一年一年读开店以来的走势；3. 逐个打开爆款的商品详情页。
 */
export async function captureFastmossShop(sellerId: string, options: CaptureOptions = {}): Promise<ShopCaptureResult> {
  const captures = new Map<string, BattleCapture>()
  const denied = new Set<string>()
  const wantedProducts = new Set<string>()
  let guest = false
  let verify = false
  const list = () => [...captures.values()]
  // 中途登录失效也要停下：后面的接口都会被拒，接着读只会空跑
  const stopped = () => Boolean(options.cancelled?.()) || verify || (guest && !options.allowGuest)
  const shopUrl = `${ORIGIN}/zh/shop-marketing/detail/${encodeURIComponent(sellerId)}`
  await withHiddenPage(shopUrl, (seen) => {
    if (loginFlag(seen) === false) guest = true
    const parsed = parseCaptureUrl(seen.url)
    if (!parsed) return
    const verdict = captureVerdict(seen.body)
    if (verdict === 'verify') verify = true
    if (parsed.name.startsWith('product.')) {
      if (!wantedProducts.has(parsed.params.product_id) || !BATTLE_PRODUCT_APIS.includes(parsed.name.slice(8))) return
    } else if (parsed.sellerId && parsed.sellerId !== sellerId) return
    if (verdict === 'denied') denied.add(parsed.name)
    else if (verdict === 'ok') captures.set(captureKey(parsed.name, parsed.params), { name: parsed.name, params: parsed.params, data: (seen.body as { data?: unknown }).data })
  }, async (first, next) => {
    let contents = first
    options.onStage?.('正在打开店铺页')
    await waitFor(() => captures.has(captureKey('base', {})) || guest || verify, 20_000, options.cancelled)
    if (guest && !options.allowGuest) throw new FastmossLoginError('FastMoss 登录已失效，请重新登录')
    if (stopped()) return

    options.onStage?.('正在读商品、达人、直播数据')
    await inPage(contents, 'window.__km.scrollAll()')
    const clicks: Record<string, unknown> = {}
    clicks['近90天'] = await inPage(contents, `window.__km.clickAll('近90天', false)`)
    // 偶尔有板块点了没反应（页面还在忙）。成交渠道、品类这两块缺了近 90 天就切回近 28 天再点一遍
    const has90 = () => ['saleAnalysis', 'productAnalysis'].every((name) => list().some((item) => item.name === name && item.params.d_type === '90'))
    await waitFor(has90, 3000, stopped)
    if (!has90() && !stopped()) {
      await inPage(contents, `window.__km.clickAll('近28天', false)`)
      clicks['近90天（补）'] = await inPage(contents, `window.__km.clickAll('近90天', false)`)
      await waitFor(has90, 3000, stopped)
    }
    clicks['全部'] = await inPage(contents, `window.__km.clickAll('全部', true)`)
    const hasAllTimeGoods = () => list().some((item) => item.name === 'goods' && item.params.d_type === '-1' && (item.params.date_type ?? '-1') === '-1')
    await waitFor(hasAllTimeGoods, 4000, stopped)
    // 全时段商品榜是挑爆款的依据，没读到就再点一次
    if (!hasAllTimeGoods() && !stopped()) clicks['全部（补）'] = await inPage(contents, `window.__km.clickAll('全部', true)`)
    debug('clicks', JSON.stringify(clicks))
    if (stopped()) return

    options.onStage?.('正在读开店以来的走势')
    const lastDay = String((await inPage(contents, 'window.__km.dateValue(1)')) || '')
    const listedAt = (factsFromCaptures(list())?.listedAt || '').slice(0, 10)
    const ends = historyEndDates(listedAt, /^\d{4}-\d{2}-\d{2}$/.test(lastDay) ? lastDay : new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))
    // 开始日期只填一次（收录那天），之后只往前挪结束日期，每挪一次页面自己读一段 181 天
    let blank = true
    for (const [index, end] of ends.entries()) {
      if (stopped()) return
      // 有用户在等：让位，回来重新打开店铺页，从这一段接着读（前面读到的都留着）
      const moved = await next(shopUrl)
      if (moved) {
        contents = moved
        blank = true
        // 等日期框出来
        for (let i = 0; i < 40 && !(await inPage(contents, 'window.__km.dateValue(1)')) && !stopped(); i += 1) await sleep(500)
        if (stopped()) return
      }
      // 刚打开的页面要把开始、结束都填上才会去读
      const typed = blank ? (await typeDate(contents, 0, listedAt)) && (await typeDate(contents, 1, end)) : await typeDate(contents, 1, end)
      if (!typed) break
      blank = false
      const got = await waitFor(() => captures.has(captureKey('recentData', { start_date: listedAt, end_date: end })), 12_000, stopped)
      debug('history', listedAt, end, got)
      if (!got && index > 0) break
      await sleep(900)
    }

    const ids = topProductIds(list(), options.maxProducts)
    for (const [index, id] of ids.entries()) {
      if (stopped()) return
      options.onStage?.(`正在读第 ${index + 1} / ${ids.length} 个爆款`)
      wantedProducts.add(id)
      const productUrl = `${ORIGIN}/zh/e-commerce/detail/${id}`
      const moved = await next(productUrl)
      if (moved) contents = moved
      else await Promise.race([contents.loadURL(productUrl).catch(() => undefined), sleep(20_000)])
      await waitFor(() => list().some((item) => item.name === 'product.overview' && item.params.product_id === id), 15_000, stopped)
      await inPage(contents, 'window.__km.scrollAll()')
      await sleep(1800)
    }
  })
  // 半路被验证或登录失效打断时读到的是半截数据，不能当完整数据存下来写报告；处理完后这家店会整家重读
  if (verify) throw new FastmossVerifyError('FastMoss 要求安全验证')
  if (guest && !options.allowGuest) throw new FastmossLoginError('FastMoss 登录已失效，请重新登录')
  if (!captures.size) throw new Error('这家店的页面没有加载出数据，请确认店铺链接正确后重试')
  for (const name of [...denied]) if (list().some((item) => item.name === name)) denied.delete(name)
  return { captures: list(), denied: [...denied] }
}
