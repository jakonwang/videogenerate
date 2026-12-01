/**
 * 把页面模板里的一段区块（按行号，通常是一个 <Teleport> 弹层）原样搬成子组件。子组件通过 inject
 * 取页面 provide 的上下文，setup() 直接返回整个上下文，所以模板一字不改就能用（ref 自动解包，赋值写回原 ref）。
 *
 *   node scripts/refactor/vue-extract-inject-block.cjs <页面.vue> <起始行> <结束行> <组件文件.vue> <组件名> \
 *     --provide <KEY> --use <useXxx>@<模块(相对组件文件)> --comment "<一句话说明>"
 *
 * - 区块用到、但 provide 里没有的名字，自动加进 provide（含 ref="xxx" 指向的元素 ref）。
 * - 区块用到的组件必须是页面从某个模块 import 进来的（如图标），会照样在子组件里 import 并注册。
 * - 页面里原区块替换成 <组件名 />，并在 <script setup> 里 import 子组件。
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')
const { compile } = require('@vue/compiler-dom')

const args = process.argv.slice(2)
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null)
const [vueArg, fromArg, toArg, compArg, compName] = args
const provideKey = opt('--provide')
const [useName, useModule] = (opt('--use') || '').split('@')
const comment = opt('--comment') || ''
if (!vueArg || !compName || !provideKey || !useName) { console.error('see usage in file header'); process.exit(2) }

const vuePath = path.resolve(vueArg)
const compPath = path.resolve(compArg)
if (fs.existsSync(compPath)) { console.error(`exists: ${compArg}`); process.exit(1) }
let vue = fs.readFileSync(vuePath, 'utf8')
const eol = vue.includes('\r\n') ? '\r\n' : '\n'
const lines = vue.split(/\r?\n/)
const from = Number(fromArg)
const to = Number(toArg)
const blockLines = lines.slice(from - 1, to)
const block = blockLines.join('\n')

// ---- 区块依赖（用 Vue 编译器）
const { code } = compile(block, { prefixIdentifiers: true, mode: 'module', hoistStatic: false, cacheHandlers: false })
const names = new Set([...code.matchAll(/_ctx\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))
const components = [...new Set([...code.matchAll(/_resolveComponent\("([^"]+)"/g)].map((m) => m[1]))]
if (/_resolveDirective\(/.test(code)) { console.error('block uses custom directives; not supported'); process.exit(1) }
for (const m of block.matchAll(/(?:^|\s)ref="([A-Za-z_$][\w$]*)"/g)) names.add(m[1])

// ---- 页面脚本：provide 对象、import
const open = vue.match(/<script setup lang="ts">\r?\n/)
const scriptStart = open.index + open[0].length
const scriptEnd = vue.indexOf('</script>', scriptStart)
const script = vue.slice(scriptStart, scriptEnd)
const sf = ts.createSourceFile('x.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
let provideObj = null
const visit = (node) => {
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'provide' && node.arguments[0]?.getText(sf) === provideKey && ts.isObjectLiteralExpression(node.arguments[1])) provideObj = node.arguments[1]
  ts.forEachChild(node, visit)
}
visit(sf)
if (!provideObj) { console.error('provide object not found'); process.exit(1) }
const provided = new Set(provideObj.properties.map((p) => p.name && p.name.getText(sf)).filter(Boolean))
const importOf = new Map()
for (const stmt of sf.statements) {
  if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue
  const spec = stmt.moduleSpecifier.text
  const nb = stmt.importClause.namedBindings
  if (stmt.importClause.name) importOf.set(stmt.importClause.name.text, { spec, imported: 'default' })
  if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) importOf.set(el.name.text, { spec, imported: (el.propertyName || el.name).text })
}
const missingComponents = components.filter((c) => !importOf.has(c))
if (missingComponents.length) { console.error(`components not imported by the page: ${missingComponents.join(', ')}`); process.exit(1) }

// ---- 子组件文件
const relFromComp = (spec) => {
  if (!spec.startsWith('.')) return spec
  const abs = path.resolve(path.dirname(vuePath), spec)
  let rel = path.relative(path.dirname(compPath), abs).split(path.sep).join('/')
  return rel.startsWith('.') ? rel : './' + rel
}
const bySpec = new Map()
for (const c of components) {
  const { spec, imported } = importOf.get(c)
  if (!bySpec.has(spec)) bySpec.set(spec, [])
  bySpec.get(spec).push(imported === 'default' ? { def: c } : { named: imported === c ? c : `${imported} as ${c}` })
}
const compImports = [`import { defineComponent } from "vue";`]
for (const [spec, list] of bySpec) {
  const def = list.find((x) => x.def)
  const named = list.filter((x) => x.named).map((x) => x.named)
  if (def) compImports.push(`import ${def.def} from "${relFromComp(spec)}";`)
  if (named.length) compImports.push(`import { ${named.join(', ')} } from "${relFromComp(spec)}";`)
}
compImports.push(`import { ${useName} } from "${useModule}";`)
const indent = Math.min(...blockLines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length))
const template = blockLines.map((l) => l.slice(Math.min(indent, l.match(/^ */)[0].length))).join('\n')
const compText = `<script lang="ts">
// ${comment} State and handlers come from the page via provide/inject (see ${path.basename(useModule)}).
${compImports.join('\n')}

export default defineComponent({
  name: "${compName}",
  components: { ${components.join(', ')} },
  setup() {
    return ${useName}();
  },
});
</script>

<template>
${template}
</template>
`
fs.mkdirSync(path.dirname(compPath), { recursive: true })
fs.writeFileSync(compPath, compText.replace(/\r?\n/g, eol))

