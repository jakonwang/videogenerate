/**
 * 收件箱用的隐藏聊天页：每个店一个，开在平台的「Cooperation Chat」页（affiliate.tiktok.com/seller/im）。
 *
 * - 读会话列表：直接读页面上会话列表组件的数据，不点、不会把消息标成已读；页面自己连着平台的聊天长连接，新消息会自己进来
 * - 读聊天记录：用真实鼠标点开这个会话，再读右边每条消息的组件数据（点开 = 平台上标已读，和用户自己点开一样）
 * - 回复：点开会话 → 确认选中的是这位达人 → 输入框打字 → 点发送 → 确认聊天里出现这句。确认不了就不发
 * - 收件箱页开着时一直留着；没人用 5 分钟就关；30 分钟重新载入一次（防止页面断线）
 */
import { BrowserWindow } from 'electron'
import { USER_AGENT, partitionFor, type ShopTarget } from '../tiktok-creator-hub/browser'
import { CLEAR_EDITOR, CONFIRM_SENT, FIND_SEND, PAGE_HELPERS, VERIFY_SHOWN, run } from './affiliatePage'

const IDLE_MS = 5 * 60_000
const RELOAD_MS = 30 * 60_000
const LOAD_TIMEOUT_MS = 45_000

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
export type InboxRawMessage = { id: string; text: string; at: number; fromMe: boolean; card: boolean }

