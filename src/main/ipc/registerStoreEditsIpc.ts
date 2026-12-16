import type { IpcMain } from 'electron'
import { storeEditsService as service } from '../modules/store-edits/service'

/** 商品管理 · 批量补资料和操作记录：会改店铺，只在用户确认后提交 */
export function registerStoreEditsIpc(ipcMain: IpcMain) {
  ipcMain.handle('storeEdits:planInfo', async (_event, input) => await service.planInfo(input))
  ipcMain.handle('storeEdits:infoChoices', async (_event, input) => await service.infoChoices(input))
  ipcMain.handle('storeEdits:fillInfo', async (_event, input) => await service.fillInfo(input))
  ipcMain.handle('storeEdits:records', async () => await service.records())
  ipcMain.handle('storeEdits:stop', async (_event, batchId: string) => service.stop(batchId))
  ipcMain.handle('storeEdits:retry', async (_event, batchId: string) => service.retry(batchId))
  ipcMain.handle('storeEdits:restore', async (_event, input) => await service.restore(input))
  ipcMain.handle('storeEdits:check', async () => await service.check())
  try { service.resume() } catch (error) { console.error('[store-edits] resume failed', error) }
}
