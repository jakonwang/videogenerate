import type { IpcMain } from 'electron'
import { readViralOutcomes } from '../modules/content-hub/viralOutcomes'
import { viralShootService } from '../modules/viral-shoot/service'

/** 爆款复刻新拍法：看爆款怎么拍 → 用真实商品重新出图出视频 → 剪成片 */
export function registerViralShootIpc(ipcMain: Pick<IpcMain, 'handle'>) {
  ipcMain.handle('viralShoot:list', () => viralShootService.list())
  ipcMain.handle('viralShoot:create', (_event, input: { referencePath: string; productId: string; musicPath?: string }) => viralShootService.create(input))
  ipcMain.handle('viralShoot:start', (_event, id: string, input?: { captions?: string[] }) => viralShootService.start(id, input))
  ipcMain.handle('viralShoot:retry', (_event, id: string) => viralShootService.retry(id))
  ipcMain.handle('viralShoot:reanalyze', (_event, id: string) => viralShootService.reanalyze(id))
  ipcMain.handle('viralShoot:keep', (_event, id: string) => viralShootService.keep(id))
  ipcMain.handle('viralShoot:restoreFinal', (_event, id: string, path?: string) => viralShootService.restoreFinal(id, path))
  ipcMain.handle('viralShoot:outcomes', () => readViralOutcomes())
  ipcMain.handle('viralShoot:costs', async () => await (await import('../modules/ai-manager/spendLedger')).clipSpend())
  ipcMain.handle('viralShoot:stop', (_event, id: string) => viralShootService.stop(id))
  ipcMain.handle('viralShoot:remove', (_event, id: string) => viralShootService.remove(id))
}
