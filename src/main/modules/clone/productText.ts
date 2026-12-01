import type { CloneProductType, CloneProject } from './types'
import { sanitizeNegativePrompt, keepEnglishLikeText } from './prompt'

import { now, normalizeProductType } from './serviceUtils'

export function productTypeLockPrompt(productType: CloneProductType) {
  const base = [
    'Product lock: the product must match the user uploaded reference images.',
    'First identify the uploaded product category correctly and treat the uploaded product as the only source of truth.',
    'Product fidelity has higher priority than model styling, outfit styling, composition polish and decorative atmosphere.',
    'Do not change product color, shape, material, pattern, holes, pins, layout, decorative details or surface finish.',
    'Do not add any logo, text, new charm, new pattern or non-existing accessory.',
    'The product must be sharp, realistic, clearly visible and occupy the main visual area, not tiny in the frame.',
  ]
  const specific: Record<CloneProductType, string[]> = {
    earrings: [
      'If the original shot contains another earring or jewelry item, replace that item with the uploaded earrings only.',
      'Earrings must keep the same shape, dangling structure, metal material, color, pearl or zircon details if present.',
      'Use close-up on ear or hand display; jewelry must be crisp, realistic and in focus.',
      'Do not generate duplicate earrings, wrong jewelry, deformed ear or extra accessories.',
    ],
    phone_case: [
      'If the original shot contains another phone case, replace that case with the uploaded case only.',
      'Phone case pattern, color, camera hole, border thickness and layout must match the reference image.',
      'The case must be clearly visible on the phone; do not redesign the case.',
    ],
    clothes: [
      'If the original outfit conflicts with the uploaded clothing product, replace only the relevant clothing item with the uploaded product.',
      'Clothing color, fabric, cut, collar, sleeve shape and pattern must match the reference image.',
      'Do not redesign the clothes or change the silhouette.',
    ],
    toy: [
      'Toy shape, color blocks, material, face details and proportions must match the reference image.',
      'Do not turn the toy into another character or change its scale.',
    ],
    necklace: [
      'If the original shot contains another necklace, replace it with the uploaded necklace only.',
      'Chain style, chain length, pendant shape, pendant count and clasp must match the reference image.',
      'The necklace must drape naturally around the neck; do not add extra pendants or layers.',
    ],
    ring: [
      'If the original shot contains another ring, replace it with the uploaded ring only.',
      'Band width, setting, stone count and stone layout must match the reference image.',
      'Keep a believable ring size on the finger; do not add extra rings or deform the finger.',
    ],
    bracelet: [
      'If the original shot contains another bracelet or watch, replace it with the uploaded bracelet only.',
      'Link shape, bead count, charm placement, clasp and width must match the reference image.',
      'The bracelet must sit naturally on the wrist; do not add extra charms or layers.',
    ],
    bag: [
      'If the original shot contains another bag, replace it with the uploaded bag only.',
      'Bag silhouette, size, handle and strap structure, hardware, color and pattern must match the reference image.',
      'Do not change the bag proportions or hardware layout.',
    ],
    shoes: [
      'If the original shot contains other shoes, replace them with the uploaded shoes only.',
      'Shoe silhouette, sole shape, upper material, lacing or straps, color blocks and pattern must match the reference image.',
      'Keep a matching left-right pair with believable size on the foot.',
    ],
    general: [
      'Keep the exact product identity from the reference image and avoid replacing it with a similar generic item.',
      'If another object occupies the same display position in the reference shot, replace that object with the uploaded product only.',
    ],
  }
  return [...base, ...(specific[productType] ?? specific.general)].join(' ')
}

export function buildStoryboardImageNegativePrompt(base?: string) {
  const fixed = [
    'text',
    'logo',
    'watermark',
    'subtitles',
    'caption',
    'typography',
    'letters',
    'numbers',
    'brand mark',
    'ui overlay',
  ]
  return sanitizeNegativePrompt([String(base || '').trim(), ...fixed].filter(Boolean).join(', '), 520)
}

