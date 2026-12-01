/**
 * 删掉文件里没用到的 import（只动 import，不碰其它代码）。用 TypeScript 自己的诊断判断“没用到”。
 *   node scripts/refactor/prune-unused-imports.cjs <tsconfig> <文件...>
 */
const path = require('path')
const fs = require('fs')
const ts = require('typescript')

const [tsconfigArg, ...fileArgs] = process.argv.slice(2)
const files = new Set(fileArgs.map((f) => path.resolve(f)))
const config = ts.getParsedCommandLineOfConfigFile(path.resolve(tsconfigArg), { noUnusedLocals: true, noEmit: true }, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })
const program = ts.createProgram({ rootNames: config.fileNames, options: config.options })

for (const file of files) {
  const sf = program.getSourceFile(file)
  if (!sf) { console.error('not in program:', file); continue }
  const unused = new Set()
  for (const d of program.getSemanticDiagnostics(sf)) {
    // 6133: 'x' is declared but its value is never read; 6196: 'x' is declared but never used; 6192: all imports unused
    if (![6133, 6196, 6192].includes(d.code) || d.start === undefined) continue
    unused.add(d.start)
  }
  const edits = []
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !stmt.importClause) continue
    const clause = stmt.importClause
    const whole = unused.has(stmt.getStart(sf))
    const specs = []
    if (clause.name) specs.push({ node: clause.name, text: clause.name.text, kind: 'default' })
    const nb = clause.namedBindings
    if (nb && ts.isNamespaceImport(nb)) specs.push({ node: nb.name, text: nb.name.text, kind: 'ns' })
    if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) specs.push({ node: el, text: el.getText(sf), kind: 'named' })
    const isUnused = (s) => whole || unused.has(s.node.getStart(sf)) || (s.kind === 'named' && unused.has(s.node.name.getStart(sf)))
    const keep = specs.filter((s) => !isUnused(s))
    if (keep.length === specs.length) continue
    const start = stmt.getFullStart()
    const end = stmt.getEnd()
    let replacement = ''
    if (keep.length) {
      const def = keep.find((s) => s.kind === 'default')
      const ns = keep.find((s) => s.kind === 'ns')
      const named = keep.filter((s) => s.kind === 'named').map((s) => s.text)
      const parts = []
      if (def) parts.push(def.text)
      if (ns) parts.push(`* as ${ns.text}`)
      if (named.length) parts.push(`{ ${named.join(', ')} }`)
      const leading = sf.text.slice(start, stmt.getStart(sf))
      replacement = `${leading}import ${clause.isTypeOnly ? 'type ' : ''}${parts.join(', ')} from ${stmt.moduleSpecifier.getText(sf)}`
    }
    edits.push({ start, end, replacement, removed: specs.filter(isUnused).map((s) => s.text) })
  }
  let text = sf.text
  for (const edit of edits.sort((a, b) => b.start - a.start)) text = text.slice(0, edit.start) + edit.replacement + text.slice(edit.end)
  fs.writeFileSync(file, text)
  console.log(`${path.relative(process.cwd(), file)}: removed ${edits.reduce((n, e) => n + e.removed.length, 0)} unused imports`)
}
