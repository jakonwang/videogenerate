import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { extname, isAbsolute } from 'node:path'
import { SYNC_COLLECTIONS, SYNC_MAX_PUSH, type SyncChange, type SyncFileRef, type SyncPullResponse, type SyncPushResponse } from '../../../shared/cloud/sync'
import type { BrandKit, BrandTemplate } from '../../../shared/brandTemplates'
import { listingSettled, type ListingDraft } from '../../../shared/listingDraft'
import { editKindOf, type StoreEdit } from '../../../shared/storeEdits'
import type { LiveBackup } from '../brand-templates/service'
import type { BrandLink } from './brandBridge'
import { clearable } from './tenantState'

/**
 * 商品管理的数据换电脑不丢：品牌资料、自建模板、换图前的备份、上架草稿、补资料的操作记录、手工认的款号和「是不是同款」的判断。
 *  - 店铺在每台电脑上的编号不一样，云端按「平台 + 平台的店铺编号」存；这台电脑还没加那个店时先留着，加了再写进去
 *  - 只有明确点了删除才会删云端；本机数据意外变空时重新从云端取回
 *  - 店铺登录不在这里，也不上传
 */
export type StoreSyncState = {
  cursor: number
  links: Record<string, BrandLink>
  /** 款号 / 判断：每包上次和云端一致时的内容指纹 */
  prints: Record<string, { print: string; updatedAt: number }>
  /** 已经收到、还没写进本机的（图没下完、店铺还没加、草稿正在发布） */
  inbox: Record<string, SyncChange>
  /** 成员：同步时才来到这台电脑上的。权限收回时只清这些 */
  pulled?: Record<string, true>
}
export const emptyStoreSync = (): StoreSyncState => ({ cursor: 0, links: {}, prints: {}, inbox: {} })

export type StoreSyncIo = {
  client: { pull: (since: number, collections?: string[]) => Promise<SyncPullResponse>; push: (changes: SyncChange[]) => Promise<SyncPushResponse> }
  canWrite: boolean
  upload: (path: string) => Promise<SyncFileRef | null>
  download: (ref: SyncFileRef) => Promise<string>
  productToCloud: (id: string) => string | undefined
  productFromCloud: (id: string) => string | undefined
  /** 登录别的店主时改的：不上传 */
  foreign?: (at: number) => boolean
  /** 成员在用 */
  member?: boolean
}

const COLLECTIONS = [SYNC_COLLECTIONS.brandTemplates, SYNC_COLLECTIONS.listingDrafts, SYNC_COLLECTIONS.storeIdentity, SYNC_COLLECTIONS.storeEdits]
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const BUCKETS = 16
const safe = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120)
const keyOf = (change: { collection: string; id: string }) => `${change.collection}/${change.id}`
const bucketOf = (value: string) => createHash('md5').update(value).digest()[0] % BUCKETS

/* ------------------------------------------------------------------ 图片：本机路径 ↔ 云端文件 */

type FileMark = { $file: SyncFileRef }
const isMark = (value: unknown): value is FileMark => Boolean(value && typeof value === 'object' && (value as FileMark).$file?.fileId)

/** 记录里所有本机图片路径换成云端文件；文件已经不在的去掉 */
async function packFiles(value: unknown, upload: StoreSyncIo['upload']): Promise<unknown> {
  if (typeof value === 'string') {
    if (!IMAGE_EXT.has(extname(value).toLowerCase()) || !isAbsolute(value)) return value
    const ref = existsSync(value) ? await upload(value) : null
    return ref ? { $file: ref } : undefined
  }
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (const item of value) {
      const next = await packFiles(item, upload)
      // 主图是 { path, original }，图没了整条去掉
      if (next !== undefined && !(item && typeof item === 'object' && 'path' in item && !(next as { path?: unknown }).path)) out.push(next)
    }
    return out
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      const next = await packFiles(item, upload)
      if (next !== undefined) out[key] = next
    }
    return out
  }
  return value
}

