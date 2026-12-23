import type { IpcMain } from 'electron'
import { livePhotoService } from '../modules/live-photo/service'
import { styleReferenceService } from '../modules/style-reference/service'

export function registerLivePhotoIpc(ipcMain: IpcMain) {
  ipcMain.handle('plugin:livePhoto:list', async () => await livePhotoService.list())
  ipcMain.handle(
    'plugin:livePhoto:listSummaries',
    async (_e, payload?: { page?: number; pageSize?: number; filter?: 'all' | 'needs_you' | 'failed' | 'running' | 'paused' | 'success_not_exported' | 'success_exported' | 'success_not_subtitled' }) =>
      await livePhotoService.listSummaries(payload),
  )
  ipcMain.handle('plugin:livePhoto:get', async (_e, id: string) => await livePhotoService.get(id))
  ipcMain.handle('plugin:livePhoto:getSettings', async () => await livePhotoService.getSettings())
  ipcMain.handle('plugin:livePhoto:listVideoModels', async () => await livePhotoService.listVideoModels())
  ipcMain.handle('plugin:livePhoto:saveSettings', async (_e, payload) => await livePhotoService.saveSettings(payload))
  ipcMain.handle(
    'plugin:livePhoto:listPromptVersions',
    async (_e, kind?: 'image' | 'video') => await livePhotoService.listPromptVersions(kind),
  )
  ipcMain.handle('plugin:livePhoto:createPromptVersion', async (_e, payload) => await livePhotoService.createPromptVersion(payload))
  ipcMain.handle('plugin:livePhoto:updatePromptVersion', async (_e, payload) => await livePhotoService.updatePromptVersion(payload))
  ipcMain.handle('plugin:livePhoto:activatePromptVersion', async (_e, payload) => await livePhotoService.activatePromptVersion(payload))
  ipcMain.handle('plugin:livePhoto:rollbackPromptVersion', async (_e, payload) => await livePhotoService.rollbackPromptVersion(payload))
  ipcMain.handle('plugin:livePhoto:enqueueReference', async (_e, payload) => await livePhotoService.enqueueReferenceItems(payload))
  ipcMain.handle('plugin:livePhoto:startReference', async (_e, payload) => await livePhotoService.startReferenceItems(payload))
  ipcMain.handle('plugin:livePhoto:enqueueClone', async (_e, payload) => await livePhotoService.enqueueCloneItems(payload))
  ipcMain.handle('plugin:livePhoto:startClone', async (_e, payload) => await livePhotoService.startCloneItems(payload))
  ipcMain.handle('plugin:livePhoto:createFromReference', async (_e, payload) => await livePhotoService.createFromReference(payload))
  ipcMain.handle('plugin:livePhoto:createHitVideos', async (_e, payload) => await livePhotoService.createHitVideos(payload))
  ipcMain.handle('plugin:livePhoto:createFromStyleReference', async (_e, payload) => await livePhotoService.createFromStyleReference(payload))
  // Web: the page's 同款参考视频 analysis runs on the server engine, which only forwards livePhoto channels.
  ipcMain.handle('plugin:livePhoto:analyzeStyleReference', async (_e, payload) => await styleReferenceService.analyze(payload))
  ipcMain.handle('plugin:livePhoto:createFromCloneShots', async (_e, payload) => await livePhotoService.createFromCloneShots(payload))
  ipcMain.handle(
    'plugin:livePhoto:applySubtitleVideoToItem',
    async (_e, payload: { id: string; subtitleVideoPath: string; subtitleCoverImagePath?: string }) =>
      await livePhotoService.applySubtitleVideoToItem(payload),
  )
  ipcMain.handle(
    'plugin:livePhoto:revertSubtitleVideoFromItem',
    async (_e, payload: { id: string }) => await livePhotoService.revertSubtitleVideoFromItem(payload),
  )
  ipcMain.handle('plugin:livePhoto:revertSubtitleVideosFromItems', async (_e, payload: { ids: string[] }) => await livePhotoService.revertSubtitleVideosFromItems(payload))
  ipcMain.handle(
    'plugin:livePhoto:generateSubtitleVideosForItems',
    async (_e, payload) => await livePhotoService.generateSubtitleVideosForItems(payload),
  )
  ipcMain.handle(
    'plugin:livePhoto:retry',
    async (_e, payload: {
      id: string
      motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
      replacementRegion?: { x: number; y: number; width: number; height: number }
    }) =>
      await livePhotoService.retry(payload),
  )
  ipcMain.handle(
    'plugin:livePhoto:exportItems',
    async (
      _e,
      payload: {
        ids: string[]
        outputDir?: string
        settings?: {
          referenceMotionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
          cloneMotionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
          outputResolution?: '1080x1440' | '2160x2880' | '3024x4032'
          frameRate?: '24' | '30'
          quality?: 'medium' | 'high'
        }
      },
    ) => await livePhotoService.exportItems(payload),
  )
  ipcMain.handle('plugin:livePhoto:remove', async (_e, id: string) => await livePhotoService.remove(id))
  ipcMain.handle('plugin:livePhoto:getPlacement', async (_e, payload: { id: string }) => await livePhotoService.getPlacement(payload))
  ipcMain.handle('plugin:livePhoto:confirmPlacement', async (_e, payload) => await livePhotoService.confirmPlacement(payload))
  ipcMain.handle('plugin:livePhoto:getStillCandidates', async (_e, payload: { id: string }) => await livePhotoService.getStillCandidates(payload))
  ipcMain.handle('plugin:livePhoto:pickStill', async (_e, payload) => await livePhotoService.pickStill(payload))
  ipcMain.handle('plugin:livePhoto:regenerateStills', async (_e, payload) => await livePhotoService.regenerateStills(payload))
  ipcMain.handle('plugin:livePhoto:pauseAutoFlow', async (_e, payload: { id: string }) => await livePhotoService.pauseAutoFlow(payload))
  ipcMain.handle(
    'plugin:livePhoto:resumeAutoFlow',
    async (_e, payload: { id: string; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      await livePhotoService.resumeAutoFlow(payload),
  )
  ipcMain.handle('plugin:livePhoto:continueWithVideo', async (_e, payload: { id: string; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
    await livePhotoService.continueWithVideo(payload),
  )
}
