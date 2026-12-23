/**
 * 统一测试入口：自动发现 test/ 下的冒烟测试并运行，最后汇总。
 *
 *   npm test                         全部冒烟测试（*.smoke.ts 用 tsx，*.smoke.cjs 用 Electron 自带的 Node）
 *   npm test -- clone-shot gmv       只跑文件名包含任一关键词的
 *   npm test -- --e2e                另外加上 *.e2e.cjs / *.e2e.ts（要先 npm run build；用 Electron 自带的 Node 跑）
 *   npm test -- --jobs 1             并行数（默认 4）
 *   npm test -- --list               只列出会跑哪些
 *   npm test -- --skip-known         跳过 test/known-failures.json 里登记的已知失败
 *
 * 只跑一个也用 npm test -- 文件名：临时文件夹跑完会自动删（没过的留着，见 test-temp.mjs）。
 * 直接 npx tsx test/xxx.smoke.ts 也能跑，但临时文件夹会留在系统里没人删。
 */
import { execFile, spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTestTemp } from './test-temp.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const testDir = join(root, 'test')
const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name, fallback) => {
  const index = args.indexOf(name)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const jobs = Math.max(1, Number(option('--jobs', 4)) || 4)
const timeoutMs = Math.max(10, Number(option('--timeout', 300)) || 300) * 1000
const optionValues = new Set([option('--jobs', ''), option('--timeout', '')].filter(Boolean))
const filters = args.filter((arg) => !arg.startsWith('--') && !optionValues.has(arg)).map((arg) => arg.toLowerCase())

const knownFile = join(testDir, 'known-failures.json')
const known = existsSync(knownFile) ? JSON.parse(readFileSync(knownFile, 'utf8')) : {}

const require = createRequire(import.meta.url)
const tsxCli = join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs')
// .ts 用 tsx；.cjs 用 Electron 自带的 Node（按 Electron 编译的 better-sqlite3 等原生模块才能加载）。
// 但用 Playwright 启动整个应用的界面测试要用普通 Node：ELECTRON_RUN_AS_NODE 会被它启动的应用继承，应用就起不来了
const drivesAppWithPlaywright = (file) => /_electron|electron\.launch/.test(readFileSync(join(root, file), 'utf8'))
const runnerFor = (file, tsxArgs) => {
  if (file.endsWith('.ts')) return [process.execPath, [tsxCli, ...tsxArgs, file], {}]
  if (drivesAppWithPlaywright(file)) return [process.execPath, [file], {}]
  return [require('electron'), [file], { ELECTRON_RUN_AS_NODE: '1' }]
}

const pattern = flag('--e2e') ? /\.(smoke|e2e)\.(ts|cjs)$/ : /\.smoke\.(ts|cjs)$/
const files = readdirSync(testDir)
  .filter((name) => pattern.test(name))
  .filter((name) => !filters.length || filters.some((word) => name.toLowerCase().includes(word)))
  .filter((name) => !(flag('--skip-known') && known[name]))
  .sort()

if (flag('--list')) {
  for (const name of files) console.log(`${name}${known[name] ? `   (已知失败：${known[name]})` : ''}`)
  console.log(`${files.length} 个测试`)
  process.exit(0)
}
if (!files.length) {
  console.log('没有匹配的测试')
  process.exit(1)
}

const temp = createTestTemp()
let stopping = false
const children = new Set()
/** 连它自己开的子进程一起停，不然临时文件夹被占着删不掉 */
const killTree = (child) => (process.platform === 'win32' ? new Promise((resolve) => execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => resolve())) : child.kill())

function runOne(name) {
  const box = temp.open(name.endsWith('.ts'))
  const [command, commandArgs, env] = runnerFor(join('test', name), box.tsxArgs)
  const started = Date.now()
  return new Promise((resolve) => {
    let output = ''
    const child = spawn(command, commandArgs, { cwd: root, env: { ...process.env, ...env, ...box.env }, windowsHide: true })
    children.add(child)
    const collect = (chunk) => { output = (output + chunk).slice(-20_000) }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    const timer = setTimeout(() => {
      output += `\n[run-tests] 超时 ${timeoutMs / 1000}s，已终止`
      void killTree(child)
    }, timeoutMs)
    child.on('close', async (code) => {
      clearTimeout(timer)
      children.delete(child)
      // 登记过的老问题每次都不过，不用次次留着
      if (code === 0 || known[name]) await box.remove()
      resolve({ name, ok: code === 0, ms: Date.now() - started, output })
    })
  })
}

// 中途按 Ctrl+C：停下正在跑的，这次建的都删掉
process.on('SIGINT', async () => {
  if (stopping) return
  stopping = true
  await Promise.all([...children].map(killTree))
  await temp.removeAll()
  process.exit(130)
})

const results = []
const queue = [...files]
let done = 0
async function lane() {
  while (queue.length && !stopping) {
    const name = queue.shift()
    const result = await runOne(name)
    results.push(result)
    done += 1
    const tag = result.ok ? 'ok  ' : known[name] ? 'FAIL(已知)' : 'FAIL'
    console.log(`[${String(done).padStart(3)}/${files.length}] ${tag} ${name} (${(result.ms / 1000).toFixed(1)}s)`)
  }
}
const startedAt = Date.now()
await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, lane))

const failed = results.filter((result) => !result.ok)
const unexpected = failed.filter((result) => !known[result.name])
for (const result of unexpected) {
  const lines = result.output
    .split(/\r?\n/)
    .filter((line) => line.trim() && !/ExperimentalWarning|--trace-warnings|^\s+at /.test(line))
  console.log(`\n---- ${result.name} ----\n${lines.slice(-15).join('\n')}`)
}
console.log(`\n通过 ${results.length - failed.length}，失败 ${failed.length}（其中已知 ${failed.length - unexpected.length}），共 ${results.length}，用时 ${((Date.now() - startedAt) / 1000).toFixed(0)}s`)
const left = await temp.finish()
if (left) console.log(`没过的测试的临时文件留在 ${left}，查完可以删`)
const older = left ? temp.older() : 0
if (older) console.log(`以前几次留下的还有 ${older} 个（vgtest- 开头），软件不会自己删`)
process.exit(unexpected.length ? 1 : 0)