async function unpackFiles(value: unknown, download: StoreSyncIo['download']): Promise<unknown> {
  if (isMark(value)) return await download(value.$file)
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (const item of value) out.push(await unpackFiles(item, download))
    return out
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) out[key] = await unpackFiles(item, download)
    return out
  }
  return value
}

/* ------------------------------------------------------------------ 店铺编号 */

type ShopIds = { toCloud: (shopKey: string) => string; toLocal: (cloud: string) => string | undefined }
/** 云端写法：@tiktok:平台店铺编号。本机还不知道平台编号（没更新过商品）的店先不换 */
async function shopIds(): Promise<ShopIds> {
  const { sellerInventoryService } = await import('../seller-inventory/service')
  const { sellerInventoryRepo } = await import('../seller-inventory/repo')
  const out = new Map<string, string>()
  const back = new Map<string, string>()
  for (const shop of sellerInventoryService.listShops()) {
    const sellerId = sellerInventoryRepo.getShopState(shop.shopKey).sellerId
    if (!sellerId) continue
    const cloud = `@${shop.platform || 'tiktok'}:${sellerId}`
    out.set(shop.shopKey, cloud)
    if (!back.has(cloud)) back.set(cloud, shop.shopKey)
  }
  return { toCloud: (shopKey) => out.get(shopKey) || shopKey, toLocal: (cloud) => back.get(cloud) }
}

/* ------------------------------------------------------------------ 一条一条的：品牌资料、模板、备份、草稿 */

type Doc = {
  collection: string
  id: string
  updatedAt: number
  /** 正在出图 / 发布，等它做完再同步 */
  busy?: boolean
  data: () => Promise<unknown>
}

async function localDocs(io: StoreSyncIo, shops: ShopIds) {
  const { brandTemplatesService } = await import('../brand-templates/service')
  const { listingDraftsService } = await import('../listing-drafts/service')
  const brand = await brandTemplatesService.syncExport()
  const listing = await listingDraftsService.syncExport()
  const docs: Doc[] = []
  const B = SYNC_COLLECTIONS.brandTemplates
  if (brand.kit.updatedAt) docs.push({ collection: B, id: 'kit', updatedAt: brand.kit.updatedAt, data: () => packFiles(brand.kit, io.upload) })
  for (const template of brand.templates) docs.push({ collection: B, id: safe(`template_${template.id}`), updatedAt: template.createdAt, data: () => packFiles(template, io.upload) })
  for (const backup of brand.backups) {
    const shop = shops.toCloud(backup.shopKey)
    if (!shop.startsWith('@')) continue
    const { raw: _raw, ...rest } = backup
    docs.push({ collection: B, id: safe(`backup_${shop.slice(1)}_${backup.productId}`), updatedAt: backup.updatedAt || backup.at, data: async () => ({ ...rest, shopKey: shop }) })
  }
  for (const draft of listing.drafts) {
    docs.push({
      collection: SYNC_COLLECTIONS.listingDrafts,
      id: safe(draft.id),
      updatedAt: draft.updatedAt,
      busy: !listingSettled(draft),
      data: () => packFiles({ ...draft, productId: draft.productId && io.productToCloud(draft.productId), publishes: draft.publishes.map((entry) => ({ ...entry, shopKey: shops.toCloud(entry.shopKey) })) }, io.upload),
    })
  }
  // 操作记录：一批一条；还在改的等改完再传，免得两台电脑一起改
  const { storeEditsService } = await import('../store-edits/service')
  for (const batch of storeEditsService.syncExport()) {
    const rows = batch.busy ? [] : batch.rows().map((row) => ({ ...row, shopKey: shops.toCloud(row.shopKey), ...(row.kind === 'copy' ? { source: { ...row.source, shopKey: shops.toCloud(row.source.shopKey) } } : {}) }) as StoreEdit)
    if (rows.some((row) => !row.shopKey.startsWith('@') || (row.kind === 'copy' && !row.source.shopKey.startsWith('@')))) continue
    // 改价格、库存、上下架、复制放在 changes 里：5.0.247 只认识补资料，读到别的会出错
    // 改标题、改详情放在 texts 里：5.0.248 只认识前面几种
    // 删除、恢复放在 places 里：5.0.249 只认识前面几种
    const kind = rows[0] ? editKindOf(rows[0]) : 'info'
    docs.push({ collection: SYNC_COLLECTIONS.storeEdits, id: safe(batch.id), updatedAt: batch.updatedAt, busy: batch.busy, data: async () => ({ updatedAt: batch.updatedAt, ...(kind === 'info' ? { rows } : kind === 'title' || kind === 'detail' ? { rows: [], texts: rows } : kind === 'remove' ? { rows: [], places: rows } : { rows: [], changes: rows }) }) })
  }
  const deleted = new Map<string, number>([
    ...Object.entries(brand.deleted).map(([id, at]) => [`${B}/${safe(`template_${id}`)}`, at] as const),
    ...Object.entries(listing.deleted).map(([id, at]) => [`${SYNC_COLLECTIONS.listingDrafts}/${safe(id)}`, at] as const),
  ])
  // 登录别的店主时删的不算：从云端取回来
  for (const [key, at] of deleted) if (io.foreign?.(at)) deleted.delete(key)
  return { docs: new Map(docs.map((doc) => [keyOf(doc), doc])), deleted }
}

