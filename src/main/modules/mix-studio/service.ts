import { join } from 'node:path'
import { ownerPublisher } from '../tiktok-publisher/ownerPublisher'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { productsRepo } from '../products/repo'
import { templatesRepo } from '../templates/repo'
import { probeMedia } from '../ffmpeg/probe'
import { computePlanHash } from '../dedupe/hash'
import { dedupeRepo } from '../dedupe/repo'
import { taskQueue } from '../tasks/queue'
import { cloneService } from '../clone/service'
import { buildTemplateFinishing, type SegmentPlan, type VideoPlan } from '../random/engine'
import { mixPoolService, usablePoolClips } from '../mix-pool/service'
import { mixPoolRepo, normalizePathKey } from '../mix-pool/repo'
import { effectiveModel, resolveVisionTarget } from '../mix-pool/tagger'
import type { Product } from '../products/types'
import {
  ASS_DEFAULT_FONT_FAMILY,
  ASS_DEFAULT_FONT_SIZE,
  ASS_DEFAULT_TITLE_MARGIN_V,
  ASS_DEFAULT_TTS_MARGIN_V,
} from '../../../shared/assDefaults'
import { blockingClipIssue, effectiveClipRole } from '../../../shared/mixPool'
import {
  MIX_VOICES,
  captionLines,
  estimateSpeechSec,
  type MixDraft,
  type MixFormula,
  type MixJobInput,
  type MixLanguage,
  type MixPreviewResult,
} from '../../../shared/mixFormula'
import { formulaRepo } from './formulas'
import { allocateFormulas, commitUsage, createBatchUsage, fitDraftToDuration, newDraft, planDraftShots, totalOf, type PlannerPool } from './planner'
import { pickHookStyles, scriptFromPools, writeScriptsWithAi } from './scriptWriter'
import { describeMaking } from './making'
import { fillPublishVideoIds, matchPosts, postedAtOf, type ShopVideoLike } from './postMatch'
import { creativeOptions, mixLedger, type CreativeVideoLike, type MixLearnedWeights, type PublishTaskLike } from './insights'
import type { MixCreativeOption, MixLedgerEntry, MixLibraryItem, MixRefreshResult } from '../../../shared/mixInsights'
import { automationAllowed } from '../../lib/teamGate'

// Every finished mix render goes into the ledger so its TikTok results can be traced back later.
taskQueue.onEvent((evt) => {
  if (evt.type === 'task:update' && evt.task.status === 'done') void mixLedger.recordRender(evt.task).catch(() => undefined)
})

async function readCreatives(): Promise<{ creatives: CreativeVideoLike[]; available: boolean; message?: string }> {
  try {
    // 交给 GMV MAX 后台线程算：在主进程里算会读几十万行素材日报，卡住整个软件
    const { gmvMaxWorkerClient } = await import('../tiktok-gmv-max/workerClient')
    const ws = await gmvMaxWorkerClient.call<{ creativeVideos: Awaited<ReturnType<typeof import('../tiktok-gmv-max/service').gmvMaxService.getSopWorkspace>>['creativeVideos']; instances: number }>('getMixCreatives')
    // The same creative can appear under several SOP instances; keep the copy with the most data.
    const best = new Map<string, CreativeVideoLike & { samples: number }>()
    for (const c of ws.creativeVideos ?? []) {
      const samples = Number(c.performance?.samples || 0)
      const prev = best.get(c.creativeId)
      if (!prev || samples > prev.samples) best.set(c.creativeId, { ...c, samples })
    }
    return { creatives: [...best.values()], available: ws.instances > 0 }
  } catch (e: any) {
    return { creatives: [], available: false, message: String(e?.message ?? e).slice(0, 200) }
  }
}

async function readPublishTasks(): Promise<PublishTaskLike[]> {
  try {
    const owner = ownerPublisher()
    if (owner) return (await owner.listTasks()) as PublishTaskLike[]
    const { creatokPublisherRepo } = await import('../tiktok-publisher/repo')
    return (await creatokPublisherRepo.list()) as PublishTaskLike[]
  } catch {
    return []
  }
}

