/**
 * 每个店一个常驻的隐藏后台页：邀约和私信都在里面做，发完一会儿没事就关（总闸门见 lib/hiddenPages）。
 * 开一次要好几秒，一个个达人重开会很慢，也更容易被平台盯上。
 *
 * - 请求从页面里发（带页面自己的登录和签名），只放行邀约用的几个接口
 * - 平台弹滑块（响应头 bdturing-verify 或页面出现验证框）就停下，交给用户自己拖
 * - 私信只能让页面自己发：平台的聊天连接每一帧都有签名，不能自己拼
 */
import { BrowserWindow, type WebContents } from 'electron'
import { MEDIA_ONLY, openHiddenPage, touchHiddenPage, type HiddenSlot } from '../../lib/hiddenPages'
import { USER_AGENT, affiliateUrl, backendFor, isAffiliatePage, otherBackend, partitionFor, rememberBackend, type Backend, type ShopTarget } from '../tiktok-creator-hub/browser'
import { isOffline } from '../tiktok-creator-hub/backend'

/** 发这么多次就换个新网页（每发一条私信都要重新载入，越开越大） */
const PAGE_USES = 15
const SCRIPT_TIMEOUT_MS = 30_000
const LOAD_TIMEOUT_MS = 45_000

/** 只放行这些：邀约和邀约组管理用的读写接口 */
const OUTREACH_PATHS = new Set([
  '/api/v1/oec/affiliate/seller/invitation_group/create',
  '/api/v1/oec/affiliate/seller/invitation_group/search',
  '/api/v1/oec/affiliate/seller/invitation_group/creators_add',
  '/api/v1/oec/affiliate/seller/invitation_group/conflict_check',
  // 第二期：管理已有的邀约组
  '/api/v1/oec/affiliate/seller/invitation_group/detail',
  '/api/v1/oec/affiliate/seller/invitation_group/update',
  '/api/v1/oec/affiliate/seller/invitation_group/terminate',
  '/api/v1/oec/affiliate/seller/quota/connection/check',
  // 样品审核（第三期）
  '/api/v1/affiliate/sample/group/list',
  '/api/v1/affiliate/sample/group/action',
  '/api/v1/affiliate/sample/seller_setting/get',
])

export type OutreachPage = {
  api: (path: string, body: unknown, method?: 'GET' | 'POST') => Promise<any>
  sendMessage: (creatorId: string, text: string, handle?: string) => Promise<void | { unconfirmed?: boolean }>
  close: () => void
  slot?: HiddenSlot
}

export const VERIFY_SHOWN = `[...document.querySelectorAll('#captcha_container, .captcha_verify_container, .secsdk-captcha-drag-icon')].some((box) => box.offsetWidth > 0)`

/** 页面里跑一段脚本，最多等 30 秒（executeJavaScript 偶尔会一直不回来） */
export async function run<T>(contents: WebContents, script: string, timeoutMs = SCRIPT_TIMEOUT_MS): Promise<T> {
  if (contents.isDestroyed()) throw new Error('OUTREACH_PAGE_CLOSED')
  touchHiddenPage(contents)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      contents.mainFrame.executeJavaScript(script, true) as Promise<T>,
      new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error('OUTREACH_PAGE_TIMEOUT')), timeoutMs) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

async function loadOnce(window: BrowserWindow, target: ShopTarget, path: string, backend: Backend) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let offline = false
  await Promise.race([
    window.loadURL(affiliateUrl(target, path, backend)).catch((error) => { offline = isOffline(error) }),
    new Promise((resolve) => { timer = setTimeout(resolve, LOAD_TIMEOUT_MS) }),
  ])
  clearTimeout(timer)
  if (window.isDestroyed()) throw new Error('OUTREACH_PAGE_CLOSED')
  // 网断了不是登录失效：别让用户白白去重新导 Cookie
  if (offline) throw new Error('OUTREACH_PAGE_OFFLINE')
  // 冷启动时页面可能还没跳到地址（拿到的是空的），再等一会儿，别误判成登录失效
  let url = window.webContents.getURL()
  for (let waited = 0; waited < LOAD_TIMEOUT_MS && (!url || url === 'about:blank' || window.webContents.isLoading()) && !isAffiliatePage(url); waited += 500) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    if (window.isDestroyed()) throw new Error('OUTREACH_PAGE_CLOSED')
    url = window.webContents.getURL()
  }
  return url
}