export function buildProductStructureDescription(input: {
  category: CloneProductType
  summary?: string
  coreSubject?: string
  connectionStructure?: string
  materialDetails?: string
  wearingPosition?: string
  surfaceDetails?: string
  colorDetails?: string
  geometryDetails?: string
  sizeScale?: string
  matchingRules?: string[]
  compact?: boolean
}) {
  const asciiText = (value: unknown, fallback: string) => {
    const text = keepEnglishLikeText(value, '').trim()
    return text || fallback
  }
  const isReflectiveAccessory =
    normalizeProductType(input.category || 'general') === 'earrings' ||
    /earrings?|ear jewelry|jewelry|jewellery|diamond|zircon|crystal|gem|gemstone|silver|gold|ring|necklace|bracelet/i.test(
      [
        input.category,
        input.summary,
        input.coreSubject,
        input.materialDetails,
        input.surfaceDetails,
        input.colorDetails,
      ]
        .map((item) => String(item || ''))
        .join(' '),
    )
  if (isReflectiveAccessory) {
    const lines = input.compact
      ? [
          `Category: ${input.category}`,
          `Core subject: ${asciiText(input.coreSubject || input.summary, 'same exact object from Product Canonical Source')}`,
          `Connection structure: ${asciiText(input.connectionStructure, 'keep every attachment, connection point, and component relation unchanged')}`,
          `Wearing/display position: ${asciiText(input.wearingPosition, 'keep the same wearing or display position')}`,
          `Geometry details: ${asciiText(input.geometryDetails, 'preserve silhouette, proportions, component count, and hanging structure')}`,
          `Size/scale: ${asciiText(input.sizeScale, 'keep object scale consistent with the reference images')}`,
        ]
      : [
          `Category: ${input.category}`,
          `Summary: ${asciiText(input.summary, 'use the bound product snapshot as the only product fact source')}`,
          `Core subject: ${asciiText(input.coreSubject, 'same exact object from Product Canonical Source')}`,
          `Connection structure: ${asciiText(input.connectionStructure, 'keep every attachment, connection point, and component relation unchanged')}`,
          `Wearing/display position: ${asciiText(input.wearingPosition, 'keep the same wearing or display position')}`,
          'Material handling: preserve only the visible structure and color grouping; do not instruct reflective, metallic, crystal, gemstone, glossy, transparent, or high-specular rendering.',
          `Surface details: ${asciiText(input.surfaceDetails, 'preserve only stable visible surface pattern and micro structure')}`,
          `Color details: ${asciiText(input.colorDetails, 'preserve the exact visible color family without material enhancement')}`,
          `Geometry details: ${asciiText(input.geometryDetails, 'preserve silhouette, proportions, component count, and hanging structure')}`,
          `Size/scale: ${asciiText(input.sizeScale, 'keep object scale consistent with the reference images')}`,
          `Matching rules: ${input.matchingRules?.length ? input.matchingRules.join(' | ') : 'no redesign | no extra parts | no missing parts'}`,
        ]
    return lines.filter(Boolean).join('\n')
  }
  const lines = input.compact
    ? [
        `Category: ${input.category}`,
        `Core subject: ${asciiText(input.coreSubject || input.summary, 'same exact product instance from Product Canonical Source')}`,
        `Connection structure: ${asciiText(input.connectionStructure, 'keep every attachment and connection point unchanged')}`,
        `Material details: ${asciiText(input.materialDetails, 'preserve the exact visible material family and finish')}`,
        `Wearing/display position: ${asciiText(input.wearingPosition, 'keep the same wearing or display position')}`,
        `Color details: ${asciiText(input.colorDetails, 'preserve the exact visible color family')}`,
        `Geometry details: ${asciiText(input.geometryDetails, 'preserve silhouette, shape, proportions, and component count')}`,
        `Size/scale: ${asciiText(input.sizeScale, 'keep product scale consistent with the reference images')}`,
      ]
    : [
        `Category: ${input.category}`,
        `Summary: ${asciiText(input.summary, 'use the bound product snapshot as the only product fact source')}`,
        `Core subject: ${asciiText(input.coreSubject, 'same exact product instance from Product Canonical Source')}`,
        `Connection structure: ${asciiText(input.connectionStructure, 'keep every attachment and connection point unchanged')}`,
        `Material details: ${asciiText(input.materialDetails, 'preserve the exact visible material family and finish')}`,
        `Wearing/display position: ${asciiText(input.wearingPosition, 'keep the same wearing or display position')}`,
        `Surface details: ${asciiText(input.surfaceDetails, 'preserve the same surface texture and micro details')}`,
        `Color details: ${asciiText(input.colorDetails, 'preserve the exact visible color family')}`,
        `Geometry details: ${asciiText(input.geometryDetails, 'preserve silhouette, shape, proportions, and component count')}`,
        `Size/scale: ${asciiText(input.sizeScale, 'keep product scale consistent with the reference images')}`,
        `Matching rules: ${input.matchingRules?.length ? input.matchingRules.join(' | ') : 'no redesign | no extra parts | no missing parts'}`,
      ]
  return lines.filter(Boolean).join('\n')
}

