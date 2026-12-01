import type { ShotSpec, ShotVariant, ShotVariantScore, CloneScriptVariantCandidate, CloneProject, CloneLocale } from './types'
import { randomUUID } from 'node:crypto'
import { uniqueTags, now } from './serviceUtils'
import { keepEnglishLikeText } from './prompt'

export function createLocalShotVariants(shot: ShotSpec, variantsPerShot: number): ShotVariant[] {
  const total = Math.max(1, Math.min(6, Math.floor(Number(variantsPerShot) || 3)))
  const baseScript = String(shot.scriptText || shot.generationPrompt || shot.visualDescription || '').trim()
  const baseVisual = String(shot.visualDescription || shot.visual || '').trim()
  const baseAction = String(shot.actionDescription || shot.action || '').trim()
  const baseCamera = String(shot.cameraDescription || shot.cameraMovement || '').trim()
  const baseFocus = String(shot.productFocus || shot.materialNeed || '').trim()
  const presets: Array<{
    styleType: ShotVariant['styleType']
    tag: string
    scriptSuffix: string
    visualPrefix: string
    actionPrefix: string
    cameraPrefix: string
  }> = [
    {
      styleType: 'real_person',
      tag: 'high-retention',
      scriptSuffix: '前3秒直接抛出痛点与结果反差，语气更像真实带货口播。',
      visualPrefix: '真实生活场景中的人物带货镜头，',
      actionPrefix: '人物自然演示产品并快速给出结果反馈，',
      cameraPrefix: '手机手持近景快速切入，',
    },
    {
      styleType: 'product_closeup',
      tag: 'high-conversion',
      scriptSuffix: '增加产品细节、材质、使用结果和购买理由。',
      visualPrefix: '产品特写与细节展示镜头，',
      actionPrefix: '突出佩戴、触摸、开合或使用动作，',
      cameraPrefix: '微距推近与平稳移动镜头，',
    },
    {
      styleType: 'aesthetic',
      tag: 'anti-duplicate',
      scriptSuffix: '保留卖点不变，但换成更强场景氛围和视觉差异。',
      visualPrefix: '更强氛围感与高级感的商业短视频画面，',
      actionPrefix: '动作更克制，突出氛围、质感和使用瞬间，',
      cameraPrefix: '更有层次的构图与轻运动镜头，',
    },
    {
      styleType: 'no_person',
      tag: 'product-only',
      scriptSuffix: '弱化人物，强调产品本身、材质、细节和场景关系。',
      visualPrefix: '弱人物或无人空镜商品展示画面，',
      actionPrefix: '通过转动、摆放、局部细节展示卖点，',
      cameraPrefix: '稳定近景与产品转场镜头，',
    },
  ]
  return presets.slice(0, total).map((preset, index) => {
    const scriptText = `${baseScript} ${preset.scriptSuffix}`.trim()
    const visualDescription = `${preset.visualPrefix}${baseVisual}`.trim()
    const actionDescription = `${preset.actionPrefix}${baseAction}`.trim()
    const cameraDescription = `${preset.cameraPrefix}${baseCamera}`.trim()
    const generationPrompt = [
      visualDescription,
      actionDescription,
      cameraDescription,
      `Product focus: ${baseFocus || 'clear product visibility and authentic ecommerce presentation'}.`,
      'Commercial short-video realism, no watermark, no subtitles, no UI, no logo, 9:16 vertical frame.',
    ].join(' ')
    return {
      id: randomUUID(),
      shotId: shot.id,
      scriptRole: shot.scriptRole,
      styleType: preset.styleType,
      scriptText,
      visualDescription,
      sceneDescription: String(shot.sceneDescription?.location || shot.sceneDescription?.background || '').trim(),
      actionDescription,
      cameraDescription,
      productDisplay: baseFocus,
      textOverlay: {
        content: String(shot.textOverlay?.content || shot.onScreenText || '').trim(),
        position: String(shot.textOverlay?.position || 'center').trim(),
        fontSize: String(shot.textOverlay?.fontSize || 'medium').trim(),
        style: String(shot.textOverlay?.style || 'clean').trim(),
      },
      generationPrompt,
      negativePrompt: String(shot.negativePrompt || 'blurry, fake hands, broken product, watermark, subtitle, logo, UI').trim(),
      variationTags: uniqueTags([preset.tag, shot.scriptRole, shot.shotType, shot.realismStyle]),
      isSelected: index === 0,
      createdAt: now() + index,
    }
  })
}

