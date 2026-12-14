import { BrowserWindow, type WebContents } from 'electron'
import type { FeiguaStatus } from '../../../shared/sourcingPick'
import type { PageResult, PlatformRow } from './platforms'

/**
 * 飞瓜商品搜索（抖音全站按关键词找爆款）。
 *
 * 用户的飞瓜是共享站：在入口站（120.26.143.225）登录 →「进入抖音通道」选一个通道 → 跳到飞瓜网页版的镜像站。
 * 镜像站的接口返回是加密的，软件不解密、也不自己发请求：只打开用户登录过的页面，让页面自己搜索、翻页，
 * 然后读页面里商品库列表组件已经解密好的数据（标题、价格、准确的 30 天销量、店铺、抖音原图、抖音商品 ID）。
 *
 * 2026-12-15 实测：
 * - 列表组件 PromotionSearch 的 currentPageList；分页组件 el-pagination 支持每页 10–100 款，翻页约 6 秒
 * - 排序 sort：'100' 销量、'104' 销售额（默认）
 * - FavoriteId 就是抖音商品 ID（飞瓜详情页的抖音链接用的就是它）
 * - 登录信息在根组件 $store.state.userInfo（UserId、HasPaid）
 * - 入口站 /web/selectUser?id=<通道> 会直接跳到镜像站并换一个新会话；镜像站的会话关掉软件就没了，所以每次先过一遍通道
 */
