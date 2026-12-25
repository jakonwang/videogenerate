/**
 * 爆款拍法：每个品类一张表。动作、戴在哪、怎么量大小、检查什么都在这里，viralShoot.ts 只负责拼。
 * 耳环那张是盲比赢下来的原话，不能随手改（12-23 按打回原因加过几句，见 git 和指纹测试；test/viral-shoot-kinds.smoke.ts 逐字比）。
 */
import { productSizeRule } from './productSize'
import type { ViralShotAction } from './viralShoot'
import { VIRAL_KIND_RULES, type ViralKind } from './viralKinds'

/** 只拍到脖子、手腕的近景里没有肩膀，却常被说成露肩（D-15，12-25） */
const SHOULDER_SEEN = 'the rounded top of the shoulder or the upper arm itself is in the picture and has no cloth on it, a picture that ends before the shoulder shows none, so never guess one'

type Move = { move: string; keep: string }

export type ViralKindSpec = {
  /** 给用户看的叫法和量词 */
  label: string
  unit: string
  /** 商品没写名字时，和提示词里怎么称呼 */
  product: string
  noun: string
  /** 商品上最要紧、要放大比的那一块 */
  target: string
  /** 装饰装在什么上面，比粗细、比位置时用；没写就叫「主体」 */
  carrier?: string
  actions: ViralShotAction[]
  /** 看图模型写了这个品类没有的动作时换成哪个 */
  alias: Partial<Record<ViralShotAction, ViralShotAction>>
  /** 没戴在身上的几种：一件都不能多、不能少 */
  counted: ViralShotAction[]
  /** 怎么都画不合格时换哪种 */
  fallback: Partial<Record<ViralShotAction, ViralShotAction>>
  /** 视频把款式拍变了，换成哪种更稳的动作，靠前的先用；没写的照旧原样补拍。按 12-24 的 295 条记录定的，别的品类还没有数据 */
  calm?: Partial<Record<ViralShotAction, ViralShotAction[]>>
  /** 整条拍法卡、单个镜头两次看原片时的说法 */
  card: { changes: string; suitable: string; closePct: string; action: string; body: string }
  shot: { moves: string; action: string; framing: string; closePct: string }
  image: {
    body: string
    neverCopy: string
    clothes: string
    look: string
    small: string
    sizeWorn: (mm: number) => string
    sizeLoose: (mm: number) => string
    /** 拍多近；pct 是原片量出来的，没量到是 0 */
    close: (worn: boolean, pct: number, faceVisible: boolean) => string
    placement: (action: ViralShotAction) => string
    relative: string
    tooBig: string
  }
  /** 戴着的时候照哪里量：这一段身体有多宽 */
  bodyMm: number
  check: { expected: Partial<Record<ViralShotAction, string>>; worn: string }
  moves: Partial<Record<ViralShotAction, Move>> & { worn: Move }
  video: { close: string; longTouch: string; moving: string; relative: string }
  final: { design: string; normal: string }
  hidden: string
}

/** 摆放要合物理：12-25 每种摆法都盲看过，悬空还是圆圈、尾链飘着、没夹住却立着的都不合格 */
const GRAVITY = 'Real gravity: the metal is soft or heavy, it lies, hangs or is gripped exactly as real metal would; nothing floats or stands on an edge by itself.'
/** 链子上的小件最容易漏 */
const CHAIN_PARTS = 'Every small part that sits on the chain in the product photos is there, wherever that piece of chain is visible.'

