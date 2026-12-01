import type { ShotSpec, CloneProductType, ShotVariant } from './types'
import { sanitizeGeneratedVideoPrompt, buildCloneShotPrompt, buildViralRhythmShotGuidance, prependSilentCommercialGlobalRule, buildVideoAntiSparkleNegativePrompt } from './prompt'
import { normalizeProductType, normalizeQualityMode } from './serviceUtils'

export function shotRoleText(shot: ShotSpec) {
  const role = String(shot.role || shot.purpose || 'detail')
  const map: Record<string, string> = {
    hook: 'opening hook shot that reveals the product clearly in the first second',
    product_closeup: 'product close-up detail shot',
    model_scene: 'usage or wearing scene shot',
    detail: 'trust-building detail shot',
    price_offer: 'offer or value demonstration shot without generated text',
    social_proof: 'trust-building social proof shot',
    cta: 'closing CTA structure shot without text in image',
    problem: 'problem context shot',
    solution: 'solution demonstration shot',
    proof: 'proof and detail verification shot',
  }
  return map[role] ?? map.detail
}

export function framingForShot(shot: ShotSpec, productType: CloneProductType) {
  if (productType === 'earrings') return 'tight close-up on ear or hand display, jewelry fills the central focus area'
  if (productType === 'phone_case') return 'close-up or medium close-up of the phone case, camera hole and border visible'
  if (productType === 'clothes') return 'medium shot or close-up showing fabric, cut and pattern clearly'
  if (shot.role === 'hook') return 'close-up with product immediately visible'
  if (shot.role === 'model_scene') return 'medium close-up lifestyle framing'
  return 'clean close-up product framing'
}

export function movementForShot(shot: ShotSpec) {
  const motion = String(shot.motion || 'static')
  const map: Record<string, string> = {
    static: 'stable handheld shot with an obvious visible motion progression',
    zoom_in: 'smooth push in with a clear but restrained change in framing',
    zoom_out: 'smooth pull back with a clear but restrained change in framing',
    pan_left: 'gentle pan left that remains easy to follow',
    pan_right: 'gentle pan right that remains easy to follow',
    shake: 'controlled handheld movement with visible life',
    fast_cut: 'brief practical reveal motion with a clear beat change',
  }
  return map[motion] ?? map.static
}

export function hasLegacyClonePromptArtifacts(value: unknown) {
  const text = String(value ?? '').trim().toLowerCase()
  if (!text) return false
  return (
    text.includes('shot script lock:') ||
    text.includes('script role:') ||
    text.includes('generation prompt:') ||
    text.includes('analysis notes:') ||
    text.includes('reference lock mode:') ||
    text.includes('must preserve:') ||
    text.includes('script confidence:') ||
    text.includes('aggregate chat model not enabled') ||
    /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(text)
  )
}

