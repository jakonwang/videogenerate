import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { productsRepo } from '../products/repo'
import { cloneRepo } from '../clone/repo'
import { cloneService } from '../clone/service'
import type { Product } from '../products/types'
import {
  CLIP_ROLES,
  CORE_CLIP_ROLES,
  effectiveClipRole,
  type ClipOrigin,
  type ClipRole,
  type MixPoolOverview,
  type MixPoolProgress,
  type PoolClip,
  type PoolSource,
  type PoolSourceKind,
} from '../../../shared/mixPool'
import { mixPoolFramesDir, mixPoolRepo } from './repo'
import { splitSourceIntoClips } from './splitter'
import { groupScenes } from './sceneGroup'
import { MIN_GOOD_SEC, compareWithReference, matchKindOf, shouldAutoExclude, type MatchVerdict } from './matchCheck'
import { effectiveModel, heuristicTags, productReferenceImage, resolveVisionTarget, tagClipBatchWithAi, TAG_BATCH_SIZE } from './tagger'

const VIDEO_EXT = /\.(mp4|mov|m4v|webm|mkv)$/i

type ProgressListener = (p: MixPoolProgress) => void
let progressListener: ProgressListener | null = null
/** One running job per product; a second request while running is a no-op. */
const running = new Map<string, Promise<void>>()
let stuckReset: Promise<void> | null = null

function emit(p: MixPoolProgress) {
  try {
    progressListener?.(p)
  } catch {
    /* renderer gone */
  }
}

async function getProduct(productId: string): Promise<Product> {
  const product = (await productsRepo.list()).find((p) => p.id === productId)
  if (!product) throw new Error('未找到商品')
  return product
}

function newSource(productId: string, kind: PoolSourceKind, filePath: string, origin: ClipOrigin, ref?: string): PoolSource {
  const now = Date.now()
  return {
    id: randomUUID(),
    productId,
    kind,
    filePath,
    fileName: basename(filePath),
    origin,
    ref,
    status: 'pending',
    clipCount: 0,
    createdAt: now,
    updatedAt: now,
  }
}

export type LinkedScan = Record<'product_asset' | 'clone_output' | 'creative_studio' | 'muse_studio' | 'live_photo', number>

/**
 * Every video already tied to the product anywhere in the app:
 * product segment footage, finished AI clone videos, TikTok creative-studio shots and Live Photo motion videos.
 * Each module is read independently so one broken store doesn't hide the others.
 */
async function collectLinkedSources(product: Product): Promise<{ sources: PoolSource[]; scan: LinkedScan }> {
  const out: PoolSource[] = []
  const scan: LinkedScan = { product_asset: 0, clone_output: 0, creative_studio: 0, muse_studio: 0, live_photo: 0 }
  const push = (kind: PoolSourceKind, fp: string | undefined, origin: ClipOrigin, ref?: string) => {
    const p = String(fp || '')
    if (!p || !VIDEO_EXT.test(p) || !existsSync(p)) return
    out.push(newSource(product.id, kind, p, origin, ref))
    scan[kind as keyof LinkedScan]++
  }

  for (const [segment, assets] of Object.entries(product.assets ?? {})) {
    for (const a of assets ?? []) push('product_asset', a?.filePath, 'real', segment)
  }
  try {
    for (const project of await cloneRepo.listProjects()) {
      if (project.productId === product.id) push('clone_output', (project as any).finalCompose?.outputPath, 'ai', project.id)
    }
  } catch {
    /* clone store unavailable */
  }
  try {
    const { tiktokCreativeStudioRepo } = await import('../tiktok-creative-studio/repo')
    for (const task of await tiktokCreativeStudioRepo.list()) {
      if (task.productId !== product.id) continue
      // The clean render first: burned-in subtitles would clash with the mix's own captions.
      for (const shot of task.shots ?? []) push('creative_studio', shot.resultVideoPath || shot.subtitleVideoPath, 'ai', `${task.id}:${shot.shotId}`)
    }
  } catch {
    /* creative studio store unavailable */
  }
  try {
    const { museCreativeStudioService } = await import('../muse-creative-studio/service')
    for (const job of (await museCreativeStudioService.listJobs()).jobs) {
      if (job.productId === product.id && job.status === 'completed') push('muse_studio', job.result?.videoPath || job.subtitleVideoPath, 'ai', job.id)
    }
  } catch {
    /* muse studio store unavailable */
  }
  try {
    const { livePhotoRepo } = await import('../live-photo/repo')
    for (const item of await livePhotoRepo.list()) {
      if (item.productId !== product.id) continue
      push('live_photo', item.motionVideoPath || item.originalMotionVideoPath, 'ai', item.id)
    }
  } catch {
    /* live photo store unavailable */
  }
  return { sources: out, scan }
}

