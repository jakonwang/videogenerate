/**
 * 测桌面端启动性能：node scripts/measure-startup.mjs [Klipmill.exe 路径] [次数]
 * 默认测 release/win-unpacked/Klipmill.exe 跑 3 次，取中位数。
 *
 * 记录：窗口出现、页面加载、首次绘制、后台初始化完成的耗时（从启动进程开始算），
 * 启动 15 秒后所有进程的内存、页面 JS 堆、主进程事件循环最大卡顿。
 */
import { spawn, execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const exe = resolve(process.argv[2] || 'release/win-unpacked/Klipmill.exe')
const runs = Number(process.argv[3] || 3)
const PORT = 9339
const SETTLE_MS = 15_000

if (!existsSync(exe)) {
  console.error('找不到程序：', exe)
  process.exit(1)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function cdpEvaluate(expression) {
  const targets = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json())
  const page = targets.find((t) => t.type === 'page' && t.url.includes('index.html'))
  if (!page) throw new Error('没找到主窗口页面')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => {
    ws.onopen = r
    ws.onerror = j
  })
  const result = await new Promise((r) => {
    ws.onmessage = (event) => r(JSON.parse(event.data))
    ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
  })
  ws.close()
  return result.result?.result?.value
}

function processMemoryMb(imageName) {
  const out = execFileSync('tasklist', ['/FI', `IMAGENAME eq ${imageName}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' })
  let kb = 0
  for (const line of out.split(/\r?\n/)) {
    const cols = line.split('","')
    if (cols.length >= 5) kb += Number(cols[4].replace(/[^\d]/g, '')) || 0
  }
  return Math.round(kb / 1024)
}

async function measureOnce() {
  const startedAt = Date.now()
  const stages = {}
  let maxLoopDelay = 0
  const child = spawn(exe, [`--remote-debugging-port=${PORT}`], { windowsHide: false })
  let buffer = ''
  const onData = (chunk) => {
    buffer += chunk.toString()
    for (const match of buffer.matchAll(/stage: '([\w-]+)'/g)) stages[match[1]] ??= Date.now() - startedAt
    for (const match of buffer.matchAll(/maxDelayMs: (\d+)/g)) maxLoopDelay = Math.max(maxLoopDelay, Number(match[1]))
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)

  await sleep(SETTLE_MS)
  const page = await cdpEvaluate(`(async () => {
    const nav = performance.getEntriesByType('navigation')[0]
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]
    const resources = performance.getEntriesByType('resource')
    return {
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd),
      load: Math.round(nav.loadEventEnd),
      firstContentfulPaint: fcp ? Math.round(fcp.startTime) : null,
      jsHeapMb: Math.round(performance.memory.usedJSHeapSize / 1048576),
      scriptKb: Math.round(resources.filter((r) => r.initiatorType === 'script' || r.name.endsWith('.js')).reduce((s, r) => s + (r.decodedBodySize || 0), 0) / 1024),
      cssKb: Math.round(resources.filter((r) => r.name.endsWith('.css')).reduce((s, r) => s + (r.decodedBodySize || 0), 0) / 1024),
      domNodes: document.getElementsByTagName('*').length,
    }
  })()`).catch((error) => ({ error: String(error) }))
  const totalMemoryMb = processMemoryMb(exe.split(/[\\/]/).pop())
  child.kill()
  try {
    execFileSync('taskkill', ['/IM', exe.split(/[\\/]/).pop(), '/F'], { stdio: 'ignore' })
  } catch {}
  await sleep(2000)
  return {
    windowReadyMs: stages['window-ready-to-show'],
    rendererLoadedMs: stages['renderer-loaded'],
    backgroundInitDoneMs: stages['background-initialization-complete'],
    mainLoopMaxDelayMs: maxLoopDelay,
    totalMemoryMb,
    ...page,
  }
}

const results = []
for (let i = 0; i < runs; i += 1) {
  const result = await measureOnce()
  console.log(`第 ${i + 1} 次`, result)
  results.push(result)
}
const median = {}
for (const key of Object.keys(results[0])) {
  const values = results.map((r) => r[key]).filter((v) => typeof v === 'number').sort((a, b) => a - b)
  if (values.length) median[key] = values[Math.floor(values.length / 2)]
}
console.log('中位数', median)
