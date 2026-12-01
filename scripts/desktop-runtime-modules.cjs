/**
 * 算出桌面安装包里必须带的 node_modules。
 *
 * 1. 扫描 out/main、out/preload 产物里还留着的 require("包名") / import("包名")
 *    （其余依赖已经被 electron-vite 打进产物，不需要再带）；
 * 2. 按 package-lock.json 补齐它们的依赖链；
 * 3. 返回给 electron-builder 的 files 白名单。
 *
 * 必须先 npm run build 生成 out/ 再打包，否则会直接报错，避免打出缺依赖的安装包。
 */
const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs')
const { builtinModules } = require('node:module')
const { join } = require('node:path')

const BUILTINS = new Set([...builtinModules, 'electron'])
// 主进程产物是 CommonJS：真正去 node_modules 加载的只有 require("包") 和 import("包")
// （ajv 代码生成模板里的 `require("ajv-formats/...")` 前面是反引号，不会被匹配）
const REQUIRE_RE = /(?<![`\w$.])(?:require|import)\(\s*["']([^"'./][^"']*)["']\s*\)/g

function listJsFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listJsFiles(path))
    else if (/\.(c|m)?js$/.test(entry.name)) out.push(path)
  }
  return out
}

function packageNameOf(specifier) {
  if (specifier.startsWith('node:')) return null
  const parts = specifier.split('/')
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  return BUILTINS.has(name) || BUILTINS.has(specifier) ? null : name
}

/** out 产物里运行时还会去 node_modules 找的包 */
function findRuntimeRoots(projectDir) {
  const files = [...listJsFiles(join(projectDir, 'out', 'main')), ...listJsFiles(join(projectDir, 'out', 'preload'))]
  if (!files.length) throw new Error('[desktop-runtime-modules] 找不到 out/main 产物，请先运行 npm run build')
  const roots = new Set()
  for (const file of files) {
    const code = readFileSync(file, 'utf8')
    for (const match of code.matchAll(REQUIRE_RE)) {
      const name = packageNameOf(match[1])
      if (name && /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) roots.add(name)
    }
  }
  return roots
}

/** 按 Node 的查找规则，从 from 往上找依赖 name 在 lock 里的位置 */
function locate(lock, from, name) {
  for (let base = from; ; base = base.includes('/node_modules/') ? base.slice(0, base.lastIndexOf('/node_modules/')) : '') {
    const path = `${base ? `${base}/` : ''}node_modules/${name}`
    if (lock[path]) return path
    if (!base) return null
  }
}

function collectRuntimeModules(projectDir) {
  const lock = JSON.parse(readFileSync(join(projectDir, 'package-lock.json'), 'utf8')).packages
  const roots = findRuntimeRoots(projectDir)
  const kept = new Set()
  const missing = []
  const visit = (path) => {
    if (!path || kept.has(path)) return
    kept.add(path)
    const pkg = lock[path]
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) visit(locate(lock, path, name))
  }
  for (const name of [...roots]) {
    const path = locate(lock, '', name)
    // 产物里的代码模板字符串也会被匹配到（如 playwright 生成的测试代码）；
    // 只装在 devDependencies 里的包以前也从不进安装包，跳过
    if (!path || lock[path].dev) {
      roots.delete(name)
      continue
    }
    if (!existsSync(join(projectDir, path))) missing.push(name)
    else visit(path)
  }
  if (missing.length) {
    throw new Error(`[desktop-runtime-modules] 主进程要加载这些包，但 node_modules 里没有：${missing.join(', ')}`)
  }
  // electron-builder 会重排依赖目录（嵌套的 a/node_modules/b 可能被挪到顶层），所以按包名放行：
  // 顶层目录和嵌套包的包名都进白名单。没装的可选依赖（其它系统的二进制）跳过
  const topLevel = new Set()
  for (const path of kept) {
    if (!existsSync(join(projectDir, path))) continue
    const segments = path.slice('node_modules/'.length).split('/node_modules/')
    topLevel.add(segments[0])
    topLevel.add(segments[segments.length - 1])
  }
  return { roots: [...roots].sort(), modules: [...topLevel].sort() }
}

function desktopRuntimeModulePatterns(projectDir) {
  const { roots, modules } = collectRuntimeModules(projectDir)
  console.log(`[desktop-runtime-modules] 主进程直接加载 ${roots.length} 个包（${roots.join(', ')}），连同依赖共打包 ${modules.length} 个`)
  return modules.map((name) => `node_modules/${name}/**/*`)
}

module.exports = { collectRuntimeModules, desktopRuntimeModulePatterns }

if (require.main === module) {
  const { roots, modules } = collectRuntimeModules(join(__dirname, '..'))
  let bytes = 0
  const du = (p) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const f = join(p, e.name)
      if (e.isDirectory()) du(f)
      else bytes += statSync(f).size
    }
  }
  for (const name of modules) du(join(__dirname, '..', 'node_modules', name))
  console.log('roots:', roots.join(' '))
  console.log('modules:', modules.join(' '))
  console.log(`total ${(bytes / 1e6).toFixed(1)} MB`)
}