/**
 * Live Photo videos: the「不像原款」mark lives on the Live Photo item (set from either page), so read it fresh
 * and attach the still each video was made from for side-by-side comparison.
 */
async function withLivePhotoState(sources: PoolSource[]): Promise<PoolSource[]> {
  if (!sources.some((s) => s.kind === 'live_photo')) return sources
  let byId = new Map<string, { mixExcluded?: boolean; generatedStillPath?: string; mixCheck?: { same: boolean; reason: string; goodUntilSec?: number } }>()
  try {
    const { livePhotoRepo } = await import('../live-photo/repo')
    byId = new Map((await livePhotoRepo.list()).map((item) => [item.id, item]))
  } catch {
    return sources
  }
  return sources.map((s) => {
    if (s.kind !== 'live_photo') return s
    const item = s.ref ? byId.get(s.ref) : undefined
    const still = String(item?.generatedStillPath || '').trim()
    const check = item?.mixCheck
    return {
      ...s,
      mismatch: Boolean(item?.mixExcluded),
      refImagePath: still && existsSync(still) ? still : undefined,
      // 软件比对说变了款：停用时显示原因；用户手动恢复后也留着原因，方便再看
      mismatchReason: check && !check.same ? check.reason : undefined,
      // 后半段变了款：只用前面对的那几秒（用户手动恢复过的听用户的）
      goodUntilSec: check && !check.same && item?.mixExcluded !== false && (check.goodUntilSec ?? 0) >= MIN_GOOD_SEC ? check.goodUntilSec : undefined,
      // 比对说一致，或用户自己看过恢复的，才算确认是同一款
      matchVerified: check?.same === true || item?.mixExcluded === false,
    }
  })
}

/** Shots that may go into an edit: not switched off, and not from a video marked「不像原款」. */
export function usablePoolClips(sources: PoolSource[], clips: PoolClip[]) {
  const off = new Set(sources.filter((s) => s.mismatch).map((s) => s.id))
  return clips.filter((c) => !c.disabled && !off.has(c.sourceId))
}

function buildOverview(productId: string, sources: PoolSource[], clips: PoolClip[]): MixPoolOverview {
  const usable = usablePoolClips(sources, clips)
  const liveSources = sources.filter((s) => s.kind === 'live_photo')
  const byRole = CLIP_ROLES.map((role) => {
    const list = usable.filter((c) => effectiveClipRole(c) === role)
    return {
      role,
      count: list.length,
      realCount: list.filter((c) => c.origin === 'real').length,
      totalSec: Math.round(list.reduce((s, c) => s + c.durationSec, 0) * 10) / 10,
    }
  })
  const tagged = usable.filter((c) => effectiveClipRole(c))
  return {
    productId,
    sources: sources.sort((a, b) => b.createdAt - a.createdAt),
    clips: clips.sort((a, b) => (a.sourceId === b.sourceId ? a.startSec - b.startSec : a.createdAt - b.createdAt)),
    stats: {
      sourceCount: sources.length,
      clipCount: usable.length,
      taggedCount: tagged.length,
      realCount: usable.filter((c) => c.origin === 'real').length,
      aiCount: usable.filter((c) => c.origin === 'ai').length,
      byRole,
      // 镜头缺口是对单个商品说的，看全部商品时不算
      missingRoles: productId && tagged.length ? CORE_CLIP_ROLES.filter((r) => !byRole.find((x) => x.role === r)?.count) : [],
      mismatchCount: usable.filter((c) => c.tags?.matchesProduct === false && !c.roleOverride).length,
      livePhoto: liveSources.length ? { sources: liveSources.length, mismatched: liveSources.filter((s) => s.mismatch).length } : undefined,
    },
  }
}

async function splitPending(productId: string) {
  const { sources } = await mixPoolRepo.listByProduct(productId)
  const pending = sources.filter((s) => s.status === 'pending')
  for (let i = 0; i < pending.length; i++) {
    const src = pending[i]!
    emit({ productId, phase: 'split', done: i, total: pending.length, message: src.fileName })
    await mixPoolRepo.patchSource(src.id, { status: 'splitting', error: undefined })
    try {
      const { clips, meta } = await splitSourceIntoClips(src)
      await mixPoolRepo.replaceSourceClips(src.id, clips, { ...meta, status: 'ready', error: undefined })
    } catch (e: any) {
      await mixPoolRepo.patchSource(src.id, { status: 'failed', error: String(e?.message ?? e).slice(0, 300) })
    }
  }
  if (pending.length) emit({ productId, phase: 'split', done: pending.length, total: pending.length })
}

