'use client'

import { useCallback, useEffect, useState } from 'react'
import { Copy, KeySquare } from 'lucide-react'

import type { CloudApiKey } from '@shared/cloud/types'
import { AccountCard, AccountPageTitle, Notice } from '@/components/account-center/account-shell'
import { formatDate, userClient } from '@/lib/cloud-user'

/** 服务器对接用的 API Key：给自己的网站后台（如独立站）调图生视频，扣的是本账号的点数 */
export default function ApiKeysPage() {
  const [keys, setKeys] = useState<CloudApiKey[] | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [secret, setSecret] = useState('')
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      setKeys((await userClient.listApiKeys()).keys)
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message })
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const create = async () => {
    setBusy('create')
    setMessage(null)
    setSecret('')
    try {
      const result = await userClient.createApiKey(name.trim() || 'API Key')
      setSecret(result.secret)
      setName('')
      await load()
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message })
    } finally {
      setBusy('')
    }
  }

  const revoke = async (key: CloudApiKey) => {
    if (!window.confirm(`删除「${key.name}」后，用它的网站会立即无法生成。确定删除？`)) return
    setBusy(key.id)
    setMessage(null)
    try {
      await userClient.revokeApiKey(key.id)
      await load()
      setMessage({ tone: 'success', text: `已删除「${key.name}」` })
    } catch (err) {
      setMessage({ tone: 'danger', text: (err as Error).message })
    } finally {
      setBusy('')
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret)
      setMessage({ tone: 'success', text: '已复制' })
    } catch {
      setMessage({ tone: 'danger', text: '复制失败，请手动选中复制' })
    }
  }

  return (
    <div>
      <AccountPageTitle
        title="API Key"
        desc="给自己的网站或服务器调用图生视频用，比如在独立站后台用商品图生成视频。用 Key 生成和在软件里生成一样扣本账号的点数。Key 只能上传图片、生成和下载结果，不能登录、改密码或管理账号。"
      />
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {secret ? (
        <Notice tone="success">
          <div className="grid gap-2">
            <span>新 Key 只显示这一次，请现在复制保存：</span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="break-all rounded-lg bg-[var(--bg-panel-soft)] px-3 py-2 font-mono text-sm">{secret}</code>
              <button type="button" onClick={() => void copy()} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-base)] px-3 text-sm">
                <Copy className="h-4 w-4" /> 复制
              </button>
            </div>
          </div>
        </Notice>
      ) : null}
      <AccountCard>
        <div className="mb-5 flex flex-wrap gap-3">
          <input
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder="用途，例如：Lumee 独立站"
            className="h-10 min-w-0 flex-1 rounded-lg border border-[var(--border-base)] bg-transparent px-3 text-sm"
          />
          <button
            type="button"
            disabled={busy === 'create'}
            onClick={() => void create()}
            className="h-10 rounded-lg bg-[var(--primary)] hover:bg-[var(--primary-hover)] px-5 text-sm font-medium text-white disabled:opacity-50"
          >
            新建 Key
          </button>
        </div>
        {keys === null ? null : keys.length ? (
          <ul className="divide-y divide-[var(--border-base)]">
            {keys.map((key) => (
              <li key={key.id} className="flex flex-wrap items-center gap-4 py-4 first:pt-0 last:pb-0">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--bg-panel-soft)] text-[var(--text-secondary)]">
                  <KeySquare className="h-5 w-5" />
                </span>
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate font-medium">{key.name}</span>
                  <span className="text-sm text-[var(--text-muted)]">
                    {key.prefix}… · 创建于 {formatDate(key.createdAt)} · 最近使用 {key.lastUsedAt ? formatDate(key.lastUsedAt, true) : '从未'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={busy === key.id}
                  onClick={() => void revoke(key)}
                  className="h-9 rounded-lg border border-[var(--border-base)] px-4 text-sm text-[var(--text-secondary)] transition hover:border-[var(--danger)] hover:text-[var(--danger)] disabled:opacity-50"
                >
                  删除
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">还没有 API Key。</p>
        )}
      </AccountCard>
    </div>
  )
}
