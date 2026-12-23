import type { ShotSpec, CloneProject } from './types'
import type { Product, MediaAsset } from '../products/types'
import { productsRepo } from '../products/repo'
import { getMediaInfo } from '../media/info'
import { now } from './serviceUtils'
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { templatesRepo } from '../templates/repo'
import { getFfmpegExecutable } from '../../lib/binariesPath'
import { spawnMedia } from '../ffmpeg/pool'
import { probeMedia } from '../ffmpeg/probe'
import { productionQualityCheckShot } from './quality'

export function segmentKeyByPurpose(purpose: ShotSpec['purpose']): string {
  if (purpose === 'hook') return 'hook'
  if (purpose === 'problem' || purpose === 'solution') return 'show'
  return 'detail'
}

export function extractAllAssets(product: Product): MediaAsset[] {
  const out: MediaAsset[] = []
  for (const seg of Object.keys(product.assets ?? {})) {
    out.push(...((product.assets as Record<string, MediaAsset[]>)[seg] ?? []))
  }
  return out
}

export function findAssetById(product: Product, assetId: string): MediaAsset | null {
  for (const seg of Object.keys(product.assets ?? {})) {
    const hit = ((product.assets as Record<string, MediaAsset[]>)[seg] ?? []).find((x) => x.id === assetId)
    if (hit) return hit
  }
  return null
}

export async function ensureProjectAssetBankProduct(project: CloneProject): Promise<Product> {
  const all = await productsRepo.list()
  if (project.productId) {
    const hit = all.find((x) => x.id === project.productId)
    if (hit) return hit
  }
  const created = await productsRepo.upsert({
    name: `clone-asset-bank-${project.referenceVideoName.replace(/\.[^.]+$/, '')}-${new Date().toISOString().slice(0, 10)}`,
    type: 'phone_case',
    assets: { hook: [], show: [], detail: [] },
  })
  project.productId = created.id
  return created
}

export function inferShotSegmentKey(shot: ShotSpec) {
  const role = String(shot.shotRole || shot.role || shot.purpose || '').toLowerCase()
  if (role.includes('hook') || role.includes('price')) return 'hook'
  if (role.includes('detail') || role.includes('proof')) return 'detail'
  return 'show'
}

export function scoreAssetMatch(input: { shot: ShotSpec; asset: MediaAsset; segmentKey: string }) {
  const { shot, asset, segmentKey } = input
  const reasons: string[] = []
  const expectedSegment = inferShotSegmentKey(shot)
  const role = segmentKey === expectedSegment ? 22 : 10
  if (segmentKey === expectedSegment) reasons.push(`段位匹配：${segmentKey}`)

  const clarity = Math.max(0, Math.min(18, Math.round(Number(asset.qualityScore ?? 60) / 5)))
  if ((asset.qualityScore ?? 0) >= 75) reasons.push('历史质量分较高')

  const durationRatio = Number(shot.durationSec || 0) > 0 ? Number(asset.durationSec || 0) / Number(shot.durationSec || 1) : 0
  const duration = durationRatio >= 1 ? 16 : durationRatio >= 0.75 ? 10 : durationRatio >= 0.5 ? 5 : 0
  if (duration >= 10) reasons.push('时长接近目标分镜')

  const width = Number(asset.width || 0)
  const height = Number(asset.height || 0)
  const aspect = width > 0 && height > 0 ? height / Math.max(width, 1) : 0
  const aspectRatio = aspect >= 1.5 ? 14 : aspect >= 1.2 ? 10 : 4
  if (aspectRatio >= 10) reasons.push('竖屏适配较好')

  const shortSide = Math.min(width || 0, height || 0)
  const resolution = shortSide >= 720 ? 12 : shortSide >= 540 ? 7 : 2
  if (resolution >= 10) reasons.push('分辨率满足生产要求')

  const fileName = String(asset.fileName || '').toLowerCase()
  const shotType = String(shot.shotType || shot.cloneClass || '').toLowerCase()
  const realism =
    shotType.includes('model') || shotType.includes('handheld')
      ? fileName.includes('wear') || fileName.includes('hand') || fileName.includes('model')
        ? 12
        : 7
      : shotType.includes('close')
        ? fileName.includes('detail') || fileName.includes('close') || fileName.includes('macro')
          ? 12
          : 7
        : 8
  if (realism >= 10) reasons.push('素材语义接近当前镜头')

  const history = Math.max(0, Math.min(6, Math.round(Number(asset.qualityScore ?? 60) / 16)))
  const total = role + clarity + duration + aspectRatio + resolution + realism + history
  return {
    score: Math.max(0, Math.min(100, total)),
    reasons,
    detail: { role, clarity, duration, aspectRatio, resolution, realism, history, total },
  }
}

