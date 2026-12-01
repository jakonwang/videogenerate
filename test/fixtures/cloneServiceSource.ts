import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 复刻服务的全部源码文本（service.ts 在前，接着是同目录下的其它模块）。
 *
 * 有些测试用正则检查复刻服务的源码写法。service.ts 已按功能拆成多个文件，
 * 函数搬到哪个文件都不该让这些测试失败，所以统一读整个 clone 目录。
 */
export function readCloneServiceSourceSync() {
  const dir = join(process.cwd(), 'src', 'main', 'modules', 'clone')
  const files = readdirSync(dir).filter((name) => name.endsWith('.ts') && name !== 'service.ts').sort()
  return ['service.ts', ...files].map((name) => readFileSync(join(dir, name), 'utf8')).join('\n')
}

export async function readCloneServiceSource() {
  return readCloneServiceSourceSync()
}
