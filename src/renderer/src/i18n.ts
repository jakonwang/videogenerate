import { createI18n } from 'vue-i18n'
import type { AppLocale } from '../../shared/locale'
import { getInitialAppLocale } from './lib/appLocaleStorage'

/**
 * 三种语言的文案合计约 1.5 MB：每种语言单独打包，启动时只加载当前语言和中文兜底，
 * 切换语言时再加载（setLocale 会先 await loadLocaleMessages）。
 */
const FALLBACK_LOCALE: AppLocale = 'zh-CN'

const loaders: Record<AppLocale, () => Promise<{ default: Record<string, unknown> }>> = {
  'zh-CN': () => import('./locales/bundles/zh-CN'),
  'en-US': () => import('./locales/bundles/en-US'),
  'vi-VN': () => import('./locales/bundles/vi-VN'),
}

export const i18n = createI18n({
  legacy: false,
  locale: getInitialAppLocale(),
  fallbackLocale: FALLBACK_LOCALE,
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

/** 挂载前调用：当前语言 + 中文兜底 */
export async function setupI18n() {
  const initial = getInitialAppLocale()
  await Promise.all([loadLocaleMessages(initial), loadLocaleMessages(FALLBACK_LOCALE)])
}
