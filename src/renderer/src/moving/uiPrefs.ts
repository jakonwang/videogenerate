import type { MovingApi } from '../../../shared/moving'

/** 登录、密钥类的键不带走 */
const SECRET_KEY = /token|secret|password|cookie|access.?key|api.?key|license|auth/i

/** 设置项的值多是 JSON，里面也可能夹着密钥（旧版软件设置），逐层去掉 */
function dropSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropSecrets)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET_KEY.test(key)).map(([key, item]) => [key, dropSecrets(item)]))
}

function cleanValue(raw: string) {
  if (!/^\s*[[{]/.test(raw)) return raw
  try {
    return JSON.stringify(dropSecrets(JSON.parse(raw)))
  } catch {
    return raw
  }
}

export function readUiPrefs(storage: Storage = localStorage): Record<string, string> {
  const prefs: Record<string, string> = {}
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i)
    if (key && !SECRET_KEY.test(key)) prefs[key] = cleanValue(storage.getItem(key) ?? '')
  }
  return prefs
}

/** 写回去的也回一声，主进程等到了才往下走 */
export function serveUiPrefs(api: MovingApi, onWritten: () => void) {
  api.onUiPrefs(({ id, write }) => {
    if (write) {
      for (const [key, value] of Object.entries(write)) {
        try { localStorage.setItem(key, value) } catch { /* 存不下就算了，不影响搬家 */ }
      }
      onWritten()
    }
    void api.sendUiPrefs({ id, prefs: write ? {} : readUiPrefs() }).catch(() => undefined)
  })
}
