// 隐藏后台网页的总闸门：最多两个、排队、让位、嵌套不死锁、卡死还位置、两步之间才重开。全用假窗口。
import assert from 'node:assert/strict'
import { createHiddenPageGate, pageFlow, shouldBlock } from '../src/main/lib/hiddenPages'
import { createOutreachPages, type OutreachPage } from '../src/main/modules/creator-outreach/affiliatePage'
import { createInboxPages } from '../src/main/modules/creator-outreach/inboxPage'

const wait = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))
let live = 0
let peak = 0
let made = 0
class FakeWindow {
  dead = false
  handlers: Array<() => void> = []
  webContents: any
  constructor(session?: any) { made += 1; live += 1; peak = Math.max(peak, live); this.webContents = { id: made, session, getOSProcessId: () => made } }
  isDestroyed() { return this.dead }
  on(_name: string, fn: () => void) { this.handlers.push(fn); return this as any }
  destroy() { if (this.dead) return; this.dead = true; live -= 1; this.handlers.forEach((fn) => fn()) }
}
const reset = () => { live = 0; peak = 0; made = 0 }

async function main() {
  // 并发：8 件事一起来，最多两个；出错的也还位置
  reset()
  {
    const gate = createHiddenPageGate()
    const jobs = Array.from({ length: 8 }, (_, index) => pageFlow(async () => {
      const { window } = await gate.open('job', () => new FakeWindow() as any)
      try { await wait(); if (index % 3 === 0) throw new Error('bad') } finally { window.destroy() }
    }))
    const done = await Promise.allSettled(jobs)
    assert.equal(done.filter((row) => row.status === 'rejected').length, 3)
    assert.equal(peak, 2)
    assert.deepEqual(gate.stats(), { open: 0, busy: 0, waiting: 0 })
    // 开窗口本身出错也不占位置
    for (let i = 0; i < 3; i += 1) await assert.rejects(gate.open('x', () => { throw new Error('no window') }))
    assert.equal(gate.stats().open, 0)
  }

  // 闲着的让位；保留时间内不让；正有人用的不关
  reset()
  {
    const gate = createHiddenPageGate({ idleMs: 40 })
    const a = await gate.open('a', () => new FakeWindow() as any)
    const b = await gate.open('b', () => new FakeWindow() as any)
    a.slot.idle(() => undefined, 25)
    let c: any
    void gate.open('c', () => new FakeWindow() as any).then((row) => { c = row })
    await wait(8)
    assert.equal(c, undefined)
    await wait(40)
    assert.ok(c && a.window.isDestroyed() && !b.window.isDestroyed())
    assert.equal(peak, 2)
    // 没人排队，闲久了也关
    c.slot.idle(() => undefined)
    b.slot.idle(() => false)
    await wait(60)
    assert.ok(c.window.isDestroyed() && !b.window.isDestroyed())
    b.window.destroy()
  }

  // 嵌套：两件事各占一个、又都要第二个 → 不死锁，只多放一个；嵌套的排在外面的前面
  reset()
  {
    const gate = createHiddenPageGate()
    const order: string[] = []
    const nest = (name: string) => pageFlow(async () => {
      const outer = await gate.open(name, () => new FakeWindow() as any)
      await wait()
      const inner = await gate.open(`${name}-inner`, () => new FakeWindow() as any)
      order.push(`${name}-inner`)
      await wait()
      inner.window.destroy()
      outer.window.destroy()
    })
    const plain = async () => { await wait(1); const row = await gate.open('plain', () => new FakeWindow() as any); order.push('plain'); row.window.destroy() }
    await Promise.race([Promise.all([nest('a'), nest('b'), plain()]), wait(1000).then(() => { throw new Error('死锁') })])
    assert.equal(order.at(-1), 'plain')
    assert.equal(peak, 3)
    // 只有一件事嵌套、另一个位置会自己空出来：老实等，不多放
    reset()
    const other = await gate.open('other', () => new FakeWindow() as any)
    const one = nest('c')
    await wait(20)
    assert.equal(peak, 2)
    other.window.destroy()
    await one
    assert.equal(peak, 2)
  }

  // 卡死：10 分钟没动静、又有人在等，关掉还位置；有动静的不动
  reset()
  {
    let clock = 0
    const gate = createHiddenPageGate({ now: () => clock })
    const stuck = await gate.open('stuck', () => new FakeWindow() as any)
    const alive = await gate.open('alive', () => new FakeWindow() as any)
    clock = 11 * 60_000
    gate.touch(alive.window.webContents)
    gate.sweep()
    assert.ok(!stuck.window.isDestroyed(), '没人排队就不动')
    const next = gate.open('next', () => new FakeWindow() as any)
    gate.sweep()
    await next
    assert.ok(stuck.window.isDestroyed() && stuck.slot.gone() && !alive.window.isDestroyed())
  }

  // 该重开了：次数、内存；让位要先做满一阵
  reset()
  {
    let clock = 0
    let mb = 100
    const gate = createHiddenPageGate({ now: () => clock, memoryMb: () => mb })
    const a = await gate.open('a', () => new FakeWindow() as any, { maxSteps: 2 })
    await gate.open('b', () => new FakeWindow() as any)
    a.slot.step(); assert.ok(!a.slot.tired()); a.slot.step(); assert.ok(a.slot.tired())
    const c = createHiddenPageGate({ memoryMb: () => mb })
    const big = await c.open('big', () => new FakeWindow() as any)
    assert.ok(!big.slot.tired()); mb = 701; assert.ok(big.slot.tired())
    void gate.open('waiting', () => new FakeWindow() as any)
    assert.ok(!a.slot.wanted()); clock = 60_000; assert.ok(a.slot.wanted())
  }

  // 发私信：两步之间才关。几个店一起发、有人排队，发送途中网页一直是开着的，每条只发一次
  reset()
  {
    const gate = createHiddenPageGate()
    const sent: string[] = []
    const pages = createOutreachPages(async (target) => {
      const { window, slot } = await gate.open('outreach', () => new FakeWindow() as any, { maxSteps: 3 })
      return { slot, api: async () => null, close: () => window.destroy(), sendMessage: async (id) => { for (let i = 0; i < 3; i += 1) { await wait(2); assert.ok(!window.isDestroyed(), '发送途中被关了') } sent.push(`${target.id}:${id}`) } } as OutreachPage
    })
    const shop = async (id: string) => {
      for (let i = 0; i < 7; i += 1) {
        const page = await pages.get({ id, region: 'VN' } as any)
        try { await page.sendMessage(String(i), 'hi') } finally { pages.release(id, page) }
        await wait(1)
      }
    }
    await Promise.race([Promise.all(['a', 'b', 'c', 'd'].map(shop)), wait(4000).then(() => { throw new Error('卡住') })])
    assert.equal(sent.length, 28)
    assert.equal(new Set(sent).size, 28)
    assert.equal(peak, 2)
    assert.ok(made >= 4 * 3, '用满 3 次换新网页')
    // 同一个网页两个地方在用：一个放手，另一个还在用，不能让位
    const target = { id: 'z', region: 'VN' } as any
    const first = await pages.get(target); const second = await pages.get(target)
    assert.equal(first, second)
    pages.release('z', first)
    const rival = gate.open('rival', () => new FakeWindow() as any)
    const rival2 = gate.open('rival2', () => new FakeWindow() as any)
    await wait(10)
    await second.sendMessage('9', 'hi')
    pages.release('z', second)
    const both = await Promise.all([rival, rival2])
    assert.equal(peak, 2)
    both.forEach((row) => row.window.destroy())
  }

  // 收件箱：前一件把网页弄坏，后面排着的用新网页；打不开不占位置
  reset()
  {
    const gate = createHiddenPageGate()
    let failOpen = 0
    const inbox = createInboxPages(async () => {
      const { window, slot } = await gate.open('inbox', () => new FakeWindow() as any, { maxSteps: 2 })
      if (failOpen-- > 0) { window.destroy(); throw new Error('OUTREACH_PAGE_TIMEOUT') }
      return { slot, handle: { list: async () => { assert.ok(!window.isDestroyed()); return { rows: [] } }, close: () => window.destroy() } as any }
    })
    const target = { id: 's', region: 'VN' } as any
    const rows = await Promise.allSettled([
      inbox.use(target, async () => { throw new Error('OUTREACH_VERIFY') }),
      inbox.use(target, (page) => page.list(1)),
      inbox.use(target, (page) => page.list(1)),
      inbox.use(target, (page) => page.list(1)),
    ])
    assert.deepEqual(rows.map((row) => row.status), ['rejected', 'fulfilled', 'fulfilled', 'fulfilled'])
    assert.equal(made, 3)
    inbox.closeAll(); await wait()
    failOpen = 1
    await assert.rejects(inbox.use(target, (page) => page.list(1)), /TIMEOUT/)
    assert.equal(gate.stats().open, 0)
    await inbox.use(target, (page) => page.list(1))
  }

  // 图片只在登记过的隐藏窗口里拦；同一个登录的可见窗口、滑块的图照常
  reset()
  {
    let hooks = 0
    const session = { webRequest: { onBeforeRequest: () => { hooks += 1 } } }
    const gate = createHiddenPageGate()
    const a = await gate.open('a', () => new FakeWindow(session) as any, { block: ['image', 'media', 'font'] })
    await gate.open('b', () => new FakeWindow(session) as any, { block: ['media'] })
    assert.equal(hooks, 1)
    const image = { resourceType: 'image', url: 'https://p16.example.com/a.jpg' }
    assert.equal(shouldBlock({ ...image, webContentsId: 1 }), true)
    assert.equal(shouldBlock({ ...image, webContentsId: 2 }), false)
    assert.equal(shouldBlock({ ...image, resourceType: 'media', webContentsId: 2 }), true)
    assert.equal(shouldBlock({ ...image, webContentsId: 99 }), false)
    assert.equal(shouldBlock(image), false)
    assert.equal(shouldBlock({ ...image, url: 'https://x.example.com/captcha/bg.png', webContentsId: 1 }), false)
    assert.equal(shouldBlock({ resourceType: 'script', url: 'https://x/a.js', webContentsId: 1 }), false)
    a.window.destroy()
    assert.equal(shouldBlock({ ...image, webContentsId: 1 }), false)
  }
  console.log('hidden-pages smoke ok')
  process.exit(0)
}
void main().catch((error) => { console.error(error); process.exit(1) })
