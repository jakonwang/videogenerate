import type { LivePhotoProductSnapshot, LivePhotoSceneInteraction, LivePhotoItem } from './types'
import { LivePhotoReplacementStrategy, isEarringLikeLivePhotoProduct, isRingLikeLivePhotoProduct, isWearableLikeLivePhotoProduct } from './validation'
import { buildLivePhotoReplacementPrompt } from './promptBuilder'
import { buildLivePhotoSceneInteractionPromptRules, buildLivePhotoSceneInteractionNegativeTerms } from './sceneInteraction'
import { normalizeLivePhotoProductAnalysis, livePhotoDeps, livePhotoRoot, ensureDir } from './locateCache'
import { buildStoryboardImageNegativePrompt } from '../clone/service'
import { type LivePhotoProductReferenceVariant, prepareLivePhotoProductReference } from './productReference'
import { resolveAuthoritativeProductReferencePath } from './productInput'
import { generateGptShotFrameImage } from '../clone/gptImage'
import { bindLivePhotoReplacementInputs } from './sceneInput'
import { normalizeLivePhotoReplacementRegion, prepareLivePhotoReplacementCrop, compositeLivePhotoReplacementCrop } from './replacementRegion'
import { join, basename } from 'node:path'
import { randomUUID } from 'node:crypto'

export function buildReferenceReplacementPrompt(_input: {
  product: LivePhotoProductSnapshot
  productReferenceImagePaths: string[]
  referenceImagePath: string
  sceneInteraction?: LivePhotoSceneInteraction
  retryGuidance?: string[]
  strategy?: LivePhotoReplacementStrategy
  prompt?: string
}) {
  const basePrompt = buildLivePhotoReplacementPrompt(_input.prompt)
  const strategy = _input.strategy || 'default'
  const executionRules = [
    buildLivePhotoProviderRolePrefix({
      referenceImagePath: _input.referenceImagePath,
      productReferenceImagePath: _input.productReferenceImagePaths[0] || '',
      mode: 'image_replace',
    }),
    '',
    'REPLACEMENT EXECUTION ORDER:',
    '- First erase the entire original product from Image 1, including its silhouette, connector, closure, dangling parts, shadows, highlights, and reflections.',
    '- Then place the product from Image 2 into the same physical anchor position.',
    '- Do not use Image 1 to infer, complete, or reconstruct any product geometry.',
    '- Do not blend the original product with the replacement product, even when both products are in the same category.',
    '- The original product in Image 1 only marks WHERE the replacement goes. It does not define how big the replacement is.',
    '- Size the Image 2 product by its real-world proportion against nearby body or scene anchors in Image 1 (ear lobe, ear rim, fingers, wrist, neck, table edge), not by the footprint of the original product.',
    '- Do not stretch or shrink the replacement to fill the original product footprint. A smaller product stays small; a larger product may extend beyond it.',
    '- Keep the replacement centered on the same contact point as the original product (the same piercing, finger, or support point).',
  ]
  if (strategy === 'erase_first') {
    executionRules.push(
      '- This is an erase-first replacement: the old product must be fully removed before the new product is rendered.',
      '- Preserve only the ear, skin, hair, clothing, background, and non-product lighting from Image 1.',
    )
  }
  if (strategy === 'anchor_closeup') {
    executionRules.push(
      '- This is a local anchor replacement. Modify only the smallest area containing the original product and its contact point.',
      '- Keep every pixel outside the product replacement area visually identical to Image 1.',
      '- Render exactly one product instance from Image 2 at the anchor. Do not retain a second hoop, duplicate, or overlapping original product.',
    )
  }
  executionRules.push(...buildLivePhotoSceneInteractionPromptRules(_input.sceneInteraction))
  executionRules.push(...buildLivePhotoCategorySpecificPromptRules(_input.product, 'replacement'))
  if (_input.retryGuidance?.length) {
    executionRules.push('', 'RETRY CORRECTION RULES:', ..._input.retryGuidance.map((item) => `- ${item}`))
  }
  return [basePrompt, '', ...executionRules].join('\n')
}