async function tagUntagged(productId: string, opts: { clipIds?: string[]; force?: boolean }) {
  const product = await getProduct(productId)
  const { sources, clips } = await mixPoolRepo.listByProduct(productId)
  const wanted = opts.clipIds?.length ? new Set(opts.clipIds) : null
  const queue = clips.filter((c) => (wanted ? wanted.has(c.id) : true) && (opts.force || c.tagStatus === 'untagged' || c.tagStatus === 'failed'))
  if (!queue.length) return
  const sourceById = new Map(sources.map((s) => [s.id, s]))

  let target = null
  try {
    target = resolveVisionTarget(await cloneService.getModelCredentials())
  } catch {
    target = null
  }

  const referenceImagePath = target ? await productReferenceImage(product) : null
  let done = 0
  emit({ productId, phase: 'tag', done, total: queue.length, message: target ? `AI: ${target.model}` : '规则识别' })
  for (let i = 0; i < queue.length; i += TAG_BATCH_SIZE) {
    const batch = queue.slice(i, i + TAG_BATCH_SIZE)
    await mixPoolRepo.patchClips(batch.map((c) => ({ id: c.id, patch: { tagStatus: 'tagging' as const } })))
    let aiTags: Array<ReturnType<typeof heuristicTags> | null> = batch.map(() => null)
    let aiError = ''
    if (target) {
      try {
        aiTags = await tagClipBatchWithAi({ target, product, clips: batch, referenceImagePath })
      } catch (e: any) {
        aiError = String(e?.message ?? e).slice(0, 300)
      }
    }
    await mixPoolRepo.patchClips(
      batch.map((clip, k) => {
        const tags = aiTags[k]
        if (tags) return { id: clip.id, patch: { tags, tagStatus: 'tagged' as const, tagProvider: `ai:${effectiveModel(target!)}`, tagError: undefined } }
        if (target && aiError) {
          // Keep a usable rule-based guess but flag it, so a retry can upgrade it to AI tags.
          return { id: clip.id, patch: { tags: heuristicTags(clip, sourceById.get(clip.sourceId)), tagStatus: 'failed' as const, tagProvider: 'heuristic', tagError: aiError } }
        }
        return { id: clip.id, patch: { tags: heuristicTags(clip, sourceById.get(clip.sourceId)), tagStatus: 'tagged' as const, tagProvider: 'heuristic', tagError: target ? '模型未返回该镜头' : undefined } }
      }),
    )
    done += batch.length
    emit({ productId, phase: 'tag', done, total: queue.length })
  }
}

/**
 * 图生视频和原图自动比对（每条只比一次）：明显变款的自动标「不像原款」。
 * 没有看图模型就跳过，留给人在素材池里看。用户手动恢复过（mixExcluded === false）的不再改。
 */
let compareOverride: ((source: PoolSource, clips: PoolClip[]) => Promise<MatchVerdict | null>) | null = null
/** 测试用：换掉看图模型 */
export function __setLivePhotoCompareForTest(fn: typeof compareOverride) {
  compareOverride = fn
}

async function checkLivePhotoMatches(productId: string) {
  const { sources, clips } = await mixPoolRepo.listByProduct(productId)
  const live = (await withLivePhotoState(sources)).filter((s) => s.kind === 'live_photo' && s.ref && s.refImagePath && s.status === 'ready')
  if (!live.length) return
  let target = null
  try {
    target = resolveVisionTarget(await cloneService.getModelCredentials())
  } catch {
    target = null
  }
  const compare = compareOverride ?? (target ? (s: PoolSource) => compareWithReference(target!, s, realPhoto, zoomedIds.has(s.ref!), undefined, undefined, kind) : null)
  if (!compare) return
  const { livePhotoRepo } = await import('../live-photo/repo')
  const product = await getProduct(productId).catch(() => null)
  const kind = matchKindOf(product)
  const realPhoto = product?.realPhotoPaths?.find((path) => existsSync(path))
  const todo = []
  const zoomedIds = new Set<string>()
  for (const s of live) {
    const item = await livePhotoRepo.get(s.ref!)
    if (item?.videoCloseUpZoom) zoomedIds.add(item.id)
    if (item && !item.mixCheck) todo.push({ source: s, item })
  }
  let done = 0
  for (const { source, item } of todo) {
    emit({ productId, phase: 'tag', done, total: todo.length, message: '和原图比对' })
    try {
      const verdict = await compare(source, clips.filter((c) => c.sourceId === source.id))
      if (verdict) {
        const fresh = (await livePhotoRepo.get(item.id)) ?? item
        const exclude = shouldAutoExclude(verdict) && fresh.mixExcluded !== false
        await livePhotoRepo.upsert({ ...fresh, mixCheck: { ...verdict, checkedAt: Date.now() }, ...(exclude ? { mixExcluded: true } : {}) })
      }
    } catch {
      // 比对失败不影响混剪，下次处理素材池再试
    }
    done += 1
  }
}