/** 云端的一条写进本机；'later' = 现在还写不了，留着下次 */
async function applyDoc(change: SyncChange, io: StoreSyncIo, shops: ShopIds): Promise<'ok' | 'later'> {
  const { brandTemplatesService } = await import('../brand-templates/service')
  const { listingDraftsService } = await import('../listing-drafts/service')
  if (change.collection === SYNC_COLLECTIONS.listingDrafts) {
    const data = (await unpackFiles(change.data, io.download)) as ListingDraft
    return (await listingDraftsService.syncApply({ ...data, productId: data.productId && io.productFromCloud(data.productId), publishes: (data.publishes || []).map((entry) => ({ ...entry, shopKey: shops.toLocal(entry.shopKey) || entry.shopKey })) })) ? 'ok' : 'later'
  }
  if (change.collection === SYNC_COLLECTIONS.storeEdits) {
    const data = change.data as { rows?: StoreEdit[]; changes?: StoreEdit[]; texts?: StoreEdit[]; places?: StoreEdit[] } | null
    const rows = [...(data?.rows || []), ...(data?.changes || []), ...(data?.texts || []), ...(data?.places || [])].map((row) => ({ ...row, shopKey: shops.toLocal(row.shopKey) || '', ...(row.kind === 'copy' ? { source: { ...row.source, shopKey: shops.toLocal(row.source.shopKey) || '' } } : {}) }) as StoreEdit)
    if (rows.some((row) => !row.shopKey || (row.kind === 'copy' && !row.source.shopKey))) return 'later'
    ;(await import('../store-edits/service')).storeEditsService.syncApply(rows)
    return 'ok'
  }
  if (change.id === 'kit') await brandTemplatesService.syncApplyKit((await unpackFiles(change.data, io.download)) as BrandKit)
  else if (change.id.startsWith('template_')) await brandTemplatesService.syncApplyTemplate((await unpackFiles(change.data, io.download)) as BrandTemplate)
  else if (change.id.startsWith('backup_')) {
    const data = change.data as LiveBackup
    const shopKey = shops.toLocal(data.shopKey)
    if (!shopKey) return 'later'
    await brandTemplatesService.syncApplyBackup({ ...data, shopKey })
  }
  return 'ok'
}

