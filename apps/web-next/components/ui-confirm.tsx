'use client'

import { useEffect, useState } from 'react'
import { X } from 'lucide-react'

type ConfirmOptions = {
  title: string
  body: string
  confirmText: string
  /** 第二种做法（例如「只标记退款」）；不传就只有取消和确认 */
  altText?: string
  /** 删除、停用、解绑这类操作用危险按钮 */
  danger?: boolean
  /** 需要顺手填一句话时（例如退款备注） */
  input?: { label: string; placeholder?: string }
}
type ConfirmResult = { choice: 'confirm' | 'alt'; text: string } | null
type Pending = ConfirmOptions & { resolve: (result: ConfirmResult) => void }

let show: ((pending: Pending) => void) | null = null

/** 弹出规范的确认框（宽 420），代替浏览器自带的 confirm。取消、按 Esc、点空白处都返回 null。 */
export function askConfirm(options: ConfirmOptions): Promise<ConfirmResult> {
  return new Promise((resolve) => (show ? show({ ...options, resolve }) : resolve(null)))
}

/** 放在根布局里，全站共用一个 */
export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null)
  const [text, setText] = useState('')

  useEffect(() => {
    show = (next) => {
      setText('')
      setPending(next)
    }
    return () => {
      show = null
    }
  }, [])

  useEffect(() => {
    if (!pending) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      pending.resolve(null)
      setPending(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pending])

  if (!pending) return null
  const close = (result: ConfirmResult) => {
    pending.resolve(result)
    setPending(null)
  }

  return (
    <div className="vg-scope vg-backdrop" onClick={(event) => event.target === event.currentTarget && close(null)}>
      <section className="vg-dialog vg-dialog--sm" role="alertdialog" aria-modal="true" aria-label={pending.title}>
        <header className="vg-dialog__head">
          <div className="vg-dialog__title">
            <h2>{pending.title}</h2>
          </div>
          <button type="button" className="vg-icon-btn" aria-label="关闭" onClick={() => close(null)}>
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="vg-dialog__body text-sm text-[var(--km-body)]">
          <p>{pending.body}</p>
          {pending.input ? (
            <label className="vg-field">
              <span className="vg-field__label">{pending.input.label}</span>
              <input className="vg-input" autoFocus value={text} placeholder={pending.input.placeholder} onChange={(event) => setText(event.target.value)} />
            </label>
          ) : null}
        </div>
        <footer className="vg-dialog__foot">
          <div className="vg-dialog__foot-actions">
            <button type="button" className="vg-btn" autoFocus={!pending.input} onClick={() => close(null)}>取消</button>
            {pending.altText ? <button type="button" className="vg-btn" onClick={() => close({ choice: 'alt', text: text.trim() })}>{pending.altText}</button> : null}
            <button type="button" className={`vg-btn ${pending.danger ? 'vg-btn--danger' : 'vg-btn--primary'}`} onClick={() => close({ choice: 'confirm', text: text.trim() })}>{pending.confirmText}</button>
          </div>
        </footer>
      </section>
    </div>
  )
}