export function buildLivePhotoCategorySpecificPromptRules(product: LivePhotoProductSnapshot, context: 'replacement' | 'video' = 'replacement') {
  const analysis = normalizeLivePhotoProductAnalysis(product.productAnalysis)
  const isEarring = isEarringLikeLivePhotoProduct(product)
  const isRing = isRingLikeLivePhotoProduct(product)
  const analysisText = [
    analysis?.summary,
    analysis?.coreSubject,
    analysis?.connectionStructure,
    analysis?.geometryDetails,
    analysis?.rawDescription,
    ...(Array.isArray(analysis?.matchingRules) ? analysis.matchingRules : []),
  ]
    .map((item) => String(item || '').trim().toLowerCase())
    .filter(Boolean)
    .join('\n')
  const isHoop = /\b(?:huggie|hoop)\b/.test(analysisText)
  const hasSnapClosure = /\b(?:snap closure|snaps into|u-catch|curved post|hinged closure)\b/.test(analysisText)
  const hasBowMotif = /\bbow\b/.test(analysisText)
  const hasStarMotif = /\b(?:star|five-pointed|five point)\b/.test(analysisText)
  const hasHaloCluster = /\b(?:halo|cluster|surround|pave|micro-pave|micro pave)\b/.test(analysisText)
  const isWearableContext = isWearableLikeLivePhotoProduct(product)
  const rules: string[] = []
  if (isWearableContext) {
    rules.push(
      '',
      'WEARABLE SCALE LOCK:',
      '- Treat the product as a scene-anchored wearable with a fixed real-world size, not as a free-scaling decoration.',
      context === 'video'
        ? '- Keep the same product-to-body scale relationship already visible in the locked still.'
        : '- Keep the same product-to-body scale relationship that is correct for the selected product, not the replaced product from Image 1.',
      context === 'video'
        ? '- Preserve the exact contact point and attachment relation already visible in the locked still.'
        : '- Preserve the exact contact point and attachment relation from Image 1.',
      '- Do NOT enlarge the product to improve readability.',
      '- Do NOT shrink the product to make the model, face, hand, or body read more cleanly.',
      '- Do NOT move the product away from the original supporting body or object anchor.',
      '- If the product is partially occluded, preserve that occlusion instead of resizing the product.',
      context === 'video'
        ? '- Keep the product locked to the exact wearable proportion already visible in the locked still.'
        : '- Keep the product locked to the correct selected-product wearable proportion. Do not let the old Image 1 product footprint override that proportion.',
    )
  }
  if (isEarring) {
    rules.push(
      '',
      'EARRING STRUCTURE LOCK:',
      context === 'video'
        ? '- Opening or closing state is part of product identity and must remain exactly the same as in the locked still.'
        : '- Opening or closing state is part of product identity and must match Image 2 exactly.',
      context === 'video'
        ? '- Preserve hinge, clasp, latch, post, connector spacing, and closure logic exactly when visible in the locked still.'
        : '- Preserve hinge, clasp, latch, post, connector spacing, and closure logic exactly when visible in Image 2.',
      context === 'video'
        ? '- Preserve the exact front ornament motif and attachment visible in the locked still. Do not substitute a different motif.'
        : '- Preserve the exact front ornament motif and attachment from Image 2. Do not substitute a different motif.',
      context === 'video'
        ? '- Keep the exact visible stone, charm, and dangling-element count from the locked still.'
        : '- Keep the exact stone, charm, and dangling-element count from Image 2.',
      context === 'video'
        ? '- Do NOT preserve any open ring, open cuff, split arc, or incomplete loop trace not present in the locked still.'
        : '- Do NOT preserve any open ring, open cuff, split arc, or incomplete loop trace from Image 1.',
      context === 'video'
        ? '- Keep the final earring at the exact real-world size already visible in the locked still. Do NOT enlarge it or reinterpret its wearable scale.'
        : '- Keep the final earring at the exact real-world size that matches the selected earring from Image 2 and Product DNA. Do NOT inherit the replaced earring size from Image 1 when it conflicts.',
    )
    if (isHoop) {
      rules.push(
        '- Treat the selected hoop or huggie as a hoop earring specifically. Do NOT reinterpret it as a ring, cuff, or abstract jewelry loop.',
        '- Keep the hoop outline and curvature exactly as defined by the authoritative product source.',
        '- Keep the hoop body count and band structure exactly as defined by the authoritative product source.',
      )
    }
    if (hasSnapClosure) {
      rules.push('- Preserve the exact hinged snap-closure path, curved post, and catch geometry from the authoritative product source.')
    }
    if (hasStarMotif) {
      rules.push('- Preserve the exact star motif and point count. Do NOT convert it into a bow, butterfly, heart, flower, or generic gemstone.')
    }
    if (hasBowMotif) {
      rules.push('- Preserve the exact bow motif, loop shape, tail structure, and stone articulation. Do NOT substitute a star, butterfly, heart, or flower.')
    }
  }
  if (isRing) {
    rules.push(
      '',
      'RING STRUCTURE LOCK:',
      context === 'video'
        ? '- Preserve the full ring silhouette already visible in the locked still, including the entire band, shoulders, head, gallery, and setting.'
        : '- Match Image 2 exactly with a complete ring silhouette, including the full band, shoulders, head, gallery, and setting.',
      context === 'video'
        ? '- Keep the same shank width profile, band split or taper, and visible finger-wrap geometry already present in the locked still.'
        : '- Keep the exact shank width profile, band split or taper, band curvature, and visible shank geometry from Image 2.',
      context === 'video'
        ? '- Preserve the exact visible center-stone shape, halo outline, prong count, and side-stone count already visible in the locked still.'
        : '- Preserve the exact center-stone shape, halo outline, prong count, and side-stone count from Image 2.',
      context === 'video'
        ? '- Do NOT let the ring collapse into only the top ornament, flower head, gemstone cluster, or a partial crown without the band.'
        : '- Do NOT replace the ring with only the top ornament, flower head, gemstone cluster, or a partial crown from Image 1.',
      context === 'video'
        ? '- Keep the exact visible metal tone and material finish already present in the locked still.'
        : '- Keep the exact metal tone and material finish from Image 2. Do not preserve the metal color from Image 1 when it conflicts.',
      context === 'video'
        ? '- Keep the final ring at the exact real-world finger scale already visible in the locked still.'
        : '- Keep the final ring at the exact real-world finger scale that matches Image 2 and Product DNA. Do NOT enlarge the head or shrink the band.',
    )
    if (hasHaloCluster) {
      rules.push('- Preserve the exact halo or clustered-stone outline. Do NOT remove outer stones, merge them into a solid head, or simplify them into one gem mass.')
    }
    if (hasStarMotif) {
      rules.push('- Preserve the exact star-like or flower-like head outline and point count only when it already belongs to the selected ring design.')
    }
  }
  if (analysis?.coreSubject) rules.push(`- Product identity from Product DNA: ${analysis.coreSubject}`)
  if (analysis?.connectionStructure) rules.push(`- Product connection structure from Product DNA: ${analysis.connectionStructure}`)
  if (analysis?.geometryDetails) rules.push(`- Product geometry from Product DNA: ${analysis.geometryDetails}`)
  return rules
}

