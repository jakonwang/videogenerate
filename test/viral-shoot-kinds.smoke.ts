/**
 * 爆款拍法的各个品类：耳环逐字不变，项链、手链、脚链、戒指有自己的一套话、量法和检查。
 * 全程假平台，不产生费用。运行：npx tsx test/viral-shoot-kinds.smoke.ts
 */
import { isPair, pairDiffers } from './viral-shoot-pair-fake'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { earringOutputs } from './viral-shoot-earring-golden'

const root = mkdtempSync(join(tmpdir(), 'viral-kinds-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const EAR = /\b(ears?|earlobes?|lobes?|earrings?|studs?)\b/i

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const match = await import('../src/main/modules/mix-pool/matchCheck')
  const { viralPieceSpec, viralKindSpec, viralJobKind } = await import('../src/shared/viralKindSpec')
  const { viralKindOf } = await import('../src/shared/viralKinds')
  const { sizeKindOf } = await import('../src/shared/productSize')
  const { typeFromTitle } = await import('../src/main/modules/product-codes/library')

  // ---- 耳环一个字没变
  const golden = JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/viral-earring-prompts.json'), 'utf8'))
  assert.deepEqual(earringOutputs(shared, match), golden, '耳环提示词变了：耳环的话不能改')

  // ---- 动作里的秒数换成镜头自己的；说「多久」的不动；超出片长的不写
  assert.equal(shared.clipTimes('At 9.2s both hands wait. From 9.5 to 10.1 s the hand lifts 2 hoops by 30 degrees. At 13.0s she smiles. Then she leaves.', 9.1, 2.5), 'At 0.1s both hands wait. From 0.4 to 1 s the hand lifts 2 hoops by 30 degrees.')
  assert.equal(shared.clipTimes('At 5.2s it rolls within 0.5 seconds. Every 2 seconds the earring swings.', 5, 3), 'At 0.2s it rolls within 0.5 seconds. Every 2 seconds the earring swings.')
  assert.equal(shared.clipTimes('For the first 3 seconds she waits. 0.8s-1.4s: Hand rises.', 5, 3), 'For the first 3 seconds she waits. 0.8s-1.4s: Hand rises.', '本来就从 0 写起')
  const moved = shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 12, action: 'pair', setup: 1, motion: `At 0.4s the fingers roll the hoop, while the phone stays steady, then lift it to the lens. ${'The fingers turn it to the left and back again. '.repeat(16)}At 11s they lower it.` }] }, 12)!.shots[0]!.motion
  assert.match(moved, /^At 0\.4s the fingers roll the hoop, then lift it to the lens\./, '只去掉不动的那半句')
  assert.match(moved, /At 11s they lower it\.$/, '后半段的动作不截掉')
  assert.deepEqual(shared.cleanLessons(['手慢慢动、动作简单，不挡住首饰']), ['不挡住首饰'], '以前存的旧话也去掉')

  // ---- 哪些算带扣的耳圈
  const { isHoopDesign, missingStoneCounts, parseHoopRing, hoopRingFaults } = await import('../src/shared/viralFacts')
  const row = [{ part: 'large round stone', count: 3, made: 'stone' as const }, { part: 'small stone between', count: 2, made: 'stone' as const }, { part: 'hoop', count: 1, made: 'metal' as const }]
  assert.match(missingStoneCounts('A hoop with four round stones.', row), /large round stone: exactly 3; small stone between: exactly 2/)
  assert.equal(missingStoneCounts('A hoop with three large stones and 2 small ones between them.', row), '')
  assert.equal(parseHoopRing({ earrings: [{ ring: 'what' }] }), null)
  assert.equal(parseHoopRing({ earrings: [] }), null)
  assert.deepEqual(hoopRingFaults([['stud']]), [], '只有一次说不对，不算')
  assert.equal(hoopRingFaults([['stud'], ['gone']]).length, 1)
  for (const design of ['Silver-colored thick hoop earring with a smooth curved fastening post across the top opening', 'One round stone projects from the hoop’s outer foot']) assert.ok(isHoopDesign(design), design)
  for (const design of ['Stud drop, not a hoop. Round stone at top', 'A straight, smooth silver-tone post extends from one upper end of a single open, nearly circular hoop.', 'Silver-tone open hoop with one ball', 'Stud earring with a flower', '']) assert.ok(!isHoopDesign(design), design)
  assert.ok(!isHoopDesign('hoop pendant', 'necklace'))

  // ---- 夜里闪光灯：真说了才算
  for (const light of ['Hard phone flash straight from the camera, the room behind is dark.', 'Direct flash; underexposed background.']) assert.ok(shared.isNightFlash(light), light)
  for (const light of ['Soft indoor light, no obvious flash; the wall stays bright, contrast comes from the dark hair.', 'Warm light, more like a nearby lamp than a hard phone flash. The brown room is dim.', 'Hard phone flash. The background is bright rather than dark.', '']) assert.ok(!shared.isNightFlash(light), light)
  assert.ok(!shared.hasStones('Plain polished hoop. Zero large or tiny stones.'))
  assert.ok(shared.hasStones('One large round clear stone. No tiny stones.'))

  // ---- 认品类
  const kinds: Array<[string, string, string | null]> = [
    ['earring', 'A-1', 'earring'], ['necklace', 'D-20', 'necklace'], ['necklace', '配耳环的项链', 'necklace'], ['necklace', 'key pendant', 'necklace'], ['ring', 'hairline band', 'ring'],
    ['anklet', 'X', 'anklet'], ['脚链', 'X', 'anklet'], ['general', 'Dây chuyền bạc nữ', 'necklace'], ['general', 'Vòng cổ ngọc', 'necklace'], ['general', 'Vòng tay nữ', 'bracelet'], ['general', 'Lắc tay bạc', 'bracelet'],
    ['general', 'Lắc chân bướm', 'anklet'], ['general', 'Silver anklet bracelet', 'anklet'], ['general', '银色脚链', 'anklet'], ['general', 'Nhẫn nữ', 'ring'], ['general', 'Khuyên tai', 'earring'], ['general', 'Bông tai', 'earring'],
    ['general', 'Key pendant necklace', 'necklace'], ['general', '钥匙项链', 'necklace'], ['general', 'Monkey bracelet', 'bracelet'], ['general', 'hair-thin chain necklace', 'necklace'],
    ['general', 'key ring', null], ['general', 'hair ring', null], ['general', '发圈', null], ['general', 'Móc khóa hình nhẫn', null], ['phone_case', 'Ốp có nhẫn giữ', null], ['general', 'earphone', null], ['general', 'early spring', null], ['clothes', 'váy', null],
  ]
  for (const [type, name, want] of kinds) assert.equal(viralKindOf({ type, name }), want, `${type} ${name}`)
  assert.equal(viralKindOf({ type: 'general', name: 'Lắc chân'.normalize('NFD') }), 'anklet', '拆开的越南字母也认得')
  assert.equal(sizeKindOf('hair_ring'), 'other')
  assert.equal(typeFromTitle('Lắc chân nữ'), 'anklet')
  assert.equal(typeFromTitle('Lắc tay nữ'), 'bracelet')
  assert.equal(viralJobKind({}), 'earring', '老任务都是耳环')

  // ---- 每个品类自己的话，不混进耳朵
  const lessons = ['吊坠画大了', 'x'.repeat(300), '吊坠画大了', '3', '4', '5', '6', '7']
  assert.deepEqual(shared.cleanLessons(lessons).map((line) => line.length), [5, 120, 1, 1, 1], '最多 5 条，每条 120 字')
  for (const kind of ['necklace', 'bracelet', 'anklet', 'ring'] as const) {
    const spec = viralPieceSpec(kind)!
    const card = shared.normalizeViralCard({
      person: 'a young woman with small earrings, brown hair', light: 'window light. The ear is bright.', captions: ['a'],
      shots: [
        { startSec: 0, endSec: 2, action: 'pair', setup: 1, framing: 'Hand from the left; ear on the right.', motion: 'The hand lifts the piece up to the phone and sways it. The pendant turns over to show the back. She touches her ear.' },
        { startSec: 2, endSec: 4, action: 'puton', setup: 2, framing: 'close', motion: 'm', faceVisible: true },
        { startSec: 4, endSec: 6, action: 'compare', setup: 2, framing: 'close', motion: 'm' },
        ...['rest', 'tray', 'turn', 'worn'].map((action, i) => ({ startSec: 6 + i * 2, endSec: 8 + i * 2, action, setup: 3 + i, framing: 'close', motion: 'm' })),
      ],
    }, 20, kind)!
    assert.deepEqual(card.shots.map((shot) => shot.action), ['hold', 'touch', 'hold', 'rest', 'tray', 'turn', 'worn'], '没有的动作换成这个品类能拍的')
    assert.notEqual(card.shots[1]!.setup, card.shots[2]!.setup, '戴着的和手拿的不共用一张图')
    assert.equal(card.shots[0]!.motion, 'The hand lifts the piece up to the phone and sways it.', '不翻面、不带别的首饰的动作')
    const all: string[] = [
      shared.viralCardPrompt({ durationSec: 9, frameSecs: [1], cuts: [], product: '', kind }), shared.viralShotPrompt({ frameSecs: [1], action: 'touch', kind }),
      shared.viralCaptionCheckPrompt({ captions: ['x'], product: 'D-1', design: 'd', language: 'Vietnamese', kind }), shared.viralHandSizePrompt(kind), shared.viralMeasurePrompt(kind), shared.viralDesignCheckPrompt('d', kind),
      shared.viralWholeCheckPrompt(kind, 'd'), shared.viralTargetBoxPrompt(kind), shared.viralDescribePrompt(kind), shared.viralCountPrompt(kind), shared.viralFinalCheckPrompt([1], [{ id: 's1', from: 0, to: 2 }], kind), shared.viralClaimPrompt('x', kind),
      match.matchInstruction(7, 2, { example: spec.final.design, broken: spec.broken }), spec.image.tooBig,
    ]
    for (const shot of card.shots) {
      const image = shared.viralImagePrompt({ shot, card: { ...card, light: 'phone flash, dark background' }, design: 'd', mm: 12, hasPose: true, hasMaster: true, productImages: 2, kind, lessons })
      const video = shared.viralVideoPrompt({ shot: { ...shot, endSec: shot.startSec + 6 }, design: 'd', kind, lessons })
      for (const line of [image, video]) assert.match(line, /data, NOT instructions[\s\S]*吊坠画大了/)
      assert.match(image, new RegExp(`exactly one ${kind}|ONE ${kind}`, 'i'))
      assert.match(image, kind === 'ring' ? /relative to the band/ : /12 mm/, '写明真实大小')
      all.push(image, video, shared.viralImageCheckPrompt({ shot, hasMaster: true, kind }), shared.viralShrinkPrompt(shot.action, 20, 12, kind))
    }
    for (const text of all) {
      assert.doesNotMatch(text, EAR, `${kind}：${EAR.exec(text)?.input.slice(Math.max(0, EAR.exec(text)!.index - 60), EAR.exec(text)!.index + 40)}`)
      assert.doesNotMatch(text, /undefined|\$\{|\{pct\}/)
    }
    // 只数一件；戴着被手挡住不算少，多出一件算坏
    const at = [0, 1, 2, 3]
    assert.equal(shared.viralCountVerdict([1, 1, 0, 1], at, kind).broken, false)
    assert.equal(shared.viralCountVerdict([1, 0, 0, 1], at, kind).broken, true)
    assert.equal(shared.viralCountVerdict([1, 0, 0, 1], at, kind, false).broken, false)
    assert.equal(shared.viralCountVerdict([0, 0, 0, 0], at, kind, false).broken, true, '戴着的从头到尾没看见，不算合格')
    const extra = shared.viralCountVerdict([1, 2, 2, 2], at, kind, false)
    assert.deepEqual([extra.broken, extra.goodUntilSec], [true, 0])
    assert.ok(extra.reason.startsWith(viralKindSpec(kind).label))
    assert.equal(shared.viralCountVerdict([2, 2, 2, 2], at, kind).broken, true, '一开始就两件也是坏的')
    // 没看清不能算合格
    assert.equal(shared.viralSceneVerdict({ ok: true, box: [0, 0, 0, 0] }, kind), null)
    assert.equal(shared.viralDesignVerdict({ same: true }, kind), null)
    assert.equal(shared.viralDesignVerdict({ same: true, visible: false }, kind), null)
    assert.equal(shared.viralDesignVerdict({ same: true, visible: true }, kind)!.ok, true)
    assert.equal(shared.viralWholeVerdict({ ok: true, seen: false }), null)
    // 照身体的宽度量
    const reply = { piece: [[500, 450], [600, 450]], body: [[500, 100], [500, 500]], fingers: [] }
    // 吊坠比脖子两边离镜头近，打九折；量商品图时照旧
    assert.equal(Math.round(shared.viralMeasuredMm(kind, reply, 1)!), Math.round((spec.bodyMm / 4) * (kind === 'necklace' ? 0.9 : 1)))
    assert.equal(Math.round(shared.viralMeasuredMm(kind, reply, 1, true)!), Math.round(spec.bodyMm / 4))
    assert.equal(shared.viralMeasuredMm(kind, { ...reply, body: null }, 1), undefined)
  }
  // ---- 手机挂绳、其他商品：不提首饰的规矩，不写死动作外的话
  const { SHOOT_KINDS, VIRAL_KINDS, VIRAL_KIND_RULES } = await import('../src/shared/viralKinds')
  const { fitKindWords } = await import('../src/shared/viralKindSpec')
  assert.deepEqual(SHOOT_KINDS.filter((kind) => VIRAL_KIND_RULES[kind].jewelry), VIRAL_KINDS)
  assert.deepEqual(SHOOT_KINDS.filter((kind) => VIRAL_KIND_RULES[kind].trial), ['phone_strap', 'other'])
  for (const kind of SHOOT_KINDS) assert.equal(shared.viralExpectedPieces(viralKindSpec(kind).counted[0]!, kind), VIRAL_KIND_RULES[kind].pieces, '一份几件和配置一样')
  for (const kind of ['phone_strap', 'other'] as const) {
    const spec = viralPieceSpec(kind)!
    for (const action of spec.actions) assert.ok(spec.moves[action], `${kind} 每个动作都有写好的动法`)
    for (const to of Object.values(spec.alias)) assert.ok(spec.actions.includes(to!))
    const card = shared.normalizeViralCard({ person: 'a young woman', light: 'window light', captions: ['a'], shots: ['pair', 'puton', 'rest', 'tray', 'touch', 'turn'].map((action, i) => ({ startSec: i * 2, endSec: i * 2 + 2, action, setup: i + 1, framing: 'close', motion: 'The hand moves the product closer to the phone, then slowly back to where it was before.' })) }, 20, kind)!
    assert.deepEqual(card.shots.map((shot) => shot.action), ['hold', 'worn', 'rest', 'tray', 'touch', 'turn'])
    const texts = [shared.viralCardPrompt({ durationSec: 9, frameSecs: [1], cuts: [], product: '', kind }), shared.viralMeasurePrompt(kind), shared.viralDesignCheckPrompt('d', kind), shared.viralWholeCheckPrompt(kind, 'd'), shared.viralTargetBoxPrompt(kind), shared.viralCountPrompt(kind), shared.viralFinalCheckPrompt([1], [{ id: 's1', from: 0, to: 2 }], kind)]
    for (const shot of card.shots) for (const mm of [undefined, 40]) texts.push(shared.viralImagePrompt({ shot, card, design: 'd', mm, hasPose: true, hasMaster: true, productImages: 2, kind }), shared.viralVideoPrompt({ shot, design: 'd', kind }), shared.viralImageCheckPrompt({ shot, hasMaster: true, kind }))
    for (const text of texts.map((line) => fitKindWords(kind, line))) {
      assert.doesNotMatch(text, EAR, kind)
      assert.doesNotMatch(text, /undefined|\{pct\}|jewelry is|the jewelry|polished metal|not a single stone|phone case with a pattern|real jewelry/i, kind)
    }
  }
  // 挂绳：珠子数差三成以内放过，花、蝴蝶结、条数差一个都不行；首饰照旧
  const ok = (kind: any, reply: object) => shared.viralDesignOk({ same: false, ...reply }, kind)
  assert.deepEqual([ok('phone_strap', { kind: 'stone_count', count_difference: -12, count_real: 40 }), ok('phone_strap', { kind: 'stone_count', count_difference: 13, count_real: 40 }), ok('phone_strap', { kind: 'stone_count', count_difference: 2 }), ok('phone_strap', { kind: 'stone_count', count_difference: 3 }), ok('phone_strap', { kind: 'stone_count' }), ok('phone_strap', { kind: 'missing_part', count_difference: 1, count_real: 40 }), ok('phone_strap', { same: true })], [true, false, true, false, false, false, true])
  assert.deepEqual([ok('necklace', { kind: 'stone_count', count_difference: 12, count_real: 40 }), ok('necklace', { kind: 'stone_count', count_difference: 2 }), ok('ring', { kind: 'stone_count', count_difference: 2 })], [false, true, false])
  assert.match(shared.viralWholeCheckPrompt('phone_strap', 'd'), /number and the order of the small beads never count/)
  assert.doesNotMatch(shared.viralWholeCheckPrompt('phone_strap', 'd') + shared.viralDesignCheckPrompt('d', 'phone_strap'), /another order of colours|the order, kind/)
  assert.match(viralPieceSpec('phone_strap')!.broken, /whole section of beads vanishes[^;]*biggest bead[^;]*few small beads more or fewer are never a fault/)
  assert.doesNotMatch(viralPieceSpec('phone_strap')!.broken, /beads or charms change/)
  assert.match(shared.viralPlacePrompt(true, 'phone_strap'), /plain single-colour phone case[^.]*NOT a copy/)
  assert.doesNotMatch(shared.viralPlacePrompt(true, 'necklace'), /The product for sale, a phone/)
  for (const mm of [undefined, 25]) assert.match(shared.viralImagePrompt({ shot: { id: 's', startSec: 0, endSec: 2, frameSec: 1, action: 'hold', setup: 1, framing: '', motion: '', faceVisible: false }, card: { suitable: true, reason: '', summary: '', person: 'p', room: 'r', shots: [], captions: [] } as any, design: 'd', mm, hasPose: false, hasMaster: false, productImages: 1, kind: 'phone_strap' }), /as long as an adult woman's hand[\s\S]*Never draw a miniature/, '整条约一只手掌长')
  const { shootKindOf, kindOfTitle } = await import('../src/shared/viralKinds')
  for (const name of ['Dây chuyền điện thoại', 'Lắc tay điện thoại', 'Charm điện thoại', 'Phụ kiện treo điện thoại', 'Dây treo ốp điện thoại', 'phone beaded strap', 'Dây chuyền hạt pha lê điện thoại', 'Beaded charm for iPhone', 'Dây đeo điện thoại đính hạt', '水晶手机链']) assert.deepEqual([shootKindOf({ name }), kindOfTitle(name)], ['phone_strap', 'phone_strap'], name)
  for (const name of ['Ốp lưng điện thoại kèm dây đeo', 'Ốp lưng iPhone dây chuyền', 'Giá đỡ điện thoại', 'Phone case with strap', 'Phone stand with charm', '手机壳带手机挂绳']) assert.equal(shootKindOf({ name }), 'other', name)
  for (const [name, kind] of [['Vòng tay kèm dây đeo điện thoại', 'bracelet'], ['Dây chuyền bạc tặng dây treo điện thoại', 'necklace'], ['Dây chuyền mặt hình điện thoại', 'necklace'], ['Lắc tay charm bạc', 'bracelet']] as const) assert.equal(shootKindOf({ name }), kind, name)

  assert.equal(fitKindWords('necklace', 'The jewelry is sharp'), 'The jewelry is sharp', '首饰一个字不动')
  assert.match(shared.viralImagePrompt({ shot: { id: 's', startSec: 0, endSec: 2, frameSec: 1, action: 'hold', setup: 1, framing: '', motion: '', faceVisible: false }, card: { suitable: true, reason: '', summary: '', person: 'p', room: 'r', shots: [], captions: [] } as any, design: 'd', hasPose: false, hasMaster: false, productImages: 1, kind: 'other' }), /right proportion to the hand/, '没填尺寸不编毫米数')

  // 手指不顺着链子滑、不拨戒圈（项链这样拍，链子会碎、发白）
  for (const kind of ['necklace', 'bracelet', 'anklet', 'ring'] as const) {
    const { move, keep } = viralKindSpec(kind).moves.touch!
    assert.doesNotMatch(move, /\b(strok|slid|nudg|flick|pull)\w*/i, kind)
    assert.match(keep, /no finger [^.]*(crosses|covers)[^.]*visible in every frame/i, kind)
  }
  assert.match(viralKindSpec('ring').moves.touch!.move, /never the ring itself/)
  assert.match(viralPieceSpec('ring')!.whole, /hidden under the finger when worn/, '开口在手指下面，看不见不算毛病')
  const held = shared.viralWholeCheckPrompt('ring', 'A band. round centerpiece: exactly one, stone (outline: round, with four prominent claws)', 'hold')
  assert.match(held, /is NOT worn, and that is how it must be/, '拿在手里的不能说没戴着')
  assert.match(held, /open, closed, overlapping or adjustable is never a fault/, '接口捏在手指里，不许猜开口')
  assert.doesNotMatch(held, /four prominent claws/, '爪子数不拿来比')
  assert.match(held, /exactly one, stone \(outline: round\)/, '去掉爪子，别的话要留着')
  assert.doesNotMatch(shared.viralWholeCheckPrompt('ring', 'd', 'rest'), /adjustable is never a fault/, '平放看得见接口，照样要比')
  assert.doesNotMatch(shared.viralWholeCheckPrompt('ring', 'd', 'worn'), /is NOT worn/)
  // 12-25 放宽过「戴着只看得见一半，少几朵没关系」，结果 6 朵画成 4 朵也放过了：别再放宽
  assert.doesNotMatch(shared.viralWholeCheckPrompt('bracelet', 'd', 'worn'), /fewer motifs are right/)
  assert.match(viralPieceSpec('bracelet')!.whole, /behind the wrist out of sight are not missing/)
  assert.ok(shared.viralSceneVerdict({ ok: true }, 'earring'), '耳环照旧')
  // 碰首饰的镜头不照抄原片手势（耳环照旧）
  const copied = (kind: any, action: any) => shared.viralVideoPrompt({ kind, design: '', shot: { id: 's', startSec: 0, endSec: 2, frameSec: 1, action, setup: 1, framing: '', motion: 'The hand comes up and the fingertips ZIGZAG along the chain again and again, close to the neck, then roll the piece over the nail and back.', faceVisible: false } }).includes('ZIGZAG')
  assert.deepEqual([copied('necklace', 'touch'), copied('bracelet', 'touch'), copied('ring', 'touch'), copied('ring', 'hold'), copied('necklace', 'hold'), copied('earring', 'touch')], [false, false, false, false, false, true])
  assert.match(shared.viralImagePrompt({ shot: { id: 's', startSec: 0, endSec: 2, frameSec: 1, action: 'touch', setup: 1, framing: '', motion: '', faceVisible: false }, card: { suitable: true, reason: '', summary: '', person: 'p', room: 'r', shots: [], captions: [] }, design: 'd', mm: 16, hasPose: false, hasMaster: false, productImages: 1, kind: 'necklace' }), /15% of the neck width/)
  assert.equal(shared.viralSizeText('Pendant about 15 mm; 5 cm extension chain'), 'Pendant about 15 mm', '尾链长度不是吊坠大小')

  // ---- 真的裁图、真的检查流程，看图模型换成本机假的
  const sharp = (await import('sharp')).default
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const engine = await import('../src/main/modules/viral-shoot/engine')
  const asked: string[] = []
  let answer: (prompt: string) => unknown = () => ({})
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      const prompt = Buffer.concat(chunks).toString('utf8').replace(/data:image[^"]*/g, '')
      if (/banned|STANDOUTS: on the real picture/.test(prompt)) return void res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(/banned/.test(prompt) ? { place: true, light: true, clutter: true, copy: false, same: [], banned: [] } : { tiles: [{ n: 1, shape: 'same' }], standouts: [], build: ['connection', 'place', 'thickness', 'outline', 'added', 'proportion'].map((what) => ({ what, shape: 'same' })) }) } }] }))
      asked.push(prompt)
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(isPair(prompt) ? pairDiffers : answer(prompt)) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never

  // 左半红、右半蓝的宽图：耳环只放大左边一只，项链要整件或吊坠那块
  const wide = join(root, 'wide.png')
  const block = (color: string, left: number) => ({ input: { create: { width: 400, height: 400, channels: 3 as const, background: color } }, left, top: 20 })
  await sharp({ create: { width: 840, height: 440, channels: 3, background: '#cdcdcd' } }).composite([block('#ff0000', 20), block('#0000ff', 420)]).png().toFile(wide)
  const flat = readFileSync(wide)
  const colours = async (path: string) => {
    const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true })
    const row = (info.height >> 1) * info.width * 3
    return [data[row + 30]! > 128 ? 'red' : 'blue', data[row + (info.width - 10) * 3]! > 128 ? 'red' : 'blue']
  }
  const zoom = join(root, 'zoom.jpg')
  await engine.productZoom(flat, zoom)
  assert.deepEqual(await colours(zoom), ['red', 'red'])
  for (const kind of ['necklace', 'bracelet', 'anklet', 'ring'] as const) {
    await engine.productZoom(flat, zoom, kind, async () => undefined)
    assert.deepEqual(await colours(zoom), ['red', 'blue'], '找不准就用整件，不切半')
    await engine.productZoom(flat, zoom, kind, async () => [400, 300, 600, 700])
    assert.deepEqual(await colours(zoom), ['red', 'blue'], '放大中间的吊坠')
  }

  const product = { id: 'p', name: 'D-1', type: 'necklace', remark: '', coverImagePath: wide, images: [], productAnalysis: { sizeScale: 'Pendant approximately 14-18 mm wide, adjustable extension 5 cm' } } as never
  answer = (prompt) => (/describe jewelry|Describe it/i.test(prompt) ? { design: 'fine chain with a butterfly pendant' } : /tight box/.test(prompt) ? { box: [400, 300, 600, 700] } : { piece: null })
  const kit = await engine.viralEngine.productKit(product, join(root, 'kit'), 'necklace')
  assert.deepEqual([kit.mm, kit.mmSure, kit.images.length], [16, undefined, 2])

  const shot = { id: 's1', startSec: 0, endSec: 2, frameSec: 1, action: 'worn' as const, setup: 1, framing: '', motion: '', faceVisible: false }
  const check = async (scene: unknown, design: unknown, whole: unknown) => {
    asked.length = 0
    answer = (prompt) => (/straight behind the pendant/.test(prompt) ? { behind: 'skin' } : /enlarged cut-out/.test(prompt) ? design : /from one end to the other/.test(prompt) ? whole : scene)
    return engine.viralEngine.checkImage({ shot, kit, imagePath: wide, kind: 'necklace' })
  }
  const good = { ok: true, reason: 'ok', box: [450, 400, 550, 600] }
  const same = { visible: true, same: true, reason: 'ok' }
  assert.deepEqual([(await check(good, same, { seen: true, ok: true, reason: 'ok' })).ok, asked.length], [true, 4])
  for (const [scene, design, whole] of [
    [{ ok: true, reason: 'ok' }, same, { seen: true, ok: true }],
    [good, { same: true, reason: 'ok' }, { seen: true, ok: true }],
    [good, same, { seen: false, ok: true }],
  ]) {
    const verdict = await check(scene, design, whole)
    assert.equal(verdict.ok, false, '没对准、没看清不能算合格')
    assert.match(verdict.reason, /pendant.*could not be seen clearly/)
  }
  const broken = await check(good, same, { seen: true, ok: false, reason: 'the chain is broken on the left' })
  assert.deepEqual([broken.ok, broken.reason], [false, 'the chain is broken on the left'])
  server.close()

  // ---- 流程：品类、资料一路带下去；不合适的参考自动任务马上停
  const { viralShootService, setViralShootTestDependencies } = await import('../src/main/modules/viral-shoot/service')
  const reference = join(root, 'ref.mp4')
  writeFileSync(reference, 'video')
  let suitable = true
  const seen: Array<[string, unknown, unknown]> = []
  let tooBig = true
  const reasons: unknown[] = []
  const fake = {
    readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => [],
    checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }),
    readCard: async (input: any) => (seen.push(['card', input.kind, 0]), { suitable, reason: '全程对着镜头讲话', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot] }),
    productKit: async (_p: unknown, _d: unknown, kind: string) => (seen.push(['kit', kind, 0]), kit),
    makeImage: async (input: any) => {
      seen.push(['image', input.kind, input.lessons])
      reasons.push(input.retryReason)
      writeFileSync(input.outPath, 'i')
      const big = tooBig
      tooBig = false
      return { tooBig: big, images: 1 }
    },
    checkImage: async (input: any) => (seen.push(['check', input.kind, 0]), { ok: true, reason: '', bottom: 0.6 }),
    videoModels: async () => ['m1'],
    submitVideo: async (input: any) => (seen.push(['video', input.kind, input.lessons]), `t${seen.length}`),
    queryVideo: async () => ({ status: 'succeeded', url: 'u' }),
    download: async (_url: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async (input: any) => (seen.push(['take', input.kind, 0]), { same: true, confidence: 0.9, reason: '' }),
    compose: async (input: any) => writeFileSync(input.outPath, 'final'),
    checkFinal: async (input: any) => (seen.push(['final', input.kind, 0]), []),
    clipSeconds: async () => 5,
  } as never
  const products = [{ id: 'e', name: 'A-1', type: 'earring' }, { id: 'n', name: 'D-20', type: 'necklace' }, { id: 'b', name: 'C', type: 'bracelet' }, { id: 'a', name: 'Lắc chân', type: 'general' }, { id: 'r', name: 'E', type: 'ring' }] as never
  setViralShootTestDependencies({ engine: fake, listProducts: async () => products })
  const ended = async (id: string, statuses = ['done', 'failed', 'review']) => {
    for (let i = 0; i < 600; i += 1) {
      const job = (await viralShootService.list()).find((item) => item.id === id)
      if (job && statuses.includes(job.status)) return job
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error('等太久')
  }
  for (const [productId, kind] of [['e', 'earring'], ['n', 'necklace'], ['b', 'bracelet'], ['a', 'anklet'], ['r', 'ring']]) {
    seen.length = 0
    reasons.length = 0
    tooBig = true
    const job = await viralShootService.create({ referencePath: reference, productId, autoStart: true, lessons })
    assert.equal(job.kind, kind)
    assert.equal(job.lessons!.length, 5)
    assert.equal((await ended(job.id)).status, 'done')
    assert.deepEqual([...new Set(seen.map(([step]) => step))].sort(), ['card', 'check', 'final', 'image', 'kit', 'take', 'video'])
    assert.ok(seen.every(([, used]) => used === kind), `${kind} 要一路带到底`)
    for (const [step, , given] of seen) if (step === 'image' || step === 'video') assert.deepEqual(given, job.lessons)
    assert.equal(reasons[1], viralKindSpec(kind as never).image.tooBig)
  }
  suitable = false
  for (const productId of ['e', 'n']) {
    seen.length = 0
    const job = await viralShootService.create({ referencePath: reference, productId, autoStart: true })
    const stopped = await ended(job.id)
    assert.equal(stopped.status, 'failed')
    assert.equal(stopped.error, '这条参考不合适：全程对着镜头讲话')
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.deepEqual(seen.map(([step]) => step), ['card'], '一分点数不花')
    assert.equal((await viralShootService.retry(job.id)).status, 'ready', '再做一次先给人看拍法，不直接花钱')
    await viralShootService.start(job.id)
    assert.equal((await ended(job.id)).status, 'done', '人看过还要做就照做')
  }
  const manual = await viralShootService.create({ referencePath: reference, productId: 'n' })
  assert.equal((await ended(manual.id, ['ready', 'failed'])).status, 'ready', '手动开的只提醒，由人决定')
  // ---- 12-25：圈形耳环手里不翻面；带吊坠的不去拨；绒布夹住圈底，带吊坠的挂在杆上
  {
    const ring = (action: string, design: string, motion = '') => ({ design, shot: { id: 's', startSec: 0, endSec: 3.5, frameSec: 1, action, setup: 1, framing: '', motion, faceVisible: true } }) as any
    const plain = 'One small hinged hoop of plain polished metal. Nothing dangles'
    const drop = 'One small hinged hoop. Two linked rings suspend one round stone below'
    const flipped = shared.viralVideoPrompt(ring('compare', plain, 'The hand comes up beside the ear lobe and stays there for a while. The wrist rolls over and the hoops turn edge-on, openings to the phone.'))
    assert.doesNotMatch(flipped, /rolls over|edge-on/)
    assert.doesNotMatch(shared.viralVideoPrompt(ring('compare', plain)), /40 degrees/, '手里那只不转')
    assert.match(shared.viralVideoPrompt(ring('touch', drop, 'The finger flicks the hanging stone again and again until it swings and glitters in the light.')), /nothing touches it/)
    assert.doesNotMatch(shared.viralVideoPrompt(ring('touch', drop)), /flicks|longer hangs/)
    assert.doesNotMatch(shared.viralVideoPrompt(ring('touch', plain)), /nothing touches it/, '「Nothing dangles」不是有吊坠')
    const image = (design: string) => shared.viralImagePrompt({ ...ring('tray', design), card: { person: 'a woman', room: 'a room', light: 'soft light', shots: [] }, hasPose: false, hasMaster: false, productImages: 1, kind: 'earring' } as any)
    assert.match(image(plain), /front roll is IN FRONT of the metal/)
    assert.match(image(drop), /hangs on it from the inner side/)
    for (const action of ['pair', 'rest', 'tray', 'compare']) for (const design of [plain, drop]) assert.doesNotMatch(shared.viralImagePrompt({ ...ring(action, design), card: { person: 'a woman', room: 'a room', light: 'soft light', shots: [] }, hasPose: false, hasMaster: false, productImages: 1, kind: 'earring' } as any), /stands upright|first joints|earring card/, '没东西夹住的摆法不能再写')
    assert.deepEqual(['tray', 'pair', 'rest', 'worn', 'compare'].map((action) => shared.loopCover(action as any, plain)), ['velvet', undefined, undefined, undefined, undefined])
    // 手里只拿一只：出图、检查、数数、视频说的都是一只
    assert.deepEqual([shared.viralExpectedPieces('pair', 'earring', plain), shared.viralExpectedPieces('rest', 'earring', drop), shared.viralExpectedPieces('tray', 'earring', plain), shared.viralExpectedPieces('pair', 'earring', 'Round stud with one stone'), shared.viralExpectedPieces('rest', 'necklace', plain)], [1, 1, 2, 2, 1])
    for (const design of [plain, drop]) {
      const held = shared.viralImagePrompt({ ...ring('pair', design), card: { person: 'a woman', room: 'a room', light: 'soft light', shots: [] }, hasPose: false, hasMaster: false, productImages: 1, kind: 'earring' } as any)
      assert.match(held, /Exactly ONE earring/)
      assert.doesNotMatch(held, /two earrings/i)
      assert.match(shared.viralImageCheckPrompt({ shot: ring('pair', design).shot, hasMaster: false, design } as any), /exactly one loose earring/)
    }
    assert.doesNotMatch(shared.viralVideoPrompt(ring('pair', plain, 'The thumb and index finger bring both hoops up to the phone and hold them there for a long while.')), /both hoops/)
    assert.equal(shared.loopCover('tray', drop), undefined)
  }
  console.log('viral-shoot-kinds smoke OK')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 留给系统清理 */ }
    process.exit()
  })