export function buildProjectProductAnalysisText(project: CloneProject, fallbackProductType?: CloneProductType) {
  const productAnalysis =
    normalizeStoredProductAnalysis((project as any).boundProductSnapshot?.productAnalysis, normalizeProductType(fallbackProductType || 'general')) ||
    (project.baseBlueprint?.consistencyAssets as any)?.productAnalysis ||
    (project.blueprint?.consistencyAssets as any)?.productAnalysis
  return buildProductStructureDescription({
    category: normalizeProductType(project.baseBlueprint?.productCategory || fallbackProductType || 'general'),
    summary: String(productAnalysis?.summary || '').trim(),
    coreSubject: String(productAnalysis?.coreSubject || '').trim(),
    connectionStructure: String(productAnalysis?.connectionStructure || '').trim(),
    materialDetails: String(productAnalysis?.materialDetails || '').trim(),
    wearingPosition: String(productAnalysis?.wearingPosition || '').trim(),
    surfaceDetails: String(productAnalysis?.surfaceDetails || '').trim(),
    colorDetails: String(productAnalysis?.colorDetails || '').trim(),
    geometryDetails: String(productAnalysis?.geometryDetails || '').trim(),
    sizeScale: String(productAnalysis?.sizeScale || '').trim(),
    matchingRules: Array.isArray(productAnalysis?.matchingRules) ? productAnalysis.matchingRules.map(String).filter(Boolean) : [],
  })
}

export function buildIdentityGridProductPoints(project: CloneProject, fallbackProductType?: CloneProductType) {
  const productAnalysis =
    normalizeStoredProductAnalysis((project as any).boundProductSnapshot?.productAnalysis, normalizeProductType(fallbackProductType || 'general')) ||
    (project.baseBlueprint?.consistencyAssets as any)?.productAnalysis ||
    (project.blueprint?.consistencyAssets as any)?.productAnalysis
  const parts = [
    String(project.boundProductSnapshot?.name || '').trim(),
    String(productAnalysis?.category || '').trim(),
    String(productAnalysis?.summary || '').trim(),
    String(productAnalysis?.coreSubject || '').trim(),
    String(productAnalysis?.wearingPosition || '').trim(),
    String(productAnalysis?.rawDescription || '').trim(),
  ].filter(Boolean)
  return parts.join(' | ')
}

export function buildBoundProductSnapshotText(project: CloneProject) {
  const snapshot = project.boundProductSnapshot || project.baseBlueprint?.consistencyAssets?.boundProductSnapshot || project.blueprint?.consistencyAssets?.boundProductSnapshot
  if (!snapshot) return ''
  return [
    'BOUND PRODUCT SNAPSHOT (PRIMARY PRODUCT FACT SOURCE):',
    `Product ID: ${snapshot.id}`,
    `Product Name: ${snapshot.name}`,
    `Product Type: ${snapshot.type}`,
    snapshot.storyboardTemplateType ? `Storyboard Template Type: ${snapshot.storyboardTemplateType}` : '',
    snapshot.remark ? `Product Remark: ${snapshot.remark}` : '',
    snapshot.coverImagePath ? `Product Cover: ${snapshot.coverImagePath}` : '',
    snapshot.canonicalSourcePath ? `Canonical Source: ${snapshot.canonicalSourcePath}` : '',
    `Canonical Source Status: ${snapshot.canonicalSourceStatus || 'idle'}`,
    snapshot.originalImagePaths.length ? `Original Image Count: ${snapshot.originalImagePaths.length}` : '',
    snapshot.frozenReferenceImagePaths.length ? `Frozen Reference Count: ${snapshot.frozenReferenceImagePaths.length}` : '',
    'This snapshot is frozen at binding time. If any later text conflicts with it, the snapshot and its reference images win.',
  ]
    .filter(Boolean)
    .join('\n')
}

