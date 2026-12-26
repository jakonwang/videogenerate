/** 定时刷新和内容中心通知合并：用假时钟，不开页面。 */
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { createRenderer, defineComponent, nextTick, ref } from 'vue'

const doc = Object.assign(new EventTarget(), { hidden: false })
;(globalThis as any).document = doc
let hubListener: ((change: any) => void) | undefined
;(globalThis as any).window = { api: { contentHub: { onChanged: (callback: any) => { hubListener = callback; return () => { hubListener = undefined } } } } }

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() }
/** 一秒一秒走，让请求的结果有机会回来 */
const pass = async (ms: number) => { for (let left = ms; left > 0; left -= 500) { mock.timers.tick(Math.min(500, left)); await flush() } }
const setHidden = async (hidden: boolean) => { doc.hidden = hidden; doc.dispatchEvent(new Event('visibilitychange')); await flush() }

async function polling() {
  const { createVisiblePolling } = await import('../src/renderer/src/composables/useVisiblePolling')
  let calls = 0
  let busy = true
  const poll = createVisiblePolling(() => { calls += 1 }, { interval: () => (busy ? 2_000 : 10_000) })
  poll.start()
  await pass(1_500)
  assert.equal(calls, 0, '第一次由页面自己读')
  await pass(4_500)
  assert.equal(calls, 3)

  await setHidden(true)
  await pass(60_000)
  assert.equal(calls, 3, '看不见时不刷')
  await setHidden(false)
  assert.equal(calls, 4, '回来马上刷一次')
  await pass(1_500)
  assert.equal(calls, 4)
  await pass(500)
  assert.equal(calls, 5)

  busy = false
  poll.reschedule()
  await pass(9_500)
  assert.equal(calls, 5, '没任务放慢')
  await pass(500)
  assert.equal(calls, 6, '放慢但不停')
  await pass(3_000)
  busy = true
  poll.reschedule()
  await pass(500)
  assert.equal(calls, 7, '来了任务马上换回快的，不等慢的那次')

  poll.stop()
  await pass(30_000)
  await setHidden(true)
  await setHidden(false)
  assert.equal(calls, 7, '停了就不再刷')
}

async function overlap() {
  const { createVisiblePolling } = await import('../src/renderer/src/composables/useVisiblePolling')
  let calls = 0
  let finish: () => void = () => undefined
  const poll = createVisiblePolling(() => { calls += 1; return new Promise<void>((resolve) => { finish = resolve }) }, { interval: 2_000, immediate: true })
  poll.start()
  await flush()
  assert.equal(calls, 1, 'immediate：一开始就读')
  await pass(20_000)
  assert.equal(calls, 1, '没回来之前不发下一次')
  await setHidden(true)
  await setHidden(false)
  assert.equal(calls, 1)
  finish()
  await flush()
  assert.equal(calls, 2, '等结果时回到窗口：旧结果回来后补一次')
  await pass(59_500)
  assert.equal(calls, 2)
  await pass(3_000)
  assert.equal(calls, 3, '一分钟没回来当它丢了，继续刷')
  poll.stop()

  let fails = 0
  const failing = createVisiblePolling(() => { fails += 1; throw new Error('读不到') }, { interval: 1_000 })
  failing.start()
  await pass(3_000)
  assert.equal(fails, 3, '出错不影响下一次')
  failing.stop()

  let off = 0
  let enabled = false
  const gated = createVisiblePolling(() => { off += 1 }, { interval: 1_000, enabled: () => enabled })
  gated.start()
  await pass(3_000)
  await setHidden(true)
  await setHidden(false)
  assert.equal(off, 0, '不在这一页不刷')
  enabled = true
  gated.reschedule()
  await pass(1_000)
  assert.ok(off >= 1)
  gated.stop()
}

