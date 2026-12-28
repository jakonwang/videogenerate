import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { getAppPaths } from '../lib/paths'
import { cloudProductIdForLocal } from '../modules/cloud-sync/service'
import { registerRelayHandler } from '../modules/cloud-sync/relayWorker'
import { brandTemplatesService } from '../modules/brand-templates/service'
import { exportCodes, previewImport } from '../modules/product-codes/library'
import { storeEditsService } from '../modules/store-edits/service'

/**
 * 商品管理在网页上用的导入导出：电脑端会弹选择框，网页改成文件经云端传。
 * 导出：写到数据目录的 web-exports，网页再用 media.publish 取走；导入：只认网页上传后下载下来的文件（web-files）。
 */
const DAY = 24 * 60 * 60_000

async function saveExport(name: string, data: Buffer) {
  const dir = join(getAppPaths().dataDir, 'web-exports')
  await mkdir(dir, { recursive: true })
  // 网页取走就没用了：顺手清掉一天前的
  for (const old of await readdir(dir)) {
    const path = join(dir, old)
    const info = await stat(path).catch(() => null)
    if (info?.isFile() && Date.now() - info.mtimeMs > DAY) await rm(path, { force: true }).catch(() => undefined)
  }
  const path = join(dir, `${Date.now()}-${name}`)
  await writeFile(path, data)
  return path
}

/** 网页只能让电脑读自己刚传上来的文件，不能指定电脑上的别的路径 */
export function uploadedFile(input: unknown) {
  const path = resolve(String(input || ''))
  const root = resolve(join(getAppPaths().dataDir, 'web-files')) + sep
  if (!path.toLowerCase().startsWith(root.toLowerCase())) throw new Error('请在网页上重新选择文件')
  return path
}

export function registerProductManageRelay() {
  const today = () => new Date().toISOString().slice(0, 10)
  registerRelayHandler('storeEdits:exportSheetFile', async (_event, input) => {
    const request = input as Parameters<typeof storeEditsService.sheet>[0]
    const { data, count } = await storeEditsService.sheet(request)
    const name = `${{ zh: '商品', en: 'products', vi: 'san-pham' }[String(request?.lang)] || '商品'}-${today()}.xlsx`
    return { count, name, path: await saveExport(name, data) }
  })
  registerRelayHandler('storeEdits:importSheetFile', async (_event, input) => {
    const path = uploadedFile(input)
    return await storeEditsService.planSheet({ file: basename(path), data: await readFile(path) })
  })
  registerRelayHandler('productCodes:exportFile', async () => {
    const { data, count } = await exportCodes()
    if (!count) return { count: 0 }
    const name = `款号表_${today()}.xlsx`
    return { count, name, path: await saveExport(name, data) }
  })
  registerRelayHandler('productCodes:importPreviewFile', async (_event, input) => await previewImport(uploadedFile(input)))
  registerRelayHandler('brandTemplates:exportFiles', async (_event, ids) => await brandTemplatesService.exportFiles(ids as string[]))
  registerRelayHandler('products:cloudIdOf', async (_event, id) => (Array.isArray(id) ? await Promise.all(id.slice(0, 2_000).map((item) => cloudProductIdForLocal(String(item || '')))) : await cloudProductIdForLocal(String(id || ''))))
}