/** 店铺视频列表（达人中心同步来的，含自己的号），封面用已经下载到本机的 */
async function readShopVideos(): Promise<ShopVideoLike[]> {
  try {
    const [{ creatorHubRepo }, { cachedCoverFile }] = await Promise.all([import('../tiktok-creator-hub/repo'), import('../tiktok-creator-hub/avatarCache')])
    const seen = new Map<string, ShopVideoLike>()
    for (const v of creatorHubRepo.listVideos()) if (!seen.has(v.itemId)) seen.set(v.itemId, { ...v, productIds: v.productIds.map(String), coverFile: cachedCoverFile(v.cover) })
    return [...seen.values()]
  } catch (error) {
    console.warn('[mix-studio] shop videos unavailable', (error as Error)?.message || error)
    return []
  }
}

let refreshing: Promise<MixRefreshResult> | null = null
let lastRefreshAt = 0
let autoTimer: ReturnType<typeof setInterval> | null = null

/** 先弄清每条成片在 TikTok 上是哪条视频，再按编号拿 GMV MAX 的成绩 */
async function runRefresh(): Promise<MixRefreshResult> {
  const [{ creatives, available, message }, publishTasks, shopVideos, entries] = await Promise.all([
    readCreatives(),
    readPublishTasks(),
    readShopVideos(),
    mixLedger.list(),
  ])
  const making = await Promise.all(
    entries.filter((e) => !e.making && !e.legacy).map(async (e) => ({ id: e.id, making: await describeMaking(e.clipIds, e.formulaId).catch(() => undefined) })),
  )
  await mixLedger.fillMaking(making.flatMap((m) => (m.making ? [{ id: m.id, making: m.making }] : [])))

  const filled = fillPublishVideoIds(publishTasks, shopVideos)
  if (filled.length) await savePublishVideoIds(filled)
  const idByTask = new Map(filled.map((f) => [f.id, f.tiktokVideoId]))
  const tasks = publishTasks.map((t) => (idByTask.has(t.id) ? { ...t, tiktokVideoId: idByTask.get(t.id) } : t))

  const { rows, ambiguous } = await matchPosts(entries, tasks, shopVideos)
  const postsFound = rows.length ? await mixLedger.recordPosts(rows) : 0
  const res = creatives.length ? await mixLedger.applyCreatives(creatives, tasks) : { newlyLinked: 0, updated: 0 }
  return {
    creatives: creatives.length,
    ...res,
    postsFound,
    ambiguous,
    idsFilled: filled.length,
    shopVideos: shopVideos.length,
    gmvMaxAvailable: creatives.length > 0 || available,
    message,
  }
}

/** 近 90 天还没编号的发布记录：这些商品投放过哪些视频 */
async function readAdPosts(tasks: PublishTaskLike[]) {
  try {
    const since = Date.now() - 90 * 86_400_000
    const open = tasks.filter((t) => t.state === 'published' && !t.tiktokVideoId && t.productId && Date.parse(String(t.scheduleAt || '')) > since)
    if (!open.length) return []
    const { gmvMaxRepo } = await import('../tiktok-gmv-max/sqlite')
    const day = (at: number) => new Date(at).toISOString().slice(0, 10)
    const from = Math.min(...open.map((t) => Date.parse(t.scheduleAt!))) - 86_400_000
    const seen = new Map(gmvMaxRepo.listCreativeDailyForProducts([...new Set(open.map((t) => String(t.productId)))], day(from), day(Date.now() + 86_400_000)).map((row) => [`${row.creativeId}|${row.productId}`, { itemId: String(row.creativeId), productId: String(row.productId) }]))
    return [...seen.values()]
  } catch (error) {
    console.warn('[mix-studio] ad posts unavailable', (error as Error)?.message || error)
    return []
  }
}

async function savePublishVideoIds(rows: Array<{ id: string; tiktokVideoId: string }>) {
  const { creatokPublisherRepo } = await import('../tiktok-publisher/repo')
  const byId = new Map(rows.map((r) => [r.id, r.tiktokVideoId]))
  // 重新读一遍再写，免得盖掉这期间的状态变化
  const latest = (await creatokPublisherRepo.list()).filter((t) => byId.has(t.id))
  await creatokPublisherRepo.upsertMany(latest.map((t) => ({ ...t, tiktokVideoId: byId.get(t.id) })))
}