export type InboxPageHandle = {
  list: (max: number) => Promise<{ rows: InboxRawConversation[]; unreply?: number }>
  thread: (conversationId: string) => Promise<InboxRawMessage[]>
  reply: (conversationId: string, handle: string, text: string) => Promise<{ unconfirmed?: boolean }>
  close: () => void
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
  for (let round = 0; round < 10; round += 1) {
    const props = listProps();
    if (!props || props.dataSource.length >= max || !box) break;
    const before = props.dataSource.length;
    box.scrollTop = box.scrollHeight;
    box.dispatchEvent(new Event('scroll'));
    const grew = () => { const p = listProps(); return p && p.dataSource.length > before ? true : null; };
    await waitFor(grew, 4000);
    // 滚动没触发加载：直接叫列表的「到底了」（和用户滚到底一样，只是读下一批）
    if (!grew() && typeof props.onReachBottom === 'function') { try { props.onReachBottom(); } catch (e) { /* ignore */ } await waitFor(grew, 5000); }
    if ((listProps() || props).dataSource.length === before) break;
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
  return { ok: true, rows, unreply };
}`

/** 页面里：把这个会话滚进可见区，返回它的位置（主进程用真实鼠标点） */
const FIND_CARD = `async (id) => {
  ${PAGE_HELPERS}
  ${LIST_HELPERS}
  const find = () => [...document.querySelectorAll('[class*="contactCard"]')].find((card) => { const c = contactOf(card); return c && String(c.conversationId) === id; });
  let card = find();
  if (!card) {
    const props = listProps();
    const index = props ? props.dataSource.findIndex((c) => String(c.conversationId) === id) : -1;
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

/** 页面里：等选中的会话变成这个，读出右边的消息 */
const READ_THREAD = `async (id) => {
  ${PAGE_HELPERS}
  ${LIST_HELPERS}
  const selected = () => { const card = document.querySelector('[class*="contactCard"][class*="selected"]'); const c = contactOf(card); return c ? String(c.conversationId) : null; };
  const ok = await waitFor(() => (selected() === id ? true : null), 8000);
  if (ok === 'VERIFY') return { ok: false, reason: 'VERIFY' };
  if (!ok) return { ok: false, reason: 'WRONG_CHAT' };
  await waitFor(() => (document.querySelector('.chatd-message') ? true : null), 8000);
  await sleep(1200);
  const seen = new Set();
  const out = [];
  for (const el of document.querySelectorAll('.chatd-message')) {
    let f = fiberOf(el);
    let m = null;
    for (let i = 0; f && i < 10 && !m; i += 1, f = f.return) { const p = f.memoizedProps; if (p && p.message && p.message.messageId) m = p.message; }
    if (!m || seen.has(m.messageId)) continue;
    seen.add(m.messageId);
    const body = msgText(m);
    const shown = body.card ? (textOf(el.querySelector('.chatd-bubble') || el).split('\\n')[0] || body.text).slice(0, 80) : body.text;
    out.push({ id: String(m.messageId), text: shown, card: body.card, at: Number(m.createTime) || 0, fromMe: Boolean(m.isFromMe) });
  }
  return { ok: true, rows: out, selected: selected() };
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

/** 页面里：点发送前最后再确认一次选中的还是这个会话 */
const STILL_SELECTED = `(id) => {
  ${LIST_HELPERS}
  const c = contactOf(document.querySelector('[class*="contactCard"][class*="selected"]'));
  return { ok: Boolean(c && String(c.conversationId) === id), reason: 'WRONG_CHAT' };
}`

async function create(target: ShopTarget): Promise<{ handle: InboxPageHandle; window: BrowserWindow }> {
  // 聊天组件要窗口真的在画才会选中会话：放到屏幕外、全透明、不抢焦点地「显示」
  const window = new BrowserWindow({
    show: false,
    x: -32000,
    y: -32000,
    width: 1360,
    height: 900,
    skipTaskbar: true,
    focusable: false,
    frame: false,
    webPreferences: { partition: partitionFor(target.id), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  })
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
    await Promise.race([
      window.loadURL(imUrl(target)).catch(() => undefined),
      new Promise((resolve) => { timer = setTimeout(resolve, LOAD_TIMEOUT_MS) }),
    ])
    clearTimeout(timer)
    if (window.isDestroyed()) throw new Error('OUTREACH_PAGE_CLOSED')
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

  async function open(conversationId: string) {
    if (!/^\d+$/.test(conversationId)) throw new Error('INBOX_NO_CONVERSATION')
    await fresh()
    // 列表要先加载出来
    await step(`(${READ_LIST})(1)`, 40_000)
    const point = await step<{ ok: boolean; x: number; y: number }>(`(${FIND_CARD})(${JSON.stringify(conversationId)})`)
    await click(point)
    return step<{ ok: boolean; rows: InboxRawMessage[] }>(`(${READ_THREAD})(${JSON.stringify(conversationId)})`)
  }

  await load()

  const handle: InboxPageHandle = {
    async list(max) {
      await fresh()
      const result = await step<{ ok: boolean; rows: InboxRawConversation[]; unreply?: number }>(`(${READ_LIST})(${Math.max(1, Math.min(500, Math.round(max)))})`, 90_000)
      return { rows: result.rows.filter((row) => row.conversationId && row.handle), unreply: result.unreply }
    },
    async thread(conversationId) {
      const result = await open(conversationId)
      return result.rows
    },
    async reply(conversationId, handleName, text) {
      await open(conversationId)
      const want = String(handleName || '').replace(/^@/, '').trim().toLowerCase()
      // 选中的会话的达人账号要对得上，不然不发
      const selectedHandle = await run<string>(contents, `(() => { ${LIST_HELPERS} const c = contactOf(document.querySelector('[class*="contactCard"][class*="selected"]')); return c && c.userInfo ? String(c.userInfo.screenName || '').toLowerCase() : ''; })()`)
      if (want && selectedHandle !== want) throw new Error('INBOX_WRONG_CHAT')
      await step(`(${FOCUS_EDITOR})(${JSON.stringify(conversationId)})`)
      await step(CLEAR_EDITOR)
      await contents.insertText(text)
      const send = await step<{ ok: boolean; x: number; y: number }>(`(${FIND_SEND})(${JSON.stringify(text)})`)
      await step(`(${STILL_SELECTED})(${JSON.stringify(conversationId)})`)
      await click(send)
      const done = await step<{ ok: boolean; unconfirmed?: boolean }>(`(${CONFIRM_SENT})(${JSON.stringify(text)})`)
      return { unconfirmed: done.unconfirmed }
    },
    close() {
      if (window.isDestroyed()) return
      try { if (contents.debugger.isAttached()) contents.debugger.detach() } catch { /* 已断开 */ }
      window.destroy()
    },
  }
  return { handle, window }
}

/* ------------------------------------------------------------ 每店一个，闲了就关；同一个店的操作排队做 */

type Entry = { page: Promise<InboxPageHandle>; timer?: ReturnType<typeof setTimeout>; chain: Promise<unknown> }
const entries = new Map<string, Entry>()

function entryOf(target: ShopTarget) {
  let entry = entries.get(target.id)
  if (!entry) {
    const page = create(target).then((made) => {
      made.window.on('closed', () => { if (entries.get(target.id)?.page === page) entries.delete(target.id) })
      return made.handle
    })
    entry = { page, chain: Promise.resolve() }
    entries.set(target.id, entry)
    const current = entry
    page.catch(() => { if (entries.get(target.id) === current) entries.delete(target.id) })
  }
  return entry
}

export const inboxPages = {
  /** 在这个店的聊天页里做一件事（同一个店一件件来，做完 5 分钟没事就关） */
  use<T>(target: ShopTarget, work: (page: InboxPageHandle) => Promise<T>): Promise<T> {
    const entry = entryOf(target)
    clearTimeout(entry.timer)
    const result = entry.chain.catch(() => undefined).then(async () => work(await entry.page))
    entry.chain = result.catch(() => undefined).finally(() => {
      if (entries.get(target.id) !== entry) return
      clearTimeout(entry.timer)
      entry.timer = setTimeout(() => inboxPages.drop(target.id), IDLE_MS)
      entry.timer.unref?.()
    })
    return result.catch((error) => {
      // 页面坏了 / 要验证 / 登录过期：关掉，下次重开
      if (/OUTREACH_PAGE|VERIFY|LOGIN_EXPIRED|INBOX_NO_LIST/.test(String((error as Error)?.message))) inboxPages.drop(target.id)
      throw error
    })
  },
  isOpen(id: string) {
    return entries.has(id)
  },
  drop(id: string) {
    const entry = entries.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    entries.delete(id)
    void entry.page.then((page) => page.close()).catch(() => undefined)
  },
  closeAll() {
    for (const id of [...entries.keys()]) inboxPages.drop(id)
  },
}

/** 测试用 */
export type InboxPagesLike = Pick<typeof inboxPages, 'use'>

