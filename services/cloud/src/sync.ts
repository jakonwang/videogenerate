import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CloudDb } from './db'
import { transaction } from './db'
import { badRequest, CloudError } from './security'
import type { SyncChange, SyncPullResponse, SyncPushResponse } from '../../../src/shared/cloud/sync'
import { SYNC_COLLECTION_PATTERN, SYNC_MAX_PULL, SYNC_MAX_PUSH, SYNC_MAX_RECORD_BYTES } from '../../../src/shared/cloud/sync'

/**
 * 多端数据同步：桌面端与手机端共用的「记录 + 文件」云存储。
 *
 * - 记录：按 (用户, 集合, id) 存一份 JSON，最后写入者胜（比较客户端 updatedAt）。
 *   每次写入分配该用户内单调递增的 seq，客户端用 since=seq 增量拉取。删除是墓碑（deleted=1），保留以便其他端感知。
 * - 文件：按内容 sha256 去重存放，记录里只引用 fileId。
 */

type RecordRow = { collection: string; id: string; data: string; updated_at: number; deleted: number; seq: number }

const FILE_ID_PATTERN = /^[a-f0-9]{64}$/
// 表格（xlsx / xls / csv）：网页的「按爆款挑货源」上传货源表格，由服务器引擎读取
const ALLOWED_MIME = /^(image\/(png|jpeg|webp|gif)|video\/(mp4|quicktime|webm)|audio\/(mpeg|mp4|wav|x-wav|aac|x-m4a|m4a|ogg)|application\/(json|gzip|vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|vnd\.ms-excel)|text\/(plain|csv))$/

