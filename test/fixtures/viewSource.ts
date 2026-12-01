import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/**
 * 一个页面的全部源码文本：X.vue，加上拆出去的 X.helpers.ts（纯函数）、X.css（样式），
 * 以及页面引入的 overlays/ 子组件（从页面模板原样拆出去的弹层）。
 * 有些测试用正则检查页面源码；拆分后代码在哪个文件都不该让它们失败。
 *   readViewSourceSync('CloneView')
 */
export function readViewSourceSync(viewName: string) {
  const dir = join(process.cwd(), 'src', 'renderer', 'src', 'ui', 'views')
  const files = [`${viewName}.vue`, `${viewName}.helpers.ts`, `${viewName}.css`]
    .map((name) => join(dir, name))
    .filter((file) => existsSync(file))
  const page = existsSync(files[0]) ? readFileSync(files[0], 'utf8') : ''
  for (const match of page.matchAll(/import \w+ from ["'](\.[^"']*\/overlays\/[^"']+\.vue)["']/g)) {
    const file = resolve(dirname(files[0]), match[1])
    if (existsSync(file)) files.push(file)
  }
  return files.map((file) => readFileSync(file, 'utf8')).join('\n')
}