async function removeDoc(change: SyncChange, localId: string) {
  if (change.collection === SYNC_COLLECTIONS.listingDrafts) await (await import('../listing-drafts/service')).listingDraftsService.remove(localId)
  else if (change.id.startsWith('template_')) await (await import('../brand-templates/service')).brandTemplatesService.removeTemplate(localId)
}

/* ------------------------------------------------------------------ 按条目合并的：款号绑定、是不是同款 */

/** 编号 → [内容, 修改时间]；空内容 = 取消了 */
type Entries = Record<string, [string, number]>
type Pack = { kind: 'codes'; shop: string; items: Entries } | { kind: 'same'; items: Entries }
const printOf = (items: Entries) => createHash('md5').update(JSON.stringify(Object.keys(items).sort().map((key) => [key, ...items[key]]))).digest('hex')

async function localPacks(shops: ShopIds): Promise<Map<string, Pack>> {
  const { sellerInventoryRepo } = await import('../seller-inventory/repo')
  const { storeProductsRepo } = await import('../store-products/repo')
  const packs = new Map<string, Pack>()
  const put = (id: string, fresh: () => Pack, key: string, entry: [string, number]) => {
    let pack = packs.get(id)
    if (!pack) packs.set(id, (pack = fresh()))
    pack.items[key] = entry
  }
  for (const row of sellerInventoryRepo.mappingRows()) {
    const at = row.skuKey.lastIndexOf(':')
    const shop = shops.toCloud(row.skuKey.slice(0, at))
    const skuId = row.skuKey.slice(at + 1)
    if (shop.startsWith('@')) put(safe(`codes_${shop.slice(1)}_${bucketOf(skuId)}`), () => ({ kind: 'codes', shop, items: {} }), skuId, [row.code, row.updatedAt])
  }
  for (const [key, item] of storeProductsRepo.decisions()) put(`same_${bucketOf(key)}`, () => ({ kind: 'same', items: {} }), key, [item.decision, item.updatedAt])
  return packs
}

async function applyPack(pack: Pack, shops: ShopIds): Promise<'ok' | 'later'> {
  const { sellerInventoryRepo } = await import('../seller-inventory/repo')
  const { storeProductsRepo } = await import('../store-products/repo')
  const rows = Object.entries(pack.items || {}).filter(([, entry]) => Array.isArray(entry) && typeof entry[0] === 'string' && Number(entry[1]) > 0)
  if (pack.kind === 'codes') {
    const shopKey = shops.toLocal(pack.shop)
    if (!shopKey) return 'later'
    const mine = new Map(sellerInventoryRepo.mappingRows().map((row) => [row.skuKey, row.updatedAt]))
    const newer = rows.map(([skuId, [code, updatedAt]]) => ({ skuKey: `${shopKey}:${skuId}`, code, updatedAt })).filter((row) => row.updatedAt > (mine.get(row.skuKey) || 0))
    if (newer.length) sellerInventoryRepo.applyMappings(newer)
  } else {
    const mine = storeProductsRepo.decisions()
    const newer = rows.map(([key, [decision, updatedAt]]) => ({ key, decision, updatedAt })).filter((row) => row.updatedAt > (mine.get(row.key)?.updatedAt || 0))
    if (newer.length) storeProductsRepo.saveDecisions(newer)
  }
  return 'ok'
}

/* ------------------------------------------------------------------ 同步一轮 */

