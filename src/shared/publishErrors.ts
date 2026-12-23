/**
 * 发布失败原因：主进程只记「代码 + 参数」，界面按当前语言显示（文案在 locales/publish-errors）。
 * message 仍是中文原句，给日志、AI 店长用；没有代码的旧记录和平台原话在这里认出来。
 */
import { isPhotoPermissionError } from './photoPost'

export const PUBLISH_ERROR_CODES = [
  'api_key', 'geelark_key', 'account', 'product', 'no_cart_channel', 'title', 'schedule', 'video_missing', 'photo_missing',
  'showcase', 'photo_permission', 'permission', 'link_title', 'network', 'rate_limit', 'maybe_sent', 'interrupted', 'not_posted',
  'upload', 'photo_upload', 'music_busy', 'sending',
  'variant_pending', 'variant_failed', 'localize_pending', 'localize_failed', 'voice_failed', 'rewrite_mismatch', 'video_unreadable',
  'photo_min', 'photo_max', 'photo_title', 'photo_platform', 'photo_one_product', 'photo_each_max', 'photo_each_missing', 'photo_products_max',
  'gee_busy', 'gee_timeout', 'gee_cancelled', 'gee_unsupported', 'gee_language', 'gee_offline', 'gee_proxy', 'gee_failed',
] as const
export type PublishErrorCode = (typeof PUBLISH_ERROR_CODES)[number]
export type PublishErrorParams = Record<string, string | number>
export type PublishErrorInfo = { code: PublishErrorCode; params?: PublishErrorParams }
export type PublishErrorLike = { message?: string; reason?: unknown; stage?: unknown; code?: unknown; params?: PublishErrorParams; detail?: string; resultUnknown?: boolean }

const CODES = new Set<unknown>(PUBLISH_ERROR_CODES)
const isCode = (value: unknown): value is PublishErrorCode => CODES.has(value)

/** 主进程抛错用：中文原句照旧，另带代码和参数 */
export function publishError(code: PublishErrorCode, message: string, params?: PublishErrorParams): Error {
  return Object.assign(new Error(message), { code, ...(params ? { params } : {}) })
}
/** 存进任务时取出代码；系统错误自带的 code（ENOENT 这类）不算 */
export function publishErrorCode(error: any): Partial<PublishErrorInfo> {
  return isCode(error?.code) ? { code: error.code, ...(error.params ? { params: error.params } : {}) } : {}
}

/** GeeLark 任务失败码 */
const GEELARK_CODES: Record<string, PublishErrorCode> = {
  20002: 'gee_busy', 20003: 'gee_timeout', 20005: 'gee_cancelled', 20006: 'gee_cancelled', 20007: 'gee_unsupported', 20008: 'gee_language', 20100: 'gee_offline', 20101: 'gee_proxy',
}

