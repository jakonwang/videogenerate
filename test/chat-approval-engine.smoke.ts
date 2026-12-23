import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { createFakeChannel } from '../src/main/modules/chat-approval/channels/fake'
import { createEngine } from '../src/main/modules/chat-approval/engine'
import { createApprovalStore } from '../src/main/modules/chat-approval/store'
import type { Action, InboundClick, InboundWho, Item, Row, RunResult, Source } from '../src/main/modules/chat-approval/types'
import { CHAT_APPROVAL_DEFAULTS } from '../src/shared/chatApproval'

const MINUTE = 60_000
const me: InboundWho = { openId: 'ou_me', tenantKey: 't1', chatId: 'oc_me', chatType: 'p2p' }
const item = (patch: Partial<Item> = {}): Item => ({
  source: 'manager', sourceId: 'a1', kind: 'manager', topic: patch.sourceId || 'a1', version: 'v1', title: '给商品加预算', facts: [], media: [],
  actions: ['approve', 'reject'], risk: {}, urgent: true, ...patch,
})
const video = (patch: Partial<Item> = {}) => item({ source: 'manager', kind: 'review', title: '成片待审', media: [{ type: 'video', path: 'D:/a.mp4' }], ...patch })

let root = ''
let passed = 0

async function world() {
  const dir = await mkdtemp(join(root, 'case-'))
  configureAppPathRuntime({ dataDir: dir, userDataDir: dir })
  let clock = new Date(2026, 11, 24, 12).getTime()
  const settings = structuredClone(CHAT_APPROVAL_DEFAULTS)
  settings.enabled = true
  const channel = createFakeChannel()
  const items = new Map<string, Item>()
  const handled = new Map<string, string>()
  const runs: { item: Item; action: Action; note?: string }[] = []
  const w = {
    settings, channel, items, handled, runs,
    listError: false, getError: false,
    onRun: undefined as undefined | (() => Promise<RunResult> | RunResult),
    onFollow: undefined as undefined | (() => RunResult),
    now: () => clock,
    pass(ms: number) { clock += ms },
    eventNo: 0,
  }
  const source: Source = {
    name: 'manager',
    async list() { if (w.listError) throw new Error('读不到'); return structuredClone([...items.values()]) },
    async get(id) {
      if (w.getError) throw new Error('读不到')
      const found = items.get(id)
      if (found) return { state: 'open', item: structuredClone(found) }
      return handled.has(id) ? { state: 'handled', by: handled.get(id) } : { state: 'gone' }
    },
    async run(target, action, input) {
      runs.push({ item: target, action, ...input })
      const result = w.onRun ? await w.onRun() : { status: 'done' as const, message: '办好了' }
      if (result.status !== 'failed') { items.delete(target.sourceId); handled.set(target.sourceId, '你') }
      return result
    },
    async follow() { return w.onFollow!() },
  }
  let store = createApprovalStore()
  const build = () => createEngine({ store, channel, sources: [source], settings: () => settings, now: w.now })
  let engine = build()
  const bind = () => store.mutate((db) => { db.owner = { openId: me.openId, tenantKey: me.tenantKey, chatId: me.chatId, boundAt: clock } })
  await bind()
  const rows = async () => structuredClone((await store.read()).rows)
  return Object.assign(w, {
    bind, rows,
    engine: () => engine,
    store: () => store,
    row: async (index = -1) => (await rows()).at(index)!,
    async tick() { await engine.tick(); await engine.idle() },
    /** 只装作断电：换一份从硬盘读的记录和新的引擎 */
    async reboot(change?: (row: Row) => void) {
      if (change) await store.mutate((db) => { db.rows.forEach(change) })
      store = createApprovalStore()
      engine = build()
      await engine.start()
    },
    async click(row: Row, op: InboundClick['value']['op'], patch: Partial<InboundClick> & { nonce?: string } = {}) {
      const { nonce = row.confirm?.nonce, ...rest } = patch
      const toast = await engine.handlers.onClick({ eventId: `e${++w.eventNo}`, at: clock, who: me, messageId: row.messageId!, value: { rowId: row.id, op, nonce }, ...rest })
      return toast.toast
    },
    async text(text: string, patch: { at?: number; replyTo?: string; who?: InboundWho; eventId?: string } = {}) {
      await engine.handlers.onText({ eventId: `e${++w.eventNo}`, at: clock, who: me, messageId: `in${w.eventNo}`, text, ...patch })
      await engine.idle()
      return channel.of('text').at(-1)?.text || ''
    },
  })
}
type World = Awaited<ReturnType<typeof world>>
async function check(name: string, run: (w: World) => Promise<void>) {
  try { await run(await world()) } catch (error) { console.error(`没过：${name}`); throw error }
  passed += 1
}
const ops = (w: World, row: Row) => (w.channel.shown(row.messageId!)?.buttons || []).map((button) => button.value.op)