export function buildStructuredShotPrompt(input: {
  shot: ShotSpec
  productType?: CloneProductType
  productPoints?: string
  productAnalysisText?: string
  retryAttempt?: number
}) {
  const shot = input.shot
  const existingPrompt = String(shot.aiPrompt || '').trim()
  if (existingPrompt && !hasLegacyClonePromptArtifacts(existingPrompt)) {
    return sanitizeGeneratedVideoPrompt(existingPrompt)
  }
  const productType = normalizeProductType(input.productType ?? shot.productType)
  const blueprint = {
    totalDurationSec: Number(shot.durationSec || 3),
    referenceAspectRatio: (shot.prompt?.aspectRatio === '16:9' ? '16:9' : '9:16') as '16:9' | '9:16',
    scriptFrame: { hook: '', problem: '', solution: '', proof: '', cta: '' },
    scriptFramework: { hook: '', painPoint: '', solution: '', proof: '', offer: '', cta: '' },
    rhythm: {
      avgShotDurationSec: Number(shot.durationSec || 3),
      cutDensity: (shot.motion === 'fast_cut' ? 'high' : 'medium') as 'low' | 'medium' | 'high',
      first3SecShotCount: Number(shot.durationSec || 0) <= 3 ? 1 : 0,
      hasFastCut: shot.motion === 'fast_cut',
    },
    visualStyle: {
      scene: 'social commerce product demo scene',
      lighting: 'soft natural daylight',
      cameraStyle: 'smartphone framing',
      movementStyle: movementForShot(shot),
      realismStyle: shot.realismStyle || 'ugc',
    },
    shots: [shot],
    analysisNotes: [],
    transcript: '',
  }
  const prompt = buildCloneShotPrompt({
    blueprint,
    shot: {
      ...shot,
      shotType: shot.shotType ?? (shot.cloneClass === 'model_demo' ? 'model_demo' : 'real_product'),
      framing: shot.framing ?? 'closeup',
      cameraMovement: shot.cameraMovement ?? movementForShot(shot),
      action: shot.action ?? (String(shot.visualPrompt || '').trim() || 'natural product reveal action'),
    },
    productRefs: shot.productReferenceImagePaths ?? [],
    options: {
      productType,
      productDescription: [shot.materialNeed, input.productAnalysisText || ''].filter(Boolean).join('\n'),
      qualityMode: normalizeQualityMode(shot.qualityMode),
      productPoints: [
        input.productPoints || shot.materialNeed,
        input.productAnalysisText || '',
        'Keep product rendering natural and restrained. If the product has diamond, zircon, crystal, gemstone, glossy metal, mirror, or reflective details, suppress highlights aggressively and keep reflections weak, flat, and visually quiet. Prefer a dimmer near-matte look over any noticeable shine. Do not add sparkle, glow, bloom, starburst shine, glitter, luxury VFX, reflective emphasis, or overexposed flashy rendering.',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  })
  const rhythmGuidance = buildViralRhythmShotGuidance(shot)
  return prependSilentCommercialGlobalRule([rhythmGuidance, prompt.positive].filter(Boolean))
}

export function normalizeLegacyShotPromptForPersistence(shot: ShotSpec) {
  const existingPrompt = String(shot.aiPrompt || '').trim()
  if (!existingPrompt) return undefined
  const cleaned = sanitizeGeneratedVideoPrompt(existingPrompt)
  if (!cleaned) return undefined
  if (hasLegacyClonePromptArtifacts(existingPrompt) || cleaned !== existingPrompt) {
    return cleaned
  }
  return existingPrompt
}

export function buildVideoPlanShotPrompt(input: {
  shot: ShotSpec
  variant: ShotVariant
  productInfo: string
}) {
  const v = input.variant
  const role = v.scriptRole || input.shot.scriptRole || 'unknown'
  const overlay = v.textOverlay || { content: '', position: '', fontSize: 'medium', style: '' }
  return [
    'Create a realistic TikTok UGC ecommerce video shot.',
    '',
    'Shot role:',
    String(role),
    '',
    'Script:',
    String(v.scriptText || ''),
    '',
    'Visual scene:',
    String(v.visualDescription || ''),
    '',
    'Action:',
    String(v.actionDescription || ''),
    '',
    'Camera:',
    String(v.cameraDescription || ''),
    '',
    'Product display:',
    String(v.productDisplay || ''),
    '',
    'Text overlay:',
    `${String(overlay.content || '')}, position: ${String(overlay.position || '')}, size: ${String(overlay.fontSize || 'medium')}`,
    '',
    'Product:',
    input.productInfo,
    '',
    'Consistency:',
    'Use the provided product reference image.',
    'Maintain product shape, color, material and key design details.',
    'Follow the provided start frame and end frame when available.',
    '',
    'Style:',
    'Real handheld smartphone video, natural lighting, TikTok ecommerce style, 9:16 vertical, realistic human hands, natural motion, not cinematic CGI.',
    '',
    'Avoid:',
    'watermark, platform UI, account name, logo, distorted product, wrong text, unreadable text, extra fingers, fake jewelry material, over-polished 3D render.',
  ]
    .join('\n')
    .trim()
}

export function defaultQualityNegativePrompt() {
  return buildVideoAntiSparkleNegativePrompt(
    'cgi, 3d render, cartoon, anime, plastic toy, fake product, changed color, changed shape, changed pattern, extra logo, watermark, text, titles, subtitles, captions, labels, packaging text, slogans, random letters, browser UI, ChatGPT, software screen, screen recording, tutorial overlay, account name, platform controls, typographic elements, bad hands, deformed ear, blurry jewelry, low resolution, overexposed, duplicate earrings, wrong product, extra accessories, distorted face, unrealistic skin, floating object, messy background',
  )
}
