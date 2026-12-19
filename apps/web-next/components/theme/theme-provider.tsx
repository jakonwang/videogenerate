'use client'

import { usePathname } from 'next/navigation'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'

type ThemeMode = 'dark' | 'light'

type ThemeContextValue = {
  theme: ThemeMode
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
}

const STORAGE_KEY = 'videogen.web.theme'

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>('dark')

  const inAdmin = (usePathname() ?? '').startsWith('/admin')

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === 'light') setThemeState('light')
    } catch {
      // 读取失败时保持默认深色
    }
  }, [])

  // 规范变量按 html 上的主题名取值（和电脑端一样）；后台有自己的主题开关，由 AdminThemeRoot 设置
  useEffect(() => {
    if (!inAdmin) document.documentElement.dataset.appTheme = theme === 'light' ? 'light-teal' : 'dark-teal'
  }, [theme, inAdmin])

  const setTheme = (nextTheme: ThemeMode) => {
    setThemeState(nextTheme)
    try {
      window.localStorage.setItem(STORAGE_KEY, nextTheme)
    } catch {
      // 只影响记住选择
    }
  }

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme,
      toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark'),
    }),
    [theme],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useThemeMode() {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useThemeMode must be used within ThemeProvider')
  }
  return context
}
