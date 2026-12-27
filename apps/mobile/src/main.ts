import { createApp } from 'vue'
import { StatusBar } from '@capacitor/status-bar'
import { Capacitor } from '@capacitor/core'
import './styles/fonts.css'
import '@design/themes.css'
// Desktop UI kit (vg-*): the web shell and desktop-style pages use the same classes as the desktop app.
import '@design/ui-kit.css'
import './styles/mobile.css'
import './styles/wide.css'
import './styles/web-tools.css'
import './styles/web-pages.css'
import './styles/web-clone.css'
import '@design/unified.css'
import '@design/unified-modules.css'
import '@design/dashboard.css'
import '@design/dash-kit.css'
import '@design/dialog-bridge.css'
import '@design/theme-flat.css'
// KLIPMILL 设计规范 1.0：和电脑端 main.ts 同样的顺序，最后引入，作为颜色 / 尺寸的唯一来源。电脑端新增全局样式时这里也要加
import '@design/km-tokens.css'
import '@design/km-components.css'
import './styles/phone.css'
import App from './App.vue'
import { router } from './router'
import { installChunkReload } from './lib/chunkReload'
import { initSession, refreshAccount, session } from './lib/session'
import { requestSync } from './lib/sync'
import { refreshResearch } from './lib/research'
import { startPolling } from './lib/generate'
import './lib/livePhoto'
import { startToolPolling } from './lib/videoTools'
import { installFileDrop } from './lib/fileDrop'
import { applyTheme } from './lib/theme'
import { isWeb } from './lib/platform'
import { installResearchApi } from './lib/researchApi'
import { installDesktopRelayApi } from './lib/desktopRelay'
import { sourcingPickWeb } from './lib/desktopApi/sourcingPick'
import { getPathForFile } from './lib/desktopApi/files'
import { createPinia } from 'pinia'
import { installDesktopMediaRewriter } from './lib/desktopShims/localMedia'
import { installContentHubApi } from './lib/contentHubApi'
import { installDesktopCloudApi } from './lib/desktopCloudApi'

/** Strings the reused desktop pages look up with $t (the web version has no i18n). */
const WEB_I18N: Record<string, string> = { 'ai.pages.productResearch': '选品' }

async function boot() {
  // Same themes as the desktop app (dark-teal by default); the choice is kept per browser.
  applyTheme()
  if (Capacitor.isNativePlatform()) {
    await StatusBar.setOverlaysWebView({ overlay: true }).catch(() => undefined)
  }
  await initSession()
  installFileDrop()
  const app = createApp(App)
  if (isWeb) {
    // 电脑端的选品方案页面在网页上原样复用：window.api 换成走云同步的网页版。
    installResearchApi()
  }
  // 电脑端页面的替身：网页全部用；手机 App 的复刻也是电脑端同一个页面（在服务器复刻引擎上跑），一样要装。
  // App 自己的页面不读 window.api，装上不影响它们。
  {
    installDesktopRelayApi()
    // 按爆款挑货源：电脑端页面原样复用，在服务器引擎上跑（选图、导入选品方案等网页部分见 desktopApi/sourcingPick）
    if (isWeb) {
      const api = (window as unknown as { api: Record<string, unknown> }).api
      api.sourcingPick = sourcingPickWeb
      // 拖入爆款图：先给临时路径，保存画像 / 提取标签时再上传
      api.getPathForFile ??= getPathForFile
    }
    // 工作台 / 审核收件箱 / 经营数据 / 账号与会员：电脑端页面原样复用，数据来自网页同步
    installContentHubApi()
    // 电脑端复刻页面用 pinia 的 store
    app.use(createPinia())
    // 电脑端页面里直接写的 vg:// 本地文件地址，换成经云端的链接
    installDesktopMediaRewriter()
    installDesktopCloudApi()
    app.config.globalProperties.$t = (key: string) => WEB_I18N[key] ?? key
  }
  installChunkReload(app, router)
  app.use(router).mount('#app')
  void requestSync()
  // 选品：恢复配对连接，取走后台采集到的商品
  void refreshResearch().catch(() => undefined)
  // 成员的权限店主随时会改：回到前台、每 5 分钟问一次
  setInterval(() => { if (session.team?.access && document.visibilityState === 'visible') void refreshAccount() }, 300_000)
  // 回到前台时同步一次，拿到电脑端的最新改动
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (session.team?.access) void refreshAccount()
    void requestSync()
    void refreshResearch().catch(() => undefined)
    // 查一下云端生成任务有没有完成
    startPolling()
    startToolPolling()
  })
}

void boot()