export function buildReferenceReplacementNegativePrompt(input?: {
  product?: LivePhotoProductSnapshot
  strategy?: LivePhotoReplacementStrategy
  sceneInteraction?: LivePhotoSceneInteraction
}) {
  const productNegatives: string[] = []
  const negatives = [
      'different pose',
      'different head angle',
      'different ear position',
      'different hair shape',
      'different skin area',
      'different framing',
      'different crop',
      'different background',
      'different person',
      'different face',
      'newly staged scene',
      'newly photographed scene',
      'different lighting direction',
      'oversized product',
      'enlarged product',
      'wrong product scale',
      'product larger than original anchor',
      'product larger than original footprint',
      'larger than the original visible product',
      'original product retained',
      'leftover original product',
      'original silhouette remains',
      'mixed product features',
      'source contamination',
      'wrong product',
      'product redesign',
      'extra product',
      'split panel',
      'collage',
      'deformed hand',
      'deformed body',
      'blurry product',
      'soft focus product',
      'motion blur on product',
      'low resolution product details',
      'muddy texture',
      'smeared edges',
      'out of focus jewelry',
      'foggy details',
      'same-category lookalike',
      'wrong connector layout',
      'wrong attachment structure',
      'open ear cuff',
      'open cuff',
      'ring instead of earring',
      'open band',
      'broken hoop',
      'missing closure',
      'upscaled wearable',
      'upscaled jewelry',
      'extra hands',
      'extra fingers',
      'wrong metal color',
      'wrong material finish',
      'product identity drift',
      'geometry drift',
      'structure drift',
      'sparkle effect',
      'glow effect',
      'glitter',
      'shiny flare',
      'light burst',
      'lens flare on product',
    ]
  const interactionNegatives = buildLivePhotoSceneInteractionNegativeTerms(input?.sceneInteraction)
  negatives.push(...interactionNegatives)
  const strategy = input?.strategy || 'default'
  if (strategy === 'erase_first' || strategy === 'anchor_closeup') {
    negatives.push(
      'leftover anchor silhouette',
      'old product contour',
      'partial replacement',
      'hybrid product',
      'blended product identity',
      'product residue from image 1',
    )
  }
  if (input?.product && isEarringLikeLivePhotoProduct(input.product)) {
    const analysis = normalizeLivePhotoProductAnalysis(input.product.productAnalysis)
    const analysisText = [
      analysis?.summary,
      analysis?.coreSubject,
      analysis?.connectionStructure,
      analysis?.geometryDetails,
      analysis?.rawDescription,
      ...(Array.isArray(analysis?.matchingRules) ? analysis.matchingRules : []),
    ]
      .map((item) => String(item || '').trim().toLowerCase())
      .filter(Boolean)
      .join('\n')
    const hasBowMotif = /\bbow\b/.test(analysisText)
    const hasStarMotif = /\b(?:star|five-pointed|five point)\b/.test(analysisText)
    productNegatives.push('wrong earring motif', 'wrong ornament attachment', 'wrong charm or stone count')
    if (hasBowMotif) productNegatives.push('wrong bow shape', 'star ornament instead of bow ornament')
    if (hasStarMotif) productNegatives.push('wrong star point count', 'bow ornament instead of star ornament')
  }
  if (input?.product && isRingLikeLivePhotoProduct(input.product)) {
    const analysis = normalizeLivePhotoProductAnalysis(input.product.productAnalysis)
    const analysisText = [
      analysis?.summary,
      analysis?.coreSubject,
      analysis?.connectionStructure,
      analysis?.geometryDetails,
      analysis?.rawDescription,
      ...(Array.isArray(analysis?.matchingRules) ? analysis.matchingRules : []),
    ]
      .map((item) => String(item || '').trim().toLowerCase())
      .filter(Boolean)
      .join('\n')
    const hasHaloCluster = /\b(?:halo|cluster|surround|pave|micro-pave|micro pave)\b/.test(analysisText)
    productNegatives.push(
      'missing ring band',
      'missing shank',
      'ring head only',
      'partial ring silhouette',
      'wrong ring setting',
      'wrong prong count',
      'wrong stone count',
      'wrong ring metal color',
    )
    if (hasHaloCluster) productNegatives.push('missing halo stones', 'collapsed halo cluster')
  }
  const priorityNegatives = [
    'original product retained',
    'leftover original product',
    ...interactionNegatives,
    ...productNegatives,
    'different pose',
    'different head angle',
    'different ear position',
    'different framing',
    'different crop',
    'different background',
    'newly photographed scene',
    'oversized product',
    'wrong product scale',
  ]
  const remainingNegatives = negatives.filter((item) => !priorityNegatives.includes(item))
  return buildStoryboardImageNegativePrompt([...priorityNegatives, ...remainingNegatives].join(', '))
}

