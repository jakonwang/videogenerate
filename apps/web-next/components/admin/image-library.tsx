'use client'

import { useEffect, useState } from 'react'
import { ImageOff, Images, LoaderCircle, Upload, type LucideIcon } from 'lucide-react'

import { AdminError, AdminField, AdminLoading, AdminPage, AdminPageHeader, AdminPanel, AdminTag, selectClass } from '@/components/admin/admin-ui'
import { askConfirm } from '@/components/ui-confirm'
import { adminClient } from '@/lib/admin-client'
import { cn } from '@/lib/utils'

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export type LibraryItem = { id: string; fileId: string; name: string; tags: string[] }
export type LibraryField = { key: string; label: string; options: readonly string[] }

function LibraryImage({ fileId, name }: { fileId: string; name: string }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let url = ''
    let gone = false
    setFailed(false)
    adminClient.admin
      .downloadFile(fileId)
      .then((blob) => {
        if (gone) return
        url = URL.createObjectURL(blob)
        setSrc(url)
      })
      .catch(() => {
        if (!gone) setFailed(true)
      })
    return () => {
      gone = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [fileId])
  return (
    <div className="admin-lib__img">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src ? <img src={src} alt={name} /> : failed ? <ImageOff size={24} aria-label="图片读取失败" /> : <LoaderCircle size={18} className="vg-spin" />}
    </div>
  )
}

/** 系统图库页（场景库、系统模特共用）：选好标签 → 拖图上传 → 下面看已上架的 */
export function ImageLibraryPage({
  icon,
  title,
  description,
  noun,
  fields,
  uploadHint,
  data,
  onAdd,
  onRemove,
}: {
  icon: LucideIcon
  title: string
  description: string
  /** 场景 / 模特 */
  noun: string
  fields: LibraryField[]
  uploadHint: string
  data: { items: LibraryItem[] | null; loading: boolean; error: string | null | undefined; reload: () => unknown }
  onAdd: (input: { fileId: string; name: string; values: Record<string, string> }) => Promise<unknown>
  onRemove: (id: string) => Promise<unknown>
}) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, f.options[0]])))
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const [over, setOver] = useState(false)
  const [filter, setFilter] = useState('')
  const busy = Boolean(progress)

  async function upload(files: File[]) {
    if (busy || !files.length) return
    const list = files.filter((file) => IMAGE_TYPES.includes(file.type))
    setError(list.length < files.length ? `跳过了 ${files.length - list.length} 个文件：只支持 JPG、PNG、WebP 图片` : '')
    for (const [index, file] of list.entries()) {
      setProgress(`正在上传 ${index + 1} / ${list.length}`)
      try {
        const { fileId } = await adminClient.admin.uploadFile(file, file.type)
        await onAdd({ fileId, name: file.name.replace(/\.[^.]+$/, ''), values })
      } catch (cause) {
        setError(`「${file.name}」上传失败：${(cause as Error).message}${index + 1 < list.length ? `；后面还有 ${list.length - index - 1} 张没传` : ''}`)
        break
      }
    }
    setProgress('')
    void data.reload()
  }

  async function remove(item: LibraryItem) {
    const ok = await askConfirm({ title: `下架${noun}`, body: `下架「${item.name}」后，用户选不到它；已经生成的图不受影响。`, confirmText: '下架', danger: true })
    if (!ok) return
    setError('')
    try {
      await onRemove(item.id)
    } catch (cause) {
      setError((cause as Error).message)
    }
    void data.reload()
  }

  const items = data.items ?? []
  // 筛选用第一个标签（场景分类 / 模特性别）
  const groups = fields[0].options.map((name) => ({ name, count: items.filter((item) => item.tags.includes(name)).length })).filter((g) => g.count)
  const active = groups.some((g) => g.name === filter) ? filter : ''
  const shown = active ? items.filter((item) => item.tags.includes(active)) : items

  return (
    <AdminPage>
      <AdminPageHeader icon={icon} title={title} description={description} />

      <AdminPanel title={`上传${noun}`} icon={Upload}>
        <div className="admin-lib__upload">
          <div className="admin-lib__fields">
            {fields.map((field) => (
              <AdminField key={field.key} label={field.label}>
                <select className={selectClass} value={values[field.key]} disabled={busy} onChange={(e) => setValues({ ...values, [field.key]: e.target.value })}>
                  {field.options.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </AdminField>
            ))}
          </div>
          <label
            className={cn('admin-drop', over && 'is-over', busy && 'is-busy')}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              void upload(Array.from(e.dataTransfer.files))
            }}
          >
            {busy ? <LoaderCircle size={24} className="vg-spin" /> : <Upload size={24} />}
            <b>{progress || '把图片拖到这里，或点击选择'}</b>
            <span>{uploadHint}</span>
            <input
              type="file"
              className="sr-only"
              accept={IMAGE_TYPES.join(',')}
              multiple
              disabled={busy}
              aria-label={`上传${noun}图片`}
              onChange={(e) => {
                const files = Array.from(e.currentTarget.files ?? [])
                e.currentTarget.value = ''
                void upload(files)
              }}
            />
          </label>
        </div>
        {error ? (
          <div className="mt-3">
            <AdminError message={error} />
          </div>
        ) : null}
      </AdminPanel>

      <AdminPanel
        title={`已上架的${noun}`}
        subtitle={data.items ? `${items.length} 个` : undefined}
        icon={Images}
        actions={
          groups.length > 1 ? (
            <div className="vg-seg vg-seg--sm">
              {[{ name: '', count: items.length }, ...groups].map((g) => (
                <button key={g.name || 'all'} type="button" className={cn('vg-seg__btn', active === g.name && 'is-active')} onClick={() => setFilter(g.name)}>
                  {g.name || '全部'} <span className="vg-count">{g.count}</span>
                </button>
              ))}
            </div>
          ) : null
        }
      >
        {data.error ? <AdminError message={data.error} onRetry={() => void data.reload()} /> : null}
        {data.loading && !data.items ? <AdminLoading /> : null}
        {shown.length ? (
          <div className="admin-lib__grid">
            {shown.map((item) => (
              <article key={item.id} className="admin-lib__item">
                <LibraryImage fileId={item.fileId} name={item.name} />
                <div className="admin-lib__meta">
                  <b title={item.name}>{item.name}</b>
                  <div className="admin-lib__foot">
                    <AdminTag>{item.tags.join(' · ')}</AdminTag>
                    <button type="button" className="vg-btn vg-btn--ghost vg-btn--xs" onClick={() => void remove(item)}>
                      下架
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : null}
        {data.items && !items.length ? (
          <div className="vg-empty">
            <span className="vg-empty__icon">
              <Images size={24} />
            </span>
            <h3>还没有系统{noun}</h3>
            <p>在上面选好标签再上传图片，上传后所有用户马上就能选到。</p>
          </div>
        ) : null}
      </AdminPanel>
    </AdminPage>
  )
}
