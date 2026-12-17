/**
 * 用真实平台 Key 跑一次「品牌模板」出图（首图、细节图贴真实商品，佩戴图 AI 画 + 不合格自动重画）。
 *
 * 用法：
 *   npx tsx scripts/real-brand-paste-test.ts <输出目录> <商品图目录1> [商品图目录2 ...]
 *
 * Key 读本地后台 services/cloud/data/cloud.sqlite 的「软件设置」，不打印。会真实扣费。
 * 数据放临时目录，不碰本机软件数据、不登录账号。
 */
import { copyFile, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const [outArg, ...dirs] = process.argv.slice(2)
  if (!outArg || !dirs.length) throw new Error('用法：npx tsx scripts/real-brand-paste-test.ts <输出目录> <商品图目录...>')
  const outDir = path.resolve(outArg)
  await mkdir(outDir, { recursive: true })
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-brand-real-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })

  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path.resolve('services/cloud/data/cloud.sqlite'), { readOnly: true })
  const row = db.prepare("SELECT value FROM app_config WHERE key = 'software.managedSettings'").get() as { value?: string } | undefined
  db.close()
  if (!row?.value) throw new Error('本地后台还没有保存软件设置')
  const { applyManagedSettings, normalizeManagedSettings } = await import('../src/shared/cloud/managedSettings')
  const { normalizeCredentials } = await import('../src/main/modules/clone/credentials')
  const settings = normalizeManagedSettings(JSON.parse(row.value))
  const credentials = normalizeCredentials({ ...applyManagedSettings({}, settings), allowMockWhenNoKey: false, openaiImageQuality: settings.capabilities.image.quality } as any)
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  await cloneRepo.setCredentials(credentials as any)

  if (!settings.matting?.secretId) throw new Error('本地后台没有配置腾讯云抠图')
  const { createMatting } = await import('../services/cloud/src/sceneSwap/matting')
  const { setProductCutoutProvider } = await import('../src/main/modules/live-photo/pasteReplace')
  const matting = createMatting({ settings: () => settings.matting })
  setProductCutoutProvider(async (input) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'videogen-cutout-'))
    await writeFile(path.join(dir, 'in'), Buffer.from(input.image, 'base64'))
    await matting.run(path.join(dir, 'in'), path.join(dir, 'mask.png'))
    return { mask: (await readFile(path.join(dir, 'mask.png'))).toString('base64') }
  })

  const { brandTemplatesService } = await import('../src/main/modules/brand-templates/service')
  const items = []
  for (const dir of dirs) {
    const files = (await readdir(dir)).filter((name) => /\.(jpe?g|png|webp)$/i.test(name)).sort()
    const copies = []
    for (const name of files) {
      const target = path.join(root, 'input', path.basename(dir), name)
      await mkdir(path.dirname(target), { recursive: true })
      await copyFile(path.join(dir, name), target)
      copies.push(target)
    }
    items.push({ name: path.basename(dir), imagePaths: copies })
  }
  await brandTemplatesService.saveKit({ brandName: 'LUMÉE' })
  await brandTemplatesService.create({ items, templateIds: ['burgundy'], shots: ['cover', 'wear', 'macro'] } as any)
  const started = Date.now()
  while (true) {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    const state = await brandTemplatesService.state()
    const busy = state.items.some((item: any) => item.status === 'running' || item.status === 'queued')
    if (!busy || Date.now() - started > 25 * 60_000) {
      const report = []
      for (const item of state.items as any[]) {
        for (const [key, shot] of Object.entries<any>(item.shots)) {
          if (shot.path) await copyFile(shot.path, path.join(outDir, `${path.basename(path.dirname(path.dirname(item.sourceImages[0])))}-${item.id.slice(0, 4)}-${key.replace(/\W+/g, '-')}.png`)).catch(() => undefined)
          report.push({ item: item.id.slice(0, 4), key, status: shot.status, real: Boolean(shot.real), tries: shot.tries || 0, check: shot.check, note: shot.note, error: shot.error, flat: item.flatRef ? path.basename(item.flatRef) : item.flatRef })
        }
      }
      console.log(JSON.stringify(report, null, 1))
      console.log('临时数据目录', root)
      break
    }
  }
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
