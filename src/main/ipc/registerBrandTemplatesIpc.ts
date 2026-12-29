import { BrowserWindow, dialog, shell, type IpcMain } from 'electron'
import { brandTemplatesService } from '../modules/brand-templates/service'

export function registerBrandTemplatesIpc(ipcMain: IpcMain) {
  ipcMain.handle('brandTemplates:state', async () => await brandTemplatesService.state())
  ipcMain.handle('brandTemplates:get', async (_e, id: string) => await brandTemplatesService.get(id))
  ipcMain.handle('brandTemplates:acceptShot', async (_e, input) => await brandTemplatesService.acceptShot(input))
  ipcMain.handle('brandTemplates:skipShot', async (_e, input) => await brandTemplatesService.skipShot(input))
  ipcMain.handle('brandTemplates:saveKit', async (_e, input) => await brandTemplatesService.saveKit(input))
  ipcMain.handle('brandTemplates:createTemplate', async (_e, input) => await brandTemplatesService.createTemplate(input))
  ipcMain.handle('brandTemplates:removeTemplate', async (_e, id: string) => await brandTemplatesService.removeTemplate(id))
  ipcMain.handle('brandTemplates:create', async (_e, input) => await brandTemplatesService.create(input))
  ipcMain.handle('brandTemplates:confirmLineup', async (_e, input) => await brandTemplatesService.confirmLineup(input))
  ipcMain.handle('brandTemplates:retry', async (_e, input) => await brandTemplatesService.retry(input))
  ipcMain.handle('brandTemplates:addCover', async (_e, input) => await brandTemplatesService.addCover(input))
  ipcMain.handle('brandTemplates:setCover', async (_e, input) => await brandTemplatesService.setCover(input))
  ipcMain.handle('brandTemplates:updateCopy', async (_e, input) => await brandTemplatesService.updateCopy(input))
  ipcMain.handle('brandTemplates:recompose', async (_e, ids: string[]) => await brandTemplatesService.recompose(ids))
  ipcMain.handle('brandTemplates:applyToDraft', async (_e, ids: string[]) => await brandTemplatesService.applyToDraft(ids))
  ipcMain.handle('brandTemplates:liveShops', async () => await brandTemplatesService.liveShops())
  ipcMain.handle('brandTemplates:liveProducts', async (_e, shopKey: string) => await brandTemplatesService.liveProducts(shopKey))
  ipcMain.handle('brandTemplates:swapLive', async (_e, input) => await brandTemplatesService.swapLive(input))
  ipcMain.handle('brandTemplates:restoreLive', async (_e, input) => await brandTemplatesService.restoreLive(input))
  ipcMain.handle('brandTemplates:checkLive', async () => await brandTemplatesService.checkLive())
  ipcMain.handle('brandTemplates:remove', async (_e, ids: string[]) => await brandTemplatesService.remove(ids))
  ipcMain.handle('brandTemplates:export', async (event, ids: string[]) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
    const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return { count: 0 }
    const count = await brandTemplatesService.exportTo(ids, picked.filePaths[0])
    void shell.openPath(picked.filePaths[0])
    return { count }
  })
  void brandTemplatesService.resume().catch((error) => console.error('[brand-templates] resume failed', error))
}
