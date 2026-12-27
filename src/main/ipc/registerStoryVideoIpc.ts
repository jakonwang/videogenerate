import type { IpcMain } from 'electron'
import type { StoryCreateInput, StoryLineEdit } from '../../shared/storyVideo'
import { storyVideoService } from '../modules/story-video/service'

/** 剧情创意：想点子 → 看分镜 → 拍视频 → 看成片 */
export function registerStoryVideoIpc(ipcMain: Pick<IpcMain, 'handle'>) {
  ipcMain.handle('storyVideo:list', () => storyVideoService.list())
  ipcMain.handle('storyVideo:defaultLanguage', () => storyVideoService.defaultLanguage())
  ipcMain.handle('storyVideo:create', (_event, input: StoryCreateInput) => storyVideoService.create(input))
  ipcMain.handle('storyVideo:moreIdeas', (_event, id: string) => storyVideoService.moreIdeas(id))
  ipcMain.handle('storyVideo:choose', (_event, id: string, ideaId: string) => storyVideoService.choose(id, ideaId))
  ipcMain.handle('storyVideo:backToIdeas', (_event, id: string) => storyVideoService.backToIdeas(id))
  ipcMain.handle('storyVideo:saveLines', (_event, id: string, edits: StoryLineEdit[]) => storyVideoService.saveLines(id, edits))
  ipcMain.handle('storyVideo:redrawShot', (_event, id: string, shotId: string, note?: string) => storyVideoService.redrawShot(id, shotId, note))
  ipcMain.handle('storyVideo:redrawCast', (_event, id: string, castId: string, note?: string) => storyVideoService.redrawCast(id, castId, note))
  ipcMain.handle('storyVideo:shoot', (_event, id: string) => storyVideoService.shoot(id))
  ipcMain.handle('storyVideo:reshoot', (_event, id: string, shotId: string) => storyVideoService.reshoot(id, shotId))
  ipcMain.handle('storyVideo:approve', (_event, id: string) => storyVideoService.approve(id))
  ipcMain.handle('storyVideo:stop', (_event, id: string) => storyVideoService.stop(id))
  ipcMain.handle('storyVideo:retry', (_event, id: string) => storyVideoService.retry(id))
  ipcMain.handle('storyVideo:remove', (_event, id: string) => storyVideoService.remove(id))
  ipcMain.handle('storyVideo:costs', () => storyVideoService.costs())
}
