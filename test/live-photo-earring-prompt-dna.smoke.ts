import assert from 'node:assert/strict'
import {
  buildLivePhotoCategorySpecificPromptRules,
  buildReferenceReplacementNegativePrompt,
} from '../src/main/modules/live-photo/service'

const starEarring = {
  type: 'earring',
  productAnalysis: {
    category: 'earrings',
    summary: 'Silver huggie hoop earrings with iridescent blue star inlay.',
    coreSubject: 'Small hinged hoop with a fixed five-pointed star motif on the front.',
    connectionStructure: 'Hinged huggie closure. Curved post snaps into a rear U-catch.',
    geometryDetails: 'Circular tubular hoop with a symmetrical five-pointed star.',
    wearingPosition: 'earlobe',
    sizeScale: 'Petite, approximately 10 to 15 millimeters in diameter.',
    matchingRules: ['Small huggie', 'Five-pointed star', 'Earlobe scale'],
    rawDescription: 'Silver star huggie earring with a hinged closure.',
  },
} as any

const bowEarring = {
  type: 'earring',
  productAnalysis: {
    category: 'earrings',
    summary: 'Silver huggie hoop earrings with a crystal bow.',
    coreSubject: 'Small hoop earring featuring a faceted crystal bow motif.',
    connectionStructure: 'Hinged huggie hoop with snap closure and a bow fixed to the front.',
    geometryDetails: 'Circular hoop with a bow made of triangular and baguette stones.',
    wearingPosition: 'earlobe',
    sizeScale: 'Petite.',
    matchingRules: ['Small huggie', 'Crystal bow', 'Earlobe scale'],
    rawDescription: 'Silver bow huggie earring with a hinged closure.',
  },
} as any

const haloRing = {
  type: 'ring',
  productAnalysis: {
    category: 'rings',
    summary: 'White gold halo ring with a floral center cluster.',
    coreSubject: 'Finger ring with a complete round band and raised floral halo head.',
    connectionStructure: 'Continuous ring band with cathedral shoulders and prong-set center cluster.',
    geometryDetails: 'Closed circular shank, halo outline, six visible prongs, and a surrounding stone row.',
    wearingPosition: 'finger',
    sizeScale: 'Fine jewelry ring proportion relative to finger width.',
    matchingRules: ['Complete band', 'Halo outline', 'Six prongs', 'Finger scale'],
    rawDescription: 'White gold halo ring with a full shank and floral cluster head.',
  },
} as any


// Since 0596806d (11-27) image-to-video no longer puts AI product analysis into prompts (a refresh rule that never
// passed made every task wait for an analysis call). Structure rules come from the product type only, and the
// motif itself is protected through the product image ("from Image 2"), so analysis-derived motif rules must
// not appear even when an analysis is present.
for (const earring of [starEarring, bowEarring]) {
  const rules = buildLivePhotoCategorySpecificPromptRules(earring).join('\n')
  assert.match(rules, /EARRING STRUCTURE LOCK:/)
  assert.match(rules, /Preserve the exact front ornament motif and attachment from Image 2\. Do not substitute a different motif\./)
  assert.match(rules, /Keep the exact stone, charm, and dangling-element count from Image 2/)
  assert.doesNotMatch(rules, /star motif and point count|Preserve the exact bow motif|Treat the selected hoop or huggie/i)

  const negative = buildReferenceReplacementNegativePrompt({ product: earring })
  assert.match(negative, /wrong earring motif/i)
  assert.match(negative, /wrong charm or stone count/i)
  assert.doesNotMatch(negative, /wrong star point count|wrong bow shape/i)
}

const ringPrompt = buildLivePhotoCategorySpecificPromptRules(haloRing).join('\n')
assert.match(ringPrompt, /RING STRUCTURE LOCK:/i)
assert.match(ringPrompt, /complete ring silhouette/i)
assert.match(ringPrompt, /Do NOT replace the ring with only the top ornament/i)
assert.match(ringPrompt, /exact metal tone and material finish/i)

const ringNegativePrompt = buildReferenceReplacementNegativePrompt({ product: haloRing })
assert.match(ringNegativePrompt, /missing ring band/i)
assert.match(ringNegativePrompt, /ring head only/i)
assert.match(ringNegativePrompt, /wrong ring metal color/i)
assert.doesNotMatch(ringNegativePrompt, /missing halo stones/i)

console.log('live photo earring prompt DNA smoke test passed')