export function buildLivePhotoProviderRolePrefix(input: {
  referenceImagePath: string
  productReferenceImagePath: string
  mode?: 'image_replace' | 'video_reference_lock'
}) {
  if (input.mode === 'video_reference_lock') {
    return [
      'PROVIDER INPUT ROLE LOCK:',
      'You will receive exactly 2 uploaded images.',
      'The first uploaded image is Image 1, the locked still scene anchor image.',
      'The second uploaded image is Image 2, the authoritative product reference image.',
      'Image 1 defines the locked scene, crop, pose, and product anchor.',
      'Image 2 defines the only valid product identity source.',
      'Never swap these two image roles.',
      'Never average these two images.',
      'Never treat Image 2 as a scene, pose, crop, or composition reference.',
      'Never treat Image 1 as a product redesign reference.',
      'If Image 2 is a multi-angle product board, use it only as a product identity source.',
      'Do not merge multiple thumbnails from Image 2 into a reconstructed new product view.',
      `Image 1 path: ${input.referenceImagePath}.`,
      `Image 2 path: ${input.productReferenceImagePath}.`,
    ].join('\n')
  }
  return [
    'PROVIDER INPUT ROLE LOCK:',
    'You will receive exactly 2 uploaded images.',
    'The first uploaded image is Image 1, the base scene reference.',
    'The second uploaded image is Image 2, the product reference.',
    'Never swap these two images.',
  ].join('\n')
}