const PARTITION = 'persist:feigua'
export const FEIGUA_PORTAL = (process.env.KLIPMILL_FEIGUA_PORTAL || 'http://120.26.143.225').replace(/\/+$/, '')
const MIRROR = (process.env.KLIPMILL_FEIGUA_MIRROR || 'http://sdy.73le.com').replace(/\/+$/, '')
/** 入口站的抖音通道（H三 / H二 / H一），一个进不去换下一个 */
const CHANNELS = (process.env.KLIPMILL_FEIGUA_CHANNELS || '179,198,175').split(',').map((id) => id.trim()).filter(Boolean)
export const FEIGUA_PAGE_SIZE = 50
const SORT_BY_SALES = '100'
const USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${(process.versions.chrome || '132.0.0.0').split('.')[0]}.0.0.0 Safari/537.36`
/** 读完一段时间没再用就关掉隐藏窗口 */
const IDLE_CLOSE_MS = 90_000

export class FeiguaLoginError extends Error {}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
/** 翻页之间随机停一会儿，别把共享号的次数一下用光 */
const politePause = () => sleep(2000 + Math.random() * 2000)
const debug = (...args: unknown[]) => { if (process.env.KLIPMILL_FEIGUA_DEBUG) console.log('[feigua]', ...args) }

const isPortal = (url: string) => url.startsWith(FEIGUA_PORTAL)
const isMirror = (url: string) => url.startsWith(MIRROR)

function createWindow(show: boolean) {
  const window = new BrowserWindow({
    show,
    width: 1400,
    height: 900,
    title: '飞瓜',
    autoHideMenuBar: true,
    webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  })
  window.webContents.setUserAgent(USER_AGENT)
  window.webContents.setAudioMuted(true)
  // 入口站「进入通道」是 window.open 新窗口：在同一个窗口里打开
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isPortal(url) || isMirror(url)) void window.loadURL(url).catch(() => undefined)
    return { action: 'deny' }
  })
  return window
}

/** 页面里的读取脚本：只读页面自己的数据，或者像用户一样改排序、每页条数、页码 */
const PAGE_HELPERS = `(() => {
  const find = (name) => { for (const el of document.querySelectorAll('*')) { const v = el.__vue__; if (v && v.$options && v.$options.name === name) return v } return null };
  const root = () => document.querySelector('#app') && document.querySelector('#app').__vue__;
  const user = () => { const r = root(); const u = r && r.$store && r.$store.state && r.$store.state.userInfo; return u && u.UserId ? { userId: String(u.UserId), paid: Number(u.HasPaid) === 1, level: String(u.MemberLevelName || u.OldMemberLevelName || '') } : null };
  const pager = () => { const el = document.querySelector('.el-pagination'); return el && el.__vue__ };
  const messages = () => [...document.querySelectorAll('.el-message, .el-message-box__message, .el-notification__content')].map((el) => el.textContent.trim()).filter(Boolean).join(' | ');
  window.__kmFeigua = {
    state() {
      const v = find('PromotionSearch'); const p = pager();
      return {
        url: location.href,
        user: user(),
        ready: Boolean(v),
        loading: Boolean(v && v.isLoading),
        sort: v ? String(v.sort) : '',
        page: p ? Number(p.internalCurrentPage) : 0,
        pageSize: p ? Number(p.internalPageSize) : 0,
        total: v ? Number(v.total) || 0 : 0,
        first: v && v.currentPageList && v.currentPageList[0] ? String(v.currentPageList[0].FavoriteId || v.currentPageList[0].Gid || '') : '',
        count: v && v.currentPageList ? v.currentPageList.length : 0,
        nextDisabled: Boolean(document.querySelector('.el-pagination .btn-next') && document.querySelector('.el-pagination .btn-next').disabled),
        message: messages(),
      };
    },
    rows() {
      const v = find('PromotionSearch');
      return (v && v.currentPageList || []).map((r) => ({
        id: String(r.FavoriteId || ''), title: String(r.Title || ''), price: String(r.Price || ''), priceRange: String(r.PriceRange || ''),
        shop: String(r.ShopName || ''), image: String(r.ImageUrl || r.coverUrl || ''), sales: r.PeriodTotalSaleCount_Long, salesText: String(r.PeriodTotalSaleCount || ''),
        pv: String(r.PeriodTotalPV || ''), onlineAt: String(r.OnLineTimeStr || ''),
      }));
    },
    sortBySales(value) { const v = find('PromotionSearch'); if (!v || String(v.sort) === value) return false; v.sort = value; if (v.handlerSort) v.handlerSort(value); return true },
    pageSize(size) { const p = pager(); if (!p || Number(p.internalPageSize) === size) return false; p.internalPageSize = size; p.$emit('size-change', size); return true },
    goto(page) { const p = pager(); if (!p || Number(p.internalCurrentPage) === page) return false; p.internalCurrentPage = page; p.$emit('current-change', page); return true },
  };
  return true;
})()`

type PageState = {
  url: string
  user: { userId: string; paid: boolean; level: string } | null
  ready: boolean
  loading: boolean
  sort: string
  page: number
  pageSize: number
  total: number
  first: string
  count: number
  nextDisabled: boolean
  message: string
}
type PageRow = { id: string; title: string; price: string; priceRange: string; shop: string; image: string; sales: unknown; salesText: string; pv: string; onlineAt: string }

/**
 * 在页面里执行一段脚本，最多等 5 秒。
 * 不用 webContents.executeJavaScript：页面还在加载时它会一直等到加载完，入口站、镜像站都有一直不结束的请求，会卡死。
 */
async function evaluate<T>(contents: WebContents, code: string, timeoutMs = 5000): Promise<T | undefined> {
  if (contents.isDestroyed()) return undefined
  try {
    const frame = contents.mainFrame
    return (await Promise.race([frame.executeJavaScript(code, true), sleep(timeoutMs).then(() => { throw new Error('页面脚本超时') })])) as T
  } catch (error) {
    debug('page error', String(error).slice(0, 160))
    return undefined
  }
}
const run = <T>(contents: WebContents, code: string) => evaluate<T>(contents, `${PAGE_HELPERS} && ${code}`)
const pageState = (contents: WebContents) => run<PageState>(contents, 'window.__kmFeigua.state()')

/** 次数用完、没权限这类提示：直接停，不再重试 */
const LIMIT_WORDS = /次数|上限|权限|升级|会员|登录|过期|到期|频繁/

let lastStatus: FeiguaStatus = { loggedIn: false, checkedAt: 0 }
export const feiguaStatus = () => lastStatus

/** 一个关键词一个隐藏窗口，读完一段时间没用就关 */
type Session = { window: BrowserWindow; keyword: string; ready: boolean; idle?: ReturnType<typeof setTimeout> }
let session: Session | null = null
/** 同一时间只让一个读取在页面上操作 */
let queue: Promise<unknown> = Promise.resolve()

function closeSession() {
  if (!session) return
  if (session.idle) clearTimeout(session.idle)
  if (!session.window.isDestroyed()) session.window.destroy()
  session = null
}

function touch(current: Session) {
  if (current.idle) clearTimeout(current.idle)
  current.idle = setTimeout(() => { if (session === current) closeSession() }, IDLE_CLOSE_MS)
}

async function load(window: BrowserWindow, url: string) {
  // 页面有长连接时 loadURL 迟迟不结束：等到页面结构出来（dom-ready）就往下走，最多 20 秒
  const contents = window.webContents
  const domReady = new Promise<void>((resolve) => contents.once('dom-ready', () => resolve()))
  await Promise.race([window.loadURL(url).catch(() => undefined), domReady, sleep(20_000)])
}

async function waitState(contents: WebContents, check: (state: PageState) => boolean, timeoutMs: number, stop?: () => boolean): Promise<PageState | undefined> {
  const deadline = Date.now() + timeoutMs
  let state: PageState | undefined
  while (Date.now() < deadline) {
    if (stop?.()) throw new Error('CANCELLED')
    state = await pageState(contents)
    if (state && check(state)) return state
    if (state?.message && LIMIT_WORDS.test(state.message)) throw new Error(`飞瓜提示：${state.message.slice(0, 80)}`)
    await sleep(400)
  }
  return state
}

const searchUrl = (keyword: string) => `${MIRROR}/app/#/promotion-search/index?keyword=${encodeURIComponent(keyword)}`