const EARRING: ViralKindSpec = {
  label: '耳环',
  unit: '只',
  product: 'a pair of earrings',
  noun: 'earrings',
  target: 'earring',
  carrier: 'hoop, post or wire',
  actions: ['pair', 'rest', 'tray', 'puton', 'compare', 'touch', 'turn', 'worn'],
  alias: {},
  counted: ['pair', 'rest', 'tray', 'compare'],
  fallback: { tray: 'rest', rest: 'pair', pair: 'rest', compare: 'touch' },
  // 戴着的先换成「耳边比一只」，还看得到戴上的样子
  calm: { worn: ['compare', 'pair', 'turn', 'tray'], puton: ['compare', 'pair', 'turn', 'tray'], touch: ['compare', 'pair', 'turn', 'tray'], rest: ['pair', 'compare', 'tray', 'turn'] },
  card: {
    changes: 'ear with one hand / ear with a second earring held beside it / earrings lying on fingers / earrings pinched between fingers / the other side of the head',
    suitable: 'suitable: false when the video depends on someone speaking to camera, a celebrity, a story, or when our earrings cannot do the same action.',
    closePct: 'closePct: how much of the picture HEIGHT the whole ear takes in this shot, in percent (for shots without an ear: the visible fingers that hold the jewelry). Measure it on the frame; ignore black bars.',
    action: 'action: pair = fingers hold the earring(s) up to the phone; rest = earrings lie on fingers or palm; tray = earrings lie on a tray, box, display card or cloth; puton = putting on or fastening the earring; compare = one earring worn, the second one held between fingers beside the ear (two earrings worn in the same ear are NOT compare); touch = finger touches the ear or hair near the worn earring; turn = head turns to show the worn earring; worn = worn earring, other movement.',
    body: 'ear',
  },
  shot: {
    moves: 'did the ear, head or hair move',
    action: 'action: pair = fingers hold the loose earring(s) up; rest = loose earrings lie on fingers or palm; tray = they lie on a tray, box, card or cloth; puton = putting on or fastening; compare = one earring worn and another one pinched between fingers beside the ear (two earrings both worn in the same ear with an empty hand are NOT compare, that is touch or worn); touch = a finger touches, flicks or strokes the ear or hanging earring; turn = the head turns; worn = worn earring, only head or phone moves.',
    framing: 'which side of the head',
    closePct: 'the whole ear takes (without an ear: the fingers that hold the jewelry)',
  },
  image: {
    body: 'ear',
    neverCopy: 'rings or earring design',
    clothes: 'Clothes, where visible, cover the shoulders. She wears no necklace, no choker and no finger ring.',
    look: 'visible pores and fine peach fuzz on ear and cheek, uneven skin tone, slightly red ear, a few messy flyaway hairs',
    small: 'The earrings are small and delicate.',
    sizeWorn: (mm) => `REAL SIZE: one earring is only ${mm} mm from top to bottom while the ear is 62 mm tall, about ${Math.round((mm / 62) * 100)}% of the ear height.`,
    sizeLoose: (mm) => `REAL SIZE (most important): one earring is only ${mm} mm long while the finger beside it is 16 mm wide, so its full length is ${Math.round((mm / 16) * 100)}% of the WIDTH of that finger${mm < 16 ? ': shorter than the finger is wide, about as long as a small fingernail' : ''}. A viewer must first notice how small and delicate it is.`,
    // 看图模型常把耳朵估大：再近耳环就看不全了
    close: (worn, closePct, faceVisible) => {
      const pct = Math.min(55, closePct)
      if (!pct) return ''
      if (!worn) return `The fingers with the jewelry fill about ${Math.max(45, pct)}% of the picture height. No face, no chest.`
      return faceVisible && pct < 30 ? `The ear takes about ${pct}% of the picture height.` : `The whole ear is about ${Math.max(30, pct)}% of the picture height, so ear, lobe and earring dominate the picture and only part of the cheek, hair and neck fits in. No shoulders, no chest, no whole face.`
    },
    placement: (action) => {
      switch (action) {
        case 'pair': return 'The pair is held up by the fingertips, side by side, decorated fronts facing the camera, fully visible. Exactly two earrings.'
        case 'rest': return 'The pair lies on the first joints of the index and middle finger, side by side, fronts facing the camera. Exactly two earrings.'
        case 'tray': return `The pair is in a small open velvet jewelry box that one hand holds. The post or wire of each earring is pushed down into the slit between two thick velvet rolls and cannot be seen; the decorated front leans on the velvet of the front roll, facing the camera, and anything that dangles hangs down in front of that roll. Nobody wears an earring in this picture and nobody holds one between fingers. A thin dark shadow is where the metal touches the velvet. ${GRAVITY} Exactly two earrings.`
        case 'compare': return 'She wears one earring in the ear lobe; thumb and index finger pinch the second earring of the pair just beside and below the lobe. Both have exactly the same size. Exactly two earrings.'
        default: return 'She wears ONE earring in the ear lobe, front facing the camera, the whole ear uncovered and in sharp focus. The fingertips of one hand are in the picture two or three centimetres below or beside the lobe, about to touch it; no finger touches or covers the earring yet, even if the reference shows that. No other earring or piercing.'
      }
    },
    relative: 'the ear or fingers',
    tooBig: 'the earrings are drawn too big, make them clearly smaller',
  },
  bodyMm: 62,
  check: {
    expected: {
      pair: 'exactly two loose earrings held by fingers',
      rest: 'exactly two loose earrings lying on or held by one hand',
      tray: 'exactly two loose earrings lying on, stuck in or hanging on something, not held between fingers',
      compare: 'one earring in the ear lobe and one held by fingers',
    },
    worn: 'exactly one earring, worn in the ear lobe, none in the fingers',
  },
  /** 守住「不变款」的底线；怎么动照原片写的来，原片没写清才用这里的动作 */
  moves: {
    pair: { move: 'The fingers roll and twist the pair left and right by about 40 degrees, two or three times, and bring it closer to the phone, so front and side show in turn.', keep: 'The earrings stay pinched in the same fingertips.' },
    rest: { move: 'The hand tilts left and right by about 30 degrees and comes closer to the phone, then back, the free fingers move naturally.', keep: 'The earrings lie on the skin at the same places and do not slide, turn over or multiply.' },
    tray: { move: 'The hand tilts and turns the box by about 30 degrees and brings it closer to the phone, then back.', keep: 'The earrings lie at the same places and do not slide, turn over or multiply.' },
    // 从已经戴好的画面开始拍，成片时倒着放 → 看起来是刚戴好、手放开，款式不会变
    puton: { move: 'In the first second the hand rises to the ear lobe. Thumb and index finger close around the earring, one finger in front of it and one behind the lobe, like someone fastening a small earring, press and wiggle it.', keep: 'The earring stays in the lobe.' },
    compare: { move: 'The hand holds the second earring beside the lobe, twists it left and right by about 40 degrees, and moves it up to the lobe and back twice.', keep: 'The worn earring stays in the lobe, the second one stays pinched in the same fingertips. Exactly two earrings in every frame.' },
    touch: { move: 'The index finger comes up, flicks the lobe from below twice so the ear lobe and earring bounce and swing, then strokes along the edge of the ear; she tilts her head a little toward the phone.', keep: 'The finger never covers the earring for longer than a moment.' },
    turn: { move: 'She turns her head away by about 30 degrees and back, twice, tucks her hair behind the ear with her fingertips, and the hair swings.', keep: 'The earring moves together with the ear lobe and stays visible.' },
    worn: { move: 'She tilts her head by about 10 degrees and back, again and again, the phone sways and comes closer to the ear, the earring swings.', keep: 'The earring moves together with the ear lobe and stays visible.' },
  },
  video: {
    close: 'The phone stays this close from the first to the last frame and never backs away: the ear is always at least as big as in the photo. The head stays in side view and moves only a little; eyes, nose and mouth never come into the picture. No strand of hair falls across the cheek or the earring.',
    longTouch: 'the hanging earring or the lobe',
    moving: 'ear, hand or phone',
    relative: 'the ear or fingers',
  },
  final: {
    design: 'the earring clearly turns into another earring during the video',
    normal: 'parts of the earring hidden behind the lobe, a finger or the motif itself, one earring worn while the other is held, both ears never shown together',
  },
  hidden: 'the lobe or a finger',
}

/* ------------------------------------------------------------------ 项链、手链、脚链、戒指 */

/** 耳环以外的品类才有的检查 */
export type ViralPieceSpec = ViralKindSpec & {
  /** 画面检查里额外算不合格的（穿着、入镜范围） */
  modest: string
  /** 放大比款式时逐条看什么 */
  design: string
  /** 整件再看一遍：链子、扣头、戒圈 */
  whole: string
  /** 量大小：量哪一段，身体哪里做尺子 */
  measure: { piece: string; body: string }
  /** 出视频那一步比对原图时，什么样算画面坏了 */
  broken: string
  /** 数个数时怎么算一件 */
  one: string
  /** 看商品图写款式时要写清的 */
  describe: string
}

const FINGER_MM = 16
const percent = (mm: number, of: number) => Math.round((mm / of) * 100)
const looseSize = (target: string) => (mm: number) =>
  `REAL SIZE (most important): ${target} is only ${mm} mm at its longest while the finger beside it is ${FINGER_MM} mm wide, so it is ${percent(mm, FINGER_MM)}% of the WIDTH of that finger${mm < FINGER_MM ? ': smaller than the finger is wide, about as big as a small fingernail' : ''}. A viewer must first notice how small and delicate it is.`

type Words = {
  label: string; unit: string; noun: string; target: string
  /** 戴着的地方 / 画面里占高度的那一块 / 展示时怎么动 */
  body: string; area: string; turns: string
  avoid: string
}

/** 四个品类说法一样、只换名词的部分 */
function common(w: Words) {
  const loose = `${w.noun} held up by a hand / ${w.noun} lying in a palm / ${w.noun} on a tray or cloth`
  const actions = `hold = a hand holds the loose ${w.noun} up to the phone; rest = the loose ${w.noun} lies in the palm or on the fingers; tray = it lies on a tray, box, display card or cloth; touch = it is worn and a finger touches or moves it, also putting it on or fastening it; turn = it is worn and ${w.turns} to show it; worn = it is worn, other movement.`
  return {
    label: w.label,
    unit: w.unit,
    product: `a ${w.noun}`,
    noun: w.noun,
    target: w.target,
    carrier: w.noun === 'ring' ? 'band' : 'chain',
    actions: ['hold', 'rest', 'tray', 'touch', 'turn', 'worn'] as ViralShotAction[],
    alias: { pair: 'hold', compare: 'hold', puton: 'touch' } as ViralKindSpec['alias'],
    counted: ['hold', 'rest', 'tray'] as ViralShotAction[],
    fallback: { tray: 'rest', rest: 'hold', hold: 'rest', touch: 'worn', turn: 'worn' } as ViralKindSpec['fallback'],
    card: {
      changes: `${w.noun} worn on the ${w.body} without a hand / a finger touching the worn ${w.noun} / ${loose} / another side or angle of the ${w.body}`,
      suitable: `suitable: false when the video depends on someone speaking to camera, a celebrity, a story, on ${w.avoid}, when the jewelry in the video is another kind of jewelry than a ${w.noun}, or when our ${w.noun} cannot do the same action.`,
      closePct: `closePct: how much of the picture HEIGHT ${w.area} takes in this shot, in percent (for shots where the ${w.noun} is not worn: the visible fingers that hold the jewelry). Measure it on the frame; ignore black bars.`,
      action: `action: ${actions}`,
      body: 'skin',
    },
    shot: {
      moves: `did the ${w.body}, body or hair move`,
      action: `action: ${actions}`,
      framing: `which side of the ${w.body}`,
      closePct: `${w.area} takes (when the ${w.noun} is not worn: the fingers that hold the jewelry)`,
    },
    video: { longTouch: w.target, moving: `${w.body}, hand or phone`, relative: `the ${w.body} or fingers` },
    hidden: 'hair, clothes or a finger',
  }
}

