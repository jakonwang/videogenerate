/** 全天守店：卡死判断 + 看门程序的整套动作（全是假的进程、文件、时钟，不会真关真开任何软件） */
import assert from 'node:assert/strict'
import { Module } from 'node:module'
import vm from 'node:vm'

// 进程、文件、定时器都是假的
const electron = { app: { getPath: () => 'C:/fake', isPackaged: false, setLoginItemSettings: () => undefined }, powerSaveBlocker: { start: () => 1, stop: () => undefined } }
const spawned: string[] = []
let stopped = 0
let writable = true
let lastBeat: any = {}
let pulse: () => void = () => undefined
const childProcess = { spawn: (_exe: string, args: string[]) => { spawned.push(args.at(-2)!); return { on: () => undefined, unref: () => undefined, kill: () => { stopped += 1 } } } }
const load = (Module as any)._load
;(Module as any)._load = function (request: string, ...rest: unknown[]) {
  if (request === 'electron') return electron
  if (request === 'node:child_process') return childProcess
  if (request === 'node:fs' && String((rest[0] as any)?.filename).endsWith('alwaysOn.ts')) return { readFileSync: () => { throw new Error('no file') }, rmSync: () => undefined, writeFileSync: (_file: string, text: string) => { if (!writable) throw new Error('EPERM'); lastBeat = JSON.parse(text) } }
  return load.call(this, request, ...rest)
}
globalThis.setInterval = ((fn: () => void) => { pulse = fn; return 1 }) as any
const MIN = 60_000

