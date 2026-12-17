import { fetchChat } from './ownChatFetch'
import type { CloneProject, ShotSpec, StoryboardSubjectType, ModelIdentityPack, ConsistencyMode, ModelIdentityLibraryItem, ModelCredentials } from './types'
import type { StoryboardReferenceMode, StoryboardFrameReferenceRoles } from './gptImage'
import { type StoryboardReferenceDecision, inferStoryboardReferenceDecision } from './storyboardReference'
import { normalizeProductType, imageDataUrl } from './serviceUtils'
import { existsSync } from 'node:fs'
import { dedupeReferencePaths, dropMissingReferenceFiles } from './referencePathDedupe'
import { cloneRepo } from './repo'
import { replaceProjectShot, toProjectPackFromLibrary } from './autoRunWorkflow'
import { inferCloneProductTypeFromText } from './productCategory'
import { join } from 'node:path'
import { getAppPaths } from '../../lib/paths'
import { resolveApifoxHubCredentials } from './apifoxProfile'
import { generateChatCompletion } from './unifiedChat'
import { extractModelMessageContent, extractJsonObjectText } from './aiResponse'

export const sceneModelDetectionCache = new Map<string, boolean>()

export const sceneReferenceDecisionCache = new Map<string, StoryboardReferenceDecision>()

export async function generateVisionBooleanClassification(input: {
  credentials: ModelCredentials
  system: string
  prompt: string
  imagePath: string
}) {
  const cfg = resolveApifoxHubCredentials(input.credentials, 'chat')
  if (input.credentials.chatProviderPrimary === 'grsai' && String(input.credentials.grsaiApiKey || '').trim()) {
    const host = String(input.credentials.grsaiHost || 'https://grsaiapi.com').trim().replace(/\/+$/, '') || 'https://grsaiapi.com'
    const model = String(input.credentials.grsaiAnalysisModel || 'gemini-3.1-pro').trim() || 'gemini-3.1-pro'
    const body = {
      model,
      stream: false,
      temperature: 0,
      messages: [
        { role: 'system', content: input.system },
        {
          role: 'user',
          content: [
            { type: 'text', text: input.prompt },
            { type: 'image_url', image_url: { url: await imageDataUrl(input.imagePath) } },
          ],
        },
      ],
    }
    const res = await fetchChat(`${host}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${String(input.credentials.grsaiApiKey || '').trim()}`,
      },
      body: JSON.stringify(body),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`GRS.AI vision request failed HTTP ${res.status}: ${text.slice(0, 500)}`)
    return text
  }
  if (!cfg?.enabled || !String(cfg.apiKey || '').trim()) {
    throw new Error('Vision classifier requires configured chat credentials')
  }
  if (cfg.chatEndpointStyle === 'openai_chat') {
    const res = await fetchChat(`${String(cfg.baseUrl || '').trim().replace(/\/+$/, '')}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${String(cfg.apiKey || '').trim()}`,
        'x-api-key': String(cfg.apiKey || '').trim(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: String(cfg.chatModel || '').trim(),
        temperature: 0,
        messages: [
          { role: 'system', content: input.system },
          {
            role: 'user',
            content: [
              { type: 'text', text: input.prompt },
              { type: 'image_url', image_url: { url: await imageDataUrl(input.imagePath) } },
            ],
          },
        ],
      }),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`Vision request failed HTTP ${res.status}: ${text.slice(0, 500)}`)
    return text
  }
  return JSON.stringify(await generateChatCompletion({
    credentials: input.credentials,
    system: input.system,
    prompt: `${input.prompt}\nImage data URL: ${await imageDataUrl(input.imagePath)}`,
  }))
}

export function extractVisionClassificationJson(raw: string) {
  const text = String(raw || '').trim()
  if (!text) return ''
  try {
    const parsed = JSON.parse(text)
    const directMessage = extractModelMessageContent(text)
    if (directMessage) {
      const normalizedMessage =
        typeof directMessage === 'string'
          ? directMessage
          : JSON.stringify(directMessage)
      const objectText = extractJsonObjectText(normalizedMessage)
      if (objectText) return objectText
      return normalizedMessage.trim()
    }
    const objectText = extractJsonObjectText(JSON.stringify(parsed))
    if (objectText) return objectText
  } catch {
    // Keep raw text fallback below.
  }
  const objectText = extractJsonObjectText(text)
  return objectText || text
}