const looseClose = (pct: number) => `The fingers with the jewelry fill about ${Math.min(70, Math.max(45, pct))}% of the picture height. No face, no chest.`

const NECK_MM = 110
const NECKLACE: ViralPieceSpec = {
  ...common({ label: '项链', unit: '条', noun: 'necklace', target: 'the pendant', body: 'neck', area: 'the part from the chin to the collarbones', turns: 'she turns her shoulders', avoid: 'a revealing neckline or the body instead of the jewelry' }),
  calm: { hold: ['rest'], tray: ['rest'] },
  image: {
    body: 'neck and collarbones',
    neverCopy: 'neckline, other jewelry or necklace design',
    clothes: 'She wears a plain everyday crew-neck top with sleeves that covers both shoulders and the whole chest. The necklace is short, so the pendant and the whole chain lie on bare skin, never on the cloth. The edge of the neckline runs just under the pendant, about two centimetres below it; everything lower is covered by cloth. Never a deep, wide, square or scooped neckline, never straps, even if the reference shows that.',
    look: 'visible pores and fine skin texture on neck and collarbones, uneven skin tone, a few messy flyaway hairs',
    small: 'The pendant is small and delicate.',
    sizeWorn: (mm) => `REAL SIZE: the pendant alone (not the chain) is only ${mm} mm at its longest while her neck is ${NECK_MM} mm wide, about ${percent(mm, NECK_MM)}% of the neck width. The chain is an ordinary short necklace chain; its length says nothing about the pendant size.`,
    sizeLoose: looseSize('the pendant alone (not the chain)'),
    close: (worn, pct) => (worn
      ? `The picture is cropped from just below the lips to a little below the collarbones; neck and collarbones fill about ${Math.min(80, Math.max(55, pct))}% of the picture height and most of its width, the pendant sits near the middle. No eyes, no nose, no waist, no whole-upper-body portrait.`
      : looseClose(pct)),
    placement: (action) => {
      switch (action) {
        case 'hold': return `One relaxed hand holds the necklace up, the index finger level, the other fingers curled away below it. Both strands of the chain come over the top of this one index finger, on its skin and not on a nail, about two centimetres apart, touch it and bend sharply down; the pulled chain falls straight down in two straight lines that meet at the pendant like a narrow V. The rest of the chain hangs down behind the hand: a short piece of it is seen behind the finger. The pendant hangs lowest, decorated front facing the camera, fully visible. No finger, thumb or nail touches the pendant. No chain and no trace of a chain is on her neck. ${CHAIN_PARTS} ${GRAVITY} Exactly one necklace.`
        case 'rest': return `The necklace lies in the open palm: the pendant face up in the middle, decorated front facing the camera, the chain in loose soft curves around it without knots, on the skin the whole way. ${CHAIN_PARTS} Exactly one necklace.`
        case 'tray': return `The necklace is in a small open jewelry box that one hand holds. A flat soft velvet pad lies in the box; the chain goes into two small slits at the top edge of the pad and disappears there, the visible part of the chain lies on the velvet in a V and the pendant lies flat on the velvet at its lowest point, decorated front facing the camera, with a soft contact shadow all along. The pendant keeps its real small size compared with the fingers. ${CHAIN_PARTS} ${GRAVITY} Exactly one necklace.`
        default: return `She wears ONE necklace. The chain goes round her neck in one smooth unbroken curve and lies on the skin the whole way, with the same links and the same number of strands as the product; it never sinks into the skin or ends in the air. The pendant rests on the skin just below the hollow of the throat, no more than three finger widths under it, upright, decorated front facing the camera, in sharp focus, with a small contact shadow. Her hair is behind the shoulders and covers neither chain nor pendant.${action === 'touch' ? ' The fingertips of one hand without jewelry are at the side of her neck, at the hair behind her shoulder, a hand width away from the pendant. No finger touches, covers or points at the pendant or the chain, even if the reference shows that.' : ' No hand near the pendant.'} No other necklace and no other jewelry.`
      }
    },
    relative: 'the neck or fingers',
    tooBig: 'the pendant is drawn too big, make the pendant clearly smaller and keep the chain',
  },
  bodyMm: NECK_MM,
  check: {
    expected: {
      hold: 'exactly one necklace, held up by a hand, its pendant hanging free with the front visible',
      rest: 'exactly one necklace lying in a palm or on fingers, pendant front up',
      tray: 'exactly one necklace lying on a surface or on the pad of a jewelry box, pendant front up',
    },
    worn: 'exactly one necklace, worn round the neck, its pendant front visible',
  },
  // 领口离吊坠远近不影响卖货，不算不合格（D-16 手拿着的镜头也因此作废）；出图提示词里照样要求圆领
  modest: `cleavage, a thin strap lying on bare skin, or a bare shoulder (${SHOULDER_SEEN}, and bare skin on the neck, the collarbones and the upper chest above a collar is as planned, also when the collar is wide or low)`,
  moves: {
    hold: { move: 'The raised hand brings the necklace slowly closer to the phone, once, and holds it there; the pendant hangs straight down with only a very small natural sway.', keep: 'No finger, thumb or nail ever touches, pushes or turns the pendant, and no other hand comes in. The pendant keeps its decorated front toward the phone and never spins round to show its back. The chain stays over the same fingers in one piece. Exactly one necklace.' },
    rest: { move: 'The open hand comes slowly closer to the phone while it tilts once by about 15 degrees.', keep: 'No finger closes over, touches or pushes the pendant, and no other hand comes in. The pendant lies at the same place on the palm, front up, and does not turn over; the chain does not break, knot or multiply.' },
    tray: { move: 'The hand tilts and turns the box by about 20 degrees and brings it closer to the phone, then back.', keep: 'The pendant lies at the same place, front up, and does not turn over; the chain does not break, knot or multiply.' },
    // 手指沿链子滑，链子会碎掉、发白（12-23 的 27 处坏帧）；改成从下面点吊坠，宝石又在碰到那一刻化掉（D-12、D-15）：手只理头发，首饰一下都不碰
    touch: { move: 'One hand gesture only: the hand at the side of her neck brushes the hair back behind her shoulder once and then sinks out of the picture at that side. After that she leans softly toward the phone and turns her shoulders a little.', keep: 'The hand stays at the side: no finger touches, crosses or covers the pendant or the chain, and both are visible in every frame. The pendant rests on the skin with its front toward the phone and moves only a tiny bit as she breathes. The chain stays closed, in one piece, with every link solid, and on the skin.' },
    turn: { move: 'She turns her shoulders to one side by about 20 degrees and back, twice, and lifts her chin a little, so the light runs over the pendant.', keep: 'The pendant stays at the same place on the skin with its front visible, the chain follows the neck in one piece.' },
    worn: { move: 'She leans a little toward the phone and back, her shoulders move as she breathes, the phone sways and comes closer to the pendant.', keep: 'The pendant moves together with the skin and keeps its front toward the phone, the chain stays closed and in one piece.' },
  },
  video: {
    ...common({ label: '', unit: '', noun: 'necklace', target: 'the pendant', body: 'neck', area: '', turns: '', avoid: '' }).video,
    close: 'The phone stays this close from the first to the last frame and never backs away: neck, collarbones and pendant are always at least as big as in the photo. Eyes and nose never come into the picture. Clothes stay exactly as they are. No strand of hair falls across the chain or the pendant.',
  },
  final: {
    design: 'the pendant clearly turns into another pendant or shows its back, or the chain breaks, ends in the air, sinks into the skin, gets another number of strands, or a second necklace appears',
    normal: 'parts of the chain hidden behind hair, clothes, the neck or a finger, the necklace worn in one shot and held in the hand in another',
  },
  design: 'outline of the pendant, motif and its number of petals, wings or points, number, shape and colour of the large stones (count only the stones; metal prongs are not stones), where tiny stones are, plain or textured metal, every small part hanging below, how the pendant is joined to the chain, and whether its decorated front or its plain back is shown (the back instead of the front is a difference)',
  whole: 'the chain has clearly other links than the product (for example a thick cable chain instead of a fine one) or another number of strands; the chain is broken, ends in the air, is not joined to the pendant, sinks into the skin or runs through hair or clothes in an impossible way; there is a second necklace or an extra pendant; side motifs on the chain are missing or invented',
  measure: { piece: 'the PENDANT only, without the chain and without the ring that joins it to the chain', body: 'the bare neck, at its middle' },
  broken: '(a) two pictures blended over each other, such as a see-through second pendant or a doubled chain; (b) the view swings away from the jewelry to a face or only bare skin; (c) the chain breaks, ends in the air, sinks into the skin or becomes two chains; (d) a hand that is badly deformed or has extra, missing or detached fingers',
  one: 'A necklace with several strands, several charms or a chain seen on both sides of the neck is ONE necklace.',
  describe: 'chain type and thickness, number of strands, motifs on the chain, and the pendant: its outline, every part from top to bottom, the EXACT number, shape and colour of large stones, which parts have tiny stones, which parts are plain or engraved metal without stones, what hangs and how',
}

