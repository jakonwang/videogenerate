import { app, type IpcMain } from 'electron'
import type { ChatApprovalSettings } from '../../shared/chatApproval'
import { createFeishuChannel } from '../modules/chat-approval/channels/feishu'
import { createChatApprovalService } from '../modules/chat-approval/service'
import { autoPublishOn, collectNotices, createSources } from '../modules/chat-approval/sources'
import { contentHubService } from '../modules/content-hub/service'

/** 手机审核。不进网页转接的白名单：绑定、密钥只能在这台电脑上动 */
export async function registerChatApprovalIpc(ipcMain: IpcMain) {
  const service = createChatApprovalService({
    createChannel: createFeishuChannel,
    sources: createSources(),
    collectNotices,
    autoPublishOn,
    onChange: (listener) => contentHubService.subscribe(listener),
  })
  ipcMain.handle('chatApproval:status', () => service.status())
  ipcMain.handle('chatApproval:saveSettings', (_e, patch: Partial<ChatApprovalSettings>) => service.saveSettings(patch ?? {}))
  ipcMain.handle('chatApproval:connect', (_e, input: { appId: string; secret?: string }) => service.connect(input))
  ipcMain.handle('chatApproval:startPairing', () => service.startPairing())
  ipcMain.handle('chatApproval:sendTest', () => service.sendTest())
  ipcMain.handle('chatApproval:disconnect', () => service.disconnect())
  app.on('will-quit', () => void service.stop())
  await service.init()
}