export function createLocalVariantScores(shot: ShotSpec, variants: ShotVariant[]): ShotVariantScore[] {
  return variants.map((variant, index) => {
    const base =
      variant.styleType === 'real_person'
        ? { hook: 8.9, engagement: 8.8, conversion: 8.4, gmv: 8.4, realism: 8.7, duplicate: 4.1 }
        : variant.styleType === 'product_closeup'
          ? { hook: 8.1, engagement: 8.0, conversion: 9.1, gmv: 8.9, realism: 8.5, duplicate: 4.4 }
          : variant.styleType === 'aesthetic'
            ? { hook: 7.8, engagement: 8.4, conversion: 8.0, gmv: 7.9, realism: 8.2, duplicate: 3.2 }
            : { hook: 7.6, engagement: 7.5, conversion: 8.5, gmv: 8.2, realism: 8.4, duplicate: 3.5 }
    const totalScore = Number(
      (
        0.25 * base.hook +
        0.15 * base.engagement +
        0.3 * base.conversion +
        0.2 * base.gmv +
        0.1 * base.realism -
        0.15 * base.duplicate
      ).toFixed(2),
    )
    return {
      variantId: variant.id,
      hookScore: base.hook,
      engagementScore: base.engagement,
      conversionScore: base.conversion,
      gmvScore: base.gmv,
      realismScore: base.realism,
      duplicateRiskScore: base.duplicate,
      totalScore,
      reason:
        index === 0
          ? `本地兜底候选：优先保留 ${shot.scriptRole || '原始'} 分镜的卖点结构，并增强前3秒和真实感。`
          : `本地兜底候选：保留原始卖点逻辑，改变镜头风格与画面组织，避免整片空白。`,
      suggestion:
        variant.styleType === 'product_closeup'
          ? '适合强调细节、材质和转化展示。'
          : variant.styleType === 'no_person'
            ? '适合弱人物镜头或高频商品展示。'
            : '适合继续生成并观察转化效果。',
    }
  })
}

export const SCRIPT_VARIANT_BANNED_PATTERNS = [
  /\bturn(?:s|ing)?\b/i,
  /\brotate(?:s|d|ing)?\b/i,
  /\bswing(?:s|ing)?\b/i,
  /\bshake(?:s|n|ing)?\b/i,
  /\btouch(?:es|ed|ing)?\b/i,
  /\bhold(?:s|ing)?\b/i,
  /\bwear(?:s|ing)?\b/i,
  /\breveal(?:s|ed|ing)?\b/i,
  /\bhidden parts?\b/i,
  /\binside\b/i,
  /\bback side\b/i,
  /\bstructure\b/i,
  /\bhinged?\b/i,
  /\bcurved post\b/i,
  /\bshine(?:s|d|ing)?\b/i,
  /\bglow(?:s|ed|ing)?\b/i,
  /\bsparkle(?:s|d|ing)?\b/i,
  /\bhighlight(?:s|ed|ing)?\b/i,
  /\bluxury\b/i,
  /\bbeautiful\b/i,
  /\bpremium\b/i,
  /\bstunning\b/i,
]

export const SCRIPT_VARIANT_SAFE_FALLBACKS = [
  'Close-up shot of the earring.',
  'Camera slowly zooms in.',
  'No angle change.',
].join(' ')

