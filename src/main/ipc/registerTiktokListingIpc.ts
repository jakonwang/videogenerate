import type { IpcMain } from 'electron'
import { tiktokListingService } from '../modules/tiktok-listing/service'

export function registerTiktokListingIpc(ipcMain: IpcMain) {
  ipcMain.handle('plugin:tiktokListing:list', async () => await tiktokListingService.list())
  ipcMain.handle('plugin:tiktokListing:createOrUpdate', async (_e, payload) => await tiktokListingService.createOrUpdate(payload))
  ipcMain.handle('plugin:tiktokListing:generate', async (_e, payload: { id: string }) => await tiktokListingService.generate(payload))
  ipcMain.handle('plugin:tiktokListing:remove', async (_e, id: string) => await tiktokListingService.remove(id))
}