/** 打开搜索页；镜像站没登录就过一遍通道（入口站要已经登录） */
async function openSearch(window: BrowserWindow, keyword: string, stop?: () => boolean) {
  const contents = window.webContents
  const tries = ['', ...CHANNELS]
  let lastUrl = ''
  for (const channel of tries) {
    if (stop?.()) throw new Error('CANCELLED')
    if (channel) {
      debug('enter channel', channel)
      await load(window, `${FEIGUA_PORTAL}/web/selectUser?id=${channel}`)
      // 入口站没登录会停在入口站（登录页）
      await waitState(contents, (state) => isMirror(state.url) && Boolean(state.user), 15_000, stop)
      lastUrl = contents.getURL()
      if (isPortal(lastUrl)) {
        lastStatus = { loggedIn: false, checkedAt: Date.now(), error: '飞瓜没登录，请先登录' }
        throw new FeiguaLoginError('飞瓜没登录：请点「登录飞瓜」，在弹出的窗口里登录入口站')
      }
    }
    await load(window, searchUrl(keyword))
    // 先直接试镜像站（上次的会话可能还在）：10 秒内没看到登录信息就去过通道；过完通道后多等一会儿
    const state = await waitState(contents, (s) => s.ready && Boolean(s.user) && !s.loading && s.count > 0, channel ? 25_000 : 10_000, stop)
    lastUrl = contents.getURL()
    debug('search state', channel || 'direct', JSON.stringify(state))
    if (state?.ready && state.user) {
      if (!state.user.paid) throw new FeiguaLoginError('这个飞瓜通道没有开通会员，请换一个通道或到入口站续费')
      lastStatus = { loggedIn: true, checkedAt: Date.now(), level: state.user.level }
      return state
    }
  }
  lastStatus = { loggedIn: false, checkedAt: Date.now(), error: '飞瓜通道进不去，可能已到期' }
  throw new FeiguaLoginError(`飞瓜通道都进不去，可能已经到期：请到 ${FEIGUA_PORTAL} 看看账号状态（最后停在 ${lastUrl.slice(0, 60)}）`)
}

