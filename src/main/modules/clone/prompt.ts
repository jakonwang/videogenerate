import type { CloneBlueprint, CloneProductMode, CloneProductType, CloneQualityMode, ReferenceLock, ShotSpec } from './types'
import { inferCloneProductTypeFromText, isJewelryTarget, normalizeCloneProductType } from './productCategory'
import { fillClonePromptTemplate, getActiveClonePromptTemplate } from './promptTemplateRegistry'

function cleanText(value: unknown, fallback: string) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text || fallback
}

function containsCjk(value: string) {
  return /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(value)
}

export function keepEnglishLikeText(value: unknown, fallback = '') {
  const text = String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u3000-\u303f\uff00-\uffef]/g, ' ')
    .replace(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text || fallback
}

function extractEnglishSegments(value: unknown) {
  const normalized = keepEnglishLikeText(value)
  return normalized
    .split(/(?<=[.!?])\s+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => /[a-z]{3,}/i.test(item))
}

function normalizePromptLine(value: unknown) {
  return String(value ?? '')
    .replace(/\r/g, '\n')
    .split('\n')
    .flatMap((item) => extractEnglishSegments(item))
    .filter(Boolean)
}

function shouldDropPromptLine(line: string) {
  const lowered = line.toLowerCase()
  return (
    lowered === '[lighting]' ||
    lowered === '[lighting].' ||
    lowered === 'lighting' ||
    lowered === 'lighting.' ||
    lowered === 'lighting:' ||
    lowered === 'lighting:.' ||
    lowered.startsWith('script confidence:') ||
    lowered.startsWith('analysis notes:') ||
    lowered.startsWith('script negative:') ||
    lowered.startsWith('reference lock mode:') ||
    lowered.startsWith('must preserve:') ||
    lowered.includes('script analysis failed') ||
    lowered.includes('aggregate chat model not enabled') ||
    lowered.includes('model not register:') ||
    lowered.includes('traceid:') ||
    lowered.includes('http 400:') ||
    lowered.includes('http 500:') ||
    lowered.includes('error invoking remote method') ||
    lowered.includes('fetch failed')
  )
}

function stripBrokenTail(line: string) {
  return line
    .replace(/^remium\b/i, 'Premium')
    .replace(/slow push-i$/i, 'slow push-in')
    .replace(/\bzoom_in\s+\d+\s*\./gi, 'zoom_in.')
    .replace(/\b(reference video|action|scene|lighting|camera|style|quality)\s+\d+\b/gi, '$1')
    .replace(/\b(static|closeup|close-up|no redesign|high fidelity|stable)\s+\d+\b/gi, '$1')
    .replace(/\s+\d+\s*$/g, '')
    .replace(/\.\./g, '.')
    .replace(/\btraceid\s*:\s*\S+/gi, '')
    .replace(/\bhttp\s*(400|401|403|404|429|500|502|503)\s*:\s*.*$/gi, '')
    .replace(/[;,:-]?\s*(script confidence|analysis notes|script negative|reference lock mode)\s*:?.*$/i, '')
    .trim()
}

