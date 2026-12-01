/**
 * 搬走的声明可能只在模板里用到（脚本里没用，所以搬运工具没导回）。<script setup> 里 import 的名字
 * 模板可以直接用，所以把 helpers 文件导出的、在 .vue 里（含模板）出现过的名字都加进 import。
 *   node scripts/refactor/vue-import-moved.cjs <页面.vue> <helpers.ts>
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')

const [vueArg, helpersArg] = process.argv.slice(2)
const vuePath = path.resolve(vueArg)
const helpersPath = path.resolve(helpersArg)
const helpers = ts.createSourceFile(helpersPath, fs.readFileSync(helpersPath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const exported = []
for (const stmt of helpers.statements) {
  if (!stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue
  const isType = ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)
  if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) exported.push({ name: stmt.name.text, isType })
  if (ts.isVariableStatement(stmt)) for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name)) exported.push({ name: d.name.text, isType: false })
}
let vue = fs.readFileSync(vuePath, 'utf8')
const spec = './' + path.relative(path.dirname(vuePath), helpersPath).split(path.sep).join('/').replace(/\.ts$/, '')
const importRe = new RegExp(`import \\{ ([^}]*) \\} from '${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}'`)
const typeImportRe = new RegExp(`import type \\{ ([^}]*) \\} from '${spec.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}'`)
const current = new Set([...(vue.match(importRe)?.[1].split(',') || []), ...(vue.match(typeImportRe)?.[1].split(',') || [])].map((s) => s.trim()).filter(Boolean))
const body = vue.replace(importRe, '').replace(typeImportRe, '')
const used = (name) => new RegExp(`(^|[^\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(body)
const addValues = exported.filter((e) => !e.isType && !current.has(e.name) && used(e.name)).map((e) => e.name)
const addTypes = exported.filter((e) => e.isType && !current.has(e.name) && used(e.name)).map((e) => e.name)
if (!addValues.length && !addTypes.length) { console.log(`${path.basename(vuePath)}: nothing to add`); process.exit(0) }
const values = [...(vue.match(importRe)?.[1].split(',') || []).map((s) => s.trim()).filter(Boolean), ...addValues]
const types = [...(vue.match(typeImportRe)?.[1].split(',') || []).map((s) => s.trim()).filter(Boolean), ...addTypes]
const lines = []
if (values.length) lines.push(`import { ${values.join(', ')} } from '${spec}'`)
if (types.length) lines.push(`import type { ${types.join(', ')} } from '${spec}'`)
vue = vue.replace(importRe, '\u0000').replace(typeImportRe, '\u0000')
if (vue.includes('\u0000')) {
  vue = vue.replace('\u0000', lines.join('\n')).replace(/\u0000\r?\n?/g, '')
} else {
  vue = vue.replace(/(<script setup lang="ts">\r?\n)/, `$1${lines.join('\n')}\n`)
}
fs.writeFileSync(vuePath, vue)
console.log(`${path.basename(vuePath)}: imported ${addValues.length} values, ${addTypes.length} types used outside the script (e.g. ${[...addValues, ...addTypes].slice(0, 6).join(', ')})`)