export function pickBestAssetCandidate(product: Product, shot: ShotSpec) {
  const ranked = Object.entries(product.assets ?? {})
    .flatMap(([segmentKey, assets]) =>
      (assets ?? [])
        .filter((asset) => Number(asset.durationSec || 0) > 0)
        .map((asset) => {
          const scored = scoreAssetMatch({ shot, asset, segmentKey })
          return {
            assetId: asset.id,
            filePath: asset.filePath,
            source: 'local_video' as const,
            score: scored.score,
            detail: scored.detail,
            reasons: scored.reasons,
          }
        }),
    )
    .sort((a, b) => b.score - a.score)
  return ranked[0] ?? null
}

export async function matchLocalAssetsForShot(project: CloneProject, shot: ShotSpec) {
  if (!project.productId) return null
  const products = await productsRepo.list()
  const product = products.find((x) => x.id === project.productId)
  if (!product) return null
  const candidate = pickBestAssetCandidate(product, shot)
  if (!candidate || candidate.score < 68) return null
  const asset = findAssetById(product, candidate.assetId)
  if (!asset) return null
  return { candidate, asset, product }
}

export async function upsertAssetToProduct(input: {
  product: Product
  segment: string
  filePath: string
}): Promise<{ product: Product; asset: MediaAsset }> {
  const info = await getMediaInfo(input.filePath)
  const ts = now()
  const asset: MediaAsset = {
    id: randomUUID(),
    filePath: input.filePath,
    fileName: info.fileName || basename(input.filePath),
    fileSize: Number(info.fileSize || 0),
    durationSec: Number(info.durationSec || 0),
    width: typeof info.width === 'number' ? info.width : undefined,
    height: typeof info.height === 'number' ? info.height : undefined,
    fps: typeof info.fps === 'number' ? info.fps : undefined,
    bitRate: typeof info.bitRate === 'number' ? info.bitRate : undefined,
    qualityScore: typeof info.qualityScore === 'number' ? info.qualityScore : undefined,
    qualityIssues: Array.isArray(info.qualityIssues) ? info.qualityIssues : undefined,
    thumbnailPath: info.thumbnailPath ?? null,
    thumbnailDataUrl: info.thumbnailDataUrl ?? null,
    createdAt: ts,
  }
  const nextAssets = { ...(input.product.assets ?? {}) }
  nextAssets[input.segment] = [...(nextAssets[input.segment] ?? []), asset]
  const nextProduct = await productsRepo.upsert({
    id: input.product.id,
    name: input.product.name,
    type: input.product.type,
    assets: nextAssets,
  })
  return { product: nextProduct, asset }
}

export function buildVariantTitles(project: CloneProject, count: number, strength: 'low' | 'medium' | 'high') {
  const bp = project.baseBlueprint ?? project.blueprint
  if (!bp) return []
  const locale = project.locale
  const starters =
    locale === 'zh-CN'
      ? ['别划走', '看完这一条', '新手也能用', '同款爆款逻辑', '真实效果展示']
      : ['Dung luot qua', 'Xem het video nay', 'Lam nhanh va de', 'Cong thuc video viral', 'Meo nay chot don tot']
  const ctas =
    locale === 'zh-CN'
      ? ['评论领取模板', '需要清单请私信', '收藏后照着拍']
      : ['Comment de lay template', 'Nhan tin de lay checklist', 'Luu lai va quay ngay']
  const filler =
    strength === 'high'
      ? locale === 'zh-CN'
        ? ['开头突出利益点', '中段强化痛点和证明', '结尾给出明确行动']
        : ['Mo dau bang loi ich', 'Danh vao pain point', 'Ket thuc bang CTA manh']
      : strength === 'medium'
        ? locale === 'zh-CN'
          ? ['信息更紧凑', '保持口语感']
          : ['Thong tin gon hon', 'Van phong cach doi thoai']
        : locale === 'zh-CN'
          ? ['轻微改写']
          : ['Bien the nhe']
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    const a = starters[i % starters.length]!
    const b = ctas[i % ctas.length]!
    const c = filler[i % filler.length]!
    out.push(`${a}\n${bp.scriptFrame.solution}\n${c}\n${b}`)
  }
  return out
}

export async function ensureDerivedTemplate(input: {
  project: CloneProject
  sessionId: string
  count: number
  variantStrength: 'low' | 'medium' | 'high'
}) {
  const bp = input.project.baseBlueprint ?? input.project.blueprint
  if (!bp) throw new Error('蓝图不存在，无法创建会话模板')
  const structure = bp.shots.map((x) => segmentKeyByPurpose(x.purpose))
  const uniqStructure: string[] = []
  for (const seg of structure) if (!uniqStructure.includes(seg)) uniqStructure.push(seg)
  const titlePool = buildVariantTitles(input.project, Math.max(6, input.count), input.variantStrength)
  const minSec = Math.max(8, Math.floor(bp.totalDurationSec * 0.82))
  const maxSec = Math.max(minSec + 2, Math.ceil(bp.totalDurationSec * 1.12))
  return await templatesRepo.upsert({
    name: `clone-session-${input.project.referenceVideoName.replace(/\.[^.]+$/, '')}-${input.sessionId.slice(0, 6)}`,
    segmentSyncMode: 'fixed',
    structure: uniqStructure,
    totalDurationSec: { min: minSec, max: maxSec },
    randomizeOrder: { mode: 'none' },
    transition: { enabled: false, pool: ['hardcut'], durationSec: { min: 0.08, max: 0.14 } } as any,
    audio: { source: 'mute', ducking: { enabled: false, amountDb: 0 } },
    assSubtitle: {
      enabled: true,
      fontName: input.project.locale === 'zh-CN' ? 'Noto Sans SC' : 'Noto Sans',
      fontSize: 72,
      preset: 'white_shadow',
      marginV: 320,
      ttsMarginV: 260,
    } as any,
    titleOverlay: {
      enabled: true,
      textPool: titlePool,
    } as any,
    tts: {
      enabled: false,
      textPool: [],
      voice: input.project.locale === 'zh-CN' ? 'zh-CN-XiaoxiaoNeural' : 'vi-VN-HoaiMyNeural',
      rate: 'default',
      pitch: 'default',
      ttsVolume: 'default',
      mixVolume: 0.9,
      keepOriginal: false,
    } as any,
  } as any)
}

