/**
 * 收件箱用的隐藏聊天页：每个店一个，开在平台的「Cooperation Chat」页（affiliate.tiktok.com/seller/im）。
 *
 * - 读会话列表：直接读页面上会话列表组件的数据，不点、不会把消息标成已读；页面自己连着平台的聊天长连接，新消息会自己进来
 * - 读聊天记录：用真实鼠标点开这个会话，再读右边每条消息的组件数据（点开 = 平台上标已读，和用户自己点开一样）
 * - 回复：点开会话 → 核对会话编号、达人账号、右边显示的是这段聊天 → 打字 → 发送前再核对一次 → 点发送 → 确认聊天里出现这句。
 *   对不上就重新载入找一次，还不对就不发（见 replySafely）
 * - 没人用 90 秒就关，或别的事要用网页时让位（总闸门见 lib/hiddenPages）；30 分钟重新载入一次（防止页面断线）
 */
import { BrowserWindow } from 'electron'
import { MEDIA_ONLY, openHiddenPage, pageFlow, pageTurn, userWaiting, type HiddenSlot } from '../../lib/hiddenPages'
import { USER_AGENT, partitionFor, type ShopTarget } from '../tiktok-creator-hub/browser'
import { CLEAR_EDITOR, CONFIRM_SENT, FIND_SEND, PAGE_HELPERS, VERIFY_SHOWN, afterClickError, run } from './affiliatePage'
import { isOffline } from '../tiktok-creator-hub/backend'

/** 读、回这么多次就换个新网页 */
const PAGE_USES = 40
const RELOAD_MS = 30 * 60_000
const LOAD_TIMEOUT_MS = 45_000
/** 会话列表最多往前读这么多 */
export const LIST_CAP = 1000

export type InboxRawConversation = {
  conversationId: string
  creatorId: string
  handle: string
  avatar?: string
  locale?: string
  unread: number
  unreply: boolean
  last?: { id: string; text: string; at: number; fromMe: boolean; card: boolean }
}
/** chat：这条消息自己写的会话编号（页面没给就是空） */
export type InboxRawMessage = { id: string; text: string; at: number; fromMe: boolean; card: boolean; chat?: string }

/** 发之前最后看一眼聊天；返回原因就不发 */
export type ReplyCheck = (rows: InboxRawMessage[]) => string | null

export type InboxPageHandle = {
  /** canStop：有用户在等就读到这里先停（stopped），调用方排到后面再读一遍 */
  list: (max: number, canStop?: boolean) => Promise<{ rows: InboxRawConversation[]; unreply?: number; stopped?: boolean; more?: boolean }>
  thread: (conversationId: string) => Promise<InboxRawMessage[]>
  /** seenAt：你看的是哪条消息；打开聊天后对方又说话了、或已经回过，就不发 */
  /** check：拿平台上刚读到的聊天再看一遍，返回原因就不发（自动回复用） */
  /** creatorAt：会话列表上记着的、他最后一句话的时间，核对右边是不是他的聊天用 */
  reply: (conversationId: string, handle: string, text: string, seenAt?: number, check?: ReplyCheck, creatorAt?: number) => Promise<{ unconfirmed?: boolean }>
  close: () => void
}

/** 聊天里最新一条还是不是你看过的那条 */
export function threadMoved(rows: InboxRawMessage[], seenAt: number): string | null {
  if (!rows.length) return 'INBOX_NOT_CHECKED'
  const last = rows.reduce((a, b) => (b.at >= a.at ? b : a))
  if (last.at <= seenAt && !last.fromMe) return null
  return last.fromMe ? 'INBOX_ALREADY_REPLIED' : 'INBOX_NEW_MESSAGE'
}

/** 平台自己插的系统提示（不是谁说的话）：只在会话列表上看得到，右边的聊天里不一定有 */
export const isSystemNote = (last?: { card?: boolean; text?: string } | null) => Boolean(last?.card && last.text === '[notification]')

/**
 * 右边聊天框里显示的是不是这个会话：会话列表上的最后一条，要能在右边找到（编号一样，或同一刻同一方发的）。
 * 列表上最后一条是系统提示、或没给最后一条时，右边本来就找不到它，改认另外两样，有一样对上才算：
 * 每条消息自己写的会话编号都是他，或者他最后说的那句（时间准到毫秒）在右边。都对不上就当不是。
 */
