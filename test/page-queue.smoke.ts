// 用户点的先、长任务让位再接着、发送不打断、排队能取消、不死锁。全用假窗口。
import assert from 'node:assert/strict'
import { createHiddenPageGate, pageFlow } from '../src/main/lib/hiddenPages'
import { inBackground, pageAsk } from '../src/main/lib/pageAsk'

const wait = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))
let live = 0, peak = 0, made = 0
class FakeWindow {
  dead = false
  handlers: Array<() => void> = []
  webContents = { id: ++made, getOSProcessId: () => made }
  constructor() { live += 1; peak = Math.max(peak, live) }
  isDestroyed() { return this.dead }
  on(_name: string, fn: () => void) { this.handlers.push(fn); return this as any }
  destroy() { if (this.dead) return; this.dead = true; live -= 1; this.handlers.forEach((fn) => fn()) }
}
const open = () => new FakeWindow() as any

// 闸门的计时器不拦着进程退出，测试里自己撑住
setInterval(() => undefined, 1000)

async function main() {
  // 插队：后台排着 3 件，用户后来的先轮到；同是用户的按先后
  {
    const gate = createHiddenPageGate()
    const held = [await gate.open('a', open), await gate.open('b', open)]
    const order: string[] = []
    const job = (name: string) => gate.open(name, open).then(async ({ window }) => { order.push(name); await wait(2); window.destroy() })
    const all = [job('bg1'), job('bg2'), job('bg3'), pageAsk('x', () => job('user1')), pageAsk('y', () => job('user2')), pageAsk('z', () => inBackground(() => job('prefetch')))]
    await wait()
    held[0]!.window.destroy()
    await Promise.all(all)
    assert.deepEqual(order, ['user1', 'user2', 'bg1', 'bg2', 'bg3', 'prefetch'])
    held[1]!.window.destroy()
  }

  // 闲着但还在保留时间内的网页：后台来了不动它，用户来了马上关
  {
    const gate = createHiddenPageGate({ max: 1 })
    const kept = await gate.open('kept', open)
    kept.slot.idle(() => kept.window.destroy(), 60_000)
    let got = false
    const background = gate.open('bg', open).then((page) => { got = true; page.window.destroy() })
    await wait()
    assert.equal(got, false)
    const mine = await pageAsk('x', () => gate.open('user', open))
    assert.equal(kept.window.isDestroyed(), true)
    mine.window.destroy()
    await background
  }

  // 两个只读长任务占满：用户来了就在两页之间让，回来从下一页接着，不丢不重
  {
    peak = live
    const gate = createHiddenPageGate()
    const long = (rows: number[]) => pageFlow(async () => {
      let page = await gate.open('sync', open)
      for (let cursor = 0; cursor < 30; cursor += 1) {
        if (page.slot.wanted()) { page.window.destroy(); page = await gate.open('sync', open) }
        assert.equal(page.window.isDestroyed(), false)
        await wait(3)
        rows.push(cursor)
      }
      page.window.destroy()
    })
    const one: number[] = [], two: number[] = []
    const jobs = [long(one), long(two)]
    // 后台的来排队：不满 45 秒不让
    const background = gate.open('bg', open).then((page) => { page.window.destroy(); return one.length })
    await wait(20)
    let at = -1
    for (let i = 0; i < 4; i += 1) { const page = await pageAsk('market', () => gate.open('user', open)); if (at < 0) at = Math.min(one.length, two.length); await wait(5); page.window.destroy() }
    assert.ok(at < 25, `用户等到第 ${at} 页才轮到`)
    await Promise.all(jobs)
    await background
    const want = Array.from({ length: 30 }, (_, index) => index)
    assert.deepEqual(one, want)
    assert.deepEqual(two, want)
    assert.ok(peak <= 2)
    assert.deepEqual(gate.stats(), { open: 0, busy: 0, waiting: 0 })
  }

  // 正在发送的不打断：用户在等，也要等它发完
  {
    const gate = createHiddenPageGate({ max: 1 })
    const log: string[] = []
    const sending = pageFlow(async () => {
      const page = await gate.open('send', open)
      for (const step of ['open', 'type', 'send', 'confirm']) { await wait(5); assert.equal(page.window.isDestroyed(), false); log.push(step) }
      page.window.destroy()
    })
    await wait()
    const mine = await pageAsk('x', () => gate.open('user', open))
    assert.deepEqual(log, ['open', 'type', 'send', 'confirm'])
    // 取消只管排队的，已经轮到的不动
    assert.equal(gate.cancel('x'), 0)
    assert.equal(mine.window.isDestroyed(), false)
    mine.window.destroy()
    await sending
  }

  // 同一个店：用户排到后台的前面；正在做的那件自己还在等位置，跟着提前；取消用户的不连累它
  {
    const gate = createHiddenPageGate({ max: 1 })
    const hold = await gate.open('hold', open)
    const order: string[] = []
    const use = (name: string) => gate.turn('inbox:s', () => pageFlow(async () => { const page = await gate.open('inbox', open, { owner: 'inbox:s' }); order.push(name); await wait(2); page.window.destroy() }))
    const other = gate.open('other', open).then((page) => { order.push('other'); page.window.destroy() })
    const list = use('list')
    const auto = use('auto')
    const reply = pageAsk('inbox-send', () => use('reply'))
    const gone = pageAsk('inbox-thread', () => use('gone'))
    assert.equal(gate.userWaiting('inbox:s'), true)
    assert.equal(gate.cancel('inbox-thread'), 1)
    await assert.rejects(gone, /PAGE_QUEUE_CANCELLED/)
    hold.window.destroy()
    await Promise.all([list, auto, reply, other])
    assert.deepEqual(order.slice(0, 2), ['list', 'reply'])
    assert.equal(order.includes('gone'), false)
    assert.equal(order.length, 4)
  }

  // 等久了告诉界面前面几件，轮到了收掉；取消马上生效
  {
    const gate = createHiddenPageGate({ max: 1, tellAfterMs: 30 })
    const seen: string[] = []
    gate.onQueue(({ key, ahead }) => seen.push(`${key}:${ahead}`))
    const hold = await gate.open('hold', open)
    const first = pageAsk('a', () => gate.open('a', open))
    const second = pageAsk('b', () => gate.open('b', open))
    assert.deepEqual(seen, [])
    await wait(260)
    assert.deepEqual(seen, ['a:1', 'b:2'])
    const at = Date.now()
    assert.equal(gate.cancel('a'), 1)
    await assert.rejects(first, /PAGE_QUEUE_CANCELLED/)
    assert.ok(Date.now() - at < 50)
    assert.deepEqual(seen.slice(2), ['b:1', 'a:0'])
    hold.window.destroy()
    ;(await second).window.destroy()
    await wait(260)
    assert.equal(seen.at(-1), 'b:0')
    assert.equal(gate.stats().open, 0)
  }

  // 飞瓜 / 蝉妈妈的停止（stop）：等位置、排同一个网页时点停，马上返回 CANCELLED；没停的照常读
  for (const name of ['feigua', 'chanmama']) {
    const gate = createHiddenPageGate({ max: 1 })
    const hold = await gate.open('hold', open)
    const stops = [false, false, false]
    const read = (index: number) => pageAsk(`sourcing:${index}`, () => gate.turn(name, () => pageFlow(async () => { const page = await gate.open(name, open); page.window.destroy(); return index })), { user: false, stop: () => stops[index]! })
    const jobs = [read(0), read(1), read(2)]
    const results = Promise.allSettled(jobs)
    await wait()
    const at = Date.now()
    stops[0] = stops[1] = true
    await assert.rejects(jobs[0]!, /^Error: CANCELLED$/)
    await assert.rejects(jobs[1]!, /^Error: CANCELLED$/)
    assert.ok(Date.now() - at < 600)
    hold.window.destroy()
    assert.equal(await jobs[2], 2)
    await results
    assert.equal(gate.stats().open, 0)
  }

  // 不死锁：两件事都占着一个又要第二个，用户还在排；混着取消，最后都归零
  {
    const gate = createHiddenPageGate()
    const nested = () => pageFlow(async () => {
      const a = await gate.open('a', open)
      await wait(3)
      const b = await gate.open('b', open)
      b.window.destroy(); a.window.destroy()
    })
    const jobs: Promise<unknown>[] = []
    for (let i = 0; i < 40; i += 1) jobs.push(i % 3 ? pageAsk(`k${i % 5}`, () => gate.turn(`s${i % 4}`, nested)) : gate.turn(`s${i % 4}`, nested))
    const all = Promise.allSettled(jobs)
    await wait(10)
    gate.cancel('k1')
    const done = await Promise.race([all, wait(5000).then(() => null)])
    assert.ok(done, '卡死了')
    assert.ok(done.some((row) => row.status === 'rejected') && done.some((row) => row.status === 'fulfilled'))
    assert.deepEqual(gate.stats(), { open: 0, busy: 0, waiting: 0 })
  }
  console.log('page-queue smoke ok')
  process.exit(0)
}
void main().catch((error) => { console.error(error); process.exit(1) })
