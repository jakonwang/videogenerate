import { parseCookieEditorJson, type ElectronCookieDetails } from '../tiktok-creator-hub/cookies'

/** 没写有效期的 Cookie 关掉软件就没了：给它 30 天，登录能留住（网站那边过期了照样要重新登录） */
const KEEP_SECONDS = 30 * 86_400

/** 粘贴的内容 → 可以写进窗口的 Cookie。支持 Cookie-Editor / EditThisCookie 导出的 JSON，也认「a=1; b=2」这种整串 */
export function parseChanmamaCookies(input: string, host = 'chanmama.com', now = Date.now()): ElectronCookieDetails[] {
  const text = String(input || '').trim().replace(/^cookie:\s*/i, '')
  if (!text) throw new Error('请粘贴 Cookie')
  const keep = (cookie: ElectronCookieDetails) => ({ ...cookie, expirationDate: cookie.expirationDate || Math.floor(now / 1000) + KEEP_SECONDS })
  if (!/^[[{]/.test(text)) {
    const pairs = text.split(/;\s*/).map((part) => /^([^=\s]+)=(.*)$/.exec(part.trim())).filter((pair): pair is RegExpExecArray => Boolean(pair))
    if (!pairs.length) throw new Error('认不出 Cookie 内容，请粘贴 Cookie-Editor 导出的 JSON')
    return pairs.map(([, name, value]) => keep({ url: `https://www.${host}/`, domain: `.${host}`, path: '/', name, value, secure: true }))
  }
  try {
    return parseCookieEditorJson(text, now, [host]).cookies.map(keep)
  } catch (error) {
    if (error instanceof Error && /EMPTY/.test(error.message)) throw new Error('里面没有蝉妈妈的 Cookie（或者都过期了），请在登录好的蝉妈妈页面重新导出')
    throw new Error('认不出 Cookie 内容，请粘贴 Cookie-Editor 导出的 JSON')
  }
}