function stripPromptTimelineArtifacts(line: string) {
  return line
    .replace(/\b\d+(?:\.\d+)?\s*s\s*-\s*\d+(?:\.\d+)?\s*s\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:seconds?|secs?)\s*-\s*\d+(?:\.\d+)?\s*(?:seconds?|secs?)\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*s\b/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:seconds?|secs?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function dedupePromptLines(lines: string[]) {
  const kept: string[] = []
  const seen = new Set<string>()
  for (const raw of lines) {
    const line = stripBrokenTail(raw)
    if (!line || shouldDropPromptLine(line)) continue
    const key = line.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    kept.push(line)
  }
  return kept
}

function sentenceCase(value: string) {
  const text = value.trim()
  if (!text) return text
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function pickPromptLinesByKeywords(value: unknown, keywords: string[]) {
  const lines = dedupePromptLines(normalizePromptLine(value))
  return lines.filter((line) => {
    const lowered = line.toLowerCase()
    return keywords.some((keyword) => lowered.includes(keyword))
  })
}

function normalizeLightingHint(line: string) {
  const normalized = sentenceCase(
    line
      .replace(/^\[lighting\]\.?\s*/i, '')
      .replace(/^lighting\s*:?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
  if (!normalized) return ''
  const lowered = normalized.toLowerCase()
  if (lowered === 'flat diffuse lighting.' || lowered === 'flat diffuse lighting') return ''
  return normalized.endsWith('.') ? normalized : `${normalized}.`
}

function normalizeCameraHint(line: string) {
  const normalized = sentenceCase(
    stripPromptTimelineArtifacts(line)
      .replace(/^\[camera\]\.?\s*/i, '')
      .replace(/^camera\s*:?\s*/i, '')
      .replace(/\s+/g, ' ')
      .trim(),
  )
  if (!normalized) return ''
  const lowered = normalized.toLowerCase()
  if (lowered === 'static camera.' || lowered === 'static camera') return ''
  return normalized.endsWith('.') ? normalized : `${normalized}.`
}

function inferCameraFramingFromScript(input: {
  scriptText?: unknown
  cameraDescription?: unknown
  framing?: unknown
  shotType?: unknown
}) {
  const candidates = [
    keepEnglishLikeText(input.scriptText || '', '').trim(),
    keepEnglishLikeText(input.cameraDescription || '', '').trim(),
    keepEnglishLikeText(input.framing || '', '').trim(),
    keepEnglishLikeText(input.shotType || '', '').trim(),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  if (!candidates) return ''
  if (candidates.includes('extreme close-up') || candidates.includes('extreme closeup') || candidates.includes('extreme_closeup')) {
    return 'Extreme close-up.'
  }
  if (candidates.includes('close-up') || candidates.includes('closeup') || candidates.includes('detail shot')) {
    return 'Close-up.'
  }
  if (candidates.includes('medium shot') || candidates.includes('mid shot') || candidates.includes('waist shot')) {
    return 'Medium shot.'
  }
  if (candidates.includes('wide shot') || candidates.includes('full shot')) {
    return 'Wide shot.'
  }
  if (candidates.includes('overhead') || candidates.includes('top-down') || candidates.includes('top down')) {
    return 'Overhead shot.'
  }
  return ''
}

function extractCameraMovementOnlySentenceList(input: {
  scriptText?: unknown
  cameraDescription?: unknown
  motion?: unknown
}) {
  const corpus = [input.scriptText, input.cameraDescription]
    .map((item) => stripSpeechCueText(item || ''))
    .map((item) => keepEnglishLikeText(item || '', '').trim())
    .filter(Boolean)
    .join('\n')

  const normalized = corpus
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => stripPromptTimelineArtifacts(line).trim())
    .map((line) => line.replace(/^\[camera\]\.?\s*/i, '').trim())
    .map((line) => line.replace(/^\d+(?:\.\d+)?s\s*-\s*\d+(?:\.\d+)?s\s*/i, '').trim())
    .map((line) =>
      line
        .replace(/^(?:extreme\s+close-?up|close-?up|medium|wide|overhead)\s+shot\.?\s*/i, '')
        .replace(/^(?:extreme\s+close-?up|close-?up|medium|wide|overhead)\.?\s*/i, '')
        .trim(),
    )
    .map((line) => sentenceCase(line))
    .filter(Boolean)

  const movementOnly = normalized.filter((line) =>
    /\b(camera|pan|tilt|zoom|push|pull|track|dolly|slide|glide|move|moving|movement|static|steady|handheld)\b/i.test(line),
  )

  if (movementOnly.length) {
    return Array.from(new Set(movementOnly.map((line) => (line.endsWith('.') ? line : `${line}.`))))
  }

  const fallback = keepEnglishLikeText(input.motion || '', '').trim()
  return fallback ? [sentenceCase(fallback.endsWith('.') ? fallback : `${fallback}.`)] : []
}

function composePromptParagraphs(sections: Array<string | null | undefined>, maxChars = 1800) {
  const parts = sections
    .map((item) => sanitizeGeneratedVideoPrompt(item || '', 600))
    .map((item) => item.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((item) => sentenceCase(item.endsWith('.') ? item : `${item}.`))
  const compact = Array.from(new Set(parts)).join('\n\n')
  return sanitizeGeneratedVideoPrompt(compact, maxChars)
}

/**
 * 默认分镜视频提示词：短、动作优先。
 * 先一句话说这个镜头怎么动（参考运镜 + 参考动作 + 品类自然动作），再锁首帧里的商品和场景，最后静音。
 * 只用提示词管理里登记过的占位符，用户把它复制去改也能直接保存。
 * 品类材质说明（珠宝才写金属/宝石，服装写面料……）由代码插在 Product Lock 后面，只在用内置模板时加。
 */
const PHYSICAL_LIGHTING_LOCK_VIDEO_TEMPLATE = `Shot: {{cameraMovement}}, continuing the base image as one real, continuous camera recording at natural speed.
{{referenceActionLine}}
- Natural Motion: {{specificMicroAction}}
{{referenceSceneLine}}

Locked from the base image:
- Product Lock: The {{productName}} stays the exact same single product shown in the base image, with the same shape, size, proportions, color, details and position. Do not redesign or regenerate it and do not invent unseen parts; if a movement would change the product, keep it still instead.
- Scene Lock: Keep the base image framing, background, lighting direction and color grade. No new objects, props, text or logos.
{{referenceLookLine}}
{{faceRuleLine}}

Silent: the shot has no speech. No talking, no lip-sync, no mouth performance; lips stay closed or relaxed.
Look: real camera footage with true-to-life materials. No CGI look, no glow, starburst or lens flare. Single panel only.`

/** The line of the built-in template the category material note goes after. */
const DEFAULT_TEMPLATE_MATERIAL_ANCHOR = '- Scene Lock:'

/** Built-in shot video template, shown in prompt management as the default version. */
export const DEFAULT_SHOT_VIDEO_PROMPT_TEMPLATE = PHYSICAL_LIGHTING_LOCK_VIDEO_TEMPLATE

/**
 * How the video prompt talks about each product category.
 * `faceRule`:
 *   - `anonymous`: the camera stays cropped on the body part and the face stays out of frame.
 *   - `follow_base_image`: model-presentation shots may show the face exactly as the base image does.
 */
type VideoSlotProfile = {
  productName: string
  targetBodyPart: string
  cameraMovement: string
  microAction: string
  faceRule: 'anonymous' | 'follow_base_image'
}

const VIDEO_SLOT_PROFILES: Record<CloneProductType, VideoSlotProfile> = {
  earrings: {
    productName: 'Earring',
    targetBodyPart: 'Ear lobe',
    cameraMovement: 'Subtle handheld close-up on the ear area',
    microAction: 'The earring sways naturally under gravity with gentle realistic movement.',
    faceRule: 'anonymous',
  },
  necklace: {
    productName: 'Necklace',
    targetBodyPart: 'Collarbone and Neck',
    cameraMovement: 'Subtle handheld close-up on the neck and collarbone area',
    microAction: 'The necklace rests on the collarbone and shifts gently with natural breathing.',
    faceRule: 'anonymous',
  },
  ring: {
    productName: 'Ring',
    targetBodyPart: 'Hand and Fingers',
    cameraMovement: 'Subtle handheld sliding tilt across the fingers',
    microAction: 'The accessory moves naturally and gently with realistic micro-shadows as the fingers shift slightly.',
    faceRule: 'anonymous',
  },
  bracelet: {
    productName: 'Bracelet',
    targetBodyPart: 'Wrist and Hand',
    cameraMovement: 'Subtle handheld sliding tilt across the wrist',
    microAction: 'The wrist turns gently so the bracelet settles naturally under gravity with realistic micro-shadows.',
    faceRule: 'anonymous',
  },
  phone_case: {
    productName: 'Phone Case',
    targetBodyPart: 'Hands and Fingers',
    cameraMovement: 'Micro-handheld camera movement focusing on the hands',
    microAction: 'The hand turns the phone gently so the case back, edges, and camera cutout stay readable, with realistic micro-shadows.',
    faceRule: 'anonymous',
  },
  toy: {
    productName: 'Toy',
    targetBodyPart: 'Hands and Fingers',
    cameraMovement: 'Micro-handheld camera movement focusing on the hands',
    microAction: 'The hand holds and gently turns the toy so its shape and details stay readable, with realistic micro-shadows.',
    faceRule: 'anonymous',
  },
  clothes: {
    productName: 'Garment',
    targetBodyPart: 'Torso and Outfit',
    cameraMovement: 'Gentle handheld movement following the outfit',
    microAction: 'The model shifts posture naturally so the fabric drapes, folds, and moves realistically.',
    faceRule: 'follow_base_image',
  },
  bag: {
    productName: 'Bag',
    targetBodyPart: 'Hand, Arm and Shoulder carrying the bag',
    cameraMovement: 'Gentle handheld movement following the bag',
    microAction: 'The model adjusts the grip or strap naturally so the bag moves with believable weight.',
    faceRule: 'follow_base_image',
  },
  shoes: {
    productName: 'Shoes',
    targetBodyPart: 'Feet and Ankles',
    cameraMovement: 'Low handheld movement following the feet',
    microAction: 'The feet shift or step gently so the shoes flex naturally against the ground.',
    faceRule: 'anonymous',
  },
  general: {
    productName: 'Product',
    targetBodyPart: 'Hands and Fingers',
    cameraMovement: 'Micro-handheld camera movement focusing on the hands',
    microAction: 'The product moves naturally and gently with realistic micro-shadows.',
    faceRule: 'follow_base_image',
  },
}

const JEWELRY_MATERIAL_NOTE =
  'Metal and stones keep their exact color, shape and count; highlights stay small, stay on the surface and move with it. No added sparkle, glow or shine.'

/**
 * 品类材质说明：只有珠宝写金属 / 宝石，服装写面料垂坠，包装类（美妆、日用等归 general）写包装文字不变。
 * 只在内置模板里插入，用户自定义模板不受影响。
 */
const VIDEO_MATERIAL_NOTES: Record<CloneProductType, string> = {
  earrings: JEWELRY_MATERIAL_NOTE,
  necklace: JEWELRY_MATERIAL_NOTE,
  ring: JEWELRY_MATERIAL_NOTE,
  bracelet: JEWELRY_MATERIAL_NOTE,
  clothes:
    'Fabric keeps its exact color, print, weave, cut and fit; it drapes, folds and sways with gravity and body motion. Never change the pattern, logo, neckline or length.',
  bag: 'Leather or fabric, hardware, stitching and logo stay exactly the same; the bag moves with believable weight.',
  shoes: 'Upper material, sole, laces and logo stay exactly the same; the shoes flex only where real shoes bend.',
  phone_case: 'Case color, print, edges and camera cutout stay exactly the same; reflections follow the real surface finish.',
  toy: 'Colors, shape, printed details and parts stay exactly the same; no extra or missing parts.',
  general:
    'Packaging shape, label, logo, printed text and colors stay exactly the same and readable; no new, blurred or changed text.',
}

export function cloneVideoMaterialNote(productType?: unknown) {
  return VIDEO_MATERIAL_NOTES[normalizeCloneProductType(productType)]
}

/** Human-readable product name for a category, as used inside prompts ("Earring", "Garment", "Product"). */
export function cloneProductDisplayName(productType?: unknown) {
  return VIDEO_SLOT_PROFILES[normalizeCloneProductType(productType)].productName
}

function normalizeTemplateText(value: unknown, fallback = '') {
  return sanitizeGeneratedVideoPrompt(keepEnglishLikeText(value, fallback), 220).replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim() || fallback
}

/**
 * The category that drives the video prompt wording.
 * An explicit category always wins. Only `general` falls back to whole-word
 * inference over product-describing text.
 */
function resolveVideoSlotProductType(input: { productType?: unknown; productText: string }): CloneProductType {
  const explicitType = normalizeCloneProductType(input.productType)
  if (explicitType !== 'general') return explicitType
  return inferCloneProductTypeFromText(input.productText)
}

function isModelPresentationVideoShot(shot: { storyboardReferenceMode?: unknown; shotType?: unknown }) {
  const mode = String(shot.storyboardReferenceMode || '').trim().toLowerCase()
  if (mode === 'model_presentation') return true
  if (mode === 'product_closeup') return false
  return String(shot.shotType || '').trim().toLowerCase() === 'model_demo'
}

/** The action observed in the reference shot, cleaned so it can never ask for speech. */
function buildReferenceActionText(input: { actionDescription?: unknown; scriptText?: unknown }) {
  // Drop whole clauses about the mouth: the shot is silent, so they can only hurt.
  const clean = (value: unknown) =>
    stripPromptTimelineArtifacts(stripSpeechCueText(value))
      .split(/[.;]+/)
      .map((segment) => segment.replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '').trim())
      .filter((segment) => segment && !/\b(?:mouth|lips?)\b/i.test(segment))
      .join('; ')
  const action = clean(input.actionDescription)
  const text = /[a-z]{3,}/i.test(action) ? action : ''
  return text.slice(0, 260).trim()
}

function buildReferenceSceneText(value: unknown) {
  const text = stripPromptTimelineArtifacts(stripSpeechCueText(value))
    .replace(/\s+/g, ' ')
    .replace(/^[\s.;,]+|[\s.;,]+$/g, '')
    .trim()
  return /[a-z]{3,}/i.test(text) ? text.slice(0, 260).trim() : ''
}

/**
 * The look of this reference shot as the analysis recorded it: lighting, background
 * surface and overall style. Empty when the analysis did not record any of it.
 */
export function buildReferenceLookText(shot: { sceneDescription?: ShotSpec['sceneDescription'] }) {
  const scene = shot.sceneDescription ?? {}
  const clean = (value: unknown) =>
    keepEnglishLikeText(stripSpeechCueText(value), '').replace(/\s+/g, ' ').replace(/^[\s.;,]+|[\s.;,]+$/g, '').trim().slice(0, 200)
  return [
    clean(scene.lighting) ? `lighting: ${clean(scene.lighting)}` : '',
    clean(scene.background) ? `background: ${clean(scene.background)}` : '',
    clean(scene.location) ? `setting: ${clean(scene.location)}` : '',
    clean(scene.style) ? `look: ${clean(scene.style)}` : '',
  ]
    .filter(Boolean)
    .join('; ')
}

function buildVideoFaceRuleLine(input: {
  faceRule: VideoSlotProfile['faceRule']
  modelPresentation: boolean
  /** The AI analysis itself classified the reference shot as a model presentation (not a legacy label). */
  analysedModelPresentation?: boolean
  targetBodyPart: string
  productName: string
}) {
  // Categories that may show the face follow the base image on model shots. Cropped categories (jewelry,
  // shoes) stay anonymous unless the analysis saw the reference shot itself present the model.
  const followBaseImage = input.faceRule === 'follow_base_image' ? input.modelPresentation : Boolean(input.analysedModelPresentation)
  if (followBaseImage) {
    return `- Face Framing: Follow the base image framing exactly and keep the ${input.productName} as the visual anchor around the ${input.targetBodyPart}. If the model's face is visible in the base image, keep the same person and a calm natural expression, and never reveal more of the face than the base image shows. Do not turn the shot into a face-centered portrait.`
  }
  return `- Absolute Anonymity: The camera angle remains tightly cropped on the ${input.targetBodyPart}, keeping the model's eyes, nose, and lips completely out of the frame or naturally turned away to maintain absolute privacy and anonymity.`
}

const CAMERA_MOVEMENT_WORD =
  /\b(camera|pan|pans|panning|tilt|tilts|zoom|zooms|push|pushes|push-in|pull|pulls|pull-back|track|tracks|tracking|dolly|slide|slides|glide|glides|orbit|orbits|move|moves|moving|movement|static|steady|handheld|follow|follows)\b/i

/**
 * One camera instruction from the reference lines: split into sentences, keep only the ones
 * about camera movement (shot size and subject text are said elsewhere), and drop repeats.
 */
function composePhysicalLightingLockCameraMovement(primary: string, extraLines: string[]) {
  const sentences = [primary, ...extraLines]
    .map((item) => keepEnglishLikeText(item, '').trim())
    .flatMap((item) => item.split(/(?<=[.!?])\s+|;\s*/))
    .map((item) => item.replace(/[.\s]+$/g, '').trim())
    .filter(Boolean)
  const movement = sentences.filter((item) => CAMERA_MOVEMENT_WORD.test(item))
  const deduped: string[] = []
  for (const part of movement.length ? movement : sentences) {
    const lowered = part.toLowerCase()
    if (deduped.some((item) => item.toLowerCase() === lowered)) continue
    deduped.push(part)
  }
  return deduped.join('. ')
}

export const VIDEO_PROMPT_TEMPLATE = `
[TYPE]
Realistic ecommerce video

[ABSOLUTE RULES]
{{absoluteRules}}

[ROLE MAP]
{{roleMap}}

[SHOT CONTROL]
{{shotControl}}

[FACE CONTROL]
{{faceControl}}

[ENVIRONMENT CONTROL]
{{environmentControl}}

[LIGHTING CONTROL]
{{lightingControl}}

[RESTRICTIONS]
{{restrictions}}

[OUTPUT]
{{output}}
`.trim()

export function fillVideoPromptTemplate(template: string, variables: Record<string, string>) {
  return Object.entries(variables).reduce((text, [key, value]) => {
    const replacement = String(value || '').trim()
    // Function replacer so "$" sequences inside values are never interpreted.
    return text.replace(new RegExp(`{{${key}}}`, 'g'), () => replacement)
  }, template)
}

function buildAccessorLockedText(input: { productType: string; base: string; earrings: string }) {
  return normalizeCloneProductType(input.productType) === 'earrings' ? input.earrings : input.base
}

export function sanitizeGeneratedVideoPrompt(value: unknown, maxChars = 1800) {
  const lines = dedupePromptLines(normalizePromptLine(value))
    .map((line) => stripPromptTimelineArtifacts(line))
    .filter(Boolean)
    .filter((line) => !containsCjk(line))
    .filter((line) => /[a-z]{3,}/i.test(line))
  const compact = lines.join('\n')
  if (compact.length <= maxChars) return compact
  const shortened: string[] = []
  let total = 0
  for (const line of lines) {
    if (total + line.length + 1 > maxChars) break
    shortened.push(line)
    total += line.length + 1
  }
  return shortened.join('\n')
}

export function sanitizeNegativePrompt(value: unknown, maxChars = 400) {
  const items = keepEnglishLikeText(value)
    .split(/[,\n]/)
    .map((item) => item.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const deduped = Array.from(new Set(items.map((item) => item.toLowerCase()))).map((key) =>
    items.find((item) => item.toLowerCase() === key) || key,
  )
  const kept: string[] = []
  let total = 0
  for (const item of deduped) {
    const nextLength = total + item.length + (kept.length ? 2 : 0)
    if (nextLength > maxChars) break
    kept.push(item)
    total = nextLength
  }
  return kept.join(', ')
}

export function buildNoSpeakingInstruction() {
  return 'Silent visual performance only: no vocal performance, no conversation scene, no singing scene, no host-style delivery pose, no exaggerated mouth movement, no open-mouth speaking expression, no speech-like lip shapes, and keep lips closed or only minimally relaxed with a calm visually neutral facial expression. Every frame must read as silent, never mid-speech, never about to speak, and never finishing a spoken line.'
}

export function buildViralRhythmShotGuidance(shot: Pick<
  ShotSpec,
  | 'scriptRole'
  | 'scriptText'
  | 'generationPrompt'
  | 'visualDescription'
  | 'actionDescription'
  | 'cameraDescription'
  | 'productFocus'
  | 'motion'
  | 'framing'
  | 'shotType'
>) {
  const role = String(shot.scriptRole || '').trim().toLowerCase()
  const visualDescription = keepEnglishLikeText(shot.visualDescription || '', '').toLowerCase()
  const actionDescription = keepEnglishLikeText(shot.actionDescription || '', '').toLowerCase()
  const generationPrompt = keepEnglishLikeText(shot.generationPrompt || '', '').toLowerCase()
  const motion = keepEnglishLikeText(shot.motion || '', '').toLowerCase()
  const framing = keepEnglishLikeText(shot.framing || '', '').toLowerCase()
  const semanticText = `${visualDescription} ${actionDescription} ${generationPrompt}`
  const closeupLike = /\bclose\b|\bcloseup\b|\bclose-up\b|\bmacro\b|\bdetail\b/.test(`${visualDescription} ${generationPrompt} ${framing}`)
  const hasExplicitMissingPayoffSignal = /\bwithout\s+(?:explicit\s+)?result\b|\bno\s+(?:clear\s+)?result\b|\bbefore\s+the\s+product\s+moment\b|\bbefore\s+anything\s+specific\s+happens\b|\bdelayed\s+reveal\b|\bsetup\s+before\s+payoff\b|\bsoft\s+setup\b|\bambient\s+opener\b/.test(
    semanticText,
  )
  const resultLike = !hasExplicitMissingPayoffSignal && /\bresult\b|\bproof\b|\breveal\b|\bshow\b|\bvisible\b|\bclear\b|\bconfirm\b/.test(
    semanticText,
  )
  const repeatedStaticLike = (motion === 'static' || motion === '') && !/\bpan\b|\btilt\b|\bpush\b|\bpull\b|\bslide\b|\bglide\b/.test(
    `${actionDescription} ${generationPrompt}`,
  )
  const lines: string[] = []

  if (role === 'hook') {
    lines.push('Hook Rhythm: The first beat must communicate product value immediately, not after a soft setup.')
    if (!closeupLike) {
      lines.push('Hook Framing: Tighten the composition so the payoff reads instantly on a vertical short-video screen.')
    }
    if (!resultLike) {
      lines.push('Hook Payoff Clarity: Make the visible result or hero product confirmation unmistakable inside this shot.')
    }
  }

  if (role === 'solution' || role === 'show' || role === 'detail' || role === 'proof') {
    lines.push('Middle Rhythm: Keep the shot commercially readable and moving forward. Avoid flat filler energy.')
    if (repeatedStaticLike) {
      lines.push('Momentum Lift: Add one realistic emphasis shift in motion, framing, or reveal timing so the middle section does not feel dead.')
      lines.push('Variation Break: Do not repeat the same static close-up coverage. Introduce a clear angle, framing, hand-demo, or motion change that earns the next beat.')
      lines.push('Motion Readability: Avoid a frozen-frame feel; the shot should have a clearly visible sense of progression.')
    }
    if (closeupLike) {
      lines.push('Body Progression: If this is a close-up proof or detail shot, make sure the next visual idea can escalate into a wider use case, hand interaction, or cleaner product-context reveal.')
    }
  }

  if (role === 'proof') {
    lines.push('Proof Rhythm: This shot must feel like visible confirmation, not generic coverage.')
    lines.push('Proof-to-Action Bridge: Let the proof already lean toward purchase intent and closing momentum.')
  }

  if (role === 'cta' || role === 'offer') {
    lines.push('Closing Rhythm: End on a decisive action frame with direct decision pressure, not a soft fade-out feeling.')
    lines.push('CTA Pressure: Make urgency, action, or buy-now intent visually clear without becoming spammy.')
  }

  return lines.join(' ')
}

function stripSpeechCueText(value: unknown) {
  const text = keepEnglishLikeText(value, '').trim()
  if (!text) return ''
  return text
    .replace(/\b(talk|talks|talked|talking|speak|speaks|speaking|say|says|saying|voice|voiceover|narrate|narrates|narrating|narration|dialog|dialogue|monolog|monologue|converse|conversation|host|hosts|hosting|present|presents|presenter|presenting|explain|explains|explainer|explaining|introduce|introduces|introducing|lip-?sync|lip-?syncing|speaker)\b/gi, ' ')
    .replace(/\b(open mouth|mouth open|speaking to camera|talking to camera|speaks to camera|says to camera)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildReferenceImageLockText() {
  return [
    'REFERENCE IMAGE LOCK (CRITICAL):',
    'The provided product reference image is the ONLY valid source for product identity.',
    'The product MUST be directly reused or strictly derived from this reference image.',
    'Do NOT recreate, approximate, reinterpret, or infer a similar product from text.',
    'If the exact product cannot be preserved, generation MUST fail instead of replacing it with a lookalike.',
  ].join(' ')
}

export function buildFrameContinuityLockText(input: { isEnd: boolean; shotIndex: number }) {
  if (!input.isEnd) {
    return [
      'FRAME CONTINUITY LOCK:',
      `Shot ${input.shotIndex + 1} start frame establishes the locked base frame for this shot.`,
      'Keep the same product instance, same model instance, and same scene setup as the continuation source for the ending frame.',
      'Do not introduce a reset composition, regenerated scene, or substituted product.',
    ].join(' ')
  }
  return [
    'FRAME CONTINUITY LOCK:',
    'The ending keyframe MUST be a direct continuation of the provided starting frame.',
    'Maintain the same product instance, same model instance, and same scene setup.',
    'Only allow natural motion continuity and a slight camera shift while preserving the same composition logic.',
    'Do NOT reset composition or regenerate the scene.',
  ].join(' ')
}

export function buildHumanPriorityRuleText() {
  return [
    'HUMAN PRIORITY RULE:',
    'The human MUST adapt to the product.',
    'Do NOT modify, resize, reshape, bend, simplify, or restyle the product to fit the human body.',
    'If any conflict occurs, adjust human pose, hand placement, ear position, neck angle, or body framing, not the product.',
  ].join(' ')
}

export function buildNoSubstituteRuleText() {
  return [
    'NO SUBSTITUTE RULE:',
    'If exact consistency cannot be maintained, DO NOT generate a similar, alternative, generic, or lookalike product.',
    'Never replace the locked product with a substitute.',
    'Discard the generation instead of correcting it.',
  ].join(' ')
}

export function buildFailInsteadRuleText() {
  return 'If any forbidden condition is triggered, discard the generation instead of correcting it.'
}

function inferJewelryLikePromptContext(input: {
  productType?: string
  generationPrompt?: string
  visualDescription?: string
  productIdentityText?: string
  materialNeed?: string
}) {
  const haystack = [
    input.productType,
    input.generationPrompt,
    input.visualDescription,
    input.productIdentityText,
    input.materialNeed,
  ]
    .map((item) => keepEnglishLikeText(item, ''))
    .filter(Boolean)
    .join('\n')
    .toLowerCase()
  return isJewelryTarget(input.productType, haystack)
}


export function buildSpatialAnchorLockText(productType: string) {
  const base = [
    'SPATIAL ANCHOR LOCK:',
    'Maintain the same attachment point, same relative placement, same orientation, and same distance to the body support region as the locked reference state.',
    'Do NOT reposition, rotate, detach, reattach, or structurally shift the product for styling convenience.',
    'Camera may move, but product placement MUST remain physically consistent.',
  ].join(' ')
  const earrings = `${base} For earrings, keep the same ear side, same piercing point, same hanging direction, and same distance from the ear.`
  return buildAccessorLockedText({ productType, base, earrings })
}

export function buildPhysicsConsistencyText(productType: string) {
  const base = [
    'PHYSICS CONSISTENCY:',
    'The product must obey believable real-world support and gravity.',
    'Allow only controlled natural swing or settle motion when motion is required.',
    'No floating, no rigid sculpture pose, no impossible balance, and no unnatural angles.',
  ].join(' ')
  const earrings = `${base} Earrings must hang downward naturally due to gravity and may only show minimal realistic swing.`
  return buildAccessorLockedText({ productType, base, earrings })
}

export function buildCompositionLockText(productType: string) {
  const base = [
    'COMPOSITION LOCK:',
    'Maintain the same framing intent, same crop ratio, same subject scale, and same focal composition as the locked reference shot.',
    'Do NOT zoom drastically, reframe aggressively, reset composition, or rebuild the scene from a new layout.',
  ].join(' ')
  const earrings = `${base} For earrings, preserve the same close-up relationship between ear, neck, and product display area.`
  return buildAccessorLockedText({ productType, base, earrings })
}

export function buildCameraMotionLockText(input: { motion?: string; framing?: string; productType?: string }) {
  const motion = String(input.motion || '').trim().toLowerCase()
  const productType = String(input.productType || '').trim().toLowerCase()
  if (motion === 'zoom_in') {
    const startState = 'initial close-up frame'
    const endState = 'slightly tighter close-up within the same framing family'
    return [
      'CAMERA MOTION LOCK:',
      'The zoom in must be a VERY SLOW, SMOOTH, CONTINUOUS camera movement from the initial close-up frame.',
      `Start state: ${startState}.`,
      `End state: ${endState}.`,
      'The motion must feel like a single uninterrupted gentle push-in with stable camera speed.',
      'Do NOT accelerate suddenly, snap forward, cut to a new shot, regenerate a new framing, change subject scale abruptly, or reset composition.',
    ].join(' ')
  }
  if (motion === 'zoom_out') {
    const isEarring = /earrings?/.test(productType)
    const startState = isEarring ? 'extreme close-up of earring and ear' : 'tight close-up of the product anchor area'
    const endState = isEarring
      ? 'slightly wider close-up including ear and partial neck'
      : 'slightly wider close-up of the same subject area'
    return [
      'CAMERA MOTION LOCK:',
      'The zoom out must be a VERY SLOW, SMOOTH, CONTINUOUS camera movement from the initial close-up frame.',
      `Start state: ${startState}.`,
      `End state: ${endState}.`,
      'The motion must feel like a single uninterrupted gentle camera pull-back with stable camera speed.',
      'DO NOT accelerate suddenly, rush the pull-back, cut to a new shot, regenerate a new framing, change subject scale abruptly, or reset composition.',
    ].join(' ')
  }
  return [
    'CAMERA MOTION LOCK:',
    'Keep camera motion smooth and continuous within the same shot.',
    'Do NOT accelerate suddenly, cut to a new shot, regenerate a new framing, or reset composition.',
  ].join(' ')
}

export function buildScaleConsistencyLockText(productType: string, motion?: string) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  const normalizedMotion = String(motion || '').trim().toLowerCase()
  const base = [
    'SCALE CONSISTENCY LOCK:',
    normalizedMotion === 'zoom_out'
      ? 'The product must maintain the same real-world scale relative to the body anchor during zoom out.'
      : 'The product must maintain the same real-world scale relative to the body anchor.',
    'Do NOT enlarge, shrink, or rescale the product.',
    normalizedMotion === 'zoom_out' ? 'Only camera distance changes, not the object size.' : 'Camera changes must not alter object scale.',
  ].join(' ')
  const earrings = `${base} For earrings, keep the same real-world scale relative to the earlobe, piercing point, and visible ear contour.`
  return buildAccessorLockedText({ productType: normalizedType, base, earrings })
}

export function buildMotionLimitText(productType: string, motion?: string) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  if (!/earrings?/.test(normalizedType)) return ''
  const normalizedMotion = String(motion || '').trim().toLowerCase()
  return [
    'MOTION LIMIT:',
    normalizedMotion === 'zoom_out'
      ? 'The earring may have gentle micro-movements caused by breathing during the continuous pull-back.'
      : 'The earring may have gentle micro-movements caused by breathing.',
    'Amplitude must stay gentle and physically plausible.',
    'No noticeable swinging, no exaggerated motion, no sudden motion burst.',
  ].join(' ')
}

export function buildSilentCommercialGlobalRule() {
  return '[Global Rule: Silent visual commercial. No vocal-performance scene, no presenter-to-camera delivery, no host-style selling posture, and no talking-head composition. Keep product-led framing. For earrings or worn accessories, the ear area and part of the face/jawline may be visible but the face must not dominate.]'
}

export function prependSilentCommercialGlobalRule(parts: Array<string | null | undefined>, maxChars = 1800) {
  return sanitizeGeneratedVideoPrompt([buildSilentCommercialGlobalRule(), ...parts.filter(Boolean)].join('\n\n'), maxChars)
}

function movementLabel(shot: ShotSpec) {
  const motion = String(shot.cameraMovement || shot.motion || shot.prompt?.cameraMotion || 'static')
  const map: Record<string, string> = {
    static: 'stable handheld shot with visible natural motion progression while preserving the same framing logic',
    zoom_in: 'very slow smooth push-in following the same reference movement path',
    zoom_out: 'very slow smooth pull-back following the same reference movement path',
    pan_left: 'small smooth handheld pan left matching the reference direction',
    pan_right: 'small smooth handheld pan right matching the reference direction',
    shake: 'controlled handheld movement matching the reference energy',
    fast_cut: 'brief practical reveal motion matching the reference cut rhythm',
  }
  return map[motion] || motion
}

export function buildReferenceLock(shot: ShotSpec, sceneFallback?: string): ReferenceLock {
  const role = String(shot.role || shot.shotRole || shot.purpose || 'detail')
  const shotType = String(shot.shotType || shot.cloneClass || 'real_product')
  const visual = keepEnglishLikeText(
    shot.visualPrompt || shot.visual || shot.promptHint || shot.prompt?.positive,
    'short social-commerce product demonstration',
  )
  const isModel = role === 'model_scene' || shotType === 'model_demo'
  const isCloseup = role === 'product_closeup' || shot.framing === 'extreme_closeup' || shotType === 'closeup'
  const sceneEnvironment = cleanText(
    keepEnglishLikeText(shot.referenceLock?.sceneEnvironment),
    isModel
      ? sceneFallback || 'same lifestyle background category as the reference shot'
      : isCloseup
        ? 'same close product-demo background category as the reference shot'
        : sceneFallback || 'same social-commerce scene category as the reference shot',
  )
  const subjectPose = cleanText(
    keepEnglishLikeText(shot.referenceLock?.subjectPose),
    isModel
      ? 'keep the same body angle, face direction, hand position and distance from camera as the reference shot'
      : isCloseup
        ? 'keep the same hand and product position and product-to-camera distance as the reference shot'
        : 'keep the same subject placement and product handling posture as the reference shot',
  )
  const productAction = cleanText(
    keepEnglishLikeText(shot.referenceLock?.productAction),
    keepEnglishLikeText(shot.action, isModel ? 'demonstrate the product on or near the body in the same way as the reference' : visual),
  )
  const cameraComposition = cleanText(
    keepEnglishLikeText(shot.referenceLock?.cameraComposition),
    `${shot.framing || 'closeup'} framing; preserve product screen position, subject crop, camera distance and product size ratio from the reference shot`,
  )
  const motionPath = cleanText(keepEnglishLikeText(shot.referenceLock?.motionPath), movementLabel(shot))
  const mustPreserve = [
    ...(shot.referenceLock?.mustPreserve ?? []),
    `background category and atmosphere: ${sceneEnvironment}`,
    `subject pose and hand placement: ${subjectPose}`,
    `product demonstration action: ${productAction}`,
    `camera composition: ${cameraComposition}`,
    `motion path and rhythm: ${motionPath}`,
  ]
    .map((x) => keepEnglishLikeText(x))
    .filter(Boolean)
  const mayReplace = [
    ...(shot.referenceLock?.mayReplace ?? []),
    'replace the original person with the selected new model identity',
    'change gender, age, skin tone, hair style and outfit only as required by the selected model',
    'replace the original product with the uploaded user product while keeping the same demonstration action',
  ]
    .map((x) => keepEnglishLikeText(x))
    .filter(Boolean)
  const mustAvoid = [
    ...(shot.referenceLock?.mustAvoid ?? []),
    'do not copy the original person face, identity, account, watermark, subtitles, stickers or platform UI',
    'do not invent a different background, new pose, unrelated action, new camera angle or different product-display method',
    'do not turn model demo shots into tabletop product shots, and do not turn product closeups into selfies',
  ]
    .map((x) => keepEnglishLikeText(x))
    .filter(Boolean)
  return {
    sceneEnvironment,
    subjectPose,
    productAction,
    cameraComposition,
    motionPath,
    mustPreserve: Array.from(new Set(mustPreserve)),
    mayReplace: Array.from(new Set(mayReplace)),
    mustAvoid: Array.from(new Set(mustAvoid)),
    strength: 'hard_reference_motion',
  }
}

export function buildReferenceLockText(shot: ShotSpec, sceneFallback?: string) {
  const lock = buildReferenceLock(shot, sceneFallback)
  return composePromptParagraphs(
    [
      `Keep the same background category and atmosphere as the reference shot: ${lock.sceneEnvironment}. Keep the same subject pose and hand placement: ${lock.subjectPose}. Keep the same product action: ${lock.productAction}.`,
      `Preserve the same camera composition and motion path as the reference shot: ${lock.cameraComposition}. ${lock.motionPath}.`,
      `Do NOT replace or regenerate product or model identity. Only adapt camera and motion while preserving the locked demonstration structure. ${lock.mayReplace.join('; ')}.`,
      `Do not drift away from the reference shot. ${lock.mustAvoid.join('; ')}.`,
    ],
    900,
  )
}

export function buildShotScriptConstraintText(shot: ShotSpec) {
  const scriptText = stripSpeechCueText(shot.scriptText) || 'Maintain the original shot selling logic and timing.'
  const narrationText = stripSpeechCueText(shot.narrationText)
  const onScreenText = keepEnglishLikeText(shot.onScreenText, '')
  const visualDescription = keepEnglishLikeText(
    shot.visualDescription,
    keepEnglishLikeText(shot.visualPrompt || shot.visual, 'Real social-commerce product demonstration in a believable environment.'),
  )
  const actionDescription =
    stripSpeechCueText(shot.actionDescription) ||
    keepEnglishLikeText(shot.action || shot.visualPrompt, 'Natural product demonstration with believable hand movement.')
  const cameraDescription = keepEnglishLikeText(
    shot.cameraDescription,
    `${shot.framing || 'closeup'} framing, ${shot.cameraMovement || shot.motion || 'gentle handheld motion'} movement`,
  )
  const productFocus = keepEnglishLikeText(shot.productFocus, 'Keep the product clearly visible and commercially relevant.')
  const generationPrompt =
    stripSpeechCueText(shot.generationPrompt) ||
    stripSpeechCueText(shot.aiPrompt || shot.prompt?.positive) ||
    'Follow the original shot motion and selling logic.'
  return composePromptParagraphs(
    [
      buildNoSpeakingInstruction(),
      `Preserve this exact shot logic. ${scriptText}`,
      narrationText ? `The intended selling message for this shot should remain aligned with: ${narrationText}.` : '',
      onScreenText ? `Any implied on-screen message should mean: ${onScreenText}.` : '',
      `Visual direction: ${visualDescription}. Action direction: ${actionDescription}. Camera direction: ${cameraDescription}.`,
      `Keep the product clearly visible and commercially relevant. ${productFocus}.`,
      'Keep the shot visibly alive with one clear motion beat or framing progression, not a frozen-frame feel.',
      generationPrompt ? `Core generation guidance: ${generationPrompt.slice(0, 320)}.` : '',
      'The first frame must already match the shot setup, and the final frame must complete the same shot beat without changing scene, product, action type, or person identity.',
    ],
    1000,
  )
}

export function buildProductLockText(
  productType: CloneProductType,
  productRefs: string[],
  productDescription?: string,
) {
  const lines = [
    'Product lock: keep the exact product identity from the uploaded references.',
    'The uploaded product reference images are the single source of truth.',
    'First identify what the uploaded product actually is and preserve that exact category and structure in the final image.',
    'Product fidelity has higher priority than model styling, outfit styling, decorative atmosphere and background beauty.',
    'Do not redesign, stylize, simplify, beautify, or replace the product with a generic equivalent.',
    'Do not generate a similar product. Reproduce the exact same product only.',
    'Do not generate a substitute product or lookalike product.',
    'Discard the generation instead of correcting it if exact consistency fails.',
    'If the reference shot contains another accessory or another worn item, replace that item with the uploaded user product only.',
    'Do not keep the original accessory if it conflicts with the uploaded user product.',
    productDescription ? `Product description: ${keepEnglishLikeText(productDescription)}` : '',
    productRefs.length ? `Reference count: ${productRefs.length}` : '',
  ]
  const specific: Record<CloneProductType, string[]> = {
    earrings: [
      'Identify the product as earrings or ear jewelry first, then place only this exact product on the ear or in the hand display.',
      'Keep earring shape, dangling structure, left-right wearing proportion, connector relation, and component placement unchanged.',
      'Keep the exact hook shape, pendant count, pendant spacing, visible geometry, and thickness proportion.',
      'If the model originally wears different earrings, remove them and replace them with the uploaded earrings only.',
      'Do not add chains, stones, logo, extra charms, or alter the hook and pendant structure.',
      'Preserve structure only. Do not reinterpret jewelry material behavior or add reflective enhancement, sparkle, starburst highlights, fantasy glow, or fake luxury VFX.',
      'Earrings cannot stand upright by themselves like a rigid figurine or tabletop sculpture. Show them only as worn on the ear, held by hand, laid flat, or supported by a physically believable display/contact point.',
    ],
    phone_case: [
      'Identify the product as a phone case first, then ensure the visible case is the uploaded case only.',
      'Keep case pattern, color, camera hole placement, edge shape, and printed graphic unchanged.',
      'If the reference shot contains a different phone accessory, replace only the case layer with the uploaded case.',
      'Do not redesign the print or change the phone model appearance.',
    ],
    clothes: [
      'Identify the product as clothing first, then keep that exact clothing item as the hero product.',
      'Keep clothing silhouette, color, fabric texture, neckline, sleeves, cuffs, and print unchanged.',
      'If the model outfit conflicts with the uploaded clothing product, replace only the relevant clothing piece with the uploaded product.',
      'Do not alter the cut, fit, or fabric category.',
    ],
    toy: [
      'Identify the product as a toy or figurine first, then keep that exact character or object identity.',
      'Keep toy shape, facial details, color blocks, proportions, and material feel unchanged.',
      'Do not turn it into a different character or change the face.',
    ],
    necklace: [
      'Identify the product as a necklace first, then place only this exact necklace around the neck or in a hand display.',
      'Keep chain style, chain length, pendant shape, pendant count, clasp, and component spacing unchanged.',
      'If the model originally wears a different necklace, remove it and replace it with the uploaded necklace only.',
      'The necklace must drape naturally under gravity along the neck and collarbone. Do not add extra pendants, stones, or layers.',
    ],
    ring: [
      'Identify the product as a ring first, then place only this exact ring on the finger or in a hand display.',
      'Keep band width, band profile, setting, stone count, stone layout, and engraving unchanged.',
      'If the model originally wears a different ring, remove it and replace it with the uploaded ring only.',
      'Keep a believable real-world ring size relative to the finger. Do not add extra rings or stones.',
    ],
    bracelet: [
      'Identify the product as a bracelet first, then place only this exact bracelet on the wrist or in a hand display.',
      'Keep link shape, bead count, charm placement, clasp, width, and length unchanged.',
      'If the model originally wears a different bracelet or watch, remove it and replace it with the uploaded bracelet only.',
      'The bracelet must sit naturally on the wrist under gravity. Do not add extra charms or layers.',
    ],
    bag: [
      'Identify the product as a bag first, then keep that exact bag as the hero product.',
      'Keep bag silhouette, size, handle and strap structure, hardware, closure, stitching, color, and surface pattern unchanged.',
      'If the reference shot contains a different bag, replace it with the uploaded bag only.',
      'Do not change the bag proportions, strap length, or hardware layout.',
    ],
    shoes: [
      'Identify the product as shoes first, then keep that exact pair of shoes as the hero product.',
      'Keep shoe silhouette, sole shape, upper material, lacing or strap structure, color blocks, and pattern unchanged.',
      'If the model originally wears different shoes, replace them with the uploaded shoes only.',
      'Keep a matching left-right pair with believable real-world size relative to the foot.',
    ],
    general: [
      'Identify the exact product category from the uploaded references before generating the image.',
      'Keep the main product appearance consistent with the references.',
      'If another object occupies the same display position in the reference shot, replace that object with the uploaded product only.',
    ],
  }
  return sanitizeGeneratedVideoPrompt([...lines, ...specific[productType]].filter(Boolean).join('\n'), 900)
}

export function buildCloneNegativePrompt(productType: CloneProductType, shotType?: string) {
  const shared = [
    'no watermark',
    'no platform UI',
    'no account handle',
    'no random subtitles',
    'no garbled text',
    'no plastic CGI texture',
    'no AI face',
    'no extra fingers',
    'no deformed hands',
    'no duplicate product',
    'no product redesign',
    'no changed product category',
    'no changed product color',
    'no changed product structure',
    'no exaggerated sparkle',
    'no sparkle VFX',
    'no fantasy glow',
    'no bloom effect',
    'no bloom-heavy highlights',
    'no starburst highlights',
    'no magical glitter',
    'no luxury VFX',
    'no glowing product',
    'no dramatic reflective flare',
    'no overexposed highlights',
    'discard the generation instead of correcting it',
  ]
  const productSpecific: Record<CloneProductType, string[]> = {
    earrings: [
      'no wrong earring structure',
      'no extra gemstone',
      'no extra chain',
      'no ear deformation',
      'no exaggerated sparkle effect',
      'no fantasy glow',
      'no standing upright earring',
      'no floating earring',
      'no unsupported rigid earring pose',
    ],
    phone_case: ['no wrong camera hole', 'no changed print', 'no changed frame shape'],
    clothes: ['no changed collar', 'no changed sleeve', 'no changed pattern'],
    toy: ['no changed face', 'no changed proportions', 'no changed color blocks'],
    necklace: ['no wrong chain structure', 'no extra pendant', 'no floating necklace', 'no changed pendant shape'],
    ring: ['no wrong ring structure', 'no extra ring', 'no extra gemstone', 'no finger deformation'],
    bracelet: ['no wrong bracelet structure', 'no extra charm', 'no floating bracelet', 'no wrist deformation'],
    bag: ['no changed bag shape', 'no changed strap', 'no changed hardware', 'no changed pattern'],
    shoes: ['no changed sole', 'no changed upper', 'no mismatched pair', 'no foot deformation'],
    general: ['no wrong product shape'],
  }
  const shotSpecific =
    shotType === 'screen_recording'
      ? ['no browser window', 'no software overlay']
      : shotType === 'model_demo'
        ? ['no uncanny face', 'no broken anatomy']
        : ['no fake background']
  return [...shared, ...productSpecific[productType], ...shotSpecific].join(', ')
}

export function buildRealismInstruction(shotType: string | undefined, qualityMode: CloneQualityMode) {
  const base =
    shotType === 'model_demo'
      ? 'real TikTok-native smartphone capture, natural skin texture, believable handheld motion'
      : 'real product footage feel, social-commerce native framing, practical handheld micro motion'
  if (qualityMode === 'fast') return `${base}, simple scene, fast practical execution`
  if (qualityMode === 'standard') return `${base}, cleaner composition, stable realism`
  return `${base}, high realism priority, natural lighting, no synthetic gloss`
}

export function buildTextSafetyInstruction() {
  return 'Do not generate watermark, account names, platform UI, logos, subtitles, captions, stickers, or random characters.'
}

export function buildGenerationPromptRestraintText() {
  return sanitizeGeneratedVideoPrompt(
    [
      'Keep the product physically believable and true to its real materials.',
      'Metal, stones, crystal and glossy surfaces show real highlights and real facet sparkle that stay on the material surface and follow the light of the scene.',
      'Do not add fake visual effects: no starburst or star-shaped glints, no lens flare, no radial light rays, no rainbow flare, no glowing white core, no detached light orbs, and no self-luminous product.',
    ].join('\n'),
    700,
  )
}

/**
 * Jewelry generation prompt cleanup. The words the analysis used for the reference
 * (sparkling, high-polish...) are kept: they describe the premium look we want to clone.
 * Only fake visual effects are ruled out.
 */
export function sanitizeJewelryGenerationPrompt(value: unknown, productType?: string) {
  const text = keepEnglishLikeText(value, '').trim()
  if (!text) return ''
  const normalizedType = String(productType || '').trim().toLowerCase()
  const looksJewelry = isJewelryTarget(normalizedType, text)
  if (!looksJewelry) return sanitizeGeneratedVideoPrompt(text, 700)
  const restraint = [
    'Jewelry highlights and stone sparkle stay real: attached to the metal and stone surfaces and following the scene light.',
    'No star-shaped flare, no radial light rays, no lens flare, no glowing white core, no rainbow flare, no fantasy glow, and the jewelry never becomes a light source.',
  ].join(' ')
  return sanitizeGeneratedVideoPrompt([text.replace(/\s+/g, ' '), restraint].filter(Boolean).join('\n'), 700)
}

export function buildVideoAntiSparkleNegativePrompt(base?: unknown, productMode: CloneProductMode = 'STRICT') {
  // Only fake effects. Real highlights and real stone sparkle are part of the premium look and stay allowed.
  const hardVfxBan = [
    'starburst',
    'star-shaped glint',
    'lens flare',
    'radial light rays',
    'rainbow flare',
    'glowing white core',
    'bloom blob',
    'glitter VFX',
    'magical shine',
    'self-luminous product',
    'glowing gemstone',
    'detached highlight orb',
  ].join(', ')
  const identityBan =
    productMode === 'STRICT'
      ? 'no duplicate product, no extra product, no redesigned product, no added details, no second person, no mixed model identity, no product-reference person as model'
      : productMode === 'BALANCED'
        ? 'no duplicate product, no redesigned product, no added details, no second person, no mixed model identity'
        : 'no wrong product category, no second person, no severe product distortion'
  return sanitizeNegativePrompt([hardVfxBan, identityBan, String(base || '').trim()].filter(Boolean).join(', '), 520)
}

type ProductModeConfig = {
  useIdentical: boolean
  consistencyWord: 'visually identical' | 'visually consistent'
  allowUnseenParts: boolean | 'partial'
  cameraHardLimit: boolean
  sanitizerLevel: 'high' | 'medium' | 'low'
  styleWordsAllowed: boolean | 'limited'
  motionFallback: 'hard' | 'soft' | 'minimal'
  keepCenteredDominant: boolean
  consistencyPriority: 'highest' | 'balanced' | 'secondary'
  allowPerspectiveVariation: boolean
}

const PRODUCT_MODE_CONFIG: Record<CloneProductMode, ProductModeConfig> = {
  STRICT: {
    useIdentical: true,
    consistencyWord: 'visually identical',
    allowUnseenParts: false,
    cameraHardLimit: true,
    sanitizerLevel: 'high',
    styleWordsAllowed: false,
    motionFallback: 'hard',
    keepCenteredDominant: true,
    consistencyPriority: 'highest',
    allowPerspectiveVariation: false,
  },
  BALANCED: {
    useIdentical: false,
    consistencyWord: 'visually consistent',
    allowUnseenParts: 'partial',
    cameraHardLimit: false,
    sanitizerLevel: 'medium',
    styleWordsAllowed: 'limited',
    motionFallback: 'soft',
    keepCenteredDominant: false,
    consistencyPriority: 'balanced',
    allowPerspectiveVariation: true,
  },
  EXPRESSIVE: {
    useIdentical: false,
    consistencyWord: 'visually consistent',
    allowUnseenParts: true,
    cameraHardLimit: false,
    sanitizerLevel: 'low',
    styleWordsAllowed: true,
    motionFallback: 'minimal',
    keepCenteredDominant: false,
    consistencyPriority: 'secondary',
    allowPerspectiveVariation: true,
  },
}

export function detectProductMode(productType?: string): CloneProductMode {
  const normalized = String(productType || '').trim().toLowerCase()
  if (/earrings?|ring|necklace|bracelet|jewelry|jewellery|fashion_accessory/.test(normalized)) return 'STRICT'
  if (/phone_case|bag|bags|shoes|shoe|general/.test(normalized)) return 'BALANCED'
  if (/clothes|beauty|perfume|fragrance|home|furniture|decor/.test(normalized)) return 'EXPRESSIVE'
  return 'BALANCED'
}

export function getProductModeConfig(mode: CloneProductMode) {
  return PRODUCT_MODE_CONFIG[mode]
}

function normalizeVideoCameraInstruction(value: unknown) {
  const raw = keepEnglishLikeText(value, '').trim()
  const lowered = raw.toLowerCase()
  if (!raw) return 'Subtle camera movement only. Keep the product as the visual anchor.'
  if (lowered.includes('zoom_out') || lowered.includes('zoom out') || lowered.includes('pull-back') || lowered.includes('pull back')) {
    return 'Subtle camera movement only. Keep the product as the visual anchor with gentle perspective change only.'
  }
  if (/(fast_cut|whip|spin|dramatic|aggressive|rapid)/i.test(raw)) {
    return 'Subtle camera movement only. Keep the product as the visual anchor.'
  }
  return sanitizeGeneratedVideoPrompt(`${raw}. Keep the product as the visual anchor. Gentle perspective change only.`, 240)
}

function buildLockedProductSceneText(productType: string) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  if (/earrings?/.test(normalizedType)) return 'Extreme close-up of ear wearing the earring.'
  return 'Keep the product clearly visible in the same locked scene.'
}

function buildLockedProductActionText(productType: string, actionDescription?: unknown) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  if (/earrings?/.test(normalizedType)) {
    const action = keepEnglishLikeText(actionDescription, '').toLowerCase()
    if (/\bfinger|touch|hand\b/.test(action)) return 'Minimal finger interaction below the ear.'
    return 'Very subtle movement only.'
  }
  return keepEnglishLikeText(actionDescription, 'Natural product demonstration with believable movement.')
}

function buildLockedProductFocusText(productType: string, productFocus?: unknown) {
  const normalizedType = String(productType || '').trim().toLowerCase()
  if (/earrings?/.test(normalizedType)) {
    return 'Preserve shape, proportions, and structure. Avoid deformation or redesign.'
  }
  return keepEnglishLikeText(productFocus, 'Keep the product clearly visible and commercially relevant.')
}

function isHighRiskJewelryVideoPrompt(input: {
  productType?: string
  generationPrompt?: string
  visualDescription?: string
  productIdentityText?: string
  materialNeed?: string
}) {
  return inferJewelryLikePromptContext(input)
}

export function buildOptimizedVideoPrompt(input: {
  shot: Pick<
    ShotSpec,
    | 'id'
    | 'index'
    | 'scriptRole'
    | 'productType'
    | 'scriptText'
    | 'generationPrompt'
    | 'visualDescription'
    | 'actionDescription'
    | 'cameraDescription'
    | 'productFocus'
    | 'materialNeed'
    | 'motion'
    | 'framing'
    | 'shotType'
    | 'compiledPrompt'
  > &
    Pick<ShotSpec, 'storyboardReferenceMode' | 'sceneDescription'>
  modelIdentityText?: string
  productIdentityText?: string
  productMode?: CloneProductMode
}) {
  return buildVideoExecutionStackPrompt(input)
}

function buildVideoExecutionStackPrompt(input: {
  shot: Pick<
    ShotSpec,
    | 'id'
    | 'index'
    | 'scriptRole'
    | 'productType'
    | 'scriptText'
    | 'generationPrompt'
    | 'visualDescription'
    | 'actionDescription'
    | 'cameraDescription'
    | 'productFocus'
    | 'materialNeed'
    | 'motion'
    | 'framing'
    | 'shotType'
    | 'compiledPrompt'
  > &
    Pick<ShotSpec, 'storyboardReferenceMode' | 'sceneDescription'>
  modelIdentityText?: string
  productIdentityText?: string
  productMode?: CloneProductMode
}) {
  const shot = input.shot
  const productText = [shot.materialNeed, shot.productFocus, shot.generationPrompt, shot.visualDescription, input.productIdentityText]
    .map((item) => normalizeTemplateText(item, ''))
    .filter(Boolean)
    .join(' ')
  const slotProductType = resolveVideoSlotProductType({ productType: shot.productType, productText })
  const profile = VIDEO_SLOT_PROFILES[slotProductType]
  // Only described movement counts. shot.motion is a placeholder (older projects even cycled it by shot
  // index), so it must not override the category default.
  const extraCameraMovement = extractCameraMovementOnlySentenceList({
    scriptText: shot.scriptText,
    cameraDescription: shot.cameraDescription,
  })
  const referenceAction = buildReferenceActionText({ actionDescription: shot.actionDescription, scriptText: shot.scriptText })
  const referenceScene = buildReferenceSceneText(shot.visualDescription)
  const referenceLook = buildReferenceLookText(shot)
  const referenceLookLine = referenceLook ? `- Reference Look: ${referenceLook}.` : ''
  // A user-managed template (scoped to this category, else to all categories) replaces the built-in one.
  const template = getActiveClonePromptTemplate('shot_video', slotProductType) ?? PHYSICAL_LIGHTING_LOCK_VIDEO_TEMPLATE
  const filledTemplate = fillClonePromptTemplate(template, {
    productName: profile.productName,
    targetBodyPart: profile.targetBodyPart,
    referenceAction,
    referenceScene,
    referenceLookLine,
    // The reference shot decides how the camera moves; the category default only fills in when the analysis has none.
    cameraMovement: extraCameraMovement.length
      ? composePhysicalLightingLockCameraMovement(extraCameraMovement[0]!, extraCameraMovement.slice(1))
      : profile.cameraMovement,
    referenceActionLine: referenceAction
      ? `- Reference Action: Reproduce this action from the reference shot at natural real-life speed, inside the base image framing: ${referenceAction}.`
      : '',
    referenceSceneLine: referenceScene
      ? `- Reference Scene Beat: Stay consistent with this shot content, without adding new objects or changing the product: ${referenceScene}.`
      : '',
    specificMicroAction: profile.microAction,
    faceRuleLine: buildVideoFaceRuleLine({
      faceRule: profile.faceRule,
      modelPresentation: isModelPresentationVideoShot(shot),
      analysedModelPresentation: String(shot.storyboardReferenceMode || '').trim().toLowerCase() === 'model_presentation',
      targetBodyPart: profile.targetBodyPart,
      productName: profile.productName,
    }),
  })
  // A custom template without the look placeholder still gets the reference look.
  const withLook =
    referenceLookLine && !template.includes('{{referenceLookLine}}') ? `${filledTemplate}\n${referenceLookLine}` : filledTemplate
  // 内置模板：在 Scene Lock 前插入品类材质说明（自定义模板不动）
  const withMaterial = template === PHYSICAL_LIGHTING_LOCK_VIDEO_TEMPLATE
    ? insertLineBefore(withLook, DEFAULT_TEMPLATE_MATERIAL_ANCHOR, `- Material: ${VIDEO_MATERIAL_NOTES[slotProductType]}`)
    : withLook
  // 用了推近尾帧：告诉模型平滑推近到尾帧，而不是跳切或突然放大
  const closingLine = buildClosingFrameMotionLine(shot)
  const filled = closingLine ? insertLineBefore(withMaterial, '\nLocked from the base image:', closingLine) : withMaterial
  // Optional lines that resolved to nothing leave an empty line inside a list block; remove only those.
  return filled
    .replace(/(\n- [^\n]*|:)\n(?:[ \t]*\n)+(?=- )/g, '$1\n')
    .replace(/^([^\n]+)\n(?:[ \t]*\n)+(?=- )/, '$1\n')
    .replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
}

function insertLineBefore(text: string, anchor: string, line: string) {
  const index = text.indexOf(`\n${anchor}`)
  if (index < 0) return `${text}\n${line}`
  return `${text.slice(0, index)}\n${line}${text.slice(index)}`
}

/** 分镜上记录了「首帧放大当尾帧」时补的一句运镜说明（字段由 shotClosingFrame.ts 写入） */
function buildClosingFrameMotionLine(shot: unknown) {
  const marker = (shot as { videoClosingFrame?: { strategy?: string; zoomPercent?: number } } | null)?.videoClosingFrame
  if (!marker || marker.strategy !== 'zoom_push_in') return ''
  return '- End Frame: The provided end frame is a slightly closer view of the same moment. Reach it with one smooth, gradual camera push-in over the whole shot; never cut, jump or snap-zoom.'
}

export function buildFinalShotVideoPositivePrompt(input: {
  shot: Pick<
    ShotSpec,
    | 'id'
    | 'index'
    | 'scriptRole'
    | 'productType'
    | 'scriptText'
    | 'generationPrompt'
    | 'visualDescription'
    | 'actionDescription'
    | 'cameraDescription'
    | 'productFocus'
    | 'materialNeed'
    | 'motion'
    | 'framing'
    | 'shotType'
    | 'compiledPrompt'
  > &
    Pick<ShotSpec, 'storyboardReferenceMode' | 'sceneDescription'>
  modelIdentityText?: string
  productIdentityText?: string
  productMode?: CloneProductMode
  composeOptimizationPatch?: {
    tightenOpening?: boolean
    addImmediatePayoff?: boolean
    increaseMidVariation?: boolean
    strengthenCtaUrgency?: boolean
    preferSnapClose?: boolean
  }
  composeBodyUpgradePlan?: {
    proofUpgrade?: boolean
    showUpgrade?: boolean
    preferredMoves?: string[]
  }
}) {
  return applyComposeOptimizationPatchToPrompt(buildVideoExecutionStackPrompt(input), {
    shot: input.shot,
    patch: input.composeOptimizationPatch,
    bodyUpgradePlan: input.composeBodyUpgradePlan,
  })
}

export function applyComposeOptimizationPatchToPrompt(
  prompt: string,
  input: {
    shot: Pick<
      ShotSpec,
      | 'scriptRole'
      | 'scriptText'
      | 'generationPrompt'
      | 'visualDescription'
      | 'actionDescription'
      | 'cameraDescription'
      | 'productFocus'
      | 'motion'
      | 'framing'
      | 'shotType'
    >
    patch?: {
      tightenOpening?: boolean
      addImmediatePayoff?: boolean
      increaseMidVariation?: boolean
      strengthenCtaUrgency?: boolean
      preferSnapClose?: boolean
    }
    bodyUpgradePlan?: {
      proofUpgrade?: boolean
      showUpgrade?: boolean
      preferredMoves?: string[]
    }
  },
) {
  const basePrompt = String(prompt || '').trim()
  if (!basePrompt) return ''
  const patch = input.patch
  const bodyUpgradePlan = input.bodyUpgradePlan
  if (!patch && !bodyUpgradePlan) return basePrompt

  const role = String(input.shot.scriptRole || '').trim().toLowerCase()
  const sections: string[] = []
  const rhythmGuidance = buildViralRhythmShotGuidance(input.shot)
  const preferredMoves = Array.isArray(bodyUpgradePlan?.preferredMoves)
    ? bodyUpgradePlan?.preferredMoves.map((item) => String(item || '').trim()).filter(Boolean)
    : []
  const moveText = preferredMoves
    .map((item) => {
      if (item === 'hand_demo') return 'hand demo'
      if (item === 'wider_usage_context') return 'wider usage context'
      if (item === 'angle_shift') return 'angle shift'
      if (item === 'momentum_lift') return 'momentum lift'
      return item.replace(/_/g, ' ')
    })
    .filter(Boolean)

  if (patch?.tightenOpening && role === 'hook') {
    sections.push(
      'Opening Hook Priority: Reveal the product payoff in the first beat. Start on the clearest hero result or unmistakable product value frame, not on soft atmosphere setup.',
    )
  }
  if (patch?.addImmediatePayoff && (role === 'hook' || role === 'proof' || role === 'show' || role === 'solution')) {
    sections.push(
      'Immediate Payoff: Move straight from the opening into visible proof, product result, or close-up confirmation. Avoid filler before the first payoff moment.',
    )
  }
  if (patch?.increaseMidVariation && (role === 'detail' || role === 'show' || role === 'solution' || role === 'proof')) {
    sections.push(
      'Mid-Sequence Variation: Introduce one clear change in framing, motion, or emphasis so the middle section does not feel visually repetitive.',
    )
    if ((role === 'proof' || role === 'detail') && bodyUpgradePlan?.proofUpgrade) {
      sections.push(
        `Proof Move Priority: Favor ${moveText.length ? moveText.join(', ') : 'hand demo, wider usage context, angle shift, or momentum lift'} before repeating another static close-up proof beat.`,
      )
    }
    if ((role === 'show' || role === 'solution') && bodyUpgradePlan?.showUpgrade) {
      sections.push(
        `Show Move Priority: Favor ${moveText.length ? moveText.join(', ') : 'wider usage context, body interaction, angle shift, or momentum lift'} so the middle keeps opening out instead of repeating the same usage beat.`,
      )
    }
    if (role === 'proof' || role === 'detail') {
      sections.push(
        'Proof Upgrade: Do not stay on repeated static close-up coverage. Escalate into a clearer hand demo, wider usage context, angle shift, or motion lift so the proof feels stronger and more purchase-ready.',
      )
    } else {
      sections.push(
        'Show Upgrade: Move beyond generic usage coverage. Let the next beat open into a clearer real-use context, body interaction, or perspective lift so the middle keeps gaining momentum.',
      )
    }
  }
  if (patch?.strengthenCtaUrgency && (role === 'offer' || role === 'cta' || role === 'proof')) {
    sections.push(
      'Conversion Pressure: Make the action outcome immediate and direct. Emphasize urgency, limited availability, or fast decision pressure without sounding spammy.',
    )
  }
  if (patch?.preferSnapClose && (role === 'cta' || role === 'offer' || role === 'proof')) {
    sections.push(
      'Snap Close: End with a decisive final action beat or clean proof-to-action handoff. Avoid drifting into a soft lingering finish.',
    )
  }
  if (rhythmGuidance) sections.push(rhythmGuidance)

  if (!sections.length) return basePrompt
  return `${sections.join('\n')}\n\n${basePrompt}`.trim()
}

export function buildCloneShotPrompt(input: {
  blueprint: CloneBlueprint
  shot: ShotSpec
  productRefs: string[]
  options: {
    productType: CloneProductType
    productDescription?: string
    qualityMode: CloneQualityMode
    productPoints?: string
  }
}) {
  const { blueprint, shot, productRefs, options } = input
  const rhythm = blueprint.rhythm
  const visualStyle = blueprint.visualStyle
  const shotRole = keepEnglishLikeText(shot.shotRole || shot.role || shot.purpose || 'detail', 'detail')
  const cameraFraming = keepEnglishLikeText(shot.framing || 'closeup', 'closeup')
  const cameraMovement = keepEnglishLikeText(
    shot.cameraMovement || shot.motion || 'gentle handheld motion',
    'gentle handheld motion',
  )
  const action = keepEnglishLikeText(shot.action || shot.visualPrompt || 'natural product demonstration', 'natural product demonstration')
  const negative = buildCloneNegativePrompt(options.productType, shot.shotType)
  const referenceLock = buildReferenceLockText(shot, visualStyle?.scene)
  const scriptLock = buildShotScriptConstraintText(shot)
  const sellingPoints = keepEnglishLikeText(
    options.productPoints || shot.materialNeed || '',
    'clear product visibility and purchase reason',
  )

  const sections = [
    `Create a premium realistic social-commerce short video shot. Use ${buildRealismInstruction(shot.shotType, options.qualityMode)}. Keep the scene in ${keepEnglishLikeText(visualStyle?.scene || 'social commerce scene', 'social commerce scene')} with ${keepEnglishLikeText(visualStyle?.lighting || 'soft natural daylight', 'soft natural daylight')}.`,
    `Use ${cameraFraming} framing and ${cameraMovement} camera movement. The action should stay focused on ${action}. The target duration is ${Number(shot.durationSec || 3).toFixed(1)} seconds.`,
    scriptLock,
    referenceLock,
    buildProductLockText(options.productType, productRefs, options.productDescription),
    `The selling focus must stay on: ${sellingPoints}. The average shot rhythm is ${Number(rhythm?.avgShotDurationSec ?? shot.durationSec ?? 1.5).toFixed(1)} seconds with ${rhythm?.cutDensity ?? 'medium'} cut density.`,
    buildTextSafetyInstruction(),
  ]
  return {
    positive: composePromptParagraphs(sections, 1800),
    negative: sanitizeNegativePrompt(negative),
  }
}

export function expandCommercialVideoPrompt(input: {
  title?: string
  hook?: string
  storyBeats?: Array<{ purpose: string; shotType?: string; productRole?: string }>
  productType?: CloneProductType
  productPoints?: string
  sceneHint?: string
  styleHint?: string
  durationSec?: number
  qualityMode?: CloneQualityMode
}) {
  const title = keepEnglishLikeText(input.title, 'short-form commercial video')
  const hook = keepEnglishLikeText(input.hook, 'strong first-3-seconds hook with clear product value')
  const sceneHint = keepEnglishLikeText(input.sceneHint, 'premium commercial social-video scene')
  const styleHint = keepEnglishLikeText(input.styleHint, 'high-end realistic TikTok style')
  const productPoints = keepEnglishLikeText(input.productPoints, 'clear product value, texture, usage and buying reason')
  const beats = Array.isArray(input.storyBeats) ? input.storyBeats.slice(0, 6) : []
  const beatText = beats.length
    ? beats
        .map((beat, index) => {
          const purpose = keepEnglishLikeText(beat.purpose, 'demo')
          const shotType = keepEnglishLikeText(beat.shotType, 'social commerce close-up')
          const productRole = keepEnglishLikeText(beat.productRole, 'product focus')
          return `${index + 1}. ${purpose} - ${shotType} - ${productRole}`
        })
        .join('\n')
    : '1. hook - strong opening with product impact\n2. demo - clear product usage and texture\n3. proof - believable benefit and result\n4. cta - concise call to action'
  const duration = Number(input.durationSec ?? 15) || 15
  const qualityLine =
    input.qualityMode === 'fast'
      ? 'fast but realistic execution, avoid overlong setup'
      : input.qualityMode === 'standard'
        ? 'balanced realism and clarity'
        : 'maximum realism, premium commercial finish'
  const positive = [
    `Title: ${title}`,
    `Hook: ${hook}`,
    `Scene: ${sceneHint}`,
    `Style: ${styleHint}`,
    `Product focus: ${productPoints}`,
    `Duration target: ${duration.toFixed(1)} seconds`,
    `Execution quality: ${qualityLine}`,
    'Camera: mix of close-up, medium shot and detail shot, with clean composition and stable framing',
    'Lighting: soft diffused lighting, even illumination, controlled reflections, no harsh highlights',
    'Motion: subtle handheld motion, smooth transition, no jarring cuts',
    'Subject: clear model or product presence, believable body language, no awkward pose',
    'Editing: concise rhythm, strong hook, clear middle section, clean ending',
    'Constraints: remove watermark, subtitles, UI noise, logo contamination and low-quality artifacts',
    `Story beats:\n${beatText}`,
  ]
    .filter(Boolean)
    .join('\n')
  const negative = [
    'watermark',
    'subtitle',
    'logo',
    'platform ui',
    'garbled text',
    'uncanny face',
    'extra fingers',
    'deformed hands',
    'plastic texture',
    'overexposed highlights',
    'muddy background',
  ].join(', ')
  return {
    positive: sanitizeGeneratedVideoPrompt(positive),
    negative: sanitizeNegativePrompt(negative),
  }
}
