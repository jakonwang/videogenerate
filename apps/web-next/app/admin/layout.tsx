import type { Metadata } from 'next'

// 与电脑端同一套设计规范：主题变量 → 组件（.vg-*）→ 规范变量（--km-*）→ 规范组件（.km-*），顺序和电脑端一致
import '../../../../src/renderer/src/design-system/themes.css'
import '../../../../src/renderer/src/design-system/ui-kit.css'
import '../../../../src/renderer/src/design-system/km-tokens.css'
import '../../../../src/renderer/src/design-system/km-components.css'
import './admin-theme.css'

import { AdminThemeRoot } from '@/components/admin/admin-theme'

export const metadata: Metadata = {
  title: 'KLIPMILL 管理后台',
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminThemeRoot>{children}</AdminThemeRoot>
}
