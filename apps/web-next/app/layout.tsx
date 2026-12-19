import type { Metadata } from 'next'

import './globals.css'
// 与电脑端同一套设计规范：主题变量 → 组件（.vg-*）→ 规范变量（--km-*）→ 规范组件（.km-*），顺序和电脑端一致
import '../../../src/renderer/src/design-system/themes.css'
import '../../../src/renderer/src/design-system/ui-kit.css'
import '../../../src/renderer/src/design-system/km-tokens.css'
import '../../../src/renderer/src/design-system/km-components.css'

import { ThemeProvider } from '@/components/theme/theme-provider'
import { ConfirmHost } from '@/components/ui-confirm'
import { QueryProvider } from '@/providers/query-provider'

export const metadata: Metadata = {
  title: 'KLIPMILL',
  description: 'KLIPMILL：出海工厂的 AI 带货视频系统，选品、出片、发布、投放、复盘一站完成。',
}

/** 首屏就按保存的主题显示，避免浅色用户先闪一下深色（后台有自己的主题开关） */
const THEME_BOOT = `try{var a=location.pathname.indexOf('/admin')===0;if(localStorage.getItem(a?'tiktokcut.admin.theme':'videogen.web.theme')==='light')document.documentElement.dataset.appTheme='light-teal'}catch(e){}`

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" data-app-theme="dark-teal" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>
        <QueryProvider>
          <ThemeProvider>
            {children}
            <ConfirmHost />
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  )
}
