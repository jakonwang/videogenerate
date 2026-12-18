import { defineStore } from 'pinia'
import type { AppLocale } from '../../../shared/locale'
import { APP_LOCALES, APP_LOCALE_LABELS } from '../../../shared/locale'
import { APP_SETTINGS_STORAGE_KEY, getInitialAppLocale, persistAppLocale } from '@/lib/appLocaleStorage'
import { i18n, loadLocaleWithFallbacks } from '@/i18n'

export type AppTheme = 'dark-teal' | 'light-teal' | 'light-blue' | 'light-violet' | 'light-orange' | 'mono'

const LIGHT_ACCENTS: Partial<Record<AppTheme, string>> = {
  'light-teal': 'teal',
  'light-blue': 'blue',
  'light-violet': 'violet',
  'light-orange': 'orange',
}
const THEMES = new Set<string>(['dark-teal', 'light-teal', 'light-blue', 'light-violet', 'light-orange', 'mono'])

const THEME_STORAGE_KEY = 'videogenerate.ui.theme'
const ACCESS_KEY_STORAGE_KEY = 'videogenerate.access.key'

function getInitialTheme(): AppTheme {
  let storedTheme = ''
  try {
    const settings = JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY) || '{}') as { theme?: string }
    storedTheme = String(settings.theme || '')
  } catch {
    storedTheme = ''
  }
  const value = String(storedTheme || localStorage.getItem(THEME_STORAGE_KEY) || '').trim()
  if (THEMES.has(value)) return value as AppTheme
  return 'dark-teal'
}

function getInitialAccessKey() {
  return String(localStorage.getItem(ACCESS_KEY_STORAGE_KEY) || '')
}

export const useAppSettingsStore = defineStore('appSettings', {
  state: (): { locale: AppLocale; theme: AppTheme; accessKey: string } => ({
    locale: getInitialAppLocale(),
    theme: getInitialTheme(),
    accessKey: getInitialAccessKey(),
  }),
  getters: {
    localeOptions(): { value: AppLocale; label: string }[] {
      return APP_LOCALES.map((value) => ({ value, label: APP_LOCALE_LABELS[value] }))
    },
  },
  actions: {
    applyTheme() {
      // 浅色几套共用 light-teal 的页面样式，只换主色（data-app-accent）；
      // 浅色和黑白都走"白卡片 + 一种主色"的平整样式（data-app-flat，见 theme-flat.css）。
      const root = document.documentElement.dataset
      const accent = LIGHT_ACCENTS[this.theme]
      root.appTheme = accent ? 'light-teal' : this.theme
      if (accent) root.appAccent = accent
      else delete root.appAccent
      if (this.theme === 'dark-teal') delete root.appFlat
      else root.appFlat = ''
    },
    setTheme(theme: AppTheme) {
      this.theme = theme
      localStorage.setItem(THEME_STORAGE_KEY, theme)
      let current: Record<string, unknown> = {}
      try {
        current = JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY) || '{}') as Record<string, unknown>
      } catch {
        current = {}
      }
      localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({ ...current, theme }))
      this.applyTheme()
    },
    saveAccessKey(value: string) {
      this.accessKey = String(value || '').trim()
      if (this.accessKey) localStorage.setItem(ACCESS_KEY_STORAGE_KEY, this.accessKey)
      else localStorage.removeItem(ACCESS_KEY_STORAGE_KEY)
    },
    async setLocale(loc: AppLocale) {
      if (this.locale === loc) {
        await this.syncLocaleToMain()
        return
      }
      await loadLocaleWithFallbacks(loc)
      this.locale = loc
      persistAppLocale(loc)
      i18n.global.locale.value = loc
      await this.syncLocaleToMain()
    },
    async syncLocaleToMain() {
      try {
        await window.api.setUiLocale(this.locale)
      } catch {
        // preload 未就绪时忽略
      }
    },
  },
})
