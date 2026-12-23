/** 飞书应用的 App ID / App Secret：Secret 用系统安全存储加密，永远不出主进程 */
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { decryptRuntimeString, encryptRuntimeString, isRuntimeEncryptionAvailable } from '../../lib/runtimeCrypto'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'

type Stored = { appId?: string; secret?: string }
export type SecretCrypto = {
  available(): boolean
  encrypt(value: string): string | null
  decrypt(value: string): string | null
}

const runtimeCrypto: SecretCrypto = {
  available: isRuntimeEncryptionAvailable,
  encrypt: encryptRuntimeString,
  decrypt: decryptRuntimeString,
}
const filePath = () => join(getAppPaths().dbDir, 'chat-approval-app.json')

export function createSecretStore(crypto: SecretCrypto = runtimeCrypto) {
  /** secret 为空 = 没填，或者解不开（换了电脑、文件坏了），都要重新填 */
  async function read(): Promise<{ appId: string; secret: string }> {
    const raw = await readJsonFile<Stored | null>(filePath(), {})
    let secret = ''
    try {
      secret = (raw?.secret && crypto.decrypt(raw.secret)) || ''
    } catch {
      // 密文坏了当没填
    }
    return { appId: String(raw?.appId || ''), secret }
  }

  return {
    read,
    /** secret 留空 = 沿用已经存的 */
    async save(input: { appId: string; secret?: string }): Promise<void> {
      if (!crypto.available()) throw new Error('这台电脑的安全存储不可用，App Secret 没有保存')
      const appId = String(input.appId || '').trim()
      if (!appId) throw new Error('请填写 App ID')
      const secret = String(input.secret || '').trim() || (await read()).secret
      if (!secret) throw new Error('请填写 App Secret')
      const encrypted = crypto.encrypt(secret)
      if (!encrypted) throw new Error('App Secret 加密失败，没有保存')
      await writeJsonFile<Stored>(filePath(), { appId, secret: encrypted })
    },
    async clear(): Promise<void> {
      // 写两遍：第一遍会把旧内容留在 .bak 里，第二遍把它也盖掉
      await writeJsonFile<Stored>(filePath(), {})
      await writeJsonFile<Stored>(filePath(), {})
    },
  }
}

export const appSecretStore = createSecretStore()
