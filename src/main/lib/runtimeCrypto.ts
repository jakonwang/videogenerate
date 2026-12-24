import type { SafeStorage } from 'electron'

function resolveSafeStorage(): SafeStorage | null {
  if (typeof require !== 'function') return null
  try {
    const electron = require('electron') as typeof import('electron')
    return electron?.safeStorage ?? null
  } catch {
    return null
  }
}

export function isRuntimeEncryptionAvailable() {
  try {
    return Boolean(resolveSafeStorage()?.isEncryptionAvailable())
  } catch {
    return false
  }
}

export function encryptRuntimeString(value: string) {
  const storage = resolveSafeStorage()
  if (!storage || !storage.isEncryptionAvailable()) {
    return null
  }
  return storage.encryptString(value).toString('base64')
}

let warnedUndecryptable = false

/** 解不开（别的电脑上加密的、内容坏了）返回 null，当没填过 */
export function decryptRuntimeString(value: string) {
  const storage = resolveSafeStorage()
  if (!storage || !storage.isEncryptionAvailable()) {
    return null
  }
  try {
    return storage.decryptString(Buffer.from(value, 'base64'))
  } catch {
    if (!warnedUndecryptable) console.warn('[runtime-crypto] 有加密内容在这台电脑上解不开，要重新登录或重新填写')
    warnedUndecryptable = true
    return null
  }
}
