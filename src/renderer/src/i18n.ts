import { createI18n } from 'vue-i18n'
import type { AppLocale } from '../../shared/locale'
import { getInitialAppLocale } from './lib/appLocaleStorage'

/**
 * 每种语言单独打包，启动时只加载当前语言和它的兜底语言，切换语言时再加载（setLocale 会先 await loadLocaleMessages）。
 * 兜底：中文、英文、越南语沿用中文兜底；后加的语言没翻到的条目先用英文，再用中文。
 */
const FALLBACK_LOCALE: AppLocale = 'zh-CN'
const FALLBACK_CHAIN: Partial<Record<AppLocale, AppLocale[]>> = {
  'th-TH': ['en-US', 'zh-CN'],
  'id-ID': ['en-US', 'zh-CN'],
  'ms-MY': ['en-US', 'zh-CN'],
  'ja-JP': ['en-US', 'zh-CN'],
  'ko-KR': ['en-US', 'zh-CN'],
}

export function fallbackLocalesFor(locale: AppLocale): AppLocale[] {
  return FALLBACK_CHAIN[locale] ?? [FALLBACK_LOCALE]
}

const loaders: Record<AppLocale, () => Promise<{ default: Record<string, unknown> }>> = {
  'zh-CN': () => import('./locales/bundles/zh-CN'),
  'en-US': () => import('./locales/bundles/en-US'),
  'vi-VN': () => import('./locales/bundles/vi-VN'),
  'th-TH': () => import('./locales/bundles/th-TH'),
  'id-ID': () => import('./locales/bundles/id-ID'),
  'ms-MY': () => import('./locales/bundles/ms-MY'),
  'ja-JP': () => import('./locales/bundles/ja-JP'),
  'ko-KR': () => import('./locales/bundles/ko-KR'),
}

export const i18n = createI18n({
  legacy: false,
  locale: getInitialAppLocale(),
  fallbackLocale: { ...FALLBACK_CHAIN, default: [FALLBACK_LOCALE] },
  messages: {},
})

const loading = new Map<AppLocale, Promise<void>>()

export function loadLocaleMessages(locale: AppLocale): Promise<void> {
  let task = loading.get(locale)
  if (!task) {
    task = loaders[locale]().then((module) => {
      i18n.global.setLocaleMessage(locale, module.default as any)
    })
    task.catch(() => loading.delete(locale))
    loading.set(locale, task)
  }
  return task
}

/** 加载一种语言和它的兜底语言 */
export function loadLocaleWithFallbacks(locale: AppLocale): Promise<void> {
  return Promise.all([locale, ...fallbackLocalesFor(locale)].map((item) => loadLocaleMessages(item))).then(() => undefined)
}

/** 挂载前调用：当前语言 + 兜底语言 */
export async function setupI18n() {
  await loadLocaleWithFallbacks(getInitialAppLocale())
}
