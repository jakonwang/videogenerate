import { BrowserWindow, session as electronSession, type WebContents } from 'electron'
import type { PageLoginStatus } from '../../../shared/sourcingPick'
import { parseChanmamaCookies } from './chanmamaCookies'
import { chanmamaRow, type ChanmamaPageRow } from './chanmamaRow'
import { MEDIA_ONLY, openHiddenPage, pageFlow, pageTurn, type HiddenSlot } from '../../lib/hiddenPages'
import { evaluate, load, sleep, USER_AGENT } from './pageWindow'
import type { PageResult, PlatformRow } from './platforms'

/**
 * 蝉妈妈商品搜索（抖音全站按关键词找爆款），做法和飞瓜一样：
 * 用户登录自己的蝉妈妈（在窗口里登录，或者粘贴浏览器导出的 Cookie），软件在隐藏窗口里打开商品库，
 * 让页面自己搜索、翻页，然后读页面列表组件里的数据。不自己发请求。
 *
 * 2026-12-15 实测（企业版账号）：
 * - 商品库 /promotionRank/?keyword=，列表组件 product-search：dataList、page、isLoading、formData（最近一次搜索用的条件）、pageInfoShow.totalCount（最多 5000）
 * - 默认「昨天」，要点成「30天」；默认就按销量从高到低；每页固定 50 款，翻一页 2–3 秒
 * - 列表先出来，day30_volume_trend（逐日销量）晚半秒才补齐；30 天合计就是准确销量，页面文字只给区间
 * - 价格在列表里是打码的（trade_price_text 为 **），所以没有价格
 * - 网络慢时（实测一个接口 2–20 秒）搜索会失败：页面 20 秒就放弃，列表留着上一页的旧数据，所以要看搜索请求的真实结果，失败就重搜
 * - 登录信息在 $store.state.user.info（id、group_name、vip_overdue_time），正式站靠 Cookie 认登录
 */
const PARTITION = 'persist:chanmama'
const BASE = (process.env.KLIPMILL_CHANMAMA_BASE || 'https://www.chanmama.com').replace(/\/+$/, '')
const COOKIE_HOST = new URL(BASE).hostname.replace(/^www\./, '')
export const CHANMAMA_PAGE_SIZE = 50
const MAX_PAGES = 100
/** 读完一页先留这么久再让位：重开要重新搜一次，会多用账号的次数 */
const KEEP_MS = 20_000
/** 次数用完、没权限这类提示：直接停，不再重试 */
const LIMIT_WORDS = /次数|上限|权限|升级|登录|过期|到期|频繁|验证/

/** 页面刚打开时账号信息可能还没到：连续这么久都没看到账号，才算没登录 */
const LOGGED_OUT_MS = 4000
/** 页面自己搜一次最多约 40 秒（查类目 20 秒 + 搜索 20 秒）才放弃 */
const SEARCH_WAIT_MS = 75_000
const OPEN_WAIT_MS = 90_000
const SEARCH_TRIES = 3
const NETWORK_TEXT = '蝉妈妈网络太慢，试了几次都没读到，请稍后重试'

const politePause = () => sleep(2000 + Math.random() * 2000)
const debug = (...args: unknown[]) => { if (process.env.KLIPMILL_CHANMAMA_DEBUG) console.log('[chanmama]', ...args) }
const searchUrl = (keyword = '') => `${BASE}/promotionRank/${keyword ? `?keyword=${encodeURIComponent(keyword)}` : ''}`
const isOwn = (url: string) => {
  try {
    const host = new URL(url).hostname
    return host === COOKIE_HOST || host.endsWith(`.${COOKIE_HOST}`)
  } catch {
    return false
  }
}

function createWindow(show: boolean) {
  const window = new BrowserWindow({
    show,
    width: 1400,
    height: 900,
    title: '蝉妈妈',
    autoHideMenuBar: true,
    webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  })
  window.webContents.setUserAgent(USER_AGENT)
  window.webContents.setAudioMuted(true)
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isOwn(url)) void window.loadURL(url).catch(() => undefined)
    return { action: 'deny' }
  })
  return window
}

