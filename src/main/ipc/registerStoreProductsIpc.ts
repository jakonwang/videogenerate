import { pageAsk } from '../lib/pageAsk'
import type { IpcMain } from 'electron'
import { storeProductsService as service } from '../modules/store-products/service'

/** 商品管理 · 店铺商品：只读店铺，只改本机的款号绑定和同款确认 */
export function registerStoreProductsIpc(ipcMain: IpcMain) {
  ipcMain.handle('storeProducts:shops', async () => await service.shops())
  ipcMain.handle('storeProducts:list', async (_event, query) => await service.list(query))
  ipcMain.handle('storeProducts:counts', async (_event, query) => await service.counts(query))
  ipcMain.handle('storeProducts:styles', async (_event, query) => await service.styles(query))
  ipcMain.handle('storeProducts:ids', async (_event, query) => await service.ids(query))
  ipcMain.handle('storeProducts:get', async (_event, ids) => await service.get(ids))
  ipcMain.handle('storeProducts:byProductIds', async (_event, ids) => await service.byProductIds(ids))
  ipcMain.handle('storeProducts:style', async (_event, code: string) => await service.style(code))
  ipcMain.handle('storeProducts:loadImages', async (_event, id: string) => await pageAsk('store-images', () => service.loadImages(String(id || ''))))
  ipcMain.handle('storeProducts:preloadImages', async (_event, ids) => await service.preloadImages(ids))
  ipcMain.handle('storeProducts:openEditor', async (_event, id: string) => await service.openEditor(String(id || '')))
  ipcMain.handle('storeProducts:setCode', async (_event, input) => await service.setCode(input))
  ipcMain.handle('storeProducts:identity', async () => await service.identity())
  ipcMain.handle('storeProducts:dismiss', async (_event, input) => await service.dismiss(input))
}