export function compactStoryboardImageRefs(input: {
  productRefs?: string[]
  modelPackRefs?: string[]
  identityGridPath?: string
  thumbnailPath?: string
  startFramePath?: string
  continuityAnchorPath?: string
  mode: 'start' | 'end'
  storyboardReferenceMode?: 'model_presentation' | 'product_closeup'
}) {
  const productRefs = Array.from(new Set((input.productRefs ?? []).map((item) => String(item || '').trim()).filter(Boolean)))
  const modelPackRefs = Array.from(new Set((input.modelPackRefs ?? []).map((item) => String(item || '').trim()).filter(Boolean)))
  const identityGridRef = String(input.identityGridPath || '').trim()
  const primaryProductRefs = productRefs.slice(0, 1)
  const primaryModelRefs = modelPackRefs.slice(0, 1)
  const storyboardAuthorityRefs =
    input.mode === 'end'
      ? [String(input.startFramePath || input.continuityAnchorPath || input.thumbnailPath || '').trim()].filter(Boolean)
      : [String(input.thumbnailPath || input.continuityAnchorPath || '').trim()].filter(Boolean)
  if (input.storyboardReferenceMode === 'product_closeup') {
    return Array.from(
      new Set([
        ...primaryProductRefs,
        ...storyboardAuthorityRefs,
      ]),
    ).slice(0, 3)
  }
  if (identityGridRef) {
    return Array.from(
      new Set([
        identityGridRef,
        ...storyboardAuthorityRefs,
      ]),
    ).slice(0, 3)
  }
  return Array.from(
    new Set([
      ...primaryProductRefs,
      ...primaryModelRefs,
      ...storyboardAuthorityRefs,
    ]),
  ).slice(0, 3)
}

export function resolveStoryboardReferenceModeForProject(project: CloneProject, shot: ShotSpec): StoryboardReferenceMode {
  if (shot.referenceModeLocked && shot.referenceModeLockReason === 'manual' && shot.storyboardReferenceMode) {
    return shot.storyboardReferenceMode
  }
  return resolveStoryboardReferenceDecisionForProject(project, shot).mode
}

export function resolveStoryboardReferenceDecisionForProject(project: CloneProject, shot: ShotSpec): StoryboardReferenceDecision {
  const persistedSubjectType = String(shot.storyboardSubjectType || '').trim()
  const persistedMode = String(shot.storyboardReferenceMode || '').trim()
  const persistedConfidence = String(shot.storyboardReferenceConfidence || '').trim()
  const persistedReasons = Array.isArray(shot.storyboardReferenceReason)
    ? shot.storyboardReferenceReason.map((item) => String(item || '').trim()).filter(Boolean)
    : []
  const validPersistedSubjectType =
    persistedSubjectType === 'product_only' ||
    persistedSubjectType === 'hand_only_product' ||
    persistedSubjectType === 'local_wearable_closeup' ||
    persistedSubjectType === 'model_visible' ||
    persistedSubjectType === 'unknown'
  const validPersistedMode = persistedMode === 'product_closeup' || persistedMode === 'model_presentation'
  const validPersistedConfidence = persistedConfidence === 'high' || persistedConfidence === 'medium' || persistedConfidence === 'low'
  const projectProductType = resolveProjectLevelProductType(project)
  const effectiveProductType = normalizeProductType(shot.productType) !== 'general'
    ? normalizeProductType(shot.productType)
    : projectProductType
  const inferred = inferStoryboardReferenceDecision({
    productType: effectiveProductType,
    shot,
    extraTexts: [
      project.boundProductSnapshot?.type,
      project.boundProductSnapshot?.productAnalysis?.category,
    ],
  })
  if (validPersistedSubjectType && validPersistedMode && validPersistedConfidence) {
    return {
      ...inferred,
      subjectType: persistedSubjectType as StoryboardSubjectType,
      mode: persistedMode as StoryboardReferenceMode,
      confidence: persistedConfidence as typeof inferred.confidence,
      reasons: persistedReasons.length ? persistedReasons : inferred.reasons,
    }
  }
  return inferred
}

