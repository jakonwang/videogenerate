import { BrowserWindow, dialog, type IpcMain, type SaveDialogOptions } from 'electron'
import { writeFile } from 'node:fs/promises'

/** 花费账本里要动手的：填单价、倍率、补算、对账、导出。只在电脑上，网页和手机只能看 */
export function registerSpendIpc(ipcMain: Pick<IpcMain, 'handle'>) {
  const prices = async () => (await import('../modules/clone/spendPrices')).spendPrices
  ipcMain.handle('contentHub:aiManagerSpendPrice', async (_event, input: { platform: string; model: string; unit?: string; yuan: number | null }) => await (await prices()).save(input))
  ipcMain.handle('contentHub:aiManagerSpendRate', async (_event, input: { platform: string; rate: number }) => await (await prices()).setRate(String(input?.platform || ''), Number(input?.rate)))
  ipcMain.handle('contentHub:aiManagerSpendFill', async () => await (await import('../modules/ai-manager/spendLedger')).fillSpend())
  ipcMain.handle('contentHub:aiManagerSpendCheck', async () => await (await import('../modules/clone/spendRecords')).checkSpend())
  ipcMain.handle('contentHub:aiManagerSpendExport', async (event, lang?: string) => {
    const data = await (await import('../modules/ai-manager/spendLedger')).spendSheet(String(lang || ''))
    const name = { en: 'spend', vi: 'chi-phi' }[String(lang)] || '花费账本'
    const options: SaveDialogOptions = { defaultPath: `${name}-${new Date().toISOString().slice(0, 10)}.xlsx`, filters: [{ name: 'Excel', extensions: ['xlsx'] }] }
    const window = BrowserWindow.fromWebContents(event.sender)
    const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
    if (picked.canceled || !picked.filePath) return null
    await writeFile(picked.filePath, data).catch((error) => { throw /^(EBUSY|EPERM|EACCES)$/.test(error?.code) ? new Error('存不进去：这个文件可能正在 Excel 里开着，关掉再试，或者换个名字') : error })
    return { path: picked.filePath }
  })
}
