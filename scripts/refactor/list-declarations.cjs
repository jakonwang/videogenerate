/**
 * 列出文件里某个行号范围内的顶层声明名（逗号分隔），给 move-declarations.cjs 用。
 *   node scripts/refactor/list-declarations.cjs <文件> <起始行> <结束行> [--exclude a,b]
 * 不含 import、export {...} from、以及 let/var（模块级可变状态不能直接搬）。
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')

const [file, fromArg, toArg, ...rest] = process.argv.slice(2)
const exclude = new Set((rest[rest.indexOf('--exclude') + 1] || '').split(',').filter(Boolean))
const text = fs.readFileSync(path.resolve(file), 'utf8')
const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
const from = Number(fromArg)
const to = Number(toArg)
const names = []
const skipped = []
for (const stmt of sf.statements) {
  const line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1
  if (line < from || line > to) continue
  if (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) continue
  let declared = []
  if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) declared = [stmt.name.text]
  else if (ts.isVariableStatement(stmt)) {
    declared = stmt.declarationList.declarations.filter((d) => ts.isIdentifier(d.name)).map((d) => d.name.text)
    if (!(stmt.declarationList.flags & ts.NodeFlags.Const)) { skipped.push(...declared.map((n) => `${n}(let)`)); continue }
  }
  for (const name of declared) if (!exclude.has(name)) names.push(name)
}
if (skipped.length) console.error(`skipped mutable: ${skipped.join(', ')}`)
console.log(names.join(','))