// ---- 页面：替换区块、补 provide、import 子组件
// 模板里用到、但脚本里根本没定义的名字（原模板里它就是 undefined）不能加进 provide：
// 简写 { foo } 会在 setup 时抛 ReferenceError，整个页面崩掉。跳过并提示，保持原来的行为。
const declaredInScript = new Set()
for (const stmt of sf.statements) {
  if (ts.isImportDeclaration(stmt) && stmt.importClause) {
    const c = stmt.importClause
    if (c.name) declaredInScript.add(c.name.text)
    const nb = c.namedBindings
    if (nb && ts.isNamedImports(nb)) nb.elements.forEach((el) => declaredInScript.add(el.name.text))
    if (nb && ts.isNamespaceImport(nb)) declaredInScript.add(nb.name.text)
  }
  if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) declaredInScript.add(stmt.name.text)
  if (ts.isVariableStatement(stmt)) for (const d of stmt.declarationList.declarations) {
    const add = (n) => { if (ts.isIdentifier(n)) declaredInScript.add(n.text); else n.elements?.forEach((el) => add(el.name)) }
    add(d.name)
  }
}
const undefinedInScript = [...names].filter((n) => !provided.has(n) && !declaredInScript.has(n))
if (undefinedInScript.length) console.warn(`WARNING: used in the block but not defined in the page script (left out of provide, stays undefined as before): ${undefinedInScript.join(', ')}`)
const missing = [...names].filter((n) => !provided.has(n) && declaredInScript.has(n)).sort()
const lastProp = provideObj.properties[provideObj.properties.length - 1]
// 插在最后一项的逗号之后（有的话）；没有逗号就先补一个
const commaAfterLast = script.slice(lastProp.getEnd()).match(/^\s*,/)
const insertProvideAt = scriptStart + lastProp.getEnd() + (commaAfterLast ? commaAfterLast[0].length : 0)
const trailingComma = commaAfterLast ? '' : ','
const provideAddition = missing.length ? `${trailingComma}${eol}  // ${compName}${eol}${missing.map((n) => `  ${n},`).join(eol)}` : ''
const blockStartOffset = lines.slice(0, from - 1).reduce((n, l, i) => n + l.length + (vue.slice(n + l.length, n + l.length + 2) === '\r\n' ? 2 : 1), 0)
let offset = 0
for (let i = 0; i < from - 1; i++) {
  offset += lines[i].length
  offset += vue.startsWith('\r\n', offset) ? 2 : 1
}
let endOffset = offset
for (let i = from - 1; i < to; i++) {
  endOffset += lines[i].length
  if (i < to - 1) endOffset += vue.startsWith('\r\n', endOffset) ? 2 : 1
}
void blockStartOffset
const replacement = `${' '.repeat(indent)}<${compName} />`
let out = vue.slice(0, offset) + replacement + vue.slice(endOffset)
// provide 在脚本里、区块在模板里（脚本在前），所以先改模板不影响脚本偏移
out = out.slice(0, insertProvideAt) + provideAddition + out.slice(insertProvideAt)
const importLine = `import ${compName} from "${(() => { let r = path.relative(path.dirname(vuePath), compPath).split(path.sep).join('/'); return r.startsWith('.') ? r : './' + r })()}";`
const lastImport = [...sf.statements].filter(ts.isImportDeclaration).pop()
const importAt = scriptStart + lastImport.getEnd()
out = out.slice(0, importAt) + eol + importLine + out.slice(importAt)
fs.writeFileSync(vuePath, out)
console.log(`${compName}: ${to - from + 1} template lines, ${components.length} components, ${names.size} names, added to provide: ${missing.length}`)
