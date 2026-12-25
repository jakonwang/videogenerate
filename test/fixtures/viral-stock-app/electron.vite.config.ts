/**
 * 给 test/viral-stock-app.e2e.cjs 用的构建：和正式的同一份配置，只有两处不同——
 * 输出放到 VG_E2E_OUT（不覆盖 out/），「爆款拍法」里要花钱的几步换成 engine.ts 里的替身。
 */
import { join, resolve } from 'node:path'
import base from '../../../electron.vite.config'

const root = process.cwd()
const outDir = process.env.VG_E2E_OUT
if (!outDir) throw new Error('要给 VG_E2E_OUT：不能写进正在用的 out/')
const fakeEngine = resolve(root, 'test/fixtures/viral-stock-app/engine.ts')

export default (env: any) => {
  const config: any = (base as any)(env)
  for (const name of ['main', 'preload', 'renderer']) Object.assign((config[name].build ??= {}), { outDir: join(outDir, name), emptyOutDir: true })
  config.main.plugins = [...(config.main.plugins ?? []), {
    name: 'fake-paid-engine',
    enforce: 'pre',
    resolveId: (source: string, importer?: string) => (source === './engine' && /viral-shoot[\\/]service\.ts$/.test(importer ?? '') ? fakeEngine : null),
  }]
  return config
}