export function sanitizeSafeVariantText(value: unknown, fallback = SCRIPT_VARIANT_SAFE_FALLBACKS) {
  let text = keepEnglishLikeText(String(value || '').replace(/\s+/g, ' ').trim(), '').trim()
  if (!text) return fallback
  text = text
    .replace(/\bmodel turns? head\b/gi, '')
    .replace(/\bshow product details\b/gi, 'camera slowly zooms in')
    .replace(/\bearring shines\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  for (const pattern of SCRIPT_VARIANT_BANNED_PATTERNS) {
    text = text.replace(pattern, '').replace(/\s+/g, ' ').trim()
  }
  return text || fallback
}

export function scriptVariantSafetyPenalty(input: {
  scriptText?: string
  visualDescription?: string
  actionDescription?: string
  cameraDescription?: string
}) {
  const text = [
    input.scriptText,
    input.visualDescription,
    input.actionDescription,
    input.cameraDescription,
  ].map((item) => keepEnglishLikeText(item || '', '').toLowerCase()).join(' ')
  let penalty = 0
  for (const pattern of SCRIPT_VARIANT_BANNED_PATTERNS) {
    if (pattern.test(text)) penalty += 2.5
  }
  if (!/\b(zoom|pan|static|close-?up|focus|centered|camera|framing)\b/i.test(text)) penalty += 2
  return Number(penalty.toFixed(2))
}

export function sanitizeVariantShotScriptRow<T extends {
  scriptText: string
  visualDescription: string
  actionDescription: string
  cameraDescription: string
  generationPrompt: string
}>(row: T): T {
  const scriptText = sanitizeSafeVariantText(row.scriptText)
  const visualDescription = 'Keep the exact reference composition.'
  const actionDescription = 'A small visible gesture or product handling beat keeps the frame alive.'
  const cameraDescription = sanitizeSafeVariantText(row.cameraDescription, 'Gentle handheld movement with a visible sense of progression.')
  return {
    ...row,
    scriptText,
    visualDescription,
    actionDescription,
    cameraDescription,
    generationPrompt: [
      'Keep a visible sense of motion in the shot.',
      'Use gentle camera movement and a small natural action beat.',
      'Keep the product and subject identity stable.',
      scriptText,
      visualDescription,
      cameraDescription,
    ].join(' '),
  }
}

export function applyScriptVariantSafetyToCandidate(candidate: CloneScriptVariantCandidate) {
  const shotScripts = (candidate.shotScripts ?? []).map((row) => sanitizeVariantShotScriptRow(row))
  const penalty = shotScripts.reduce((sum, row) => sum + scriptVariantSafetyPenalty(row), 0)
  return {
    ...candidate,
    shotScripts,
    score: Number(Math.max(0, Number(candidate.score || 0) - penalty).toFixed(2)),
    summary: String(candidate.summary || '').trim() || shotScripts.map((row) => row.scriptText).filter(Boolean).slice(0, 3).join(' / ').slice(0, 220),
    fullScript: shotScripts
      .slice()
      .sort((a, b) => Number(a.shotIndex || 0) - Number(b.shotIndex || 0))
      .map((row, rowIndex) => `#${rowIndex + 1} ${row.scriptRole || 'unknown'}\n${String(row.scriptText || '').trim()}`)
      .join('\n\n'),
    reason: [String(candidate.reason || '').trim(), penalty > 0 ? `Safety penalty ${penalty.toFixed(2)}` : 'Safety cleared'].filter(Boolean).join(' | '),
  }
}

export function buildVariantCandidateTitle(index: number, scoreHint: number) {
  return `脚本变体 ${index + 1} · ${scoreHint.toFixed(1)}`
}

export function buildReferenceScriptCandidate(baseShots: ShotSpec[]): CloneScriptVariantCandidate {
  const orderedShots = [...baseShots].sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  const shotScripts = orderedShots.map((shot, shotIndex) => ({
    shotId: shot.id,
    shotIndex,
    timeRange: buildShotTimeRange(shot),
    scriptText: String(shot.scriptText || '').trim(),
    scriptRole: (String(shot.scriptRole || 'unknown').trim() || 'unknown') as ShotSpec['scriptRole'],
    visualDescription: String(shot.visualDescription || '').trim(),
    actionDescription: String(shot.actionDescription || '').trim(),
    cameraDescription: String(shot.cameraDescription || '').trim(),
    generationPrompt: String(shot.generationPrompt || '').trim(),
  }))
  return {
    id: randomUUID(),
    title: '参考视频原脚本',
    summary:
      shotScripts
        .map((row) => row.scriptText)
        .filter(Boolean)
        .slice(0, 3)
        .join(' / ')
        .slice(0, 220) || '沿用参考视频拆解出的原始脚本内容',
    fullScript: composeWholeScriptFromShots(
      orderedShots.map((shot) => ({
        ...shot,
        scriptText: String(shot.scriptText || '').trim(),
        scriptRole: shot.scriptRole,
        visualDescription: String(shot.visualDescription || '').trim(),
        actionDescription: String(shot.actionDescription || '').trim(),
        cameraDescription: String(shot.cameraDescription || '').trim(),
        generationPrompt: String(shot.generationPrompt || '').trim(),
      })),
    ),
    shotScripts,
    score: 10,
    reason: '默认沿用参考视频原始脚本，不自动切换到高分变体',
    selected: true,
    createdAt: now(),
  }
}

export function normalizeCandidateText(value: unknown) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

export function isLightRewriteCandidate(base: string, candidate: string) {
  const baseText = normalizeCandidateText(base).toLowerCase()
  const candidateText = normalizeCandidateText(candidate).toLowerCase()
  if (!candidateText) return false
  if (!baseText) return true
  if (candidateText === baseText) return true
  if (candidateText.includes(baseText) || baseText.includes(candidateText)) return true
  const baseTokens = new Set(baseText.split(/[^a-z0-9\u4e00-\u9fa5]+/i).filter(Boolean))
  const candidateTokens = candidateText.split(/[^a-z0-9\u4e00-\u9fa5]+/i).filter(Boolean)
  if (!baseTokens.size || !candidateTokens.length) return false
  const overlap = candidateTokens.filter((token) => baseTokens.has(token)).length
  return overlap / Math.max(1, candidateTokens.length) >= 0.45
}

export function shouldKeepVariantField(base: string, candidate: string, options?: { allowBroaderRewrite?: boolean }) {
  const baseText = normalizeCandidateText(base)
  const candidateText = normalizeCandidateText(candidate)
  if (!candidateText) return false
  if (!baseText) return true
  if (candidateText === baseText) return true
  if (options?.allowBroaderRewrite) {
    if (candidateText.length >= Math.min(12, Math.max(6, Math.floor(baseText.length * 0.2)))) return true
  }
  return isLightRewriteCandidate(baseText, candidateText)
}

export function alignVariantShotToBase(input: {
  baseShot: ShotSpec
  shotIndex: number
  raw: any
}) {
  const baseTimeRange = buildShotTimeRange(input.baseShot)
  const rawRole = String(input.raw?.scriptRole || '').trim()
  const rawTimeRange = String(input.raw?.timeRange || input.raw?.time_range || '').trim()
  const baseScriptText = String(input.baseShot.scriptText || '').trim()
  const baseVisualDescription = String(input.baseShot.visualDescription || '').trim()
  const baseActionDescription = String(input.baseShot.actionDescription || '').trim()
  const baseCameraDescription = String(input.baseShot.cameraDescription || '').trim()
  const baseGenerationPrompt = String(input.baseShot.generationPrompt || '').trim()
  const candidateScriptText = keepEnglishLikeText(String(input.raw?.scriptText || '').trim(), '').trim()
  const candidateVisualDescription = String(input.raw?.visualDescription || '').trim()
  const candidateActionDescription = String(input.raw?.actionDescription || '').trim()
  const candidateCameraDescription = String(input.raw?.cameraDescription || '').trim()
  const candidateGenerationPrompt = String(input.raw?.generationPrompt || '').trim()

  return {
    shotId: input.baseShot.id,
    shotIndex: input.shotIndex,
    timeRange: rawTimeRange && rawTimeRange === baseTimeRange ? rawTimeRange : baseTimeRange,
    scriptText: shouldKeepVariantField(baseScriptText, candidateScriptText, { allowBroaderRewrite: true }) ? candidateScriptText : baseScriptText,
    scriptRole:
      rawRole && rawRole === String(input.baseShot.scriptRole || 'unknown').trim()
        ? (rawRole as ShotSpec['scriptRole'])
        : ((String(input.baseShot.scriptRole || 'unknown').trim() || 'unknown') as ShotSpec['scriptRole']),
    visualDescription: shouldKeepVariantField(baseVisualDescription, candidateVisualDescription, { allowBroaderRewrite: true })
      ? candidateVisualDescription
      : baseVisualDescription,
    actionDescription: shouldKeepVariantField(baseActionDescription, candidateActionDescription, { allowBroaderRewrite: true })
      ? candidateActionDescription
      : baseActionDescription,
    cameraDescription: shouldKeepVariantField(baseCameraDescription, candidateCameraDescription, { allowBroaderRewrite: true })
      ? candidateCameraDescription
      : baseCameraDescription,
    generationPrompt: shouldKeepVariantField(baseGenerationPrompt, candidateGenerationPrompt, { allowBroaderRewrite: true })
      ? candidateGenerationPrompt
      : baseGenerationPrompt || [baseScriptText, baseVisualDescription, baseActionDescription, baseCameraDescription].filter(Boolean).join('\n'),
  }
}

export function pickHighestScoreCandidate(candidates: CloneScriptVariantCandidate[]) {
  return candidates
    .slice()
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))[0] || null
}

