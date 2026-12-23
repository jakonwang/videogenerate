/**
 * 手机挂绳和其他商品的清单问法、挂绳两家清单的归并。首饰的问法在 viralFacts.ts，一个字不动。
 * 挂绳有几十颗珠子：两家一个说 38 一个说 41 就整项丢掉。所以只认条数、花、蝴蝶结、挂件、金属圈，珠子只写「约几十颗」。
 */
import type { ViralDispute, ViralFact, ViralPlaced } from './viralFacts'

export type GoodsKind = 'phone_strap' | 'other'
const nounOf = (kind: GoodsKind) => (kind === 'phone_strap' ? 'phone strap' : 'product')

/* ------------------------------------------------------------------ 挂绳上有哪几类东西 */

const TYPES = ['ring', 'string', 'bow', 'flower', 'big', 'charm', 'tassel', 'beads'] as const
type StrapType = (typeof TYPES)[number]
/** 固定叫法：两家说同一类就是同一个词。颜色、样子写在后面 */
export const STRAP_NAMES: Record<StrapType, string> = {
  ring: 'metal ring at the top', string: 'string of beads', bow: 'bow', flower: 'flower or flower cluster', big: 'biggest bead', charm: 'hanging charm', tassel: 'tassel', beads: 'small beads along the strings',
}
/** 数错一两个很平常的：对不上取中间，写「约几个」，不整项丢 */
const LOOSE: StrapType[] = ['flower', 'big', 'charm', 'tassel']
const RULES: Array<[RegExp, StrapType]> = [
  [/\b(bows?|bowknots?|ribbons?)\b/, 'bow'],
  [/\b(flowers?|roses?|petals?|blossoms?|florals?|dais(?:y|ies)|lil(?:y|ies)|tulips?|bouquets?)\b/, 'flower'],
  [/\btassels?\b/, 'tassel'],
  [/\b(strings?|strands?|cords?|lanyards?|lines?|loops? of (?:\w+ )?beads)\b/, 'string'],
  [/\b(big|bigger|biggest|large|larger|largest|main|giant)\b.*\b(beads?|balls?|pearls?|accents?|spheres?|ovals?)\b/, 'big'],
  [/\b(beads?|pearls?|balls?|accents?|spacers?|caps?|crimps?|lea(?:f|ves)|knots?|rondelles?|cubes?)\b/, 'beads'],
  [/\b(rings?|clasps?|carabiners?|clips?|hooks?|buckles?|loops?)\b/, 'ring'],
]
/** 只看这一块自己叫什么，「bow on the string」是蝴蝶结 */
const typeOf = (part: string): StrapType => {
  const text = part.toLowerCase()
  const head = text.split(/\s(?:on|at|in|near|beside|between|below|above|under|along|from|with|hanging|next)\b/)[0]!
  return (RULES.find(([rule]) => rule.test(head)) ?? RULES.find(([rule]) => rule.test(text)))?.[1] ?? 'charm'
}

type Group = { type: StrapType; fact: ViralPlaced }
function groups(list: ViralPlaced[]): Map<StrapType, Group> {
  const out = new Map<StrapType, Group>()
  for (const type of TYPES) {
    const items = list.filter((item) => typeOf(item.part) === type)
    if (!items.length) continue
    const count = type === 'beads' || type === 'ring' ? 1 : items.reduce((sum, item) => sum + item.count, 0)
    const said = items.length > 1 && type !== 'beads' && type !== 'ring'
      ? items.map((item) => `${item.count} ${item.finish || item.shape || item.part}`)
      : items.flatMap((item) => [item.finish, item.shape].filter((value): value is string => Boolean(value)))
    const finish = [...new Set(said)].join(', ').slice(0, 200)
    // 只有单独一个的才有得放大比样子；几处合在一起的没有一个框
    const at = items.length === 1 && count === 1 && ['bow', 'big', 'charm', 'flower', 'tassel'].includes(type) ? items[0]! : undefined
    out.set(type, { type, fact: { part: STRAP_NAMES[type], count, made: 'other', ...(finish ? { finish } : {}), ...(type === 'beads' ? { many: true as const } : {}), ...(type === 'big' ? { about: true as const } : {}), ...(at?.box ? { box: at.box } : {}), ...(at?.box && at.outside ? { outside: true as const } : {}) } })
  }
  return out
}