/** 页面里的读取脚本：只读页面自己的数据，或者像用户一样点「30天」、换页 */
const PAGE_HELPERS = `(() => {
  const find = (name) => {
    const seen = new Set();
    for (const el of document.querySelectorAll('*')) {
      for (let v = el.__vue__; v && !seen.has(v); v = v.$parent) { seen.add(v); if (v.$options && v.$options.name === name) return v }
    }
    return null;
  };
  const store = () => { for (const el of document.querySelectorAll('*')) if (el.__vue__ && el.__vue__.$store) return el.__vue__.$store.state; return null };
  const pager = () => { const el = document.querySelector('.el-pagination'); return el && el.__vue__ };
  const messages = () => [...document.querySelectorAll('.el-message, .el-message-box__message')].filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed').map((el) => el.textContent.trim()).filter(Boolean).join(' | ');
  // 某个接口最近一次请求的 HTTP 状态：0 是网络失败或超时，没请求过是 -1
  if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(20000);
  const lastStatus = (path) => { const list = performance.getEntriesByType('resource').filter((r) => r.name.split('?')[0].endsWith(path)); const last = list[list.length - 1]; return last && typeof last.responseStatus === 'number' ? last.responseStatus : -1 };
  window.__kmChanmama = {
    state() {
      const v = find('product-search'); const s = store(); const info = s && s.user && s.user.info; const form = v && v.formData || {}; const list = v && v.dataList || [];
      return {
        url: location.href,
        user: info && info.id ? { id: String(info.id), level: String(info.group_name || ''), expires: String(info.vip_overdue_time || '') } : null,
        known: Boolean(s && s.user && (s.user.ajaxInit || info && info.id)),
        verify: Boolean(s && s.verify && (s.verify.isNeedVerify || s.verify.isNeedWechatVerify)),
        ready: Boolean(v),
        loading: Boolean(v && v.isLoading),
        noAuth: Boolean(v && v.isNoListAuth),
        keyword: String(form.keyword || ''), page: Number(form.page) || 0, day: Number(form.day_type) || 0, sort: String(form.sort || ''),
        total: v && v.pageInfoShow ? Number(v.pageInfoShow.totalCount) || 0 : 0,
        count: list.length,
        trends: list.filter((r) => r.day30_volume_trend).length,
        searchStatus: lastStatus('/product/search'),
        userStatus: lastStatus('/user/info'),
        message: messages(),
      };
    },
    rows() {
      const v = find('product-search');
      return (v && v.dataList || []).map((r) => ({
        url: String(r.dy_url || r.product_short_url || r.url || ''), title: String(r.title || ''), shop: String(r.shop_name || ''), image: String(r.image || ''),
        price: [r.trade_price_text, r.sku_union_price_text, r.price].map((x) => String(x == null ? '' : x)),
        salesText: String(r.duration_volume_text || ''), trend: Array.isArray(r.day30_volume_trend) ? r.day30_volume_trend.map((d) => Number(d.volume) || 0) : [],
      }));
    },
    // 第一次搜索还没发出去时直接选好 30 天，省掉先搜一遍「昨天」
    early30() { const v = find('product-search'); if (!v || v.dayType === 30 || (v.formData && v.formData.keyword)) return false; v.dayType = 30; return true },
    days30() { const el = [...document.querySelectorAll('.el-radio-button')].find((x) => x.textContent.trim() === '30天'); if (el) el.click(); return Boolean(el) },
    sortBySales() { const v = find('product-search'); if (!v || !v.sortChange) return false; v.sortChange('duration_volume'); return true },
    goto(page) { const v = find('product-search'); if (!v || !v.handleCurrentChange) return false; const p = pager(); if (p) p.internalCurrentPage = page; v.handleCurrentChange(page); return true },
  };
  return true;
})()`

type PageState = {
  url: string
  user: { id: string; level: string; expires: string } | null
  known: boolean
  verify: boolean
  ready: boolean
  loading: boolean
  noAuth: boolean
  keyword: string
  page: number
  day: number
  sort: string
  total: number
  count: number
  trends: number
  searchStatus: number
  userStatus: number
  message: string
}

