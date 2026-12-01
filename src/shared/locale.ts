export type AppLocale = 'zh-CN' | 'en-US' | 'vi-VN' | 'th-TH' | 'id-ID' | 'ms-MY' | 'ja-JP' | 'ko-KR'

export const APP_LOCALES: AppLocale[] = ['zh-CN', 'en-US', 'vi-VN', 'th-TH', 'id-ID', 'ms-MY', 'ja-JP', 'ko-KR']

/** 语言下拉里显示的名字：用各语言自己的写法 */
export const APP_LOCALE_LABELS: Record<AppLocale, string> = {
  'zh-CN': '简体中文',
  'en-US': 'English',
  'vi-VN': 'Tiếng Việt',
  'th-TH': 'ไทย',
  'id-ID': 'Bahasa Indonesia',
  'ms-MY': 'Bahasa Melayu',
  'ja-JP': '日本語',
  'ko-KR': '한국어',
}

export function isAppLocale(s: string): s is AppLocale {
  return (APP_LOCALES as string[]).includes(s)
}

/** 将系统或存储的语言标记规范为应用支持的 BCP-47 标签 */
export function normalizeAppLocale(raw: string | undefined | null): AppLocale {
  const s = (raw ?? '').trim().replace(/_/g, '-').toLowerCase()
  if (s.startsWith('vi')) return 'vi-VN'
  if (s.startsWith('en')) return 'en-US'
  if (s.startsWith('th')) return 'th-TH'
  if (s.startsWith('id') || s.startsWith('in')) return 'id-ID'
  if (s.startsWith('ms')) return 'ms-MY'
  if (s.startsWith('ja')) return 'ja-JP'
  if (s.startsWith('ko')) return 'ko-KR'
  if (s === 'zh-cn' || s.startsWith('zh')) return 'zh-CN'
  return 'zh-CN'
}
