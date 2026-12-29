import type { IpcMain } from 'electron'
import { productLaunchService } from '../modules/product-launch/service'

export function registerProductLaunchIpc(ipcMain: IpcMain) {
  ipcMain.handle('productLaunch:info', async () => await productLaunchService.info())
  ipcMain.handle('productLaunch:list', async () => await productLaunchService.list())
  ipcMain.handle('productLaunch:get', async (_e, id: string) => await productLaunchService.get(id))
  ipcMain.handle('productLaunch:create', async (_e, input) => await productLaunchService.create(input))
  ipcMain.handle('productLaunch:groupPhotos', async (_e, input) => await productLaunchService.groupPhotos(input))
  ipcMain.handle('productLaunch:approveImages', async (_e, input) => await productLaunchService.approveImages(input))
  ipcMain.handle('productLaunch:retry', async (_e, input) => await productLaunchService.retry(input))
  ipcMain.handle('productLaunch:skip', async (_e, input) => await productLaunchService.skip(input))
  ipcMain.handle('productLaunch:setPaused', async (_e, input) => await productLaunchService.setPaused(input))
  ipcMain.handle('productLaunch:remove', async (_e, id: string) => await productLaunchService.remove(id))
  ipcMain.handle('productLaunch:pick', async (_e, input) => await productLaunchService.pick(input))
  ipcMain.handle('productLaunch:rerenderLong', async (_e, input) => await productLaunchService.rerenderLong(input))
  ipcMain.handle('productLaunch:publishSettings', async () => await productLaunchService.publishSettings())
  ipcMain.handle('productLaunch:savePublishSettings', async (_e, patch) => await productLaunchService.savePublishSettings(patch))
  ipcMain.handle('productLaunch:publishPlan', async () => await productLaunchService.publishPlan())
  ipcMain.handle('productLaunch:setPublishPaused', async (_e, input) => await productLaunchService.setPublishPaused(input))
  ipcMain.handle('productLaunch:resumeAccount', async (_e, input) => await productLaunchService.resumeAccount(input))
  ipcMain.handle('productLaunch:publishNow', async () => await productLaunchService.publishNow())
  void productLaunchService.resume().catch((error) => console.error('[product-launch] resume failed', error))
}