/** 手链和脚链只差戴在哪里 */
function wristOrAnkle(w: {
  words: Words; mm: number; wear: string; clothes: string; look: string; crop: string; modest: string; close: string
  touch: string; turn: Move; worn: Move; bodyEdge: string
}): ViralPieceSpec {
  const base = common(w.words)
  const { noun, body } = w.words
  return {
    ...base,
    image: {
      body,
      neverCopy: `other jewelry or ${noun} design`,
      clothes: w.clothes,
      look: w.look,
      small: `The ${noun} is fine and delicate.`,
      sizeWorn: (mm) => `REAL SIZE: the main motif of the ${noun} is only ${mm} mm at its longest while her ${body} is ${w.mm} mm wide, about ${percent(mm, w.mm)}% of the ${body} width.`,
      sizeLoose: looseSize(`the main motif of the ${noun}`),
      close: (worn, pct) => (worn ? w.crop.replace('{pct}', String(Math.min(75, Math.max(45, pct)))) : looseClose(pct)),
      placement: (action) => {
        switch (action) {
          case 'hold': return `Thumb and index finger pinch the ${noun} at its clasp, with the short extender hidden inside the hand. A chain that is held at one point is limp and never keeps the round shape of the product photo: both halves fall straight down close together, not more than two fingers apart, and meet at the bottom in a narrow pointed loop, long and thin like a drop. The main motif is at the lowest point, facing the camera, fully visible, and charms hang straight down from it. ${GRAVITY} Exactly one ${noun}.`
          case 'rest': return `The whole ${noun}, with its clasp and the short extender, lies inside the open palm; the fingers are closed together and no part of it reaches over the edge of the hand. It is limp: it lies in an uneven loose curve, not in the neat circle of the product photo, touches the skin the whole way and sinks into the hollow of the palm, with a thin contact shadow. The main motif is face up, facing the camera. ${GRAVITY} Exactly one ${noun}.`
          case 'tray': return `The ${noun} is closed around a small soft velvet jewelry pillow in an open box that one hand holds. It runs tightly across the middle of the pillow, its front half lies on the velvet and presses into it a little, both ends with the clasp disappear round the sides of the pillow. The main motif is in the middle, facing the camera, charms lie on the velvet below it. Every motif of the front half is there, in the order of the product photos. ${GRAVITY} Exactly one ${noun}.`
          default: return `She wears ONE ${noun}. ${w.wear} It is a closed loop: it runs all the way round at a right angle to the ${body === 'wrist' ? 'forearm' : 'leg'}, touches the skin, has a little slack like a real chain and disappears naturally behind the ${body}. The main motif faces the camera, fully visible, in sharp focus, with a small contact shadow.${action === 'touch' ? ` ${w.touch}` : ` No finger near the ${noun}.`} No other jewelry.`
        }
      },
      relative: `the ${body} or fingers`,
      tooBig: `the main motif of the ${noun} is drawn too big, make it clearly smaller`,
    },
    bodyMm: w.mm,
    check: {
      expected: {
        hold: `exactly one ${noun} held up by fingers, its main motif visible`,
        rest: `exactly one ${noun} lying in a palm or on fingers, main motif up`,
        tray: `exactly one ${noun} lying on a surface or round a jewelry pillow, main motif up`,
      },
      worn: `exactly one ${noun}, worn round the ${body}, its main motif visible`,
    },
    modest: w.modest,
    moves: {
      hold: { move: `The raised hand sways left and right by a few centimetres, two or three times, so the ${noun} swings below the fingers, then the hand brings it closer to the phone.`, keep: `The ${noun} stays a limp, long narrow loop that hangs straight down and never opens into a circle. The main motif keeps its decorated front toward the phone. The ${noun} stays in the same fingertips, in one piece. Exactly one ${noun}.` },
      rest: { move: 'The open hand tilts left and right by about 20 degrees and comes closer to the phone, then back, the free fingers move naturally.', keep: `The ${noun} lies at the same place, front up, and does not turn over, break, knot or multiply.` },
      tray: { move: 'The hand tilts and turns the box by about 20 degrees and brings it closer to the phone, then back.', keep: `The ${noun} lies at the same place, front up, and does not turn over, break, knot or multiply.` },
      // 和项链一样：手指顺着链子滑、挡住链子，链子就容易碎、发白。只从没有链子的那一侧点一下主花的边
      touch: { move: `One index fingertip comes in from the ${body === 'wrist' ? 'hand' : 'foot'} side, where no chain lies, and taps the near edge of the main motif twice, so it rocks a little and settles back; then the finger draws back and rests a few centimetres beside the ${noun} while the ${body} turns a little toward the phone. Once more the fingertip taps that edge, then it draws back again.`, keep: `No finger strokes, crosses, pulls or covers the chain, and the front of the main motif is visible in every frame. The ${noun} stays a closed loop round the same ${body}, fastened, in one piece, with every link solid, and on the skin.` },
      turn: w.turn,
      worn: w.worn,
    },
    video: { ...base.video, longTouch: 'only the near edge of the main motif, never the chain,', close: w.close },
    final: {
      design: `the ${noun} clearly turns into another ${noun}, loses or gains motifs, breaks, comes open, sinks into the skin, or a second ${noun} appears`,
      normal: `the back of the ${noun} and its clasp hidden behind the ${body}, parts hidden behind clothes or a finger, the ${noun} worn in one shot and held in the hand in another`,
    },
    hidden: `the ${body}, clothes or a finger`,
    design: 'the number, order and kind of all motifs that can be seen, for each motif its outline and number of petals, wings or points, number, shape and colour of the large stones (count only the stones; metal prongs are not stones), where tiny stones are, plain or textured metal, what hangs down and how it is joined',
    whole: `the chain has clearly other links than the product or another number of strands; the number of main motifs is clearly wrong (when worn, motifs that run on behind the ${body} out of sight are not missing); when worn, it is not a closed loop round the ${body}: it is broken, ends in the air, comes open or sinks into the skin; a visible clasp is of a clearly different kind; there is a second ${noun}`,
    measure: { piece: `the largest decorative motif of the ${noun}, without the chain`, body: w.bodyEdge },
    broken: `(a) two pictures blended over each other, such as a see-through or doubled ${noun}; (b) the view swings away from the jewelry to a face or only bare skin; (c) the ${noun} breaks, comes open, sinks into the skin or becomes two; (d) a hand or foot that is badly deformed or has extra, missing or detached fingers or toes`,
    one: `A ${noun} with several strands, motifs or charms is ONE ${noun}.`,
    describe: 'chain type and thickness, number of strands, the number and order of all motifs, for each motif its outline, the EXACT number, shape and colour of large stones, which parts have tiny stones, which parts are plain metal without stones, what hangs and how, the clasp if visible',
  }
}

