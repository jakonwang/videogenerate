import { BrowserWindow, type IpcMain } from 'electron'
import { onPageQueue } from '../lib/hiddenPages'
import { cancelPageAsk } from '../lib/pageAsk'

/** 用户点的事在排队等后台网页：告诉界面前面还有几件，点取消马上生效 */
export function registerHiddenPagesIpc(ipcMain: IpcMain) {
  onPageQueue((state) => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('hiddenPages:queue', state)
  })
  ipcMain.handle('hiddenPages:cancel', (_event, key: string) => cancelPageAsk(String(key || '')))
}