/** 挂绳两家的清单：按类合计再比。珠子多少颗不比 */
export function matchStrapInventories(a: ViralPlaced[], b: ViralPlaced[]): { sure: ViralPlaced[]; disputes: ViralDispute[] } {
  const [x, y] = [groups(a), groups(b)]
  const sure: ViralPlaced[] = []
  const disputes: ViralDispute[] = []
  for (const type of TYPES) {
    const [one, other] = [x.get(type)?.fact, y.get(type)?.fact]
    const either = one ?? other
    if (!either) continue
    const loose = LOOSE.includes(type)
    if (type === 'beads' || (one && other && one.count === other.count)) {
      sure.push({ ...either, ...(either.finish || !other?.finish ? {} : { finish: other.finish }) })
      continue
    }
    if (one && other && loose && Math.min(one.count, other.count) >= 3 && Math.abs(one.count - other.count) <= aboutRoom(Math.max(one.count, other.count))) {
      sure.push({ ...one, count: Math.round((one.count + other.count) / 2), about: true })
      continue
    }
    const plain = ({ box: _box, outside: _outside, ...fact }: ViralPlaced): ViralFact => fact
    disputes.push({ part: either.part, ...(either.box ? { box: either.box, ...(either.outside ? { outside: true as const } : {}) } : {}), votes: [one, other].flatMap((fact) => (fact ? [plain(fact)] : [])), soft: true, ...(loose ? { loose: true as const } : {}) })
  }
  return { sure, disputes }
}
/** 「约几个」差多少算一样：三成，至少一个 */
export const aboutRoom = (count: number) => Math.max(1, Math.floor(count * 0.3))

/* ------------------------------------------------------------------ 多出来的东西 */

const STRAP_OWN = /\b(beads?|pearls?|balls?|crystals?|stones?|gems?|strings?|strands?|cords?|chains?|threads?|loops?|tails?|tassels?|charms?|pendants?|flowers?|roses?|petals?|leaf|leaves|bows?|ribbons?|drops?|rings?|clasps?|carabiners?|phones?|cases?|spacers?|caps?|hearts?|stars?)\b/i
const APART = /\b(loose|floating|detached|unattached|separate|fallen|stray|not (?:attached|joined|connected)|(?:in|between|on) (?:the |her |his )?(?:fingers?|fingertips?|air|table|palm|floor)|(?:second|another|two|extra|other) (?:phone )?(?:strap|phone)|necklace|bracelet|earrings?)\b/i
/** 挂绳自己的珠子、垂下来的线不算多出来的；散落的、第二条挂绳才算 */
export const strapExtra = (extra: string[]) => extra.filter((item) => APART.test(item) || !STRAP_OWN.test(item))

const COLOUR_WORDS = ['pink', 'green', 'white', 'blue', 'purple', 'yellow', 'red', 'black', 'gold', 'silver', 'clear', 'orange']
const PLACE_WORDS = ['left', 'right', 'top', 'bottom', 'finger', 'table', 'palm', 'air', 'floor']
/** 都说了颜色或位置却没有一个一样的，就不是同一颗 */
export function sameSpot(a: string, b: string) {
  const agree = (words: string[]) => {
    const [x, y] = [a, b].map((text) => words.filter((word) => new RegExp(`\\b${word}`, 'i').test(text))) as [string[], string[]]
    return !x.length || !y.length || x.some((word) => y.includes(word))
  }
  return agree(COLOUR_WORDS) && agree(PLACE_WORDS)
}

/* ------------------------------------------------------------------ 提问 */