export function buildLivePhotoUploadFileNames() {
  return ['image_1_base_scene.png', 'image_2_product_reference.png']
}

export function buildLivePhotoUploadKeyPrefixes() {
  return ['grsai-input/live-photo/base-scene', 'grsai-input/live-photo/product-reference']
}

export function buildLivePhotoRetryEscalationGuidance(item: LivePhotoItem, product?: LivePhotoProductSnapshot) {
  const retryCount = Math.max(0, Number(item.autoFlowStatus?.retryCount ?? 0) || 0)
  if (retryCount <= 0) return [] as string[]
  const guidance = new Set<string>()
  guidance.add('Retry escalation is active. Cleanly replace the product instead of reinterpreting it.')
  guidance.add('Completely remove the original product from Image 1 before placing the product from Image 2.')
  guidance.add('Edit only the original product area and leave all non-product content from Image 1 unchanged.')
  guidance.add('Keep the exact same crop, pose, ear position, hair, skin, and background from Image 1.')
  guidance.add('Use only the product from Image 2 and do not blend any product feature from Image 1.')
  guidance.add('Keep everything except the product unchanged.')
  if (retryCount >= 2) guidance.add('Make the replacement cleaner and more exact than the previous attempt.')
  return Array.from(guidance)
}

export function buildLivePhotoRetryGuidance(item: LivePhotoItem, product?: LivePhotoProductSnapshot) {
  const reason = String(item.autoFlowStatus?.lastError || item.error || '').trim().toLowerCase()
  const guidance = new Set<string>()
  for (const entry of buildLivePhotoRetryEscalationGuidance(item, product)) {
    guidance.add(entry)
  }
  if (!reason) {
    return Array.from(guidance)
  }
  guidance.add('Correct the previous failure exactly. Do not repeat the prior replacement mistake.')
  if (
    reason.includes('original product') ||
    reason.includes('replacement incomplete') ||
    reason.includes('source_contamination')
  ) {
    guidance.add('Remove every visible trace of the original product from Image 1 before placing the product from Image 2.')
  }
  if (reason.includes('wrong product') || reason.includes('different product') || reason.includes('mismatch') || reason.includes('product_identity')) {
    guidance.add('Match the exact product from Image 2 and do not output a similar product.')
  }
  if (reason.includes('scene_preservation') || reason.includes('scene drift')) {
    guidance.add('Keep Image 1 pose, framing, lighting, background, and visible body parts unchanged.')
    guidance.add('Keep the exact same head angle, ear position, hair shape, skin area, and crop from Image 1.')
    guidance.add('Do not redraw or replace non-product regions from Image 1.')
  }
  if (reason.includes('scale') || reason.includes('oversized') || reason.includes('too large') || reason.includes('larger than')) {
    guidance.add('Keep the same anchor in Image 1 but correct the product scale to look natural for the selected product.')
  }
  if (reason.includes('too_large')) {
    guidance.add('The previous result made the product too large. Render it smaller, at its real-world size relative to the ear, fingers, or other nearby anchors.')
  }
  if (reason.includes('too_small')) {
    guidance.add('The previous result made the product too small. Render it larger, at its real-world size relative to the ear, fingers, or other nearby anchors.')
  }
  if (reason.includes('placement')) {
    guidance.add('Place the product exactly on the same contact point as the original product in Image 1 (same piercing, finger, or support point). Do not move it elsewhere.')
  }
  if (reason.includes('scene_interaction') || reason.includes('worn instead of held') || reason.includes('held instead of worn')) {
    guidance.add('Restore the exact physical interaction from Image 1. Do not change whether the product is worn, held, placed, hanging, or attached.')
    guidance.add('Preserve the same contact points, supporting fingers or object, depth order, and occlusion from Image 1.')
  }
  if (reason.includes('missing part') || reason.includes('missing structure') || reason.includes('attachment')) {
    guidance.add('Keep the product from Image 2 complete and do not drop visible product parts.')
  }
  if (reason.includes('product_structure_consistency') || reason.includes('structure drift')) {
    guidance.add('Match the exact single-product silhouette, hoop count, closure path, connector layout, and ornament attachment from Image 2.')
    guidance.add('Output exactly one replacement product at the original anchor. Do not combine it with any original hoop or product contour from Image 1.')
  }
  if (product && isRingLikeLivePhotoProduct(product)) {
    guidance.add('Keep the full ring visible with a complete band and head. Do not output only the stone cluster or top ornament.')
    guidance.add('Preserve the exact ring band thickness, stone count, prong structure, and metal color from Image 2.')
  }
  return Array.from(guidance)
}

