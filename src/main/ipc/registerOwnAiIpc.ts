import { app, net, shell, type IpcMain } from 'electron'
import { join } from 'node:path'
import type { OwnAiClaudePatch } from '../../shared/ownAi'
import { getAppPaths } from '../lib/paths'
import { createOwnAiService } from '../modules/own-ai/service'

/** 只在内部版加载（见 src/main/index.ts）：客户版安装包里没有这段代码 */
export async function registerOwnAiIpc(ipcMain: IpcMain) {
  const service = createOwnAiService({
    dir: join(getAppPaths().dataDir, 'own-ai'),
    version: app.getVersion(),
    // 走系统代理
    fetch: ((url: string, init?: RequestInit) => net.fetch(url, init)) as typeof fetch,
    openExternal: (url) => shell.openExternal(url),
  })
  ipcMain.handle('ownAi:status', async (_e, refresh?: boolean) => await service.status(refresh === true))
  ipcMain.handle('ownAi:setChatgpt', async (_e, enabled: boolean) => await service.setChatgpt(enabled === true))
  ipcMain.handle('ownAi:logoutChatgpt', async () => await service.logoutChatgpt())
  ipcMain.handle('ownAi:setClaude', async (_e, patch: OwnAiClaudePatch) => await service.setClaude(patch ?? {}))
  app.on('will-quit', () => service.stop())
  await service.init()
}