async function main() {
  const { judgeHang, WATCHDOG_SCRIPT } = await import('../src/main/lib/alwaysOn')

  // 一直报平安：不算卡死；停了 5 分钟才算
  const T = 1_800_000_000_000
  let state = { lastTick: 0, awakeSince: 0 }
  const tick = (now: number, at: number, extra: Record<string, unknown> = {}, submitting = false) => { const result = judgeHang(state, { now, pid: 7, beat: { pid: 7, at, ...extra }, submitting }); state = result.state; return result }
  assert.equal(tick(T, T - 60 * MIN).hung, false, '刚开始看，旧的平安不算')
  let now = T
  let hungAt = 0
  while (!hungAt && now < T + 20 * MIN) { now += 5000; if (tick(now, T).hung) hungAt = now }
  assert.equal(hungAt, T + 5 * MIN)
  // 有视频刚提交没编号：等到 15 分钟
  assert.equal(tick(now, T, {}, true).hung, false)
  while (now < T + 15 * MIN) { now += 5000; tick(now, T, {}, true) }
  assert.equal(tick(now, T, {}, true).hung, true)
  // 电脑睡了一夜：醒来先不动手，再等满 5 分钟
  now += 8 * 60 * MIN
  assert.equal(tick(now, T).hung, false)
  assert.equal(tick(now + 5000, now + 4000).silent, 1000)
  // 时间往回调、平安写在将来、别的进程写的、弹窗暂停、读不到：都不动手
  assert.equal(judgeHang({ lastTick: now, awakeSince: T }, { now: now - 60 * MIN, pid: 7, beat: { pid: 7, at: T }, submitting: false }).hung, false)
  for (const beat of [{ pid: 7, at: now + MIN }, { pid: 8, at: T }, { pid: 7, at: T, paused: true }, {}, null]) assert.equal(judgeHang({ lastTick: now - 5000, awakeSince: T }, { now, pid: 7, beat, submitting: false }).hung, false)

  // 看门程序整套：假时钟里跑
  const run = (options: { beatAt: () => number | null; minutes: number; submitting?: boolean; restarts?: number[]; imageName?: string; sleepAt?: number; running?: string[] | ((at: number) => string[] | null); idOk?: boolean; logBroken?: boolean; sending?: boolean; dbBusyUntil?: number; reopened?: boolean; crashAt?: number }) => {
    let clock = T
    let running = true
    const killed: number[] = []
    const spawned: string[] = []
    const files = new Map<string, string>([['log', JSON.stringify(options.restarts || [])]])
    let interval: (() => void) | null = null
    let timeout: { run: () => void; at: number } | null = null
    let exited = false
    const fs = {
      readFileSync: (file: string) => {
        if (file === 'alive') { const at = options.beatAt(); if (at === null) throw new Error('no file'); return JSON.stringify({ pid: options.reopened && !running ? 8 : 7, at: options.reopened && !running ? clock : at, ...(options.sending ? { submitting: true } : {}) }) }
        if (file === 'db/viral-shoot-jobs/a.json') return JSON.stringify({ updatedAt: clock, takes: { s1: [options.submitting ? { status: 'running' } : { status: 'running', taskId: 'x' }] } })
        if (!files.has(file)) throw new Error('no file')
        return files.get(file)!
      },
      writeFileSync: (file: string, text: string) => { if (options.logBroken && file === 'log') throw new Error('EPERM'); files.set(file, text) },
      existsSync: (file: string) => file === 'C:\\app\\KLIPMILL.exe' || files.has(file),
      unlinkSync: (file: string) => { files.delete(file) },
      readdirSync: (dir: string) => (dir === 'db' ? ['live.sqlite', 'live.sqlite-wal'] : ['a.json']),
      statSync: (file: string) => ({ mtimeMs: file.includes('sqlite') && clock - T > (options.dbBusyUntil || 0) ? T : clock }),
    }
    class FakeDate extends Date { static now() { return clock } }
    vm.runInNewContext(WATCHDOG_SCRIPT, {
      require: (name: string) => (name === 'node:fs' ? fs : { spawn: (exe: string) => { spawned.push(exe); return { unref() {}, on: (event: string, done: () => void) => { if (event === 'spawn') done() } } }, execFileSync: (_file: string, args: string[]) => { const others = typeof options.running === 'function' ? options.running(clock - T) : options.running || []; if (!args.includes('/FI') && !others || args.includes('/FI') && options.idOk === false) throw new Error('no tasklist'); return args.includes('/FI') ? `"${options.imageName || 'KLIPMILL.exe'}","7"` : ['explorer.exe', ...others!].map((name) => `"${name}","9"`).join('\r\n') } }),
      process: { argv: ['node', '7', 'C:\\app\\KLIPMILL.exe', 'log', '10000', '[]', 'alive', 'db'], platform: 'win32', env: {}, exit: () => { exited = true }, kill: (_pid: number, signal: unknown) => { if (signal === 0) { if (!running) throw Object.assign(new Error('gone'), { code: 'ESRCH' }); return } killed.push(clock); running = false } },
      Date: FakeDate, JSON, Math, Number, Object, Array, String,
      setInterval: (fn: () => void) => { interval = fn; return 1 }, clearInterval: () => { interval = null }, setTimeout: (fn: () => void, wait: number) => { timeout = { run: fn, at: clock + wait } },
    })
    const end = T + options.minutes * MIN
    while (clock < end && !exited) {
      if (options.crashAt && clock - T >= options.crashAt) running = false
      clock += options.sleepAt && clock === T + options.sleepAt ? 600 * MIN : 5000
      ;(interval as (() => void) | null)?.()
      const due = timeout as { run: () => void; at: number } | null
      if (due && clock >= due.at) { timeout = null; due.run() }
    }
    return { killed: killed.map((at) => at - T), spawned, log: JSON.parse(files.get('log')!), gaveUp: files.has('log.gaveup') ? JSON.parse(files.get('log.gaveup')!) : null, clock: () => clock }
  }
  const hung = run({ beatAt: () => T, minutes: 10 })
  assert.equal(hung.killed.length, 1)
  assert.ok(hung.killed[0]! >= 5 * MIN && hung.killed[0]! <= 5 * MIN + 10_000)
  assert.deepEqual(hung.spawned, ['C:\\app\\KLIPMILL.exe'])
  assert.equal(hung.log.length, 1)
  const waiting = run({ beatAt: () => T, minutes: 20, submitting: true })
  assert.ok(waiting.killed[0]! >= 15 * MIN)
  assert.equal(run({ beatAt: () => null, minutes: 30 }).killed.length, 0, '没有平安文件（老版本）不动手')
  assert.equal(run({ beatAt: () => T, minutes: 30, restarts: [T, T] }).killed.length, 0, '一小时重开满 2 次就不再关')
  assert.deepEqual(run({ beatAt: () => T, minutes: 30, restarts: [T, T] }).gaveUp?.why, 'hang', '停手了要记下来，下次打开说明')
  const crash = run({ beatAt: () => T, minutes: 5, restarts: [T, T], crashAt: MIN })
  assert.deepEqual([crash.spawned.length, crash.gaveUp?.why], [0, 'exit'])
  assert.equal(run({ beatAt: () => T, minutes: 5, restarts: [T], crashAt: MIN }).spawned.length, 1)
  // 正在装新版本、正在卸载：卡住也不关，没了也不开
  for (const name of ['KLIPMILL-5.0.290-Setup.exe', 'Uninstall KLIPMILL.exe', 'old-uninstaller.exe', 'Un_A.exe']) {
    assert.equal(run({ beatAt: () => T, minutes: 30, running: [name] }).killed.length, 0, name)
    assert.equal(run({ beatAt: () => T, minutes: 5, crashAt: MIN, running: [name] }).spawned.length, 0, name)
  }
  assert.equal(run({ beatAt: () => T, minutes: 5, crashAt: MIN, running: ['OtherApp-Setup.exe'] }).spawned.length, 1, '别家的安装程序不相干')
  // 数据库还在写（长时间同步）就先等；写完了再动手，一直写最多等到 15 分钟
  assert.ok(run({ beatAt: () => T, minutes: 20, dbBusyUntil: 9 * MIN }).killed[0]! > 9 * MIN)
  assert.ok(run({ beatAt: () => T, minutes: 20, dbBusyUntil: 60 * MIN }).killed[0]! >= 15 * MIN)
  assert.equal(run({ beatAt: () => T, minutes: 5, crashAt: MIN, reopened: true }).spawned.length, 0, '你已经自己打开了')
  assert.equal(run({ beatAt: () => T, minutes: 5, crashAt: MIN, reopened: true }).log.length, 0, '你自己打开的不占次数')
  assert.equal(run({ beatAt: () => T, minutes: 30, imageName: 'notepad.exe' }).killed.length, 0, '编号被别的程序用了，不能关')
  assert.equal(run({ beatAt: () => T, minutes: 30, imageName: 'notepad.exe' }).spawned.length, 1, '编号给了别人，说明我们早退出了：要重开')
  const blind = run({ beatAt: () => T, minutes: 30, idOk: false })
  assert.deepEqual([blind.killed.length, blind.spawned.length], [0, 0], '没查成就先不动')
  // 装完了、查得出了再重开；装的时候绝不抢先
  const setup = (from: number, to: number) => (at: number) => (at >= from && at < to ? ['KLIPMILL-5.0.290-Setup.exe'] : [])
  assert.equal(run({ beatAt: () => T, minutes: 5, crashAt: MIN, running: setup(0, 60 * MIN) }).spawned.length, 0)
  assert.equal(run({ beatAt: () => T, minutes: 8, crashAt: MIN, running: setup(0, 5 * MIN) }).spawned.length, 1, '取消安装后还是要重开')
  const between = (at: number) => (at % 24_000 < 12_000 ? ['KLIPMILL-5.0.290-Setup.exe'] : [])
  assert.equal(run({ beatAt: () => T, minutes: 8, crashAt: MIN, running: between }).spawned.length, 0, '安装程序换进程的空当不能抢')
  assert.equal(run({ beatAt: () => T, minutes: 8, crashAt: MIN, running: (at) => (at < 3 * MIN ? null : []) }).spawned.length, 1, '一时查不出，查得出了再开')
  const never = run({ beatAt: () => T, minutes: 20, crashAt: MIN, running: () => null })
  assert.deepEqual([never.spawned.length, never.gaveUp?.why], [0, 'unsure'])
  // 重开记录写不进：卡死不关，退出了不无限重开，写清楚
  for (const crashAt of [undefined, MIN]) { const bad = run({ beatAt: () => T, minutes: 30, crashAt, logBroken: true }); assert.deepEqual([bad.killed.length, bad.spawned.length, bad.gaveUp?.why], [0, 0, 'unsure']) }
  assert.ok(run({ beatAt: () => T, minutes: 20, sending: true }).killed[0]! >= 15 * MIN, '发布正在交出去：多等一会儿')
  assert.equal(run({ beatAt: () => T, minutes: 604, sleepAt: 2 * MIN }).killed.length, 0, '刚睡醒 2 分钟内不动手')

  // 平安写不进去（E 盘掉线、没权限）：旧的还在，会被当成卡死；连着 8 次就换成不看卡死的看门进程
  const { applyAlwaysOn, noteSending, stopAlwaysOn } = await import('../src/main/lib/alwaysOn')
  electron.app.isPackaged = true
  applyAlwaysOn(true)
  assert.match(spawned[0]!, /alive\.json$/)
  noteSending('p1', true); assert.equal(lastBeat.submitting, true)
  noteSending('p1', false); assert.equal(lastBeat.submitting, undefined)
  writable = false
  for (let index = 0; index < 7; index += 1) pulse()
  assert.deepEqual([spawned.length, stopped], [1, 0])
  pulse()
  assert.deepEqual([spawned.length, spawned[1], stopped], [2, '', 1])
  stopAlwaysOn()
  assert.equal(stopped, 2, '主动退出先撤掉看门进程')
  console.log('always-on-heartbeat smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
