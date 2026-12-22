import assert from 'node:assert/strict'
import { buildBrandCheckPrompt, buildBrandImagePrompt, BUILTIN_BRAND_TEMPLATES, parseBrandAnalysis } from '../src/shared/brandTemplates'
import { cleanSizeMm, parseSizeMm, productSizeRule, sizeKindOf } from '../src/shared/productSize'
import { buildTiktokListingImagePrompt } from '../src/shared/tiktokListingPrompts'

assert.equal(parseSizeMm('earring', 'Small huggie size, approx 10-15mm diameter.'), 13)
assert.equal(parseSizeMm('earring', 'Hoop outer height approximately 13-16 mm; total earring drop approximately 23-28 mm.'), 26)
assert.equal(parseSizeMm('earring', '总长 3.2厘米'), 32)
assert.equal(parseSizeMm('necklace', 'Pendant approximately 14-18 mm; approximately 40-45 cm overall'), 16, 'chain length is ignored')
assert.equal(parseSizeMm('earring', 'Small stud'), undefined)
assert.equal(cleanSizeMm('earring', 500), undefined)
assert.deepEqual(['earrings', 'ring', 'phone_case', 'necklace', 'wearable', 'hair_ring', '耳环', 'earphone'].map(sizeKindOf), ['earring', 'ring', 'other', 'necklace', 'other', 'other', 'earring', 'other'])
assert.match(productSizeRule({ kind: 'earring', place: 'worn', text: 'Small huggie size' }), /about 12 mm\..*19% of the ear height/)
assert.match(productSizeRule({ kind: 'earring', place: 'hand', mm: 12 }), /0\.8 finger widths/)
assert.match(productSizeRule({ kind: 'ring', place: 'worn' }), /right angle.*relative to the band/)
assert.doesNotMatch(productSizeRule({ kind: 'ring', place: 'alone' }), /RING FIT/)
assert.match(productSizeRule({ kind: 'ring', place: 'hand', mm: 12 }), /about 12 mm across/)
assert.equal(productSizeRule({ kind: 'other', place: 'any' }), '')

const template = BUILTIN_BRAND_TEMPLATES.find((entry) => entry.id === 'burgundy')!
const prompt = (shot: 'cover' | 'wear' | 'hold') => buildBrandImagePrompt({ shot, template, category: 'earring', subject: 'hoop with a suspended cross', sizeMm: 38, refCount: 1 })
assert.match(prompt('wear'), /38 mm.*61% of the ear height/)
assert.match(prompt('hold'), /2\.4 finger widths/)
assert.match(prompt('cover'), /close-up of a 38 mm object/)
const parsed = (sizeMm: unknown) => parseBrandAnalysis(JSON.stringify({ refs: [1], category: 'earring', subject: 's', name: 'Bông tai', sizeMm }), 1).sizeMm
assert.deepEqual([parsed({ value: 12, stated: false }), parsed(undefined), parsed({ value: 900 })], [12, undefined, undefined])
assert.match(buildBrandCheckPrompt(['wear'], { category: 'earring', sizeMm: 12 }), /about 12 mm/)
assert.match(buildTiktokListingImagePrompt({ category: 'earring', index: 2, anchorMode: 'source_plus_hero' }), /REAL SIZE/)
assert.doesNotMatch(buildTiktokListingImagePrompt({ category: 'earring', index: 0, anchorMode: 'source_only' }), /REAL SIZE/)
// 真实商品 A-125：抢眼但很小，不能当成 40 毫米的大耳环
assert.match(productSizeRule({ kind: 'earring', place: 'hand', text: 'Silver hoop earring with a bow. Small-to-medium statement earring; the hoop is thick rather than delicate.' }), /about 12 mm/)
assert.match(productSizeRule({ kind: 'earring', place: 'hand', text: 'Oversized hoop earring, thin wire' }), /about 40 mm/)
console.log('product-size ok')