/** 软件自己写的句子：整句认得，括号里的数字就是参数 n */
const OWN: Array<[RegExp, PublishErrorCode]> = [
  [/^Creatok API key is not configured$/i, 'api_key'],
  [/还没有连接 GeeLark/, 'geelark_key'],
  [/^(没选发布账号|TikTok account is not selected|不是 GeeLark 云手机账号|请至少选一个发布账号)$/, 'account'],
  [/^(还没关联商品|TikTok Shop product is not selected|TikTok Shop product title is required)$/, 'product'],
  [/^这个号是带货授权，不挂车的视频发不了/, 'no_cart_channel'],
  [/^Video title is required$/, 'title'],
  [/定时发布时间/, 'schedule'],
  [/^Video (source )?is not available/, 'video_missing'],
  [/^第 (\d+) 张图找不到了/, 'photo_missing'],
  [/橱窗里没有这款商品/, 'showcase'],
  [/没有开通 TikTok 的「图文挂商品」权限/, 'photo_permission'],
  [/^商品链接文字被 TikTok 判为/, 'link_title'],
  [/^正在提交时软件关了/, 'interrupted'],
  [/^平台收下了，但没发出去/, 'not_posted'],
  [/^(CreatOK 没有返回任务编号|CreatOK submit returned no job_id|GeeLark 没有返回任务 ID)/, 'maybe_sent'],
  [/^第 (\d+) 张图上传后没有拿到/, 'photo_upload'],
  [/^(CreatOK asset upload did not return|GeeLark：文件上传失败)/, 'upload'],
  [/^TikTok 音乐库这会儿查不了/, 'music_busy'],
  [/^这条正在交给平台/, 'sending'],
  [/变体(视频)?还在生成/, 'variant_pending'],
  [/^变体视频生成失败/, 'variant_failed'],
  [/外语版还在生成/, 'localize_pending'],
  [/^外语版生成失败/, 'localize_failed'],
  [/^配音(失败|返回了空文件)/, 'voice_failed'],
  [/^AI 改写的句子数和原片对不上/, 'rewrite_mismatch'],
  [/^读不到视频尺寸或时长/, 'video_unreadable'],
  [/^图文至少要 (\d+) 张图/, 'photo_min'],
  [/^图文最多 (\d+) 张图/, 'photo_max'],
  [/^还没写标题$/, 'photo_title'],
  [/^图文只能发到 TikTok 账号/, 'photo_platform'],
  [/^云手机发图文只能挂 1 个商品/, 'photo_one_product'],
  [/^一图一商品最多 (\d+) 张图/, 'photo_each_max'],
  [/^还有 (\d+) 张图没选商品/, 'photo_each_missing'],
  [/^一条图文最多挂 (\d+) 个商品/, 'photo_products_max'],
  [/^云手机发布失败$/, 'gee_failed'],
]
/** 平台和系统的原话：按意思认 */
const PLATFORM: Array<[RegExp, PublishErrorCode]> = [
  [/added to Showcase can be published/i, 'showcase'],
  [/offensive language/i, 'link_title'],
  [/permission|not eligible/i, 'permission'],
  [/api key is not configured/i, 'api_key'],
  [/timeout|timed out|ECONN|ENOTFOUND|network|fetch failed|connection (was )?(reset|refused|closed|aborted)/i, 'network'],
  [/rate limit|too many/i, 'rate_limit'],
  [/account is not selected|connection/i, 'account'],
  [/product is not selected|product title is required/i, 'product'],
  [/schedule/i, 'schedule'],
  [/not available/i, 'video_missing'],
]
const match = (rules: Array<[RegExp, PublishErrorCode]>, text: string): PublishErrorInfo | null => {
  for (const [pattern, code] of rules) {
    const hit = pattern.exec(text)
    if (hit) return { code, ...(/^\d+$/.test(hit[1] || '') ? { params: { n: Number(hit[1]) } } : {}) }
  }
  return null
}

/** 只认软件自己写的句子：用在弹出的报错上，已经翻译好的和平台原话不动 */
export const ownPublishError = (message?: string) => match(OWN, String(message || '').trim())

/** 一条失败记录是什么原因；认不出返回 null，界面显示原话 */
export function resolvePublishError(error?: PublishErrorLike | null): PublishErrorInfo | null {
  if (!error) return null
  if (isCode(error.code)) return { code: error.code, ...(error.params ? { params: error.params } : {}) }
  const text = String(error.message || '').trim()
  const phone = error.stage === 'geelark' ? GEELARK_CODES[String(error.reason ?? '')] : undefined
  if (phone) return { code: phone }
  if (isPhotoPermissionError(error)) return { code: 'photo_permission' }
  const found = ownPublishError(text) || match(PLATFORM, text)
  // 说不准发出去没有的，不能劝人再发一次
  if (error.resultUnknown && (!found || found.code === 'network')) return { code: 'maybe_sent' }
  return found
}

const HAN = /\p{Script=Han}/u
/** 平台原话：给人查问题用，不带软件自己写的中文 */
export function publishErrorDetail(error?: PublishErrorLike | null): string {
  if (!error) return ''
  if (error.detail) return error.detail
  const text = String(error.message || '').trim()
  if (!HAN.test(text)) return text
  const inner = /（([^（）]+)）[。.]?$/.exec(text)?.[1] || /：([^：]+)$/.exec(text)?.[1] || ''
  return HAN.test(inner) ? '' : inner.trim()
}
