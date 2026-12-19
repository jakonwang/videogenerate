import { Capacitor } from '@capacitor/core'
import { StatusBar, Style } from '@capacitor/status-bar'

/** App themes shared with the desktop (themes.css: html[data-app-theme=…]). Stored per browser. */
export type AppTheme = 'dark-teal' | 'light-teal' | 'light-blue' | 'light-violet' | 'light-orange' | 'mono'
export const APP_THEMES: Array<{ key: AppTheme; label: string }> = [
  { key: 'dark-teal', label: '暗色青绿' },
  { key: 'light-teal', label: '绿白工作台' },
  { key: 'light-blue', label: '简约蓝' },
  { key: 'light-violet', label: '典雅紫' },
  { key: 'light-orange', label: '活力橙' },
  { key: 'mono', label: '黑白简洁' },
]
/** 浅色几套共用 light-teal 的页面样式，只换主色（和电脑端 stores/appSettings.ts 的 applyTheme 一致） */
const LIGHT_ACCENTS: Partial<Record<AppTheme, string>> = { 'light-teal': 'teal', 'light-blue': 'blue', 'light-violet': 'violet', 'light-orange': 'orange' }
const KEY = 'tiktokcut:app-theme'

export function currentTheme(): AppTheme {
  try {
    const value = localStorage.getItem(KEY)
    if (APP_THEMES.some((item) => item.key === value)) return value as AppTheme
  } catch {
    // storage unavailable
  }
  return 'dark-teal'
}

export function applyTheme(theme: AppTheme = currentTheme()) {
  const root = document.documentElement.dataset
  const accent = LIGHT_ACCENTS[theme]
  root.appTheme = accent ? 'light-teal' : theme
  if (accent) root.appAccent = accent
  else delete root.appAccent
  if (theme === 'dark-teal') delete root.appFlat
  else root.appFlat = ''
  // 手机状态栏的时间、电量：深色主题用浅色字，浅色主题用深色字
  if (Capacitor.isNativePlatform()) void StatusBar.setStyle({ style: theme === 'dark-teal' ? Style.Dark : Style.Light }).catch(() => undefined)
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // ignore
  }
}
