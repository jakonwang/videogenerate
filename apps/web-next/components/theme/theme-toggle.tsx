'use client'

import { Moon, Sun } from 'lucide-react'

import { useThemeMode } from '@/components/theme/theme-provider'

export function ThemeToggle() {
  const { theme, toggleTheme } = useThemeMode()
  const label = theme === 'dark' ? '切换到浅色' : '切换到深色'

  return (
    <button type="button" className="vg-icon-btn" onClick={toggleTheme} title={label} aria-label={label}>
      {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
    </button>
  )
}