export function buildPromptProductDescriptionText(project: CloneProject, fallbackProductType?: CloneProductType) {
  const snapshot = project.boundProductSnapshot || project.baseBlueprint?.consistencyAssets?.boundProductSnapshot || project.blueprint?.consistencyAssets?.boundProductSnapshot
  if (snapshot) {
    const category = normalizeProductType(snapshot.type || fallbackProductType || 'general')
    const name = keepEnglishLikeText(snapshot.name, 'bound product') || 'the bound product'
    const remark = keepEnglishLikeText(snapshot.remark, '').trim()
    const analysisText = buildCompactProjectProductAnalysisText(project, category)
    return [
      `Product source: Product Canonical Source only. Category: ${category}.`,
      `Product instance: exact same single product as ${name}.`,
      analysisText || 'Preserve structure, attachments, material, color, geometry, component count, and real wearing/display scale.',
      remark ? `Bound note: ${remark}.` : '',
      'No redesign, no substitute, no extra parts, no missing parts.',
    ]
      .filter(Boolean)
      .join('\n')
  }
  return buildProjectProductAnalysisText(project, fallbackProductType)
}

export function buildCompactProjectProductAnalysisText(project: CloneProject, fallbackProductType?: CloneProductType) {
  const productAnalysis =
    normalizeStoredProductAnalysis((project as any).boundProductSnapshot?.productAnalysis, normalizeProductType(fallbackProductType || 'general')) ||
    (project.baseBlueprint?.consistencyAssets as any)?.productAnalysis ||
    (project.blueprint?.consistencyAssets as any)?.productAnalysis
  return buildProductStructureDescription({
    category: normalizeProductType(project.baseBlueprint?.productCategory || fallbackProductType || 'general'),
    summary: String(productAnalysis?.summary || '').trim(),
    coreSubject: String(productAnalysis?.coreSubject || '').trim(),
    connectionStructure: String(productAnalysis?.connectionStructure || '').trim(),
    materialDetails: String(productAnalysis?.materialDetails || '').trim(),
    wearingPosition: String(productAnalysis?.wearingPosition || '').trim(),
    surfaceDetails: String(productAnalysis?.surfaceDetails || '').trim(),
    colorDetails: String(productAnalysis?.colorDetails || '').trim(),
    geometryDetails: String(productAnalysis?.geometryDetails || '').trim(),
    sizeScale: String(productAnalysis?.sizeScale || '').trim(),
    matchingRules: Array.isArray(productAnalysis?.matchingRules) ? productAnalysis.matchingRules.map(String).filter(Boolean) : [],
    compact: true,
  })
}

export function computeProductReferenceSignature(refs: string[]) {
  return refs
    .map((item) => String(item || '').trim())
    .filter(Boolean)
    .sort()
    .join('|')
}

export function normalizeStoredProductAnalysis(productAnalysis: any, fallbackProductType: CloneProductType) {
  if (!productAnalysis || typeof productAnalysis !== 'object') return undefined
  return {
    category: normalizeProductType(productAnalysis.category || fallbackProductType),
    summary: String(productAnalysis.summary || '').trim(),
    coreSubject: String(productAnalysis.coreSubject || '').trim(),
    connectionStructure: String(productAnalysis.connectionStructure || '').trim(),
    materialDetails: String(productAnalysis.materialDetails || '').trim(),
    wearingPosition: String(productAnalysis.wearingPosition || '').trim(),
    surfaceDetails: String(productAnalysis.surfaceDetails || '').trim(),
    colorDetails: String(productAnalysis.colorDetails || '').trim(),
    geometryDetails: String(productAnalysis.geometryDetails || '').trim(),
    sizeScale: String(productAnalysis.sizeScale || '').trim(),
    matchingRules: Array.isArray(productAnalysis.matchingRules) ? productAnalysis.matchingRules.map(String).filter(Boolean) : [],
    rawDescription: String(productAnalysis.rawDescription || '').trim(),
    updatedAt: Number(productAnalysis.updatedAt ?? now()) || now(),
  }
}
