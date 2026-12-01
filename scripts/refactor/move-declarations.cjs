/**
 * 把一个大文件里的一组顶层声明（函数 / 常量 / 类型）原样搬到新文件，原文件改为从新文件导入。
 * 只做机械搬运，不改任何逻辑；搬不干净（依赖留在原文件里的东西、用到模块级可变状态）就拒绝。
 *
 *   node scripts/refactor/move-declarations.cjs <源文件> <目标文件> <名字1,名字2,...> [--closure] [--dry]
 *
 *   --closure  自动带上这些声明在源文件里依赖的其它顶层声明（推荐先 --dry 看看会带上什么）
 *   --dry      只打印分析结果，不改文件
 *
 * 目标文件已存在时追加到末尾，需要的 import 插在它最后一条 import 语句之后（已有的同样 import 不重复加；
 * 同一模块的命名导入不会合并成一行，追加后可再跑 prune-unused-imports.cjs 和 tsc 检查）。搬过去的声明都会 export；原文件里被别处 export 过的照样从原文件 re-export。
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')

const [sourceArg, targetArg, namesArg, ...flags] = process.argv.slice(2)
if (!sourceArg || !targetArg || !namesArg) {
  console.error('usage: move-declarations.cjs <source> <target> <a,b,c> [--closure] [--dry]')
  process.exit(2)
}
const dry = flags.includes('--dry')
const withClosure = flags.includes('--closure')
// --pure：只允许搬不带运行时状态的代码（用于 Vue <script setup>：那里的顶层代码每个组件实例各执行一次，
// ref()/computed()/useXxx() 这类常量搬到模块里就变成所有实例共用一份）。初始化里有函数调用 / new / await 的常量一律拒绝。
const pure = flags.includes('--pure')
function hasRuntimeInitializer(stmt) {
  if (!ts.isVariableStatement(stmt)) return false
  let found = false
  const visit = (node) => {
    if (found) return
    // 箭头函数 / 函数表达式内部的调用只在被调用时执行，不算初始化时的状态
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return
    if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isAwaitExpression(node) || ts.isTaggedTemplateExpression(node)) { found = true; return }
    ts.forEachChild(node, visit)
  }
  for (const d of stmt.declarationList.declarations) if (d.initializer) visit(d.initializer)
  return found
}
const sourcePath = path.resolve(sourceArg)
const targetPath = path.resolve(targetArg)
const text = fs.readFileSync(sourcePath, 'utf8')
const eol = text.includes('\r\n') ? '\r\n' : '\n'
const sf = ts.createSourceFile(sourcePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

/** 顶层语句 → 声明的名字 */
function declaredNames(stmt) {
  if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) return [stmt.name.text]
  if (ts.isVariableStatement(stmt)) {
    const out = []
    for (const decl of stmt.declarationList.declarations) {
      if (ts.isIdentifier(decl.name)) out.push(decl.name.text)
      else decl.name.elements?.forEach((el) => ts.isIdentifier(el.name) && out.push(el.name.text))
    }
    return out
  }
  return []
}
const isExported = (stmt) => !!stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
const isMutableVar = (stmt) => ts.isVariableStatement(stmt) && !(stmt.declarationList.flags & ts.NodeFlags.Const)

const decls = new Map() // name -> statement
const imports = [] // { stmt, names: [{ local, imported, typeOnly }], spec }
for (const stmt of sf.statements) {
  if (ts.isImportDeclaration(stmt)) {
    const spec = stmt.moduleSpecifier.text
    const clause = stmt.importClause
    const names = []
    const clauseTypeOnly = !!clause?.isTypeOnly
    if (clause?.name) names.push({ local: clause.name.text, imported: 'default', typeOnly: clauseTypeOnly })
    const nb = clause?.namedBindings
    if (nb && ts.isNamespaceImport(nb)) names.push({ local: nb.name.text, imported: '*', typeOnly: clauseTypeOnly })
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) names.push({ local: el.name.text, imported: (el.propertyName || el.name).text, typeOnly: clauseTypeOnly || el.isTypeOnly })
    imports.push({ stmt, names, spec })
    continue
  }
  for (const name of declaredNames(stmt)) decls.set(name, stmt)
}
const importByLocal = new Map()
for (const imp of imports) for (const n of imp.names) importByLocal.set(n.local, { ...n, spec: imp.spec })

