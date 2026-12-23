import { i18n } from '@/i18n'
import type { PublishCheckBlock, PublishCheckReason } from '../../../shared/publishCheck'
import { isLocalizeLanguage, LOCALIZE_LANGUAGES } from '../../../shared/localize'
import { ownPublishError, publishErrorDetail, resolvePublishError, type PublishErrorInfo, type PublishErrorLike } from '../../../shared/publishErrors'

const pt = (key: string, params: Record<string, unknown> = {}): string =>
  (i18n.global.t as (key: string, named: Record<string, unknown>) => string)(`publishErr.${key}`, params)

/** 一个失败代码在当前语言里怎么说 */
export const publishIssueText = (info: PublishErrorInfo): string => pt(info.code, info.params)

/** 失败原因 + 下一步怎么做；平台给的、认不出的原因显示原话 */
export function publishErrorLine(error?: PublishErrorLike | null): string {
  if (!error) return ''
  const info = resolvePublishError(error)
  if (info) return publishIssueText(info)
  return error.message ? pt('other', { text: error.message }) : pt('unknown')
}

/** 查问题用的一行：平台原话、代码、请求编号 */
export function publishErrorRaw(error?: (PublishErrorLike & { requestId?: string; request_id?: string }) | null): string {
  if (!error) return ''
  const requestId = error.request_id || error.requestId
  return [resolvePublishError(error) ? publishErrorDetail(error) : '', error.reason, error.stage, requestId ? `request_id: ${requestId}` : ''].filter(Boolean).join(' · ')
}

/** 主进程弹出来的报错：去掉前缀，软件自己写的句子换成当前语言，其余照原样 */
export function publishMessageText(error: unknown): string {
  const text = String((error as Error)?.message ?? error ?? '').replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  const info = ownPublishError(text)
  return info ? publishIssueText(info) : text
}

/** 提交前发现缺的东西，连成一句 */
export const publishNeedText = (need: 'video' | 'account' | 'product' | 'title'): string => pt(`need_${need}`)
export const joinPublishNeeds = (needs: Iterable<string>): string => [...needs].join(pt('sep'))

/** 外语版的语言名，跟随软件当前语言（中文界面用软件自己的短名） */
export function localizeLanguageName(code: string): string {
  const locale = i18n.global.locale.value
  if (locale === 'zh-CN' && isLocalizeLanguage(code)) return LOCALIZE_LANGUAGES[code].label
  return new Intl.DisplayNames([locale], { type: 'language' }).of(code) || code
}
/** 几种语言连成一串，分隔符也跟随当前语言 */
export const localizeLanguageNames = (codes: Iterable<string>): string => [...codes].map(localizeLanguageName).join(pt('sep'))

/** 外语版叫什么、做到哪一步：「越南语版 · 生成失败」 */
export function localizeVersionText(info: { language: string; status: string; stage?: string; noSpeech?: boolean }): string {
  const language = localizeLanguageName(info.language)
  const step = info.status === 'pending' ? 'ver_pending'
    : info.status === 'failed' ? 'ver_failed'
    : info.status === 'rendering' ? `stage_${info.stage || 'working'}`
    : info.noSpeech ? 'ver_no_speech' : ''
  return [pt('version', { language }), step && pt(step)].filter(Boolean).join(' · ')
}

/** 提交前检查的弹窗文案 */
export const publishGuardText = (key: string, params: Record<string, unknown> = {}): string => pt(`guard_${key}`, params)
const guardDay = (at?: number, time = false) => (at ? new Intl.DateTimeFormat(i18n.global.locale.value, { month: 'short', day: 'numeric', ...(time ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const } : {}) }).format(at) : '-')
/** 同一个文件发过了：哪天、哪个号 */
export const publishGuardBlockText = (block: PublishCheckBlock, title: string): string =>
  publishGuardText(block.key, { title, name: block.name || publishGuardText('other'), date: guardDay(block.at, block.key === 'later') })
/** 为什么要你决定 */
export const publishGuardReasonText = (reason: PublishCheckReason): string =>
  [publishGuardText(reason.key, { name: reason.name || publishGuardText('other'), date: guardDay(reason.at, reason.key === 'file_planned'), until: guardDay(reason.until) }), i18n.global.locale.value === 'zh-CN' ? reason.text : ''].filter(Boolean).join('')
