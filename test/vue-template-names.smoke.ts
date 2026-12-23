/**
 * 界面里「点了报错 / 显示空白」的快速检查。
 *
 * `npm run typecheck` 用 tsc，不看 .vue 文件，所以模板里写 window.api 这种读不到的东西会漏掉，点了才报错。
 * 这里用 Vue 自己的编译器把每个 .vue 编译一遍（不做类型检查，几秒跑完），查三件事：
 *  1. 模板里用到、但脚本里没有的名字（window / document / console，写错的变量名、函数名）
 *     —— 编译后会变成 `_ctx.名字`，运行时就是 undefined；等同 vue-tsc 里「模板找不到名字」那一类
 *  2. window.api.xxx.yyy 在 preload 里不存在
 *  3. 给只读的 computed 赋值（点了没反应）
 * 类型写法对不对不归它管；要看全部用：node apps/mobile/node_modules/vue-tsc/bin/vue-tsc.js --noEmit -p tsconfig.json
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse, registerTS } from '@vue/compiler-sfc'
import ts from 'typescript'

registerTS(() => ts)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const fs = { fileExists: existsSync, readFile: (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : undefined) }

/** 渲染函数里剩下的 _ctx.名字；$t、$route 这类是全局注册的，不算 */
const contextNames = (code: string) => [...new Set([...code.matchAll(/\b_ctx\.([A-Za-z_]\w*)/g)].map((match) => match[1]))]
const hasWord = (text: string, name: string) => new RegExp(`(?<![\\w$.])${name}(?![\\w$])`).test(text)

/** 模板里用到、但读不到的名字。shared = 通过 provide 传进来的名字（GMV MAX 各页） */
export function unknownTemplateNames(source: string, filename: string, shared: Set<string> = new Set()): string[] {
  const { descriptor, errors } = parse(source, { filename })
  assert.equal(errors.length, 0, `${filename} 解析失败：${errors[0]}`)
  if (!descriptor.template) return []
  if (descriptor.scriptSetup) return contextNames(compileScript(descriptor, { id: 'check', inlineTemplate: true, fs }).content)
  const result = compileTemplate({ id: 'check', filename, source: descriptor.template.content, compilerOptions: { prefixIdentifiers: true, expressionPlugins: ['typescript'] } })
  assert.equal(result.errors.length, 0, `${filename} 模板编译失败：${result.errors[0]}`)
  // 普通写法（defineComponent）看不出 setup 返回了什么，只要求这个名字在自己的脚本里出现过，或在共享的那份里
  const own = descriptor.script?.content || ''
  // 同目录的 useXxx.ts 返回的东西常常整包展开（...manager），一起算进来
  const script = own + [...own.matchAll(/from ["'](\.\/use\w+)["']/g)].map((match) => fs.readFile(join(dirname(filename), `${match[1]}.ts`)) || '').join('\n')
  return contextNames(result.code).filter((name) => !shared.has(name) && (['window', 'document', 'console'].includes(name) || !hasWord(script, name)))
}

/** preload 里 api 对象的结构；遇到函数、展开等看不透的就停在那一层，不往下查 */
type ApiTree = Map<string, ApiTree | null>
function readApiTree(source: string): ApiTree {
  const file = ts.createSourceFile('preload.ts', source, ts.ScriptTarget.Latest, true)
  const read = (node: ts.Expression): ApiTree | null => {
    while (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression
    if (!ts.isObjectLiteralExpression(node) || node.properties.some(ts.isSpreadAssignment)) return null
    return new Map(node.properties.map((item) => [String((item.name as ts.Identifier)?.text), ts.isPropertyAssignment(item) ? read(item.initializer) : null]))
  }
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const item of statement.declarationList.declarations) if (item.name.getText() === 'api' && item.initializer) return read(item.initializer) || new Map()
  }
  return new Map()
}
/** 直接写 window.api.a.b 而 preload 里没有的；写成 window.api.a?.b 或先判断有没有的也查，名字错了永远是空 */
export function unknownApiPaths(source: string, api: ApiTree): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|^\s*\/\/.*$/gm, '')
  const bad = new Set<string>()
  for (const match of code.matchAll(/\bwindow\.api((?:\s*\??\.\s*[A-Za-z_]\w*)+)/g)) {
    let level: ApiTree | null | undefined = api
    const path: string[] = []
    for (const name of match[1].split(/\s*\??\.\s*/).filter(Boolean)) {
      if (!level) break
      path.push(name)
      if (!level.has(name)) { bad.add(`window.api.${path.join('.')}`); break }
      level = level.get(name)
    }
  }
  return [...bad]
}