export function showsChat(rows: InboxRawMessage[], last?: ChatTail | null, him?: { conversationId: string; creatorAt?: number }) {
  if (last && rows.some((row) => (last.id && row.id === last.id) || (last.at > 0 && row.at === last.at && row.fromMe === last.fromMe))) return true
  if (!him || !rows.length || (last && !last.system)) return false
  return rows.every((row) => row.chat === him.conversationId) || Boolean(him.creatorAt && rows.some((row) => !row.fromMe && row.at === him.creatorAt))
}
export type ChatTail = { id: string; at: number; fromMe: boolean; system?: boolean }

type Point = { x: number; y: number }
/** 在聊天页里回一条要做的几步（页面操作由外面给，这里只管顺序和核对） */
export type ReplySteps = {
  /** 点开这个会话，读右边的聊天和列表上这个会话的最后一条；again：重新载入页面再找 */
  open: (again: boolean) => Promise<{ rows: InboxRawMessage[]; last?: ChatTail | null }>
  /** 现在选中的是谁 */
  who: () => Promise<{ conversationId: string; handle: string }>
  /** 把话打进输入框，返回「发送」的位置 */
  type: () => Promise<Point>
  /** 清掉打了没发的字 */
  clear: () => Promise<unknown>
  click: (point: Point) => Promise<void>
  confirm: () => Promise<{ unconfirmed?: boolean }>
}

/**
 * 回一条，绝不发错人：发之前会话编号、达人账号、右边的聊天三样都要对上，打完字再核对一次。
 * 对不上就重新找一次；第二次还不对就不发，报 INBOX_WRONG_CHAT。点了发送以后的错不会走到重试。
 */
export async function replySafely(steps: ReplySteps, want: { conversationId: string; handle: string; seenAt?: number; check?: ReplyCheck; creatorAt?: number }): Promise<{ unconfirmed?: boolean }> {
  const handle = String(want.handle || '').replace(/^@/, '').trim().toLowerCase()
  const same = async () => {
    const now = await steps.who()
    if (!handle || now.conversationId !== want.conversationId || now.handle.replace(/^@/, '').trim().toLowerCase() !== handle) throw new Error('INBOX_WRONG_CHAT')
  }
  let send: Point
  for (let again = false; ; again = true) {
    let typed = false
    try {
      const thread = await steps.open(again)
      await same()
      if (!thread.rows.length) throw new Error('INBOX_NOT_CHECKED')
      if (!showsChat(thread.rows, thread.last, want)) throw new Error('INBOX_WRONG_CHAT')
      const problem = (want.seenAt ? threadMoved(thread.rows, want.seenAt) : null) || want.check?.(thread.rows)
      if (problem) throw new Error(problem)
      typed = true
      send = await steps.type()
      await same()
      break
    } catch (error) {
      if (typed) await steps.clear().catch(() => undefined)
      if (again || !/INBOX_WRONG_CHAT/.test(String((error as Error)?.message))) throw error
    }
  }
  await steps.click(send)
  try {
    return { unconfirmed: (await steps.confirm()).unconfirmed }
  } catch (error) {
    throw afterClickError(error, 'INBOX_SEND_UNSURE')
  }
}

export function imUrl(target: ShopTarget) {
  const query = new URLSearchParams({ shop_region: (target.region || 'VN').toUpperCase() })
  if (target.shopId) query.set('shop_id', target.shopId)
  return `https://affiliate.tiktok.com/seller/im?${query.toString()}`
}