export function resolveLivePhotoProductReferenceVariant(item: LivePhotoItem): LivePhotoProductReferenceVariant {
  const reason = String(item.autoFlowStatus?.lastError || item.error || '').trim().toLowerCase()
  return reason.includes('product_structure_consistency') || reason.includes('structure drift')
    ? 'structure_retry'
    : 'primary'
}

export async function bindPreparedLivePhotoReplacementInputs(input: {
  item: LivePhotoItem
  product: LivePhotoProductSnapshot
  referenceImagePath: string
  outputDir: string
}) {
  const sourceProductPath = resolveAuthoritativeProductReferencePath(input.product)
  const prepared = await prepareLivePhotoProductReference({
    sourcePath: sourceProductPath,
    outputDir: input.outputDir,
    variant: resolveLivePhotoProductReferenceVariant(input.item),
    hint: {
      type: input.product.type,
    },
  })
  if (livePhotoDeps.generateGptShotFrameImage !== generateGptShotFrameImage) {
    const payload = bindLivePhotoReplacementInputs({
      referenceImagePath: input.referenceImagePath,
      product: {
        ...input.product,
        authoritativeProductReferencePath: prepared.path,
        imagePaths: [prepared.path],
        coverImagePath: prepared.path,
      },
    })
    return { ...payload, prepared, originalReferenceImagePath: input.referenceImagePath }
  }
  const region = normalizeLivePhotoReplacementRegion(input.item.replacementRegion)
  if (!region) throw new Error('[replacement_region_required] Select the replacement region before image generation.')
  const sceneCrop = await prepareLivePhotoReplacementCrop({
    scenePath: input.referenceImagePath,
    outputPath: join(input.outputDir, `scene-crop-r${region.revision}.png`),
    region,
  })
  const payload = bindLivePhotoReplacementInputs({
    referenceImagePath: sceneCrop.path,
    product: {
      ...input.product,
      authoritativeProductReferencePath: prepared.path,
      imagePaths: [prepared.path],
      coverImagePath: prepared.path,
    },
  })
  return {
    ...payload,
    prepared,
    originalReferenceImagePath: input.referenceImagePath,
    replacementGeometry: sceneCrop.geometry,
  }
}

export function isFullSceneLivePhotoStill(path: string) {
  const name = basename(String(path || ''))
  return name.startsWith('localized-replacement-') || name.startsWith('integrate-')
}

export async function finalizeGeneratedLivePhotoReplacement(input: {
  item: LivePhotoItem
  scenePath: string
  generatedCropPath: string
  outputRoot?: string
}) {
  if (livePhotoDeps.generateGptShotFrameImage !== generateGptShotFrameImage) return input.generatedCropPath
  // 已经是整张场景图的不要再贴回框里：局部贴回过的，和贴图融合的候选图（integrate-*，挑中的那张直接做视频）。
  // 2026-11-28 5.0.181 漏了 integrate-，挑中的整张图被缩小塞进商品框，视频里出现图中图。
  if (isFullSceneLivePhotoStill(input.generatedCropPath)) return input.generatedCropPath
  const region = normalizeLivePhotoReplacementRegion(input.item.replacementRegion)
  if (!region) throw new Error('[replacement_region_required] Select the replacement region before image generation.')
  const root = input.outputRoot || livePhotoRoot(input.item.id)
  const context = await prepareLivePhotoReplacementCrop({
    scenePath: input.scenePath,
    outputPath: join(root, 'product-reference', `scene-crop-r${region.revision}.png`),
    region,
  })
  const outputPath = join(root, 'generated-still', `localized-replacement-r${region.revision}-${Date.now()}-${randomUUID()}.png`)
  await ensureDir(join(root, 'generated-still'))
  await compositeLivePhotoReplacementCrop({
    scenePath: input.scenePath,
    generatedCropPath: input.generatedCropPath,
    outputPath,
    geometry: context.geometry,
  })
  return outputPath
}