const BRACELET = wristOrAnkle({
  words: { label: '手链', unit: '条', noun: 'bracelet', target: 'the main motif', body: 'wrist', area: 'the hand together with the wrist', turns: 'the wrist turns', avoid: 'showing the body instead of the jewelry' },
  mm: 52,
  wear: 'It sits on the wrist just above the wrist bone, the sleeve is pushed back above it.',
  clothes: 'Clothes, where visible, are ordinary, cover the shoulders, and the sleeve ends above the bracelet.',
  look: 'visible pores, fine hairs and skin lines on hand and wrist, uneven skin tone',
  crop: 'Hand and wrist fill about {pct}% of the picture height, the bracelet sits near the middle. No face, no chest, no whole arm.',
  modest: `bare shoulders (${SHOULDER_SEEN})`,
  close: 'The phone stays this close from the first to the last frame and never backs away: wrist and bracelet are always at least as big as in the photo. No face comes into the picture. The sleeve never slides over the bracelet.',
  touch: 'The fingertips of the other hand are in the picture two or three centimetres beside the bracelet, about to touch it; no finger touches or covers it yet, even if the reference shows that.',
  turn: { move: 'The forearm rolls to one side by about 25 degrees and back, twice, like someone looking at a new bracelet, and the fingers open and close loosely.', keep: 'The bracelet stays a closed loop round the same wrist, its main motif stays on the side facing the phone.' },
  worn: { move: 'The relaxed hand lifts a little and comes closer to the phone and back, the fingers move one after another, the phone sways, the bracelet slides a little on the skin.', keep: 'The bracelet stays a closed loop round the same wrist, its main motif stays visible.' },
  bodyEdge: 'the bare wrist, right beside the bracelet',
})

const ANKLET = wristOrAnkle({
  words: { label: '脚链', unit: '条', noun: 'anklet', target: 'the main motif', body: 'ankle', area: 'the foot together with the ankle', turns: 'the foot turns', avoid: 'showing legs or feet instead of the jewelry' },
  // 成年女性踝骨上方正面宽约 55–65 毫米，先取 60；还没拿真人照片量过，待实测
  mm: 60,
  wear: 'It sits just above the ankle bone.',
  clothes: 'She is an adult in ordinary long trousers or a long skirt, the hem ends just above the ankle; only the ankle, the foot and the hem are in the picture, in an ordinary sitting or standing pose, foot in a simple flat shoe or bare on the floor.',
  look: 'visible pores, fine lines and natural skin texture on ankle and foot, uneven skin tone, five normal toes where toes are visible',
  crop: 'Foot and ankle fill about {pct}% of the picture height, the anklet sits near the middle, seen from the side or slightly from above. Nothing above the hem is in the picture, no face.',
  modest: 'any leg above the lower calf, or a suggestive pose',
  close: 'The phone stays this close from the first to the last frame and never moves up the leg: ankle and anklet are always at least as big as in the photo. Only ankle, foot and hem are visible. The hem never slides over the anklet.',
  touch: 'The fingertips of one hand are in the picture two or three centimetres beside the anklet, about to touch it; no finger touches or covers it yet, even if the reference shows that.',
  turn: { move: 'The heel stays on the floor and the front of the foot turns outward by about 20 degrees and back, twice, so the light runs over the anklet.', keep: 'The anklet stays a closed loop round the same ankle, its main motif stays on the side facing the phone.' },
  worn: { move: 'The front of the foot taps the floor twice, the phone sways and comes closer to the ankle, the anklet slides a little on the skin.', keep: 'The anklet stays a closed loop round the same ankle, its main motif stays visible.' },
  bodyEdge: 'the bare ankle, right beside the anklet',
})

