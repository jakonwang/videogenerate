import type { IpcMain } from 'electron'
import { listingDraftsService } from '../modules/listing-drafts/service'

export function registerListingDraftsIpc(ipcMain: IpcMain) {
  ipcMain.handle('listingDrafts:list', async () => await listingDraftsService.list())
  ipcMain.handle('listingDrafts:get', async (_e, id: string) => await listingDraftsService.get(id))
  ipcMain.handle('listingDrafts:settings', async () => await listingDraftsService.settings())
  ipcMain.handle('listingDrafts:create', async (_e, input) => await listingDraftsService.create(input))
  ipcMain.handle('listingDrafts:update', async (_e, input) => await listingDraftsService.update(input))
  ipcMain.handle('listingDrafts:addImages', async (_e, input) => await listingDraftsService.addImages(input))
  ipcMain.handle('listingDrafts:reprice', async (_e, input) => await listingDraftsService.reprice(input))
  ipcMain.handle('listingDrafts:retry', async (_e, input) => await listingDraftsService.retry(input))
  ipcMain.handle('listingDrafts:remove', async (_e, id: string) => await listingDraftsService.remove(id))
  ipcMain.handle('listingDrafts:shops', async () => await listingDraftsService.shops())
  ipcMain.handle('listingDrafts:searchCategories', async (_e, input) => await listingDraftsService.searchCategories(input))
  ipcMain.handle('listingDrafts:translateTitle', async (_e, input) => await listingDraftsService.translateTitle(input))
  ipcMain.handle('listingDrafts:recommendCategories', async (_e, input) => await listingDraftsService.recommendCategories(input))
  ipcMain.handle('listingDrafts:categoryChildren', async (_e, input) => await listingDraftsService.categoryChildren(input))
  ipcMain.handle('listingDrafts:categoryAttributes', async (_e, input) => await listingDraftsService.categoryAttributes(input))
  ipcMain.handle('listingDrafts:publish', async (_e, input) => await listingDraftsService.publish(input))
  ipcMain.handle('listingDrafts:cancelPublish', async (_e, input) => await listingDraftsService.cancelPublish(input))
  void listingDraftsService.resume().catch((error) => console.error('[listing-drafts] resume failed', error))
}
