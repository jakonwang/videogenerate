/**
 * 主进程入口：给 out/main 下的打包代码加 V8 编译缓存，再加载真正的 index.js。
 *
 * 主进程启动时要同步加载约 9 MB 的 JS，其中 V8 编译就占 ~130 ms。第一次启动照常编译，
 * 并把编译结果存进临时目录；之后启动直接用缓存。缓存不匹配（版本变了、文件变了）
 * 时 V8 会拒收，自动退回正常编译，所以出错也只是变回原来的速度。
 *
 * 这个文件不能 import 项目里的其它模块（它们要在缓存装好之后才加载）。
 */
import { app } from 'electron'
import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import Module from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import vm from 'node:vm'

// Mac 的登录加密钥匙按软件名存在钥匙串里（「Klipmill Safe Storage」），区分大小写。
// 软件名改成 KLIPMILL 后启动时仍用旧名取钥匙，否则老用户会掉登录、密钥解不开；窗口出来前再换回大写。
if (process.platform === 'darwin') {
  app.setName('Klipmill')
  app.once('ready', () => app.setName('KLIPMILL'))
}

type CompiledScript = { file: string; cacheFile: string; script: vm.Script; fromCache: boolean }

const outDir = __dirname
const cacheDir = join(tmpdir(), 'Klipmill-code-cache', `${app.getVersion()}-${process.versions.electron}-${process.arch}`)
const compiled: CompiledScript[] = []
const moduleProto = Module.prototype as unknown as {
  _compile(content: string, filename: string): unknown
}
const originalCompile = moduleProto._compile

function cacheFileFor(filename: string) {
  const stat = statSync(filename)
  const key = createHash('sha1').update(`${filename}|${stat.size}|${stat.mtimeMs}`).digest('hex')
  return join(cacheDir, `${key}.bin`)
}

function readCache(file: string) {
  try {
    return readFileSync(file)
  } catch {
    return undefined
  }
}

moduleProto._compile = function compileWithCodeCache(this: NodeJS.Module, content: string, filename: string) {
  // 只缓存自己的打包产物；node_modules（sharp、better-sqlite3 等）照旧
  if (!filename.startsWith(outDir) || filename.includes('node_modules')) return originalCompile.call(this, content, filename)
  let cacheFile: string
  let script: vm.Script
  try {
    cacheFile = cacheFileFor(filename)
    const cachedData = readCache(cacheFile)
    script = new vm.Script(Module.wrap(content.replace(/^#!.*/, '')), {
      filename,
      cachedData,
      importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
    })
    compiled.push({ file: filename, cacheFile, script, fromCache: Boolean(cachedData) && !script.cachedDataRejected })
  } catch {
    return originalCompile.call(this, content, filename)
  }
  const wrapper = script.runInThisContext({ displayErrors: true }) as (...args: unknown[]) => unknown
  const require = Module.createRequire(filename)
  return wrapper.call(this.exports, this.exports, require, this, filename, dirname(filename))
}

function saveCodeCache() {
  if (compiled.every((item) => item.fromCache)) return
  try {
    // 升级后旧版本的缓存用不上了，顺手删掉
    const root = dirname(cacheDir)
    for (const name of readdirSync(root, { withFileTypes: true })) {
      if (name.isDirectory() && join(root, name.name) !== cacheDir) rmSync(join(root, name.name), { recursive: true, force: true })
    }
  } catch {
    // 目录还不存在
  }
  try {
    mkdirSync(cacheDir, { recursive: true })
    for (const item of compiled) {
      if (item.fromCache) continue
      writeFileSync(item.cacheFile, item.script.createCachedData())
    }
  } catch {
    // 缓存只为提速，写不进去就算了
  }
}

// 用运行时路径，避免打包工具把 index.js 合并进本文件
require(join(outDir, 'index.js'))
// 加载完马上存（只含顶层代码，缓存小、读得快）。实测主进程加载 300 ms → 165 ms；
// 等运行一段时间再存，缓存里多了大量函数，读缓存的开销反而把收益抵消掉
// 之后按需加载的代码块（如 playwright）不在这次缓存里，照常编译
saveCodeCache()