let groupOverride: ((sources: PoolSource[], clips: PoolClip[]) => Promise<Map<string, string>>) | null = null
/** 测试用：换掉看图模型 */
export function __setSceneGroupForTest(fn: typeof groupOverride) {
  groupOverride = fn
}

/**
 * 给图生视频分「同一个人、同一个地方」的组。有没分过的才做，并且全部重分一次，新来的才能并进已有的组。
 * 返回 false = 没分成（没有看图模型或调用失败），混剪会改出一镜到底。
 */
async function groupLivePhotoScenes(productId: string): Promise<boolean> {
  const { sources, clips } = await mixPoolRepo.listByProduct(productId)
  const live = sources.filter((s) => s.kind === 'live_photo' && s.status === 'ready' && existsSync(s.filePath))
  if (!live.some((s) => !s.sceneGroup)) return true
  try {
    // 用「一张图出一组镜头」做的：本来就是同一组，不用再看图认
    const { livePhotoRepo } = await import('../live-photo/repo')
    const known = new Map((await livePhotoRepo.list()).flatMap((item) => (item.shotGroup ? [[item.id, `shots:${item.shotGroup.id}`] as const] : [])))
    const made = live.filter((s) => s.ref && known.has(s.ref))
    if (made.length) await mixPoolRepo.patchSources(made.map((s) => ({ id: s.id, patch: { sceneGroup: known.get(s.ref!)! } })))
    const rest = live.filter((s) => !made.includes(s))
    if (!rest.some((s) => !s.sceneGroup)) return true
    const target = groupOverride ? null : resolveVisionTarget(await cloneService.getModelCredentials())
    if (!groupOverride && !target) return false
    emit({ productId, phase: 'tag', done: 0, total: 1, message: '按人物和地点分组' })
    const groups = groupOverride ? await groupOverride(rest, clips) : await groupScenes(target!, rest, clips, mixPoolFramesDir(productId, 'scene-sheets'))
    await mixPoolRepo.patchSources(rest.map((s) => ({ id: s.id, patch: { sceneGroup: groups.get(s.id) ?? s.id } })))
    return true
  } catch (e: any) {
    console.warn('[mix-pool] scene grouping failed:', String(e?.message ?? e).slice(0, 200))
    return false
  }
}

function runExclusive(productId: string, job: () => Promise<void>) {
  const existing = running.get(productId)
  if (existing) return existing
  const p = (async () => {
    try {
      await job()
    } finally {
      running.delete(productId)
      emit({ productId, phase: 'done', done: 0, total: 0 })
    }
  })()
  running.set(productId, p)
  return p
}

async function processProduct(productId: string) {
  await splitPending(productId)
  await tagUntagged(productId, {})
  await checkLivePhotoMatches(productId)
  await groupLivePhotoScenes(productId)
}

/** 「全部商品」里点处理：有待处理素材的商品一个接一个做，某个商品出错（例如商品已删除）不影响后面的 */
let processingAll: Promise<void> | null = null
async function processAllPending() {
  const { sources, clips } = await mixPoolRepo.listAll()
  const ids = new Set([
    ...sources.filter((s) => s.status === 'pending').map((s) => s.productId),
    ...clips.filter((c) => c.tagStatus === 'untagged').map((c) => c.productId),
  ])
  for (const productId of ids) {
    try {
      await runExclusive(productId, () => processProduct(productId))
    } catch {
      /* 继续下一个商品 */
    }
  }
}

async function ensureStuckReset() {
  stuckReset ??= mixPoolRepo.resetStuck().catch(() => undefined)
  await stuckReset
}