export async function detectBlackFrameRatio(filePath: string): Promise<number> {
  return await new Promise<number>((resolve) => {
    let exe = ''
    try {
      exe = getFfmpegExecutable()
    } catch {
      return resolve(0)
    }
    const args = ['-hide_banner', '-i', filePath, '-vf', 'blackdetect=d=0.08:pic_th=0.98', '-an', '-f', 'null', '-']
    const child = spawnMedia(exe, args, { windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8')
    })
    child.on('close', async () => {
      try {
        const meta = await probeMedia(filePath)
        const dur = Math.max(0.01, Number(meta.durationSec || 0))
        const matches = [...stderr.matchAll(/black_duration:(\d+(\.\d+)?)/g)]
        const blackDur = matches.reduce((s, m) => s + Number(m[1] || 0), 0)
        resolve(Math.max(0, Math.min(1, blackDur / dur)))
      } catch {
        resolve(0)
      }
    })
    child.on('error', () => resolve(0))
  })
}

export async function assessOutputQuality(input: {
  outPath: string
  expectedDurationSec: number
  gate: CloneProject['policy']['qualityGate']
}): Promise<{ score: number; passed: boolean; reasons: string[] }> {
  const reasons: string[] = []
  let score = 100
  const meta = await probeMedia(input.outPath)
  const expected = Math.max(0.01, Number(input.expectedDurationSec || 0))
  const ratio = Number(meta.durationSec || 0) / expected
  if (ratio < input.gate.minDurationRatio || ratio > input.gate.maxDurationRatio) {
    score -= 24
    reasons.push(`duration_ratio:${ratio.toFixed(2)}`)
  }
  const shortSide = Math.min(Number(meta.width || 0), Number(meta.height || 0))
  if (shortSide > 0 && shortSide < input.gate.minShortSide) {
    score -= 20
    reasons.push(`resolution_short_side:${shortSide}`)
  }
  if (input.gate.requireAudio && !meta.hasAudio) {
    score -= 18
    reasons.push('missing_audio')
  }
  const blackRatio = await detectBlackFrameRatio(input.outPath)
  if (blackRatio > input.gate.maxBlackFrameRatio) {
    score -= 28
    reasons.push(`black_ratio:${blackRatio.toFixed(2)}`)
  }
  const passed = score >= 70 && reasons.length === 0
  return { score: Math.max(0, Math.min(100, score)), passed, reasons }
}

export async function detectFreezeRatio(filePath: string, durationSec: number): Promise<number> {
  return await new Promise<number>((resolve) => {
    let exe = ''
    try {
      exe = getFfmpegExecutable()
    } catch {
      return resolve(0)
    }
    const args = ['-hide_banner', '-i', filePath, '-vf', 'freezedetect=n=-55dB:d=0.8', '-an', '-f', 'null', '-']
    const child = spawnMedia(exe, args, { windowsHide: true })
    let stderr = ''
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf8')
    })
    child.on('close', () => {
      const freezes = [...stderr.matchAll(/freeze_duration:\s*([0-9.]+)/g)].map((m) => Number(m[1] || 0))
      const total = freezes.reduce((s, x) => s + (Number.isFinite(x) ? x : 0), 0)
      resolve(Math.max(0, Math.min(1, total / Math.max(0.01, durationSec))))
    })
    child.on('error', () => resolve(0))
  })
}

export async function qualityCheckShot(input: {
  shot: ShotSpec
  filePath: string
  firstFramePath?: string
  source?: 'cloud' | 'upload' | 'existing'
}): Promise<{
  passed: boolean
  score: number
  reasons: string[]
  meta: { durationSec?: number; width?: number; height?: number }
}> {
  const result = await productionQualityCheckShot({
    shot: input.shot,
    filePath: input.filePath,
    targetDurationSec: input.shot.durationSec,
  })
  return {
    passed: result.canEnterRender,
    score: result.qualityScore,
    reasons: result.qualityReasons,
    meta: {
      durationSec: result.generatedClipDurationSec,
      width: result.generatedClipWidth,
      height: result.generatedClipHeight,
    },
  }
}
