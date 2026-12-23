import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { BrowserWindow, dialog, type IpcMain, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import { pageAsk } from '../lib/pageAsk'
import { storeEditsService as service } from '../modules/store-edits/service'

/** 商品管理 · 补资料、改标题、改价格库存、上下架、复制、删除恢复、Excel 和操作记录：会改店铺，只在用户确认后提交 */
const inUse = (error: unknown) => /EBUSY|EPERM|EACCES/.test(String((error as { code?: string })?.code))

export function registerStoreEditsIpc(ipcMain: IpcMain) {
  ipcMain.handle('storeEdits:planInfo', async (_event, input) => await pageAsk('store-read', () => service.planInfo(input)))
  ipcMain.handle('storeEdits:infoChoices', async (_event, input) => await pageAsk('store-read', () => service.infoChoices(input)))
  ipcMain.handle('storeEdits:fillInfo', async (_event, input) => await pageAsk('store-edit', () => service.fillInfo(input)))
  ipcMain.handle('storeEdits:planChange', async (_event, input) => await pageAsk('store-read', () => service.planChange(input)))
  ipcMain.handle('storeEdits:changeSkus', async (_event, input) => await pageAsk('store-edit', () => service.changeSkus(input)))
  ipcMain.handle('storeEdits:changeTitles', async (_event, input) => await pageAsk('store-edit', () => service.changeTitles(input)))
  ipcMain.handle('storeEdits:rewriteTitles', async (_event, input) => await service.rewriteTitles(input))
  ipcMain.handle('storeEdits:readDetails', async (_event, ids) => await pageAsk('store-read', () => service.readDetails(ids)))
  ipcMain.handle('storeEdits:changeDetails', async (_event, input) => await pageAsk('store-edit', () => service.changeDetails(input)))
  ipcMain.handle('storeEdits:rewriteDetails', async (_event, input) => await service.rewriteDetails(input))
  ipcMain.handle('storeEdits:setShelf', async (_event, input) => await pageAsk('store-edit', () => service.setShelf(input)))
  ipcMain.handle('storeEdits:copyTargets', async (_event, input) => await service.copyTargets(input))
  ipcMain.handle('storeEdits:planCopy', async (_event, input) => await pageAsk('store-read', () => service.planCopy(input)))
  ipcMain.handle('storeEdits:copy', async (_event, input) => await pageAsk('store-edit', () => service.copy(input)))
  ipcMain.handle('storeEdits:remove', async (_event, input) => await pageAsk('store-edit', () => service.remove(input)))
  ipcMain.handle('storeEdits:removed', async (_event, input) => await pageAsk('store-read', () => service.removed(input)))
  ipcMain.handle('storeEdits:bringBack', async (_event, input) => await pageAsk('store-edit', () => service.bringBack(input)))
  ipcMain.handle('storeEdits:exportSheet', async (event, input) => {
    const { data, count } = await service.sheet(input)
    const name = { zh: '商品', en: 'products', vi: 'san-pham' }[String(input?.lang)] || '商品'
    const options: SaveDialogOptions = { defaultPath: `${name}-${new Date().toISOString().slice(0, 10)}.xlsx`, filters: [{ name: 'Excel', extensions: ['xlsx'] }] }
    const window = BrowserWindow.fromWebContents(event.sender)
    const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    await writeFile(picked.filePath, data).catch((error) => { throw inUse(error) ? new Error('存不进去：这个文件可能正在 Excel 里开着，关掉再试，或者换个名字') : error })
    return { count, path: picked.filePath }
  })
  ipcMain.handle('storeEdits:importSheet', async (event) => {
    const options: OpenDialogOptions = { properties: ['openFile'], filters: [{ name: 'Excel', extensions: ['xlsx'] }] }
    const window = BrowserWindow.fromWebContents(event.sender)
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    const file = picked.canceled ? '' : picked.filePaths[0]
    if (!file) return null
    const data = await readFile(file).catch((error) => { throw inUse(error) ? new Error('读不了：这个文件可能正在 Excel 里开着，保存并关掉再导入') : error })
    return await service.planSheet({ file: basename(file), data })
  })
  ipcMain.handle('storeEdits:applySheet', async (_event, input) => await pageAsk('store-edit', () => service.applySheet(input)))
  ipcMain.handle('storeEdits:records', async () => await service.records())
  ipcMain.handle('storeEdits:stop', async (_event, batchId: string) => service.stop(batchId))
  ipcMain.handle('storeEdits:retry', async (_event, batchId: string) => pageAsk('store-edit', () => service.retry(batchId)))
  ipcMain.handle('storeEdits:restore', async (_event, input) => await pageAsk('store-edit', () => service.restore(input)))
  ipcMain.handle('storeEdits:check', async () => await pageAsk('store-read', () => service.check()))
  try { service.resume() } catch (error) { console.error('[store-edits] resume failed', error) }
}
