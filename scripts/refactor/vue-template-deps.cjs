/**
 * 分析 .vue 模板里一段区块（按行号）用到了哪些名字和组件——用 Vue 自己的编译器（prefixIdentifiers），
 * 生成代码里的 _ctx.xxx 就是区块引用的全部名字，resolveComponent/resolveDirective 是组件和指令。
 * 再和某个 provide(KEY, {...}) 对象的键比对，列出缺的（拆成子组件、用 inject 取上下文时要补进 provide）。
 *
 *   node scripts/refactor/vue-template-deps.cjs <页面.vue> <起始行> <结束行> [--provide <KEY名>] [--json]
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')
const { compile } = require('@vue/compiler-dom')

const [file, fromArg, toArg, ...rest] = process.argv.slice(2)
const provideKey = rest.includes('--provide') ? rest[rest.indexOf('--provide') + 1] : null
const text = fs.readFileSync(path.resolve(file), 'utf8')
const lines = text.split(/\r?\n/)
const block = lines.slice(Number(fromArg) - 1, Number(toArg)).join('\n')

const { code } = compile(block, { prefixIdentifiers: true, mode: 'module', hoistStatic: false, cacheHandlers: false })
const names = new Set([...code.matchAll(/_ctx\.([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))
const components = new Set([...code.matchAll(/_resolveComponent\("([^"]+)"/g)].map((m) => m[1]))
const directives = new Set([...code.matchAll(/_resolveDirective\("([^"]+)"/g)].map((m) => m[1]))

let provided = null
if (provideKey) {
  const scriptMatch = text.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)
  const sf = ts.createSourceFile('x.ts', scriptMatch[1], ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'provide' && node.arguments[0]?.getText(sf) === provideKey && ts.isObjectLiteralExpression(node.arguments[1])) {
      provided = new Set(node.arguments[1].properties.map((p) => (p.name ? p.name.getText(sf) : null)).filter(Boolean))
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (!provided) { console.error(`provide(${provideKey}, {...}) not found`); process.exit(1) }
}
const result = {
  names: [...names].sort(),
  components: [...components].sort(),
  directives: [...directives].sort(),
  missingFromProvide: provided ? [...names].filter((n) => !provided.has(n)).sort() : undefined,
  componentsMissingFromProvide: provided ? [...components].filter((n) => !provided.has(n)).sort() : undefined,
}
if (rest.includes('--json')) console.log(JSON.stringify(result))
else {
  console.log(`names ${result.names.length}, components ${result.components.join(', ') || '-'}, directives ${result.directives.join(', ') || '-'}`)
  if (provided) console.log(`missing from provide: ${result.missingFromProvide.join(', ') || '(none)'}`)
}
