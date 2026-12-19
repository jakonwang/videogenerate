import type { Metadata } from 'next'

// 设计规范（themes / ui-kit / km-tokens / km-components）在根布局统一引入
import './admin-theme.css'

import { AdminThemeRoot } from '@/components/admin/admin-theme'

export const metadata: Metadata = {
  title: 'KLIPMILL 管理后台',
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <AdminThemeRoot>{children}</AdminThemeRoot>
}