/** 页面里：找到会话列表组件的 props（dataSource 是会话数组） */
const LIST_HELPERS = `
  const fiberOf = (el) => el && el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))];
  const listProps = () => {
    const card = document.querySelector('[class*="contactCard"]');
    let f = fiberOf(card);
    for (let i = 0; f && i < 40; i += 1, f = f.return) {
      const p = f.memoizedProps;
      if (p && Array.isArray(p.dataSource) && (!p.dataSource.length || p.dataSource[0].conversationId)) return p;
    }
    return null;
  };
  const contactOf = (card) => { let f = fiberOf(card); for (let i = 0; f && i < 6; i += 1, f = f.return) { const c = f.memoizedProps && f.memoizedProps.contact; if (c && c.conversationId) return c; } return null; };
  const scroller = () => { const v = document.querySelector('.arco-list-content.arco-list-virtual'); if (v && v.scrollHeight > v.clientHeight + 10) return v; let el = document.querySelector('[class*="contactCard"]'); while (el && el !== document.body) { const s = getComputedStyle(el); if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 10) return el; el = el.parentElement; } return null; };
  // 往下多读一批（一批 20 个）；没有更多了返回 false
  const loadMore = async () => {
    const props = listProps(), box = scroller();
    if (!props || !box) return false;
    const before = props.dataSource.length;
    box.scrollTop = box.scrollHeight;
    box.dispatchEvent(new Event('scroll'));
    const grew = () => { if (window.__kmListStop) return true; const p = listProps(); return p && p.dataSource.length > before ? true : null; };
    await waitFor(grew, 4000);
    // 滚动没触发加载：直接叫列表的「到底了」（和用户滚到底一样，只是读下一批）
    if (!grew() && typeof props.onReachBottom === 'function') { try { props.onReachBottom(); } catch (e) { /* ignore */ } await waitFor(grew, 5000); }
    return (listProps() || props).dataSource.length > before;
  };
  const msgText = (m) => {
    if (!m) return { text: '', card: false };
    const content = typeof m.content === 'string' ? m.content : '';
    if (Number(m.msgType) === 1000 && content && !/^\\s*[{\\[]/.test(content)) return { text: content, card: false };
    const type = m.ext && m.ext.type ? String(m.ext.type) : 'card';
    return { text: '[' + type + ']', card: true };
  };
`

/** 页面里：读会话列表（不够就往下滚，让页面多加载几批） */
const READ_LIST = `async (max) => {
  window.__kmListStop = false;
  ${PAGE_HELPERS}
  ${LIST_HELPERS}
  // 列表要等真的加载出来：空列表只在等了 10 秒还是空时才算（页面刚打开时也会先显示空的占位）
  const started = Date.now();
  const ready = await waitFor(() => {
    const p = listProps();
    if (p && p.dataSource.length) return p;
    if (Date.now() - started < 10000) return null;
    return p || (document.querySelector('[class*="contactCard"]') ? null : (document.querySelector('.arco-empty, [class*="empty" i]') ? 'empty' : null));
  }, 30000);
  if (ready === 'VERIFY') return { ok: false, reason: 'VERIFY' };
  if (!ready) return { ok: false, reason: location.pathname.includes('/seller/im') ? 'NO_LIST' : 'LOGIN' };
  if (ready === 'empty' || !ready.dataSource) return { ok: true, rows: [] };
  const box = scroller();
  let more = Boolean(box);
  for (let round = 0; round < Math.ceil(max / 10) + 2; round += 1) {
    const props = listProps();
    if (window.__kmListStop) break;
    if (!props || props.dataSource.length >= max || !box) break;
    if (!(await loadMore())) { more = false; break; }
  }
  if (box) box.scrollTop = 0;
  const props = listProps();
  const rows = (props ? props.dataSource : []).slice(0, max).map((c) => {
    const user = c.userInfo || {};
    const ext = c.rawExt || {};
    let biz = {};
    try { biz = JSON.parse((c.rawConversation && c.rawConversation.bizExt) || '{}'); } catch (e) { biz = {}; }
    const m = c.lastMessage;
    const body = msgText(m);
    return {
      conversationId: String(c.conversationId),
      creatorId: String(user.userId || ext.creator_oec_id || biz.creator_oec_id || ''),
      handle: String(user.screenName || biz.handle || ''),
      avatar: user.avatarUrl || biz.avatar || undefined,
      locale: user.creator_app_locale || undefined,
      unread: Number(c.unreadCount) || 0,
      unreply: Boolean(c.unreply),
      last: m ? { id: String(m.messageId || (m.rawMessage && m.rawMessage.serverId) || ''), text: body.text, card: body.card, at: Number(m.createTime) || 0, fromMe: Boolean(m.isFromMe) } : undefined,
    };
  });
  const tab = [...document.querySelectorAll('span, div, button')].map((el) => (el.childElementCount === 0 ? textOf(el) : '')).find((text) => /^(not replied|chưa trả lời|未回复|ยังไม่ตอบ)\\s*\\(\\d+\\)$/i.test(text));
  const unreply = tab ? Number(tab.replace(/\\D+/g, '')) : undefined;
  return { ok: true, rows, unreply, more, stopped: Boolean(window.__kmListStop) };
}`