export const SCRIPT_VARIANT_AUTO_SELECT_THRESHOLD = 8.5

export function pickDefaultScriptVariantCandidate(input: {
  referenceCandidate: CloneScriptVariantCandidate
  generatedCandidates: CloneScriptVariantCandidate[]
}) {
  const bestGeneratedCandidate = pickHighestScoreCandidate(input.generatedCandidates)
  if (!bestGeneratedCandidate) return input.referenceCandidate
  return Number(bestGeneratedCandidate.score || 0) > SCRIPT_VARIANT_AUTO_SELECT_THRESHOLD
    ? bestGeneratedCandidate
    : input.referenceCandidate
}

export function normalizeVariantComparisonText(value: unknown) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function areVariantCandidatesNearDuplicate(a: CloneScriptVariantCandidate, b: CloneScriptVariantCandidate) {
  const aSummary = normalizeVariantComparisonText(a.summary)
  const bSummary = normalizeVariantComparisonText(b.summary)
  const aShots = (a.shotScripts ?? []).map((row) => normalizeVariantComparisonText(row.scriptText)).join(' | ')
  const bShots = (b.shotScripts ?? []).map((row) => normalizeVariantComparisonText(row.scriptText)).join(' | ')
  return Boolean(aSummary && bSummary && aSummary === bSummary) || Boolean(aShots && bShots && aShots === bShots)
}