const STRAP_COUNT = [
  'string of beads: a loop of beads whose two ends are both fixed at the top ring is ONE string, never two; count a string only when it starts at the top ring; the loops and tails of a bow are not strings.',
  'flower or flower cluster: flowers packed together at one place are ONE.',
  'bow: with its loops, its tails and whatever hangs at the end of the tails it is ONE.',
  'biggest bead: only a bead clearly bigger than all the others, usually one, at the lowest point.',
  'hanging charm: a figure or pendant hanging from the strap, not a bead and not a bow tail.',
  'small beads along the strings: never count them one by one. count is 1 as long as beads are there, 0 only when the string is bare.',
].join(' ')
const GOODS_MADE = 'made: "metal" = opaque shiny metal; "stone" = clear and faceted; "pearl"; "outline" = only a rim, you see through its empty middle; "pave" = a surface covered with tiny stones; "other" = resin, plastic, fabric, leather, glass and everything else, also when you cannot tell'

export function goodsInventoryPrompt(kind: GoodsKind, most: number, outline: string) {
  if (kind === 'phone_strap') {
    return [
      'All images show the same one real phone strap: strings of beads on a metal ring. Image 1 is the whole strap. Image 2 is it cut into four overlapping zones, enlarged. The rest are wider views. List what a shopper sees at first sight, by KIND. Do NOT list or count the small beads one by one.',
      `Allowed names for part, use exactly these words: ${TYPES.map((type) => `"${STRAP_NAMES[type]}"`).join(', ')}. Leave a name out when the strap has none. Use a name more than once only when the pieces look different (a pink rose cluster and a white flower), at most ${most} entries together.`,
      `How to count: ${STRAP_COUNT}`,
      'finish, for every entry: its colour and material in at most eight words, for example "gold metal", "pink and white resin roses with green leaves", "pink oval, half see-through". For the small beads: the main colours along the strings.',
      'shape: its outline in at most ten words. made is always "other" here, the material goes into finish.',
      'box: the box closely around that entry in Image 1 on a 0-1000 scale, left and right along its width, top and bottom along its height, with view 1. null for the strings, the small beads and for entries with count above 1.',
      'standouts: up to 3 things a shopper notices first, each in at most 14 words with its place on the strap, for example "large pink oval bead at the lowest point of the outer string". No bead counts.',
      strapBuild,
      'overall: one English sentence about the colours and the outline of the whole strap. No numbers.',
      'JSON: {"facts":[{"part":"","count":1,"made":"other","finish":"","shape":"","view":1,"box":{"left":0,"top":0,"right":0,"bottom":0}}],"standouts":[""],"build":"","overall":""}',
    ].join('\n')
  }
  return [
    `All images show the same one real product. Image 1 is its main part, enlarged. Image 2 is the main part cut into four overlapping zones, enlarged further. The rest are wider views. List every part a shopper can count, up to ${most} entries, the biggest first: openings, handles, buttons, zips, pockets, motifs of the pattern, charms, stones.`,
    'One entry per place. Put several pieces into one entry only when they are alike and form one row or one pair. A pattern that repeats all over is one entry with count 1.',
    'part: a short English name saying where it is and its outline, singular, WITHOUT a number and WITHOUT a material. Two entries never have the same name.',
    `count: how many of it at that place. ${GOODS_MADE};${outline}.`,
    'Leave out the inside, the back and everything you cannot see clearly.',
    'finish: only when made is "other": its material and colour in at most six words; "" when you cannot tell.',
    'shape: the outline of that entry in at most ten words.',
    'box: the box closely around that entry in Image 1 on a 0-1000 scale, left and right along its width, top and bottom along its height, with view 1. If it lies outside Image 1 or its edge cuts it off, give its box in Image 3 with view 3; null if it is in neither.',
    'standouts: up to 3 things of the product that rise above the rest or catch the eye first, each in at most 16 words with its number, its place and its size beside its neighbours. Empty list if there is none.',
    goodsBuild,
    'overall: one English sentence only about the outline, the main material and colour, and how it opens or is worn. No numbers.',
    'JSON: {"facts":[{"part":"","count":1,"made":"other","finish":"","shape":"","view":1,"box":{"left":0,"top":0,"right":0,"bottom":0}}],"standouts":[""],"build":"","overall":""}',
  ].join('\n')
}

