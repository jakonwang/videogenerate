import { createApp } from 'vue'
import MovingApp from './MovingApp.vue'
import { applyStoredTheme } from './theme'
import { serveUiPrefs } from './uiPrefs'
// 带 ?moving 是为了各打各的：和主界面共用会被拆成单独一份、抢在主界面其它样式前面载入，规范样式就不再排最后
import '../assets/fonts/fonts.css?moving'
import '../design-system/themes.css?moving'
import '../design-system/ui-kit.css?moving'
import '../design-system/km-tokens.css?moving'
import '../design-system/km-components.css?moving'

applyStoredTheme()
// 窗口一载入主进程就可能来要界面偏好，所以先接上再显示
if (window.api.moving) serveUiPrefs(window.api.moving, applyStoredTheme)
createApp(MovingApp).mount('#app')
