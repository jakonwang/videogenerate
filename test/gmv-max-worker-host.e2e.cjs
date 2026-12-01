/**
 * GMV MAX worker → 主线程代办（hostBridge）的端到端检查，用打包后的 out/main 产物：
 * worker 里重试爆款草稿时不加载复刻模块，而是发 host-request 回主线程，拿到草稿 id 后写回记录。
 *
 * 用法：npm run build 之后
 *   ELECTRON_RUN_AS_NODE=1 npx electron test/gmv-max-worker-host.e2e.cjs
 * （GMV 的数据库依赖按 Electron 编译，所以用 Electron 自带的 Node 跑）
 */
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { Worker } = require('node:worker_threads')

const outMain = join(__dirname, '..', 'out', 'main')
/** worker 用到的打包模块（块名由打包工具决定，所以按导出的内容找） */
function workerExport(name) {
  const source = readFileSync(join(outMain, 'gmvMaxWorker.js'), 'utf8')
  for (const [, file] of source.matchAll(/require\("\.\/(chunks\/[^"]+\.js)"\)/g)) {
    const mod = require(join(outMain, file))
    if (mod[name]) return mod[name]
  }
  throw new Error(`worker bundle does not export ${name} — run npm run build first`)
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'gmv-worker-host-'))
  try {
    // 1. 在本进程里写一条待创建草稿的爆款记录（和 worker 用同一个数据目录）
    workerExport('configureAppPathRuntime')({ userDataDir: root, dataDir: root })
    const { gmvMaxRepo, closeGmvMaxSqlite } = workerExport('sqlite')
    const now = Date.now()
    gmvMaxRepo.saveWinnerDna({
      id: 'dna-1', sopInstanceId: 'sop-missing', campaignId: 'campaign-1', creativeId: 'creative-1', grade: 'A',
      hook: 'h', opening: 'o', model: 'm', scene: 's', product: 'p', pacing: 'pc', offer: 'of', cta: 'c',
      sourceName: 'Winner video', draftStatus: 'failed', draftAttempts: 1, createdAt: now, updatedAt: now,
    })
    closeGmvMaxSqlite()

    // 2. 启动真正的 worker，本进程扮演主线程
    const worker = new Worker(join(outMain, 'gmvMaxWorker.js'), { workerData: { userDataDir: root, dataDir: root, encryptionAvailable: false } })
    const hostRequests = []
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('worker did not answer in 30s')), 30_000)
      worker.on('error', reject)
      worker.on('message', (message) => {
        if (message.type === 'host-request') {
          hostRequests.push(message)
          if (message.action === 'createCloneDraft') worker.postMessage({ authRequestId: message.authRequestId, result: { projectId: 'clone-project-from-main' } })
          else worker.postMessage({ authRequestId: message.authRequestId, error: `unexpected ${message.action}` })
          return
        }
        if (message.id === 1) {
          clearTimeout(timer)
          if (message.error) reject(new Error(message.error))
          else resolve(message.result)
        }
      })
      worker.postMessage({ id: 1, method: 'retryWinnerDraft', args: [{ id: 'dna-1' }] })
    })
    await worker.terminate()

    // 3. 草稿由主线程创建，worker 只把 id 写回
    assert.equal(hostRequests.length, 1, 'one host request')
    assert.equal(hostRequests[0].action, 'createCloneDraft')
    assert.match(hostRequests[0].payload.input.title, /GMV MAX Winner Winner video/)
    assert.equal(result.draftStatus, 'created')
    assert.equal(result.draftProjectId, 'clone-project-from-main')
    console.log('gmv max worker host e2e ok')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