export async function syncStore(io: StoreSyncIo, state: StoreSyncState): Promise<number> {
  const IDENTITY = SYNC_COLLECTIONS.storeIdentity
  const shops = await shopIds()
  const { listingDraftsService } = await import('../listing-drafts/service')
  await listingDraftsService.syncShops(shops.toLocal)
  let pulled = 0

  let { docs, deleted } = await localDocs(io, shops)
  // 以前同步过、没点删除却不见了（文件坏了、被清掉）：忘掉对应关系，从头取回
  const lost = Object.keys(state.links).filter((key) => !docs.has(key) && !deleted.has(key) && !state.inbox[key])
  const before = await localPacks(shops)
  const lostPacks = Object.keys(state.prints).filter((id) => !before.has(id))
  if (lost.length || lostPacks.length) {
    for (const key of lost) delete state.links[key]
    for (const id of lostPacks) delete state.prints[id]
    state.cursor = 0
  }

  for (;;) {
    const page = await io.client.pull(state.cursor, [...COLLECTIONS])
    for (const change of page.changes) {
      const key = keyOf(change)
      if (change.collection !== IDENTITY && change.updatedAt <= (state.links[key]?.cloudUpdatedAt ?? 0)) continue
      state.inbox[key] = change
    }
    const moved = page.cursor > state.cursor
    state.cursor = Math.max(state.cursor, page.cursor)
    if (!page.hasMore || !moved) break
  }

  for (const [key, change] of Object.entries(state.inbox)) {
    try {
      if (change.collection === IDENTITY) {
        const pack = change.data as Pack | null
        if (pack && (await applyPack(pack, shops)) === 'later') continue
        if (pack) state.prints[change.id] = { print: printOf(pack.items || {}), updatedAt: change.updatedAt }
        delete state.inbox[key]
        if (pack && before.get(change.id) && printOf(before.get(change.id)!.items) === state.prints[change.id].print) continue
        pulled += 1
        continue
      }
      const link = state.links[key]
      const mine = docs.get(key)
      const edited = Boolean(mine && mine.updatedAt > (link?.localUpdatedAt ?? 0))
      if (change.deleted) {
        if (mine?.busy) continue
        if (mine && link && !edited) {
          await removeDoc(change, change.collection === SYNC_COLLECTIONS.listingDrafts ? change.id : change.id.replace(/^template_/, ''))
          pulled += 1
        }
        // 本机在那之后改过：留着，下面会再传上去
        if (mine && edited) state.links[key] = { cloudUpdatedAt: change.updatedAt, localUpdatedAt: link?.localUpdatedAt ?? 0 }
        else delete state.links[key]
        delete state.inbox[key]
        continue
      }
      // 本机点了删除，云端那份也没有在删除之后改过：保持删除
      const gone = deleted.get(key)
      if (!mine && gone && change.updatedAt <= gone) {
        state.links[key] = { cloudUpdatedAt: change.updatedAt, localUpdatedAt: 0 }
        delete state.inbox[key]
        continue
      }
      if (mine && (mine.updatedAt === (change.data as { updatedAt?: number })?.updatedAt || (edited && mine.updatedAt > change.updatedAt))) {
        // 两边一样，或者本机的更新：不盖本机
        const same = mine.updatedAt === (change.data as { updatedAt?: number })?.updatedAt
        state.links[key] = { cloudUpdatedAt: change.updatedAt, localUpdatedAt: same ? mine.updatedAt : link?.localUpdatedAt ?? 0 }
        delete state.inbox[key]
        continue
      }
      if (mine?.busy || (await applyDoc(change, io, shops)) === 'later') continue
      if (io.member && !mine) (state.pulled ??= {})[key] = true
      state.links[key] = { cloudUpdatedAt: change.updatedAt, localUpdatedAt: -1 }
      delete state.inbox[key]
      pulled += 1
    } catch (error) {
      console.warn('[cloud-sync] 商品管理数据写入本机失败，下次再试', key, (error as Error).message)
    }
  }

  ;({ docs, deleted } = await localDocs(io, shops))
  for (const [key, link] of Object.entries(state.links)) if (link.localUpdatedAt === -1) link.localUpdatedAt = docs.get(key)?.updatedAt ?? 0
  if (!io.canWrite) return pulled

  const queue: Array<{ change: SyncChange; done: () => void }> = []
  for (const [key, doc] of docs) {
    const link = state.links[key]
    if (state.inbox[key] || doc.busy || io.foreign?.(doc.updatedAt) || (link && doc.updatedAt <= link.localUpdatedAt)) continue
    try {
      const updatedAt = Math.max(doc.updatedAt, (link?.cloudUpdatedAt ?? 0) + 1)
      const change: SyncChange = { collection: doc.collection, id: doc.id, updatedAt, deleted: false, data: await doc.data() }
      queue.push({ change, done: () => { state.links[key] = { cloudUpdatedAt: updatedAt, localUpdatedAt: doc.updatedAt } } })
    } catch (error) {
      console.warn('[cloud-sync] 商品管理数据上传失败，下次再试', key, (error as Error).message)
    }
  }
  for (const [key, at] of deleted) {
    const link = state.links[key]
    if (!link || docs.has(key) || state.inbox[key] || io.foreign?.(at)) continue
    const [collection, id] = key.split('/')
    queue.push({ change: { collection, id, updatedAt: Math.max(at, link.cloudUpdatedAt + 1), deleted: true, data: null }, done: () => { delete state.links[key] } })
  }
  for (const [id, pack] of await localPacks(shops)) {
    if (state.inbox[`${IDENTITY}/${id}`]) continue
    if (io.foreign) for (const [key, entry] of Object.entries(pack.items)) if (io.foreign(entry[1])) delete pack.items[key]
    if (!Object.keys(pack.items).length) continue
    const print = printOf(pack.items)
    const last = state.prints[id]
    if (last?.print === print) continue
    const updatedAt = Math.max(Date.now(), (last?.updatedAt ?? 0) + 1)
    queue.push({ change: { collection: IDENTITY, id, updatedAt, deleted: false, data: pack }, done: () => { state.prints[id] = { print, updatedAt } } })
  }
  // 草稿和款号包比较大，一次少传一些
  const size = Math.min(20, SYNC_MAX_PUSH)
  for (let i = 0; i < queue.length; i += size) {
    const part = queue.slice(i, i + size)
    const result = await io.client.push(part.map((item) => item.change))
    const refused = new Set((result.conflicts || []).map(keyOf))
    // 被拒的是别的电脑刚传了更新的，下一轮会拉下来
    for (const item of part) if (!refused.has(keyOf(item.change))) item.done()
  }
  return pulled
}