export function resolveForcedModelSceneMode(
  project: CloneProject,
  shot: ShotSpec,
): { locked: boolean; mode: StoryboardReferenceMode | null; reason?: ShotSpec['referenceModeLockReason'] } {
  const projectProductType = resolveProjectLevelProductType(project)
  const effectiveProductType = normalizeProductType(shot.productType) !== 'general'
    ? normalizeProductType(shot.productType)
    : projectProductType
  const sceneReferencePath = String(shot.thumbnailPath || previousShotContinuityAnchor(project, shot) || '').trim().toLowerCase()
  const text = [
    shot.visualPrompt,
    shot.visualDescription,
    shot.actionDescription,
    shot.cameraDescription,
    shot.productFocus,
    shot.scriptText,
    shot.sceneDescription,
    shot.emotionDescription,
    shot.promptHint,
    shot.visual,
    shot.action,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean)
    .join('\n')
  const wearableProductSignal =
    effectiveProductType === 'earrings' ||
    /\bearrings?\b|\bear jewelry\b|\bhoop\b|\bdangle\b|\bdrop earring\b|\bstud\b|\bnecklace\b|\bbracelet\b|\bring\b/.test(text)
  const packagingOnlySignal =
    /\bproduct only\b|\bisolated product\b|\bno person\b|\bwithout person\b|\bno model\b|\bwithout model\b|\bpackaging\b|\bdisplay card\b|\bproduct card\b|\bflat lay\b|\bwhite background\b|\bpure white background\b/.test(
      text,
    ) ||
    /\bpackaging\b|\bflatlay\b|\bflat_lay\b|\bwhite[-_ ]background\b|\bproduct[-_ ]only\b|\bdisplay[-_ ]card\b/.test(sceneReferencePath)
  const sceneModelSignal =
    /\bmodel\b|\bwoman\b|\bman\b|\bfemale\b|\bmale\b|\bperson\b|\bface\b|\bportrait\b|\bhead\b|\bshoulder\b|\bupper body\b|\bhalf-body\b|\bear\b|\bearlobe\b|\bneck\b|\bclavicle\b|\bwearing\b|\bworn\b|\btry-on\b|\btry on\b|\bwear\b|\bmodeled on\b|\bon-ear\b|\bon ear\b/.test(
      text,
    ) ||
    /\bmodel\b|\bwear\b|\bworn\b|\bear\b|\bearlobe\b|\bface\b|\bneck\b|\bportrait\b|\bperson\b/.test(sceneReferencePath)
  const explicitNoIdentitySignal =
    /\bno face visible\b|\bwithout face\b|\bno full-face presentation\b|\bface not visible\b|\bidentity is not visible\b|\bno portrait\b|\bno person identity\b/.test(
      text,
    )
  const localWearableCloseupSignal =
    /\bear\b|\bearlobe\b|\bear area\b|\bearring area\b|\bjawline\b|\bwrist\b|\bfinger\b|\bneck\b|\bclavicle\b/.test(text) &&
    /\bclose-up\b|\bcloseup\b|\bextreme close-up\b|\bextreme closeup\b|\bmacro\b|\btight\b/.test(text)
  const closeupBodyAnchorSignal =
    /\bear\b|\bearlobe\b|\bface\b|\bjawline\b|\bneck\b|\bclavicle\b|\bshoulder\b|\bwearing\b|\bworn\b|\btry-on\b|\btry on\b/.test(
      text,
    )
  const sortedShots = (project.blueprint?.shots ?? []).slice().sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  const shotIndex = sortedShots.findIndex((item) => item.id === shot.id)
  const previousShot = shotIndex > 0 ? sortedShots[shotIndex - 1] : undefined
  const nextShot = shotIndex >= 0 && shotIndex < sortedShots.length - 1 ? sortedShots[shotIndex + 1] : undefined
  const previousMode =
    previousShot?.storyboardReferenceMode === 'model_presentation' || previousShot?.storyboardReferenceMode === 'product_closeup'
      ? previousShot.storyboardReferenceMode
      : null
  const nextMode =
    nextShot?.storyboardReferenceMode === 'model_presentation' || nextShot?.storyboardReferenceMode === 'product_closeup'
      ? nextShot.storyboardReferenceMode
      : null
  const neighboringModelSceneConsensus =
    previousMode === 'model_presentation' &&
    nextMode === 'model_presentation' &&
    Boolean(String(shot.thumbnailPath || '').trim()) &&
    (
      shot.shotType === 'closeup' ||
      shot.shotType === 'model_demo' ||
      shot.shotType === 'real_product' ||
      /\bcloseup\b|\bextreme close-up\b|\bmacro\b/.test(`${shot.shotType || ''} ${shot.cameraDescription || ''} ${shot.scriptText || ''}`.toLowerCase())
    )
  if (
    sceneModelSignal &&
    (wearableProductSignal || closeupBodyAnchorSignal) &&
    !(explicitNoIdentitySignal && localWearableCloseupSignal)
  ) {
    return {
      locked: true,
      mode: 'model_presentation',
      reason: 'scene_contains_model_wearing',
    }
  }
  if (neighboringModelSceneConsensus) {
    return {
      locked: true,
      mode: 'model_presentation',
      reason: 'scene_contains_model_wearing',
    }
  }
  return { locked: false, mode: null }
}