const run = <T>(contents: WebContents, code: string) => evaluate<T>(contents, `${PAGE_HELPERS} && ${code}`)
const pageState = (contents: WebContents) => run<PageState>(contents, 'window.__kmChanmama.state()')

let lastStatus: PageLoginStatus = { loggedIn: false, checkedAt: 0 }
export const chanmamaStatus = () => lastStatus

const VERIFY_TEXT = '蝉妈妈要做安全验证：请点「登录蝉妈妈」，在打开的窗口里完成验证后再试'
const LOGIN_TEXT = '蝉妈妈没登录或登录过期：请点「登录蝉妈妈」，或者「粘贴 Cookie」'

/** 一个隐藏窗口，同一时间只让一个读取在页面上操作；读完一段时间没用就关 */
type Session = { window: BrowserWindow; slot: HiddenSlot; keyword: string }
let current: Session | null = null

function closeSession() {
  if (!current) return
  if (!current.window.isDestroyed()) current.window.destroy()
  current.slot.release()
  current = null
}

/** 这一页读完了：没人用就关 */
function rest(target: Session) {
  target.slot.idle(() => { if (current === target) closeSession() }, KEEP_MS)
}

async function waitState(contents: WebContents, check: (state: PageState) => boolean, timeoutMs: number, stop?: () => boolean): Promise<PageState> {
  const deadline = Date.now() + timeoutMs
  let state: PageState | undefined
  let outSince = 0
  while (Date.now() < deadline) {
    if (stop?.()) throw new Error('CANCELLED')
    state = await pageState(contents)
    if (state?.verify) throw new Error(VERIFY_TEXT)
    if (!state?.known || state.user) outSince = 0
    else if (!outSince) outSince = Date.now()
    if (outSince && Date.now() - outSince >= LOGGED_OUT_MS) {
      // 查登录的请求没成功，不等于没登录
      if (state?.userStatus === 0) throw new Error(NETWORK_TEXT)
      lastStatus = { loggedIn: false, checkedAt: Date.now(), error: LOGIN_TEXT }
      throw new Error(LOGIN_TEXT)
    }
    if (state?.noAuth && !state.loading) throw new Error('蝉妈妈账号没有权限看这些数据，可能会员到期了或当天次数用完了')
    if (state && check(state)) return state
    if (state?.message && LIMIT_WORDS.test(state.message)) throw new Error(`蝉妈妈提示：${state.message.slice(0, 80)}`)
    await sleep(300)
  }
  debug('timeout', JSON.stringify(state))
  throw new Error(NETWORK_TEXT)
}

