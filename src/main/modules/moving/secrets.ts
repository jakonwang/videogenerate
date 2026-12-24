/** 包会放在移动硬盘上，明文存着的密钥、登录凭证不带走；到新电脑重新登录 / 重新填 */
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isMissing, openSqlite } from './packageFiles'

const SECRET_FIELD = /(?:api|access|secret|private|app)_?key$|secret|token|password|passwd|webhook/i

/** 像密钥的文字字段清空，其他设置原样留着 */
function blankSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(blankSecrets)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, typeof item === 'string' && SECRET_FIELD.test(key) ? '' : blankSecrets(item)]))
}

function cleanCloneSettings(value: any) {
  const { encryptedCredentials: _secret, ...rest } = value || {}
  return blankSecrets(rest)
}

/** 含明文密钥的 JSON（连同 .bak 等备份） */
const JSON_CLEANERS: Array<[RegExp, (value: any) => unknown]> = [
  [/^db\/clone-settings\.json/i, cleanCloneSettings],
  [/^db\/(?:geelark-publisher|content-hub-settings)\.json/i, blankSecrets],
  [/^db\/web-platform\.json/i, (value) => ({ ...value, sessions: [] })],
]
const SECRET_SQLITE = /^db\/(?:clone-projects|web-platform)\.sqlite/i

export const jsonCleanerFor = (rel: string) => JSON_CLEANERS.find(([pattern]) => pattern.test(rel))?.[1]
export const isSecretSqlite = (rel: string) => SECRET_SQLITE.test(rel)

export function cleanJsonText(text: string, clean: (value: any) => unknown) {
  try {
    return JSON.stringify(clean(JSON.parse(text.replace(/^\uFEFF/, ''))), null, 2)
  } catch {
    // 本来就坏了的读不出内容，也就分不清有没有密钥，留个空的
    return '{}'
  }
}

/** 在本机临时文件夹里去掉密钥、压实，再交出整个库：密钥不会先写到移动硬盘上 */
export async function cleanSqlite(path: string): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'vg-moving-'))
  try {
    const copy = join(dir, 'copy.sqlite')
    await copyFile(path, copy)
    for (const tail of ['-wal', '-journal']) await copyFile(path + tail, copy + tail).catch((error) => { if (!isMissing(error)) throw error })
    const db = openSqlite(copy)
    try {
      const has = (name: string) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
      if (has('clone_settings')) {
        const save = db.prepare('UPDATE clone_settings SET payload = ? WHERE rowid = ?')
        for (const row of db.prepare('SELECT rowid AS id, payload FROM clone_settings').all()) save.run(cleanJsonText(String(row.payload), cleanCloneSettings), row.id)
      }
      if (has('sessions')) db.exec('DELETE FROM sessions')
      // 旧内容还留在空闲页和 WAL 里，要压实才真的没了
      db.exec('VACUUM')
      db.pragma('wal_checkpoint(TRUNCATE)')
    } finally {
      db.close()
    }
    return await readFile(copy)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  }
}