export async function detectSceneContainsModelWearing(project: CloneProject, shot: ShotSpec) {
  const sceneImagePath = String(shot.thumbnailPath || '').trim()
  if (!sceneImagePath || !existsSync(sceneImagePath)) return false
  const cacheKey = `${project.id}:${shot.id}:${sceneImagePath}`
  if (sceneModelDetectionCache.has(cacheKey)) {
    return Boolean(sceneModelDetectionCache.get(cacheKey))
  }
  const fallbackText = [
    shot.visualPrompt,
    shot.visualDescription,
    shot.actionDescription,
    shot.cameraDescription,
    shot.productFocus,
    shot.scriptText,
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .join('\n')
  const fastPositive =
    /\bear\b|\bearlobe\b|\bjawline\b|\bneck\b|\bclavicle\b|\bwearing\b|\bworn\b|\btry-on\b|\btry on\b|\bportrait\b|\bface\b/.test(
      fallbackText,
    )
  if (fastPositive) {
    sceneModelDetectionCache.set(cacheKey, true)
    return true
  }
  try {
    const system = 'You are a strict binary image classifier for storyboard reference routing.'
    const prompt = [
      'Return ONLY JSON.',
      'Classify whether this storyboard scene image clearly shows a human model wearing or presenting the product on the body.',
      'Prefer true when the frame shows ear wearing, face side, jawline, neck, clavicle, wrist wearing, finger wearing, or other obvious on-body presentation.',
      'Return false only when the frame is clearly product-only, packaging-only, display-card-only, tabletop-only, flat-lay-only, or isolated object-only.',
      'JSON shape: {"contains_model_wearing": true, "contains_product_only_display": false}',
      `Scene notes: ${String(shot.scriptText || shot.visualDescription || shot.cameraDescription || '').trim() || 'none'}`,
    ].join('\n')
    const raw = await generateVisionBooleanClassification({
      credentials: await cloneRepo.getCredentials(),
      system,
      prompt,
      imagePath: sceneImagePath,
    })
    const content = extractVisionClassificationJson(raw)
    const parsed = JSON.parse(content)
    const containsModelWearing = Boolean(parsed?.contains_model_wearing)
    const containsProductOnlyDisplay = Boolean(parsed?.contains_product_only_display)
    const finalResult = containsModelWearing && !containsProductOnlyDisplay
    sceneModelDetectionCache.set(cacheKey, finalResult)
    return finalResult
  } catch {
    sceneModelDetectionCache.set(cacheKey, false)
    return false
  }
}

export async function classifySceneReferenceWithVision(project: CloneProject, shot: ShotSpec): Promise<StoryboardReferenceDecision | null> {
  const sceneImagePath = String(shot.thumbnailPath || '').trim()
  if (!sceneImagePath || !existsSync(sceneImagePath)) return null
  const cacheKey = `${project.id}:${shot.id}:${sceneImagePath}:decision`
  if (sceneReferenceDecisionCache.has(cacheKey)) {
    return sceneReferenceDecisionCache.get(cacheKey) || null
  }
  try {
    const system = 'You are a strict storyboard reference classifier.'
    const prompt = [
      'Return ONLY JSON.',
      'Inspect the storyboard scene image and classify the visible subject evidence.',
      'Allowed subjectType values: product_only, hand_only_product, local_wearable_closeup, model_visible, unknown.',
      'Decision rules:',
      '- product_only: only product, packaging, display card, tabletop, flat lay, isolated product, and no visible body parts.',
      '- hand_only_product: only hands or fingers holding/showing the product, and NO ear, cheek, jawline, face, neck, clavicle, shoulder, torso, wrist-wearing, or finger-wearing anchor is visible.',
      '- local_wearable_closeup: visible wearable anchor such as ear, earlobe, cheek edge, jawline, neck, clavicle, wrist, or finger, but not a full presenter portrait.',
      '- model_visible: clear face, head, shoulder, upper body, half body, portrait, or obvious presenter/model scene.',
      '- unknown: only when the image is too blurry, cropped, or ambiguous to decide.',
      'Important policy:',
      '- If ANY non-hand body part is visible, do NOT return hand_only_product.',
      '- Ear, earlobe, cheek edge, jawline, neck, or clavicle visible around worn jewelry means it is at least local_wearable_closeup.',
      '- Use unknown sparingly.',
      'Also return these fields:',
      '- contains_non_hand_body_part: boolean',
      '- contains_clear_model_identity: boolean',
      '- visible_body_parts: array of short strings such as ["ear","jawline","hand"]',
      '- wearable_anchor_detected: boolean',
      '- hand_only_without_other_body_parts: boolean',
      'JSON shape: {"subjectType":"local_wearable_closeup","contains_non_hand_body_part":true,"contains_clear_model_identity":false,"wearable_anchor_detected":true,"hand_only_without_other_body_parts":false,"visible_body_parts":["ear","hand"],"reason":["ear and hand visible"]}',
      `Scene notes: ${String(shot.scriptText || shot.visualDescription || shot.cameraDescription || '').trim() || 'none'}`,
    ].join('\n')
    const raw = await generateVisionBooleanClassification({
      credentials: await cloneRepo.getCredentials(),
      system,
      prompt,
      imagePath: sceneImagePath,
    })
    const content = extractVisionClassificationJson(raw)
    const parsed = JSON.parse(content)
    const subjectType = String(parsed?.subjectType || '').trim()
    const validSubjectType =
      subjectType === 'product_only' ||
      subjectType === 'hand_only_product' ||
      subjectType === 'local_wearable_closeup' ||
      subjectType === 'model_visible' ||
      subjectType === 'unknown'
        ? (subjectType as StoryboardSubjectType)
        : 'unknown'
    const containsNonHandBodyPart = Boolean(parsed?.contains_non_hand_body_part)
    const containsClearModelIdentity = Boolean(parsed?.contains_clear_model_identity)
    const wearableAnchorDetected = Boolean(parsed?.wearable_anchor_detected)
    const handOnlyWithoutOtherBodyParts = Boolean(parsed?.hand_only_without_other_body_parts)
    const visibleBodyParts = Array.isArray(parsed?.visible_body_parts)
      ? parsed.visible_body_parts.map((item: unknown) => String(item || '').trim().toLowerCase()).filter(Boolean)
      : []
    const rawReasons = Array.isArray(parsed?.reason) ? parsed.reason.map((item: unknown) => String(item || '').trim()).filter(Boolean) : []
    const normalizedReasons = rawReasons.length
      ? rawReasons
      : visibleBodyParts.length
        ? [`vision detected visible body parts: ${visibleBodyParts.join(', ')}`]
        : []
    const hasWearableAnchorBodyPart =
      containsNonHandBodyPart ||
      wearableAnchorDetected ||
      visibleBodyParts.some((part: string) => /ear|earlobe|cheek|jaw|neck|clavicle|shoulder|face|head|wrist|finger/.test(part))
    const hasClearModelPresentation =
      containsClearModelIdentity ||
      visibleBodyParts.some((part: string) => /face|head|shoulder|upper body|half body|portrait/.test(part))
    const normalizedSubjectType: StoryboardSubjectType =
      validSubjectType === 'hand_only_product' && hasWearableAnchorBodyPart && !handOnlyWithoutOtherBodyParts
        ? 'local_wearable_closeup'
        : validSubjectType === 'unknown' && hasClearModelPresentation
          ? 'model_visible'
          : validSubjectType === 'unknown' && hasWearableAnchorBodyPart
            ? 'local_wearable_closeup'
            : validSubjectType
    let decision: StoryboardReferenceDecision
    if (normalizedSubjectType === 'product_only') {
      decision = {
        subjectType: 'product_only',
        mode: 'product_closeup',
        confidence: 'high',
        reasons: normalizedReasons.length ? normalizedReasons : ['vision detected product-only scene'],
        signals: {
          productOnlySignal: true,
          handOnlyProductSignal: false,
          localWearableSignal: false,
          modelVisibleSignal: false,
          hasNonHandBodyPartSignal: false,
          explicitNoPersonSignal: false,
          explicitNoFaceSignal: false,
          wearableProductSignal: false,
          conflictSignal: false,
        },
      }
    } else if (normalizedSubjectType === 'hand_only_product') {
      decision = {
        subjectType: 'hand_only_product',
        mode: 'product_closeup',
        confidence: 'high',
        reasons: normalizedReasons.length ? normalizedReasons : ['vision detected hand-only product presentation'],
        signals: {
          productOnlySignal: false,
          handOnlyProductSignal: true,
          localWearableSignal: false,
          modelVisibleSignal: false,
          hasNonHandBodyPartSignal: false,
          explicitNoPersonSignal: false,
          explicitNoFaceSignal: false,
          wearableProductSignal: false,
          conflictSignal: false,
        },
      }
    } else if (normalizedSubjectType === 'local_wearable_closeup') {
      const shouldUseModelPresentation = hasWearableAnchorBodyPart
      decision = {
        subjectType: 'local_wearable_closeup',
        mode: shouldUseModelPresentation ? 'model_presentation' : 'product_closeup',
        confidence: shouldUseModelPresentation ? 'high' : 'medium',
        reasons: normalizedReasons.length
          ? normalizedReasons
          : [shouldUseModelPresentation ? 'vision detected non-hand wearable body anchor' : 'vision detected local wearable close-up'],
        signals: {
          productOnlySignal: false,
          handOnlyProductSignal: false,
          localWearableSignal: true,
          modelVisibleSignal: hasClearModelPresentation,
          hasNonHandBodyPartSignal: hasWearableAnchorBodyPart,
          explicitNoPersonSignal: false,
          explicitNoFaceSignal: !hasClearModelPresentation,
          wearableProductSignal: false,
          conflictSignal: false,
        },
      }
    } else if (normalizedSubjectType === 'model_visible') {
      decision = {
        subjectType: 'model_visible',
        mode: 'model_presentation',
        confidence: 'high',
        reasons: normalizedReasons.length ? normalizedReasons : ['vision detected clear model-visible scene'],
        signals: {
          productOnlySignal: false,
          handOnlyProductSignal: false,
          localWearableSignal: false,
          modelVisibleSignal: true,
          hasNonHandBodyPartSignal: true,
          explicitNoPersonSignal: false,
          explicitNoFaceSignal: false,
          wearableProductSignal: false,
          conflictSignal: false,
        },
      }
    } else {
      decision = {
        subjectType: 'unknown',
        mode: 'model_presentation',
        confidence: 'low',
        reasons: normalizedReasons.length ? normalizedReasons : ['vision could not classify confidently'],
        signals: {
          productOnlySignal: false,
          handOnlyProductSignal: false,
          localWearableSignal: false,
          modelVisibleSignal: false,
          hasNonHandBodyPartSignal: containsNonHandBodyPart,
          explicitNoPersonSignal: false,
          explicitNoFaceSignal: !containsClearModelIdentity,
          wearableProductSignal: false,
          conflictSignal: false,
        },
      }
    }
    sceneReferenceDecisionCache.set(cacheKey, decision)
    return decision
  } catch (error) {
    console.warn('[clone-debug] storyboard-vision-classifier failed', {
      projectId: project.id,
      shotId: shot.id,
      sceneImagePath,
      error: String((error as any)?.message || error || 'unknown error'),
    })
    return null
  }
}

export async function ensureShotReferenceModeLock(project: CloneProject, shot: ShotSpec) {
  let decision = resolveStoryboardReferenceDecisionForProject(project, shot)
  const shouldForceVisionCorrection =
    decision.subjectType === 'hand_only_product' ||
    (decision.confidence === 'high' && decision.mode === 'product_closeup')
  const visionDecision =
    decision.confidence === 'high' && !shouldForceVisionCorrection
      ? null
      : await classifySceneReferenceWithVision(project, shot)
  console.log('[clone-debug] storyboard-reference-decision', {
    projectId: project.id,
    shotId: shot.id,
    textDecision: {
      subjectType: decision.subjectType,
      mode: decision.mode,
      confidence: decision.confidence,
      reasons: decision.reasons,
    },
    visionDecision: visionDecision
      ? {
          subjectType: visionDecision.subjectType,
          mode: visionDecision.mode,
          confidence: visionDecision.confidence,
          reasons: visionDecision.reasons,
        }
      : null,
  })
  const canVisionOverrideHighConfidenceText =
    Boolean(
      visionDecision &&
      shouldForceVisionCorrection &&
      (visionDecision.subjectType === 'local_wearable_closeup' || visionDecision.subjectType === 'model_visible') &&
      visionDecision.mode === 'model_presentation',
    )
  if (visionDecision && (decision.confidence !== 'high' || canVisionOverrideHighConfidenceText)) {
    decision = visionDecision
  }
  const resolvedMode = decision.mode
  const sceneContainsModelWearing =
    decision.confidence === 'low' && resolvedMode === 'model_presentation'
      ? true
      : await detectSceneContainsModelWearing(project, shot)
  const nextLockPatch: Partial<ShotSpec> = {}
  if (shot.storyboardSubjectType !== decision.subjectType) {
    nextLockPatch.storyboardSubjectType = decision.subjectType
  }
  if (shot.storyboardReferenceMode !== resolvedMode) {
    nextLockPatch.storyboardReferenceMode = resolvedMode
  }
  if (shot.storyboardReferenceConfidence !== decision.confidence) {
    nextLockPatch.storyboardReferenceConfidence = decision.confidence
  }
  if (JSON.stringify(shot.storyboardReferenceReason ?? []) !== JSON.stringify(decision.reasons)) {
    nextLockPatch.storyboardReferenceReason = decision.reasons
  }
  console.log('[clone-debug] storyboard-reference-decision:final', {
    projectId: project.id,
    shotId: shot.id,
    finalDecision: {
      subjectType: decision.subjectType,
      mode: decision.mode,
      confidence: decision.confidence,
      reasons: decision.reasons,
    },
    nextLockPatch,
  })
  if (shot.referenceModeLocked && shot.referenceModeLockReason !== 'manual') {
    nextLockPatch.referenceModeLocked = false
    nextLockPatch.referenceModeLockReason = undefined
  }
  if (!Object.keys(nextLockPatch).length) {
    return {
      project,
      shot,
      storyboardReferenceMode: resolvedMode,
      referenceModeLocked: Boolean(shot.referenceModeLocked && shot.referenceModeLockReason === 'manual'),
      referenceModeLockReason: shot.referenceModeLockReason === 'manual' ? shot.referenceModeLockReason : undefined,
    }
  }
  replaceProjectShot(project, shot.id, nextLockPatch)
  const persistedProject = await cloneRepo.upsertProject(project)
  const persistedShot = persistedProject.blueprint?.shots.find((item) => item.id === shot.id) ?? { ...shot, ...nextLockPatch }
  return {
    project: persistedProject,
    shot: persistedShot,
    storyboardReferenceMode: resolveStoryboardReferenceModeForProject(persistedProject, persistedShot),
    referenceModeLocked: Boolean(persistedShot.referenceModeLocked && persistedShot.referenceModeLockReason === 'manual'),
    referenceModeLockReason: persistedShot.referenceModeLockReason === 'manual' ? persistedShot.referenceModeLockReason : undefined,
  }
}

/**
 * 分镜出图（AI 合成）实际传给出图模型的参考图，以及每张图在提示词里是第几张。
 * 提示词模板（含用户在「提示词管理」里改的）写死「Image 1 = 商品/模特，Image 2 = 参考视频帧」，
 * 所以顺序必须固定：
 *   - 商品特写：[商品权威图（只传 1 张）, 参考视频帧]
 *   - 模特展示：[身份定妆图, 参考视频帧, 商品权威图]（商品图放第 3 张，不打乱模板里的 Image 1 / Image 2）
 * 以前商品特写会把分析板、标准源、净化图、原图全塞进去，场景帧就不再是 Image 2；模特展示又没带商品图，细节全丢。
 */
export type StoryboardSceneFitRefPlan = {
  refs: string[]
  roles: StoryboardFrameReferenceRoles
  referenceMode: StoryboardReferenceMode
}

/** 商品只传 1 张：分析板 > 标准源 > 其它商品图；优先本机存在的文件 */
export function resolveStoryboardAuthoritativeProductRef(project: CloneProject, shot?: ShotSpec) {
  const snapshot = project.boundProductSnapshot || project.baseBlueprint?.consistencyAssets?.boundProductSnapshot || project.blueprint?.consistencyAssets?.boundProductSnapshot
  let fallbackRefs: string[] = []
  try {
    fallbackRefs = resolveStoryboardProductRefs(project, shot)
  } catch {
    fallbackRefs = []
  }
  const candidates = normalizePreviewReferencePaths([
    String((snapshot as any)?.analysisBoardPath || '').trim(),
    String(snapshot?.canonicalSourcePath || '').trim(),
    ...fallbackRefs,
  ])
  return candidates.find((item) => existsSync(item)) || candidates[0] || ''
}

export function resolveStoryboardSceneFitRefPlan(
  project: CloneProject,
  shot: ShotSpec,
  _pack?: ModelIdentityPack | null,
  mode: 'start' | 'end' = 'start',
): StoryboardSceneFitRefPlan {
  const identityGridPath = String(project.projectIdentityGridPath || '').trim()
  const sceneReferencePath =
    String(shot.thumbnailPath || '').trim() ||
    (mode === 'end' ? previousShotContinuityAnchor(project, shot) : '') ||
    previousShotContinuityAnchor(project, shot)
  const referenceMode = resolveStoryboardReferenceModeForProject(project, shot)
  const productReferencePath = resolveStoryboardAuthoritativeProductRef(project, shot)
  const ordered: Array<[keyof Omit<StoryboardFrameReferenceRoles, 'total'>, string]> =
    referenceMode === 'product_closeup'
      ? [['product', productReferencePath], ['scene', sceneReferencePath]]
      : [['identity', identityGridPath], ['scene', sceneReferencePath], ['product', productReferencePath]]
  const refs: string[] = []
  const roles: StoryboardFrameReferenceRoles = { total: 0 }
  for (const [role, path] of ordered) {
    const value = String(path || '').trim()
    if (!value || refs.includes(value)) continue
    refs.push(value)
    roles[role] = refs.length
  }
  roles.total = refs.length
  return { refs, roles, referenceMode }
}

export function resolveStoryboardSceneFitRefs(project: CloneProject, shot: ShotSpec, pack?: ModelIdentityPack | null, mode: 'start' | 'end' = 'start') {
  return resolveStoryboardSceneFitRefPlan(project, shot, pack, mode).refs
}

export function previousShotContinuityAnchor(project: CloneProject, shot: ShotSpec) {
  const sortedShots = (project.blueprint?.shots ?? []).slice().sort((a, b) => Number(a.index || 0) - Number(b.index || 0))
  const currentIndex = sortedShots.findIndex((item) => item.id === shot.id)
  if (currentIndex <= 0) return ''
  for (let index = currentIndex - 1; index >= 0; index -= 1) {
    const candidate = sortedShots[index]
    const anchor = String(candidate.gptFirstFramePath || candidate.generatedFirstFramePath || candidate.gptLastFramePath || candidate.generatedLastFramePath || '').trim()
    if (anchor && existsSync(anchor)) return anchor
  }
  return ''
}

export function resolveProjectLevelProductType(project?: CloneProject) {
  // The bound product is the source of truth for the category. The blueprint
  // category comes from reference-video heuristics and is usually `general`,
  // so it must not shadow the product the user actually bound.
  const candidates = [
    project?.boundProductSnapshot?.type,
    project?.baseBlueprint?.productCategory,
    project?.blueprint?.productCategory,
  ]
  for (const candidate of candidates) {
    const normalized = normalizeProductType(candidate)
    if (normalized !== 'general') return normalized
  }
  // The analysed category is free text from the vision model ("Drop earrings", "Tote bag").
  return inferCloneProductTypeFromText(project?.boundProductSnapshot?.productAnalysis?.category)
}

export function resolveProjectStoryboardTemplateType(project?: CloneProject) {
  const value =
    project?.boundProductSnapshot?.storyboardTemplateType ||
    project?.baseBlueprint?.consistencyAssets?.boundProductSnapshot?.storyboardTemplateType ||
    project?.blueprint?.consistencyAssets?.boundProductSnapshot?.storyboardTemplateType
  return value === 'general' || value === 'jewelry' || value === 'ecommerce_packaging' || value === 'lifestyle_interaction'
    ? value
    : undefined
}

export function resolveShotPromptProductType(project: CloneProject | undefined, shot: Pick<ShotSpec, 'productType'>) {
  const shotType = normalizeProductType(shot.productType)
  if (shotType !== 'general') return shotType
  return resolveProjectLevelProductType(project)
}

export function consistencyRuntimeMode(shot: ShotSpec, strictConsistencyMode?: boolean): ConsistencyMode {
  if (shot.consistencyMode === 'strict' || strictConsistencyMode) return 'hard'
  return 'soft'
}

export function identityLibraryDir(identityId?: string) {
  const base = join(getAppPaths().dataDir, 'viral-clone', 'identity-library')
  return identityId ? join(base, identityId) : base
}

export function recoveredIdentityProjectModelDir(identityId?: string) {
  const safeIdentityId = String(identityId || '').trim()
  if (!safeIdentityId.startsWith('recovered-')) return null
  const projectId = safeIdentityId.slice('recovered-'.length).trim()
  if (!projectId) return null
  return join(getAppPaths().dataDir, 'viral-clone', projectId, 'model-identity')
}

export function toLibraryItemFromPack(input: ModelIdentityPack & { name?: string; coverImagePath?: string }): ModelIdentityLibraryItem {
  return {
    id: input.id,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    status: input.status,
    name: String(input.name ?? '').trim() || 'AI模特',
    productType: input.productType,
    market: input.market,
    gender: input.gender,
    ageRange: input.ageRange,
    hairStyle: input.hairStyle,
    skinTone: input.skinTone,
    outfitStyle: input.outfitStyle,
    mood: input.mood,
    sceneStyle: input.sceneStyle,
    description: input.description,
    imagePaths: input.imagePaths,
    coverImagePath: input.coverImagePath || input.imagePaths?.[0],
    model: input.model,
    error: input.error,
  }
}

export async function syncProjectSelectedIdentity(project: CloneProject, identityId?: string) {
  if (!identityId) {
    project.selectedModelIdentityId = undefined
    project.selectedModelIdentitySnapshot = undefined
    project.selectedModelIdentityPackId = undefined
    project.modelIdentityPacks = []
    return project
  }
  const identity = await cloneRepo.getModelIdentity(identityId)
  if (!identity) {
    project.selectedModelIdentityId = undefined
    project.selectedModelIdentitySnapshot = undefined
    project.selectedModelIdentityPackId = undefined
    project.modelIdentityPacks = []
    return project
  }
  project.selectedModelIdentityId = identity.id
  project.selectedModelIdentitySnapshot = { ...identity }
  project.selectedModelIdentityPackId = identity.id
  project.modelIdentityPacks = [toProjectPackFromLibrary(identity)]
  return project
}

export function normalizeIdentityDescription(pack: ModelIdentityPack) {
  return [
    pack.description,
    `${pack.market}, ${pack.gender}, ${pack.ageRange}`,
    `${pack.hairStyle}, ${pack.skinTone}, ${pack.outfitStyle}`,
    `${pack.mood}, ${pack.sceneStyle}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function toPromptModelIdentity(pack: ModelIdentityPack | null | undefined) {
  if (!pack) return undefined
  return {
    id: pack.id,
    description: pack.description,
    market: pack.market,
    gender: pack.gender,
    ageRange: pack.ageRange,
    hairStyle: pack.hairStyle,
    skinTone: pack.skinTone,
    outfitStyle: pack.outfitStyle,
    mood: pack.mood,
    sceneStyle: pack.sceneStyle,
    imagePaths: pack.imagePaths,
  }
}

export function storyboardPrimaryProductRefs(project: CloneProject): string[] {
  const snapshot = project.boundProductSnapshot || project.baseBlueprint?.consistencyAssets?.boundProductSnapshot || project.blueprint?.consistencyAssets?.boundProductSnapshot
  const analysisBoardPath = String((snapshot as any)?.analysisBoardPath || '').trim()
  const canonicalSourcePath = String(snapshot?.canonicalSourcePath || '').trim()
  const preferred = [
    analysisBoardPath,
    canonicalSourcePath,
    ...(project.sanitizedProductReferenceImagePaths ?? []),
    ...(project.baseBlueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
    ...(project.blueprint?.consistencyAssets?.sanitizedProductReferenceImages ?? []),
    ...(project.originalProductReferenceImagePaths ?? []),
    ...(project.baseBlueprint?.consistencyAssets?.originalProductReferenceImages ?? []),
    ...(project.blueprint?.consistencyAssets?.originalProductReferenceImages ?? []),
    ...(project.productReferenceImagePaths ?? []),
  ]
  // 分析板被清理后退回标准源/商品原图
  return dropMissingReferenceFiles(dedupeReferencePaths(preferred))
}

export function resolveStoryboardProductRefs(project: CloneProject, shot?: ShotSpec, requestedRefs?: string[]): string[] {
  const refs = dropMissingReferenceFiles(dedupeReferencePaths([
    ...(requestedRefs ?? []),
    ...(shot?.productReferenceImagePaths ?? []),
    ...(shot?.sanitizedProductReferenceImagePaths ?? []),
    ...(shot?.originalProductReferenceImagePaths ?? []),
    ...storyboardPrimaryProductRefs(project),
  ]))
  if (!refs.length) {
    throw new Error('请先为绑定商品生成标准源')
  }
  return refs
}

export function normalizePreviewReferencePaths(paths: Array<string | undefined | null>) {
  return Array.from(
    new Set(
      paths
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  )
}
