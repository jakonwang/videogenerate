import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 一个页面的全部源码文本：X.vue，加上拆出去的 X.helpers.ts（纯函数）和 X.css（样式）。
 * 有些测试用正则检查页面源码；拆分后代码在哪个文件都不该让它们失败。
 *   readViewSourceSync('CloneView')
 */
export function readViewSourceSync(viewName: string) {
  const dir = join(process.cwd(), 'src', 'renderer', 'src', 'ui', 'views')
  return [`${viewName}.vue`, `${viewName}.helpers.ts`, `${viewName}.css`]
    .map((name) => join(dir, name))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')
}