/** 成员已经不能看的草稿、模板：清掉同步来的副本。不算「点了删除」，云端和别的电脑不受影响 */
export async function clearHiddenStore(state: StoreSyncState, visible: (collection: string) => boolean, owner: StoreSyncState | undefined, refused: Set<string>, save: () => Promise<unknown>) {
  const pulled = state.pulled ?? {}
  const keys = Object.keys(pulled).filter((key) => !visible(key.split('/')[0]!))
  for (const key of Object.keys(state.inbox)) if (!visible(key.split('/')[0]!)) delete state.inbox[key]
  if (!keys.length) return
  const { brandTemplatesService } = await import('../brand-templates/service')
  const { listingDraftsService } = await import('../listing-drafts/service')
  const drafts = new Map((await listingDraftsService.syncExport()).drafts.map((item) => [`${SYNC_COLLECTIONS.listingDrafts}/${safe(item.id)}`, { id: item.id, at: item.updatedAt }]))
  const templates = new Map((await brandTemplatesService.syncExport()).templates.map((item) => [`${SYNC_COLLECTIONS.brandTemplates}/${safe(`template_${item.id}`)}`, { id: item.id, at: item.createdAt }]))
  for (const key of keys) {
    const draft = drafts.get(key)
    const template = templates.get(key)
    if (!clearable({ pulled: true, localUpdatedAt: (draft ?? template)?.at, link: state.links[key], refused: refused.has(key), owners: Boolean(owner?.links[key]) })) continue
    delete state.links[key]
    delete pulled[key]
    await save()
    if (draft) await listingDraftsService.syncForget(draft.id)
    else if (template) await brandTemplatesService.syncForget(template.id)
  }
}
