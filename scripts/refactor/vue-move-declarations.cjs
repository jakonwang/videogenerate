/**
 * 在 .vue 文件的 <script setup lang="ts"> 上运行 move-declarations.cjs（总是带 --pure）。
 *   node scripts/refactor/vue-move-declarations.cjs <页面.vue> <目标.ts> <名字列表|@auto-pure> [--closure] [--dry]
 * 做法：把 script 内容抽到同目录的临时 .ts 文件，搬运后再写回 .vue（模板和样式不动）。
 */
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const [vueArg, targetArg, namesArg, ...flags] = process.argv.slice(2)
const vuePath = path.resolve(vueArg)
const vue = fs.readFileSync(vuePath, 'utf8')
const open = vue.match(/<script setup lang="ts">\r?\n/)
if (!open) { console.error('no <script setup lang="ts"> block'); process.exit(1) }
const start = open.index + open[0].length
const end = vue.indexOf('</script>', start)
if (vue.indexOf('<script', end) >= 0) { console.error('more than one <script> block; not supported'); process.exit(1) }
const tmpPath = path.join(path.dirname(vuePath), `.${path.basename(vuePath, '.vue')}.script.tmp.ts`)
fs.writeFileSync(tmpPath, vue.slice(start, end))
try {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'move-declarations.cjs'), tmpPath, targetArg, namesArg, '--pure', ...flags], { stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
  if (!flags.includes('--dry')) {
    const script = fs.readFileSync(tmpPath, 'utf8')
    fs.writeFileSync(vuePath, vue.slice(0, start) + script.replace(/\s*$/, '\n') + vue.slice(end))
    // 目标文件里指向临时文件的 import（理论上不会有：工具拒绝依赖留在原文件的声明）
    const target = fs.readFileSync(path.resolve(targetArg), 'utf8')
    if (target.includes('.script.tmp')) { console.error('target imports from the temporary script file — aborting'); process.exit(1) }
    // 只在模板里用到的名字，搬运工具看不到，要补进 import（否则运行时模板拿到的是 undefined）
    spawnSync(process.execPath, [path.join(__dirname, 'vue-import-moved.cjs'), vuePath, targetArg], { stdio: 'inherit' })
  }
} finally {
  fs.rmSync(tmpPath, { force: true })
}
