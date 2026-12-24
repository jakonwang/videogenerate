import { APP_SETTINGS_STORAGE_KEY } from '@/lib/appLocaleStorage'

/** 跟主界面同一套皮肤（规则同 stores/appSettings.ts 的 applyTheme，小窗口不加载 store） */
export function applyStoredTheme() {
  let theme = ''
  try {
    theme = String(JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY) || '{}').theme || '')
  } catch { /* 读不出来用默认 */ }
  theme ||= localStorage.getItem('videogenerate.ui.theme') || ''
  const accent = /^light-(teal|blue|violet|orange)$/.exec(theme)?.[1]
  const root = document.documentElement.dataset
  root.appTheme = accent ? 'light-teal' : theme === 'mono' ? 'mono' : 'dark-teal'
  if (accent) root.appAccent = accent
  else delete root.appAccent
  if (root.appTheme === 'dark-teal') delete root.appFlat
  else root.appFlat = ''
}
