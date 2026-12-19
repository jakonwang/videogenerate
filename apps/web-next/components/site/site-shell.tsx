'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Download, Menu, UserRound, X } from 'lucide-react'

import { ThemeToggle } from '@/components/theme/theme-toggle'
import { useCloudUser } from '@/lib/cloud-user'
import { cn } from '@/lib/utils'

const NAV = [
  { href: '/', label: '首页' },
  { href: '/#features', label: '功能' },
  { href: '/pricing', label: '价格' },
  { href: '/download', label: '下载' },
]

export function BrandMark({ size = 36 }: { size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- tiny static logo, no optimisation needed
    <img src="/brand-logo.png" alt="KLIPMILL" width={size} height={size} className="shrink-0 select-none" style={{ width: size, height: size }} draggable={false} />
  )
}

export function SiteShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const { me, status, load } = useCloudUser()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => setOpen(false), [pathname])

  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname?.startsWith(href.replace('/#features', '/__none')))

  const accountButton =
    status === 'ready' && me ? (
      <Link href="/account" className="vg-btn">
        <UserRound className="h-4 w-4" /> 用户中心
      </Link>
    ) : (
      <Link href="/login" className="vg-btn vg-btn--ghost">
        登录
      </Link>
    )

  return (
    <div className="site vg-scope">
      <header className="site-topbar">
        <div className="site-wrap site-topbar__row">
          <Link href="/" className="site-brand">
            <BrandMark size={28} />
            KLIPMILL
          </Link>

          <nav className="site-nav max-md:hidden">
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} className={cn('site-nav__item', isActive(item.href) && 'is-active')}>
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2 max-md:hidden">
            <ThemeToggle />
            {accountButton}
            {/* 页面里的下载 / 购买才是主按钮，顶栏用描边，避免同屏两个实心按钮 */}
            <Link href="/download" className="vg-btn">
              <Download className="h-4 w-4" /> 下载客户端
            </Link>
          </div>

          <div className="ml-auto flex items-center gap-1 md:hidden">
            <ThemeToggle />
            <button type="button" className="vg-icon-btn" aria-label={open ? '关闭菜单' : '打开菜单'} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {open ? (
          <div className="site-wrap border-t border-[var(--km-line)] pb-4 md:hidden">
            <nav className="grid gap-1 py-2">
              {NAV.map((item) => (
                <Link key={item.href} href={item.href} className={cn('site-nav__item h-11', isActive(item.href) && 'is-active')}>
                  {item.label}
                </Link>
              ))}
              <Link href={me ? '/account' : '/login'} className="site-nav__item h-11">
                <UserRound /> {me ? '用户中心' : '登录 / 注册'}
              </Link>
            </nav>
            <Link href="/download" className="vg-btn vg-btn--lg vg-btn--block">
              <Download className="h-4 w-4" /> 下载客户端
            </Link>
          </div>
        ) : null}
      </header>

      <main>{children}</main>

      <footer className="border-t border-[var(--km-border)]">
        <div className="site-wrap site-muted flex flex-wrap items-center justify-between gap-4 py-8">
          <div className="flex items-center gap-2.5">
            <BrandMark size={24} />
            <span>© {new Date().getFullYear()} KLIPMILL · AI 短视频批量生产</span>
          </div>
          <div className="flex flex-wrap gap-5">
            <Link href="/pricing" className="hover:text-[var(--km-text)]">价格</Link>
            <Link href="/download" className="hover:text-[var(--km-text)]">下载</Link>
            <Link href="/account" className="hover:text-[var(--km-text)]">用户中心</Link>
          </div>
        </div>
      </footer>
    </div>
  )
}

/** 区块标题 */
export function SectionHeading({ eyebrow, title, desc, center, level = 2 }: { eyebrow?: string; title: string; desc?: string; center?: boolean; level?: 1 | 2 }) {
  const Title = level === 1 ? 'h1' : 'h2'
  return (
    <div className={cn('grid gap-3', center && 'mx-auto max-w-[640px] text-center')}>
      {eyebrow ? <span className="text-[13px] font-semibold text-[var(--km-brand-text)]">{eyebrow}</span> : null}
      <Title className="site-h2">{title}</Title>
      {desc ? <p className="site-lead">{desc}</p> : null}
    </div>
  )
}
