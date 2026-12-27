import { randomUUID } from 'node:crypto'
import { linkTaskProducts } from './productLink'
import { readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { decryptRuntimeString, encryptRuntimeString, isRuntimeEncryptionAvailable } from '../../lib/runtimeCrypto'
import { tiktokCreativeStudioRepo } from '../tiktok-creative-studio/repo'
import { generateThumbnailJpg } from '../media/thumbnail'
import { assertStoryFilm, withStory } from '../content-hub/storyLinks'
import { creatokPublisherRepo } from './repo'
import { createCreatokClient, newOperationKeys, type ProductListOptions } from './creatokClient'
import { buildProductLinkTitle } from './productLinkTitle'
import type { CreatokPublishTask } from './types'
import { assertVariantReady, publishMatrixService } from './matrix'
import { assertLocalizeReady, publishLocalizeService } from './localize'
import { geelarkPublisher } from './geelark'
import { isPhotoPermissionError, isPhotoPost, normalizePhotoFields } from '../../../shared/photoPost'
import { photoPicksService } from './photoPicks'
import { assertPhotoReady, toCreatokPhotoEnvelope, withPreparedPhotos } from './photo'
import { isShowcaseRefusal } from './showcase'
import { publishError, publishErrorCode } from '../../../shared/publishErrors'
import { canPostDaily, DAILY_CHANNEL_MESSAGE, dailyPost } from '../../../shared/dailyPost'
import { filterKnownProducts, isGeelarkAccount } from '../../../shared/geelark'
import { assertOnDuty, OffDutyError } from '../moving/duty'
import { sameActor } from '../../lib/teamGate'

/** 图文：改了单个商品（列表里直接换商品）要同步到商品列表；挂多个商品或一图一商品的只能在图文窗口里改 */
function mergePhotoPatch(task: CreatokPublishTask, patch: Partial<CreatokPublishTask>): CreatokPublishTask {
  const next = { ...task, ...patch, kind: 'photo' as const, sourceVideoPath: '' }
  if (!patch.photoProducts && 'productId' in patch && task.photoMode !== 'each' && (task.photoProducts?.length || 0) <= 1) {
    const old = task.photoProducts?.[0]
    next.photoProducts = patch.productId
      ? [{ ...(old?.id === patch.productId ? old : {}), id: patch.productId, title: patch.productTitle || (old?.id === patch.productId ? old.title : undefined), linkTitle: patch.productLinkTitle }]
      : []
  }
  const normalized = normalizePhotoFields(next)
  return { ...normalized, posterPath: normalized.photoPaths?.[0] }
}

const credentialPath = () => join(getAppPaths().dbDir, 'tiktok-creatok-credentials.json')
const queuedPosterTaskIds = new Set<string>()
let posterQueue = Promise.resolve()

function queuePosterGeneration(tasks: CreatokPublishTask[]) {
  for (const task of tasks) {
    if (task.posterPath || !task.sourceVideoPath || queuedPosterTaskIds.has(task.id)) continue
    queuedPosterTaskIds.add(task.id)
    posterQueue = posterQueue.then(async () => {
      try {
        const posterPath = await generateThumbnailJpg({ filePath: task.sourceVideoPath, atSec: 0.5 })
        if (!posterPath) return
        const latest = await creatokPublisherRepo.get(task.id)
        if (latest && !latest.posterPath) {
          await creatokPublisherRepo.upsert({ ...latest, posterPath })
        }
      } finally {
        queuedPosterTaskIds.delete(task.id)
      }
    }).catch((error) => {
      queuedPosterTaskIds.delete(task.id)
      console.error('[tiktok-publisher] poster generation failed', { taskId: task.id, error })
    })
  }
}
function payload<T extends Record<string, any>>(result: T) { return (result?.data && typeof result.data === 'object' ? result.data : result) as T }
function listFrom(result: any, ...keys: string[]) {
  const data = payload(result)
  const seen = new Set<any>()
  const visit = (source: any): any[] | undefined => {
    if (!source || typeof source !== 'object' || seen.has(source)) return undefined
    seen.add(source)
    for (const key of keys) if (Array.isArray(source[key])) return source[key]
    for (const value of Object.values(source)) {
      const found = visit(value)
      if (found) return found
    }
    return undefined
  }
  const found = visit(data) || visit(result)
  if (found) return found
  return []
}
function valueFrom(result: any, keys: string[]): any {
  const seen = new Set<any>()
  const visit = (source: any): any => {
    if (!source || typeof source !== 'object' || seen.has(source)) return undefined
    seen.add(source)
    for (const key of keys) if (source[key] !== undefined && source[key] !== null) return source[key]
    for (const child of Object.values(source)) {
      const found = visit(child)
      if (found !== undefined) return found
    }
    return undefined
  }
  return visit(result)
}
function normalizeConnection(item: any) { return { ...item, uid: String(item?.uid || item?.id || item?.connection_uid || ''), name: String(item?.name || item?.title || item?.display_name || item?.username || item?.uid || item?.id || 'Unnamed account'), timezone: item?.timezone || item?.time_zone } }
function normalizeProduct(item: any) {
  const imageUrl = item?.imageUrl || item?.image_url || item?.coverImagePath || item?.cover_image_url || item?.cover_url || item?.thumbnail || item?.thumbnail_url || item?.image || item?.main_image || item?.mainImage || item?.product_image || item?.product_image_url || ''
  return {
    ...item,
    id: String(item?.id || item?.product_id || item?.sku_id || ''),
    title: String(item?.title || item?.name || item?.product_title || item?.id || 'Unnamed product'),
    imageUrl: String(imageUrl || ''),
    image: String(item?.image || imageUrl || ''),
  }
}
function mediaUrl(value: any): string {
  if (typeof value === 'string') {
    const text = value.trim()
    return /^(?:https?:|data:|blob:|file:)/i.test(text) ? text : text.startsWith('//') ? `https:${text}` : ''
  }
  if (Array.isArray(value)) return mediaUrl(value[0])
  if (!value || typeof value !== 'object') return ''
  for (const key of ['url', 'uri', 'src', 'href', 'download_url', 'downloadUrl', 'play_url', 'playUrl', 'play_uri', 'playUri', 'preview_url', 'previewUrl', 'preview_uri', 'previewUri', 'audio_url', 'audioUrl', 'audio_uri', 'audioUri', 'music_url', 'musicUrl', 'music_uri', 'musicUri', 'stream_url', 'streamUrl', 'stream_uri', 'streamUri']) {
    const result = mediaUrl(value[key])
    if (result) return result
  }
  return ''
}
function firstValue(value: any, keys: string[]): any {
  if (!value || typeof value !== 'object') return undefined
  for (const key of keys) if (value[key] !== undefined && value[key] !== null && value[key] !== '') return value[key]
  for (const child of Object.values(value)) {
    const found = firstValue(child, keys)
    if (found !== undefined) return found
  }
  return undefined
}
function normalizeMusic(item: any) {
  const id = firstValue(item, ['id', 'music_id', 'musicId', 'song_id', 'songId', 'sound_id', 'soundId'])
  const source = item?.music && typeof item.music === 'object' ? { ...item.music, ...item } : item
  const cover = mediaUrl(firstValue(source, ['cover_url', 'coverUrl', 'cover_uri', 'coverUri', 'music_cover_url', 'musicCoverUrl', 'cover_image_url', 'coverImageUrl', 'artwork_url', 'artworkUrl', 'image_url', 'imageUrl', 'cover', 'thumbnail_url', 'thumbnail', 'image']))
  const play = mediaUrl(firstValue(source, ['play_url', 'playUrl', 'music_play_url', 'musicPlayUrl', 'preview_url', 'previewUrl', 'audio_url', 'audioUrl', 'music_url', 'musicUrl', 'stream_url', 'streamUrl', 'url']))
  return {
    ...source,
    id: String(id || ''),
    title: String(firstValue(source, ['title', 'name', 'music_title', 'musicTitle', 'music_name', 'musicName', 'sound_name', 'soundName']) || id || 'Unnamed music'),
    ...(firstValue(source, ['author', 'artist', 'creator', 'music_author', 'musicAuthor']) ? { author: String(firstValue(source, ['author', 'artist', 'creator', 'music_author', 'musicAuthor'])) } : {}),
    ...(firstValue(source, ['duration', 'duration_sec', 'durationSec']) !== undefined ? { duration: firstValue(source, ['duration', 'duration_sec', 'durationSec']) } : {}),
    ...(cover ? { cover_url: cover } : {}),
    ...(play ? { play_url: play } : {}),
  }
}
let testClient: { key: string; client: ReturnType<typeof createCreatokClient> } | null = null
export function setPublisherTestClient(client: Partial<ReturnType<typeof createCreatokClient>> | null) { testClient = client ? { key: 'test', client: client as ReturnType<typeof createCreatokClient> } : null }
async function getKey() { if (testClient) return testClient.key; const data = await readJsonFile<{ value?: string }>(credentialPath(), {}); return data.value ? decryptRuntimeString(data.value) : null }
function findVideoAsset(value: any): any {
  if (!value || typeof value !== 'object') return null
  const objectKey = value.object_key || value.objectKey || value.asset_key || value.assetKey || value.key
  if (typeof objectKey === 'string' && objectKey) return { ...value, object_key: objectKey }
  for (const child of Object.values(value)) {
    const found = findVideoAsset(child)
    if (found) return found
  }
  return null
}
async function normalizeVideoAsset(uploaded: any, sourcePath: string) {
  const found = findVideoAsset(uploaded)
  if (!found) return null
  const file = await stat(sourcePath)
  const fileSize = Number(found.file_size ?? found.fileSize ?? found.size ?? found.bytes ?? file.size)
  const fileName = String(found.file_name || found.fileName || found.filename || found.name || basename(sourcePath))
  const contentType = String(found.content_type || found.contentType || found.mime_type || found.mimeType || 'video/mp4')
  if (!Number.isFinite(fileSize) || fileSize <= 0 || !fileName) return null
  return { object_key: String(found.object_key), file_size: fileSize, file_name: fileName, content_type: contentType }
}
/** CreatOK rejects a schedule less than 60s away at the moment of submit; uploading takes ~30s first. */
const SCHEDULE_MIN_LEAD_MS = 60_000
const SCHEDULE_SUBMIT_BUFFER_MS = 45_000
function assertScheduleLead(scheduleAt: string | undefined, leadMs: number) {
  if (!scheduleAt) return
  const scheduleTime = Date.parse(scheduleAt)
  if (!Number.isFinite(scheduleTime) || scheduleTime <= Date.now()) throw publishError('schedule', '定时发布时间已过，请把发布时间改到至少 2 分钟后再提交')
  if (scheduleTime - Date.now() < leadMs) throw publishError('schedule', '定时发布时间距现在不足 1 分钟，TikTok 不接受，请把发布时间改到至少 2 分钟后再提交')
}
function selectedMusic(task: CreatokPublishTask) {
  if (!task.music?.id || task.speech) return undefined
  return {
    id: String(task.music.id),
    title: String(task.music.title || ''),
    ...(task.music.author ? { author: String(task.music.author) } : {}),
    ...(task.music.duration !== undefined ? { duration: task.music.duration } : {}),
    ...(task.music.cover_url ? { cover_url: String(task.music.cover_url) } : {}),
    ...(task.music.play_url ? { play_url: String(task.music.play_url) } : {}),
  }
}
export function toCreatokEnvelope(task: CreatokPublishTask, preparedVideo?: any) {
  const videoFileId = preparedVideo?.file_id || preparedVideo?.fileId || preparedVideo?.data?.file_id || preparedVideo?.data?.fileId
  // CLI 1.x: "Use the file_kind returned by video prepare."
  const videoFileKind = preparedVideo?.file_kind || preparedVideo?.fileKind || preparedVideo?.data?.file_kind || preparedVideo?.data?.fileKind || 'video_file'
  const scheduleTime = task.scheduleAt ? Date.parse(task.scheduleAt) : undefined
  const providerOptions: Record<string, any> = {
    product_id: task.productId,
    product_title: buildProductLinkTitle(task),
    title: task.videoTitle,
    description: task.description,
    // 任务上标了 AI 生成的要如实告诉 TikTok
    ...(task.aiGenerated ? { is_ai_generated: true } : {}),
  }
  const music = selectedMusic(task)
  if (music) providerOptions.selected_music = music
  return {
    kind: 'tiktok_shop_video',
    connection_uid: task.connectionUid,
    idempotency_key: task.idempotencyKey,
    media: videoFileId ? { file_id: videoFileId, file_kind: videoFileKind } : undefined,
    provider_options: providerOptions,
    schedule: Number.isFinite(scheduleTime) ? { at: scheduleTime } : undefined,
    timezone: task.timezone || 'EST',
  }
}
function resolvePublishState(status: unknown, current: CreatokPublishTask['state']): CreatokPublishTask['state'] {
  const normalized = String(status || '').trim().toLowerCase()
  if (['completed', 'succeeded', 'success', 'published'].includes(normalized)) return 'published'
  if (['failed', 'error'].includes(normalized)) return 'failed'
  if (['cancelled', 'canceled'].includes(normalized)) return 'cancelled'
  if (['processing', 'running', 'publishing'].includes(normalized)) return 'publishing'
  if (normalized === 'scheduled') return 'scheduled'
  if (['queued', 'pending', 'created'].includes(normalized)) return 'queued'
  return current
}
function responseStatus(response: any, job: any) {
  return response?.status || response?.data?.status || job?.state || job?.status || response?.data?.job?.state || response?.data?.job?.status
}
/** 图文走 CreatOK：逐张上传成素材 → 提交。和视频不同，状态照实记（定时的是「已排期」，不是「已发布」）。 */
/** 不挂车的只有云手机能发；带货授权的号直接说清楚，不去猜平台的字段 */
function assertDailyChannel(task: CreatokPublishTask) {
  if (task.noCart && !isPhotoPost(task) && !canPostDaily(task.connectionUid)) throw publishError('no_cart_channel', DAILY_CHANNEL_MESSAGE)
}

async function submitCreatokPhoto(client: ReturnType<typeof createCreatokClient>, task: CreatokPublishTask): Promise<CreatokPublishTask> {
  assertPhotoReady(task)
  // 图多上传慢，先多留点时间，免得传完才发现过点
  assertScheduleLead(task.scheduleAt, SCHEDULE_MIN_LEAD_MS + SCHEDULE_SUBMIT_BUFFER_MS)
  const keys = await withPreparedPhotos(task, async (path, index) => {
    const key = findVideoAsset(await client.imageAsset(path))?.object_key
    if (!key) throw publishError('photo_upload', `第 ${index + 1} 张图上传后没有拿到 object_key`, { n: index + 1 })
    return String(key)
  })
  assertScheduleLead(task.scheduleAt, SCHEDULE_MIN_LEAD_MS + 5_000)
  const response = await client.submit(JSON.stringify(toCreatokPhotoEnvelope(task, keys, selectedMusic(task))), task.operationId)
  const job = response?.data?.job || response?.job || {}
  const jobId = job.job_id || job.jobId || response?.data?.job_id || response?.job_id
  if (!jobId) throw Object.assign(publishError('maybe_sent', 'CreatOK submit returned no job_id'), { metadata: { message: 'CreatOK 没有返回任务编号，请先到 CreatOK 看看发出去没有', result_unknown: true } })
  return await creatokPublisherRepo.upsert({ ...task, assetId: keys[0], remoteJobId: String(jobId), ...photoJobPatch(response, job, 'queued'), updatedAt: Date.now() })
}
function photoJobPatch(response: any, job: any, fallback: CreatokPublishTask['state']): Pick<CreatokPublishTask, 'state' | 'error'> {
  const remote = String(responseStatus(response, job) || '').toLowerCase()
  const state = remote === 'post_pending' || remote === 'prechecking' ? 'publishing' : resolvePublishState(remote, fallback)
  if (job.result_unknown) return { state: 'result_unknown', error: errorDetails({ message: job.fail_reason || job.reason }) }
  if (state !== 'failed' && state !== 'cancelled') return { state, error: undefined }
  return { state, error: errorDetails({ message: job.fail_reason || job.reason || response?.message, metadata: { request_id: response?.request_id, reason: job.reason, stage: job.stage } }) }
}
function errorDetails(error: any, fallback = 'CreatOK publish failed') {
  const metadata = error?.metadata && typeof error.metadata === 'object' ? error.metadata : {}
  const message = String(metadata.message || error?.message || fallback)
  const wrapped = isPhotoPermissionError({ reason: metadata.reason, message })
    ? { code: 'photo_permission' as const, message: '这个账号没有开通 TikTok 的「图文挂商品」权限，所以没发出去。图片和商品都没问题，换一个有权限的账号再发就行。' }
    : isShowcaseRefusal({ message })
    ? { code: 'showcase' as const, message: `这个号的橱窗里没有这款商品，所以没发出去。先在 TikTok 把它加进这个号的橱窗，再重新提交。（${message}）` }
    : /product link title contains offensive language/i.test(message)
    ? { code: 'link_title' as const, message: `商品链接文字被 TikTok 判为含违规词，请在「批量编辑 → 关联商品 → 商品链接文字」里改写后重新提交。（${message}）` }
    : null
  return {
    ...(wrapped ? { ...wrapped, detail: message } : { message, ...publishErrorCode(error) }),
    reason: metadata.reason,
    stage: metadata.stage,
    requestId: metadata.request_id || metadata.requestId,
    resultUnknown: metadata.result_unknown ?? metadata.resultUnknown,
    ...(metadata.job_id ? { jobId: String(metadata.job_id) } : {}),
  }
}
/** 平台明说没收的：说了结果是确定的，或是认得的几种拒绝。超时、断线、没带说法的都不算 */
function refusedClearly(error: any) {
  const metadata = error?.metadata && typeof error.metadata === 'object' ? error.metadata : {}
  const message = String(metadata.message || error?.message || '')
  if (metadata.job_id || metadata.result_unknown === true) return false
  return metadata.result_unknown === false || isShowcaseRefusal({ message }) || isPhotoPermissionError({ reason: metadata.reason, message }) || /product link title contains offensive language/i.test(message)
}
/** 提交出错时分清楚：没交出去的（能再发）、说不准的（不能再发，免得发两条） */
export function submitFailure(error: any, handed: boolean, before?: CreatokPublishTask['error']): Pick<CreatokPublishTask, 'state' | 'error'> & { remoteJobId?: string } {
  const details = errorDetails(error)
  if (handed && !refusedClearly(error)) return { state: 'result_unknown', error: { ...details, resultUnknown: true }, ...(details.jobId ? { remoteJobId: details.jobId } : {}) }
  // 上一次失败说不准的，这次没交出去也不能证明上次没发
  const clean = !before || before.notSent || isShowcaseRefusal(before)
  return { state: details.resultUnknown ? 'result_unknown' : 'failed', error: { ...details, ...(clean && !details.resultUnknown ? { notSent: true as const } : {}) } }
}
/** 记住哪个文件哪天发在哪个号，以后同一个文件不重复发；记不下来不影响这次发布 */
async function rememberSent(tasks: CreatokPublishTask[]) {
  try { await (await import('../ai-manager/manualPublish')).manualPublish.sent(tasks) } catch (error: any) { console.warn('[tiktok-publisher] sent file not remembered', error?.message || error) }
}

export const creatokPublisherService = {
  async credentialStatus() { const key = await getKey(); return { configured: Boolean(key), masked: key ? `${key.slice(0, 4)}...${key.slice(-4)}` : '' } },
  async saveCredential(apiKey: string) { if (!isRuntimeEncryptionAvailable()) throw new Error('Secure storage is unavailable'); const value = encryptRuntimeString(String(apiKey || '').trim()); if (!value) throw new Error('Secure storage is unavailable'); await writeJsonFile(credentialPath(), { value }); return this.credentialStatus() },
  async clearCredential() { await writeJsonFile(credentialPath(), {}); return { configured: false, masked: '' } },
  async testCredential() { const key = await getKey(); if (!key) throw publishError('api_key', 'Creatok API key is not configured'); return await createCreatokClient(key).doctor() },
  /** 发布账号：CreatOK 授权的 TikTok 号 + GeeLark 云手机（每个开启的平台一个）。任一边能用就返回。 */
  async connections() {
    const key = await getKey()
    const geelarkOn = (await geelarkPublisher.status()).configured
    if (!key && !geelarkOn) throw publishError('api_key', 'Creatok API key is not configured')
    const [creatok, geelark] = await Promise.allSettled([key ? this.creatokConnections(key) : Promise.resolve([]), geelarkPublisher.connections()])
    if (creatok.status === 'rejected' && (!geelarkOn || geelark.status === 'rejected')) throw creatok.reason
    if (geelark.status === 'rejected') {
      if (!key) throw geelark.reason
      console.warn('[tiktok-publisher] GeeLark phones unavailable', geelark.reason)
    }
    return [...(creatok.status === 'fulfilled' ? creatok.value : []), ...(geelark.status === 'fulfilled' ? geelark.value : [])]
  },
  async creatokConnections(key: string) {
    const client = createCreatokClient(key)
    try {
      return listFrom(await client.connections(), 'connections', 'items', 'accounts').map(normalizeConnection).filter((item: any) => item.uid)
    } catch (filteredError: any) {
      // Some Creatok API versions reject capability filtering although they support connection discovery.
      try {
        return listFrom(await client.connections(''), 'connections', 'items', 'accounts').map(normalizeConnection).filter((item: any) => item.uid)
      } catch (fallbackError: any) {
        throw new Error(fallbackError?.message || filteredError?.message || 'Unable to load Creatok connections')
      }
    }
  },
  async productsPage(connection?: string, options: ProductListOptions = {}) {
    // GeeLark 云手机账号没有 CreatOK 商品列表：用软件已知的 TikTok Shop 商品，也能直接填商品 ID
    if (isGeelarkAccount(connection)) {
      const { productSpine } = await import('../content-hub/productSpine')
      const known = (await productSpine.listChannelProducts()).map((item) => ({ id: item.id, title: item.title || item.id, imageUrl: item.imageUrl || '', image: item.imageUrl || '' }))
      // 商品库里绑定过店铺商品 ID 的，用商品库的名字补上
      const { productCodesService } = await import('../product-codes/service')
      for (const product of await productCodesService.linkedProducts().catch(() => [])) {
        for (const id of product.tiktokProductIds || []) {
          const existing = known.find((item) => item.id === id)
          if (!existing) known.push({ id, title: product.name, imageUrl: '', image: '' })
          else if (existing.title === id) existing.title = product.name
        }
      }
      const items = filterKnownProducts(known, options.query)
      return { items, nextPageToken: undefined, totalCount: items.length }
    }
    const key = await getKey()
    if (!key) throw publishError('api_key', 'Creatok API key is not configured')
    if (!connection) return { items: [], nextPageToken: undefined, totalCount: 0 }
    const result = await createCreatokClient(key).products(connection, options)
    const items = listFrom(result, 'products', 'items').map(normalizeProduct).filter((item: any) => item.id)
    const nextPageToken = valueFrom(result, ['next_page_token', 'nextPageToken', 'page_token', 'pageToken'])
    const totalValue = valueFrom(result, ['total_count', 'totalCount', 'total'])
    const totalCount = Number.isFinite(Number(totalValue)) ? Number(totalValue) : undefined
    return { items, nextPageToken: nextPageToken ? String(nextPageToken) : undefined, ...(totalCount === undefined ? {} : { totalCount }) }
  },
  async products(connection?: string) { return (await this.productsPage(connection, { pageSize: 100 })).items },
  async music(query: string, connection?: string) { if (isGeelarkAccount(connection)) return []; const key = await getKey(); if (!key) throw publishError('api_key', 'Creatok API key is not configured'); if (!connection) return []; const result = await createCreatokClient(key).music(query, connection); return listFrom(result, 'music', 'items', 'results', 'music_items', 'musicItems', 'music_results', 'musicResults').map(normalizeMusic).filter((item: any) => item.id) },
  /** 当地爆款视频正在用的音乐，播放高的在前 */
  async trendingMusic(connection: string) {
    if (!connection || isGeelarkAccount(connection)) return []
    const { hitMusic } = await import('../content-hub/hitMusic')
    const { ready, later } = await hitMusic.warm('VN', connection, 4)
    if (!ready.length && later) throw new Error('TikTok 音乐库这会儿查不了，过 20 分钟再点一次')
    return ready
  },
  /** 一页 CreatOK 发布记录（只读）；没填密钥返回 null */
  async jobHistory(connection: string, options: { page: number; createdAfterMs: number; createdBeforeMs: number }) {
    const key = await getKey()
    if (!key) return null
    const data = payload(await createCreatokClient(key).jobs(connection, options)) as { tasks?: unknown; has_more?: unknown }
    if (!Array.isArray(data.tasks)) throw new Error('CreatOK 没有返回发布记录')
    return { rows: data.tasks as import('./postCheck').CreatokJobRow[], more: data.has_more === true }
  },
  /** GeeLark 任务：查云端状态（等待/执行中/完成/失败） */
  async refreshGeelark() {
    const tasks = (await creatokPublisherRepo.list()).filter((task) => isGeelarkAccount(task.connectionUid) && task.remoteJobId && ['scheduled', 'publishing', 'queued'].includes(task.state))
    if (!tasks.length) return
    try {
      const updates = await geelarkPublisher.refresh(tasks)
      for (const task of tasks) {
        const patch = updates.get(String(task.remoteJobId))
        if (patch && (patch.state !== task.state || patch.error)) await creatokPublisherRepo.upsert({ ...task, ...patch, updatedAt: Date.now() })
      }
    } catch (error) {
      console.warn('[tiktok-publisher] GeeLark refresh failed', error)
    }
  },
  async listTasks() { const tasks = await linkTaskProducts(await creatokPublisherRepo.list()); queuePosterGeneration(tasks); publishMatrixService.resumePending(tasks); publishLocalizeService.resumePending(tasks); return tasks },
  async removeTask(id: string) {
    const normalizedId = String(id || '').trim()
    if (!normalizedId) throw new Error('Publisher task id is required')
    const task = await creatokPublisherRepo.get(normalizedId)
    if (task?.state === 'uploading') throw new Error('这条正在交给平台，等它交完再删')
    const removed = await creatokPublisherRepo.remove(normalizedId)
    if (removed) await publishMatrixService.cleanupTaskFiles(task)
    return { removed }
  },
  async updateTask(id: string, patch: Partial<CreatokPublishTask>) { const task = await creatokPublisherRepo.get(id); if (!task || ['published', 'uploading', 'queued', 'scheduled', 'publishing'].includes(task.state)) throw new Error('Only draft or failed tasks can be edited'); if (isPhotoPost(task)) return creatokPublisherRepo.upsert({ ...mergePhotoPatch(task, patch), id: task.id, updatedAt: Date.now() }); /* 你给日常的片子关联了商品，就是要挂车 */ return creatokPublisherRepo.upsert({ ...task, ...(patch.productId ? { noCart: undefined } : {}), ...patch, ...(task.speech ? { speech: true as const, music: undefined } : {}), id: task.id, updatedAt: Date.now() }) },
  /** 新建或修改一条图文；没填完也能先存草稿，提交时再检查 */
  async savePhotoPost(input: Partial<CreatokPublishTask> & { photoPaths: string[] }) {
    const { id, kind: _kind, photoPaths, photoMode, photoProducts, connectionUid, connectionName, videoTitle, description, scheduleAt, aiGenerated, localProductId, sourceRef, music } = input
    const paths = (photoPaths || []).filter(Boolean)
    if (!paths.length) throw new Error('请先选图片')
    const lost = paths.findIndex((path) => !existsSync(path))
    if (lost >= 0) throw new Error(`第 ${lost + 1} 张图找不到了，请换一张`)
    const patch: Partial<CreatokPublishTask> = { photoPaths: paths, photoMode, photoProducts: photoProducts || [], connectionUid: connectionUid || undefined, connectionName: connectionName || undefined, videoTitle, description, scheduleAt: scheduleAt || undefined, aiGenerated: Boolean(aiGenerated) }
    if (id) return await this.updateTask(id, patch)
    const now = Date.now()
    const base: CreatokPublishTask = { id: randomUUID(), kind: 'photo', sourceVideoPath: '', ...newOperationKeys(), state: 'draft', localProductId, sourceRef, music, createdAt: now, updatedAt: now }
    return await creatokPublisherRepo.upsert(mergePhotoPatch(base, patch))
  },
  async createDrafts(input: { items: Array<{ taskId: string; shotId: string }>; defaults?: Partial<CreatokPublishTask> }) { const created: CreatokPublishTask[] = []; for (const item of input.items) { const task = await tiktokCreativeStudioRepo.get(item.taskId); const shot = task?.shots.find((s) => s.shotId === item.shotId); const source = shot?.subtitleVideoPath || shot?.resultVideoPath; if (!task || !shot || shot.status !== 'completed' || !source || !existsSync(source)) throw new Error(`Video is not ready: ${item.shotId}`); const keys = newOperationKeys(); created.push({ sourceTaskId: task.id, sourceShotId: shot.shotId, sourceVideoPath: source, posterPath: shot.posterPath, localProductId: task.productId || undefined, operationId: keys.operationId, idempotencyKey: keys.idempotencyKey, state: 'draft', createdAt: Date.now(), updatedAt: Date.now(), ...await withStory(source, input.defaults), id: randomUUID() }) } const saved = await creatokPublisherRepo.upsertMany(created); queuePosterGeneration(saved); return saved },
  async createDraftsFromPaths(input: { paths: string[]; defaults?: Partial<CreatokPublishTask> }) { const created: CreatokPublishTask[] = []; for (const source of input.paths || []) { if (!existsSync(source)) throw new Error(`Video is not available: ${source}`); const keys = newOperationKeys(); created.push({ sourceVideoPath: source, operationId: keys.operationId, idempotencyKey: keys.idempotencyKey, state: 'draft', createdAt: Date.now(), updatedAt: Date.now(), ...await withStory(source, input.defaults), id: randomUUID() }) } const saved = await creatokPublisherRepo.upsertMany(created); queuePosterGeneration(saved); return saved },
  async precheck(ids: string[]) { const key = await getKey(); const result = []; for (const id of ids) { const task = await creatokPublisherRepo.get(id); if (!task || ['published', 'uploading', 'result_unknown'].includes(task.state)) continue; const next = { ...task, state: 'prechecking' as const, updatedAt: Date.now() }; await creatokPublisherRepo.upsert(next); try { assertVariantReady(task); assertLocalizeReady(task); await assertStoryFilm(task); if (isPhotoPost(task)) { assertPhotoReady(task); if (!key && !isGeelarkAccount(task.connectionUid)) throw publishError('api_key', 'Creatok API key is not configured') } else if (!task.sourceVideoPath || !existsSync(task.sourceVideoPath)) throw publishError('video_missing', 'Video source is not available'); if (!task.connectionUid) throw publishError('account', 'TikTok account is not selected'); assertDailyChannel(task); if (isGeelarkAccount(task.connectionUid)) { geelarkPublisher.validate(task) } else if (!isPhotoPost(task)) { if (!key) throw publishError('api_key', 'Creatok API key is not configured'); if (!task.productId) throw publishError('product', 'TikTok Shop product is not selected'); if (!buildProductLinkTitle(task)) throw publishError('product', 'TikTok Shop product title is required'); if (!task.videoTitle?.trim()) throw publishError('title', 'Video title is required') } assertScheduleLead(task.scheduleAt, 2 * SCHEDULE_MIN_LEAD_MS); result.push(await creatokPublisherRepo.upsert({ ...next, state: 'ready', precheck: { ok: true }, updatedAt: Date.now() })) } catch (error: any) { result.push(await creatokPublisherRepo.upsert({ ...next, state: 'failed', error: { message: error.message, ...(error.metadata || {}), ...publishErrorCode(error) }, updatedAt: Date.now() })) } } return result },
  async submit(ids: string[]) { const same = sameActor(); await assertOnDuty(); let offDuty: OffDutyError | undefined; const key = await getKey(); const creatok = key ? testClient?.client ?? createCreatokClient(key) : null; let handed = false; let hand = async () => {}; /* 真要交之前先记下「正在交」：中途软件被关，下次打开不会再交一次 */ const client = creatok && { ...creatok, submit: async (...args: Parameters<typeof creatok.submit>) => { await hand(); return creatok.submit(...args) } }; const result = []; for (const id of ids) { /* 提交到一半换人登录了：剩下的不替他发 */ if (!same()) break; const task = await creatokPublisherRepo.get(String(id)); if (!task || ['published', 'uploading', 'queued', 'scheduled', 'publishing', 'result_unknown'].includes(task.state)) continue; handed = false; const submitTask = dailyPost({ ...task }); hand = async () => { await assertOnDuty(); /* 上传要好一会儿：这期间可能点了重做 */ await assertStoryFilm(submitTask); await creatokPublisherRepo.upsert({ ...submitTask, state: 'uploading', updatedAt: Date.now() }); handed = true }; if (submitTask.state === 'failed' || submitTask.state === 'cancelled') { const keys = newOperationKeys(); Object.assign(submitTask, keys, { remoteJobId: undefined, assetId: undefined, preparedVideo: undefined, error: undefined, updatedAt: Date.now() }); await creatokPublisherRepo.upsert(submitTask) } try { assertVariantReady(submitTask); assertLocalizeReady(submitTask); await assertStoryFilm(submitTask); assertDailyChannel(submitTask); if (isGeelarkAccount(submitTask.connectionUid)) { result.push(await creatokPublisherRepo.upsert({ ...submitTask, ...(await geelarkPublisher.submit(submitTask, hand)), updatedAt: Date.now() })); continue } if (!client) throw publishError('api_key', 'Creatok API key is not configured'); if (isPhotoPost(submitTask)) { result.push(await submitCreatokPhoto(client, submitTask)); continue } if (!buildProductLinkTitle(submitTask)) throw publishError('product', 'TikTok Shop product title is required'); assertScheduleLead(submitTask.scheduleAt, SCHEDULE_MIN_LEAD_MS + SCHEDULE_SUBMIT_BUFFER_MS); const uploaded = await client.asset(submitTask.sourceVideoPath); const asset = await normalizeVideoAsset(uploaded, submitTask.sourceVideoPath); if (!asset) throw publishError('upload', 'CreatOK asset upload did not return a usable object_key'); const prepared = submitTask.connectionUid ? await client.prepareVideo(submitTask.connectionUid, JSON.stringify(asset), submitTask.operationId) : undefined; assertScheduleLead(submitTask.scheduleAt, SCHEDULE_MIN_LEAD_MS + 5_000); const response = await client.submit(JSON.stringify(toCreatokEnvelope(submitTask, prepared)), submitTask.operationId); const job = response?.data?.job || response?.job || {}; const jobId = response?.job_id || response?.jobId || response?.id || response?.task_id || response?.data?.job_id || response?.data?.jobId || response?.data?.id || response?.data?.task_id || job.job_id || job.jobId; if (!jobId) throw publishError('maybe_sent', 'CreatOK submit returned no job_id'); const remoteState = String(responseStatus(response, job) || '').toLowerCase(); if (remoteState === 'failed' || remoteState === 'cancelled' || remoteState === 'canceled') { const details = errorDetails({ message: job.fail_reason || job.reason || response?.message, metadata: { ...(response?.error || {}), request_id: response?.request_id, reason: job.reason || response?.error?.reason, stage: job.stage || response?.error?.stage, result_unknown: job.result_unknown || response?.error?.result_unknown } }); result.push(await creatokPublisherRepo.upsert({ ...submitTask, assetId: asset.object_key, preparedVideo: prepared, remoteJobId: String(jobId), state: details.resultUnknown ? 'result_unknown' : 'failed', error: details, updatedAt: Date.now() })); continue } result.push(await creatokPublisherRepo.upsert({ ...submitTask, assetId: asset.object_key, preparedVideo: prepared, remoteJobId: String(jobId), state: 'published', updatedAt: Date.now() })) } catch (error: any) { if (error instanceof OffDutyError) { /* 传完才发现不归这台发：放回原样，后面的也不交 */ await creatokPublisherRepo.upsert(task); offDuty = error; break } const failure = submitFailure(error, handed, task.error); const details = failure.error; console.error('[tiktok-publisher] submit failed', { taskId: submitTask.id, operationId: submitTask.operationId, remoteJobId: submitTask.remoteJobId, error: details }); result.push(await creatokPublisherRepo.upsert({ ...submitTask, ...failure, updatedAt: Date.now() })) } } await photoPicksService.sync(result); await rememberSent(result); if (offDuty) throw offDuty; return result },
  async refresh() { await this.refreshGeelark(); const key = await getKey(); if (!key) { const tasks = await linkTaskProducts(await creatokPublisherRepo.list()); await photoPicksService.sync(tasks); queuePosterGeneration(tasks); return tasks } const client = createCreatokClient(key); const tasks = await creatokPublisherRepo.list(); queuePosterGeneration(tasks); publishMatrixService.resumePending(tasks); publishLocalizeService.resumePending(tasks); for (const task of tasks) if (task.remoteJobId && !isGeelarkAccount(task.connectionUid) && !['published', 'failed', 'cancelled', 'result_unknown'].includes(task.state)) { try { const response = await client.status(task.remoteJobId, task.operationId); const job = response?.data?.job || response?.job || {}; if (isPhotoPost(task)) { await creatokPublisherRepo.upsert({ ...task, ...photoJobPatch(response, job, task.state), updatedAt: Date.now() }); continue } const remote = String(responseStatus(response, job) || '').toLowerCase(); const state = ['queued', 'pending', 'created', 'scheduled', 'processing', 'running', 'publishing'].includes(remote) ? 'published' : resolvePublishState(remote, task.state); const error = state === 'failed' || state === 'cancelled' ? errorDetails({ message: job.fail_reason || job.reason || response?.message, metadata: { ...(response?.error || {}), request_id: response?.request_id, reason: job.reason || response?.error?.reason, stage: job.stage || response?.error?.stage, result_unknown: job.result_unknown || response?.error?.result_unknown } }) : state === 'published' ? undefined : task.error; await creatokPublisherRepo.upsert({ ...task, state, error, updatedAt: Date.now() }) } catch (error: any) { if (isPhotoPost(task)) { console.warn('[tiktok-publisher] photo status unavailable', { taskId: task.id, message: error?.message }); continue /* 查不到状态不等于没发出去，标成失败会让人重发 */ } const details = errorDetails(error, 'Unable to refresh CreatOK publish status'); console.error('[tiktok-publisher] refresh failed', { taskId: task.id, operationId: task.operationId, remoteJobId: task.remoteJobId, error: details }); await creatokPublisherRepo.upsert({ ...task, state: 'failed', error: details, updatedAt: Date.now() }) } } const latest = await creatokPublisherRepo.list(); await photoPicksService.sync(latest); return linkTaskProducts(latest) },
}
