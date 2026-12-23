import type { BrowserWindow, WebContents } from 'electron'
import { touchHiddenPage } from '../../lib/hiddenPages'

// 「读用户自己登录的网页」类货源（飞瓜、蝉妈妈）共用的小工具

export const USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${(process.versions.chrome || '132.0.0.0').split('.')[0]}.0.0.0 Safari/537.36`

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * 在页面里执行一段脚本，最多等 5 秒。
 * 不用 webContents.executeJavaScript：页面还在加载时它会一直等到加载完，入口站、镜像站都有一直不结束的请求，会卡死。
 */
export async function evaluate<T>(contents: WebContents, code: string, timeoutMs = 5000): Promise<T | undefined> {
  if (contents.isDestroyed()) return undefined
  touchHiddenPage(contents)
  try {
    const frame = contents.mainFrame
    return (await Promise.race([frame.executeJavaScript(code, true), sleep(timeoutMs).then(() => { throw new Error('页面脚本超时') })])) as T
  } catch (error) {
    if (process.env.KLIPMILL_FEIGUA_DEBUG || process.env.KLIPMILL_CHANMAMA_DEBUG) console.log('[page]', String(error).slice(0, 160))
    return undefined
  }
}

export async function load(window: BrowserWindow, url: string) {
  // 页面有长连接时 loadURL 迟迟不结束：等到页面结构出来（dom-ready）就往下走，最多 20 秒
  const contents = window.webContents
  const domReady = new Promise<void>((resolve) => contents.once('dom-ready', () => resolve()))
  await Promise.race([window.loadURL(url).catch(() => undefined), domReady, sleep(20_000)])
}
