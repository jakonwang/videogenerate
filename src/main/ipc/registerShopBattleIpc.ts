import { BrowserWindow, type IpcMain } from 'electron'
import { exportReportPdf } from '../modules/shop-battle/exportPdf'
import { shopBattleService } from '../modules/shop-battle/service'

export function registerShopBattleIpc(ipcMain: IpcMain) {
  ipcMain.handle('shopBattle:status', () => shopBattleService.status())
  ipcMain.handle('shopBattle:checkLogin', () => shopBattleService.checkLogin())
  ipcMain.handle('shopBattle:openLogin', () => shopBattleService.openLogin())
  ipcMain.handle('shopBattle:openShopPage', (_event, sellerId: string) => shopBattleService.openShopPage(String(sellerId || '')))
  ipcMain.handle('shopBattle:searchShops', (_event, input) => shopBattleService.searchShops({ text: String(input?.text || ''), region: String(input?.region || 'VN') }))
  ipcMain.handle('shopBattle:listRuns', () => shopBattleService.listRuns())
  ipcMain.handle('shopBattle:getRun', (_event, runId: string) => shopBattleService.getRun(runId))
  ipcMain.handle('shopBattle:start', (_event, input) => shopBattleService.start({ region: String(input?.region || 'VN'), shops: Array.isArray(input?.shops) ? input.shops : [] }))
  ipcMain.handle('shopBattle:resume', (_event, runId: string) => shopBattleService.resume(runId))
  ipcMain.handle('shopBattle:retryShop', (_event, runId: string, sellerId: string) => shopBattleService.retryShop(runId, String(sellerId || '')))
  ipcMain.handle('shopBattle:cancel', (_event, runId: string) => shopBattleService.cancel(runId))
  ipcMain.handle('shopBattle:exportPdf', (event, input) =>
    exportReportPdf(BrowserWindow.fromWebContents(event.sender), { html: String(input?.html || ''), fileName: String(input?.fileName || '') }))
  ipcMain.handle('shopBattle:makeDirections', (_event, runId: string) => shopBattleService.makeDirections(String(runId || '')))
  ipcMain.handle('shopBattle:useDirection', (_event, runId: string, input) => shopBattleService.useDirection(String(runId || ''), input || {}))
  ipcMain.handle('shopBattle:removeRun', (_event, runId: string) => shopBattleService.removeRun(runId))
}
