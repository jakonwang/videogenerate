import type { IpcMain } from 'electron'
import { storeEditsService as service } from '../modules/store-edits/service'

/** 商品管理 · 补资料、改标题、改价格库存、上下架、复制和操作记录：会改店铺，只在用户确认后提交 */
export function registerStoreEditsIpc(ipcMain: IpcMain) {
  ipcMain.handle('storeEdits:planInfo', async (_event, input) => await service.planInfo(input))
  ipcMain.handle('storeEdits:infoChoices', async (_event, input) => await service.infoChoices(input))
  ipcMain.handle('storeEdits:fillInfo', async (_event, input) => await service.fillInfo(input))
  ipcMain.handle('storeEdits:planChange', async (_event, input) => await service.planChange(input))
  ipcMain.handle('storeEdits:changeSkus', async (_event, input) => await service.changeSkus(input))
  ipcMain.handle('storeEdits:changeTitles', async (_event, input) => await service.changeTitles(input))
  ipcMain.handle('storeEdits:rewriteTitles', async (_event, input) => await service.rewriteTitles(input))
  ipcMain.handle('storeEdits:readDetails', async (_event, ids) => await service.readDetails(ids))
  ipcMain.handle('storeEdits:changeDetails', async (_event, input) => await service.changeDetails(input))
  ipcMain.handle('storeEdits:rewriteDetails', async (_event, input) => await service.rewriteDetails(input))
  ipcMain.handle('storeEdits:setShelf', async (_event, input) => await service.setShelf(input))
  ipcMain.handle('storeEdits:copyTargets', async (_event, input) => await service.copyTargets(input))
  ipcMain.handle('storeEdits:planCopy', async (_event, input) => await service.planCopy(input))
  ipcMain.handle('storeEdits:copy', async (_event, input) => await service.copy(input))
  ipcMain.handle('storeEdits:records', async () => await service.records())
  ipcMain.handle('storeEdits:stop', async (_event, batchId: string) => service.stop(batchId))
  ipcMain.handle('storeEdits:retry', async (_event, batchId: string) => service.retry(batchId))
  ipcMain.handle('storeEdits:restore', async (_event, input) => await service.restore(input))
  ipcMain.handle('storeEdits:check', async () => await service.check())
  try { service.resume() } catch (error) { console.error('[store-edits] resume failed', error) }
}