/** 改完排序 / 条数 / 页码后，等列表换成新的一页 */
async function waitNewPage(contents: WebContents, before: PageState, page: number, stop?: () => boolean) {
  const state = await waitState(contents, (s) => !s.loading && s.page === page && (s.first !== before.first || s.count === 0 || before.page === page), 25_000, stop)
  if (!state || state.loading || state.page !== page) throw new Error('飞瓜页面加载超时，请稍后重试')
  return state
}

async function readPage(keyword: string, page: number, stop?: () => boolean): Promise<PageResult> {
  if (!process.versions.electron) throw new Error('飞瓜搜索要用你电脑上登录的飞瓜，请在电脑端读取')
  if (session && session.keyword !== keyword) closeSession()
  if (!session || session.window.isDestroyed()) {
    const window = createWindow(false)
    await window.loadURL('about:blank').catch(() => undefined)
    session = { window, keyword, ready: false }
  }
  const current = session
  touch(current)
  const contents = current.window.webContents
  try {
    let state = await pageState(contents)
    if (!current.ready || !state?.ready) {
      state = await openSearch(current.window, keyword, stop)
      // 按销量排、每页 50 款（排序改了会回到第 1 页）
      if (state.sort !== SORT_BY_SALES && (await run<boolean>(contents, `window.__kmFeigua.sortBySales('${SORT_BY_SALES}')`))) state = await waitNewPage(contents, state, 1, stop)
      if (state.pageSize !== FEIGUA_PAGE_SIZE && (await run<boolean>(contents, `window.__kmFeigua.pageSize(${FEIGUA_PAGE_SIZE})`))) {
        await sleep(800)
        state = await waitNewPage(contents, { ...state, first: '' }, 1, stop)
      }
      current.ready = true
    }
    if (state.page !== page) {
      await politePause()
      if (stop?.()) throw new Error('CANCELLED')
      const before = state
      await run<boolean>(contents, `window.__kmFeigua.goto(${Math.floor(page)})`)
      state = await waitNewPage(contents, before, page, stop)
    }
    const rows = ((await run<PageRow[]>(contents, 'window.__kmFeigua.rows()')) || []).map(toRow).filter(Boolean) as PlatformRow[]
    if (page === 1 && rows[0]) debug('first row', JSON.stringify(rows[0]))
    const total = Math.min(state.total || 0, 5000)
    const lastPage = total ? Math.ceil(total / FEIGUA_PAGE_SIZE) : page
    return { rows, hasNext: rows.length > 0 && !state.nextDisabled && page < lastPage, total: total || undefined }
  } catch (error) {
    // 出错后下次重新打开搜索页
    current.ready = false
    throw error
  } finally {
    touch(current)
  }
}

/** 读一页飞瓜搜索结果（第 page 页，每页 FEIGUA_PAGE_SIZE 款，按 30 天销量从高到低） */
export function fetchFeiguaPage(keyword: string, page: number, stop?: () => boolean): Promise<PageResult> {
  const task = queue.then(() => readPage(keyword.trim(), page, stop))
  queue = task.catch(() => undefined)
  return task
}

/** 抖音原图：飞瓜图片地址里 $$dyurl= 后面就是 */
export function feiguaImage(url: string) {
  const raw = String(url || '')
  const original = raw.split('$$dyurl=')[1]
  return /^https?:\/\//i.test(original || '') ? original : raw
}

export const douyinProductUrl = (id: string) => `https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?id=${id}&origin_type=604`

function toRow(row: PageRow): PlatformRow | null {
  if (!/^\d{6,}$/.test(row.id) || !row.title) return null
  const price = Number(row.price)
  const sales = Number(row.sales)
  return {
    // 和「抖音店铺」同一个写法：两边读到同一款会合成一款
    rowKey: `douyin:${row.id}`,
    title: row.title,
    priceText: Number.isFinite(price) && price > 0 ? String(price) : row.priceRange.split('~')[0] || '',
    factory: row.shop,
    url: douyinProductUrl(row.id),
    imageUrl: feiguaImage(row.image) || undefined,
    sales: Number.isFinite(sales) && sales >= 0 ? sales : undefined,
  }
}