/** 页面里：把这个会话滚进可见区，返回它的位置（主进程用真实鼠标点） */
const FIND_CARD = `async (id) => {
  ${PAGE_HELPERS}
  ${LIST_HELPERS}
  const find = () => [...document.querySelectorAll('[class*="contactCard"]')].find((card) => { const c = contactOf(card); return c && String(c.conversationId) === id; });
  let card = find();
  if (!card) {
    window.__kmListStop = false;
    const indexOf = () => { const p = listProps(); return p ? p.dataSource.findIndex((c) => String(c.conversationId) === id) : -1; };
    // 旧会话不在已读出来的这几屏里：接着往下找
    const until = Date.now() + 80000;
    let index = indexOf();
    while (index < 0 && Date.now() < until && !verify() && (await loadMore())) index = indexOf();
    if (verify()) return { ok: false, reason: 'VERIFY' };
    const box = scroller();
    const first = document.querySelector('[class*="contactCard"]');
    if (index < 0 || !box || !first) return { ok: false, reason: 'NO_CONVERSATION' };
    const height = (first.closest('[role="listitem"]') || first).getBoundingClientRect().height || 80;
    box.scrollTop = Math.max(0, index * height - box.clientHeight / 2);
    box.dispatchEvent(new Event('scroll'));
    card = await waitFor(find, 4000);
    if (card === 'VERIFY') return { ok: false, reason: 'VERIFY' };
    if (!card) return { ok: false, reason: 'NO_CONVERSATION' };
  }
  card.scrollIntoView({ block: 'center' });
  await sleep(300);
  const r = card.getBoundingClientRect();
  return { ok: true, x: r.left + Math.min(r.width / 2, 120), y: r.top + r.height / 2 };
}`

/**
 * 页面里：要点的位置是不是被平台公告弹窗盖住了；盖住就返回它右上角关闭按钮的位置（只找没有字的叉，不点「查看规则」这类按钮）。
 * 12-23 实查：「Creator outreach updates」公告盖住整页，点会话全点在公告上，那个店一条聊天都读不到。
 */
export const FIND_COVER = `async (point) => {
  ${PAGE_HELPERS}
  if (verify()) return { ok: false, reason: 'VERIFY' };
  const top = document.elementFromPoint(point.x, point.y);
  if (!top || top.closest('[class*="contactCard"]')) return { ok: true, covered: false };
  const dialogs = [...document.querySelectorAll('[role="dialog"], .arco-modal, [class*="modal" i], [class*="dialog" i]')].filter((el) => visible(el) && el.getBoundingClientRect().width > 200);
  for (const box of dialogs.reverse()) {
    const r = box.getBoundingClientRect();
    const icons = [...box.querySelectorAll('button, [role="button"], [class*="close" i], [aria-label="Close"], svg')].filter((el) => {
      const b = el.getBoundingClientRect();
      return b.width >= 8 && b.width <= 56 && b.height >= 8 && b.height <= 56 && !(el.textContent || '').trim();
    });
    const named = icons.find((el) => /close|đóng|关闭/i.test((el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('class') || '')));
    const corner = icons.filter((el) => { const b = el.getBoundingClientRect(); return b.left > r.left + r.width * 0.75 && b.top < r.top + r.height * 0.25; })[0];
    const hit = named || corner;
    if (hit) { const b = hit.getBoundingClientRect(); return { ok: true, covered: true, close: { x: b.left + b.width / 2, y: b.top + b.height / 2 } }; }
  }
  return { ok: true, covered: true };
}`

