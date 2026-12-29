/**
 * 用真实平台 Key 试「在售商品换图」：参考图照「我的款式」里的实拍图，出首图、佩戴、手持、细节、礼盒。
 *
 * 用法：npx tsx scripts/real-brand-swap-test.ts <输出目录> <jobs.json>
 * jobs.json：[{ "name": "C-36", "shop": ["店里现在的图"], "real": ["实拍图"] }]，可加 "giftBox": "礼盒图路径"（写在第一个里）
 *
 * Key 读本地后台 services/cloud/data/cloud.sqlite 的「软件设置」，不打印。会真实扣费。数据放临时目录，不碰本机软件、不登录账号、不动店铺。
 */
import { copyFile, mkdir, mkdtemp, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const [outArg, jobsArg] = process.argv.slice(2)
  if (!outArg || !jobsArg) throw new Error('用法：npx tsx scripts/real-brand-swap-test.ts <输出目录> <jobs.json>')
  const outDir = path.resolve(outArg)
  const jobs = JSON.parse(await readFile(jobsArg, 'utf8')) as Array<{ name: string; shop: string[]; real: string[]; giftBox?: string; shots?: string[]; sizeMm?: number }>
  await mkdir(outDir, { recursive: true })
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-brand-swap-'))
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
  // 和正式软件一样走小扳手；设 VG_SWAP_GRS=1 才走 GRS
  if (!process.env.VG_SWAP_GRS) Object.assign(credentials, { imageProviderPrimary: 'apifox_hub', imageApifoxHubProfile: 'xibapi', xibapiHub: { ...(credentials as any).xibapiHub, imageModel: 'gpt-image-2.6' } })
  await (await import('../src/main/modules/clone/repo')).cloneRepo.setCredentials(credentials as any)

  const { brandTemplatesService, setBrandTemplatesTestDependencies } = await import('../src/main/modules/brand-templates/service')
  setBrandTemplatesTestDependencies({ realPhotos: async (item: any) => jobs.find((job) => job.name === item.productId)?.real || [], realSize: async (item: any) => jobs.find((job) => job.name === item.productId)?.sizeMm, product: async (id: string) => ({ name: id, images: jobs.find((job) => job.name === id)!.shop, facts: '' }) })
  const giftBox = jobs[0].giftBox
  await brandTemplatesService.saveKit({ brandName: 'LUMÉE', ...(giftBox ? { giftBoxPath: giftBox } : {}) })
  for (const job of jobs) await brandTemplatesService.create({ items: [{ productId: job.name }], templateIds: [process.env.VG_SWAP_TEMPLATE || 'life'], shots: job.shots || ['cover', 'wear', 'hold', 'macro'], giftBox: Boolean(giftBox) } as any)
  await brandTemplatesService.idle()
  for (const item of (await brandTemplatesService.state()).items as any[]) {
    console.log('##', item.name, item.status, item.copyError || item.composeError || '', '\n  ', item.subject)
    for (const [index, file] of item.refs.entries()) await copyFile(file, path.join(outDir, `${item.name}-ref${index + 1}.jpg`))
    for (const [key, shot] of Object.entries<any>(item.shots)) console.log('  ', key, shot.status, '重画', shot.tries || 0, shot.look || '', shot.check, shot.note || '', shot.error || '')
    for (const [key, shot] of Object.entries<any>(item.shots)) if (shot.path) await copyFile(shot.path, path.join(outDir, `${item.name}-raw-${key.replace(/\W+/g, '-')}${item.held.includes(key) ? '-held' : ''}.png`))
    for (const output of item.outputs) await copyFile(output.path, path.join(outDir, `${item.name}-${output.key.replace(/\W+/g, '-')}.jpg`))
  }
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
