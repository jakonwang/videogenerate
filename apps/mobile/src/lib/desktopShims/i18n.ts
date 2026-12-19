/**
 * 网页版替身：电脑端的 vue-i18n 实例（src/renderer/src/i18n.ts），只带中文文案。
 * 网页版界面固定中文（lib/desktopI18n），电脑端原版会把中 / 英 / 越三份文案一起打包（约 1 MB），这里只留中文。
 * 直接用电脑端的中文文案包：电脑端新增分组时自动跟上。
 */
import { createI18n } from 'vue-i18n'
import zhCN from '../../../../../src/renderer/src/locales/bundles/zh-CN'

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages: { 'zh-CN': zhCN },
})