/** 某条语句里引用到的标识符（粗略：所有 Identifier 文本，跳过属性名） */
function referencedNames(stmt) {
  const out = new Set()
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent
      const isPropName = parent && ((ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node) || (ts.isPropertySignature(parent) && parent.name === node) || (ts.isMethodDeclaration(parent) && parent.name === node) || (ts.isPropertyDeclaration(parent) && parent.name === node) || (ts.isQualifiedName(parent) && parent.right === node))
      if (!isPropName) out.add(node.text)
    } else if (ts.isShorthandPropertyAssignment(node)) {
      out.add(node.name.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(stmt)
  return out
}

/**
 * 名字列表写 @auto-pure：自动选出所有能安全搬走的声明——先排除带运行时状态的常量和 let，
 * 再反复排除依赖了已被排除者的声明，直到不再变化。Vue 的 defineProps/defineEmits/withDefaults
 * 里用到的类型也排除（编译器要在 .vue 文件里解析它们）。
 */
function autoPureNames() {
  const macroTypes = new Set()
  const visitMacros = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ['defineProps', 'defineEmits', 'withDefaults', 'defineModel', 'defineSlots'].includes(node.expression.text)) {
      const collect = (n) => { if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName)) macroTypes.add(n.typeName.text); ts.forEachChild(n, collect) }
      ts.forEachChild(node, collect)
    }
    ts.forEachChild(node, visitMacros)
  }
  visitMacros(sf)
  const candidates = new Set()
  for (const stmt of new Set(decls.values())) {
    const names = declaredNames(stmt)
    if (isMutableVar(stmt) || hasRuntimeInitializer(stmt)) continue
    if (names.some((n) => macroTypes.has(n))) continue
    candidates.add(stmt)
  }
  let shrinking = true
  while (shrinking) {
    shrinking = false
    for (const stmt of [...candidates]) {
      for (const ref of referencedNames(stmt)) {
        const dep = decls.get(ref)
        if (dep && dep !== stmt && !candidates.has(dep)) { candidates.delete(stmt); shrinking = true; break }
      }
    }
  }
  return [...candidates].flatMap(declaredNames)
}
const requested = namesArg === '@auto-pure' ? autoPureNames() : namesArg.split(',').map((s) => s.trim()).filter(Boolean)
if (!requested.length) { console.log('nothing to move'); process.exit(0) }
for (const name of requested) if (!decls.has(name)) { console.error(`not a top-level declaration: ${name}`); process.exit(1) }

// 要搬的语句集合（按语句去重：一条 const 语句可能声明多个名字）
const moving = new Set(requested.map((n) => decls.get(n)))
let changed = true
while (changed) {
  changed = false
  for (const stmt of [...moving]) {
    for (const ref of referencedNames(stmt)) {
      const dep = decls.get(ref)
      if (dep && !moving.has(dep)) {
        if (!withClosure) continue
        moving.add(dep)
        changed = true
      }
    }
  }
}

const movingNames = new Set([...moving].flatMap(declaredNames))
const problems = []
const neededImports = new Map() // spec -> Map(local -> {imported, typeOnly})
const staysButNeeded = new Set()
for (const stmt of moving) {
  if (isMutableVar(stmt)) problems.push(`module-level mutable state: ${declaredNames(stmt).join(', ')} (let/var cannot be moved safely)`)
  if (pure && hasRuntimeInitializer(stmt)) problems.push(`runtime state (initialiser calls a function): ${declaredNames(stmt).join(', ')}`)
  for (const ref of referencedNames(stmt)) {
    if (movingNames.has(ref)) continue
    if (decls.has(ref)) staysButNeeded.add(ref)
    const imp = importByLocal.get(ref)
    if (imp) {
      if (!neededImports.has(imp.spec)) neededImports.set(imp.spec, new Map())
      neededImports.get(imp.spec).set(imp.local, imp)
    }
  }
}
if (staysButNeeded.size) problems.push(`depends on declarations that stay in the source file: ${[...staysButNeeded].join(', ')} (use --closure or move them too)`)

