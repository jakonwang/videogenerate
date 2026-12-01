/**
 * 用 Electron 自带的 Node 运行脚本（ELECTRON_RUN_AS_NODE=1），跨平台。
 * 需要加载按 Electron 编译的原生模块（better-sqlite3 等）的测试用它：
 *   node scripts/run-electron-node.mjs test/xxx.e2e.cjs [参数...]
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const electron = createRequire(import.meta.url)('electron')
const result = spawnSync(electron, process.argv.slice(2), {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
})
process.exit(result.status ?? 1)