async function readPage(keyword: string, page: number, stop?: () => boolean): Promise<PageResult> {
  if (!process.versions.electron) throw new Error('蝉妈妈搜索要用你电脑上登录的蝉妈妈，请在电脑端读取')
  if (stop?.()) throw new Error('CANCELLED')
  if (!current || current.window.isDestroyed()) current = { ...(await openHiddenPage('chanmama', () => createWindow(false), { block: MEDIA_ONLY })), keyword: '' }
  const active = current
  active.slot.busy()
  const contents = active.window.webContents
  /** 页面用这些条件搜完了（formData 是最近一次搜索的条件，搜的时候 loading 一直是 true） */
  const settled = (want: Partial<Pick<PageState, 'page' | 'day' | 'sort'>>) => (state: PageState) =>
    state.ready && Boolean(state.user) && !state.loading && state.keyword === keyword
    && (want.page === undefined || state.page === want.page) && (want.day === undefined || state.day === want.day) && (want.sort === undefined || state.sort === want.sort)
  /** 等这次搜索搜完；网络失败就让页面再搜一次（失败时列表里还是旧数据，不能读） */
  const searched = async (want: Parameters<typeof settled>[0], waitMs = SEARCH_WAIT_MS) => {
    for (let attempt = 1; ; attempt += 1) {
      const state = await waitState(contents, settled(want), waitMs, stop)
      if (state.searchStatus !== 0) return state
      debug('search failed', attempt, JSON.stringify(want))
      if (attempt >= SEARCH_TRIES) throw new Error(NETWORK_TEXT)
      await politePause()
      await run(contents, `window.__kmChanmama.goto(${want.page || 1})`)
    }
  }
  try {
    if (active.keyword !== keyword) {
      active.keyword = ''
      for (let attempt = 1; ; attempt += 1) {
        await load(active.window, searchUrl(keyword))
        try {
          await waitState(contents, (state) => state.ready && Boolean(state.user), OPEN_WAIT_MS, stop)
          break
        } catch (error) {
          if (attempt >= 2 || !(error instanceof Error) || error.message !== NETWORK_TEXT) throw error
        }
      }
      await run(contents, 'window.__kmChanmama.early30()')
      let state = await waitState(contents, settled({}), SEARCH_WAIT_MS, stop)
      debug('opened', JSON.stringify(state))
      lastStatus = toStatus(state)
      if (state.day !== 30) {
        await run(contents, 'window.__kmChanmama.days30()')
      }
      state = await searched({ day: 30 })
      if (state.sort !== 'duration_volume') {
        await run(contents, 'window.__kmChanmama.sortBySales()')
        await searched({ day: 30, sort: 'duration_volume' })
      }
      active.keyword = keyword
    }
    let state = await waitState(contents, settled({ day: 30 }), SEARCH_WAIT_MS, stop)
    if (state.page !== page) {
      await politePause()
      if (stop?.()) throw new Error('CANCELLED')
      if (!(await run<boolean>(contents, `window.__kmChanmama.goto(${Math.floor(page)})`))) return { rows: [], hasNext: false, total: state.total || undefined }
      state = await searched({ page, day: 30 })
    }
    // 逐日销量晚一点才到：最多等 15 秒，等不到的用页面上的销量区间下限
    for (let i = 0; i < 50 && state.trends < state.count; i += 1) {
      await sleep(300)
      state = (await pageState(contents)) || state
    }
    const rows = ((await run<ChanmamaPageRow[]>(contents, 'window.__kmChanmama.rows()')) || []).map(chanmamaRow).filter(Boolean) as PlatformRow[]
    if (page === 1 && rows[0]) debug('first row', JSON.stringify(rows[0]))
    const lastPage = Math.min(MAX_PAGES, Math.ceil((state.total || 0) / CHANMAMA_PAGE_SIZE))
    return { rows, hasNext: rows.length > 0 && page < lastPage, total: state.total || undefined }
  } catch (error) {
    // 出错后下次重新打开搜索页
    active.keyword = ''
    throw error
  } finally {
    rest(active)
  }
}

/** 读一页蝉妈妈搜索结果（每页 50 款，按近 30 天销量从高到低） */
export function fetchChanmamaPage(keyword: string, page: number, stop?: () => boolean): Promise<PageResult> {
  // 排队时点了停下马上返回（见 pageAsk 的 stop）
  return pageTurn('chanmama', () => pageFlow(() => readPage(keyword.trim(), page, stop)))
}

// ===== 登录 =====

const toStatus = (state: PageState): PageLoginStatus => ({
  loggedIn: Boolean(state.user),
  checkedAt: Date.now(),
  level: state.user?.level || undefined,
  expiresText: state.user?.expires.slice(0, 10) || undefined,
  error: state.user ? undefined : '蝉妈妈还没登录',
})

