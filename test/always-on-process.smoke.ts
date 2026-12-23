/** 看门程序真的跑起来：被盯的是测试自己开的假进程，只会结束它、只会重开它，不碰别的软件 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { Module } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const load = (Module as any)._load
;(Module as any)._load = function (request: string, ...rest: unknown[]) {
  return request === 'electron' ? { app: { getPath: () => tmpdir() }, powerSaveBlocker: {} } : load.call(this, request, ...rest)
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (check: () => boolean, ms: number) => { const end = Date.now() + ms; while (!check() && Date.now() < end) await sleep(100); return check() }

async function main() {
  const { WATCHDOG_SCRIPT, judgeHang } = await import('../src/main/lib/alwaysOn')
  // 真等 5 分钟太久：只把「静了多久算卡死」的一分钟换成 1 秒，别的规则照旧
  const judge = judgeHang.toString()
  const quick = judge.replace(/(:\s*5\)\s*\*\s*)(60_000|60000|6e4)/, '$11000')
  assert.notEqual(quick, judge)
  const script = WATCHDOG_SCRIPT.replace(judge, () => quick)
  const dir = mkdtempSync(join(tmpdir(), 'klip-watch-'))
  const children: ReturnType<typeof spawn>[] = []
  const idle = () => { const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true }); children.push(child); return child }
  const watch = (pid: number, name: string, beat: boolean) => {
    const files = { log: join(dir, `${name}-log.json`), mark: join(dir, `${name}-opened`), beat: join(dir, `${name}-alive.json`) }
    if (beat) writeFileSync(files.beat, JSON.stringify({ pid, at: Date.now() }))
    const reopen = JSON.stringify(['-e', `require('fs').writeFileSync(${JSON.stringify(files.mark)}, 'x')`])
    const dog = spawn(process.execPath, ['-e', script, String(pid), process.execPath, files.log, '300', reopen, beat ? files.beat : '', dir], { stdio: 'ignore', windowsHide: true })
    children.push(dog)
    return { ...files, dog }
  }
  try {
    // 旁边还有一个一样的进程：不能误伤
    const bystander = idle()
    const hung = idle()
    const crashed = idle()
    const quit = idle()
    const first = watch(hung.pid!, 'hung', true)
    const second = watch(crashed.pid!, 'crashed', false)
    const third = watch(quit.pid!, 'quit', false)
    await sleep(1000)
    crashed.kill()
    third.dog.kill() // 主动退出、更新：先撤看门程序，再退
    await sleep(200)
    quit.kill()
    assert.ok(await until(() => existsSync(second.mark), 150_000), '意外退出要重开')
    assert.ok(await until(() => existsSync(first.mark), 150_000), '卡死要关掉重开')
    assert.ok(hung.signalCode || hung.exitCode !== null)
    assert.ok(existsSync(`${first.beat}.hang`))
    assert.equal(JSON.parse(readFileSync(first.log, 'utf8')).length, 1)
    assert.equal(existsSync(third.mark), false, '主动退出不重开')
    assert.equal(bystander.exitCode, null)
    assert.equal(bystander.signalCode, null)
  } finally {
    for (const child of children) child.kill()
    await sleep(300)
    rmSync(dir, { recursive: true, force: true })
  }
  console.log('always-on-process smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