/** 先走上次能用的后台（联盟中心 / 卖家中心），落不到后台页面再试另一个 */
async function load(window: BrowserWindow, target: ShopTarget, path: string) {
  const first = backendFor(target)
  let url = await loadOnce(window, target, path, first)
  if (!rememberBackend(target, url) && url && url !== 'about:blank') {
    url = await loadOnce(window, target, path, otherBackend(first))
    rememberBackend(target, url)
  }
  if (!isAffiliatePage(url)) {
    let where = 'empty'
    try { const parsed = new URL(url); where = `${parsed.host}${parsed.pathname}` } catch { /* 空地址 */ }
    console.warn('[outreach] page not on affiliate backend', { where })
    if (!url || url === 'about:blank') throw new Error('OUTREACH_PAGE_TIMEOUT')
    throw new Error('CREATOR_HUB_LOGIN_EXPIRED:outreach')
  }
  // 让页面自己的请求库先准备好
  await new Promise((resolve) => setTimeout(resolve, 1500))
  if (await run<boolean>(window.webContents, VERIFY_SHOWN).catch(() => false)) throw new Error('OUTREACH_VERIFY')
}

async function create(target: ShopTarget): Promise<OutreachPage> {
  // 聊天组件只有在窗口真的在画的时候才会选中会话，完全隐藏的窗口不行；
  // 所以放到屏幕外、全透明、不进任务栏、不抢焦点地「显示」出来，用户看不到
  const { window, slot } = await openHiddenPage('outreach', () => new BrowserWindow({
    show: false,
    x: -32000,
    y: -32000,
    width: 1360,
    height: 900,
    skipTaskbar: true,
    focusable: false,
    frame: false,
    webPreferences: { partition: partitionFor(target.id), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  }), { block: MEDIA_ONLY, maxSteps: PAGE_USES })
  window.webContents.setUserAgent(USER_AGENT)
  window.webContents.setAudioMuted(true)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.setOpacity(0)
  window.setIgnoreMouseEvents(true)
  window.showInactive()
  try {
    await load(window, target, 'affiliate/creator')
  } catch (error) {
    if (!window.isDestroyed()) window.destroy()
    throw error
  }
  const contents = window.webContents

  async function api(path: string, body: unknown, method: 'GET' | 'POST' = 'POST') {
    if (!OUTREACH_PATHS.has(path)) throw new Error('CREATOR_HUB_API_PATH_NOT_ALLOWED')
    const query = new URLSearchParams({ user_language: 'vi-VN', aid: '4331', app_name: 'i18n_ecom_alliance', device_platform: 'web', shop_region: (target.region || 'VN').toUpperCase() })
    if (target.shopId) query.set('oec_seller_id', target.shopId)
    const request = { url: `${path}?${query.toString()}`, body: method === 'GET' ? null : JSON.stringify(body ?? {}), method }
    const script = `new Promise((resolve) => {
      const req = ${JSON.stringify(request)};
      const xhr = new XMLHttpRequest();
      xhr.open(req.method, location.origin + req.url);
      xhr.timeout = 25000;
      if (req.body !== null) xhr.setRequestHeader('content-type', 'application/json');
      xhr.onload = () => resolve({ status: xhr.status, text: xhr.responseText, verify: Boolean(xhr.getResponseHeader('bdturing-verify') || xhr.getResponseHeader('x-vc-bdturing-parameters')) });
      xhr.onerror = () => resolve({ status: 0, text: '', verify: false });
      xhr.ontimeout = () => resolve({ status: -1, text: '', verify: false });
      xhr.send(req.body);
    })`
    const result = await run<{ status: number; text: string; verify: boolean }>(contents, script)
    if (result.verify) throw new Error('OUTREACH_VERIFY')
    if (result.status === 401 || result.status === 403) throw new Error(`CREATOR_HUB_LOGIN_EXPIRED:http ${result.status}`)
    if (result.status !== 200) throw new Error(`OUTREACH_HTTP_${result.status}`)
    let json: any
    try { json = JSON.parse(result.text) } catch { throw new Error('OUTREACH_BAD_JSON') }
    if (await run<boolean>(contents, VERIFY_SHOWN).catch(() => false)) throw new Error('OUTREACH_VERIFY')
    return json
  }

  /**
   * 页面不认脚本点击（聊天图标只响应真实鼠标）。隐藏窗口收不到 sendInputEvent，
   * 所以走浏览器调试通道发鼠标事件（和真人点击一样，可信事件）。
   */
  async function click(point: { x: number; y: number }) {
    const x = Math.round(point.x)
    const y = Math.round(point.y)
    const dbg = contents.debugger
    if (!dbg.isAttached()) dbg.attach('1.3')
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await dbg.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
    }
  }

  async function step<T extends { ok: boolean; reason?: string }>(script: string) {
    const result = await run<T>(contents, script, 40_000)
    if (!result.ok) throw new Error(result.reason === 'VERIFY' ? 'OUTREACH_VERIFY' : `OUTREACH_DM_${result.reason || 'FAILED'}`)
    return result
  }

  /** 关掉盖住页面的侧栏/小窗（卖家中心才有）。侧栏是页面打开后才弹的，第一次先多等一会儿 */
  async function closeOverlays(firstTime: boolean) {
    if (!/^seller/.test(new URL(contents.getURL()).host)) return
    if (firstTime) await new Promise((resolve) => setTimeout(resolve, 4000))
    for (let round = 0; round < 3; round += 1) {
      const found = await run<{ point: { x: number; y: number } | null }>(contents, FIND_OVERLAY)
      if (!found.point) return
      await click(found.point)
      await new Promise((resolve) => setTimeout(resolve, 2000)) // 侧栏收起后页面有收起动画，要等排版停稳
    }
  }

  async function sendMessage(creatorId: string, text: string, handle = '') {
    if (!/^\d+$/.test(creatorId)) throw new Error('CREATOR_HUB_CREATOR_REQUIRED')
    // 不知道账号就核对不了选中的是不是他：不发
    if (!handle.replace(/^@/, '').trim()) throw new Error('OUTREACH_DM_WRONG_CHAT')
    await load(window, target, `affiliate/creator/detail?cid=${creatorId}`)
    // 聊天组件刚加载时，第一次点只会打开会话列表、不会选中这个达人；没出输入框就再点一次（最多 3 次）
    let reloaded = false
    for (let attempt = 1; ; attempt += 1) {
      await closeOverlays(attempt === 1)
      const button = await step<{ ok: boolean; reason?: string; x: number; y: number }>(FIND_CHAT)
      await click(button)
      const opened = await run<{ ok: boolean; reason?: string }>(contents, `(${OPEN_EDITOR})(${attempt < 3 ? 8000 : 20000}, ${JSON.stringify(handle)})`, 40_000)
      if (opened.ok) break
      // 选中的是别人：重新打开这位达人的页面再找一次，还不对就不发
      if (opened.reason === 'WRONG_CHAT' && !reloaded) {
        reloaded = true
        attempt = 0
        await load(window, target, `affiliate/creator/detail?cid=${creatorId}`)
        continue
      }
      if (opened.reason !== 'NO_EDITOR' || attempt >= 3) throw new Error(opened.reason === 'VERIFY' ? 'OUTREACH_VERIFY' : `OUTREACH_DM_${opened.reason || 'FAILED'}`)
      await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    // 聊天框可能留着草稿（页面会在打开后再把草稿放回去）：先清空并确认空了，再用真实输入打字
    await step(CLEAR_EDITOR)
    await contents.insertText(text)
    const send = await step<{ ok: boolean; reason?: string; x: number; y: number }>(`(${FIND_SEND})(${JSON.stringify(text)})`)
    // 打字这几秒里选中的人变了：清掉，不发
    if (await run<string>(contents, SELECTED_HANDLE) !== handle.replace(/^@/, '').trim().toLowerCase()) {
      await step(CLEAR_EDITOR).catch(() => undefined)
      throw new Error('OUTREACH_DM_WRONG_CHAT')
    }
    await click(send)
    try {
      const done = await step<{ ok: boolean; reason?: string; unconfirmed?: boolean }>(`(${CONFIRM_SENT})(${JSON.stringify(text)})`)
      return { unconfirmed: done.unconfirmed }
    } catch (error) {
      throw afterClickError(error, 'OUTREACH_DM_UNSURE')
    }
  }

  return {
    api,
    sendMessage,
    slot,
    close: () => {
      if (window.isDestroyed()) return
      try { if (contents.debugger.isAttached()) contents.debugger.detach() } catch { /* 已断开 */ }
      window.destroy()
    },
  }
}

/**
 * 点了「发送」以后才出的错（弹滑块、页面断了、超时）：可能已经发出去了，不能当没发再发一遍。
 * 只有话还留在输入框里（NOT_SENT）才确定没发。
 */
export function afterClickError(error: unknown, code: string): Error {
  const message = String((error as Error)?.message || error)
  return /_NOT_SENT\b/.test(message) ? new Error(message) : new Error(`${code}:${message.slice(0, 120)}`)
}

export const PAGE_HELPERS = `
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => Boolean(el) && el.offsetWidth > 0 && el.offsetHeight > 0;
  const verify = () => ${VERIFY_SHOWN};
  const textOf = (el) => (el.innerText || el.textContent || '').trim();
  const waitFor = async (find, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (verify()) return 'VERIFY'; const hit = find(); if (hit) return hit; await sleep(300); } return null; };
  // 卖家中心右边助手侧栏也有输入框（Ask me anything），不能当成私信输入框
  const editors = () => [...document.querySelectorAll('textarea, [contenteditable="true"]')].filter((el) => visible(el) && !el.closest('#workbench-right-rail, #seller-assistant-root'));
  const center = (el) => { el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
`

/**
 * 页面里：卖家中心右边的「Seller Assistant」侧栏（页面打开几秒后才弹出来）和功能评价小窗会盖住聊天图标。
 * 它们的关闭按钮也不认脚本点击，所以这里只返回位置，由主进程用真实鼠标点。没有要关的就返回 null。
 */
const FIND_OVERLAY = `(async () => {
  ${PAGE_HELPERS}
  const closer = () => {
    const rail = document.querySelector('#workbench-right-rail');
    if (rail && rail.getBoundingClientRect().width > 40) {
      const close = [...rail.querySelectorAll('button[aria-label="Close"], button[aria-label="Đóng"], button[aria-label="关闭"]')].find(visible)
        || [...rail.querySelectorAll('.arco-icon-reduce, .arco-icon-close')].map((i) => i.closest('button') || i).find(visible);
      if (close) return close;
    }
    for (const pop of document.querySelectorAll('[class*="survey" i], [class*="questionnaire" i]')) {
      if (!visible(pop)) continue;
      const x = [...pop.querySelectorAll('[class*="close" i], [aria-label="Close"]')].find(visible);
      if (x) return x;
    }
    return null;
  };
  const el = closer();
  if (!el) return { ok: true, point: null };
  const r = el.getBoundingClientRect();
  return { ok: true, point: { x: r.left + r.width / 2, y: r.top + r.height / 2 } };
})()`

/** 页面里：找到达人详情页「邀约」右边的聊天图标，返回它的位置（由主进程用真实鼠标点） */
const FIND_CHAT = `(async () => {
  ${PAGE_HELPERS}
  window.__kmEditorsBefore = new Set(editors());
  const chatButton = () => {
    const icon = [...document.querySelectorAll('.alliance-icon-Message, [class*="icon-Message"], [data-tid*="chat" i], [aria-label*="chat" i], [aria-label*="message" i], [aria-label*="tin nhắn" i]')].find(visible);
    if (icon) return icon.closest('button, [role="button"]') || icon;
    const invite = [...document.querySelectorAll('button')].find((b) => visible(b) && /^(invite|mời|邀请|邀約|เชิญ|undang|ajak)/i.test(textOf(b)));
    if (!invite) return null;
    const box = invite.getBoundingClientRect();
    const mid = box.top + box.height / 2;
    const icons = [...document.querySelectorAll('button, [role="button"]')].filter((el) => {
      if (el === invite || !visible(el) || textOf(el) || !el.querySelector('svg')) return false;
      const r = el.getBoundingClientRect();
      return r.left >= box.right - 2 && r.left - box.right < 120 && Math.abs(r.top + r.height / 2 - mid) < 18 && r.width < 64;
    });
    icons.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    return icons[0] || null;
  };
  const button = await waitFor(chatButton, 20000);
  if (button === 'VERIFY') return { ok: false, reason: 'VERIFY' };
  if (!button) return { ok: false, reason: 'NO_CHAT_BUTTON' };
  const covered = () => { const p = center(button); const top = document.elementFromPoint(p.x, p.y); return !(top && (top === button || button.contains(top) || top.contains(button))); };
  await sleep(300); // 滚动停稳后再量位置
  if (covered()) return { ok: false, reason: 'COVERED' };
  return { ok: true, ...center(button) };
})()`

/** 页面里：聊天抽屉现在选中的是哪个账号 */
const SELECTED_HANDLE = `(() => {
  ${PAGE_HELPERS}
  const card = [...document.querySelectorAll('[class*="contactCard"][class*="selected"], [class*="contactCard"][aria-selected="true"]')].find(visible);
  const name = card && card.querySelector('[class*="uname"]');
  return name ? textOf(name).replace(/^@/, '').toLowerCase() : '';
})()`

/** 页面里：等聊天抽屉的输入框出来，把光标放进去 */
const OPEN_EDITOR = `async (waitMs, handle) => {
  ${PAGE_HELPERS}
  const before = window.__kmEditorsBefore || new Set();
  const editor = await waitFor(() => {
    const list = editors();
    const named = list.find((el) => /send a message|message|tin nh|消息|ข้อความ|pesan|mensaje/i.test(el.getAttribute('placeholder') || el.getAttribute('aria-label') || el.getAttribute('data-placeholder') || ''));
    const fresh = list.filter((el) => !before.has(el));
    return named || fresh[fresh.length - 1] || null;
  }, waitMs);
  if (editor === 'VERIFY') return { ok: false, reason: 'VERIFY' };
  if (!editor) return { ok: false, reason: 'NO_EDITOR' };
  // 一定要确认选中的会话就是这位达人，不然宁可不发（防止发错人）
  if (handle) {
    const want = handle.replace(/^@/, '').trim().toLowerCase();
    const selected = await waitFor(() => {
      const card = [...document.querySelectorAll('[class*="contactCard"][class*="selected"], [class*="contactCard"][aria-selected="true"]')].find(visible);
      const name = card && card.querySelector('[class*="uname"]');
      return name ? textOf(name).replace(/^@/, '').toLowerCase() : null;
    }, 5000);
    if (selected === 'VERIFY') return { ok: false, reason: 'VERIFY' };
    if (selected !== want) return { ok: false, reason: selected ? 'WRONG_CHAT' : 'NO_EDITOR' };
  }
  if (editor.disabled || editor.readOnly || editor.getAttribute('aria-disabled') === 'true' || editor.getAttribute('contenteditable') === 'false') return { ok: false, reason: 'LIMIT' };
  document.querySelectorAll('[data-km-outreach]').forEach((el) => el.removeAttribute('data-km-outreach'));
  editor.setAttribute('data-km-outreach', '1');
  editor.focus();
  if ('value' in editor) { editor.select(); } else { document.execCommand('selectAll'); }
  return { ok: true };
}`

/** 页面里：把输入框清空（草稿是页面异步放回去的，清完再等一下确认还是空的） */
export const CLEAR_EDITOR = `(async () => {
  ${PAGE_HELPERS}
  const editor = document.querySelector('[data-km-outreach="1"]');
  if (!editor) return { ok: false, reason: 'NO_EDITOR' };
  const valueOf = () => ('value' in editor ? editor.value : editor.innerText || '');
  const clear = () => {
    editor.focus();
    if ('value' in editor) {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'value').set;
      setter.call(editor, '');
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll');
      document.execCommand('delete');
    }
  };
  for (let round = 0; round < 4; round += 1) {
    await sleep(700);
    if (!valueOf().trim()) { await sleep(700); if (!valueOf().trim()) { editor.focus(); return { ok: true }; } }
    clear();
  }
  return { ok: false, reason: 'TYPE_FAILED' };
})()`

/** 页面里：确认输入框里正好是这段话（没有就直接改值；多了别的字就不发），找到「发送」按钮，返回位置 */
export const FIND_SEND = `async (text) => {
  ${PAGE_HELPERS}
  const editor = document.querySelector('[data-km-outreach="1"]');
  if (!editor) return { ok: false, reason: 'NO_EDITOR' };
  const valueOf = () => ('value' in editor ? editor.value : editor.innerText || '').trim();
  const want = text.trim();
  await sleep(300);
  if (valueOf() !== want) {
    editor.focus();
    if ('value' in editor) {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'value').set;
      setter.call(editor, text);
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('selectAll');
      document.execCommand('insertText', false, text);
    }
    await sleep(500);
  }
  if (valueOf() !== want) return { ok: false, reason: 'TYPE_FAILED' };
  let scope = editor.parentElement;
  let send = null;
  for (let depth = 0; scope && depth < 8; depth += 1, scope = scope.parentElement) {
    send = [...scope.querySelectorAll('button, [role="button"]')].find((b) => visible(b) && /^(send|gửi|发送|發送|ส่ง|kirim|enviar)$/i.test(textOf(b)));
    if (send) break;
  }
  if (!send) return { ok: false, reason: 'NO_SEND_BUTTON' };
  await sleep(200);
  if (send.disabled || send.getAttribute('aria-disabled') === 'true' || /disabled/i.test(send.className)) return { ok: false, reason: 'LIMIT' };
  // 消息列表和输入框在同一个聊天区域里（整个抽屉），在这里数这句话出现了几次
  const panel = editor.closest('[class*="chatBox"]') || editor.closest('.chatd-root') || document.body;
  document.querySelectorAll('[data-km-outreach-panel]').forEach((el) => el.removeAttribute('data-km-outreach-panel'));
  panel.setAttribute('data-km-outreach-panel', '1');
  const sample = want.slice(0, 24);
  window.__kmSeenBefore = (panel.innerText || '').split(sample).length - 1;
  return { ok: true, ...center(send) };
}`

/** 页面里：点了发送后，等输入框清空、聊天里出现这句 */
export const CONFIRM_SENT = `async (text) => {
  ${PAGE_HELPERS}
  const editor = document.querySelector('[data-km-outreach="1"]');
  if (!editor) return { ok: false, reason: 'NOT_CONFIRMED' };
  const panel = document.querySelector('[data-km-outreach-panel="1"]') || document.body;
  const valueOf = () => ('value' in editor ? editor.value : editor.innerText || '').trim();
  const sample = text.trim().slice(0, 24);
  const seenBefore = window.__kmSeenBefore || 0;
  const end = Date.now() + 15000;
  while (Date.now() < end) {
    if (verify()) return { ok: false, reason: 'VERIFY' };
    // 输入框清空了，聊天里多了这句（可编辑 div 的字本来就算在 innerText 里，清空后数量持平）
    const cleared = !valueOf().includes(sample);
    const count = (panel.innerText || '').split(sample).length - 1;
    if (cleared && count > seenBefore) return { ok: true };
    await sleep(400);
  }
  // 点了发送、输入框也清空了，就当发出去了（看不到气泡多半是页面结构变了）；绝不能标失败让人重发
  if (!valueOf().includes(sample)) return { ok: true, unconfirmed: true };
  return { ok: false, reason: 'NOT_SENT' };
}`

/* ------------------------------------------------------------ 每店一个，闲了就关 */

type Entry = { page: Promise<OutreachPage>; users: number }

/** open：怎么开网页（测试换成假的） */
export function createOutreachPages(open: (target: ShopTarget) => Promise<OutreachPage>) {
  const entries = new Map<string, Entry>()

  const outreachPages = {
    /** 拿这个店的后台页（没有就排队开一个）。每拿一次，做完都要 release 一次 */
    async get(target: ShopTarget): Promise<OutreachPage> {
      let entry = entries.get(target.id)
      if (!entry) {
        entry = { page: open(target), users: 0 }
        entries.set(target.id, entry)
        const current = entry
        current.page.catch(() => { if (entries.get(target.id) === current) entries.delete(target.id) })
      }
      entry.users += 1
      const page = await entry.page
      // 网页卡死被总闸门关掉了：重新开
      if (page.slot?.gone()) {
        if (entries.get(target.id) === entry) entries.delete(target.id)
        return outreachPages.get(target)
      }
      page.slot?.busy()
      return page
    },
    /** 这一步做完了：没有别人在用就闲着等下一步，用得够多或内存太大就关掉，下次开新的 */
    release(id: string, page: OutreachPage) {
      const entry = entries.get(id)
      if (!entry) return
      void entry.page.then((mine) => {
        // 页面中途坏了换过新的：旧的那次不算在新页面上
        if (mine !== page || entries.get(id) !== entry) return
        entry.users = Math.max(0, entry.users - 1)
        page.slot?.step()
        if (entry.users) return
        if (page.slot?.tired()) outreachPages.drop(id)
        else page.slot?.idle(() => { if (entry.users) return false; outreachPages.drop(id); page.close(); return true })
      }).catch(() => undefined)
    },
    /** 页面坏了、要验证或登录过期：直接关，下次重开 */
    drop(id: string) {
      const entry = entries.get(id)
      if (!entry) return
      entries.delete(id)
      void entry.page.then((page) => page.close()).catch(() => undefined)
    },
    closeAll() {
      for (const id of [...entries.keys()]) outreachPages.drop(id)
    },
  }
  return outreachPages
}

export const outreachPages = createOutreachPages(create)
