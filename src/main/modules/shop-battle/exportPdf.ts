import { BrowserWindow, dialog, shell } from 'electron'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** 页面宽度和报告看板一样：A4 竖版按这个宽度缩放，排版和软件里看到的一致 */
const PAGE_WIDTH = 1240

const safeName = (name: string) => name.replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 80) || '竞店报告'

/**
 * 报告页导出成 PDF：页面把报告（6 个标签页依次排开）连同样式拼成一份 HTML 传过来，
 * 这里在隐藏窗口里打开、等图片加载完，再用 Chromium 自带的打印出 PDF。
 */
export async function exportReportPdf(owner: BrowserWindow | null, input: { html: string; fileName: string }): Promise<{ path: string } | null> {
  const defaultPath = `${safeName(input.fileName)}.pdf`
  const picked = owner
    ? await dialog.showSaveDialog(owner, { defaultPath, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
    : await dialog.showSaveDialog({ defaultPath, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (picked.canceled || !picked.filePath) return null

  const dir = await mkdtemp(join(tmpdir(), 'klipmill-report-'))
  const htmlPath = join(dir, 'report.html')
  await writeFile(htmlPath, input.html, 'utf8')
  const win = new BrowserWindow({
    show: false,
    width: PAGE_WIDTH,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, offscreen: false },
  })
  try {
    await win.loadFile(htmlPath)
    // load 事件之后图片基本都到了；懒加载的图在导出 HTML 里已经去掉 loading=lazy
    await new Promise((resolve) => setTimeout(resolve, 600))
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      margins: { marginType: 'none' },
    })
    await writeFile(picked.filePath, pdf)
    shell.showItemInFolder(picked.filePath)
    return { path: picked.filePath }
  } finally {
    win.destroy()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