async function lifecycle() {
  const { useVisiblePolling } = await import('../src/renderer/src/composables/useVisiblePolling')
  const { useContentHubChanges } = await import('../src/renderer/src/composables/useContentHubChanges')
  const node = () => ({}) as any
  const { createApp } = createRenderer<any, any>({ insert() {}, remove() {}, createElement: node, createText: node, createComment: node, setText() {}, setElementText() {}, parentNode: () => null, nextSibling: () => null, patchProp() {} })
  let calls = 0
  let refreshed = 0
  const active = ref(false)
  const app = createApp(defineComponent({
    setup() {
      useVisiblePolling(() => { calls += 1 }, { interval: () => (active.value ? 2_000 : 10_000) })
      useContentHubChanges(['reviews'], () => { refreshed += 1 })
      return () => null
    },
  }))
  app.mount({})
  await pass(4_000)
  assert.equal(calls, 0)
  active.value = true
  await nextTick()
  await pass(500)
  assert.equal(calls, 1, '间隔跟着任务自动换档')
  hubListener!({ kind: 'review' })
  await pass(1_500)
  assert.equal(refreshed, 1)
  hubListener!({ kind: 'review' })
  const before = calls
  app.unmount()
  assert.equal(hubListener, undefined, '离开页面退订')
  await pass(30_000)
  await setHidden(true)
  await setHidden(false)
  assert.deepEqual([calls, refreshed], [before, 1], '离开页面都停')
}

async function hubChanges() {
  const { createContentHubRefresher } = await import('../src/renderer/src/composables/useContentHubChanges')
  const runs: string[][] = []
  const hub = createContentHubRefresher(['content', 'overview', 'brief'], (dirty) => { runs.push([...dirty].sort()) })
  hub.start()

  hub.changed({ kind: 'radar' })
  hub.changed({ kind: 'performance' })
  hub.changed({ kind: 'aiManager', areas: [] })
  await pass(10_000)
  assert.deepEqual(runs, [], '和这一页无关的不刷')

  hub.changed({ kind: 'review' })
  await pass(1_000)
  hub.changed({ kind: 'brief' })
  await pass(1_000)
  assert.equal(runs.length, 0)
  await pass(500)
  assert.deepEqual(runs.splice(0), [['brief', 'overview']], '一阵通知并成一次，只刷受影响的')

  for (let i = 0; i < 10; i += 1) { hub.changed({ kind: 'inbox' }); await pass(1_000) }
  assert.equal(runs.length, 2, '一直有通知，最多等 5 秒')
  await pass(5_000)
  runs.length = 0

  hub.changed({ kind: '以后新加的' })
  hub.changed(undefined)
  await pass(1_500)
  assert.deepEqual(runs.splice(0), [['brief', 'content', 'overview']], '没见过的种类全刷')

  hub.changed({ kind: 'run' })
  await setHidden(true)
  hub.changed({ kind: 'brief' })
  await pass(60_000)
  assert.equal(runs.length, 0, '看不见时只记下来')
  await setHidden(false)
  assert.deepEqual(runs.splice(0), [['brief', 'content', 'overview']], '回来刷一次')
  await setHidden(true)
  await setHidden(false)
  assert.equal(runs.length, 0, '没有变化就不刷')

  hub.changed({ kind: 'run' })
  hub.clear()
  await pass(5_000)
  assert.equal(runs.length, 0, '页面自己刚读过就不再刷')
  hub.stop()

  // 刷新还没做完又来通知：做完再补一次，不同时跑两个
  let calls = 0
  let finish: () => void = () => undefined
  const slow = createContentHubRefresher(['reviews'], () => { calls += 1; return new Promise<void>((resolve) => { finish = resolve }) })
  slow.start()
  slow.changed({ kind: 'review' })
  await pass(1_500)
  slow.changed({ kind: 'review' })
  await pass(10_000)
  assert.equal(calls, 1)
  finish()
  await flush()
  await pass(500)
  assert.equal(calls, 2)
  slow.stop()
}

async function main() {
  await polling()
  await overlap()
  await lifecycle()
  await hubChanges()
  console.log('visible-polling ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