export const mixPoolService = {
  setProgressListener(fn: ProgressListener | null) {
    progressListener = fn
  },

  /** productId 传 '' = 全部商品 */
  async overview(productId: string): Promise<MixPoolOverview> {
    await ensureStuckReset()
    const all = await mixPoolRepo.listAll()
    const sources = await withLivePhotoState(all.sources)
    const productClipCounts: Record<string, number> = {}
    for (const clip of usablePoolClips(sources, all.clips)) productClipCounts[clip.productId] = (productClipCounts[clip.productId] ?? 0) + 1
    const mine = <T extends { productId: string }>(list: T[]) => (productId ? list.filter((x) => x.productId === productId) : list)
    return { ...buildOverview(productId, mine(sources), mine(all.clips)), productClipCounts }
  },

  /**
   * 「不像原款」: the Live Photo video's jewelry changed shape, so keep it out of every edit (or let it back in).
   * Stored on the Live Photo item; the pool reads it on every overview.
   */
  async setLivePhotoMismatch(itemId: string, mismatch: boolean) {
    const { livePhotoRepo } = await import('../live-photo/repo')
    const item = await livePhotoRepo.get(String(itemId || ''))
    if (!item) throw new Error('找不到这条图生视频')
    // 恢复写成 false：用户看过认为没问题，软件比对不再自动停用它
    const next = { ...item, mixExcluded: mismatch }
    await livePhotoRepo.upsert(next)
    // 爆款拍法：恢复了这段，三段凑齐就补剪
    if (!mismatch) (await import('../live-photo/hitVideo')).queueHitCut(next)
    return { id: item.id, mixExcluded: Boolean(next.mixExcluded) }
  },

  /** 出方案前补分组（以前处理过的素材没有分组） */
  ensureSceneGroups: (productId: string) => groupLivePhotoScenes(productId),

  isRunning(productId: string) {
    return productId ? running.has(productId) : running.size > 0 || Boolean(processingAll)
  },

  /** Pulls in product footage + AI clone outputs not yet in the pool. */
  async syncLinked(productId: string) {
    await ensureStuckReset()
    const product = await getProduct(productId)
    const { sources, scan } = await collectLinkedSources(product)
    const added = await mixPoolRepo.addSources(productId, sources)
    return { added: added.length, found: sources.length, scan }
  },

  async importFiles(productId: string, paths: string[], origin: ClipOrigin) {
    await getProduct(productId)
    const list = paths.map((p) => String(p || '').trim()).filter((p) => p && VIDEO_EXT.test(p) && existsSync(p))
    const added = await mixPoolRepo.addSources(productId, list.map((p) => newSource(productId, 'import', p, origin)))
    return { added: added.length, skipped: paths.length - added.length }
  },

  /** Splits every pending source, then tags every untagged shot. Runs in background; progress via listener. */
  process(productId: string) {
    if (!productId) {
      processingAll ??= processAllPending().finally(() => {
        processingAll = null
        emit({ productId: '', phase: 'done', done: 0, total: 0 })
      })
      return { started: true }
    }
    void runExclusive(productId, () => processProduct(productId))
    return { started: true }
  },

  retag(productId: string, clipIds?: string[]) {
    void runExclusive(productId, () => tagUntagged(productId, { clipIds, force: true }))
    return { started: true }
  },

  async resplitSource(sourceId: string, productId: string) {
    await mixPoolRepo.patchSource(sourceId, { status: 'pending', error: undefined })
    return this.process(productId)
  },

  async updateClip(id: string, patch: { roleOverride?: ClipRole | null; disabled?: boolean }) {
    const next: Partial<PoolClip> = {}
    if ('roleOverride' in patch) next.roleOverride = patch.roleOverride && (CLIP_ROLES as readonly string[]).includes(patch.roleOverride) ? patch.roleOverride : undefined
    if (typeof patch.disabled === 'boolean') next.disabled = patch.disabled
    const [clip] = await mixPoolRepo.patchClips([{ id, patch: next }])
    return clip ?? null
  },

  async setSourceOrigin(sourceId: string, origin: ClipOrigin) {
    const src = await mixPoolRepo.patchSource(sourceId, { origin })
    if (!src) return null
    const { clips } = await mixPoolRepo.listByProduct(src.productId)
    await mixPoolRepo.patchClips(clips.filter((c) => c.sourceId === sourceId).map((c) => ({ id: c.id, patch: { origin } })))
    return src
  },

  async removeSource(sourceId: string) {
    const src = await mixPoolRepo.removeSource(sourceId)
    if (src) await rm(mixPoolFramesDir(src.productId, src.id), { recursive: true, force: true }).catch(() => undefined)
    return { ok: Boolean(src) }
  },
}