const strapBuild = 'build: at most 65 words, only what you clearly see. (1) How many strings start at the top ring, does each hang as a closed loop, and which is longer? (2) For each string its rough colour sections from top to bottom, for example "pink, then green with gold, then pink"; say "a few dozen small beads", never an exact number. (3) Where the bow, the flowers and the biggest bead sit. (4) The colour of the metal ring.'
const goodsBuild = 'build: at most 70 words, only what you clearly see. (1) How the parts are joined to the body. (2) Where the parts that catch the eye sit. (3) The proportions of the body, height against width. (4) The size of the main parts beside each other, as width ratios you can measure.'
export const goodsBuildAsk = (kind: GoodsKind) => (kind === 'phone_strap' ? strapBuild : goodsBuild)

export function goodsDisputePrompt(parts: string[], kind: GoodsKind) {
  const strap = kind === 'phone_strap'
  return [
    `Image 1 has ${parts.length} numbered tile${parts.length > 1 ? 's' : ''}, each an enlargement from the same real ${nounOf(kind)}; Image 2 shows it whole.${strap ? ' Answer for the WHOLE strap in Image 2, the tile is only a closer look.' : ' In each tile judge ONLY what is inside the magenta frame.'} The names are guesses and may be wrong:`,
    parts.map((part, i) => `${i + 1}. ${part}`).join('\n'),
    strap ? `How to count: ${STRAP_COUNT}` : `count: how many of it are inside the frame. ${GOODS_MADE}.`,
    `there: true only if ${strap ? 'the strap really has it' : 'it really is inside the frame'}. sure: false when the picture is too blurred to tell, never guess.`,
    'JSON: {"tiles":[{"n":1,"there":true,"sure":true,"count":1,"made":"other"}]}',
  ].join('\n')
}

export function goodsLookPrompt(facts: ViralFact[], kind: GoodsKind, pieces: number, closer: boolean) {
  const noun = nounOf(kind)
  const strap = kind === 'phone_strap'
  return [
    `Close-up of a ${noun}. Look at ONE ${noun}, the one seen best, and report only what is really in THIS picture. It may be drawn wrong, so never answer from habit or from the names below.`,
    facts.length ? `Parts to look for on that one ${noun}:\n${facts.map((fact, i) => `${i + 1}. ${fact.part}`).join('\n')}` : '',
    facts.length ? `For each: clear = you see all places where it could be sharply, nothing hides them and the edge of the picture does not cut them off (otherwise clear is false, never count 0); count = how many you see. ${strap ? 'made is always "other".' : `${GOODS_MADE}.`}` : '',
    facts.length && strap ? `How to count: ${STRAP_COUNT} When part of the strap is behind a hand or the phone or turned away, clear is false for what could be there.` : '',
    closer ? 'Image 2 is the same picture, enlarged: use it for the small parts.' : '',
    facts.length ? 'state, for every part: "there" = it is there; "missing" = its place is clear but empty, then count is 0; "changed" = clearly another thing sits there, or it has melted into its neighbour. Another angle or blur is "there".' : '',
    strap
      ? `"extra": only a second phone strap, or a loose bead or thing that touches the strap nowhere. All beads, strings, flowers, bows and charms of this strap belong to it, also string ends and bow tails that hang down with a bead or drop at the end; so do its metal ring, the phone and the phone case. They are never extra. Fingers, nails, clothes and the background are not extra. Say colour and place of each. Empty list if there is nothing.`
      : `"extra": every loose thing in the hand, in the air or beside the ${noun} that does not belong there, such as a second ${noun}. ${pieces > 1 ? `The two ${noun}s belong there.` : `Only one ${noun} belongs there.`} Its own parts, the person, clothes, a phone it is used with and the background are not extra. Empty list if there is nothing.`,
    `JSON: {"parts":[{"n":1,"clear":true,"state":"there","count":0,"made":"other"}],"extra":[""]}`,
  ].filter(Boolean).join('\n')
}