export function createSyncService(deps: { db: CloudDb; dataDir: string; quotaBytes: number; now: () => number }) {
  const { db, now } = deps
  const filesRoot = join(deps.dataDir, 'files')

  function assertCollection(collection: string) {
    if (!SYNC_COLLECTION_PATTERN.test(collection)) throw badRequest(`集合名不合法：${collection}`)
  }

  function toChange(row: RecordRow): SyncChange {
    return {
      collection: row.collection,
      id: row.id,
      updatedAt: row.updated_at,
      deleted: Boolean(row.deleted),
      seq: row.seq,
      data: row.deleted ? null : JSON.parse(row.data),
    }
  }

  function currentSeq(userId: string): number {
    const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM sync_records WHERE user_id = ?').get(userId) as { seq: number }
    return Number(row.seq)
  }

  function pull(userId: string, input: { since?: unknown; collections?: unknown; limit?: unknown }): SyncPullResponse {
    const since = Math.max(0, Math.floor(Number(input.since) || 0))
    const limit = Math.min(SYNC_MAX_PULL, Math.max(1, Math.floor(Number(input.limit) || SYNC_MAX_PULL)))
    const collections = String(input.collections || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    collections.forEach(assertCollection)
    const filter = collections.length ? ` AND collection IN (${collections.map(() => '?').join(',')})` : ''
    const rows = db
      .prepare(`SELECT collection, id, data, updated_at, deleted, seq FROM sync_records WHERE user_id = ? AND seq > ?${filter} ORDER BY seq ASC LIMIT ?`)
      .all(userId, since, ...collections, limit + 1) as RecordRow[]
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const cursor = page.length ? page[page.length - 1].seq : hasMore ? since : Math.max(since, currentSeq(userId))
    return { changes: page.map(toChange), cursor, hasMore }
  }

  function push(userId: string, input: { changes?: unknown }): SyncPushResponse {
    const changes = Array.isArray(input.changes) ? input.changes : []
    if (changes.length > SYNC_MAX_PUSH) throw badRequest(`单次最多提交 ${SYNC_MAX_PUSH} 条`)
    const applied: SyncChange[] = []
    const conflicts: SyncChange[] = []
    transaction(db, () => {
      let seq = currentSeq(userId)
      const select = db.prepare('SELECT collection, id, data, updated_at, deleted, seq FROM sync_records WHERE user_id = ? AND collection = ? AND id = ?')
      const upsert = db.prepare(`
        INSERT INTO sync_records (user_id, collection, id, data, updated_at, deleted, seq, server_updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, collection, id) DO UPDATE SET
          data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted,
          seq = excluded.seq, server_updated_at = excluded.server_updated_at
      `)
      for (const raw of changes as Array<Record<string, unknown>>) {
        const collection = String(raw?.collection || '')
        const id = String(raw?.id || '')
        assertCollection(collection)
        if (!id || id.length > 128) throw badRequest('记录 id 不合法')
        const updatedAt = Math.floor(Number(raw.updatedAt) || 0)
        if (updatedAt <= 0) throw badRequest('缺少 updatedAt')
        const deleted = Boolean(raw.deleted)
        const data = deleted ? 'null' : JSON.stringify(raw.data ?? null)
        if (Buffer.byteLength(data) > SYNC_MAX_RECORD_BYTES) throw badRequest(`记录过大：${collection}/${id}`)

        const existing = select.get(userId, collection, id) as RecordRow | undefined
        // Last write wins; equal timestamps go to the incoming write so a retry is idempotent.
        if (existing && existing.updated_at > updatedAt) {
          conflicts.push(toChange(existing))
          continue
        }
        seq += 1
        upsert.run(userId, collection, id, data, updatedAt, deleted ? 1 : 0, seq, now())
        applied.push({ collection, id, updatedAt, deleted, seq, data: deleted ? null : JSON.parse(data) })
      }
    })
    return { applied, conflicts, cursor: currentSeq(userId) }
  }

  /* ---------------------------------------------------------------- 文件 */

  function userDir(userId: string) {
    return join(filesRoot, userId.replace(/[^a-zA-Z0-9_-]/g, '_'))
  }

  function usedBytes(userId: string): number {
    const row = db.prepare('SELECT COALESCE(SUM(size), 0) AS size FROM sync_files WHERE user_id = ?').get(userId) as { size: number }
    return Number(row.size)
  }

  function uploadFile(userId: string, body: Buffer, mimeHeader: string, options: { skipQuota?: boolean } = {}) {
    const mime = String(mimeHeader || '').split(';')[0].trim().toLowerCase()
    if (!ALLOWED_MIME.test(mime)) throw badRequest(`不支持的文件类型：${mime || '未知'}`)
    if (!body.length) throw badRequest('文件为空')
    const fileId = createHash('sha256').update(body).digest('hex')
    const existing = db.prepare('SELECT size FROM sync_files WHERE user_id = ? AND id = ?').get(userId, fileId) as { size: number } | undefined
    if (existing) return { fileId, size: existing.size, mime }
    if (!options.skipQuota && usedBytes(userId) + body.length > deps.quotaBytes) {
      throw new CloudError('QUOTA_EXCEEDED', '云端存储空间已满，请清理后再试', 413)
    }
    const dir = userDir(userId)
    mkdirSync(dir, { recursive: true })
    const target = join(dir, fileId)
    if (!existsSync(target)) {
      const temp = `${target}.${process.pid}.tmp`
      writeFileSync(temp, body)
      renameSync(temp, target)
    }
    db.prepare('INSERT OR IGNORE INTO sync_files (user_id, id, mime, size, created_at) VALUES (?, ?, ?, ?, ?)').run(userId, fileId, mime, body.length, now())
    return { fileId, size: body.length, mime }
  }

  /** 文件在磁盘上的位置（不读内容，大视频走流式输出） */
  function fileInfo(userId: string, fileId: string): { mime: string; size: number; path: string } {
    if (!FILE_ID_PATTERN.test(fileId)) throw badRequest('文件 id 不合法')
    const row = db.prepare('SELECT mime FROM sync_files WHERE user_id = ? AND id = ?').get(userId, fileId) as { mime: string } | undefined
    if (!row) {
      const scene = db.prepare('SELECT owner_id FROM scene_swap_scenes WHERE file_id = ? AND is_system = 1 LIMIT 1').get(fileId) as { owner_id: string } | undefined
      if (scene && scene.owner_id !== userId) return fileInfo(scene.owner_id, fileId)
    }
    const path = join(userDir(userId), fileId)
    if (!row || !existsSync(path)) throw new CloudError('NOT_FOUND', '文件不存在', 404)
    return { mime: row.mime, size: statSync(path).size, path }
  }

  function readFile(userId: string, fileId: string): { mime: string; size: number; body: Buffer } {
    if (!FILE_ID_PATTERN.test(fileId)) throw badRequest('文件 id 不合法')
    const row = db.prepare('SELECT mime, size FROM sync_files WHERE user_id = ? AND id = ?').get(userId, fileId) as { mime: string; size: number } | undefined
    if (!row) {
      // 系统场景图由管理员上传，所有用户都能读
      const scene = db.prepare('SELECT owner_id FROM scene_swap_scenes WHERE file_id = ? AND is_system = 1 LIMIT 1').get(fileId) as { owner_id: string } | undefined
      if (scene && scene.owner_id !== userId) return readFile(scene.owner_id, fileId)
    }
    const path = join(userDir(userId), fileId)
    if (!row || !existsSync(path)) throw new CloudError('NOT_FOUND', '文件不存在', 404)
    return { mime: row.mime, size: statSync(path).size, body: readFileSync(path) }
  }

  function usage(userId: string) {
    const records = db.prepare('SELECT COUNT(*) AS count FROM sync_records WHERE user_id = ? AND deleted = 0').get(userId) as { count: number }
    return { records: Number(records.count), fileBytes: usedBytes(userId), quotaBytes: deps.quotaBytes, cursor: currentSeq(userId) }
  }

  /**
   * Deletes files nothing points to any more — e.g. a reference video uploaded for one tool run and
   * never saved. A file is kept while any live sync record mentions its id (products, 素材库, works,
   * projects …) or a job that is queued, running or was updated within the retention window uses it.
   */
  function cleanupOrphans(olderThanMs: number) {
    const cutoff = now() - olderThanMs
    const candidates = db.prepare('SELECT user_id, id, size FROM sync_files WHERE created_at < ?').all(cutoff) as Array<{ user_id: string; id: string; size: number }>
    if (!candidates.length) return { removed: 0, bytes: 0 }
    const byUser = new Map<string, typeof candidates>()
    for (const row of candidates) byUser.set(row.user_id, [...(byUser.get(row.user_id) || []), row])
    const HEX = /[a-f0-9]{64}/g
    const hasJobs = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_jobs'").get())
    const hasGenLogs = Boolean(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_gen_logs'").get())
    let removed = 0
    let bytes = 0
    for (const [userId, rows] of byUser) {
      const referenced = new Set<string>()
      for (const record of db.prepare('SELECT data FROM sync_records WHERE user_id = ? AND deleted = 0').iterate(userId) as Iterable<{ data: string }>) {
        for (const match of String(record.data).match(HEX) || []) referenced.add(match)
      }
      if (hasJobs) {
        const jobs = db.prepare("SELECT input, output_file_id FROM ai_jobs WHERE user_id = ? AND (status IN ('queued', 'running') OR updated_at >= ?)").all(userId, cutoff) as Array<{ input: string; output_file_id: string | null }>
        for (const job of jobs) {
          if (job.output_file_id) referenced.add(job.output_file_id)
          for (const match of String(job.input).match(HEX) || []) referenced.add(match)
        }
      }
      for (const row of db.prepare('SELECT file_id FROM scene_swap_scenes WHERE owner_id = ? AND (deleted = 0 OR is_system = 1)').all(userId) as Array<{ file_id: string }>) referenced.add(row.file_id)
      for (const row of db.prepare("SELECT i.data, i.output_file_id FROM scene_swap_items i JOIN scene_swap_batches b ON b.id = i.batch_id WHERE i.user_id = ? AND b.status != 'deleted'").all(userId) as Array<{ data: string; output_file_id: string | null }>) {
        if (row.output_file_id) referenced.add(row.output_file_id)
        for (const match of row.data.match(HEX) || []) referenced.add(match)
      }
      if (hasGenLogs) {
        for (const row of db.prepare("SELECT thumb_file_id FROM ai_gen_logs WHERE user_id = ? AND thumb_file_id != ''").all(userId) as Array<{ thumb_file_id: string }>) referenced.add(row.thumb_file_id)
      }
      for (const row of rows) {
        if (referenced.has(row.id)) continue
        rmSync(join(userDir(userId), row.id), { force: true })
        db.prepare('DELETE FROM sync_files WHERE user_id = ? AND id = ?').run(userId, row.id)
        removed += 1
        bytes += Number(row.size) || 0
      }
    }
    return { removed, bytes }
  }

  /** 服务器自己替用户存的小文件（生成记录的缩略图）：不受配额限制 */
  function storeSystemFile(userId: string, body: Buffer, mime: string) {
    return uploadFile(userId, body, mime, { skipQuota: true })
  }

  return { pull, push, uploadFile, storeSystemFile, readFile, fileInfo, usage, cleanupOrphans }
}

export type SyncService = ReturnType<typeof createSyncService>