/** 页面里：等选中的会话变成这个，读出右边的消息 */
const READ_THREAD = `async (id, creatorAt) => {
  ${PAGE_HELPERS}
  ${LIST_HELPERS}
  const selected = () => { const card = document.querySelector('[class*="contactCard"][class*="selected"]'); const c = contactOf(card); return c ? String(c.conversationId) : null; };
  const ok = await waitFor(() => (selected() === id ? true : null), 8000);
  if (ok === 'VERIFY') return { ok: false, reason: 'VERIFY' };
  if (!ok) return { ok: false, reason: 'WRONG_CHAT' };
  await waitFor(() => (document.querySelector('.chatd-message') ? true : null), 8000);
  await sleep(1200);
  // 列表上这个会话的最后一条：右边要等到出现它，才说明已经切到这段聊天
  const tail = () => { const p = listProps(); const c = p && p.dataSource.find((item) => String(item.conversationId) === id); const m = c && c.lastMessage; if (!m) return null; const body = msgText(m); return { id: String(m.messageId || (m.rawMessage && m.rawMessage.serverId) || ''), at: Number(m.createTime) || 0, fromMe: Boolean(m.isFromMe), system: body.card && body.text === '[notification]' }; };
  const read = () => {
    const seen = new Set(), out = [];
  for (const el of document.querySelectorAll('.chatd-message')) {
    let f = fiberOf(el);
    let m = null;
    for (let i = 0; f && i < 10 && !m; i += 1, f = f.return) { const p = f.memoizedProps; if (p && p.message && p.message.messageId) m = p.message; }
    if (!m || seen.has(m.messageId)) continue;
    seen.add(m.messageId);
    const body = msgText(m);
    const shown = body.card ? (textOf(el.querySelector('.chatd-bubble') || el).split('\\n')[0] || body.text).slice(0, 80) : body.text;
    out.push({ id: String(m.messageId), text: shown, card: body.card, at: Number(m.createTime) || 0, fromMe: Boolean(m.isFromMe), chat: String(m.conversationId || (m.rawMessage && m.rawMessage.conversationId) || '') || undefined });
  }
  return out;
  };
  const shown = () => {
    const last = tail(), rows = read();
    if (last && rows.some((row) => (last.id && row.id === last.id) || (row.at === last.at && row.fromMe === last.fromMe))) return true;
    if (last && !last.system) return null;
    return rows.length && (rows.every((row) => row.chat === id) || rows.some((row) => creatorAt && !row.fromMe && row.at === creatorAt)) ? true : null;
  };
  if (await waitFor(shown, 6000) === 'VERIFY') return { ok: false, reason: 'VERIFY' };
  return { ok: true, rows: read(), last: tail() };
}`

/** 页面里：找到聊天输入框，标记好、放光标进去 */
const FOCUS_EDITOR = `async (id) => {
  ${PAGE_HELPERS}
  ${LIST_HELPERS}
  const card = document.querySelector('[class*="contactCard"][class*="selected"]');
  const c = contactOf(card);
  if (!c || String(c.conversationId) !== id) return { ok: false, reason: 'WRONG_CHAT' };
  const editor = await waitFor(() => editors().find((el) => /send a message|message|tin nh|消息/i.test(el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '')) || editors()[0] || null, 8000);
  if (editor === 'VERIFY') return { ok: false, reason: 'VERIFY' };
  if (!editor) return { ok: false, reason: 'NO_EDITOR' };
  if (editor.disabled || editor.readOnly) return { ok: false, reason: 'LIMIT' };
  document.querySelectorAll('[data-km-outreach]').forEach((el) => el.removeAttribute('data-km-outreach'));
  editor.setAttribute('data-km-outreach', '1');
  editor.focus();
  return { ok: true };
}`

/** 页面里：现在选中的是哪个会话、哪位达人 */
const SELECTED = `(() => {
  ${LIST_HELPERS}
  const c = contactOf(document.querySelector('[class*="contactCard"][class*="selected"]'));
  // 账号的取法和读会话列表时一样：有的会话只在 bizExt 里写了账号
  let biz = {};
  try { biz = JSON.parse((c && c.rawConversation && c.rawConversation.bizExt) || '{}'); } catch (e) { biz = {}; }
  return { conversationId: c ? String(c.conversationId) : '', handle: c ? String((c.userInfo && c.userInfo.screenName) || biz.handle || '') : '' };
})()`

const ownerOf = (id: string) => `inbox:${id}`
type Made = { handle: InboxPageHandle; slot?: HiddenSlot }