export function hasEnoughVariantDiversity(candidates: CloneScriptVariantCandidate[]) {
  const generated = candidates.filter((item) => item.title !== '参考视频原脚本')
  if (generated.length <= 1) return generated.length === 1
  for (let i = 0; i < generated.length; i += 1) {
    for (let j = i + 1; j < generated.length; j += 1) {
      if (!areVariantCandidatesNearDuplicate(generated[i], generated[j])) return true
    }
  }
  return false
}

/** The script each project actually turned into a video, as "do not repeat" context for its variants. */
export function collectVariantAvoidScripts(projects: Array<Pick<CloneProject, 'scriptVariantCandidates' | 'selectedScriptVariantId'>>) {
  const seen = new Set<string>()
  const out: Array<{ title: string; summary: string }> = []
  for (const project of projects) {
    const candidates = project.scriptVariantCandidates ?? []
    const used = candidates.find((item) => item.id === project.selectedScriptVariantId) || candidates.find((item) => item.selected)
    const title = String(used?.title || '').trim()
    const summary = String(used?.summary || '').trim()
    const key = `${title}|${summary}`
    if ((!title && !summary) || seen.has(key)) continue
    seen.add(key)
    out.push({ title, summary })
  }
  return out.slice(-8)
}

export function scriptVariantThemePreset(index: number, locale: CloneLocale) {
  if (locale === 'zh-CN') {
    const presets = [
      {
        title: '潮流前卫',
        summaryPrefix: '强调个性表达与视觉冲击，突出潮流佩戴氛围。',
        reason: '偏潮流前卫角度，强化第一眼吸引力',
        shotPrefix: '潮流感表达：',
      },
      {
        title: '日常百搭',
        summaryPrefix: '强调日常佩戴与轻松搭配，降低决策门槛。',
        reason: '偏日常百搭角度，突出通勤与日常适配',
        shotPrefix: '日常感表达：',
      },
      {
        title: '礼物心动',
        summaryPrefix: '强调精致细节与礼物感受，突出心动氛围。',
        reason: '偏礼赠心动角度，强化精致与惊喜感',
        shotPrefix: '礼物感表达：',
      },
      {
        title: '质感细节',
        summaryPrefix: '强调材质、做工与局部细节，突出高级感。',
        reason: '偏质感细节角度，强化材质与工艺卖点',
        shotPrefix: '质感向表达：',
      },
    ]
    return presets[index % presets.length]
  }
  const presets = [
    { title: 'Trend Focus', summaryPrefix: 'Lean into trend expression and visual punch.', reason: 'Trend-led angle with stronger first-glance impact', shotPrefix: 'Trend angle: ' },
    { title: 'Daily Match', summaryPrefix: 'Lean into daily wear and easy matching.', reason: 'Daily-wear angle with lower decision pressure', shotPrefix: 'Daily angle: ' },
    { title: 'Gift Mood', summaryPrefix: 'Lean into refined details and giftable mood.', reason: 'Gift-led angle with stronger emotional appeal', shotPrefix: 'Gift angle: ' },
    { title: 'Detail Craft', summaryPrefix: 'Lean into material, finish, and crafted details.', reason: 'Detail-led angle with stronger craftsmanship focus', shotPrefix: 'Detail angle: ' },
  ]
  return presets[index % presets.length]
}