export function goodsShapePrompt(facts: ViralFact[], shown: number[], kind: GoodsKind, standouts: string[], build: string, sibling: boolean, points: string[]) {
  const noun = nounOf(kind)
  const strap = kind === 'phone_strap'
  const beads = strap ? ' Never compare the number or the order of the small beads: they differ a little in every picture and that is "same".' : ''
  return [
    `${shown.length ? `Image 1 has numbered tiles, each an enlargement of one part of the REAL ${noun}; judge what is inside the magenta frame. Image 2` : 'Image 1'} is the REAL ${noun}, enlarged. What follows is ONE new picture of it, also enlarged. It may be drawn wrong.${beads}`,
    shown.length ? 'TILES:' : '',
    shown.map((i) => `${i + 1}. ${facts[i]!.part}`).join('\n'),
    shown.length ? 'For every tile find the same part in the new picture and compare only its OUTLINE and main colour. "different" = clearly another thing, for example a rose cluster that became a plain ball. "same" = it fits; another angle, light, blur or size is still the same. "unclear" = hidden, cut off or too small to tell.' : '',
    `STANDOUTS: up to 3 things of the real one that catch the eye first.${standouts.length ? ` An earlier look named these, it may be wrong: ${JSON.stringify(standouts)}.` : ''} For each, what = the thing, its place and its size beside its neighbours, in at most 14 words; then look at the new picture: "same" = it is there too; "different" = that place is clearly visible, but it is gone, tiny or another thing; "unclear" = turned away, hidden or too small to tell.`,
    `BUILD, one entry for each of the points below. In each first write "real" (what the real picture shows), then "seen" (what the new picture shows), only then decide "shape".${build ? ` An earlier look at the real one said, it may be wrong: ${JSON.stringify(build)}.` : ''} "real" in at most 14 words.`,
    strap
      ? 'what "connection": how many strings of beads start at the metal ring; a loop with both ends at the ring is ONE. "different" = clearly another number of strings, or a string that ends in the air or is joined nowhere.'
      : 'what "connection": how are the parts joined to the body? "different" = the new picture clearly joins them another way.',
    `what "place": where do ${strap ? 'the bow, the flowers and the biggest bead' : 'the parts that catch the eye'} sit? "different" = one of them is clearly at another place; ${strap ? 'a strap that swings, lies curved or shows its other side is "same"' : 'another angle is "same"'}.`,
    `what "thickness": ${strap ? 'are the strings thin rows of beads or thick ones' : 'how thick or thin is the body'}? "different" only when it is about twice as thick or as thin.`,
    `what "outline": the overall form of the whole ${noun}. "different" only when it is plain in both pictures; ${strap ? 'another way of hanging or lying is "same"' : 'another angle is "same"'}.`,
    `what "added": "different" = the new picture has a big part on it that the real one does not have${strap ? ' (another bow, another charm, a second strap)' : ''}, or one of its parts is drawn broken although nothing hides it.${strap ? ' Beads, string ends and bow tails that hang down belong to it.' : ''}`,
    'what "proportion": how big are the main parts beside each other? "different" only when it is off by more than a third and both face the camera in both pictures.',
    sibling ? `SIBLING: the very last image is an approved picture of the same ${noun} from the same video, never the new picture. Is it the same object? seen = what differs. "different" only when a shopper would think it is another one; another angle, light or size${strap ? ', or a few beads more or less,' : ''} is "same". nearer: which of the two is closer to the REAL one, "new" or "approved".` : '',
    'seen: in at most eight words, what is there in the new picture instead.',
    `JSON: {"tiles":[${shown.length ? '{"n":1,"shape":"same","seen":""}' : ''}],"standouts":[{"what":"","seen":"","shape":"same"}],"build":[${points.map((what) => `{"what":"${what}","real":"","seen":"","shape":"same"}`).join(',')}]${sibling ? ',"sibling":{"seen":"","shape":"same","nearer":"approved"}' : ''}}`,
  ].filter(Boolean).join('\n')
}
