import { constants } from 'node:fs'
import { copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { decryptRuntimeString, encryptRuntimeString, isRuntimeEncryptionAvailable } from '../../lib/runtimeCrypto'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { getAppPaths } from '../../lib/paths'
import type { GmvMaxOAuthSecrets } from './types'

type StoredAuth = { connectionId: string; encryptedPayload: string; updatedAt: number }
type AuthDb = { entries: StoredAuth[] }
type AuthRuntime = {
  encryptionAvailable: () => boolean
  read: (connectionId: string) => Promise<GmvMaxOAuthSecrets>
  write: (connectionId: string, secrets: GmvMaxOAuthSecrets) => Promise<void>
  remove: (connectionId: string) => Promise<void>
}

let runtime: AuthRuntime | null = null

export function configureGmvMaxAuthRuntime(value: AuthRuntime | null) {
  runtime = value
}

function authPath() {
  return join(getAppPaths().dbDir, 'tiktok-gmv-max-auth.json')
}

async function readDb() {
  return await readJsonFile<AuthDb>(authPath(), { entries: [] })
}

/**
 * 以前每次连接都把平台全部接口说明（每份约 1.6MB）塞进登录组件自己的 discoveryState，没有任何地方读它，
 * 文件涨到 8MB，每次更新令牌都要整份重写。存和取都去掉它，登录组件自己写的内容原样保留。
 */
export function slimGmvMaxSecrets(secrets: GmvMaxOAuthSecrets): GmvMaxOAuthSecrets {
  if (!secrets.discoveryState || !('toolSchemas' in secrets.discoveryState)) return secrets
  const { toolSchemas: _schemas, capabilities: _capabilities, discoveredAt: _at, ...own } = secrets.discoveryState
  const { discoveryState: _state, ...rest } = secrets
  return Object.keys(own).length ? { ...rest, discoveryState: own } : rest
}

/** 读、改、写排成一队：两条连接同时换令牌，各自读到旧文件再写回，会把对方的新令牌盖掉 */
let queue: Promise<unknown> = Promise.resolve()
function inOrder<T>(task: () => Promise<T>): Promise<T> {
  const current = queue.then(task, task)
  queue = current.catch(() => undefined)
  return current
}

const hasSchemas = (secrets: GmvMaxOAuthSecrets) => slimGmvMaxSecrets(secrets) !== secrets

/** 旧文件每次启动后瘦身一次。先留一份原件；解不开的（别的电脑加密的）原样不动 */
let slimmed = false
async function slimOnce(db: AuthDb) {
  if (slimmed) return
  slimmed = true
  if (!isRuntimeEncryptionAvailable()) return
  try {
    let changed = false
    const entries = db.entries.map((entry) => {
      const plain = decryptRuntimeString(entry.encryptedPayload)
      if (!plain) return entry
      const secrets = JSON.parse(plain) as GmvMaxOAuthSecrets
      if (!hasSchemas(secrets)) return entry
      const encryptedPayload = encryptRuntimeString(JSON.stringify(slimGmvMaxSecrets(secrets)))
      if (!encryptedPayload) return entry
      changed = true
      return { ...entry, encryptedPayload }
    })
    if (!changed) return
    await copyFile(authPath(), `${authPath()}.before-slim.bak`, constants.COPYFILE_EXCL).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error
    })
    await writeJsonFile(authPath(), { ...db, entries })
    db.entries = entries
  } catch (error) {
    // 瘦身不成不影响登录，下次启动再试
    console.warn('[gmv-max] 授权文件瘦身失败', (error as Error)?.message || error)
  }
}

export const resetGmvMaxAuthSlimForTest = () => void (slimmed = false)

export const gmvMaxAuthStore = {
  encryptionAvailable: () => runtime?.encryptionAvailable() ?? isRuntimeEncryptionAvailable(),

  async read(connectionId: string): Promise<GmvMaxOAuthSecrets> {
    if (runtime) return await runtime.read(connectionId)
    return await inOrder(async () => {
      const db = await readDb()
      await slimOnce(db)
      const entry = db.entries.find((item) => item.connectionId === connectionId)
      if (!entry) return {}
      const decrypted = decryptRuntimeString(entry.encryptedPayload)
      if (!decrypted) throw new Error('Secure GMV MAX credentials cannot be decrypted on this device.')
      return slimGmvMaxSecrets(JSON.parse(decrypted) as GmvMaxOAuthSecrets)
    })
  },

  async write(connectionId: string, secrets: GmvMaxOAuthSecrets) {
    if (runtime) return await runtime.write(connectionId, secrets)
    if (!isRuntimeEncryptionAvailable()) throw new Error('Secure credential storage is unavailable on this device.')
    const encryptedPayload = encryptRuntimeString(JSON.stringify(slimGmvMaxSecrets(secrets)))
    if (!encryptedPayload) throw new Error('Secure credential storage is unavailable on this device.')
    await inOrder(async () => {
      const db = await readDb()
      const next: StoredAuth = { connectionId, encryptedPayload, updatedAt: Date.now() }
      const index = db.entries.findIndex((item) => item.connectionId === connectionId)
      if (index >= 0) db.entries[index] = next
      else db.entries.push(next)
      await writeJsonFile(authPath(), db)
    })
  },

  async remove(connectionId: string) {
    if (runtime) return await runtime.remove(connectionId)
    await inOrder(async () => {
      const db = await readDb()
      db.entries = db.entries.filter((item) => item.connectionId !== connectionId)
      await writeJsonFile(authPath(), db)
    })
  },
}
