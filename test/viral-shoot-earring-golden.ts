/** 耳环的提示词是盲比赢下来的，加别的品类时一个字都不能变：把各种输入的输出存成指纹来比 */
import { createHash } from 'node:crypto'
import type { ViralShot, ViralShotAction } from '../src/shared/viralShoot'

export function earringOutputs(shared: any, match: any) {
  const out: Record<string, string> = {}
  const put = (key: string, value: unknown) => void (out[key] = createHash('sha1').update(typeof value === 'string' ? value : JSON.stringify(value) ?? 'undefined').digest('hex').slice(0, 16))
  const actions: ViralShotAction[] = ['pair', 'rest', 'tray', 'puton', 'compare', 'touch', 'turn', 'worn']
  const card = { suitable: true, reason: '', summary: '', person: 'PERSON', room: 'ROOM', shots: [], captions: ['a'] }
  const long = 'Her right hand comes in from the left, the index finger flicks the earring twice and leaves.'
  put('system', shared.VIRAL_CARD_SYSTEM)
  put('photoNote', shared.VIRAL_PRODUCT_PHOTO_NOTE)
  put('handSize', shared.VIRAL_HAND_SIZE_PROMPT)
  put('fallback', shared.VIRAL_ACTION_FALLBACK)
  put('counted', shared.VIRAL_COUNTED_ACTIONS)
  put('card', shared.viralCardPrompt({ durationSec: 9.4, frameSecs: [1, 2, 3], cuts: [2.2], product: 'A-1. Gold hoop', language: 'Thai' }))
  put('card-empty', shared.viralCardPrompt({ durationSec: 9.4, frameSecs: [1], cuts: [], product: '' }))
  put('captions', shared.viralCaptionCheckPrompt({ captions: ['x'], product: 'A-1', design: 'hoop', language: 'Vietnamese' }))
  put('shot', shared.viralShotPrompt({ frameSecs: [1, 2], action: 'touch' }))
  for (const design of ['plain hoop', 'hoop with three crystals', '']) put(`design-${design}`, shared.viralDesignCheckPrompt(design))
  for (const action of actions) {
    const base: ViralShot = { id: 's1', startSec: 0, endSec: 3, frameSec: 1, action, setup: 1, framing: 'Close, hand from the left.', motion: '', faceVisible: false }
    const variants: Array<[string, Partial<ViralShot>, Record<string, unknown>]> = [
      ['plain', {}, { mm: 12, hasPose: true, hasMaster: false, productImages: 2 }],
      ['close', { closePct: 60, endSec: 6, motion: long }, { mm: 20, hasPose: true, hasMaster: true, productImages: 3, retryReason: 'too many stones' }],
      ['face', { closePct: 20, faceVisible: true }, { hasPose: false, hasMaster: true, productImages: 2 }],
      ['night', { closePct: 20 }, { mm: 12, hasPose: false, hasMaster: false, productImages: 1, light: 'phone flash, dark background' }],
    ]
    for (const [name, change, { light, ...input }] of variants) {
      const shot = { ...base, ...change }
      for (const design of ['plain hoop', 'hoop with three crystals']) {
        put(`image-${action}-${name}-${design}`, shared.viralImagePrompt({ shot, card: light ? { ...card, light } : card, design, ...input }))
        put(`video-${action}-${name}-${design}`, shared.viralVideoPrompt({ shot, design, light }))
      }
    }
    put(`shrink-${action}`, shared.viralShrinkPrompt(action, 20, 12))
    for (const hasMaster of [true, false]) put(`check-${action}-${hasMaster}`, shared.viralImageCheckPrompt({ shot: base, hasMaster }))
  }
  put('handCrop', shared.viralHandCrop([400, 400, 500, 520], 1000, 2000))
  put('count', shared.viralCountPrompt())
  put('verdict', shared.viralCountVerdict([2, 2, 1, 1], [0, 1, 2, 3]))
  put('verdict-more', shared.viralCountVerdict([2, 2, 2, 3], [0, 1, 2, 3]))
  put('final', shared.viralFinalCheckPrompt([0.1, 2], [{ id: 's1', from: 0, to: 2 }]))
  put('claim', shared.viralClaimPrompt('手不对'))
  put('normalize', shared.normalizeViralCard({ shots: [
    { startSec: 0, endSec: 5, action: 'puton', setup: 1, motion: long, framing: 'f', closePct: 60 },
    { startSec: 5, endSec: 9, action: 'worn', setup: 1, motion: 'The earring swings. It sparkles.', closePct: 60 },
    { startSec: 9, endSec: 12, action: 'touch', setup: 2, motion: 'm', faceVisible: true },
    { startSec: 12, endSec: 14, action: 'unknown', setup: 1, motion: 'm' },
  ] }, 20))
  put('match-system', match.MATCH_SYSTEM)
  put('match-1', match.matchInstruction(7, 1))
  put('match-2', match.matchInstruction(7, 2))
  return out
}
