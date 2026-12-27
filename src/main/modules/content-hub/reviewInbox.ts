import { assetLibraryService } from '../asset-library/service'
import { clipChanged, clipStamp } from './clipStamp'
import { contentIndex } from './contentIndex'
import { brandMemoryStore, lineage, reviewStore } from './stores'
import { isStoryRef, repointStory } from './storyLinks'
import type { ContentItem, ContentLine, ReviewDecision, ReviewItem, ReviewRecord } from './types'

/** Lines whose finished outputs land in the review inbox. */
const REVIEW_LINES: ContentLine[] = ['clone', 'creative', 'muse', 'livephoto']
/** Outputs finished long before the inbox existed are not pulled in. */
const BACKFILL_WINDOW_MS = 14 * 24 * 60 * 60 * 1000
const ARCHIVE_ROOT = 'AI 成片'
const ARCHIVE_FOLDER: Record<string, string> = {
  clone: '复刻成片',
  creative: 'tk创意室',
  muse: 'Muse创意室',
  livephoto: '图生视频',
  story: '剧情创意',
}

type ReviewMeta = { installedAt?: number }

async function ensureArchiveFolder(line: string): Promise<string | null> {
  try {
    const folders = await assetLibraryService.listAllFolders()
    let root = folders.find((folder: any) => !folder.deletedAt && (folder.parentId ?? null) === null && folder.name === ARCHIVE_ROOT)
    if (!root) root = await assetLibraryService.createFolder(ARCHIVE_ROOT, null)
    const childName = ARCHIVE_FOLDER[line] || line
    const all = await assetLibraryService.listAllFolders()
    let child = all.find((folder: any) => !folder.deletedAt && folder.parentId === root!.id && folder.name === childName)
    if (!child) child = await assetLibraryService.createFolder(childName, root!.id)
    return child.id
  } catch {
    return null
  }
}

/** 列表和数字常常同时要：共用一次扫描，不各扫一遍内容库 */
let scanning: Promise<ContentItem[]> | null = null
function scan() {
  scanning ||= contentIndex.listAll().finally(() => { scanning = null })
  return scanning
}

/** 连着点通过时，每点一条都会让内容库作废重扫，其实成片没变：几秒内接着用刚扫的那份。打开列表照样重扫 */
const HOLD_MS = 4_000
let held: { at: number; items: ContentItem[] } | null = null
async function recent() {
  if (held && Date.now() - held.at < HOLD_MS) return held.items
  held = null
  return await scan()
}

function eligible(item: ContentItem, installedAt: number) {
  return REVIEW_LINES.includes(item.line) && item.status === 'ready' && Boolean(item.mediaPath) && item.updatedAt >= installedAt - BACKFILL_WINDOW_MS
}

/** 审过以后又重新做了的，要重新审：打回重做的都算；通过的只有爆款拍法、剧情创意会原地覆盖成片 */
const inPlace = (ref: string) => ref.startsWith('viral:') || isStoryRef(ref)
function remade(item: ContentItem, record: ReviewRecord | undefined, installedAt: number) {
  if (!record || !(record.decision === 'redo' || (inPlace(record.ref) && (record.decision === 'approved' || record.decision === 'daily')))) return false
  return item.updatedAt > (record.decidedAt || 0) && eligible(item, installedAt) && clipChanged(record, item.mediaPath)
}

/** 退回待审：上次的结论、Claude 看旧片子的意见、旧片子的归档都不算了 */
function backToPending(record: ReviewRecord) {
  const { decision, decidedAt, by, unseen, reason, note, claude } = record
  if (decision !== 'pending') record.past = [...(record.past || []), { decision, decidedAt, by, unseen, reason, note, claude }].slice(-10)
  Object.assign(record, { decision: 'pending', decidedAt: undefined, by: undefined, unseen: undefined, reason: undefined, note: undefined, claude: undefined, stamp: undefined, archivedAssetId: undefined })
}

/** 退回待审、还在重做的：做好了才列出来 */
const redoing = (item: ContentItem, record: ReviewRecord | undefined) => record?.decision === 'pending' && inPlace(item.ref) && !item.mediaPath

async function pull(items: ContentItem[]) {
  let added = 0
  // 没有新片就不写盘：打开收件箱、数一下待审都会走到这里
  const saved = await reviewStore.read()
  const installedAt = (saved as unknown as ReviewMeta).installedAt
  if (installedAt && !items.some((item) => (!saved.records[item.ref] && eligible(item, installedAt)) || remade(item, saved.records[item.ref], installedAt))) return { added }
  await reviewStore.mutate((db) => {
    const meta = db as unknown as ReviewMeta
    if (!meta.installedAt) meta.installedAt = Date.now()
    for (const item of items) {
      if (remade(item, db.records[item.ref], meta.installedAt)) backToPending(db.records[item.ref]!)
      if (db.records[item.ref] || !eligible(item, meta.installedAt)) continue
      db.records[item.ref] = {
        ref: item.ref,
        line: item.line,
        productId: item.productId,
        decision: 'pending',
        firstSeenAt: Date.now(),
      }
      added += 1
    }
  })
  return { added }
}

function assertExpected(record: ReviewRecord | undefined, stamp: string | undefined, expected: string) {
  if (record?.decision !== 'pending') throw new Error('这条已经处理过了')
  if (!stamp || stamp !== expected) throw new Error('视频已经换过，请看新的再定')
}