/** const x = computed(() => …) 之后又写 x.value = … */
export function readonlyComputedWrites(source: string): string[] {
  const names = [...source.matchAll(/^const (\w+) = computed(?:<[^\n]*?>)?\(\s*(?:\(\)|async)/gm)].map((match) => match[1])
  return names.filter((name) => new RegExp(`(?<![\\w$.])${name}\\.value\\s*=(?![=>])`).test(source))
}

const list = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
  const path = join(dir, item.name)
  return item.isDirectory() ? list(path) : item.name.endsWith('.vue') ? [path] : []
})

// 先确认检查本身抓得到
const sample = (template: string) => unknownTemplateNames(`<script setup lang="ts">\nimport { ref } from 'vue'\nconst a = ref(1)\ndefineProps<{ b: string }>()\n</script>\n<template>${template}</template>`, 'sample.vue')
assert.deepEqual(sample('<button @click="window.api.x()">{{ a }}{{ b }}{{ $t("x") }}</button>'), ['window'])
assert.deepEqual(sample('<i v-for="c in [1]" :key="c" @click="() => document.title">{{ missing }}{{ Math.max(c) }}</i>'), ['document', 'missing'])
const sampleApi = readApiTree('const api = { shell: { open: () => 1 }, list: () => 2 }')
assert.deepEqual(unknownApiPaths('window.api.open(); window.api.shell.open(1); window.api.list().then(x); window.api.shell?.close', sampleApi), ['window.api.open', 'window.api.shell.close'])
assert.deepEqual(readonlyComputedWrites("const a = computed<X['y']>(() => 1)\nconst b = computed({ get })\na.value = 2\nb.value = 1\nif (a.value === 1) x"), ['a'])

const api = readApiTree(readFileSync(join(root, 'src/preload/index.ts'), 'utf8'))
assert.ok(api.size > 20, 'preload 的 api 没读出来')

// GMV MAX 各页的数据和操作由总页面 provide 下去；用编译器读，不靠正则
const gmvView = readFileSync(join(root, 'src/renderer/src/ui/views/TiktokGmvMaxOptimizerView.vue'), 'utf8')
const gmvShared = new Set<string>()
const visit = (node: ts.Node) => {
  if (ts.isCallExpression(node) && node.expression.getText() === 'provide' && node.arguments[0]?.getText() === 'GMV_WORKSPACE_KEY') {
    for (const item of (node.arguments[1] as ts.ObjectLiteralExpression).properties) if (item.name) gmvShared.add(item.name.getText())
  }
  ts.forEachChild(node, visit)
}
visit(ts.createSourceFile('gmv.ts', parse(gmvView).descriptor.scriptSetup!.content, ts.ScriptTarget.Latest, true))
assert.ok(gmvShared.size > 100, 'GMV MAX 共享的名字没读出来')

const problems: string[] = []
let count = 0
for (const dir of ['src/renderer/src', 'apps/mobile/src']) {
  for (const file of list(join(root, dir))) {
    const source = readFileSync(file, 'utf8')
    const name = relative(root, file).replace(/\\/g, '/')
    count += 1
    const add = (kind: string, items: string[]) => items.forEach((item) => problems.push(`${name}：${kind} ${item}`))
    add('模板里读不到', unknownTemplateNames(source, file, /useGmvWorkspace\(\)/.test(source) ? gmvShared : undefined))
    add('preload 里没有', unknownApiPaths(source, api))
    add('只读的 computed 被赋值', readonlyComputedWrites(source))
  }
}
assert.deepEqual(problems, [], `有 ${problems.length} 处点了会出错或显示空白：\n${problems.join('\n')}`)
console.log(`vue-template-names smoke passed（${count} 个 .vue）`)
