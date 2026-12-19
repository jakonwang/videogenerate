import { createApp, h, shallowReactive } from 'vue'
import AskUserHost from '@/ui/components/AskUserHost.vue'

/**
 * 全站统一的确认框、输入框和轻提示，代替 window.confirm / prompt / alert。
 * 注意：Electron 不支持 window.prompt（直接抛错），不要再用。
 * 挂在 body 上、自己管自己，任何页面（含网页版复用的桌面页面）直接调用即可。
 */
export type AskTone = 'info' | 'success' | 'warning' | 'error'
export interface AskOptions {
  title?: string
  /** 确认按钮文字，默认「确定」 */
  ok?: string
  /** 删除、停止等不可恢复或有影响的操作：按钮用危险色，默认焦点在「取消」 */
  danger?: boolean
  /** 输入框允许留空提交（例如留空 = 未分类） */
  allowEmpty?: boolean
}
export interface AskDialog extends AskOptions {
  id: number
  kind: 'confirm' | 'text'
  message: string
  value: string
  resolve: (value: string | null) => void
}
export interface AskToast {
  id: number
  message: string
  tone: AskTone
}

export const askState = shallowReactive<{ dialogs: AskDialog[]; toasts: AskToast[] }>({ dialogs: [], toasts: [] })
let nextId = 1
let mounted = false

function ensureHost() {
  if (mounted) return
  mounted = true
  const el = document.createElement('div')
  document.body.appendChild(el)
  createApp({ render: () => h(AskUserHost) }).mount(el)
}

function open(kind: AskDialog['kind'], message: string, value: string, options: AskOptions) {
  ensureHost()
  return new Promise<string | null>((resolve) => {
    const id = nextId++
    askState.dialogs = [...askState.dialogs, {
      ...options, id, kind, message, value,
      resolve: (result) => {
        askState.dialogs = askState.dialogs.filter((item) => item.id !== id)
        resolve(result)
      },
    }]
  })
}

export async function askConfirm(message: string, options: AskOptions = {}): Promise<boolean> {
  return (await open('confirm', message, '', options)) !== null
}

/** 取消返回 null */
export function askText(message: string, value = '', options: AskOptions = {}): Promise<string | null> {
  return open('text', message, value, options)
}

export function closeToast(id: number) {
  askState.toasts = askState.toasts.filter((item) => item.id !== id)
}

export function notify(message: string, tone: AskTone = 'warning') {
  // 主进程抛出的错误带一段英文前缀，用户不需要看
  const text = String(message || '').replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^Error:\s*/, '').trim()
  if (!text) return
  ensureHost()
  const id = nextId++
  askState.toasts = [...askState.toasts.filter((item) => item.message !== text), { id, message: text, tone }].slice(-3)
  // 出错信息通常较长，多留一会儿
  window.setTimeout(() => closeToast(id), tone === 'error' ? 8000 : 4000)
}
