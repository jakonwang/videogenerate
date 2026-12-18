import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './ui/App.vue'
import { i18n, setupI18n } from './i18n'
import { router } from './router'
import { indexedDbPageDisk, restorePageCache } from './lib/pageCache'
import './assets/fonts/fonts.css'
import './styles.css'
import './design-system/themes.css'
import './design-system/theme-components.css'
import './design-system/ui-kit.css'
import './design-system/clone-workspace.css'
import './design-system/clone-studio.css'
import './design-system/creative-studio.css'
import './design-system/product-materials.css'
import './design-system/publisher.css'
import './design-system/live-photo.css'
import './design-system/live-slicer.css'
import './design-system/unified.css'
import './design-system/unified-modules.css'
import './design-system/dashboard.css'
import './design-system/dash-kit.css'
import './design-system/dialog-bridge.css'
import './design-system/theme-flat.css'
// KLIPMILL 设计规范 1.0：全局变量和公共组件，最后引入，作为唯一来源
import './design-system/km-tokens.css'
import './design-system/km-components.css'

window.addEventListener('error', (event) => {
  console.error('[renderer-error]', {
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
    error: event.error ? String(event.error?.stack || event.error?.message || event.error) : '',
  })
})

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason as any
  console.error('[renderer-unhandledrejection]', {
    message: String(reason?.message || reason || ''),
    stack: String(reason?.stack || ''),
  })
})

router.onError((error) => {
  console.error('[router-error]', String((error as any)?.stack || (error as any)?.message || error))
})

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(i18n)
app.use(router)
// 文案按语言拆包，先加载当前语言再挂载，避免首屏闪出文案 key
// 同时读回上次存的页面内容，重启后也能马上看到；最多等 0.4 秒，不耽误打开
const restored = Promise.race([restorePageCache(indexedDbPageDisk()), new Promise((resolve) => setTimeout(resolve, 400))])
void Promise.allSettled([setupI18n(), restored]).then(() => app.mount('#app'))