const RING_BODY_MM = 16.5
const RING: ViralPieceSpec = {
  ...common({ label: '戒指', unit: '枚', noun: 'ring', target: 'the ornament', body: 'finger', area: 'the hand', turns: 'the hand turns', avoid: 'showing the body instead of the jewelry' }),
  image: {
    body: 'hand',
    neverCopy: 'other jewelry or ring design',
    clothes: 'Clothes, where visible, are ordinary and cover the shoulders.',
    look: 'visible pores, knuckle lines and fine hairs on the hand, uneven skin tone',
    small: productSizeRule({ kind: 'ring', place: 'hand' }),
    sizeWorn: (mm) => productSizeRule({ kind: 'ring', place: 'hand', mm }),
    sizeLoose: (mm) => productSizeRule({ kind: 'ring', place: 'hand', mm }),
    close: (worn, pct) => (worn ? `The hand fills about ${Math.min(80, Math.max(55, pct))}% of the picture height, the ring sits near the middle. No face, no chest.` : looseClose(pct)),
    placement: (action) => {
      switch (action) {
        case 'hold': return `Thumb and index finger of one hand pinch the plain lower band of the ring firmly from both sides, the lowest part of the band is hidden between the finger pads, the ornament stands free above the fingertips, facing the camera, fully visible. The skin is pressed a little. ${GRAVITY} Exactly one ring, on no finger.`
        case 'rest': return 'The ring lies in the middle of the open palm, the ornament facing the camera, fully visible, seen from the same side as in the product photo. Exactly one ring, on no finger.'
        case 'tray': return `The ring is in a small open ring box that one hand holds. The band is pushed down into the slit between two thick velvet rolls, the front roll covers the lower half of the band, the ornament sits just above the velvet, facing the camera, with a thin dark shadow where the band goes in. ${GRAVITY} Exactly one ring, on no finger.`
        default: return `She wears ONE ring at the base of the ring finger. The band sits between the knuckle and the base of that finger, runs straight across it at a right angle and wraps snugly round it with no gap to the skin; only the upper part of the band is visible, the rest is hidden behind the finger. The ornament is centred on top of the finger, facing the camera, in sharp focus. If the product is an open ring, its opening looks as in the product photos, but an opening or overlap at the back, opposite the ornament, is hidden under the finger: then no gap is seen beside the ornament. A closed band stays closed. The back of the relaxed hand is shown with exactly five fingers.${action === 'touch' ? ' One fingertip of the other hand is in the picture two or three centimetres beside the ring, about to touch it; it neither touches nor covers it yet, even if the reference shows that.' : ''} No other ring and no other jewelry.`
      }
    },
    relative: 'the band or the fingers',
    tooBig: 'the ornament of the ring is drawn too big for the finger, make it clearly smaller and keep the band snug',
  },
  bodyMm: RING_BODY_MM,
  check: {
    expected: {
      hold: 'exactly one ring, pinched by fingers and not worn, its ornament visible',
      rest: 'exactly one ring lying in a palm or on fingers and not worn, its ornament visible',
      tray: 'exactly one ring on a surface or in a ring box, its ornament visible',
    },
    worn: 'exactly one ring, worn at the base of the ring finger, its ornament visible',
  },
  modest: `bare shoulders (${SHOULDER_SEEN})`,
  moves: {
    hold: { move: 'The fingertips tilt the ring left and right by about 20 degrees, two or three times, and bring it closer to the phone.', keep: 'The ornament always keeps its front toward the phone. The ring stays pinched in the same fingertips and is never put on. Exactly one ring.' },
    rest: { move: 'The open hand tilts left and right by about 20 degrees and comes closer to the phone, then back, the free fingers move naturally.', keep: 'The ring lies at the same place on the palm and does not roll, turn over or multiply.' },
    tray: { move: 'The hand tilts and turns the box by about 20 degrees and brings it closer to the phone, then back.', keep: 'The ring stays at the same place and does not roll, turn over or multiply.' },
    // 手指拨戒圈，戒圈会变形、转位、换手指：只点旁边的皮肤
    touch: { move: 'The fingertip of the other hand taps the skin of the same finger beside the ring twice, never the ring itself, then draws back and rests a few centimetres away while the hand with the ring tilts left and right by about 15 degrees, so the light runs over the ornament. Once more it taps the skin, then draws back again.', keep: 'No finger touches, crosses or covers the ring: band and ornament are visible in every frame. The ring stays at the base of the same finger, the band straight across it.' },
    turn: { move: 'The hand turns at the wrist by about 25 degrees to one side and back, twice, and the fingers spread a little and close again.', keep: 'The back of the hand always faces the phone. The ring stays at the base of the same finger, the band straight across it, the ornament on top. Five fingers in every frame.' },
    worn: { move: 'The fingers lift and lower one after another, the hand comes closer to the phone and back, the phone sways.', keep: 'The ring stays at the base of the same finger, the band straight across it, the ornament on top. Five fingers in every frame.' },
  },
  video: {
    ...common({ label: '', unit: '', noun: 'ring', target: 'the skin beside the ring, never the ring itself,', body: 'finger', area: '', turns: '', avoid: '' }).video,
    close: 'The phone stays this close from the first to the last frame and never backs away: hand and ring are always at least as big as in the photo. No face comes into the picture. The hand never flips to show the palm.',
  },
  final: {
    design: 'the ring clearly turns into another ring, moves to another finger, slides to the knuckle, its opening closes or opens, or a second ring appears',
    normal: 'the lower half of the band hidden behind the finger, parts hidden behind a fingertip, the ring worn in one shot and held in the hand in another',
  },
  hidden: 'the finger that wears it or another finger',
  design: 'outline of the ornament, motif and its number of petals or points, number, shape and colour of the large stones (count only the stones; metal prongs are not stones, and how many prongs hold a stone is not a difference), where tiny stones are, plain, twisted or textured metal, width of the band, whether the band is open or closed, and how wide the ornament is compared with the band (clearly more than in the product photos is a difference)',
  whole: 'when worn: the ring is not at the base of the finger between knuckle and hand, the band does not run straight across the finger, stands off the skin, cuts into it or lies on the back of the hand; the hand does not have exactly five normal fingers where all are visible; the two cut ends of the band are in plain view in this photo while the product has a closed band, or the whole band, its lowest part too, is in plain view and closed while the product is open (many real bands are adjustable, with ends that overlap opposite the ornament; that part is hidden under the finger when worn, and between the fingertips when held: then say nothing about open or closed); the band is broken or clearly much thicker or thinner than the product; there is a second ring',
  measure: { piece: 'the ornament on top of the ring, straight across, without the band', body: 'the finger that wears the ring, right beside the band; if the ring is not worn, the inner opening of the band instead' },
  broken: '(a) two pictures blended over each other, such as a see-through or doubled ring; (b) the view swings away from the jewelry to a face or only bare skin; (c) the ring jumps to another finger, floats, or its band breaks; (d) a hand that is badly deformed, has extra, missing or detached fingers, or in the next frame has become another hand (for example the back of the hand turns into an open palm)',
  one: 'A ring with several stones or several bands joined together is ONE ring.',
  describe: 'band shape and width, whether the band is open or closed, the ornament: outline, the EXACT number, shape and colour of large stones, which parts have tiny stones, which parts are plain, twisted or engraved metal without stones',
}

/* ------------------------------------------------------------------ 不戴在身上的：手机挂绳、其他商品 */

type GoodsWords = {
  label: string; unit: string; noun: string; target: string
  /** 用着是什么样子；拍它时画面里占高度的那一块 */
  use: string; area: string
  /** 拿着用着时量哪里做尺子；没有固定的就写 null 的说法 */
  bodyMm: number; bodyEdge: string
  clothes: string; small: string
  sizeWorn: (mm: number) => string; sizeLoose: (mm: number) => string
  placement: { hold: string; rest: string; tray: string; use: string; touch: string }
  closeUse: string; closeLoose: string
  moves: Partial<Record<ViralShotAction, Move>> & { worn: Move }
  design: string; whole: string; broken: string; one: string; describe: string; finalDesign: string; piece: string
}