/** 隐藏打开商品库页，看有没有登录 */
export async function checkChanmamaLogin(): Promise<PageLoginStatus> {
  if (!process.versions.electron) return { loggedIn: false, checkedAt: Date.now(), error: '蝉妈妈搜索要在电脑端用' }
  const { window, slot } = await openHiddenPage('chanmama-login', () => createWindow(false), { block: MEDIA_ONLY })
  try {
    await load(window, searchUrl())
    const deadline = Date.now() + OPEN_WAIT_MS
    let state: PageState | undefined
    let outSince = 0
    while (Date.now() < deadline) {
      state = await pageState(window.webContents)
      if (state?.user || state?.verify) break
      if (!state?.known) outSince = 0
      else if (!outSince) outSince = Date.now()
      else if (Date.now() - outSince >= LOGGED_OUT_MS) break
      await sleep(400)
    }
    debug('check login', JSON.stringify(state))
    lastStatus = state?.known && (state.user || state.userStatus !== 0)
      ? toStatus(state)
      : { loggedIn: false, checkedAt: Date.now(), error: '蝉妈妈网络太慢，没能确认登录，请点刷新再试一次' }
    if (state?.verify) lastStatus = { ...lastStatus, loggedIn: false, error: VERIFY_TEXT }
  } catch (error) {
    lastStatus = { loggedIn: false, checkedAt: Date.now(), error: error instanceof Error ? error.message : String(error) }
  } finally {
    if (!window.isDestroyed()) window.destroy()
    slot.release()
  }
  return lastStatus
}

let visible: BrowserWindow | null = null

/** 打开蝉妈妈让用户自己登录（扫码、密码、验证都由用户来）；登录好自动关窗，返回最新状态 */
export async function openChanmamaLogin(): Promise<PageLoginStatus> {
  if (!process.versions.electron) throw new Error('蝉妈妈搜索要在电脑端用')
  closeSession()
  if (visible && !visible.isDestroyed()) {
    visible.focus()
  } else {
    const window = createWindow(true)
    visible = window
    // 打开时就已经登录着（想换账号）：不自动关，等用户自己关
    let outTicks = 0
    const timer = setInterval(() => {
      if (window.isDestroyed()) return clearInterval(timer)
      void pageState(window.webContents).then((state) => {
        if (!state?.known || window.isDestroyed()) return
        if (!state.user || state.verify) { outTicks += 1; return }
        if (outTicks < 3) return
        clearInterval(timer)
        setTimeout(() => { if (!window.isDestroyed()) window.close() }, 1500)
      })
    }, 1500)
    window.once('closed', () => clearInterval(timer))
    void window.loadURL(searchUrl()).catch(() => undefined)
  }
  const window = visible
  await new Promise<void>((resolve) => window.once('closed', () => resolve()))
  if (visible === window) visible = null
  return checkChanmamaLogin()
}

/** 用粘贴的 Cookie 登录：写进去后真的打开页面确认；没登录上就换回原来的 Cookie */
export async function importChanmamaCookies(text: string): Promise<PageLoginStatus> {
  if (!process.versions.electron) throw new Error('蝉妈妈搜索要在电脑端用')
  const cookies = parseChanmamaCookies(text, COOKIE_HOST)
  closeSession()
  const target = electronSession.fromPartition(PARTITION)
  const before = await target.cookies.get({})
  const clear = () => target.clearStorageData({ storages: ['cookies', 'localstorage'] })
  await clear()
  let written = 0
  for (const cookie of cookies) {
    try {
      await target.cookies.set(cookie)
      written += 1
    } catch (error) {
      debug('cookie skipped', cookie.name, String(error).slice(0, 120))
    }
  }
  const status: PageLoginStatus = written ? await checkChanmamaLogin() : { loggedIn: false, checkedAt: Date.now() }
  if (status.loggedIn) {
    await target.cookies.flushStore()
    return status
  }
  await clear()
  for (const cookie of before) {
    const host = (cookie.domain || COOKIE_HOST).replace(/^\./, '')
    await target.cookies.set({ ...cookie, domain: cookie.hostOnly ? undefined : cookie.domain, url: `${cookie.secure ? 'https' : 'http'}://${host}${cookie.path || '/'}` }).catch(() => undefined)
  }
  await target.cookies.flushStore()
  // 原来的登录换回来了，状态下次重新看
  lastStatus = { loggedIn: false, checkedAt: 0 }
  throw new Error(/网络|验证/.test(status.error || '') ? status.error! : '这份 Cookie 登录不上：请确认浏览器里的蝉妈妈是登录着的，再重新导出一次（要在蝉妈妈页面上导出全部 Cookie）')
}