/** 每条成片发到哪一步；waiting = 发布列表里还有没发完的任务要用这个文件 */
function publishStates(entries: MixLedgerEntry[], tasks: PublishTaskLike[]) {
  const byRef = new Map<string, PublishTaskLike[]>()
  const put = (key: string, task: PublishTaskLike) => {
    const list = byRef.get(key)
    if (list) list.push(task)
    else byRef.set(key, [task])
  }
  for (const task of tasks) {
    if (task.sourceRef?.startsWith('mix:')) put(task.sourceRef, task)
    if (task.sourceVideoPath) put(`path:${normalizePathKey(task.sourceVideoPath)}`, task)
  }
  return new Map(entries.map((e) => {
    const mine = [...(byRef.get(`mix:${e.id}`) ?? []), ...(byRef.get(`path:${normalizePathKey(e.outPath)}`) ?? [])].filter((x) => x.state !== 'cancelled')
    const published = Boolean(e.link) || Boolean(e.posts?.length) || mine.some((x) => x.state === 'published')
    const state: MixLibraryItem['publishState'] = published ? 'published' : mine.length ? 'sent' : 'none'
    return [e.id, { state, waiting: mine.some((x) => x.state !== 'published') }] as const
  }))
}

const SCRIPT_BATCH = 4
/** Silent jewelry cut: the caption line sits low (above TikTok's caption + cart area) and reads at a glance. */
const SILENT_CAPTION_FONT_SIZE = 92
const SILENT_CAPTION_MARGIN_V = 420
/** 一镜到底：像随手打上去的一行小字 */
const ONE_TAKE_CAPTION_FONT_SIZE = 50
const ONE_TAKE_CAPTION_LINE_UNITS = 42
const MAX_COUNT = 50

/**
 * ASS is rendered with WrapStyle 2 (no auto wrap), so long hook titles run off the frame.
 * Break into lines of ~TITLE_LINE_UNITS width (CJK/Thai/full-width count double), at spaces when possible.
 */
const TITLE_LINE_UNITS = 26
function wrapTitle(text: string, lineUnits = TITLE_LINE_UNITS) {
  const width = (ch: string) => (/[\u2E80-\u9FFF\uAC00-\uD7AF\uFF00-\uFFEF\u0E00-\u0E7F]/.test(ch) ? 2 : 1)
  const tokens = String(text || '').replace(/\s+/g, ' ').trim().match(/[\u2E80-\u9FFF\uFF00-\uFFEF]|[^\s\u2E80-\u9FFF\uFF00-\uFFEF]+|\s/g) ?? []
  const lines: string[] = []
  let line = ''
  let w = 0
  for (const tok of tokens) {
    const tw = [...tok].reduce((a, c) => a + width(c), 0)
    if (tok === ' ') {
      if (line) {
        line += ' '
        w += 1
      }
      continue
    }
    if (w + tw > lineUnits && line.trim()) {
      lines.push(line.trim())
      line = ''
      w = 0
    }
    line += tok
    w += tw
  }
  if (line.trim()) lines.push(line.trim())
  return lines.slice(0, 3).join('\n')
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 40)
const rand = (min: number, max: number) => min + Math.random() * (max - min)

function normalizeInput(raw: MixJobInput): MixJobInput {
  const language = (Object.keys(MIX_VOICES) as MixLanguage[]).includes(raw.language) ? raw.language : 'vi-VN'
  const voices = MIX_VOICES[language].map((v) => v.id)
  return {
    ...raw,
    productId: String(raw.productId || '').trim(),
    mode: raw.mode === 'ai' ? 'ai' : 'auto',
    formulaIds: Array.isArray(raw.formulaIds) ? raw.formulaIds.map(String).filter(Boolean) : [],
    count: Math.max(1, Math.min(MAX_COUNT, Math.floor(Number(raw.count) || 1))),
    language,
    voice: voices.includes(raw.voice) ? raw.voice : voices[0]!,
    outDir: String(raw.outDir || '').trim(),
    keepOriginalAudio: Boolean(raw.keepOriginalAudio),
    allowAiClips: raw.allowAiClips !== false,
    musicPaths: Array.isArray(raw.musicPaths) ? raw.musicPaths.map((p) => String(p || '').trim()).filter((p) => p && existsSync(p)).slice(0, 50) : [],
    musicVolume: Math.max(0, Math.min(1, Number(raw.musicVolume ?? 0.6))),
    caption: captionLines(raw.caption).join('\n'),
    sourceRefs: Array.isArray(raw.sourceRefs) ? raw.sourceRefs.map(String).filter(Boolean) : [],
  }
}

async function loadProduct(productId: string): Promise<Product> {
  const product = (await productsRepo.list()).find((p) => p.id === productId)
  if (!product) throw new Error('未找到商品')
  return product
}

