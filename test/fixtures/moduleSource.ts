import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 一个主进程模块目录的全部源码文本（service.ts 在前，接着是同目录下的其它 .ts 文件）。
 *
 * 有些测试用正则检查服务的源码写法。大的 service.ts 已按功能拆成多个文件，
 * 函数搬到同目录哪个文件都不该让这些测试失败，所以统一读整个目录。
 *   readModuleSourceSync('live-photo')
 */
export function readModuleSourceSync(moduleName: string) {
  const dir = join(process.cwd(), 'src', 'main', 'modules', moduleName)
  const files = readdirSync(dir).filter((name) => name.endsWith('.ts') && name !== 'service.ts').sort()
  return ['service.ts', ...files].map((name) => readFileSync(join(dir, name), 'utf8')).join('\n')
}

export async function readModuleSource(moduleName: string) {
  return readModuleSourceSync(moduleName)
}