export function applyVariantTheme(candidate: CloneScriptVariantCandidate, themeIndex: number, locale: CloneLocale) {
  if (candidate.title === '参考视频原脚本') return candidate
  const preset = scriptVariantThemePreset(themeIndex, locale)
  const shotScripts = (candidate.shotScripts ?? []).map((row, shotIndex) => {
    const baseScriptText = normalizeCandidateText(row.scriptText)
    const nextScriptText = `${preset.shotPrefix}${baseScriptText || `分镜 ${shotIndex + 1} 围绕 ${preset.title} 角度表达`}`.trim()
    return {
      ...row,
      scriptText: nextScriptText,
      visualDescription: row.visualDescription ? `${preset.title}风格下，${row.visualDescription}` : row.visualDescription,
      actionDescription: row.actionDescription ? `${preset.title}重点下，${row.actionDescription}` : row.actionDescription,
      cameraDescription: row.cameraDescription ? `${preset.title}表达方式，${row.cameraDescription}` : row.cameraDescription,
      generationPrompt: row.generationPrompt ? `${preset.summaryPrefix}\n${row.generationPrompt}` : row.generationPrompt,
    }
  })
  return {
    ...candidate,
    title: `${preset.title} · ${candidate.title}`,
    summary: `${preset.summaryPrefix} ${candidate.summary || ''}`.trim().slice(0, 220),
    reason: preset.reason,
    shotScripts,
    fullScript: shotScripts
      .slice()
      .sort((a, b) => Number(a.shotIndex || 0) - Number(b.shotIndex || 0))
      .map((row, rowIndex) => `#${rowIndex + 1} ${row.scriptRole || 'unknown'}\n${String(row.scriptText || row.generationPrompt || row.visualDescription || '').trim()}`)
      .join('\n\n'),
  }
}

export function enforceVariantCandidateDiversity(candidates: CloneScriptVariantCandidate[], locale: CloneLocale) {
  return candidates.map((candidate, index) => {
    if (index === 0 || !candidates.slice(0, index).some((prev) => areVariantCandidatesNearDuplicate(prev, candidate))) {
      return applyScriptVariantSafetyToCandidate(candidate)
    }
    return applyScriptVariantSafetyToCandidate(applyVariantTheme(candidate, index - 1, locale))
  })
}

export function composeWholeScriptFromShots(shots: ShotSpec[]) {
  return shots
    .sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
    .map((shot, idx) => `#${idx + 1} ${shot.scriptRole || 'unknown'}\n${String(shot.scriptText || shot.generationPrompt || shot.visualDescription || '').trim()}`)
    .join('\n\n')
}

export function buildShotTimeRange(shot: Pick<ShotSpec, 'startSec' | 'endSec' | 'durationSec'>) {
  const startSec = Number(shot.startSec || 0)
  const fallbackEnd = startSec + Number(shot.durationSec || 0)
  const requestedEnd = Number(shot.endSec ?? fallbackEnd)
  const clampedEnd = Math.max(startSec + 0.5, Math.min(requestedEnd, startSec + 8))
  return `${startSec.toFixed(1)}s-${clampedEnd.toFixed(1)}s`
}

/** Prompt lines that keep a variant project from repeating scripts already made from the same reference. */
export function buildAvoidScriptsPromptLines(avoidScripts?: Array<{ title: string; summary: string }>) {
  const rows = (avoidScripts ?? [])
    .map((item) => ({ title: String(item?.title || '').trim(), summary: String(item?.summary || '').trim() }))
    .filter((item) => item.title || item.summary)
    .slice(0, 8)
  if (!rows.length) return []
  return [
    'These script angles were already produced as videos from this same reference. This run exists to test new angles against them.',
    'Every variant must take a clearly different hook and selling emphasis from all of them, while keeping the shot order and structure:',
    ...rows.map((item, index) => `Already used ${index + 1}: ${item.title}${item.summary ? ` - ${item.summary.slice(0, 200)}` : ''}`),
  ]
}