async function loadFormulas(ids: string[]): Promise<MixFormula[]> {
  const all = await formulaRepo.list()
  const picked = ids.length ? ids.map((id) => all.find((f) => f.id === id)).filter((f): f is MixFormula => Boolean(f)) : []
  // Nothing picked: the voiced builtins (the silent jewelry cut is chosen on purpose, from Live Photo or by hand).
  return picked.length ? picked : all.filter((f) => f.source === 'builtin' && !f.silent)
}

async function loadPool(productId: string, minClips = 3): Promise<PlannerPool> {
  // 空商品 = 素材池的「全部商品」，混剪不能把不同商品的镜头剪到一起
  if (!productId) throw new Error('请先选择商品')
  const overview = await mixPoolService.overview(productId)
  const clips = usablePoolClips(overview.sources, overview.clips).filter((c) => effectiveClipRole(c))
  if (clips.length < minClips) throw new Error(minClips === 1 ? '素材池里还没有识别好的镜头，请先到「混剪素材池」同步素材并完成切镜识别' : '素材池里已识别的镜头少于 3 个，请先到「混剪素材池」同步素材并完成切镜识别')
  return { clips, sourceById: new Map(overview.sources.map((s) => [s.id, s])) }
}

export const mixStudioService = {
  listFormulas: () => formulaRepo.list(),
  saveFormula: (f: Parameters<typeof formulaRepo.save>[0]) => formulaRepo.save(f),
  removeFormula: (id: string) => formulaRepo.remove(id),
  formulaFromReference: (input: { videoPath: string; name?: string }) => formulaRepo.fromReferenceVideo(input),

  /** Plans shots for every video, writes scripts, sizes each cut to its voiceover. Nothing is rendered yet. */
  async preview(raw: MixJobInput): Promise<MixPreviewResult> {
    const input = normalizeInput(raw)
    const winner = input.winnerOf ? await mixLedger.get(input.winnerOf) : null
    if (input.winnerOf && !winner) throw new Error('找不到要复刻的爆款视频记录')
    const formulaIds = winner ? [winner.formulaId] : input.formulaIds
    const [product, formulas] = await Promise.all([loadProduct(input.productId), loadFormulas(formulaIds)])
    const warnings: string[] = []
    if (formulas.some((f) => f.sameScene && !f.oneTake) && !(await mixPoolService.ensureSceneGroups(input.productId))) {
      warnings.push('还没认出哪些镜头是同一个人、同一个地方（看图模型暂时用不了），这批先出一镜到底')
    }
    // 一镜到底有一条视频就能出
    const pool = await loadPool(input.productId, formulas.every((f) => f.oneTake) ? 1 : 3)
    // 从图生视频勾选过来的：一镜到底只出勾选的那几条
    const refs = new Set(input.sourceRefs)
    const oneTakePool = refs.size ? { ...pool, clips: pool.clips.filter((c) => refs.has(pool.sourceById.get(c.sourceId)?.ref ?? '')) } : pool
    const captions = captionLines(input.caption)
    const formulaById = new Map(formulas.map((f) => [f.id, f]))
    const blocked = pool.clips.filter((c) => blockingClipIssue(c, pool.sourceById.get(c.sourceId)?.kind === 'live_photo')).length
    if (blocked) warnings.push(`${blocked} 个镜头有变形、重影、水印、商品出画或别的首饰，没有用；想用就在素材池里手动给它选用途`)
    const usage = createBatchUsage()

    const learned: MixLearnedWeights | null = input.useInsights !== false ? await mixLedger.learnedWeights(input.productId).catch(() => null) : null
    const useLearned = Boolean(learned && learned.measured > 0)
    const { seq, counts } = allocateFormulas(formulas, input.count, useLearned ? learned!.formula : null)
    const bias = {
      hookWeights: useLearned ? learned!.hookClip : undefined,
      pinHookClipId: winner?.hookClipId,
    }

    const drafts: MixDraft[] = []
    let oneTakeDone = false
    for (let i = 0; i < seq.length; i++) {
      const formula = seq[i]!
      if (formula.oneTake && oneTakeDone) continue
      // The silent jewelry cut is built from Live Photo clips, which are AI shots by nature.
      const planned = planDraftShots({ pool: formula.oneTake ? oneTakePool : pool, formula, usage, allowAi: input.allowAiClips || Boolean(formula.silent), bias })
      if (!planned && formula.oneTake) {
        oneTakeDone = true
        warnings.push(`一镜到底每条视频只出一条，能用的视频出完了，共 ${drafts.filter((d) => d.formulaId === formula.id).length} 条`)
        continue
      }
      if (!planned) {
        warnings.push(formula.sameScene
          ? `第 ${i + 1} 条没出：能用的镜头已经用完，再出就重复了`
          : `第 ${i + 1} 条：素材不足，无法按「${formula.name}」拼出视频`)
        continue
      }
      commitUsage(usage, planned.shots)
      const draft = newDraft(formula, planned.shots, planned.warnings)
      if (formula.silent) draft.title = captions.length ? captions[drafts.length % captions.length]! : ''
      drafts.push(draft)
    }
    if (!drafts.length) throw new Error('素材池镜头不足，没有生成任何方案')
    const isSilent = (d: MixDraft) => Boolean(formulaById.get(d.formulaId)?.silent)
    const voiced = drafts.filter((d) => !isSilent(d))

    let scriptModel: string | undefined
    let winnerRefs = 0
    if (input.mode === 'ai' && voiced.length) {
      const target = resolveVisionTarget(await cloneService.getModelCredentials().catch(() => null))
      if (!target) throw new Error('AI 混剪需要先在设置里配置对话模型（GRS.AI 或 AI666），或改用自动混剪')
      scriptModel = target.model
      const styles = winner?.hookStyle ? voiced.map(() => winner.hookStyle!) : pickHookStyles(voiced.length, useLearned ? learned!.hookStyle : null)
      const winners = useLearned ? await mixLedger.winners(input.productId, 3) : []
      winnerRefs = winners.length
      for (let i = 0; i < voiced.length; i += SCRIPT_BATCH) {
        const batch = voiced.slice(i, i + SCRIPT_BATCH)
        try {
          const scripts = await writeScriptsWithAi({
            target,
            product,
            drafts: batch,
            formulas: formulaById,
            language: input.language,
            sellingPoints: input.sellingPoints,
            styles: styles.slice(i, i + batch.length),
            winners: winners.map((w) => ({ grade: w.performance!.grade, title: w.title, voiceover: w.voiceover })),
            keepHookFrom: winner ? { title: winner.title, voiceover: winner.voiceover } : undefined,
          })
          batch.forEach((d, k) => {
            const s = scripts[k]
            if (!s) return
            Object.assign(d, { title: s.title, voiceover: s.voiceover, hookStyle: s.hookStyle, scriptSource: 'ai' as const })
          })
        } catch (e: any) {
          warnings.push(`AI 文案生成失败（第 ${i + 1}-${i + batch.length} 条）：${String(e?.message ?? e).slice(0, 160)}`)
        }
      }
      // Report the model that actually answered (a maintenance fallback may have taken over).
      scriptModel = effectiveModel(target)
    }
    voiced.forEach((d, i) => {
      if (d.voiceover) return
      const s = scriptFromPools({ product, index: i, hookLines: input.hookLines, bodyLines: input.bodyLines, ctaLines: input.ctaLines, language: input.language })
      if (s) Object.assign(d, { title: s.title, voiceover: s.voiceover, hookStyle: s.hookStyle, scriptSource: 'pool' as const })
    })

    // Size every cut to its voiceover (or keep the formula length when silent).
    for (const d of drafts) {
      const formula = formulaById.get(d.formulaId)
      // 同一组的镜头长度在选镜头时就定好了，不再从别的组补镜头
      if (formula?.sameScene) continue
      if (formula?.silent) {
        // Music only: size the cut to the formula's length, stretching shots inside their clips.
        const target = formula.targetSec ? rand(formula.targetSec.min, formula.targetSec.max) : totalOf(d.shots)
        const fitted = fitDraftToDuration({ shots: d.shots, targetSec: target, pool, usage, allowAi: true })
        d.shots = fitted.shots
        d.totalDurationSec = totalOf(d.shots)
        continue
      }
      if (!d.voiceover) {
        d.warnings.push('没有配音文案，只会输出画面 + 标题')
        continue
      }
      const speech = estimateSpeechSec(d.voiceover, input.language)
      const fitted = fitDraftToDuration({ shots: d.shots, targetSec: Math.max(6, speech + 0.8), pool, usage, allowAi: input.allowAiClips })
      d.shots = fitted.shots
      d.totalDurationSec = totalOf(d.shots)
      if (fitted.added) d.warnings.push(`配音较长，已补 ${fitted.added} 个镜头`)
      if (d.totalDurationSec < speech) d.warnings.push(`镜头总长 ${d.totalDurationSec.toFixed(1)}s 短于预计配音 ${speech.toFixed(1)}s，渲染时会自动延长镜头`)
    }

    return {
      drafts,
      warnings,
      scriptModel,
      learned: useLearned
        ? {
            measured: learned!.measured,
            formulaShares: formulas.map((f, i) => ({ formulaId: f.id, formulaName: f.name, count: counts[i]!, weight: learned!.formula.get(f.id) ?? 1 })),
            winnerRefs,
          }
        : undefined,
    }
  },

  ledger: async (productId?: string) => (await mixLedger.list(productId)).filter((e) => !e.legacy),

  /** 成片库：文件还在的成片，带上发布状态和用到的镜头 */
  async library(): Promise<MixLibraryItem[]> {
    const [entries, publishTasks] = await Promise.all([mixLedger.list(), readPublishTasks()])
    const shown = entries.filter((e) => !e.hidden && existsSync(e.outPath))
    const states = publishStates(shown, publishTasks)
    const clips = new Map((await mixPoolRepo.getClips([...new Set(shown.flatMap((e) => e.clipIds))])).map((c) => [c.id, c]))
    return shown.map((e) => ({
      ...e,
      publishState: states.get(e.id)!.state,
      shots: e.clipIds.flatMap((id) => {
        const c = clips.get(id)
        return c ? [{ thumbnailPath: c.thumbnailPath, role: effectiveClipRole(c) ?? undefined }] : []
      }),
    }))
  },

  /** 从成片库拿掉；deleteFiles 时视频放进回收站。还等着发布的不动，免得发布时找不到文件 */
  async removeFromLibrary(entryIds: string[], deleteFiles: boolean) {
    const wanted = new Set(entryIds)
    const entries = (await mixLedger.list()).filter((e) => wanted.has(e.id))
    const states = deleteFiles ? publishStates(entries, await readPublishTasks()) : null
    const removable = entries.filter((e) => !states?.get(e.id)!.waiting)
    const done: string[] = []
    try {
      for (const e of removable) {
        if (deleteFiles && existsSync(e.outPath)) {
          const { shell } = await import('electron')
          await shell.trashItem(e.outPath)
        }
        done.push(e.id)
      }
    } finally {
      await mixLedger.hide(done)
    }
    return { removed: done.length, kept: entries.length - removable.length }
  },

  markSent: (links: Array<{ entryId: string; publishTaskId: string }>) => mixLedger.addPublishTasks(links),
  insights: (productId?: string) => mixLedger.insights(productId),
  removeLedgerEntry: (id: string) => mixLedger.remove(id),

  /** Pulls the latest GMV Max creative results, refreshes linked videos and auto-links new ones. */
  /** 同时点几次只跑一遍 */
  refreshPerformance(): Promise<MixRefreshResult> {
    refreshing ??= runRefresh().finally(() => {
      refreshing = null
      lastRefreshAt = Date.now()
    })
    return refreshing
  },

  /** 给发出去的视频补 TikTok 编号，不管有没有混剪；店长要靠它对成绩 */
  async fillPostIds() {
    const { creatorHubRepo } = await import('../tiktok-creator-hub/repo')
    const videos = creatorHubRepo.listVideos().map((v) => ({ ...v, productIds: v.productIds.map(String) }))
    const tasks = await readPublishTasks()
    const filled = fillPublishVideoIds(tasks, videos, await readAdPosts(tasks))
    if (filled.length) await savePublishVideoIds(filled)
    return filled.length
  },

  /** 打开复盘页时用：半小时内对过就不再对 */
  async refreshIfStale(): Promise<MixRefreshResult | null> {
    if (!refreshing && Date.now() - lastRefreshAt < 30 * 60_000) return null
    return this.refreshPerformance()
  },

  /** 软件开着时每 3 小时自动对一次成绩；最近两个月没出过片就不跑 */
  startAutoRefresh() {
    if (autoTimer) return
    const tick = async () => {
      if (!automationAllowed()) return
      const recent = (await mixLedger.list()).some((e) => !e.legacy && Date.now() - e.renderedAt < 60 * 86_400_000)
      if (recent) await this.refreshIfStale()
    }
    const run = () => void tick().catch((error) => console.warn('[mix-studio] auto refresh failed', (error as Error)?.message || error))
    setTimeout(run, 10 * 60_000).unref()
    autoTimer = setInterval(run, 3 * 3_600_000)
    autoTimer.unref()
  },

  async listCreatives(): Promise<MixCreativeOption[]> {
    const [{ creatives }, shopVideos] = await Promise.all([readCreatives(), readShopVideos()])
    const covers = new Map(shopVideos.map((v) => [v.itemId, v.coverFile]))
    // 文案常常都叫「xinh」，要靠封面和发布时间才分得清；新发的排前面
    return creativeOptions(creatives, await mixLedger.list())
      .map((c) => ({ ...c, postedAt: postedAtOf(c.creativeId), coverPath: covers.get(c.creativeId) }))
      .sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0))
  },

  async linkCreative(entryId: string, creativeId: string | null) {
    if (!creativeId) return mixLedger.setLink(entryId, null)
    const { creatives } = await readCreatives()
    const c = creatives.find((x) => x.creativeId === creativeId)
    if (!c) throw new Error('GMV Max 中找不到这条素材，请先同步 GMV Max 数据')
    return mixLedger.setLink(entryId, c)
  },

  /** Creates publish-center drafts for rendered mix videos, tagged so their TikTok results link back automatically. */
  async sendToPublish(entryIds: string[]) {
    const publisher = ownerPublisher() ?? (await import('../tiktok-publisher/service')).creatokPublisherService
    const links: Array<{ entryId: string; publishTaskId: string }> = []
    for (const id of entryIds) {
      const e = await mixLedger.get(id)
      if (!e) continue
      const [draft] = await publisher.createDraftsFromPaths({
        paths: [e.outPath],
        defaults: {
          videoTitle: e.title.replace(/\s+/g, ' ').slice(0, 150),
          localProductId: e.productId,
          sourceRef: `mix:${e.id}`,
        },
      })
      if (draft) links.push({ entryId: e.id, publishTaskId: draft.id })
    }
    await mixLedger.addPublishTasks(links)
    return { created: links.length }
  },

  /** Turns reviewed drafts into render tasks on the existing queue. */
  async enqueue(raw: MixJobInput, drafts: MixDraft[]) {
    const input = normalizeInput(raw)
    if (!input.outDir) throw new Error('输出目录不能为空')
    await mkdir(input.outDir, { recursive: true })
    const product = await loadProduct(input.productId)
    const template = input.templateId ? (await templatesRepo.list()).find((t) => t.id === input.templateId) ?? null : null

    const probeCache = new Map<string, Awaited<ReturnType<typeof probeMedia>>>()
    const probe = async (fp: string) => {
      if (!probeCache.has(fp)) probeCache.set(fp, await probeMedia(fp))
      return probeCache.get(fp)!
    }

    // 款式要对得上：别的商品的镜头不能剪进这条视频
    const usedClips = await mixPoolRepo.getClips([...new Set(drafts.flatMap((d) => (Array.isArray(d.shots) ? d.shots.map((x) => x.clipId) : [])))])
    if (usedClips.some((c) => c.productId !== input.productId)) throw new Error('有镜头不是这个商品的，请重新生成方案再出片')

    const allFormulas = await formulaRepo.list()
    const silentFormulaIds = new Set(allFormulas.filter((f) => f.silent).map((f) => f.id))
    const oneTakeIds = new Set(allFormulas.filter((f) => f.oneTake).map((f) => f.id))
    const oneTakeOk = new Set(allFormulas.filter((f) => f.sameScene).map((f) => f.id))
    let enqueued = 0
    let skipped = 0
    for (const d of drafts) {
      const silent = silentFormulaIds.has(d.formulaId)
      const oneTake = oneTakeIds.has(d.formulaId)
      if (!Array.isArray(d.shots) || d.shots.length < (oneTakeOk.has(d.formulaId) ? 1 : 2)) {
        skipped++
        continue
      }
      const segments: SegmentPlan[] = []
      const rates: number[] = []
      for (const s of d.shots) {
        const meta = await probe(s.filePath)
        rates.push(Number(meta.fps) || 0)
        const dur = Math.max(0.3, Number(s.durationSec) || 1)
        segments.push({
          segment: s.role,
          assetId: s.clipId,
          filePath: s.filePath,
          startSec: Math.max(0, Number(s.startSec) || 0),
          durationSec: Number(dur.toFixed(3)),
          inputDurationSec: Number(dur.toFixed(3)),
          hasAudio: meta.hasAudio,
          ...(meta.audioStreamIndex !== undefined ? { audioStreamIndex: meta.audioStreamIndex } : {}),
          sourceDurationSec: Number(meta.durationSec || s.sourceDurationSec || 0) || undefined,
          // Slow push-in keeps static shots alive and makes each render pixel-distinct.
          // 一镜到底要像手机直接拍的：原样放，不裁不移。
          fx: oneTake ? { zoom: 1, moveX: 0, moveY: 0 } : { zoom: Number(rand(1.0, 1.05).toFixed(4)), moveX: Number(rand(-0.02, 0.02).toFixed(4)), moveY: Number(rand(-0.015, 0.015).toFixed(4)) },
        })
      }

      const music = input.musicPaths?.length ? input.musicPaths[Math.floor(Math.random() * input.musicPaths.length)]! : null
      const finishing = template
        ? buildTemplateFinishing(template, segments)
        : {
            colorGrade: null,
            aspectUnifyMode: 'cover_crop' as const,
            lut3d: null,
            sticker: null,
            bgm: null,
            voice: null,
            ass: null,
            // Selling edits use hard cuts; transitions read as slideshow.
            transition: { enabled: false, durationsSec: [], transitions: [] },
            assStyle: null,
            audio: { source: 'keep' as const, ducking: { enabled: true, amountDb: 14 } },
          }
      const voiceover = String(d.voiceover || '').trim()
      const title = String(d.title || '').trim()
      const plan: VideoPlan = {
        ...finishing,
        // The template's own music wins; otherwise one of the picked files.
        bgm: finishing.bgm ?? (music ? { filePath: music, volume: input.musicVolume ?? 0.6 } : null),
        totalDurationSec: Number(segments.reduce((a, s) => a + s.durationSec, 0).toFixed(3)),
        segments,
        fitToVoice: true,
        // 全是 24 帧的镜头（多数图生视频）就按 24 帧出片：硬转 30 帧会每秒重复 6 帧，动作一顿一顿
        ...(rates.every((x) => Math.abs(x - 24) < 0.1) ? { fps: 24 } : {}),
        audio: {
          ...(finishing.audio ?? { ducking: { enabled: true, amountDb: 14 } }),
          source: input.keepOriginalAudio ? 'keep' : 'mute',
        },
        // Voiceover subtitles are the main conversion text, so ASS stays on whenever there is a voiceover.
        assStyle: {
          enabled: Boolean(voiceover) || Boolean(finishing.assStyle?.enabled),
          fontName: finishing.assStyle?.fontName ?? ASS_DEFAULT_FONT_FAMILY,
          fontSize: finishing.assStyle?.fontSize ?? ASS_DEFAULT_FONT_SIZE,
          preset: finishing.assStyle?.preset ?? 'yellow_box',
          marginV: finishing.assStyle?.marginV ?? ASS_DEFAULT_TITLE_MARGIN_V,
          ttsMarginV: finishing.assStyle?.ttsMarginV ?? ASS_DEFAULT_TTS_MARGIN_V,
          // 首饰近景：一行价格放在下方、字大一点，不压住耳朵和首饰，也躲开 TikTok 底部的文案和购物车
          ...(silent && !finishing.assStyle ? { fontSize: SILENT_CAPTION_FONT_SIZE, marginV: SILENT_CAPTION_MARGIN_V, titlePlacement: 'bottom' as const } : {}),
          ...(oneTake && !finishing.assStyle ? { fontSize: ONE_TAKE_CAPTION_FONT_SIZE, preset: 'plain_white' as const } : {}),
        },
        titleOverlay: title ? { text: wrapTitle(title, oneTake && !finishing.assStyle ? ONE_TAKE_CAPTION_LINE_UNITS : undefined) } : null,
        tts: voiceover
          ? { text: voiceover, voice: input.voice, mixVolume: 1, keepOriginal: input.keepOriginalAudio }
          : null,
      }

      const templateKey = `mix:${d.formulaId}`
      const hash = computePlanHash({ productId: product.id, templateId: templateKey, plan })
      if (await dedupeRepo.has(hash)) {
        skipped++
        continue
      }
      await dedupeRepo.add(hash)
      const outPath = join(input.outDir, `${safeName(product.name)}_${safeName(d.formulaName)}_${Date.now()}_${randomUUID().slice(0, 8)}.mp4`)
      taskQueue.enqueue({
        productId: product.id,
        templateId: input.templateId || templateKey,
        outDir: input.outDir,
        outPath,
        plan,
        hash,
        mix: {
          mode: input.mode,
          formulaId: d.formulaId,
          formulaName: d.formulaName,
          hookClipId: d.shots[0]!.clipId,
          clipIds: d.shots.map((s) => s.clipId),
          title,
          voiceover,
          hookStyle: d.hookStyle,
          language: input.language,
        },
      })
      enqueued++
    }
    return { enqueued, skipped }
  },
}