export const reviewInbox = {
  /** Pulls newly finished outputs into the inbox as pending reviews. Idempotent. */
  async sync() {
    return await pull(await scan())
  },

  async list(filter: { decision?: ReviewDecision | 'all'; line?: ContentLine; productId?: string } = {}): Promise<ReviewItem[]> {
    held = null
    const items = await scan()
    await pull(items)
    const db = await reviewStore.read()
    const byRef = new Map(items.map((item) => [item.ref, item]))
    const decision = filter.decision || 'pending'
    const out: ReviewItem[] = []
    for (const record of Object.values(db.records)) {
      if (decision !== 'all' && record.decision !== decision) continue
      if (filter.line && record.line !== filter.line) continue
      if (filter.productId && record.productId !== filter.productId) continue
      const item = byRef.get(record.ref)
      if (!item || redoing(item, record)) continue
      out.push({ ...item, review: record })
    }
    return out.sort((a, b) => (b.review.decidedAt || b.updatedAt) - (a.review.decidedAt || a.updatedAt))
  },

  async counts() {
    const items = await recent()
    await pull(items)
    const db = await reviewStore.read()
    // 和 list() 一样：成品已被删除的记录不算，否则数字比列表里多
    const live = new Set(items.filter((item) => !redoing(item, db.records[item.ref])).map((item) => item.ref))
    const counts = { pending: 0, approved: 0, daily: 0, redo: 0, discarded: 0 }
    for (const record of Object.values(db.records)) {
      if (live.has(record.ref)) counts[record.decision] += 1
    }
    return counts
  },

  async records(): Promise<ReviewRecord[]> {
    return Object.values((await reviewStore.read()).records)
  },

  /**
   * `learn: false` keeps decisions the user did not make personally out of brand memory.
   * `expect`：手机上审的，只认当时看的那个文件；已经处理过、或文件换过就不办。
   */
  async decide(input: { ref: string; decision: Exclude<ReviewDecision, 'pending'>; reason?: string; note?: string; learn?: boolean; by?: 'auto'; unseen?: boolean; expect?: { stamp: string } }) {
    const at = Date.now()
    let items = await recent()
    if (!items.some((entry) => entry.ref === input.ref)) items = await scan()
    held = held?.items === items ? held : { at, items }
    const item = items.find((entry) => entry.ref === input.ref)
    if (!item) throw new Error('内容不存在或已被删除')
    const db = await reviewStore.read()
    const current = db.records[input.ref]
    if (!current) throw new Error('该内容不在审核收件箱中')
    // 剧情片好不好笑、合不合适只有人看得出：店长、Claude、流水线都不能替用户点通过
    if (input.by === 'auto' && isStoryRef(item.ref) && input.decision !== 'redo' && input.decision !== 'discarded') throw new Error('剧情创意的成片要你自己看过再点通过')
    const seen = clipStamp(item.mediaPath)
    if (input.expect) assertExpected(current, seen, input.expect.stamp)
    if ((input.decision === 'approved' || input.decision === 'daily') && inPlace(item.ref) && (!seen || item.status !== 'ready')) throw new Error('这条正在重做，做好再审')

    let archivedAssetId = current.archivedAssetId
    if (input.decision === 'approved' && !archivedAssetId && item.mediaPath) {
      const folderId = await ensureArchiveFolder(isStoryRef(item.ref) ? 'story' : item.line)
      const baseName = `${item.productName ? `${item.productName}-` : ''}${item.title}`.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
      const extension = (item.mediaPath.match(/\.[a-z0-9]+$/i)?.[0] || '.mp4').toLowerCase()
      const asset = await assetLibraryService.importFile(item.mediaPath, 'desktop', `${baseName}${extension}`, folderId)
      archivedAssetId = asset.id
      await lineage.record({ fromRef: item.ref, toRef: `asset:${asset.id}`, relation: 'archived_as', productId: item.productId })
    }

    const record = await reviewStore.mutate((stored) => {
      if (input.expect) assertExpected(stored.records[input.ref], clipStamp(item.mediaPath), input.expect.stamp)
      const next: ReviewRecord = {
        ...stored.records[input.ref],
        decision: input.decision,
        reason: input.reason?.trim() || undefined,
        note: input.note?.trim().slice(0, 500) || undefined,
        archivedAssetId,
        decidedAt: Date.now(),
        by: input.by,
        stamp: seen,
        unseen: input.unseen ? true : undefined,
      }
      stored.records[input.ref] = next
      return next
    })

    // 剧情创意每次重做都换文件名：点了通过，没发的草稿跟着换成新的
    if (isStoryRef(item.ref) && (input.decision === 'approved' || input.decision === 'daily')) await repointStory(item.ref).catch((error) => console.warn('[story] 发布草稿没换成新成片，先不让发', (error as Error)?.message || error))

    // 日常发不说明款式好坏，不进品牌记忆
    if (input.learn !== false && input.decision !== 'daily') {
      await brandMemoryStore.addFeedback({
        ref: item.ref,
        line: item.line,
        productId: item.productId,
        decision: input.decision,
        reason: record.reason,
        note: record.note,
      })
    }
    return { ...item, review: record }
  },

  /** 自动发布放开后，每几条留一条给用户抽看 */
  async markSpotCheck(ref: string) {
    await reviewStore.mutate((db) => {
      if (db.records[ref]) db.records[ref].spotCheck = true
    })
  },

  /** 要重做了：先退回待审，新做出来的要重新看 */
  async beforeRedo(ref: string) {
    if (!(await reviewStore.read()).records[ref]) return
    await reviewStore.mutate((db) => {
      if (db.records[ref]) backToPending(db.records[ref])
    })
  },

  /** Puts a decided item back into the pending queue (undo). */
  async reopen(ref: string) {
    return await reviewStore.mutate((db) => {
      const record = db.records[ref]
      if (!record) throw new Error('该内容不在审核收件箱中')
      record.decision = 'pending'
      record.decidedAt = undefined
      record.by = undefined
      record.unseen = undefined
      record.stamp = undefined
      return record
    })
  },
}