// ===== 登录 =====

let visible: BrowserWindow | null = null

/** 隐藏打开入口站首页看有没有登录（不搜索，不占次数） */
export async function checkFeiguaLogin(): Promise<FeiguaStatus> {
  if (!process.versions.electron) return { loggedIn: false, checkedAt: Date.now(), error: '飞瓜搜索要在电脑端用' }
  const window = createWindow(false)
  try {
    await window.loadURL('about:blank').catch(() => undefined)
    await load(window, `${FEIGUA_PORTAL}/web/index`)
    const deadline = Date.now() + 15_000
    let info: { url: string; text: string } | undefined
    while (Date.now() < deadline) {
      info = await evaluate<{ url: string; text: string }>(window.webContents, '({ url: location.href, text: document.body ? document.body.innerText.slice(0, 4000) : "" })')
      if (info && /退出登录|账号登录/.test(info.text)) break
      await sleep(400)
    }
    const text = info?.text || ''
    debug('check login', info?.url, text.slice(0, 120).replace(/\s+/g, ' '))
    if (/退出登录/.test(text)) {
      // 首页写着「抖音: (商家版)剩0天23小时 / 到期日期:2026-12-16 01:00:39」
      const left = /抖音[:：]\s*\(([^)]*)\)\s*([^\n]*)/.exec(text)
      const end = /到期日期[:：]\s*([0-9-]+\s+[0-9:]+)/.exec(text)
      const expired = /抖音[:：][^\n]*(未开通|已过期)/.test(text)
      lastStatus = { loggedIn: !expired, checkedAt: Date.now(), level: left?.[1], expiresText: end?.[1] || left?.[2]?.trim(), error: expired ? '飞瓜抖音通道已到期，请续费' : undefined }
    } else {
      lastStatus = { loggedIn: false, checkedAt: Date.now(), error: info ? undefined : `打不开 ${FEIGUA_PORTAL}，请检查网络` }
    }
  } catch (error) {
    lastStatus = { loggedIn: false, checkedAt: Date.now(), error: error instanceof Error ? error.message : String(error) }
  } finally {
    if (!window.isDestroyed()) window.destroy()
  }
  return lastStatus
}

/** 打开入口站让用户自己登录（手机号、密码、安全验证都由用户来）；窗口关掉后返回最新状态 */
export async function openFeiguaLogin(): Promise<FeiguaStatus> {
  if (!process.versions.electron) throw new Error('飞瓜搜索要在电脑端用')
  closeSession()
  if (visible && !visible.isDestroyed()) {
    visible.focus()
  } else {
    visible = createWindow(true)
    const window = visible
    // 登录成功会跳到首页（/web/index）：看到「退出登录」就自动关窗
    const timer = setInterval(() => {
      if (window.isDestroyed()) return clearInterval(timer)
      void evaluate<string>(window.webContents, 'location.pathname + "|" + (document.body ? document.body.innerText.includes("退出登录") : false)').then((value) => {
        if (value) debug('login window', value)
        if (/^\/web\/index\|true$/.test(String(value)) && !window.isDestroyed()) {
          clearInterval(timer)
          setTimeout(() => { if (!window.isDestroyed()) window.close() }, 1200)
        }
      })
    }, 1500)
    window.once('closed', () => clearInterval(timer))
    void window.loadURL(`${FEIGUA_PORTAL}/`).catch(() => undefined)
  }
  const window = visible
  await new Promise<void>((resolve) => window.once('closed', () => resolve()))
  if (visible === window) visible = null
  // 刚登录完入口站可能还没把登录记好：没认出来就隔一会儿再看两次
  for (let attempt = 0; ; attempt += 1) {
    const status = await checkFeiguaLogin()
    if (status.loggedIn || attempt >= 2) return status
    await sleep(1500)
  }
}
