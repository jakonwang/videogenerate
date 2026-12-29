import type { IpcMain } from 'electron'
import { imageResultsService as service } from '../modules/image-results/service'

/** 商品管理 · 首图效果：只读本机数据，不连店铺 */
const HARVEST_MS = 10 * 60_000

export function registerImageResultsIpc(ipcMain: IpcMain) {
  ipcMain.handle('imageResults:advice', async () => await service.advice())
  ipcMain.handle('imageResults:looks', async () => await service.looks())
  // 不打开页面也要记：做图记录删掉以后就查不到用的哪种拍法了
  setInterval(() => void service.harvest().catch((error) => console.warn('[image-results] 没记下拍法', error)), HARVEST_MS).unref()
}