async function main() {
  root = await mkdtemp(join(tmpdir(), 'chat-approval-'))
  await check('先发视频再发卡，点同意只办一次；重复事件、连点都不再办', async (w) => {
    w.items.set('a1', video())
    await w.tick()
    assert.deepEqual(w.channel.calls.map((call) => call.op), ['media', 'card'])
    const row = await w.row()
    assert.equal(row.status, 'sent'); assert.equal(row.mediaSent, true); assert.match(row.shortId, /^[2-9A-HJKMNP-Z]{4}$/)
    assert.equal(await w.engine().waiting(), 1)
    let release = () => {}
    w.onRun = () => new Promise((resolve) => { release = () => resolve({ status: 'done', message: '已通过' }) })
    const [first, second] = await Promise.all([w.click(row, 'approve', { eventId: 'same' }), w.click(row, 'approve')])
    assert.match(first, /收到/); assert.match(second, /正在处理/)
    assert.match(await w.click(row, 'approve', { eventId: 'same' }), /已经收到/)
    while (!w.runs.length) await new Promise((resolve) => setTimeout(resolve, 5))
    // 开始办之前已经写进硬盘
    assert.equal((await createApprovalStore().read()).rows[0].status, 'executing')
    release()
    await w.engine().idle()
    assert.match(await w.click(row, 'approve'), /处理过/)
    await w.tick(); await w.tick()
    assert.equal(w.runs.length, 1)
    assert.equal((await w.row()).status, 'done')
    assert.equal((await w.rows()).length, 1)
    assert.deepEqual(ops(w, row), [])
    assert.equal(w.channel.of('card').length, 1)
  })

  await check('电脑上先处理了：卡片更新，点了也不办', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const row = await w.row()
    w.items.clear(); w.handled.set('a1', '你')
    await w.click(row, 'approve'); await w.engine().idle()
    assert.equal((await w.row()).status, 'handled_elsewhere')
    w.items.set('b', item({ sourceId: 'b' })); await w.tick()
    w.items.clear(); w.handled.set('b', '你'); await w.tick()
    assert.equal((await w.row()).status, 'handled_elsewhere')
    assert.match(w.channel.shown((await w.row()).messageId!)!.body, /别处处理/)
    assert.equal(w.runs.length, 0)
  })

  await check('来源读不到：不当成处理完；点了退回去，之后还能办', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const row = await w.row()
    w.listError = true; await w.tick()
    assert.equal((await w.row()).status, 'sent')
    // 名单里漏了，单独读也读不到
    w.listError = false; w.items.clear(); w.getError = true; await w.tick()
    assert.equal((await w.row()).status, 'sent')
    await w.click(row, 'approve'); await w.engine().idle()
    assert.equal((await w.row()).status, 'sent')
    assert.match(w.channel.of('text').at(-1)!.text!, /没有办/)
    w.getError = false; w.items.set('a1', item())
    await w.click(row, 'approve'); await w.engine().idle()
    assert.equal(w.runs.length, 1)
  })

  await check('点之前换了版本：旧卡作废，发新卡', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const old = await w.row()
    w.items.set('a1', item({ version: 'v2' }))
    await w.click(old, 'approve')
    await w.engine().idle()
    const [first, next] = await w.rows()
    assert.equal(first.status, 'superseded'); assert.equal(next.status, 'sent'); assert.equal(next.version, 'v2')
    assert.equal(w.runs.length, 0)
    w.items.set('a1', item({ version: 'v3' })); await w.tick()
    assert.deepEqual((await w.rows()).map((row) => row.status), ['superseded', 'superseded', 'sent'])
    assert.deepEqual(ops(w, next), [])
    // 换了编号、同一件事
    w.items.clear(); w.items.set('z', item({ sourceId: 'z', topic: 'a1' })); await w.tick()
    assert.deepEqual((await w.rows()).map((row) => row.status), ['superseded', 'superseded', 'superseded', 'sent'])
  })

  await check('要确认的：取消、旧确认卡、超时、确认前换版本', async (w) => {
    w.items.set('a1', item({ risk: { approve: 'confirm' } }))
    await w.tick()
    const row = await w.row()
    const ask = async () => { await w.click(row, 'approve'); await w.engine().idle(); const now = await w.row(0); assert.equal(now.status, 'confirming'); return now }
    const first = await ask()
    assert.deepEqual(ops(w, row), ['confirm', 'cancel'])
    assert.match(await w.click(first, 'cancel'), /没有办/); await w.engine().idle()
    assert.equal((await w.row()).status, 'sent')
    assert.deepEqual(ops(w, row), ['approve', 'reject'])
    const second = await ask()
    assert.match(await w.click(second, 'confirm', { nonce: first.confirm!.nonce }), /失效/)
    w.pass(11 * MINUTE)
    assert.match(await w.click(second, 'confirm'), /超时/); await w.engine().idle()
    assert.equal((await w.row()).status, 'sent')
    await ask(); w.pass(11 * MINUTE); await w.tick()
    assert.equal((await w.row()).status, 'sent')
    const third = await ask()
    w.items.set('a1', item({ version: 'v2', risk: { approve: 'confirm' } }))
    await w.click(third, 'confirm'); await w.engine().idle()
    assert.equal((await w.row(0)).status, 'superseded')
    assert.equal(w.runs.length, 0)
    const fresh = await w.row()
    await w.click(fresh, 'approve'); await w.engine().idle()
    await w.click(await w.row(), 'confirm'); await w.engine().idle()
    assert.equal(w.runs.length, 1); assert.equal(w.runs[0].item.version, 'v2')
  })

  await check('发出去以后才变成要确认的：再问一次；确认后又变，还要再问', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const row = await w.row()
    w.items.set('a1', item({ risk: { approve: 'confirm' } }))
    await w.click(row, 'approve'); await w.engine().idle()
    assert.equal((await w.row()).status, 'confirming')
    await w.click(await w.row(), 'cancel')
    w.items.set('a1', item()); w.pass(20 * MINUTE)
    await w.text('同意', { at: w.now() - 11 * MINUTE })
    const asked = await w.row()
    w.items.set('a1', item({ risk: { approve: 'confirm' } }))
    await w.click(asked, 'confirm'); await w.engine().idle()
    const again = await w.row()
    assert.equal(again.status, 'confirming'); assert.notEqual(again.confirm!.nonce, asked.confirm!.nonce)
    assert.equal(w.runs.length, 0)
    await w.click(again, 'confirm'); await w.engine().idle()
    assert.equal(w.runs.length, 1)
  })

  await check('「开始办」存不进硬盘就不办', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const store = w.store()
    const mutate = store.mutate
    store.mutate = (fn) => mutate((db) => {
      const result = fn(db)
      if (db.rows[0].status === 'executing') throw new Error('硬盘满了')
      return result
    })
    await w.click(await w.row(), 'approve'); await w.engine().idle()
    assert.equal(w.runs.length, 0); assert.equal((await w.row()).status, 'sent')
    assert.match(w.channel.of('text').at(-1)!.text!, /没有办/)
  })

  await check('过期', async (w) => {
    w.items.set('a1', item({ expiresAt: w.now() + 5 * MINUTE }))
    await w.tick()
    const row = await w.row()
    w.pass(6 * MINUTE)
    assert.match(await w.click(row, 'approve'), /过期/)
    await w.tick()
    assert.equal((await w.row()).status, 'expired')
    assert.equal((await w.rows()).length, 1); assert.equal(w.runs.length, 0)
  })

  await check('别人、群里、别的消息点了都不算', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const row = await w.row()
    for (const who of [{ ...me, openId: 'x' }, { ...me, chatType: 'group' as const }, { ...me, tenantKey: 'x' }]) {
      assert.match(await w.click(row, 'approve', { who }), /店主/)
      await w.text('同意', { who })
    }
    assert.match(await w.click(row, 'approve', { messageId: 'other' }), /失效/)
    await w.engine().idle()
    assert.equal(w.runs.length, 0); assert.equal((await w.row()).status, 'sent'); assert.equal(w.channel.of('text').length, 0)
  })

  await check('发到一半断电：同一个编号重发，手机上只有一条', async (w) => {
    w.items.set('a1', video())
    await w.tick()
    const before = await w.row()
    await w.reboot((row) => { row.status = 'sending'; delete row.messageId; row.mediaMessageIds = [] })
    await w.tick()
    const after = await w.row()
    assert.equal(after.status, 'sent'); assert.equal(after.messageId, before.messageId)
    assert.equal(new Set(w.channel.of('card').map((call) => call.uuid)).size, 1)
    assert.equal(new Set(w.channel.of('media').map((call) => call.uuid)).size, 1)
  })

  await check('办到一半断电：不重办，说不准；核对和确认中的退回去', async (w) => {
    for (const id of ['a', 'b', 'c']) w.items.set(id, item({ sourceId: id }))
    await w.tick()
    const states = { a: 'executing', b: 'deciding', c: 'confirming' } as const
    await w.reboot((row) => { row.status = states[row.sourceId as 'a'] })
    await w.tick()
    assert.deepEqual((await w.rows()).map((row) => row.status), ['unknown', 'sent', 'sent'])
    assert.match((await w.row(0)).result!, /软件/)
    assert.match(await w.click(await w.row(0), 'approve'), /处理过/)
    await w.engine().idle()
    assert.equal(w.runs.length, 0)
  })

  await check('办完卡片没更新成：只重试更新，最后改发文字', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    w.channel.fail('update')
    await w.click(await w.row(), 'approve'); await w.engine().idle()
    assert.equal((await w.row()).cardDirty, true)
    await w.reboot()
    for (let i = 0; i < 4; i += 1) { w.pass(31 * MINUTE); await w.tick() }
    assert.equal(w.runs.length, 1)
    assert.equal((await w.row()).cardDirty, false)
    assert.equal(w.channel.of('text').length, 1); assert.match(w.channel.of('text')[0].text!, /办好了/)
  })

  await check('办的时候出错：别处办了就说别处办了，否则没办成；都不重办', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    w.onRun = () => { throw new Error('平台没答应') }
    await w.click(await w.row(), 'approve'); await w.engine().idle()
    assert.equal((await w.row()).status, 'failed')
    assert.match(w.channel.of('text').at(-1)!.text!, /平台没答应/)
    await w.tick()
    assert.equal((await w.rows()).length, 1)
    w.items.set('b', item({ sourceId: 'b' })); await w.tick()
    w.onRun = () => { w.items.delete('b'); w.handled.set('b', '你'); throw new Error('已处理') }
    await w.click(await w.row(), 'approve'); await w.engine().idle()
    assert.equal((await w.row()).status, 'handled_elsewhere')
    assert.equal(w.runs.length, 2)
  })

  await check('要等一会儿的事：跟到有结果', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    w.onRun = () => ({ status: 'running', message: '开始了', followId: 'f1' })
    w.onFollow = () => ({ status: 'running', message: '开始了', followId: 'f1' })
    await w.click(await w.row(), 'approve'); await w.engine().idle(); await w.tick()
    assert.equal((await w.row()).status, 'running')
    w.onFollow = () => ({ status: 'done', message: '做完了' })
    await w.tick()
    assert.equal((await w.row()).status, 'done'); assert.equal((await w.row()).result, '做完了')
  })

  await check('视频没发到：不给通过；补发到了才给', async (w) => {
    w.items.set('a1', video())
    w.channel.fail('media')
    await w.tick()
    const row = await w.row()
    assert.equal(row.status, 'sent'); assert.equal(row.mediaSent, false)
    assert.deepEqual(ops(w, row), ['reject'])
    assert.match(await w.click(row, 'approve'), /完整视频/)
    assert.match(await w.text('同意', { replyTo: row.messageId }), /完整视频/)
    assert.equal(w.runs.length, 0)
    w.channel.fail('media', 0); w.pass(MINUTE); await w.tick()
    assert.deepEqual(ops(w, row), ['approve', 'reject'])
  })

  await check('卡片发不出去：隔一会儿重发，不丢', async (w) => {
    w.items.set('a1', item())
    w.channel.fail('card')
    const waits: number[] = []
    for (let i = 0; i < 5; i += 1) { await w.tick(); const row = await w.row(); assert.equal(row.status, 'queued'); waits.push(row.nextTryAt! - w.now()); w.pass(waits[i]) }
    assert.deepEqual(waits, [10_000, MINUTE, 5 * MINUTE, 30 * MINUTE, 30 * MINUTE])
    w.channel.fail('card', 0); await w.tick()
    assert.equal((await w.row()).status, 'sent')
  })

  await check('打字：要认得是哪一条，看不懂就不办，只能电脑办的不办', async (w) => {
    w.items.set('a', item({ sourceId: 'a' })); w.items.set('b', item({ sourceId: 'b' }))
    await w.tick()
    const [a, b] = await w.rows()
    assert.match(await w.text('同意'), /哪一条/)
    assert.match(await w.text('同意', { replyTo: 'unknown-message' }), /哪一条/)
    assert.match(await w.text('随便吧'), /没看懂/)
    assert.match(await w.text(`同意 ${b.shortId}`, { replyTo: a.messageId }), /对不上/)
    assert.equal(w.runs.length, 0)
    assert.match(await w.text(`拒绝 ${a.shortId} 太贵了`), /办好了/)
    assert.deepEqual([w.runs[0].action, w.runs[0].item.sourceId, w.runs[0].note], ['reject', 'a', '太贵了'])
    await w.text('同意', { eventId: 'once' }); await w.text('同意', { eventId: 'once' })
    assert.equal(w.runs.length, 2)
    w.items.set('c', item({ sourceId: 'c', risk: { approve: 'desktopOnly' }, desktopReason: '要在电脑上选人。' })); await w.tick()
    assert.match(await w.text('同意'), /选人/)
    assert.match(await w.click(await w.row(), 'approve'), /电脑/)
    const cards = w.channel.of('card').length
    await w.text('待办')
    assert.equal(w.channel.of('card').length, cards + 1)
    assert.equal(w.runs.length, 2)
  })

  await check('断线后补收到的「同意」要再确认，「拒绝」直接办', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    w.pass(20 * MINUTE)
    assert.match(await w.text('同意', { at: w.now() - 11 * MINUTE }), /确认/)
    const row = await w.row()
    assert.equal(row.status, 'confirming'); assert.equal(w.runs.length, 0)
    await w.click(row, 'confirm'); await w.engine().idle()
    assert.equal(w.runs.length, 1)
  })

  await check('关掉以后不发也不办', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const row = await w.row()
    w.settings.enabled = false
    const count = w.channel.calls.length
    assert.match(await w.click(row, 'approve'), /已关闭/)
    await w.text('同意')
    w.items.set('b', item({ sourceId: 'b' })); await w.tick()
    await w.engine().notify({ key: 'n', title: '提醒', body: '', tone: 'info', urgent: true })
    assert.equal(w.channel.calls.length, count); assert.equal(w.runs.length, 0)
    w.settings.enabled = true; w.settings.kinds.manager = false; await w.tick()
    assert.equal((await w.rows()).length, 1)
  })

  await check('一次来很多：先发几条，其余合成一条，只说一次；点名要看的马上发', async (w) => {
    for (let i = 0; i < 9; i += 1) w.items.set(`i${i}`, item({ sourceId: `i${i}` }))
    await w.tick(); await w.tick()
    assert.equal((await w.rows()).filter((row) => row.status === 'sent').length, 6)
    assert.equal(w.channel.of('card').length, 7)
    const queued = (await w.rows()).find((row) => row.status === 'queued')!
    assert.match(await w.text(`同意 ${queued.shortId}`), /还没发给你看/)
    assert.equal((await w.rows()).find((row) => row.id === queued.id)!.status, 'sent')
    assert.equal(w.runs.length, 0)
  })

  await check('提醒：免打扰先攒着，急的马上发，同一件只说一次', async (w) => {
    w.pass(12 * 60 * MINUTE) // 夜里 0 点
    const notice = { key: 'n1', title: '今天的简报', body: '都好', tone: 'info' as const, urgent: false }
    await w.engine().notify(notice)
    assert.equal(w.channel.of('card').length, 0)
    await w.engine().notify({ ...notice, key: 'n2', urgent: true })
    assert.equal(w.channel.of('card').length, 1)
    w.pass(8 * 60 * MINUTE); await w.tick()
    assert.equal(w.channel.of('card').length, 2)
    await w.engine().notify(notice); await w.tick()
    assert.equal(w.channel.of('card').length, 2)
  })

  await check('解绑：旧消息失效、不联系通道；重新绑定后重新发', async (w) => {
    w.items.set('a1', item())
    await w.tick()
    const old = await w.row()
    const count = w.channel.calls.length
    await w.engine().invalidateAll()
    await w.store().mutate((db) => { delete db.owner })
    await w.tick()
    assert.equal((await w.row()).status, 'expired'); assert.equal(w.channel.calls.length, count)
    await w.bind()
    assert.match(await w.click(old, 'approve'), /失效/)
    await w.tick()
    assert.deepEqual((await w.rows()).map((row) => row.status), ['expired', 'sent'])
    assert.equal(w.runs.length, 0)
    w.pass(31 * 24 * 60 * MINUTE); await w.tick()
    assert.deepEqual((await w.rows()).map((row) => row.status), ['sent'], '处理完的 30 天后清掉')
    assert.equal((await w.store().read()).seenEvents.length, 0)
  })

  console.log(`chat-approval-engine smoke passed (${passed})`)
}

main().catch((error) => { console.error(error); process.exitCode = 1 }).finally(() => rm(root, { recursive: true, force: true }))