// 原文件里剩下的代码还会用到哪些被搬走的名字（这些要从新文件 import 回来）
const remaining = sf.statements.filter((stmt) => !moving.has(stmt) && !ts.isImportDeclaration(stmt))
const usedByRemaining = new Set()
for (const stmt of remaining) for (const ref of referencedNames(stmt)) if (movingNames.has(ref)) usedByRemaining.add(ref)
const exportedFromSource = [...moving].filter(isExported).flatMap(declaredNames)

const sortedMoving = sf.statements.filter((stmt) => moving.has(stmt))
const movedLines = sortedMoving.reduce((sum, stmt) => sum + text.slice(stmt.getFullStart(), stmt.getEnd()).split('\n').length, 0)
console.log(`move ${movingNames.size} names (${sortedMoving.length} statements, ~${movedLines} lines)`)
console.log(`  names: ${[...movingNames].join(', ')}`)
console.log(`  imports needed: ${[...neededImports.keys()].join(', ') || '(none)'}`)
console.log(`  still used by source: ${usedByRemaining.size}; re-exported from source: ${exportedFromSource.length}`)
if (problems.length) {
  console.log('REFUSED:')
  for (const p of problems) console.log('  - ' + p)
  process.exit(1)
}
if (dry) process.exit(0)

// ---- 生成目标文件
const relSpec = (fromFile, spec) => {
  if (!spec.startsWith('.')) return spec
  const abs = path.resolve(path.dirname(sourcePath), spec)
  let rel = path.relative(path.dirname(fromFile), abs).split(path.sep).join('/')
  if (!rel.startsWith('.')) rel = './' + rel
  return rel
}
// 目标文件里已经导入过的名字不再重复导入（重复导入同名标识符是编译错误）
if (fs.existsSync(targetPath)) {
  const targetSf = ts.createSourceFile(targetPath, fs.readFileSync(targetPath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const already = new Set()
  for (const stmt of targetSf.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue
    const clause = stmt.importClause
    if (clause.name) already.add(clause.name.text)
    const nb = clause.namedBindings
    if (nb && ts.isNamespaceImport(nb)) already.add(nb.name.text)
    if (nb && ts.isNamedImports(nb)) nb.elements.forEach((el) => already.add(el.name.text))
  }
  for (const [spec, locals] of neededImports) {
    for (const local of [...locals.keys()]) if (already.has(local)) locals.delete(local)
    if (!locals.size) neededImports.delete(spec)
  }
}
const importLines = []
for (const [spec, locals] of neededImports) {
  const values = [...locals.values()]
  const def = values.find((v) => v.imported === 'default')
  const ns = values.find((v) => v.imported === '*')
  const named = values.filter((v) => v.imported !== 'default' && v.imported !== '*')
  const target = relSpec(targetPath, spec)
  if (ns) importLines.push(`import ${ns.typeOnly ? 'type ' : ''}* as ${ns.local} from '${target}'`)
  const allType = named.length && named.every((v) => v.typeOnly) && !def
  const namedText = named.map((v) => `${!allType && v.typeOnly ? 'type ' : ''}${v.imported === v.local ? v.local : `${v.imported} as ${v.local}`}`).join(', ')
  if (def || named.length) importLines.push(`import ${allType ? 'type ' : ''}${def ? def.local : ''}${def && named.length ? ', ' : ''}${named.length ? `{ ${namedText} }` : ''} from '${target}'`)
}
const withExport = (stmt) => {
  const body = text.slice(stmt.getStart(), stmt.getEnd())
  const leading = text.slice(stmt.getFullStart(), stmt.getStart()).replace(/^\s*\n/, '')
  return leading + (isExported(stmt) ? body : `export ${body}`)
}
const movedCode = sortedMoving.map(withExport).join('\n\n')
let targetText
if (fs.existsSync(targetPath)) {
  // 新 import 插在最后一条 import 语句结束之后（用语法树找，多行 import 也不会被插到中间）
  const existing = fs.readFileSync(targetPath, 'utf8').replace(/\r\n/g, '\n')
  const targetSf = ts.createSourceFile(targetPath, existing, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const lastImportStmt = targetSf.statements.filter(ts.isImportDeclaration).pop()
  const insertPos = lastImportStmt ? lastImportStmt.getEnd() : 0
  const existingImports = new Set(targetSf.statements.filter(ts.isImportDeclaration).map((s) => s.getText(targetSf)))
  const newImports = importLines.filter((l) => !existingImports.has(l))
  const head = existing.slice(0, insertPos)
  const tail = existing.slice(insertPos)
  const joined = newImports.length ? `${head}${head ? '\n' : ''}${newImports.join('\n')}${tail}` : existing
  targetText = joined.replace(/\s*$/, '') + '\n\n' + movedCode + '\n'
} else {
  targetText = `${importLines.join('\n')}\n\n${movedCode}\n`
}
fs.mkdirSync(path.dirname(targetPath), { recursive: true })
fs.writeFileSync(targetPath, targetText.replace(/\r?\n/g, eol))

// ---- 改写源文件：删掉搬走的语句，在最后一个 import 后面加上从新文件的 import / re-export
const removeRanges = sortedMoving.map((stmt) => [stmt.getFullStart(), stmt.getEnd()]).sort((a, b) => b[0] - a[0])
let out = text
for (const [start, end] of removeRanges) out = out.slice(0, start) + out.slice(end)
const targetSpec = (() => {
  let rel = path.relative(path.dirname(sourcePath), targetPath).split(path.sep).join('/').replace(/\.ts$/, '')
  return rel.startsWith('.') ? rel : './' + rel
})()
const backImports = [...usedByRemaining].filter((n) => !exportedFromSource.includes(n))
const lines = []
if (backImports.length) lines.push(`import { ${backImports.join(', ')} } from '${targetSpec}'`)
if (exportedFromSource.length) {
  lines.push(`import { ${exportedFromSource.filter((n) => usedByRemaining.has(n)).join(', ')} } from '${targetSpec}'`.replace('import {  } from', '// (none)'))
  // 类型要用 export type 转出：打包器逐文件转译时类型已被擦掉，普通 export {} 会报“找不到导出”
  const typeNames = new Set(sortedMoving.filter((s) => ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s)).flatMap(declaredNames))
  const valueExports = exportedFromSource.filter((n) => !typeNames.has(n))
  const typeExports = exportedFromSource.filter((n) => typeNames.has(n))
  if (typeExports.length) lines.push(`export type { ${typeExports.join(', ')} } from '${targetSpec}'`)
  if (valueExports.length) lines.push(`export { ${valueExports.join(', ')} } from '${targetSpec}'`)
}
const lastImport = [...sf.statements].filter(ts.isImportDeclaration).pop()
const insertAt = lastImport ? out.indexOf(text.slice(lastImport.getStart(), lastImport.getEnd())) + (lastImport.getEnd() - lastImport.getStart()) : 0
out = out.slice(0, insertAt) + eol + lines.filter((l) => !l.startsWith('// (none)')).join(eol) + out.slice(insertAt)
out = out.replace(/(\r?\n){3,}/g, eol + eol)
fs.writeFileSync(sourcePath, out)
console.log(`wrote ${path.relative(process.cwd(), targetPath)} and updated ${path.relative(process.cwd(), sourcePath)}`)
