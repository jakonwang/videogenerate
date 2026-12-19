'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useRef } from 'react'
import type { LucideIcon } from 'lucide-react'
import { CheckCircle2, CircleAlert, CreditCard, Download, Info, KeyRound, KeySquare, LayoutGrid, LoaderCircle, LogOut, MonitorSmartphone, ReceiptText, ShieldCheck } from 'lucide-react'

import { BrandMark } from '@/components/site/site-shell'
import { ThemeToggle } from '@/components/theme/theme-toggle'
import { useCloudUser } from '@/lib/cloud-user'
import { cn } from '@/lib/utils'

const NAV: ReadonlyArray<{ href: string; label: string; icon: LucideIcon }> = [
  { href: '/account', label: '概览', icon: LayoutGrid },
  { href: '/account/buy', label: '购买续费', icon: CreditCard },
  { href: '/account/redeem', label: '兑换码', icon: KeyRound },
  { href: '/account/devices', label: '我的设备', icon: MonitorSmartphone },
  { href: '/account/api-keys', label: 'API Key', icon: KeySquare },
  { href: '/account/orders', label: '订单记录', icon: ReceiptText },
  { href: '/account/security', label: '账号安全', icon: ShieldCheck },
]

export function AccountShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const { me, status, load, logout } = useCloudUser()

  useEffect(() => {
    void load().then((result) => {
      if (!result) router.replace(`/login?next=${encodeURIComponent(pathname || '/account')}`)
    })
  }, [load, pathname, router])

  // 手机上导航是横向滑动的：把当前项滑到看得见的位置
  const navRef = useRef<HTMLElement>(null)
  const ready = status === 'ready' && Boolean(me)
  useEffect(() => {
    const nav = navRef.current
    const item = nav?.querySelector<HTMLElement>('.is-active')
    if (nav && item) nav.scrollLeft += item.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - item.offsetWidth) / 2
  }, [pathname, ready])

  const isActive = (href: string) => (href === '/account' ? pathname === '/account' : pathname?.startsWith(href))

  if (status !== 'ready' || !me) {
    return (
      <div className="site vg-scope flex items-center justify-center text-[var(--km-muted)]">
        <LoaderCircle className="h-5 w-5 animate-spin" />
      </div>
    )
  }

  const name = me.user.displayName || me.user.account

  return (
    <div className="site vg-scope">
      <header className="site-topbar">
        <div className="site-wrap site-topbar__row gap-3">
          <Link href="/" className="site-brand">
            <BrandMark size={28} />
            KLIPMILL
          </Link>
          <span className="border-l border-[var(--km-border)] pl-3 text-[13px] text-[var(--km-muted)] max-sm:hidden">用户中心</span>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <Link href="/download" className="vg-btn max-sm:hidden">
              <Download className="h-4 w-4" /> 下载客户端
            </Link>
            <button type="button" onClick={() => void logout().then(() => router.replace('/login'))} className="vg-btn vg-btn--ghost">
              <LogOut className="h-4 w-4" /> 退出
            </button>
          </div>
        </div>
      </header>

      <div className="site-wrap grid gap-6 py-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:py-8">
        <aside className="grid min-w-0 content-start gap-4">
          <div className="flex min-w-0 items-center gap-3 px-2 max-lg:hidden">
            <span className="vg-avatar">{name.slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold" title={name}>{name}</div>
              <div className="truncate text-xs text-[var(--km-muted)]">{name !== me.user.account ? me.user.account : (me.entitlement.planName ?? '未开通会员')}</div>
            </div>
          </div>
          <nav ref={navRef} className="site-nav -mx-4 overflow-x-auto px-4 lg:mx-0 lg:grid lg:px-0">
            {NAV.map(({ href, label, icon: Icon }) => (
              <Link key={href} href={href} className={cn('site-nav__item', isActive(href) && 'is-active')}>
                <Icon /> {label}
              </Link>
            ))}
          </nav>
        </aside>
        <main className="min-w-0">{children}</main>
      </div>
    </div>
  )
}

export function AccountPageTitle({ title, desc, actions }: { title: string; desc?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end [.grid>&]:mb-0 justify-between gap-3">
      <div className="grid max-w-[720px] gap-1">
        <h1 className="text-[length:var(--km-size-page)] font-bold leading-[var(--km-line-page)]">{title}</h1>
        {desc ? <p className="text-[13px] leading-5 text-[var(--km-muted)]">{desc}</p> : null}
      </div>
      {actions}
    </div>
  )
}

export function AccountCard({ title, children, className, actions }: { title?: string; children: React.ReactNode; className?: string; actions?: React.ReactNode }) {
  return (
    <section className={cn('vg-card', className)}>
      {title || actions ? (
        <div className="vg-card__head">
          {title ? <h2 className="vg-card__title">{title}</h2> : <span />}
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  )
}

const NOTICE_STYLE = {
  success: { className: 'vg-notice--accent', icon: CheckCircle2 },
  danger: { className: 'vg-notice--danger', icon: CircleAlert },
  info: { className: '', icon: Info },
} as const

export function Notice({ tone, children }: { tone: 'success' | 'danger' | 'info'; children: React.ReactNode }) {
  const { className, icon: Icon } = NOTICE_STYLE[tone]
  return (
    <div className={cn('vg-notice mb-4', className)} role={tone === 'danger' ? 'alert' : 'status'}>
      <Icon className="h-4 w-4" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
