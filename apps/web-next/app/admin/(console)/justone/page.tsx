'use client'

import { useEffect, useState } from 'react'
import { Database, Gauge, KeyRound, ListOrdered, Plus, Trash2, Users, Wallet, Zap } from 'lucide-react'

import { JUSTONE_DEFAULT_ENDPOINTS, justonePoints, justoneYuan, type JustoneEndpoint, type JustoneSettings } from '@shared/justone'
import { AdminError, AdminField, AdminLoading, AdminNotice, AdminPage, AdminPageHeader, AdminPanel, AdminStat, AdminTable, AdminTag, formatDateTime, useAdminData } from '@/components/admin/admin-ui'
import { Button, Input, Switch } from '@/components/admin/controls'
import { adminClient } from '@/lib/admin-client'

type Form = JustoneSettings & { hasToken: boolean }

export default function AdminJustonePage() {
  const settings = useAdminData(() => adminClient.admin.getJustone(), [])
  const [days, setDays] = useState(30)
  const stats = useAdminData(() => adminClient.admin.justoneStats(days), [days])
  const [form, setForm] = useState<Form | null>(null)
  const [token, setToken] = useState('')
  const [notice, setNotice] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (settings.data && !form) setForm(settings.data)
  }, [settings.data, form])

  const save = async (event?: React.FormEvent) => {
    event?.preventDefault()
    if (!form) return
    setBusy(true)
    setNotice(null)
    try {
      const next = await adminClient.admin.saveJustone({ ...form, token: token.trim() || form.token })
      setForm(next)
      settings.setData(next)
      setToken('')
      setNotice({ tone: 'success', text: '已保存' })
    } catch (error) {
      setNotice({ tone: 'danger', text: (error as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const setEndpoint = (index: number, patch: Partial<JustoneEndpoint>) => form && setForm({ ...form, endpoints: form.endpoints.map((item, i) => (i === index ? { ...item, ...patch } : item)) })
  const addMissingDefaults = () => {
    if (!form) return
    const missing = JUSTONE_DEFAULT_ENDPOINTS.filter((item) => !form.endpoints.some((entry) => entry.path === item.path))
    setForm({ ...form, endpoints: [...form.endpoints, ...missing.map((item) => ({ ...item }))] })
  }

  const total = stats.data?.total
  const maxDay = Math.max(1, ...(stats.data?.byDay.map((d) => d.fen) ?? [0]))

  return (
    <AdminPage>
      <AdminPageHeader
        icon={Database}
        title="电商数据接口"
        description="1688、抖音电商、TikTok Shop 等平台的商品数据（JustOneAPI）。令牌只在服务器；每次调用按单价记账，相同请求在缓存时间内全员复用不再花钱。"
      />
      {notice ? <AdminNotice tone={notice.tone}>{notice.text}</AdminNotice> : null}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        <AdminStat icon={Wallet} label={`近 ${days} 天花费（成本）`} value={total ? justoneYuan(total.fen) : '—'} hint={total ? `${total.calls - total.cached - total.failed} 次付费调用` : undefined} />
        <AdminStat icon={Zap} tone="violet" label="缓存省下" value={total ? justoneYuan(total.savedFen) : '—'} hint={total ? `命中 ${total.cached} 次` : undefined} />
        <AdminStat icon={Gauge} tone="amber" label="向用户扣点" value={total ? `${total.points} 点` : '—'} hint="超管 / 不限账号不扣点" />
        <AdminStat icon={ListOrdered} tone="red" label="失败（不收费）" value={total ? total.failed : '—'} />
      </div>

      {settings.error ? <AdminError message={settings.error} onRetry={() => void settings.reload()} /> : null}
      {settings.loading && !form ? <AdminLoading /> : null}

      {form ? (
        <AdminPanel icon={KeyRound} title="令牌与扣点" subtitle="令牌在 JustOneAPI 控制台「API 令牌」里复制">
          <form onSubmit={save} className="grid gap-3">
            <div className="admin-form-grid">
              <AdminField label="API 令牌" hint={form.hasToken ? `已配置：${form.token}，留空保持不变` : '还没有配置，配置前用户无法读取平台数据'}>
                <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={form.hasToken ? '留空不修改' : '粘贴令牌'} />
              </AdminField>
              <AdminField label="成本 ¥1 扣多少点" hint="含加价；0 = 不扣点只记账">
                <Input type="number" min="0" step="any" value={String(form.pointsPerYuan)} onChange={(e) => setForm({ ...form, pointsPerYuan: Math.max(0, Number(e.target.value) || 0) })} />
              </AdminField>
              <AdminField label="每个账号每天最多花（元）" hint="按成本算，缓存命中不算；0 = 不限">
                <Input type="number" min="0" step="any" value={String(form.dailyLimitYuan)} onChange={(e) => setForm({ ...form, dailyLimitYuan: Math.max(0, Number(e.target.value) || 0) })} />
              </AdminField>
              <AdminField label="开关">
                <Switch checked={form.enabled} onChange={(enabled) => setForm({ ...form, enabled })} label={form.enabled ? '已开启' : '已关闭'} />
              </AdminField>
            </div>
            <div className="admin-form-actions">
              <Button type="submit" disabled={busy}>保存</Button>
            </div>
          </form>
        </AdminPanel>
      ) : null}

      {form ? (
        <AdminPanel
          flush
          icon={ListOrdered}
          title="接口单价（白名单）"
          subtitle="只有列在这里、开启的接口才会转发。单价照 JustOneAPI 控制台「定价」页填"
          actions={
            <>
              <Button size="sm" variant="secondary" onClick={addMissingDefaults}><Plus size={14} /> 补全默认接口</Button>
              <Button size="sm" variant="secondary" onClick={() => setForm({ ...form, endpoints: [...form.endpoints, { path: '/api/', label: '', fen: 10, cacheHours: 24, method: 'GET', enabled: true }] })}><Plus size={14} /> 添加接口</Button>
              <Button size="sm" disabled={busy} onClick={() => void save()}>保存单价</Button>
            </>
          }
        >
          <AdminTable head={['开启', '接口', '名称', '方法', { label: '单价（元）', align: 'right' }, { label: '扣点', align: 'right' }, { label: '缓存（小时）', align: 'right' }, '']}>
            {form.endpoints.map((item, index) => (
              <tr key={index}>
                <td><Switch checked={item.enabled} onChange={(enabled) => setEndpoint(index, { enabled })} /></td>
                <td><Input className="admin-mono" value={item.path} onChange={(e) => setEndpoint(index, { path: e.target.value })} /></td>
                <td><Input value={item.label} onChange={(e) => setEndpoint(index, { label: e.target.value })} /></td>
                <td>
                  <select className="vg-select" value={item.method} onChange={(e) => setEndpoint(index, { method: e.target.value === 'POST' ? 'POST' : 'GET' })}>
                    <option>GET</option>
                    <option>POST</option>
                  </select>
                </td>
                <td className="num"><Input type="number" min="0" step="any" style={{ width: 90 }} value={String(item.fen / 100)} onChange={(e) => setEndpoint(index, { fen: Math.round((Number(e.target.value) || 0) * 10000) / 100 })} /></td>
                <td className="num">{justonePoints(item.fen, form.pointsPerYuan)}</td>
                <td className="num"><Input type="number" min="0" step="1" style={{ width: 80 }} value={String(item.cacheHours)} onChange={(e) => setEndpoint(index, { cacheHours: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></td>
                <td><Button size="sm" variant="ghost" title="删除" onClick={() => setForm({ ...form, endpoints: form.endpoints.filter((_, i) => i !== index) })}><Trash2 size={14} /></Button></td>
              </tr>
            ))}
          </AdminTable>
        </AdminPanel>
      ) : null}

      <AdminPanel
        flush
        icon={Wallet}
        title="花费统计"
        actions={
          <select className="vg-select" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[1, 7, 30, 90].map((d) => (
              <option key={d} value={d}>{d === 1 ? '今天' : `近 ${d} 天`}</option>
            ))}
          </select>
        }
      >
        {stats.error ? <AdminError message={stats.error} onRetry={() => void stats.reload()} /> : null}
        {stats.data?.byDay.length ? (
          <div className="flex h-28 items-end gap-1 px-4 pb-3 pt-2">
            {stats.data.byDay.map((d) => (
              <div key={d.day} className="flex-1 rounded-t bg-[var(--theme-accent)] opacity-80" style={{ height: `${Math.max(3, (d.fen / maxDay) * 100)}%` }} title={`${d.day} · ${justoneYuan(d.fen)} · ${d.calls} 次（缓存 ${d.cached}）`} />
            ))}
          </div>
        ) : null}
        <AdminTable head={['接口', { label: '花费', align: 'right' }, { label: '调用', align: 'right' }, { label: '缓存命中', align: 'right' }, { label: '失败', align: 'right' }]} empty={!stats.data?.byEndpoint.length} emptyText="还没有调用">
          {stats.data?.byEndpoint.map((row) => (
            <tr key={row.path}>
              <td>{row.label}<div className="admin-mono text-[11px] text-[var(--theme-text-muted)]">{row.path}</div></td>
              <td className="num">{justoneYuan(row.fen)}</td>
              <td className="num">{row.calls}</td>
              <td className="num">{row.cached}</td>
              <td className="num">{row.failed}</td>
            </tr>
          ))}
        </AdminTable>
      </AdminPanel>

      <AdminPanel flush icon={Users} title="按账号">
        <AdminTable head={['账号', { label: '花费', align: 'right' }, { label: '扣点', align: 'right' }, { label: '调用', align: 'right' }]} empty={!stats.data?.byUser.length}>
          {stats.data?.byUser.map((row) => (
            <tr key={row.userId}>
              <td>{row.account || row.userId}</td>
              <td className="num">{justoneYuan(row.fen)}</td>
              <td className="num">{row.points}</td>
              <td className="num">{row.calls}</td>
            </tr>
          ))}
        </AdminTable>
      </AdminPanel>

      <AdminPanel flush icon={ListOrdered} title="最近 100 次调用">
        <AdminTable head={['时间', '账号', '接口', '功能', { label: '花费', align: 'right' }, { label: '扣点', align: 'right' }, '结果']} empty={!stats.data?.recent.length}>
          {stats.data?.recent.map((row) => (
            <tr key={row.id}>
              <td>{formatDateTime(row.createdAt)}</td>
              <td>{row.account || row.userId}</td>
              <td className="admin-mono">{row.path}</td>
              <td>{row.feature || '—'}</td>
              <td className="num">{justoneYuan(row.fen)}</td>
              <td className="num">{row.points}</td>
              <td>{row.code !== 0 ? <AdminTag tone="danger">{row.message || `错误 ${row.code}`}</AdminTag> : row.cached ? <AdminTag tone="info">缓存</AdminTag> : <AdminTag tone="success">成功</AdminTag>}</td>
            </tr>
          ))}
        </AdminTable>
      </AdminPanel>
    </AdminPage>
  )
}