function goods(w: GoodsWords): ViralPieceSpec {
  const { noun, target } = w
  const actions = `hold = a hand holds the ${noun} up to the phone, not in use; rest = the ${noun} lies in the palm or on the fingers; tray = it lies or stands on a table, tray, box or cloth; touch = it is ${w.use} and a finger touches or points at it; turn = it is ${w.use} and is turned to show another side; worn = it is ${w.use}, other movement.`
  return {
    label: w.label, unit: w.unit, product: `a ${noun}`, noun, target,
    actions: ['hold', 'rest', 'tray', 'touch', 'turn', 'worn'],
    alias: { pair: 'hold', compare: 'hold', puton: 'worn' },
    counted: ['hold', 'rest', 'tray'],
    fallback: { tray: 'hold', rest: 'hold', hold: 'tray', touch: 'worn', turn: 'worn' },
    card: {
      changes: `the ${noun} ${w.use} / held up by a hand / lying on a surface / touched by a finger / another side or angle of it`,
      suitable: `suitable: false when the video depends on someone speaking to camera, a celebrity, a story, when the product in the video is another kind of thing than ours, or when our ${noun} cannot do the same action.`,
      closePct: `closePct: how much of the picture HEIGHT ${w.area} takes in this shot, in percent. Measure it on the frame; ignore black bars.`,
      action: `action: ${actions}`,
      body: 'product',
    },
    shot: { moves: 'did the product, hand or camera move', action: `action: ${actions}`, framing: 'which side of the product', closePct: `${w.area} takes` },
    image: {
      body: 'hand',
      neverCopy: 'other products or their design',
      clothes: w.clothes,
      look: 'where skin is visible: visible pores, knuckle lines and fine hairs, uneven skin tone',
      small: w.small, sizeWorn: w.sizeWorn, sizeLoose: w.sizeLoose,
      close: (worn, pct) => (worn ? w.closeUse : w.closeLoose).replace('{pct}', String(Math.min(80, Math.max(50, pct)))),
      placement: (action) => {
        if (action === 'hold' || action === 'rest' || action === 'tray') return `${w.placement[action]} Exactly one ${noun}.`
        return `${w.placement.use}${action === 'touch' ? ` ${w.placement.touch}` : ''} Exactly one ${noun}.`
      },
      relative: 'the hand and the things around it',
      tooBig: `${target} is drawn too big, make it clearly smaller`,
    },
    bodyMm: w.bodyMm,
    check: {
      expected: { hold: `exactly one ${noun}, held up by a hand`, rest: `exactly one ${noun} lying in a palm or on fingers`, tray: `exactly one ${noun} on a surface` },
      worn: `exactly one ${noun}, ${w.use}, clearly visible`,
    },
    modest: `bare shoulders (${SHOULDER_SEEN})`,
    moves: w.moves,
    video: {
      close: `The phone stays this close from the first to the last frame and never backs away: the ${noun} is always at least as big as in the photo. No face comes into the picture.`,
      longTouch: `the edge of ${target}`, moving: 'the product, hand or phone', relative: 'the hand and the things around it',
    },
    final: { design: w.finalDesign, normal: `parts of the ${noun} hidden behind a hand or turned away, the ${noun} in use in one shot and held in the hand in another` },
    hidden: 'a hand or the product itself',
    design: w.design, whole: w.whole, measure: { piece: w.piece, body: w.bodyEdge }, broken: w.broken, one: w.one, describe: w.describe,
  }
}

const PHONE_MM = 75
/** 店里卖的是串珠挂小件的那种（đính hạt phối charm），挂手机也挂包。还没用真片子验过 */
const STRAP_LENGTH = 'REAL SIZE: the whole strap, from its metal ring to its lowest point, is about as long as an adult woman\'s hand from the wrist to the fingertip (about 17 cm), unless the product photos plainly show another length beside a hand. In a palm it reaches from the fingertips down to the wrist; on a phone it is about as long as the phone is tall. Never draw a miniature version.'
const PHONE_STRAP = goods({
  label: '手机挂绳', unit: '条', noun: 'phone strap', target: 'the largest charm', use: 'hanging on a phone', area: 'the strap from its top loop to its lowest charm',
  bodyMm: PHONE_MM, bodyEdge: 'the phone the strap hangs on, straight across its short side',
  clothes: 'Clothes, where visible, are ordinary and cover the shoulders. No other jewelry.',
  small: STRAP_LENGTH,
  sizeWorn: (mm) => `REAL SIZE: the largest charm is only ${mm} mm at its longest while the phone is ${PHONE_MM} mm wide, about ${percent(mm, PHONE_MM)}% of the phone width. ${STRAP_LENGTH}`,
  sizeLoose: (mm) => `REAL SIZE: the largest charm is ${mm} mm at its longest while the finger beside it is ${FINGER_MM} mm wide, so it is ${percent(mm, FINGER_MM)}% of the WIDTH of that finger. ${STRAP_LENGTH}`,
  placement: {
    hold: 'Thumb and index finger hold the strap up by its top loop; beads and charms hang down in one natural unbroken line, fronts facing the camera, fully visible.',
    rest: 'The strap lies in the open palm in one loose curve without knots, the charms face up.',
    tray: 'The strap lies loose on the surface in one curve without knots, the charms face up, small soft contact shadows.',
    use: 'One hand holds an ordinary phone in a plain single-colour case, its back to the camera, no logo and no picture on it. The thin loop of the strap goes through the hole at one lower corner of the case; the strap hangs down from there in one unbroken line in front of a plain background, fronts of the charms facing the camera. It has the length, the number of strings, the colours, flowers, bows and charms of the product.',
    touch: 'The fingertips of the other hand are two or three centimetres beside the strap; no finger touches or covers it.',
  },
  closeUse: 'The strap with the lower part of the phone fills about {pct}% of the picture height. No face, no chest.',
  closeLoose: 'The strap fills about {pct}% of the picture height. No face, no chest.',
  moves: {
    hold: { move: 'The raised hand sways left and right by a few centimetres, two or three times, so the strap swings below the fingers, then it comes closer to the phone camera.', keep: 'The strap stays in the same fingertips, in one piece; its strings, colours, flowers, bows and charms stay as they are.' },
    rest: { move: 'The open hand tilts left and right by about 20 degrees and comes closer to the camera, then back.', keep: 'The strap lies at the same place and does not turn over, break, knot or multiply.' },
    tray: { move: 'The camera moves slowly closer along the strap, then back.', keep: 'The strap lies still at the same place; it does not break, knot or multiply.' },
    touch: { move: 'The hand with the phone turns left and right by about 15 degrees, so the strap swings and settles; the other hand sinks out of the picture at the side.', keep: 'No finger touches, crosses or covers the strap. It stays tied to the same corner of the case, in one piece, with the same strings, flowers, bows and charms.' },
    turn: { move: 'The hand turns the phone by about 25 degrees to one side and back, twice, and the strap swings after it.', keep: 'The strap stays tied to the same corner of the case, in one piece, with the same strings, flowers, bows and charms. The back of the phone always faces the camera.' },
    worn: { move: 'The hand lifts the phone a little and comes closer to the camera and back, the strap swings freely.', keep: 'The strap stays tied to the same corner of the case, in one piece, with the same strings, flowers, bows and charms.' },
  },
  design: 'the number and look of the flowers, bows, tassels and charms, the biggest bead, the number of strings, the main colours and the colour of the metal. The small beads are NOT compared one by one: another order, or up to a third more or fewer of them, is not a difference. Use kind "stone_count" only for the number of small beads, and add "count_real" to the JSON: about how many small beads the real product shows in that part. A flower, bow, charm or string too many or too few is "extra_part" or "missing_part"',
  whole: 'the strap has clearly other main colours, another metal colour, another number of strings (a loop with both ends at the ring is one), or a flower, bow or charm that is missing, added or clearly another one, while that part is in plain view (the number and the order of the small beads never count); it is broken, ends in the air, is not joined to the phone case when it hangs on a phone, or runs through the phone or a finger; there is a second strap',
  piece: 'the LARGEST charm only, without the string of beads and without the ring that joins it',
  broken: '(a) two pictures blended over each other, such as a see-through or doubled strap; (b) the view swings away from the strap to a face or an empty place; (c) the strap breaks, comes off the phone, melts into it or becomes two; a whole section of beads vanishes, or the biggest bead, a charm, a flower or a bow clearly changes, appears or vanishes in plain view (a few small beads more or fewer are never a fault); (d) a hand that is badly deformed or has extra, missing or detached fingers',
  one: 'A strap with several strings of beads or several charms is ONE phone strap.',
  describe: 'how long it looks, how many strings, the rough colour sections of each string (small beads only as "a few dozen", never an exact number), every flower, bow, charm and tassel with its outline and colour, the biggest bead, the colour of the metal parts, and the ring or loop it hangs from',
  finalDesign: 'the strap clearly turns into another strap, loses or gains charms, breaks, comes off the phone, or a second strap appears',
})