async function create(target: ShopTarget): Promise<Made> {
  // 聊天组件要窗口真的在画才会选中会话：放到屏幕外、全透明、不抢焦点地「显示」
  const { window, slot } = await openHiddenPage('inbox', () => new BrowserWindow({
    show: false,
    x: -32000,
    y: -32000,
    width: 1360,
    height: 900,
    skipTaskbar: true,
    focusable: false,
    frame: false,
    webPreferences: { partition: partitionFor(target.id), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  }), { block: MEDIA_ONLY, maxSteps: PAGE_USES, owner: ownerOf(target.id) })
  window.webContents.setUserAgent(USER_AGENT)
  window.webContents.setAudioMuted(true)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.setOpacity(0)
  window.setIgnoreMouseEvents(true)
  window.showInactive()
  const contents = window.webContents
  let loadedAt = 0

  async function load() {
    let timer: ReturnType<typeof setTimeout> | undefined
    let offline = false
    await Promise.race([
      window.loadURL(imUrl(target)).catch((error) => { offline = isOffline(error) }),
      new Promise((resolve) => { timer = setTimeout(resolve, LOAD_TIMEOUT_MS) }),
    ])
    clearTimeout(timer)
    if (window.isDestroyed()) throw new Error('OUTREACH_PAGE_CLOSED')
    // 网断了不是登录失效
    if (offline) throw new Error('OUTREACH_PAGE_OFFLINE')
    const url = contents.getURL()
    if (!/\/seller\/im/.test(url)) {
      if (!url || url === 'about:blank') throw new Error('OUTREACH_PAGE_TIMEOUT')
      throw new Error('CREATOR_HUB_LOGIN_EXPIRED:inbox')
    }
    loadedAt = Date.now()
  }

  async function fresh() {
    if (!loadedAt || Date.now() - loadedAt > RELOAD_MS) await load()
    if (await run<boolean>(contents, VERIFY_SHOWN).catch(() => false)) throw new Error('OUTREACH_VERIFY')
  }

  async function click(point: { x: number; y: number }) {
    const dbg = contents.debugger
    if (!dbg.isAttached()) dbg.attach('1.3')
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await dbg.sendCommand('Input.dispatchMouseEvent', { type, x: Math.round(point.x), y: Math.round(point.y), button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 })
    }
  }

  async function step<T extends { ok: boolean; reason?: string }>(script: string, timeoutMs = 40_000) {
    const result = await run<T>(contents, script, timeoutMs)
    if (!result.ok) throw new Error(result.reason === 'VERIFY' ? 'OUTREACH_VERIFY' : result.reason === 'LOGIN' ? 'CREATOR_HUB_LOGIN_EXPIRED:inbox' : `INBOX_${result.reason || 'FAILED'}`)
    return result
  }

  /** 会话的位置；有公告弹窗盖着就先关掉（一次可能弹几个） */
  async function uncovered(conversationId: string) {
    for (let round = 0; ; round += 1) {
      const point = await step<{ ok: boolean; x: number; y: number }>(`(${FIND_CARD})(${JSON.stringify(conversationId)})`, 110_000)
      const cover = await step<{ ok: boolean; covered: boolean; close?: { x: number; y: number } }>(`(${FIND_COVER})(${JSON.stringify({ x: point.x, y: point.y })})`)
      if (!cover.covered) return point
      if (!cover.close || round >= 3) throw new Error('INBOX_COVERED')
      await click(cover.close)
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }

  async function open(conversationId: string, tries = 2, creatorAt = 0) {
    if (!/^\d+$/.test(conversationId)) throw new Error('INBOX_NO_CONVERSATION')
    await fresh()
    // 列表要先加载出来
    await step(`(${READ_LIST})(1)`, 40_000)
    // 没选中就再点一次：还没开始打字，重来不会重复发
    for (let attempt = 1; ; attempt += 1) {
      const point = await uncovered(conversationId)
      await click(point)
      try {
        return await step<{ ok: boolean; rows: InboxRawMessage[]; last?: ChatTail | null }>(`(${READ_THREAD})(${JSON.stringify(conversationId)}, ${Number(creatorAt) || 0})`)
      } catch (error) {
        if (attempt >= tries || !/INBOX_WRONG_CHAT/.test(String((error as Error)?.message))) throw error
      }
    }
  }

  try {
    await load()
  } catch (error) {
    // 打不开也要关掉，不然窗口一直留着、位置也一直占着
    if (!window.isDestroyed()) window.destroy()
    throw error
  }

  const handle: InboxPageHandle = {
    async list(max, canStop) {
      await fresh()
      const watch = canStop ? setInterval(() => { if (userWaiting(ownerOf(target.id))) void run(contents, 'window.__kmListStop = true').catch(() => undefined) }, 400) : undefined
      try {
        const result = await step<{ ok: boolean; rows: InboxRawConversation[]; unreply?: number; stopped?: boolean; more?: boolean }>(`(${READ_LIST})(${Math.max(1, Math.min(LIST_CAP, Math.round(max)))})`, 90_000 + Math.max(0, max - 120) * 400)
        return { rows: result.rows.filter((row) => row.conversationId && row.handle), unreply: result.unreply, stopped: result.stopped, more: result.more }
      } finally {
        clearInterval(watch)
      }
    },
    async thread(conversationId) {
      const result = await open(conversationId)
      return result.rows
    },
    async reply(conversationId, handleName, text, seenAt, check, creatorAt) {
      return replySafely({
        open: (again) => {
          if (again) loadedAt = 0
          return open(conversationId, 1, creatorAt)
        },
        who: () => run(contents, SELECTED),
        async type() {
          await step(`(${FOCUS_EDITOR})(${JSON.stringify(conversationId)})`)
          await step(CLEAR_EDITOR)
          await contents.insertText(text)
          return step<{ ok: boolean } & Point>(`(${FIND_SEND})(${JSON.stringify(text)})`)
        },
        clear: () => step(CLEAR_EDITOR),
        click,
        confirm: () => step<{ ok: boolean; unconfirmed?: boolean }>(`(${CONFIRM_SENT})(${JSON.stringify(text)})`),
      }, { conversationId, handle: handleName, seenAt, check, creatorAt })
    },
    close() {
      if (window.isDestroyed()) return
      try { if (contents.debugger.isAttached()) contents.debugger.detach() } catch { /* 已断开 */ }
      window.destroy()
    },
  }
  return { handle, slot }
}

/* ------------------------------------------------------------ 每店一个，闲了就关；同一个店的操作排队做 */

type Entry = { made: Promise<Made>; users: number }

/** open：怎么开网页（测试换成假的） */
export function createInboxPages(open: (target: ShopTarget) => Promise<Made>) {
  const entries = new Map<string, Entry>()

  function entryOf(target: ShopTarget) {
    let entry = entries.get(target.id)
    if (!entry) {
      entry = { made: open(target), users: 0 }
      entries.set(target.id, entry)
      const current = entry
      current.made.catch(() => { if (entries.get(target.id) === current) entries.delete(target.id) })
    }
    return entry
  }

  function drop(id: string) {
    const entry = entries.get(id)
    if (!entry) return
    entries.delete(id)
    void entry.made.then((made) => made.handle.close()).catch(() => undefined)
  }

  /** 做一件事：轮到了才拿网页，前一件把网页弄坏、换掉了也不影响后一件 */
  async function runOne<T>(target: ShopTarget, work: (page: InboxPageHandle) => Promise<T>): Promise<T> {
    const open = await entries.get(target.id)?.made.catch(() => undefined)
    // 网页卡死被总闸门关掉了：重新开
    if (open?.slot?.gone()) entries.delete(target.id)
    const entry = entryOf(target)
    entry.users += 1
    let made: Made | undefined
    try {
      made = await entry.made
      made.slot?.busy()
      return await work(made.handle)
    } catch (error) {
      // 页面坏了 / 要验证 / 登录过期：关掉，下次重开
      if (/OUTREACH_PAGE|VERIFY|LOGIN_EXPIRED|INBOX_NO_LIST/.test(String((error as Error)?.message)) && entries.get(target.id) === entry) drop(target.id)
      throw error
    } finally {
      entry.users -= 1
      made?.slot?.step()
      if (made && !entry.users && entries.get(target.id) === entry) {
        const { handle, slot } = made
        // 用得够多或内存太大：这件事（包括发完的核对）已经做完，关掉，下次开新的
        if (slot?.tired()) drop(target.id)
        else slot?.idle(() => { if (entry.users) return false; drop(target.id); handle.close(); return true })
      }
    }
  }

  return {
    /** 在这个店的聊天页里做一件事（同一个店一件件来，用户点的先） */
    use<T>(target: ShopTarget, work: (page: InboxPageHandle) => Promise<T>): Promise<T> {
      return pageTurn(ownerOf(target.id), () => pageFlow(() => runOne(target, work)))
    },
    isOpen: (id: string) => entries.has(id),
    drop,
    closeAll() {
      for (const id of [...entries.keys()]) drop(id)
    },
  }
}

export const inboxPages = createInboxPages(create)

/** 测试用 */
export type InboxPagesLike = Pick<typeof inboxPages, 'use'>

