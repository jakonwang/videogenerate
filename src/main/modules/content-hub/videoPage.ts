/** TikTok 视频的公开网页：不登录、不带任何用户信息。看配的音乐、看是谁发的，都读这一页。 */
const AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36'

/** 链接里的账号随便写，平台按编号给出真正的那条 */
export async function fetchVideoPage(videoId: string): Promise<string> {
  const { net } = await import('electron')
  const response = await net.fetch(`https://www.tiktok.com/@tiktok/video/${videoId}`, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(25_000) })
  if (!response.ok) throw new Error(`TikTok ${response.status}`)
  return response.text()
}

export function videoPageItem(html: string): any {
  const raw = html.match(/__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/)?.[1]
  if (!raw) return null
  try {
    return JSON.parse(raw)?.__DEFAULT_SCOPE__?.['webapp.video-detail']?.itemInfo?.itemStruct || null
  } catch {
    return null
  }
}

/** 这一页是谁发的；页面说的不是这条视频就不算 */
export function videoPageAuthor(html: string, videoId: string): { handle: string; nickname?: string } | null {
  const item = videoPageItem(html)
  const handle = String(item?.author?.uniqueId || '').trim().toLowerCase()
  if (!/^[\w.-]{1,40}$/.test(handle) || (item.id && String(item.id) !== videoId)) return null
  return { handle, nickname: String(item.author.nickname || '').trim().slice(0, 80) || undefined }
}