/** 手机壳、包、衣服这类：不套首饰的毫米规则，用商品填的尺寸，没填就照图。没有一样东西的专门动作，只有稳妥的几种 */
const OTHER = goods({
  label: '商品', unit: '件', noun: 'product', target: 'the product', use: 'in normal use', area: 'the product',
  bodyMm: PHONE_MM, bodyEdge: 'nothing in this photo: always answer null for body',
  clothes: 'Clothes, where visible, are ordinary and cover the shoulders.',
  small: 'REAL SIZE: the size people know from such a product, in the right proportion to the hand and to the things around it; never enlarged to show it off.',
  sizeWorn: (mm) => `REAL SIZE: the product is ${mm} mm at its longest; an adult woman's hand is about 175 mm long and 75 mm wide. Keep that proportion.`,
  sizeLoose: (mm) => `REAL SIZE: the product is ${mm} mm at its longest; an adult woman's hand is about 175 mm long and 75 mm wide. Keep that proportion.`,
  placement: {
    hold: 'One or two hands hold the product up the way its size and weight need, its front facing the camera, fully visible; no finger covers its pattern.',
    rest: 'The product lies on the open hand or hands, front up, fully visible; if it is too big for a hand it lies on a table with one hand beside it.',
    tray: 'The product lies or stands on a plain table the way it naturally does, front facing the camera, fully visible, with a natural contact shadow.',
    use: 'The product is used the way such a product is normally used by an adult (a case is on a phone, a bag hangs on the shoulder or arm, clothes are worn), its front facing the camera, fully visible.',
    touch: 'The fingertips of one hand are beside the product and cover nothing of its pattern.',
  },
  closeUse: 'The product fills about {pct}% of the picture height and sits near the middle. No whole face.',
  closeLoose: 'The product fills about {pct}% of the picture height and sits near the middle. No face.',
  moves: {
    hold: { move: 'The hands tilt the product left and right by about 15 degrees, twice, and bring it closer to the camera.', keep: 'Its front always faces the camera. It keeps its shape and stays in the same hands.' },
    rest: { move: 'The camera comes slowly closer to the product, then back, while the hand tilts by about 10 degrees.', keep: 'The product stays at the same place and keeps its shape.' },
    tray: { move: 'The camera moves slowly closer and a little to the side, then back.', keep: 'The product stands still at the same place and keeps its shape.' },
    touch: { move: 'One fingertip taps the edge of the product twice, then the hand sinks out of the picture at the side while the camera comes closer.', keep: 'No finger covers the pattern of the product. It keeps its shape.' },
    turn: { move: 'The product is turned by about 20 degrees to one side and back, twice.', keep: 'Its front stays visible, it never shows a side that is not in the photos.' },
    worn: { move: 'The person moves a little and naturally while using it, the camera comes closer and back.', keep: 'The product keeps its shape, stays in place and its front stays visible.' },
  },
  design: 'outline and proportions, colours, material and surface, pattern or picture with the number and place of its motifs, text or logo that belongs to the product, and every visible part such as buttons, handles, zips, holes, seams or stones',
  whole: 'the product has clearly another shape, colour, material or pattern than the real one; a part is missing, added or at another place; it is bent, melted or runs into a hand or another thing; there is a second one',
  piece: 'the whole product',
  broken: '(a) two pictures blended over each other, such as a see-through or doubled product; (b) the view swings away from the product to a face or an empty place; (c) the product bends, melts, changes its pattern or becomes two; (d) a hand that is badly deformed or has extra, missing or detached fingers',
  one: 'A product with several parts that belong together is ONE product.',
  describe: 'what it is, outline and proportions, colours, material, the pattern with the exact number and place of its motifs, and every visible part',
  finalDesign: 'the product clearly turns into another one, changes its shape, colour or pattern, loses or gains parts, or a second one appears',
})

const PIECES: Record<Exclude<ViralKind, 'earring'>, ViralPieceSpec> = { necklace: NECKLACE, bracelet: BRACELET, anklet: ANKLET, ring: RING, phone_strap: PHONE_STRAP, other: OTHER }

export const viralKindSpec = (kind: ViralKind = 'earring'): ViralKindSpec => (kind === 'earring' ? EARRING : PIECES[kind])
/** 耳环走自己原来那套话，返回 null */
export const viralPieceSpec = (kind: ViralKind = 'earring'): ViralPieceSpec | null => (kind === 'earring' ? null : PIECES[kind])
/** 旧任务没存品类，都是耳环 */
export const viralJobKind = (job: { kind?: ViralKind }): ViralKind => job.kind ?? 'earring'

/** 拼好的提示词里几句只适合首饰的话（金属反光、没有一颗钻、jewelry）换成合适的；首饰一个字不动 */
export function fitKindWords(kind: ViralKind = 'earring', prompt: string): string {
  if (VIRAL_KIND_RULES[kind].jewelry) return prompt
  return prompt
    .replace(/The jewelry is sharp and clearly lit, with clean bright reflections on [^.]*\.( There is not a single stone on it:[^.]*\.)?/g, 'The product is sharp and clearly lit, and its material looks as in the product photos.')
    .replace(/As ([^.]*?) move, small bright reflections run over [^.]*\. No star-shaped flares, no added glitter\./g, 'Light moves over the product as its real material would show it. No flares, no added glitter.')
    .replace(/(,| or) a phone case with a pattern/g, '')
    .replace(/same design, size, metal color and number of pieces/g, 'same design, size, colours and number of pieces')
    .replace(/another metal colou?r/g, 'another colour')
    .replace(/other jewelry is there/g, 'another product for sale is there')
    .replace(/\bjewelry\b/g, 'product')
}
