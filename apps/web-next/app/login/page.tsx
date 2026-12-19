'use client'

import Link from 'next/link'
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { LoaderCircle } from 'lucide-react'

import { BrandMark } from '@/components/site/site-shell'
import { setUserToken, useCloudUser, userClient } from '@/lib/cloud-user'
import { cn } from '@/lib/utils'

function safeNext(raw: string | null) {
  return raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/login') && !raw.startsWith('/admin') ? raw : '/account'
}

function LoginForm() {
  const router = useRouter()
  const params = useSearchParams()
  const next = safeNext(params.get('next'))
  const { load, setMe } = useCloudUser()
  const [mode, setMode] = useState<'login' | 'register'>(params.get('mode') === 'register' ? 'register' : 'login')
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    void load().then((me) => {
      if (me) router.replace(next)
    })
  }, [load, next, router])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (mode === 'register' && password !== confirm) {
      setError('两次输入的密码不一致')
      return
    }
    setSubmitting(true)
    try {
      const result =
        mode === 'login' ? await userClient.login({ account, password, client: 'web' }) : await userClient.register({ account, password })
      setUserToken(result.sessionToken)
      setMe(await userClient.me())
      router.replace(next)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="grid w-full max-w-[400px] gap-6">
      <div className="grid gap-2">
        <h1 className="text-[24px] font-bold leading-8">{mode === 'login' ? '登录' : '注册账号'}</h1>
        <p className="text-sm text-[var(--km-body)]">
          {mode === 'login' ? '与客户端使用同一个账号。' : '注册后可购买会员或使用兑换码，客户端直接用这个账号登录。'}
        </p>
      </div>

      <div className="vg-tabs" role="tablist">
        {(['login', 'register'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => {
              setMode(m)
              setError('')
            }}
            className={cn('vg-tabs__btn', mode === m && 'is-active')}
          >
            {m === 'login' ? '登录' : '注册'}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="grid gap-4">
        <label className="vg-field text-[13px] font-medium text-[var(--km-body)]">
          手机号或邮箱
          <input className="vg-input h-10" value={account} onChange={(e) => setAccount(e.target.value)} autoComplete="username" inputMode="email" required />
        </label>
        <label className="vg-field text-[13px] font-medium text-[var(--km-body)]">
          密码
          <input
            className="vg-input h-10"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={mode === 'register' ? 8 : undefined}
            required
          />
          {mode === 'register' ? <span className="vg-field__hint font-normal">至少 8 位</span> : null}
        </label>
        {mode === 'register' ? (
          <label className="vg-field text-[13px] font-medium text-[var(--km-body)]">
            确认密码
            <input className="vg-input h-10" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
          </label>
        ) : null}
        {error ? <div className="vg-notice vg-notice--danger" role="alert">{error}</div> : null}
        <button
          type="submit"
          disabled={submitting}
          className="vg-btn vg-btn--primary vg-btn--lg vg-btn--block mt-2"
        >
          {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : null}
          {mode === 'login' ? '登录' : '注册并登录'}
        </button>
      </form>

      {mode === 'login' ? <p className="text-sm text-[var(--km-muted)]">忘记密码？请联系客服重置。</p> : null}
    </div>
  )
}

export default function LoginPage() {
  return (
    <div className="site vg-scope grid lg:grid-cols-[1fr_1.1fr]">
      <aside className="relative hidden overflow-hidden border-r border-[var(--km-border)] bg-[var(--km-nav)] p-12 lg:flex lg:flex-col">
        <Link href="/" className="site-brand">
          <BrandMark size={32} />
          KLIPMILL
        </Link>
        <div className="my-auto grid max-w-[440px] gap-5">
          <h2 className="site-h2">一条爆款，批量变成你的带货视频</h2>
          <ul className="grid gap-3 text-[15px] text-[var(--km-body)]">
            <li>· 自动拆脚本、出分镜、合成成片</li>
            <li>· 模型与 Key 统一配置，登录即用</li>
            <li>· 卡密兑换开通，时长可叠加</li>
          </ul>
        </div>
        <p className="text-sm text-[var(--km-muted)]">© {new Date().getFullYear()} KLIPMILL</p>
      </aside>
      <main className="flex flex-col px-4 py-8 sm:px-8">
        <Link href="/" className="site-brand lg:hidden">
          <BrandMark size={28} />
          KLIPMILL
        </Link>
        <div className="flex flex-1 items-center justify-center py-10">
          <Suspense>
            <LoginForm />
          </Suspense>
        </div>
      </main>
    </div>
  )
}
