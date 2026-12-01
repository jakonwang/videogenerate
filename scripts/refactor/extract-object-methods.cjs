/**
 * 把一个大对象（如 export const cloneService = { ... }）里的一组方法原样搬到新文件，
 * 新文件导出一个方法组对象，原对象在原位置用 ...展开 拼回去——对外的对象和行为不变。
 *
 *   node scripts/refactor/extract-object-methods.cjs <源文件> <对象名> <目标文件> <组对象名> <方法1,方法2,...> --define <定义函数名>@<定义函数所在模块>
 *
 * - 方法里用到的 import 照搬到新文件；用到的源文件顶层声明改为从源文件 import（没 export 的自动加 export）。
 *   这会形成“源文件 ↔ 新文件”的循环引用，只在方法被调用时才取值，模块加载时不会用到，所以安全。
 * - --define 可选：组对象用 <定义函数>({ ... }) 包起来。不加时是普通对象，方法里的 this 是组对象本身，
 *   所以组内方法用 this.xxx 调用的必须也在同一组里（调用方留在原对象里没关系：展开后的成员属于原对象的类型）。
 * - 方法里直接写了原对象名（如 cloneService.xxx）的不要搬：会让原对象的类型推断循环。
 * - 只做机械搬运，不改方法内容。
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')

const args = process.argv.slice(2)
const defineIndex = args.indexOf('--define')
const [defineName, defineModule] = defineIndex >= 0 ? args[defineIndex + 1].split('@') : []
const [sourceArg, objectName, targetArg, groupName, methodsArg] = args
if (!sourceArg || !objectName || !targetArg || !groupName || !methodsArg) {
  console.error('usage: extract-object-methods.cjs <source> <object> <target> <groupName> <m1,m2> --define <fn>@<module>')
  process.exit(2)
}
const sourcePath = path.resolve(sourceArg)
const targetPath = path.resolve(targetArg)
if (fs.existsSync(targetPath)) { console.error(`target exists: ${targetArg}`); process.exit(1) }
const text = fs.readFileSync(sourcePath, 'utf8')
const eol = text.includes('\r\n') ? '\r\n' : '\n'
const sf = ts.createSourceFile(sourcePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

const topDecls = new Map()
const importByLocal = new Map()
let objectLiteral = null
for (const stmt of sf.statements) {
  if (ts.isImportDeclaration(stmt)) {
    const spec = stmt.moduleSpecifier.text
    const clause = stmt.importClause
    if (!clause) continue
    const typeOnly = !!clause.isTypeOnly
    if (clause.name) importByLocal.set(clause.name.text, { spec, imported: 'default', local: clause.name.text, typeOnly })
    const nb = clause.namedBindings
    if (nb && ts.isNamespaceImport(nb)) importByLocal.set(nb.name.text, { spec, imported: '*', local: nb.name.text, typeOnly })
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) importByLocal.set(el.name.text, { spec, imported: (el.propertyName || el.name).text, local: el.name.text, typeOnly: typeOnly || el.isTypeOnly })
    continue
  }
  if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) topDecls.set(stmt.name.text, stmt)
  if (ts.isVariableStatement(stmt)) for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name)) {
    topDecls.set(d.name.text, stmt)
    if (d.name.text === objectName && d.initializer && ts.isObjectLiteralExpression(d.initializer)) objectLiteral = d.initializer
  }
}
if (!objectLiteral) { console.error(`object literal ${objectName} not found`); process.exit(1) }

const wanted = new Set(methodsArg.split(',').map((s) => s.trim()).filter(Boolean))
const props = objectLiteral.properties.filter((p) => p.name && wanted.has(p.name.getText(sf)))
const found = new Set(props.map((p) => p.name.getText(sf)))
const missing = [...wanted].filter((n) => !found.has(n))
if (missing.length) { console.error(`not methods of ${objectName}: ${missing.join(', ')}`); process.exit(1) }

// 方法里引用到的标识符
const used = new Set()
for (const p of props) {
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent
      const isPropName = parent && ((ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isPropertyAssignment(parent) && parent.name === node) || (ts.isMethodDeclaration(parent) && parent.name === node) || (ts.isPropertySignature(parent) && parent.name === node) || (ts.isQualifiedName(parent) && parent.right === node))
      if (!isPropName) used.add(node.text)
    } else if (ts.isShorthandPropertyAssignment(node)) used.add(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(p)
}
const importsBySpec = new Map()
const fromSource = new Set()
for (const name of used) {
  const imp = importByLocal.get(name)
  if (imp) {
    if (!importsBySpec.has(imp.spec)) importsBySpec.set(imp.spec, [])
    importsBySpec.get(imp.spec).push(imp)
  } else if (topDecls.has(name)) fromSource.add(name)
}

const relSpec = (spec) => {
  if (!spec.startsWith('.')) return spec
  let rel = path.relative(path.dirname(targetPath), path.resolve(path.dirname(sourcePath), spec)).split(path.sep).join('/')
  return rel.startsWith('.') ? rel : './' + rel
}
const sourceSpecFromTarget = (() => {
  let rel = path.relative(path.dirname(targetPath), sourcePath).split(path.sep).join('/').replace(/\.ts$/, '')
  return rel.startsWith('.') ? rel : './' + rel
})()
const importLines = []
for (const [spec, list] of importsBySpec) {
  const def = list.find((i) => i.imported === 'default')
  const ns = list.find((i) => i.imported === '*')
  const named = list.filter((i) => i.imported !== 'default' && i.imported !== '*')
  if (ns) importLines.push(`import ${ns.typeOnly ? 'type ' : ''}* as ${ns.local} from '${relSpec(spec)}'`)
  const allType = named.length && named.every((i) => i.typeOnly) && !def
  const namedText = named.map((i) => `${!allType && i.typeOnly ? 'type ' : ''}${i.imported === i.local ? i.local : `${i.imported} as ${i.local}`}`).join(', ')
  if (def || named.length) importLines.push(`import ${allType ? 'type ' : ''}${def ? def.local : ''}${def && named.length ? ', ' : ''}${named.length ? `{ ${namedText} }` : ''} from '${relSpec(spec)}'`)
}
const typeOnlyFromSource = [...fromSource].filter((n) => { const d = topDecls.get(n); return ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d) })
const valueFromSource = [...fromSource].filter((n) => !typeOnlyFromSource.includes(n))
if (valueFromSource.length) importLines.push(`import { ${valueFromSource.join(', ')} } from '${sourceSpecFromTarget}'`)
if (typeOnlyFromSource.length) importLines.push(`import type { ${typeOnlyFromSource.join(', ')} } from '${sourceSpecFromTarget}'`)
if (defineName) importLines.push(`import { ${defineName} } from '${defineModule.startsWith('.') ? relSpec(defineModule) : defineModule}'`)

const sorted = [...props].sort((a, b) => a.getStart(sf) - b.getStart(sf))
const bodies = sorted.map((p) => {
  const leading = text.slice(p.getFullStart(), p.getStart(sf)).replace(/^[\s,]*\n/, '')
  return leading + text.slice(p.getStart(sf), p.getEnd())
})
const opening = defineName ? `${defineName}({` : '{'
const closing = defineName ? '})' : '}'
const targetText = `${importLines.join('\n')}\n\nexport const ${groupName} = ${opening}\n${bodies.join(',\n\n')},\n${closing}\n`
fs.writeFileSync(targetPath, targetText.replace(/\r?\n/g, eol))

// ---- 改写源文件
// 1) 删掉搬走的属性（连同它后面的逗号），在第一个属性的位置放 ...组对象
const edits = []
sorted.forEach((p, index) => {
  let end = p.getEnd()
  const after = text.slice(end).match(/^\s*,/)
  if (after) end += after[0].length
  const replacement = index === 0 ? `${eol}  ...${groupName},` : ''
  edits.push({ start: p.getFullStart(), end, replacement })
})
// 2) 被新文件用到、还没 export 的顶层声明加 export
for (const name of fromSource) {
  const decl = topDecls.get(name)
  if (decl.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue
  if (edits.some((e) => e.start === decl.getStart(sf))) continue
  edits.push({ start: decl.getStart(sf), end: decl.getStart(sf), replacement: 'export ' })
}
let out = text
for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.replacement + out.slice(e.end)
// 3) import 组对象
const targetSpec = (() => {
  let rel = path.relative(path.dirname(sourcePath), targetPath).split(path.sep).join('/').replace(/\.ts$/, '')
  return rel.startsWith('.') ? rel : './' + rel
})()
const lastImport = [...sf.statements].filter(ts.isImportDeclaration).pop()
const importText = text.slice(lastImport.getStart(sf), lastImport.getEnd())
const at = out.indexOf(importText) + importText.length
out = out.slice(0, at) + `${eol}import { ${groupName} } from '${targetSpec}'` + out.slice(at)
fs.writeFileSync(sourcePath, out)
const movedLines = bodies.reduce((n, b) => n + b.split('\n').length, 0)
console.log(`moved ${sorted.length} methods (~${movedLines} lines) to ${path.relative(process.cwd(), targetPath)}; imports from source: ${fromSource.size}`)
