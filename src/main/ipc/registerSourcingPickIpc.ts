import type { IpcMain } from 'electron'
import { sourcingPickService } from '../modules/sourcing-pick/service'

export function registerSourcingPickIpc(ipcMain: IpcMain) {
  ipcMain.handle('sourcingPick:getSettings', () => sourcingPickService.getSettings())
  ipcMain.handle('sourcingPick:saveSettings', (_event, input) => sourcingPickService.saveSettings(input))
  ipcMain.handle('sourcingPick:listProfiles', () => sourcingPickService.listProfiles())
  ipcMain.handle('sourcingPick:saveProfile', (_event, input) => sourcingPickService.saveProfile(input))
  ipcMain.handle('sourcingPick:deleteProfile', (_event, id: string) => sourcingPickService.deleteProfile(id))
  ipcMain.handle('sourcingPick:extractTags', (_event, input) => sourcingPickService.extractTags(input))
  ipcMain.handle('sourcingPick:previewSource', (_event, input) => sourcingPickService.previewSource(input))
  ipcMain.handle('sourcingPick:estimate', (_event, input) => sourcingPickService.estimate(input))
  ipcMain.handle('sourcingPick:trendSearch', (_event, input) => sourcingPickService.trendSearch(input))
  ipcMain.handle('sourcingPick:trendSamples', (_event, urls: string[]) => sourcingPickService.trendSamples(Array.isArray(urls) ? urls.map(String) : []))
  ipcMain.handle('sourcingPick:dataUsage', () => sourcingPickService.dataUsage())
  ipcMain.handle('sourcingPick:listRuns', () => sourcingPickService.listRuns())
  ipcMain.handle('sourcingPick:getRun', (_event, runId: string) => sourcingPickService.getRun(runId))
  ipcMain.handle('sourcingPick:start', (_event, input) => sourcingPickService.start(input))
  ipcMain.handle('sourcingPick:resume', (_event, runId: string) => sourcingPickService.resume(runId))
  ipcMain.handle('sourcingPick:refill', (_event, runId: string, limit?: number) => sourcingPickService.refill(runId, limit))
  ipcMain.handle('sourcingPick:cancel', (_event, runId: string) => sourcingPickService.cancel(runId))
  ipcMain.handle('sourcingPick:removeRun', (_event, runId: string) => sourcingPickService.removeRun(runId))
  ipcMain.handle('sourcingPick:setPicked', (_event, runId: string, ids: string[], picked: boolean) => sourcingPickService.setPicked(runId, ids, picked))
  ipcMain.handle('sourcingPick:pickTop', (_event, runId: string, n: number) => sourcingPickService.pickTop(runId, n))
  ipcMain.handle('sourcingPick:markTop', (_event, runId: string, k: number) => sourcingPickService.markTop(runId, k))
  ipcMain.handle('sourcingPick:exportExcel', (_event, runId: string) => sourcingPickService.exportExcel(runId))
  ipcMain.handle('sourcingPick:writeBack', (_event, input) => sourcingPickService.writeBack(input))
  ipcMain.handle('sourcingPick:addToResearch', (_event, runId: string) => sourcingPickService.addToResearch(runId))
}
