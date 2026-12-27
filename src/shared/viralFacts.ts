/**
 * 数得清的特征：几条飘带、几颗大钻、是光面金属还是水钻、吊着的部分占多长、有没有多出来的东西。
 * 问「像不像」看图模型几乎总说一致（A-172 两条飘带变三条照样判一致）；所以只让它报看到几个，
 * 不告诉它该有几个，对不对由这里的程序比。
 */
import { viralKindSpec } from './viralKindSpec'
import { aboutRoom, goodsBuildAsk, goodsDisputePrompt, goodsInventoryPrompt, goodsLookPrompt, goodsShapePrompt, matchStrapInventories, sameSpot, strapExtra, type GoodsKind } from './viralGoodsFacts'
import { VIRAL_KIND_RULES, type ViralKind } from './viralKinds'

/** pave = 表面镶满小钻（A-105 镶钻的圈被说成光面） */
/** outline = 只有一圈边、中间是空的（D-16 的空心星变成实心星，数量和材质都没变，查不出来）；只有项链这类才问 */
export type ViralMade = 'stone' | 'pave' | 'metal' | 'outline' | 'pearl' | 'other'
/** part 只写位置和形状，不带数量和材质，免得提示答案 */
export type ViralFact = { part: string; count: number; made: ViralMade; /** 钻的颜色；只有项链问，两次说法一样才留 */ colour?: ViralColour; /** 浅浅一层颜色；两次说法一样才留 */ pale?: true; /** 珐琅、贝壳这类说不成钻也说不成金属的：什么材质、什么颜色 */ finish?: string; /** 轮廓长什么样：六个尖角的雪花被画成圆钻带圆爪，数量材质都对，查不出来（D-16） */ shape?: string; /** 数不准：约几个 */ about?: true; /** 几十颗小珠子：只看有没有，不数 */ many?: true }
type SeenPart = { clear: boolean; count: number; made: ViralMade; colour?: ViralColour; /** 浅的还是深的；没说就没有 */ pale?: boolean; /** 在，但已经不是那个样子 */ changed?: true } | undefined
const COLOURS = ['clear', 'blue', 'teal', 'green', 'pink', 'red', 'purple', 'yellow', 'black'] as const
export type ViralColour = (typeof COLOURS)[number]
export type ViralLook = { parts: SeenPart[]; /** 一对都看得清时，另一只的 */ second?: SeenPart[]; /** 最下面那块开始之前占整只长度的几成 */ share?: number; extra: string[] }
export type ViralDiff = { key: string; /** 给出图模型看的 */ fix: string; /** 给用户看的 */ text: string; /** 数量不对时数到几个 */ count?: number; /** 两个模型都说多出了东西，说的却不是同一样：一张不算，连着两张才算 */ unsure?: true }

export const MAX_FACTS = 5
/** 吊坠一圈常有好几颗单独的钻、光面小星，要全记下来：漏一样，出图照着漏、自检也不查（D-21） */
const maxFacts = (kind: ViralKind) => (kind === 'earring' ? MAX_FACTS : 12)
/** 吊着的部分长短差这么多，一眼就看得出链子变长或变短 */
export const SHARE_GAP = 0.17
/** 每条视频抽几张来数 */
export const LOOK_FRAMES = 4

const nounOf = (kind: ViralKind) => (kind === 'earring' ? 'earring' : viralKindSpec(kind).noun)
/** 装饰装在什么上面：耳圈、链子、戒圈 */
const carrierOf = (kind: ViralKind) => viralKindSpec(kind).carrier ?? 'main body'
const MADE = 'made: "stone" = transparent or faceted, you look into it; "metal" = opaque and shiny, a round metal ball shows one soft highlight and dark edges, and engraved, hammered or twisted metal is still metal, but only if NO stone is set in it: a metal star, flower or drop holding one stone is "stone"; "pave" = a surface covered with rows of many tiny stones; "pearl"; "other" = also when you cannot tell'
const OUTLINE = ' "outline" = a star, heart, flower or other shape made only of a metal rim, you see the background or skin through its empty middle; a plain round ring, loop or chain link is "metal", and a shape filled with metal is "metal"'
const madeWords = (kind: ViralKind) => (kind === 'earring' ? MADE : `${MADE};${OUTLINE}${wantsColour(kind) ? `;${COLOUR}` : ''}`)
const DROP = '"drop": three points [y,x] on a 0-1000 scale of the image along that same earring: its very top, the place where its lowest hanging piece (charm, bar, bow, stone) begins, its lowest tip. null if nothing hangs or you cannot see all three.'
/** 左上小白钻画成了蓝的，数量、材质都对，查不出来（D-21） */
const COLOUR = ' colour, only for "stone": "clear" (no colour of its own; white, grey or faint sky reflections are still clear), "blue", "teal", "green", "pink", "red", "purple", "yellow", "black"; a pale tint through the whole stone counts as that colour. "yellow" is also lemon or champagne with a faint greenish tinge; "green" only when it is plainly leaf or emerald green, never for a pale yellowish stone; "" when you cannot tell. Judge each stone by itself, never by the stones around it. pale, only for "stone": true = only a light tint, almost see-through (baby pink, lemon, lavender, ice blue); false = a deep, strong colour (emerald, ruby, sapphire, magenta, bright sky blue).'
const wantsColour = (kind: ViralKind) => kind === 'necklace'
const MADE_JSON = (kind: ViralKind) => `"made":"metal"${wantsColour(kind) ? ',"colour":"","pale":false' : ''}`
const wantsShare = (kind: ViralKind) => kind === 'earring'

/** 挂绳、其他商品另有一套问法，不提爪子、戒圈、扣头这些首饰话 */
const isGoods = (kind: ViralKind): kind is GoodsKind => !VIRAL_KIND_RULES[kind].jewelry

/** 链子会绕到手腕、脚踝后面，两侧的装饰看不全 */
const wraps = (kind: ViralKind) => VIRAL_KIND_RULES[kind].loops
const LARGEST = 'One entry must be the largest hoop, band or bar surface if there is one, count 1: is it "pave" or bare "metal"?'
/** 戴上以后只看得见戒面和两边的戒肩；戒圈下半截是光面的，拿它当标准，镶钻的戒肩（E-33）会被当成变款 */
const RING_BAND = 'One entry must be the visible upper part of the band right beside the ornament, both sides together, count 1: is it "pave" or bare "metal"? Do not list the lower half of the band, its inside or its opening: they are hidden when the ring is worn.'
/** C-24 两侧各三朵三颗钻的小花：按朵数，不按颗数 */
const REPEATED = 'Where the same small motif repeats along the chain, make one entry and count the motifs, not the stones inside them.'

/** 每个角落都要问到「没镶钻的金属小件」和「一颗还是几颗」：D-21 的光面小四角星漏了，一颗圆钻写成了一簇 */
const ZONES = 'Go through the zones one by one: upper left, upper right, lower left, lower right, then the very bottom, then what sits further out. In EVERY zone settle two things. First: which stones sit here, and is each place ONE stone or several? One round stone held by prongs is count 1; its facets, prongs and reflections are not more stones, and a stone at the tip of a bigger part is its own entry. Second: which small metal ornaments WITHOUT a stone sit here, such as a bare star, heart, leaf, flower or bow? They are grey and easy to miss between bright stones. A part seen in two zones is one entry.'

/** 最显眼的凸出件和尖角：A-67 清单只写「交叉纹圆圈、密镶小钻」，画成规整的编织纹也没拦住 */
const STANDOUTS = "standouts: now forget the hanging charm and look only at the main body, along its outer edge. Which up to 3 things rise above the rest of it? Each in at most 16 words with its number, its place and how it compares with its neighbours: a large stone in its own raised claws among smaller ones (\"two large round stones in raised claws on the outer side, about three times the small ones\"), pointed tips or crossing ends that reach beyond the outline (\"pointed ends of the crossing bands reach out beyond the rim\"). Only what you clearly see; empty list when the outline is smooth and all stones are alike."
/** 怎么连、谁比谁大多少：两颗各挂各的吊星画成上下一串，件数对所以没拦（A-168） */
/** 12-23 又漏三种：坠子本来直接焊在圈上，画成吊环挂着（A-277）；黑星跑进圈里面（A-34）；细圈画成粗管（A-285） */
const buildAsk = (kind: ViralKind) => (isGoods(kind) ? goodsBuildAsk(kind) : [
  'build: at most 70 words, only what you clearly see, in this order.',
  kind === 'necklace' ? '(0) Follow the chain down from the left and from the right: which ornaments sit on the left side only, which on the right side only, and at which piece do the two sides MEET? Ornaments that sit on one side of the chain are not part of the hanging column.' : '',
  '(1) How do the lower pieces hold on: fixed straight onto the body with no ring between, or dangling: each from its OWN ring side by side or overlapping one in front of the other, or in one chain where the lower hangs from the upper? How many rings hold them?',
  `(2) Where do the ornaments that do not hang sit: on the outer face of the ${carrierOf(kind)}, one after the other along it, or inside its opening?`,
  `(3) How thick is the ${carrierOf(kind)}: a fine wire, medium, or a thick tube or wide band?${kind === 'earring' ? ' For a hoop or huggie also its form seen from the side: a true circle, an oval, or straight sides with corners; and how wide the band is beside the diameter.' : ''}`,
  '(4) The size of the hanging and front pieces against each other (never the hoop, its width changes with the angle), as width ratios you can measure ("the large star is about 1.5 times as wide as the small one").',
].filter(Boolean).join(' '))
export const parseBuild = (raw: any) => String(raw?.build ?? '').replace(/\s+/g, ' ').trim().slice(0, 480)
/** 怎么连只有一家说了算会带着全错：D-16 右边链子上的空心星、小花被写成「依次垂下」，出图照着画成一串，三张全废。两家的话拿回来对着图改 */
export function viralBuildSettlePrompt(notes: string[], kind: ViralKind) {
  return [
    `The images show one real ${nounOf(kind)}, enlarged and whole. Earlier looks wrote these notes on how it is built; each may be wrong, and they may contradict each other: ${JSON.stringify(notes)}`,
    `Trace the real piece yourself, joint by joint, then write the notes again, correct. Leave out every statement you cannot see for yourself. ${buildAsk(kind)}`,
    'JSON: {"wrong_before":"what was wrong in the notes, few words","build":""}',
  ].join('\n')
}
export const parseStandouts = (raw: any): string[] => (Array.isArray(raw?.standouts) ? raw.standouts : []).map((item: unknown) => String(item ?? '').replace(/[.;]+/g, ',').replace(/\s+/g, ' ').replace(/,\s*$/, '').trim().slice(0, 140)).filter((item: string) => item && !/^(none|no|nothing|n\/a)\b/i.test(item)).slice(0, 3)

/** 耳环以外：先画一张完整的清单。图 1 主花放大（手链脚链是整件），图 2 分成四块再放大，图 3 起是整件 */
function viralInventoryPrompt(kind: ViralKind) {
  if (isGoods(kind)) return goodsInventoryPrompt(kind, maxFacts(kind), OUTLINE)
  const noun = nounOf(kind)
  return [
    `All images show the same one real ${noun}. Image 1 is ${wraps(kind) ? 'the whole piece' : 'its main part, enlarged'}. Image 2 is the main part cut into four overlapping zones, enlarged further. The rest are wider views. Make the complete inventory of everything on ONE ${noun} that a shopper can count, up to ${maxFacts(kind)} entries: the big parts, every single stone and every small metal ornament.`,
    ZONES,
    'One entry per place. Put several pieces into one entry only when they are alike and form one row or one matching left-and-right pair. A small star, flower or drop that holds one stone is ONE entry (made "stone"), its stone is not listed again.',
    'part: a short English name saying where it is and its outline, singular, WITHOUT a number and WITHOUT a material (good: "round accent at the upper left join", "four-point star on the left rim", "marquise at the lower left"). Two entries never have the same name.',
    `count: how many of it at that place. ${madeWords(kind)}.`,
    wraps(kind) ? REPEATED : '',
    `${kind === 'ring' ? RING_BAND : LARGEST} Rows of many tiny stones are "pave", never counted one by one. Leave out plain chain links, jump rings, connector loops, prongs, the back, the clasp, and everything you cannot see clearly.`,
    'finish: only when made is "other": its material and look in at most six words, for example "pale blue gradient enamel"; "" when you cannot tell.',
    'shape: the outline of that entry in at most ten words, how many tips or petals and whether they are pointed or round, for example "snowflake with six pointed tips, not round", "plain round, four small claws". Look closely: a small piece whose rim has pointed tips is a snowflake, star or flower, not a round stone.',
    `box: the box closely around that entry in Image 1 on a 0-1000 scale, left and right along its width, top and bottom along its height, with view 1. ${wraps(kind) ? 'If it lies outside Image 1, box is null.' : 'If it lies outside Image 1 or the edge of Image 1 cuts it off, give its box in Image 3 with view 3; null if it is in neither.'}`,
    STANDOUTS,
    buildAsk(kind),
    `overall: one English sentence only about ${kind === 'ring' ? 'the band and the outline of the ornament' : 'the chain (type, fineness, number of strands), the outline of the main part, and how the lowest part hangs'}. No stones, no small ornaments, no numbers.`,
    `JSON: {"facts":[{"part":"","count":1,${MADE_JSON(kind)},"finish":"","shape":"","view":1,"box":{"left":0,"top":0,"right":0,"bottom":0}}],"standouts":[""],"build":"","overall":""}`,
  ].filter(Boolean).join('\n')
}

export function viralFactsPrompt(kind: ViralKind = 'earring') {
  if (kind !== 'earring') return viralInventoryPrompt(kind)
  const noun = nounOf(kind)
  return [
    `The images show one real ${noun} design (often a pair, or one worn on an ear). List up to ${maxFacts(kind)} parts of ONE ${noun} that a shopper can count, the most striking first: what sits at the top, loops, ribbon tails, petals, large stones (one entry per group of the same shape), hanging charms, strands.`,
    'part: a short English name saying where it is and its outline, singular, WITHOUT a number and WITHOUT a material (good: "round end on the lobe", "ribbon tail below the knot").',
    `count: how many of it on ONE ${noun}. ${madeWords(kind)}.`,
    // A-36：清单只写「一颗星」，主钻没了、五个角剩三个都没拦住
    'A large stone set in the middle of a star, flower or other motif is its OWN entry, beside the motif. For a star or flower also make one entry for its pointed tips or petals and count them.',
    `${LARGEST} For a row of separate stones, go from one end of the row to the other and count every stone on the way, one by one: narrow, sunken or half-hidden ones squeezed between the large ones belong to the row too. When the row mixes sizes, make the smaller ones their own entry and count them too. Never count single tiny stones. Leave out the back, the clasp, and everything you cannot see clearly.`,
    DROP,
    STANDOUTS,
    buildAsk(kind),
    `JSON: {"facts":[{"part":"","count":1,${MADE_JSON(kind)}}],"drop":[[0,0],[0,0],[0,0]],"standouts":[""],"build":""}`,
  ].join('\n')
}

/** 清单里的一样，带着它在图 1 里的位置：两个人各列各的，靠位置对上号 */
export type ViralPlaced = ViralFact & { box?: number[]; /** 框在第 3 张图（更宽的那张）上：主花放大图里没有它 */ outside?: true }
export type ViralDispute = { part: string; box?: number[]; outside?: true; votes: ViralFact[]; /** 材质说法不同不算拿不准 */ soft?: true; /** 还是对不上就取中间，写「约几个」 */ loose?: true }
/** 写明 left、top 的框：只写四个数时 Gemini 会先写上下、后写左右，裁出来就歪了（D-21 实测）。以前的四个数也认 */
export const viralBox = (value: any) => {
  const list = Array.isArray(value) ? value : value && typeof value === 'object' ? [value.left, value.top, value.right, value.bottom] : []
  const box = list.length === 4 ? list.map(Number) : []
  return box.length === 4 && box.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && box[2]! > box[0]! && box[3]! > box[1]! ? box : undefined
}
/** 名字里带着「透明钻、银色」等于把答案告诉后面数的人 */
const plainPart = (part: string) => part.replace(/\b(clear|colou?rless|white|teal|blue|green|pink|red|purple|yellow|black|silver|gold(en)?|metal(lic)?|polished|faceted)(-tone[d]?|-colou?red)?\s+/gi, '').replace(/\b(gem)?stones?\b|\b(crystals?|gems?|zircons?|diamonds?|rhinestones?)\b/gi, 'accent').replace(/\baccent accent\b/gi, 'accent').trim() || part
export const parseViralInventory = (raw: any, kind: ViralKind): ViralPlaced[] => (Array.isArray(raw?.facts) ? raw.facts : []).flatMap((item: any) => {
  const box = viralBox(item?.box)
  const finish = String(item?.finish ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  // 光面的件不能带着「钻」字：素圈会长出钻
  const outline = String(item?.shape ?? '').replace(/[.;:]+/g, ',').replace(/\s+/g, ' ').trim().slice(0, 90)
  const shape = item?.made === 'stone' || item?.made === 'pave' ? outline : outline.split(/,\s*/).filter((part) => !/stone|crystal|gem|zircon|diamond|pav[eé]/i.test(part)).join(', ')
  return parseViralFacts({ facts: [item] }, kind).map((fact) => ({ ...fact, ...(shape ? { shape } : {}), ...(fact.made === 'other' && finish ? { finish } : {}), part: plainPart(fact.part), ...(box ? { box } : {}), ...(box && Number(item?.view) === 3 ? { outside: true as const } : {}) }))
}).slice(0, maxFacts(kind))

const wordsOf = (part: string) => new Set(part.toLowerCase().match(/[a-z]+/g) ?? [])
/** 离得多远（0 最近），太远返回 undefined。没标位置的看名字 */
function apart(a: ViralPlaced, b: ViralPlaced) {
  if (!a.box !== !b.box) return undefined
  if (!a.box || !b.box || a.outside !== b.outside) {
    const [x, y] = [wordsOf(a.part), wordsOf(b.part)]
    const shared = [...x].filter((word) => y.has(word)).length / Math.max(1, Math.min(x.size, y.size))
    return shared >= 0.6 ? 1 - shared : undefined
  }
  const middle = (box: number[]) => [(box[0]! + box[2]!) / 2, (box[1]! + box[3]!) / 2]
  const long = (box: number[]) => Math.max(box[2]! - box[0]!, box[3]! - box[1]!)
  const [p, q] = [middle(a.box), middle(b.box)]
  const [big, small] = [long(a.box), long(b.box)].sort((x, y) => y - x) as [number, number]
  // 圆环和它上面的小钻中心可能很近，大小差太多就不是同一样
  if (big > small * 3 && big > 200) return undefined
  const gap = Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!) / Math.max(70, small * 0.6)
  return gap <= 1 ? gap : undefined
}

const TIPS = /\b(three|four|five|six|seven|eight|nine|ten|\d+)[- ]?(?:[a-z]+[- ]){0,2}?(?:point|tip|corner|petal)/i
const NUMBERS = ['three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
/** 说了几个角、几片花瓣；没说是 0 */
const tipsOf = ({ part, shape = '' }: ViralFact) => {
  const said = TIPS.exec(`${part}; ${shape}`)?.[1]?.toLowerCase()
  return said ? (NUMBERS.indexOf(said) + 1 ? NUMBERS.indexOf(said) + 3 : Number(said)) : 0
}
/** 一家说四角、一家说五角：不知道哪个对，就不拿它卡画面，也不写给出图（检查时照着放大的真图比） */
const withoutTips = ({ shape: _shape, ...fact }: ViralPlaced): ViralPlaced => ({ ...fact, part: fact.part.replace(/\b(three|four|five|six|seven|eight|nine|ten|\d+)[- ](?:point(?:ed)?|tip(?:ped)?|petal(?:l?ed)?)\s+/i, '') })

/** 同一处毛病两家常归在不同的类：黑星跑进圈里，一家说位置不对，一家说多了一块（A-34） */
const JOINTS = ['connection', 'place', 'added']

/** 两份各自列的清单对一遍：位置、数量、材质、颜色都一样的定下来，别的拿去放大再看 */
export function matchInventories(a: ViralPlaced[], b: ViralPlaced[], kind: ViralKind): { sure: ViralPlaced[]; disputes: ViralDispute[] } {
  if (kind === 'phone_strap') return matchStrapInventories(a, b)
  const pairs = a.flatMap((x, i) => b.flatMap((y, j) => { const gap = apart(x, y); return gap === undefined ? [] : [{ i, j, gap: gap + (x.made === y.made ? 0 : 0.35) }] })).sort((x, y) => x.gap - y.gap)
  const [usedA, usedB] = [new Set<number>(), new Set<number>()]
  const sure: ViralPlaced[] = []
  const disputes: ViralDispute[] = []
  const plain = ({ box: _box, outside: _outside, ...fact }: ViralPlaced): ViralFact => fact
  const place = (x: ViralPlaced, y = x) => { const at = x.box ? x : y; return { box: at.box, ...(at.outside ? { outside: true as const } : {}) } }
  for (const { i, j } of pairs) {
    if (usedA.has(i) || usedB.has(j)) continue
    usedA.add(i)
    usedB.add(j)
    const [x, y] = [a[i]!, b[j]!]
    const agreed = x.count === y.count && (x.made === 'other') === (y.made === 'other') && (x.made !== 'other' || Boolean(x.finish || y.finish)) && sameMade(x.made, y.made, x.part, kind) && sameColour(x, y)
    if (agreed && tipsOf(x) && tipsOf(y) && tipsOf(x) !== tipsOf(y)) sure.push(withoutTips(x))
    else if (agreed) sure.push(x.made === 'other' ? { ...x, finish: x.finish ?? y.finish } : x.made === y.made && x.colour === y.colour && x.pale === y.pale ? x : { ...x, ...agreedColour(x, y) })
    else disputes.push({ part: x.part, ...place(x, y), votes: [plain(x), plain(y)] })
  }
  for (const [list, used] of [[a, usedA], [b, usedB]] as const) list.forEach((item, i) => { if (!used.has(i)) disputes.push({ part: item.part, ...place(item), votes: [plain(item)] }) })
  return { sure, disputes }
}

/** 对不上的几处各放大成一格，只问框里那一样，不说前面两次怎么答 */
export function viralDisputePrompt(parts: string[], kind: ViralKind) {
  if (isGoods(kind)) return goodsDisputePrompt(parts, kind)
  return [
    `Image 1 has ${parts.length} numbered tile${parts.length > 1 ? 's' : ''}, each a strong enlargement of one place on the same real ${nounOf(kind)}; Image 2 shows the whole part. In each tile judge ONLY what is inside the magenta frame. The names are guesses and may be wrong or invented:`,
    parts.map((part, i) => `${i + 1}. ${part}`).join('\n'),
    `there: true only if a separate stone or ornament of that outline really sits inside the frame; false for plain chain, a connector loop, a prong or a reflection. count: ONE or several? One round stone held by prongs is 1, its facets and prongs are not more stones. ${madeWords(kind)}. sure: false when the picture is too blurred to tell, never guess.`,
    `JSON: {"tiles":[{"n":1,"there":true,"sure":true,"count":1,${MADE_JSON(kind)}}]}`,
  ].join('\n')
}

/** 逐项问，漏一项就漏一种错：装的位置、粗细、多出来的件以前都没问过（A-34、A-285、A-280） */
const BUILD_POINTS: Record<string, string> = {
  connection: 'how the pieces hang', place: 'where the ornaments sit', thickness: 'how thick it is', outline: 'the overall form', added: '', proportion: 'size of the pieces beside each other',
}

/** 带扣的耳圈最容易画错：扣子没了变成闭合的戒指、圈压成一片、转一下变成耳钉（A-235、A-291） */
export const isHoopDesign = (design = '', kind: ViralKind = 'earring') => kind === 'earring' && /\b(hoops?|huggies?)\b/i.test(design)
  // 「不是圈」的耳钉、真货就开口带直针的不算
  && !/\b(not|no|without)\b[^.;,]{0,20}\b(hoops?|huggies?)\b|\bopen hoop|open-ended|\bC-shaped|\bstraight\b[^.;]{0,40}\bpost\b|^[^.;:]{0,60}\bstuds?\b/i.test(design)
/** 圈形耳环，真货开口的也算：视频里一样会长出铁丝把口封上（碎银子小耳圈，12-25 六条全是） */
export const isRingDesign = (design = '', kind: ViralKind = 'earring') => kind === 'earring' && /\b(hoops?|huggies?)\b/i.test(design)
  && !/\b(not|no|without)\b[^.;,]{0,20}\b(hoops?|huggies?)\b|^[^.;:]{0,60}\bstuds?\b/i.test(design)
/** 开口、带一根直针的圈；会合上的不算 */
export const isOpenRing = (design = '', kind: ViralKind = 'earring') => isRingDesign(design, kind) && !isHoopDesign(design, kind) && /\bposts?\b/i.test(design) && /\bopen\b/i.test(design) && !/\b(hing|clasp|latch|snap)/i.test(design)
const CLOSING = 'closing'

/** 没戴着的圈有没有真东西托住、夹住（用户 12-25：「违背物理规律」） */
export const HELD_PROMPT = `The picture shows loose hoop earrings that nobody wears, or one worn and one held. Judge only the ones that are NOT in an ear: could they really stay like this under gravity?
For EVERY loose earring one entry. "seen": in at most 25 words, what touches its lowest part and its top, and whether its lowest part is hidden behind something or fully visible.
"held": "yes" = its lowest part is hidden in a slit, in velvet or behind a finger that grips it; or two fingers clearly pinch it; or it hangs from a finger, bar or card hole by its top; or it lies tipped over on its side; "no" = the ring stands upright on its lower edge although its whole lower edge is visible in front of the skin, thumb, velvet or dish and nothing grips it; or it floats, sticks to a flat card or surface without going through it, or is linked into the other one; "unclear" otherwise.
JSON: {"earrings":[{"seen":"","held":"yes"}]}`
export const parseHeld = (raw: any): string[] | null => {
  const rows = Array.isArray(raw?.earrings) ? raw.earrings.filter((row: any) => ['yes', 'no', 'unclear'].includes(row?.held)) : []
  return rows.length ? [...new Set<string>(rows.filter((row: any) => row.held === 'no').map(() => HELD_FAULT))] : null
}
const HELD_FAULT = 'an earring stands or floats with nothing holding it: its lowest part must be gripped behind the finger or sunk in the velvet, or it must hang by its top'

/**
 * 只问圈。上面那张一次问十来件事，圈常被一眼带过：圈没了、画成双层，照样说一样。
 * 12-25 拿 46 张盲看过的图考过：单独问，12 张坏的拦下 9 张，34 张好的一张没误拦。图的顺序：真商品放大图、新画面
 */
export const HOOP_RING_PROMPT = `Image 1 is the REAL hinged hoop earring. Image 2 is a new picture of it that may be drawn wrong. Look only at the RING of the hoop, not at the ornament. For EVERY earring in image 2, one entry:
where: "worn" or "loose".
follow: trace the ring once around and say in at most 25 words what is really visible: front band, opening, back half, fastening, anything that sticks out.
ring: "good" = one single ring like the real one, also when its back half is hidden behind the lobe, a finger or the ornament by a natural angle; "double" = two rings or two walls side by side like a double band or a frame, where the real one is one band; "gone" = the earring is loose and turned so that the ring should be seen beside or behind the ornament, but there is none, only an ornament with a drop; "stud" = worn, sits flat on the lobe, and no part of the band reaches the lower edge of the lobe; "bent" = a U, drop or pointed shape where the real ring is round or oval; "extra" = a rod, wire or ball sticks out or floats beside it that the real one does not have; "closed" = a seamless finger ring although the place of the fastening is plainly visible.
JSON: {"earrings":[{"where":"","follow":"","ring":"good"}]}`
/** 开口带直针的圈戴着时，针该在耳洞里。常被画成一根针横在皮肤上，花纹再像也不能用（碎银子，12-25） */
export const POST_OUT_PROMPT = `The picture shows an earring worn in an ear: an open ring with a straight post at one end. Worn rightly the post is inside the lobe and cannot be seen from the front; a tiny stub right at the hole, shorter than the ring is thick, is fine.
First "seen": in at most 25 words, what lies between the upper end of the ring and the skin, and where the post goes.
"post": "hidden" = no post is seen, or only a tiny stub at the hole; "out" = a straight rod or needle is plainly seen lying on or floating in front of the lobe.
JSON: {"seen":"","post":"hidden"}`
export const parsePostOut = (raw: any): string[] | null =>
  raw?.post === 'hidden' ? [] : raw?.post === 'out' ? ['the straight post lies on the skin in front of the lobe; it must be inside the piercing and not seen at all, the ring starts right at the piercing'] : null

/**
 * 视频里圈有没有动着动着变样：12 格放大图一次看完。
 * 12-25 考过 46 条：原来的几样检查 16 条坏的只拦下 3 条，漏的都是圈上冒出针、多一层内圈、多出铁丝
 */
export const HOOP_TURN_TILES = 12
export const HOOP_TURN_PROMPT = `Image 1 is the REAL hoop earring. Images 2 and 3 show twelve moments of one video, tiles 1 to 12 in order, each enlarged around the jewelry. AI video often changes a hoop while it moves: find the tiles in which the metal can no longer be the same object as in tile 1.
First write "real": whether the real hoop is closed or stays open, and how it closes: the thin curved post that goes through the ear, the hinge, the catch or ball at its end, its inner side. All of these are part of it. They were hidden in tile 1 and may come into view when it is moved: that is "good". Two earrings of the pair that overlap, one seen through the other, are also "good".
Then for every tile look at EVERY earring in it, follow its ring once around, and give one entry:
ring: "good" = the same object, also from another angle, partly hidden by a finger, hair or the lobe, or in other light; "wire" = a needle, spike, rod, wire or small extra ring sticks out into the air, hangs down from it or stands loose beside it, and it cannot be the post, hinge or catch in its place on the ring; "inner" = a second wall, bar or band has appeared inside its opening, not the inner side of the band and not the other earring; "open" = the ring has come apart; "surface" = its pattern or stones became something else, for example small rough facets became wide smooth stripes, or a wide band became a thin wire; "number" = an earring more or fewer than in tile 1, or a new part hangs from it; "melted" = its form dissolves or runs into a finger; "unclear" = too blurred to tell.
what: at most ten words, only when it is not "good".
JSON: {"real":"","tiles":[{"n":1,"ring":"good","what":""}]}`
const TURN_FAULTS: Record<string, string> = {
  wire: '耳圈上冒出多余的针或铁丝', inner: '圈里多出一层', open: '耳圈散开了', surface: '花纹或钻变了样', melted: '耳环化掉了',
}
/** 每格一个毛病名，没毛病的不在里面。没答全 12 格算没答。number 不算：放大后另一只常在画面外，几只由数件那项管 */
export function parseHoopTurn(raw: any): Map<number, string> | null {
  const tiles = Array.isArray(raw?.tiles) ? raw.tiles : []
  if (new Set(tiles.map((tile: any) => Number(tile?.n))).size < HOOP_TURN_TILES) return null
  return new Map(tiles.flatMap((tile: any) => (TURN_FAULTS[tile?.ring] ? [[Number(tile.n), String(tile.ring)] as [number, string]] : [])))
}
/** 两次都说坏的格才算，至少两格：只闪一下的由别的检查剪掉。返回第一格坏的（从 1 数）、怎么坏、拿哪两格去复核 */
export function hoopTurnFault(seen: Map<number, string>[]): { tile: number; reason: string; show: [number, number] } | null {
  const both = seen.length < 2 ? [] : [...seen[0]!.keys()].filter((n) => seen.every((one) => one.has(n))).sort((a, b) => a - b)
  return both.length < 2 ? null : { tile: both[0]!, reason: TURN_FAULTS[seen[0]!.get(both[0]!)!]!, show: [both[Math.floor(both.length / 3)]!, both[Math.floor((both.length * 2) / 3)]!] }
}
/** 上面那一问会把原有的耳针、扣子当成多出来的：放大两格再问一次是不是真货本来就有的。72 条里 14 条坏的全留下，A-291 误判的全放过（12-25） */
export const HOOP_TURN_CONFIRM_PROMPT = `Image 1 is the REAL hoop earring. Image 2 is the first moment of a video of it. Images 3 and 4 are later moments of the same video. An inspector says that in image 3 or 4 the metal has something the real earring does not have. Inspectors often mistake a real part for a fault, so judge yourself.
Real parts that may appear when the hoop turns: ONE thin post, curved over its opening only if the real one is closed there, a hinge, a catch with its small ball or box, the smooth inner side of the band, a small seam. The other earring of the pair may be seen beside or through it. A blurred or shiny edge is no fault.
First "seen": in at most 40 words, everything in images 3 and 4 on, in and around each ring, piece by piece, and where it goes. Then judge:
"fault": "none" = every piece can be a real part in its real place; "spike" = a needle or rod ends free in the air outside the ring; "second" = there is one curved wire, wall or ring more than the real one has; "broken" = the ring is in pieces, or its closing part sits at a wrong place; "other_design" = its band width, pattern or stones are plainly another design than in image 2; "melted" = its shape dissolves.
"plain": 0 to 10, how plainly a shopper looking at the video would see it.
JSON: {"seen":"","fault":"none","plain":0}`
/** 买家看得出来（6 分起）才算 */
export function parseHoopTurnConfirm(raw: any): { bad: boolean } | null {
  const plain = Number(raw?.plain)
  return typeof raw?.fault === 'string' && raw.fault && Number.isFinite(plain) ? { bad: raw.fault !== 'none' && plain >= 6 } : null
}
/**
 * 吊坠、手链有没有一开头就换了一件：整张画面里它只占一小块，比款式那一问看不出来。
 * D-22 的天鹅首帧图是对的，视频第一帧就成了长脖子、大蓝钻、多一颗玫红钻，照样判「一致 0.94」（12-27）
 */
export const pieceTurnPrompt = (kind: ViralKind) => `Image 1 is the REAL ${nounOf(kind)}. Image 2 is the approved photo a video was made from, enlarged around the jewelry. Images 3 and 4 show twelve moments of that video, tiles 1 to 12 in order, enlarged the same way. AI video often swaps the piece for a similar one, sometimes already in tile 1: find the tiles in which it can no longer be the object of image 2.
First "real": describe the main piece in images 1 and 2 in at most 60 words: its outline, how long each part is beside the others (neck, wing, drop), how many large stones, and WHERE each coloured or largest one sits.
Then for every tile describe the same things as you see them there, and only then judge:
piece: "same" = the same object, also turned, swinging, partly hidden, softer, or its stones flashing white or dark in the light; "other" = a shopper would see another design: another outline or proportion of the parts, a large coloured stone that is gone, has moved, became much bigger or got plainly another strong colour, a part more or fewer, stones that became bare or dark metal; "unclear" = too small, blurred, turned away or cut off to tell.
Small stones that only look blurred or paler are "same". Never answer from habit: compare the places one by one.
what: at most twelve words, only when it is "other".
JSON: {"real":"","tiles":[{"n":1,"seen":"","piece":"same","what":""}]}`
/** 哪几格换了样。没答全 12 格算没答 */
export function parsePieceTurn(raw: any): Set<number> | null {
  const tiles = Array.isArray(raw?.tiles) ? raw.tiles.filter((tile: any) => ['same', 'other', 'unclear'].includes(tile?.piece)) : []
  if (new Set(tiles.map((tile: any) => Number(tile.n))).size < HOOP_TURN_TILES) return null
  return new Set(tiles.filter((tile: any) => tile.piece === 'other').map((tile: any) => Number(tile.n)))
}
/** 两次都说换了样的格，至少两格才算 */
export function pieceTurnFault(seen: Set<number>[]): { tile: number; show: [number, number] } | null {
  const both = seen.length < 2 ? [] : [...seen[0]!].filter((n) => seen.every((one) => one.has(n))).sort((a, b) => a - b)
  return both.length < 2 ? null : { tile: both[0]!, show: [both[Math.floor(both.length / 3)]!, both[Math.floor((both.length * 2) / 3)]!] }
}
/** 挑两格放大，和首帧图再并排看一次：角度、反光、糊了一点都不算 */
export const pieceTurnConfirmPrompt = (kind: ViralKind) => `Image 1 is the REAL ${nounOf(kind)}. Image 2 is the approved photo a video was made from. Images 3 and 4 are moments of that video. All are enlarged around the jewelry. An inspector says the piece in image 3 or 4 is no longer the object of image 2. Inspectors often mistake an angle, a reflection or softness for a change, so judge yourself.
First "seen": in at most 60 words, go through image 2 and then images 3 and 4, place by place: outline, length of each part, where the large and the coloured stones sit and how big they are.
"other": true only when the differences are in the object itself and an angle, light or blur cannot explain them.
"plain": 0 to 10, how plainly a shopper who knows the real piece would see it.
"reason": the difference in at most 25 Simplified Chinese characters, "" when none.
JSON: {"seen":"","other":false,"plain":0,"reason":""}`
export function parsePieceTurnConfirm(raw: any): { bad: boolean; reason: string } | null {
  const plain = Number(raw?.plain)
  return typeof raw?.other === 'boolean' && Number.isFinite(plain) ? { bad: raw.other && plain >= 6, reason: String(raw.reason ?? '').trim().slice(0, 40) } : null
}
const RING_FAULTS: Record<string, string> = {
  double: 'the hoop must be one single band, not two rings side by side', gone: 'the open ring of the hoop must be seen behind the ornament', stud: 'it must be a hoop whose band goes around under the ear lobe, not a stud lying flat on it',
  bent: 'the ring must be as round as the real one, not a U or a drop', extra: 'no rod, wire or ball may stick out or float beside the ring', closed: 'the hoop must show its hinge and fastening, not a seamless finger ring',
}
/** 没按格式回答返回 null */
export function parseHoopRing(raw: any): string[] | null {
  const list: any[] = Array.isArray(raw?.earrings) ? raw.earrings : []
  return list.length && list.every((one) => one?.ring === 'good' || String(one?.ring) in RING_FAULTS) ? list.map((one) => one.ring as string).filter((ring) => ring !== 'good') : null
}
/** 两次都说圈有毛病才算；说的不是同一种，照第一次的写 */
export const hoopRingFaults = (seen: string[][]) => (seen.length >= 2 && seen.every((one) => one.length) ? [...new Set(seen[0])].map((ring) => RING_FAULTS[ring]!) : [])

/** 清单上的小件、最显眼的凸出件，和新画面逐件比形状。图的顺序：真商品的放大格子（有才给）、真商品放大图、新画面 */
export function viralShapePrompt(facts: ViralFact[], shown: number[], kind: ViralKind, standouts: string[] = [], build = '', /** 最后还有一张同一条片子里已经定稿的 */ sibling = false, /** 是带扣的耳圈 */ hoop = false) {
  if (isGoods(kind)) return goodsShapePrompt(facts, shown, kind, standouts, build, sibling, Object.keys(BUILD_POINTS))
  const carrier = carrierOf(kind)
  return [
    `${shown.length ? `Image 1 has numbered tiles, each an enlargement of one small piece of the REAL ${nounOf(kind)}; judge what is inside the magenta frame. Image 2` : 'Image 1'} is the REAL ${nounOf(kind)}, enlarged. What follows is ONE new picture of it, also enlarged. It may be drawn wrong.`,
    shown.length ? 'TILES:' : '',
    shown.map((i) => `${i + 1}. ${facts[i]!.part}`).join('\n'),
    !shown.length ? '' : 'For every tile find the piece at the same place in the new picture and compare only its OUTLINE: how many tips or petals, pointed or round, solid or open, its own pointed rim or just round claws around a round stone. "different" = clearly another outline, for example a pointed snowflake, star or flower that became a round stone in round claws, or the other way round. "same" = the outline fits; another angle, light, blur, size or number of facets is still the same. "unclear" = hidden, cut off or too small to tell.',
    `STANDOUTS: on the real picture find up to 3 things of its main body that rise above the rest: a large stone in its own raised claws among smaller ones, pointed tips or crossing ends that reach beyond the outline.${standouts.length ? ` An earlier look named these, it may be wrong: ${JSON.stringify(standouts)}.` : ''} Empty list when its outline is smooth and all stones are alike. For each, what = number, place and size beside its neighbours, in at most 14 words; then look at the new picture: "same" = it sticks out there too, about as large beside its neighbours; "different" = that side is clearly visible, but it is gone, has shrunk to the size of its neighbours, lies flat, or became a regular pattern; "unclear" = turned away by the angle, hidden or too small to tell. Another number is "different" only when all of them could be seen.`,
    `BUILD, one entry for each of the points below. In each first write "real" (what the real picture shows), then "seen" (what the new picture shows), only then decide "shape".${build ? ` An earlier look at the real one said, it may be wrong: ${JSON.stringify(build)}.` : ''} "real" in at most 14 words.`,
    `what "connection": on the real picture, is each lower piece fixed straight onto the body with no ring between, does it dangle from its own ring, so that several overlap or swing apart, or do they form one chain, the lower one held by the upper one?${kind === 'necklace' ? ' Which ornaments sit on the left or right side of the chain, and at which piece do the two sides meet?' : ''} "different" = the new picture clearly joins them another way, puts a ring or loop where the real one has none, or shows another number of rings.`,
    `what "place": where do the ornaments that do not hang sit on the real one: on the outer face of the ${carrier}, one after the other along it, or inside its opening? "different" = in the new picture one of them clearly sits elsewhere, floats inside the opening, or has lost its hold.`,
    `what "thickness": is the ${carrier} on the real one a fine wire, medium, or a thick tube or wide band, compared with the ornaments and stones on it? "different" only when the new one is clearly of another class, about twice as thick or as thin; a flat band seen from its edge is "unclear".`,
    'what "outline": the overall form of the whole piece: a ring that closes behind or a flat strip, round, oval, or angular with corners. For a hoop say whether it is a true circle. "different" only when it is plain in both pictures, for example a round hoop drawn as a long narrow bar, a rectangle or a stretched oval although its side is turned to the camera; a circle narrowed only by the angle, with the front face turned to the camera, is "same".',
    `what "added": "different" = the new picture has a solid part on the piece that the real one does not have (a disc, a second ring, a wedge, a bar, another star), or one of its pieces is drawn broken or half missing although nothing hides it. Small claws, the hinge and the fastening behind it are fine.`,
    `what "proportion": how wide are the main pieces beside each other (for example the lower charm beside the upper one, or beside the piece on the front)? Never use the width of the hoop, ring or band: it changes with the angle. Estimate both pictures; "different" only when a ratio is off by more than a third and both pieces face the camera in both pictures. A large stone and the motif that holds it are such a pair too: a main stone that shrank to the size of the small ones is "different". A piece turned sideways is "unclear".`,
    hoop ? 'what "closing": how the hoop itself is built on the real one: its depth as a ring, its inner side, and where the hinge and the fastening sit. "different" = the whole ring can be seen in the new picture and it is a closed seamless finger ring with no fastening, or a flat disc or wire behind the front motif instead of a ring with depth, or a stud with a straight post, or, worn in the ear, a flat ornament lying on the lobe like a stud with no band seen going around under or behind the lobe, or the ring runs in front of the lobe without going through it, or its opening became a U, a drop or a pointed egg where the real one is a round or oval ring, or a rod, wire, pin or ball sticks out or floats beside the ring that the real one does not have, or the ornament sits at another place on the ring than on the real one (for example at the bottom instead of the front). Follow the whole ring once around, on BOTH earrings when two are shown, before you decide. "unclear" = a finger or hair hides that part.' : '',
    sibling ? 'SIBLING: the very last image is an approved picture of the same piece from the same video, never the new picture. Is the piece in the new picture the same object: same thickness, same number of pieces, same form of each? seen = what differs. "different" only when a shopper would think it is another piece; another angle, light or size in the picture is "same". nearer: which of the two is closer to the REAL one, "new" or "approved".' : '',
    'seen: in at most eight words, what is there in the new picture instead.',
    `JSON: {"tiles":[${shown.length ? '{"n":1,"shape":"same","seen":""}' : ''}],"standouts":[{"what":"","seen":"","shape":"same"}],"build":[${[...Object.keys(BUILD_POINTS), ...(hoop ? [CLOSING] : [])].map((what) => `{"what":"${what}","real":"","seen":"","shape":"same"}`).join(',')}]${sibling ? ',"sibling":{"seen":"","shape":"same","nearer":"approved"}' : ''}}`,
  ].filter(Boolean).join('\n')
}
export type ViralShapes = { /** 清单第几样 → 画成了什么 */ tiles: Map<number, string>; /** 没了、变平了的凸出件 */ standouts: string[]; /** 连法、位置、粗细、大小比例变了：哪一项 → 该怎样、画成了怎样 */ build: Map<string, string>; /** 和同一条片子里定稿的那张不是同一件 */ sibling?: string }
/** 一排三颗以上的小钻都还在，只是看着一样高：轻微差别，不是变款（A-111）。单独一颗高出来的大钻、少了的、变成金属的照样算 */
const levelRow = (what: string, seen: string) => /^(three|four|five|six|[3-9])\b.*\bstones\b/i.test(what) && /\bstones\b.*\b(uniform(ly)?|even(ly)?|alike|row)\b/i.test(seen) && !/\b(no|missing|gone|fewer|metal|without|only)\b/i.test(seen)
/** 没按格式回答返回 null */
export function parseViralShapes(raw: any, shown: number[], /** 商品图上本来就有凸出件；给了定稿那张 */ asked: { standouts?: boolean; sibling?: boolean; hoop?: boolean } = {}): ViralShapes | null {
  if (!Array.isArray(raw?.standouts) || !Array.isArray(raw.build)) return null
  // 问了的每一项都要有「一样 / 不一样 / 看不清」：漏答不能当成没毛病
  const answered = (item: any) => ['same', 'different', 'unclear'].includes(item?.shape)
  const tiles: any[] = Array.isArray(raw.tiles) ? raw.tiles : []
  if (shown.some((i) => !tiles.some((tile) => Number(tile?.n) === i + 1 && answered(tile)))) return null
  const points: Record<string, string> = { ...BUILD_POINTS, ...(asked.hoop ? { [CLOSING]: 'how the hoop is built and fastened' } : {}) }
  if (Object.keys(points).some((what) => !raw.build.some((item: any) => item?.what === what && answered(item)))) return null
  if (raw.standouts.some((item: any) => !answered(item)) || (asked.standouts && !raw.standouts.length) || (asked.sibling && !answered(raw.sibling))) return null
  const said = (value: unknown, most: number) => String(value ?? '').replace(/\s+/g, ' ').replace(/[.;\s]+$/, '').trim().slice(0, most)
  const wrong = (list: any): any[] => (Array.isArray(list) ? list : []).filter((item) => item?.shape === 'different')
  return {
    tiles: new Map(wrong(raw.tiles).filter((tile) => shown.includes(Number(tile.n) - 1)).map((tile) => [Number(tile.n) - 1, said(tile.seen, 80)])),
    build: new Map(wrong(raw.build).filter((item) => item.what in points && (item.what === 'added' ? said(item.seen, 9) : said(item.real, 9))).map((item) => [item.what as string, item.what === 'added' ? `the real piece has no such part and none is broken; the picture shows ${said(item.seen, 80)}` : `${points[item.what]} must be: ${said(item.real, 120)}${said(item.seen, 80) ? `; the picture shows ${said(item.seen, 80)}` : ''}`])),
    standouts: wrong(raw.standouts).filter((item) => said(item.what, 9) && !levelRow(said(item.what, 120), said(item.seen, 80))).map((item) => `it must have: ${said(item.what, 120)}${said(item.seen, 80) ? `; the picture shows ${said(item.seen, 80)}` : ''}`),
    // 新的这张反而更像真的，就不照旧的那张打回
    ...(raw.sibling?.shape === 'different' && raw.sibling.nearer !== 'new' && said(raw.sibling.seen, 9) ? { sibling: `it must be the very same piece as in the approved photo of this video; the difference: ${said(raw.sibling.seen, 120)}` } : {}),
  }
}
/** 一处毛病都没说 */
export const viralShapesFine = (one: ViralShapes) => !one.tiles.size && !one.standouts.length && !one.build.size && !one.sibling
/** 两家都看到的才算：小件要是同一样；凸出件各有各的说法，两家都说有变样就算，照第一家的写 */
export function viralShapeFaults(seen: ViralShapes[], facts: ViralFact[]) {
  const tiles = [...(seen[0]?.tiles ?? [])].filter(([i]) => seen.every((one) => one.tiles.has(i))).map(([i, shows]) => `${facts[i]!.part}: wrong outline, it must be ${facts[i]!.shape || 'exactly as in the product photo'}${shows ? `; the picture shows ${shows}` : ''}`)
  const build = [...(seen[0]?.build ?? [])].filter(([what]) => seen.every((one) => one.build.has(what) || (JOINTS.includes(what) && JOINTS.some((other) => one.build.has(other))))).map(([, line]) => line)
  return [...tiles, ...build, ...(seen.length && seen.every((one) => one.standouts.length) ? seen[0]!.standouts : []), ...(seen.length && seen.every((one) => one.sibling) ? [seen[0]!.sibling!] : [])]
}

/** 三次里两次一样才留。两次都没看到的去掉；定不下来的进 unsure 提醒人看，不编 */
export function settleDisputes(disputes: ViralDispute[], raw: any): { facts: ViralPlaced[]; unsure: string[] } {
  const facts: ViralPlaced[] = []
  const unsure: string[] = []
  disputes.forEach(({ part, box, outside, votes, soft, loose }, i) => {
    const tile = (Array.isArray(raw?.tiles) ? raw.tiles : []).find((item: any) => Number(item?.n) === i + 1)
    const seen = tile?.sure === true
    if (seen && tile.there === false && votes.length < 2) return
    const count = countOf(tile?.count)
    const all = [...votes, ...(seen && tile.there === true && count ? [{ part, count, made: madeOf(tile.made), ...factColour(tile) }] : [])]
    const pick = <T>(values: T[]) => values.find((value) => values.filter((other) => other === value).length >= 2)
    const same = pick(all.map((vote) => vote.count))
    // 花、挂件数得不一样多：取中间写「约几个」，不整项丢
    const middle = !same && loose && all.length >= 2 ? all.map((vote) => vote.count).sort((x, y) => x - y)[Math.floor((all.length - 1) / 2)] : undefined
    const agreed = same ?? middle
    const about = middle || votes.some((vote) => vote.about)
    const made = pick(all.map((vote) => vote.made))
    const finish = made === 'other' ? votes.find((vote) => vote.finish)?.finish : undefined
    if (!agreed || (!soft && (!made || (made === 'other' && !finish)))) unsure.push(part)
    if (!agreed) return
    const shape = votes.find((vote) => vote.made === made && vote.shape)?.shape
    const colour = made === 'stone' ? pick(all.flatMap((vote) => vote.colour ?? [])) : undefined
    const pale = colour && all.filter((vote) => vote.colour === colour && vote.pale).length >= 2
    facts.push({ part, count: agreed, made: made ?? 'other', ...(about ? { about: true as const } : {}), ...(colour ? { colour } : {}), ...(pale ? { pale: true as const } : {}), ...(finish ? { finish } : {}), ...(shape ? { shape } : {}), ...(box ? { box } : {}), ...(outside ? { outside } : {}) })
  })
  return { facts, unsure }
}

const TOLD_BY_LIST = /\b(stones?|crystals?|gems?|zircons?|diamonds?|pearls?|clusters?|pav[eé]|accents?|row|two|three|four|five|six|seven|eight|several|many|few|tiny)\b|\d/i
const A_FEW_DOZEN = 'a few dozen, not an exact number'
/** 描述直接由核对过的清单写成，不会出现「清单一颗、描述一簇」。整句话里提到钻、数量的小句去掉，以清单为准 */
export function viralDesignFromFacts(overall: string, facts: ViralFact[], /** 有定不下来的小件时，不说「别的都没有」 */ whole = true, /** 最显眼的凸出件、怎么连和大小比例 */ notes: string[] = []) {
  const lead = overall.replace(/\s+/g, ' ').split(/(?<=[.;])\s+/).map((sentence) => sentence.replace(/[.;]\s*$/, '').split(/,\s*|\s+(?=with\b)/).filter((part) => part.trim() && !TOLD_BY_LIST.test(part)).join(', ').replace(/, with\b/g, ' with').replace(/^(and|with|while)\s+/i, '')).filter(Boolean).map((line) => `${line}.`).join(' ').slice(0, 260)
  const line = (fact: ViralFact) => `${fact.part}: ${fact.many ? A_FEW_DOZEN : `${fact.about ? 'about' : 'exactly'} ${fact.count === 1 ? 'one' : fact.count}`}${fact.made === 'metal' ? ', bare polished metal without any stone' : MADE_EN[fact.made] || fact.finish ? `, ${MADE_EN[fact.made] || fact.finish}` : ''}${COLOUR_EN(fact)}${fact.shape ? ` (outline: ${fact.shape})` : ''}`
  return `${lead} ${whole ? 'Complete list of its parts' : 'Its parts'}: ${facts.map(line).join('; ')}.${whole ? ' Nothing else sits on it: no further stone, star, flower or charm.' : ''}${notes.map((note) => ` ${note.replace(/[.\s]+$/, '')}.`).join('')}`.trim()
}

/** pieces：画面里本来就该有几件；closer：后面还跟一张吊坠的放大图 */
export function viralLookPrompt(facts: ViralFact[], kind: ViralKind = 'earring', pieces = 1, closer = false) {
  if (isGoods(kind)) return goodsLookPrompt(facts, kind, pieces, closer)
  const noun = nounOf(kind)
  const both = kind === 'earring' && pieces > 1 && facts.length > 0
  return [
    `Close-up of a ${noun}. Look at ONE ${noun}, the one seen best${both ? ' (the other one of the pair goes into "second")' : ''}, and report only what is really in THIS picture. It may be drawn wrong, so never answer from habit or from the names below.`,
    facts.length ? `Parts to count on that one ${noun}:\n${facts.map((fact, i) => `${i + 1}. ${fact.part}`).join('\n')}` : '',
    facts.length ? `For each: clear = you see that place sharply and nothing hides it, and the edge of the picture does not cut it off (then clear is false, never count 0); count = how many you see, follow each one from its start to its end; ${madeWords(kind)}.` : '',
    closer ? 'Image 2 is the same picture, enlarged around the pendant: use it for the small parts, and Image 1 for what sits further up on the chain. Go through the list one by one, also the smallest. A bare prong, dot or bump where a star, flower or stone should be is count 0, with clear true.' : '',
    facts.length && kind !== 'earring' ? 'state, for every part: "there" = it is there with that outline; "missing" = the place is clear but empty or shows only a prong, dot or bump, then count is 0; "changed" = something sits there but with another outline, or melted into its neighbour.' : '',
    facts.length && wraps(kind) ? `Motifs that sit along the chain can run on behind the ${kind === 'bracelet' ? 'wrist' : 'ankle'} or under a fold: if you cannot see the whole group, from the plain chain on one side to the plain chain on the other, clear is false for it.` : '',
    both ? '"second": the same list for the OTHER earring of the pair, looked at on its own; they may differ, never copy the first list. Empty list if that earring is hidden or not clear.' : '',
    wantsShare(kind) ? DROP : '',
    `"extra": every small loose thing in the fingers, in the air or hanging beside the ${noun} that does not belong there: a bead, stone, ball, ${noun} back, a second chain. ${pieces > 1 ? `The two ${noun}s of the pair belong there.` : `Only one ${noun} belongs there.`}${wraps(kind) ? ' Its own clasp and short extension chain with an end tag belong to it.' : ''} ${kind === 'ring' ? 'Nails,' : 'Finger rings, nails,'} hair, clothes and the background are not extra. Empty list if there is nothing.`,
    `JSON: {"parts":[{"n":1,"clear":true,${kind === 'earring' ? '' : '"state":"there",'}"count":0,${MADE_JSON(kind)}}]${both ? ',"second":[{"n":1,"clear":true,"count":0,"made":"metal"}]' : ''}${wantsShare(kind) ? ',"drop":[[0,0],[0,0],[0,0]]' : ''},"extra":[""]}`,
  ].filter(Boolean).join('\n')
}

const madeOf = (value: unknown): ViralMade => (value === 'stone' || value === 'pave' || value === 'metal' || value === 'outline' || value === 'pearl' ? value : 'other')
const colourOf = (value: unknown, made: unknown, pale?: unknown) => (made === 'stone' && COLOURS.includes(value as ViralColour) ? { colour: value as ViralColour, ...(typeof pale === 'boolean' && value !== 'clear' ? { pale } : {}) } : {})
/** 清单里只记「浅」：深的不写，照原来的说法 */
const factColour = (item: any) => { const { colour, pale } = colourOf(item?.colour, item?.made, item?.pale) as { colour?: ViralColour; pale?: boolean }; return colour ? { colour, ...(pale ? { pale: true as const } : {}) } : {} }
const countOf = (value: unknown) => (Number.isInteger(value) && Number(value) >= 0 && Number(value) < 100 ? Number(value) : undefined)

/** aspect = 宽 / 高 */
export function viralShare(drop: unknown, aspect = 1) {
  const points = Array.isArray(drop) && drop.length === 3 ? drop.map((point) => (Array.isArray(point) ? point.map(Number) : [])) : []
  if (points.length !== 3 || points.some((point) => point.length !== 2 || point.some((n) => !Number.isFinite(n) || n < 0 || n > 1000))) return undefined
  const length = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, (a[1]! - b[1]!) * aspect)
  const [above, below] = [length(points[0]!, points[1]!), length(points[1]!, points[2]!)]
  return above + below > 60 && above > 5 && below > 5 ? above / (above + below) : undefined
}

export function parseViralFacts(raw: any, kind: ViralKind = 'earring'): ViralFact[] {
  return (Array.isArray(raw?.facts) ? raw.facts : []).flatMap((fact: any) => {
    const part = String(fact?.part ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
    const count = countOf(fact?.count)
    return part && count ? [{ part, count, made: madeOf(fact?.made), ...factColour(fact) }] : []
  }).slice(0, maxFacts(kind))
}

/** 没按格式回答返回 null */
export function parseViralLook(raw: any, facts: ViralFact[], aspect = 1): ViralLook | null {
  if (!raw || typeof raw !== 'object' || (facts.length && !Array.isArray(raw.parts)) || (!facts.length && !Array.isArray(raw.extra))) return null
  // 清单上有的每一样都要有回答：漏了几样、整个空着，不能当成没毛病
  const answered = (item: any) => item && (item.state === 'missing' || item.clear === false || countOf(item.count) !== undefined)
  if (facts.some((_, i) => !answered(raw.parts.find((item: any) => Number(item?.n) === i + 1)))) return null
  const partsOf = (list: unknown): SeenPart[] => facts.map((_, i) => {
    const part = (Array.isArray(list) ? list : []).find((item) => Number(item?.n) === i + 1)
    const count = part?.state === 'missing' ? 0 : countOf(part?.count)
    return count === undefined ? undefined : { clear: part.clear === true, count, made: madeOf(part.made), ...colourOf(part.colour, part.made, part.pale), ...(part.state === 'changed' ? { changed: true as const } : {}) }
  })
  return {
    parts: partsOf(raw.parts),
    ...(Array.isArray(raw.second) && raw.second.length ? { second: partsOf(raw.second) } : {}),
    share: viralShare(raw.drop, aspect),
    extra: (Array.isArray(raw.extra) ? raw.extra : []).map((item: unknown) => String(item ?? '').trim().slice(0, 80)).filter((item: string) => item && !/^(none|no|nothing|n\/a)\b/i.test(item)),
  }
}

/** 4 个以内一个都不能差；更多的容易数错，差两个或三成以内不算。戒指主石外圈看得很清楚：9 颗以内最多差一颗，再多差两颗或一成五 */
/** 尖角、花瓣、飘带就那么几个，五个变六个一眼看得出（A-36 五角星画成六角）；首帧图上不许差 */
const FEW = /\b(points?|tips?|petals?|wings?|leaf|leaves|loops?|tails?)\b/i
const sameCount = (a: number, b: number, kind: ViralKind, part = '') => {
  if (Math.max(a, b) <= 8 && FEW.test(part)) return a === b
  const most = Math.max(a, b)
  const room = kind === 'ring' ? (Math.min(a, b) <= 9 ? 1 : Math.max(2, most * 0.15)) : Math.max(2, most * 0.3)
  return a === b || (Math.min(a, b) > 4 && Math.abs(a - b) <= room)
}
/** 戒指、手链的部位名里常顺带写 ring、link（「heart on the ring」）：只看这一块自己叫什么，不然空心心形变实心也放过 */
const isRound = (part: string, kind: ViralKind) => (kind === 'ring' || wraps(kind)
  ? /\b(rings?|loops?|hoops?|links?|bails?|clasps?|circles?|bands?|shanks?|shoulders?)( surface)?$/i.test(part.split(/\s+(?:on|at|of|in|to|around|below|above|beside|near|between|along|right|left)\b/i)[0]!.trim())
  : /\b(rings?|loops?|hoops?|links?|bails?|clasps?|circles?)\b/i.test(part))
/** 镶满小钻和水钻常混着叫，不算错；和光面金属就差远了 */
const sameMade = (a: ViralMade, b: ViralMade, part = '', kind: ViralKind = 'earring') => a === b || a === 'other' || b === 'other' || [a, b].sort().join() === 'pave,stone'
  // 圆环、链扣中间本来就是空的，叫哪个都对
  || ([a, b].sort().join() === 'metal,outline' && isRound(part, kind))

/** 挨着的颜色常混着叫，灯光一黄白钻也发黄：都不算错 */
const NEAR_COLOURS = ['blue,teal', 'green,teal', 'pink,red', 'pink,purple', 'blue,purple', 'clear,yellow']
type Tint = { colour?: ViralColour; pale?: boolean }
/** 浅柠檬黄常被叫成绿色（D-22 中间那颗照着写成 green，全画成翠绿）；浅色在视频里看着像透明的也正常。浅的变成浓的才算变 */
const sameColour = (a: Tint, b: Tint, /** a 是画面里看到的、b 是清单 */ seen = false) => {
  if (!a.colour || !b.colour) return true
  if ((a.pale && b.pale === false) || (b.pale && a.pale === false)) return false
  return a.colour === b.colour || NEAR_COLOURS.includes([a.colour, b.colour].sort().join()) || (Boolean(a.pale || b.pale) && [a.colour, b.colour].sort().join() === 'green,yellow') || (seen && Boolean(b.pale) && a.colour === 'clear')
}
/** 两家说得不一样的，只留说得一样的那部分 */
const agreedColour = (a: ViralFact, b: ViralFact) => ({ colour: a.colour === b.colour ? a.colour : undefined, pale: a.colour === b.colour && a.pale && b.pale ? a.pale : undefined })
const COLOUR_EN = ({ colour, pale }: Pick<ViralFact, 'colour' | 'pale'>) => (!colour ? '' : colour === 'clear' ? ', clear and colourless' : pale ? `, very pale ${colour}, almost clear` : `, ${colour}`)
const COLOUR_ZH: Record<ViralColour, string> = { clear: '透明的', blue: '蓝色', teal: '蓝绿色', green: '绿色', pink: '粉色', red: '红色', purple: '紫色', yellow: '黄色', black: '黑色' }

const MADE_EN: Record<ViralMade, string> = { stone: 'stone', pave: 'covered with rows of tiny stones', metal: 'plain polished metal, not a stone', outline: 'a hollow metal rim with an empty see-through middle, never filled in', pearl: 'pearl', other: '' }
const MADE_ZH: Record<ViralMade, string> = { stone: '水钻', pave: '镶满小钻', metal: '光面金属', outline: '空心的金属边', pearl: '珍珠', other: '别的材质' }
const factLine = (fact: ViralFact) => `${fact.part}: ${fact.many ? A_FEW_DOZEN : `${fact.about ? 'about' : 'exactly'} ${fact.count}`}${MADE_EN[fact.made] ? `, ${MADE_EN[fact.made]}` : ''}${COLOUR_EN(fact)}`
export const viralFactLines = (facts: ViralFact[]) => facts.map(factLine).join('; ')

export const extraDiff = (extra: string[]): ViralDiff => ({ key: 'extra', fix: `remove what does not belong there: ${extra.join(', ')}`, text: `画面里多出了东西（${extra[0]}）` })

/** 说法不同、其实是同一样东西的归成一个词 */
const SAME_THING: Array<[RegExp, string]> = [
  [/^(chain|strand|link|necklace|wire|thread|string|cord)$/, 'chain'],
  [/^(bead|ball|pearl|stone|gem|gemstone|crystal|rhinestone|diamond)$/, 'bead'],
  [/^(back|backing|clutch|stopper|nut)$/, 'back'],
  [/^(earring|hoop|stud|huggie)$/, 'earring'],
  [/^(pendant|charm)$/, 'pendant'],
  [/^(clasp|hook|closure)$/, 'clasp'],
]
/** 大小、颜色、材质、位置和「一段、一截」都不是东西本身 */
const NOT_THING = /^(a|an|the|one|two|three|its|her|their|another|other|extra|second|third|additional|separate|single|small|tiny|little|large|big|long|short|thin|thick|fine|round|oval|loose|partial|stray|visible|blurry|dangling|hanging|possible|clear|transparent|translucent|white|black|red|blue|green|pink|dark|light|bright|shiny|silver|gold|golden|rose|metal|metallic|plastic|colou?red|colou?r|toned?|like|upper|lower|top|bottom|left|right|middle|center|edge|side|corner|and|or|with|of|from|for|jewelry|piece|part|segment|section|end|bit|fragment|item|object|thing|element)$/
function thingsIn(text: string) {
  const words = (value: string) => (value.toLowerCase().match(/[a-z]+/g) ?? []).map((word) => (/(ss|us)$/.test(word) ? word : word.replace(/(ch|sh|x)es$/, '$1').replace(/s$/, ''))).filter((word) => !NOT_THING.test(word))
  // 「珠子在耳环旁边」说的是珠子：先只看位置词前面那一段
  const head = words(text.split(/\b(?:on|at|in|near|behind|beside|between|below|above|under|around|along|against|next|to|touching|held|lying|attached|visible|hanging|dangling|sitting|floating)\b/i)[0]!)
  const things = (head.length ? head : words(text)).map((word) => SAME_THING.find(([rule]) => rule.test(word))?.[1] ?? word)
  // 耳堵不是耳环，头发丝不是链子
  return new Set(things.includes('back') ? ['back'] : things.includes('hair') ? ['hair'] : things)
}
/** 同类的件：材质一样，名字里说的是同一样东西 */
function alike(a: ViralFact, b: ViralFact) {
  const theirs = thingsIn(b.part)
  return sameMade(a.made, b.made) && [...thingsIn(a.part)].some((thing) => theirs.has(thing) && thing !== 'accent')
}
export type ViralDoubt = { part: string; about: 'count' | 'made' | 'colour' | 'shape' }
/** 真商品和新画面放一起，说明可疑的是哪一处、哪方面，同一个规则两边各看一遍 */
export const viralPairPrompt = (doubts: ViralDoubt[], share: boolean, reals: number, kind: ViralKind) => [
  `${reals > 1 ? `The first ${reals} images are` : 'Image 1 is'} the REAL ${nounOf(kind)}. The last image is NEW and should show the same design; it may be drawn wrong. Look at ONE ${nounOf(kind)} in each.`,
  doubts.length ? `Someone suspects a difference at these places, and may be right or wrong:\n${doubts.map(({ part, about }, i) => `${i + 1}. ${part} (suspected: ${{ count: 'the number', made: 'stone or bare metal', colour: 'the colour of the stone, also pale against deep', shape: 'the outline' }[about]})`).join('\n')}\nThe names are loose, one place may have been given two names. For each place first set one rule that fits the REAL photo (what counts as one, what does not), then use exactly that rule for REAL and for NEW: count, following each piece from its start to its end, and say what it is made of. ${madeWords(kind)}. Rope-like, twisted or beaded metal that glitters is still metal.` : '',
  doubts.length ? 'answer: "different" = you see this place clearly in both and the thing itself is not the same, also when one petal, point, tail or stone is added or gone; "same" = the same thing, only the angle, light, reflection, softness or the name differ; "hidden" = in one of them it is covered, turned away, cut off by the edge or too small to tell. Never agree or object out of habit.' : '',
  // 花是整条合计的：第五朵在手后面、背面时，别把「看得见四朵」当成少一朵
  doubts.length && kind === 'phone_strap' ? 'Flowers, bows, charms and strings are counted over the whole strap. When NEW shows fewer, find in REAL which one is lacking and where it sits. "different" only when that very spot is in plain view in NEW and is empty or holds another thing; when the spot is behind a hand, the phone or a bigger flower, on the side turned away or outside the picture, the answer is "hidden".' : '',
  share ? '"drop": for REAL and for NEW three points [y,x] on a 0-1000 scale of that image: the very top of the whole earring; the top of the lowest hanging charm or stone ITSELF, below every small ring that carries it; its lowest tip. The same rule in both. full = in both pictures the whole earring is in view, nothing hides its top, and it hangs straight, not tilted toward or away from the camera.' : '',
  `JSON: {"parts":[${doubts.length ? '{"n":1,"rule":"","real":0,"new":0,"real_made":"","new_made":"","answer":"different|same|hidden"}' : ''}]${share ? ',"drop":{"real":[[0,0],[0,0],[0,0]],"new":[[0,0],[0,0],[0,0]],"full":true}' : ''}}`,
].filter(Boolean).join('\n')
/** 确认了的是哪几处（从 0 数）、长短是不是真变了。嘴上说不同、写出来的数和材质却一样，不算。漏答返回 null */
export function viralPairFaults(raw: any, doubts: ViralDoubt[], share: boolean, [real, now]: [number, number], kind: ViralKind) {
  const list = (Array.isArray(raw?.parts) ? raw.parts : []) as any[]
  const answers = doubts.map((_, i) => list.find((item) => Number(item?.n) === i + 1))
  if (answers.some((one) => !['different', 'same', 'hidden'].includes(one?.answer)) || (share && !raw?.drop)) return null
  const parts = new Set(doubts.flatMap(({ part, about }, i) => {
    const one = answers[i]!
    if (one.answer !== 'different') return []
    const [a, b] = [countOf(one.real), countOf(one.new)]
    if (about === 'count') {
      if (a === undefined || b === undefined || sameCount(a, b, kind, part)) return []
      // 一排小钻多一颗少一颗，买家看不出（A-111 圈上四颗、五颗）；尖角、花瓣、飘带差一个都算
      return Math.min(a, b) >= 4 && Math.abs(a - b) === 1 && !FEW.test(part) && ['stone', 'pave'].includes(madeOf(one.real_made)) ? [] : [i]
    }
    return about === 'made' && sameMade(madeOf(one.real_made), madeOf(one.new_made), part, kind) ? [] : [i]
  }))
  const [a, b] = [viralShare(raw?.drop?.real, real), viralShare(raw?.drop?.new, now)]
  return { parts, share: share && raw.drop.full === true && Boolean(a && b && Math.abs(a - b) > SHARE_GAP) }
}

/** 只有一家列的件，大半叠在另一件同类的上面：同一处叫了两个名字，拿掉 */
export function withoutDoubles(all: ViralPlaced[], /** 只有一家列的 */ lone: string[]) {
  const inside = (a: number[], b: number[]) => (Math.max(0, Math.min(a[2]!, b[2]!) - Math.max(a[0]!, b[0]!)) * Math.max(0, Math.min(a[3]!, b[3]!) - Math.max(a[1]!, b[1]!))) / Math.max(1, (a[2]! - a[0]!) * (a[3]! - a[1]!))
  const doubled = all.filter((one) => lone.includes(one.part) && all.some((other) => other !== one && one.box && other.box && one.outside === other.outside && alike(one, other) && inside(one.box, other.box) > 0.6))
  return all.filter((one) => !doubled.includes(one))
}
/** 两家都提到的多出来的东西，用第一家的说法 */
export const sameExtra = (own: string[], other: string[], /** 挂绳上珠子多：颜色、位置说得不一样的不是同一颗 */ kind?: ViralKind) => {
  if (kind === 'phone_strap') {
    const [mine, theirs] = [strapExtra(own), strapExtra(other)]
    return mine.filter((item) => theirs.some((second) => sameSpot(item, second) && [...thingsIn(item)].some((thing) => thingsIn(second).has(thing))))
  }
  const seen = new Set(other.flatMap((item) => [...thingsIn(item)]))
  return own.filter((item) => [...thingsIn(item)].some((thing) => seen.has(thing)))
}

const tone = ({ pale }: Tint) => (pale === undefined ? '' : pale ? 'pale ' : 'deep ')
const toneZh = ({ pale }: Tint) => (pale === undefined ? '' : pale ? '浅' : '深')
/** 哪几样小到看不清 */
export const viralUnseen = (look: ViralLook, facts: ViralFact[]) => facts.filter((_, i) => look.parts[i] && !look.parts[i]!.clear).map((fact) => fact.part)

/** 和真实商品比，差在哪。看不清的不算 */
export function viralLookDiffs(look: ViralLook, facts: ViralFact[], share?: number, kind: ViralKind = 'earring', /** 首帧图：尖角、花瓣一个都不能差。视频里会糊，照旧 */ strict = false, /** 戴着 */ worn = false): ViralDiff[] {
  const { label } = viralKindSpec(kind)
  const diffs: ViralDiff[] = []
  const countFits = (seen: number, fact: ViralFact) => (fact.many ? seen > 0 : fact.about ? seen > 0 && Math.abs(seen - fact.count) <= aboutRoom(Math.max(seen, fact.count)) : sameCount(seen, fact.count, kind, strict ? fact.part : ''))
  facts.forEach((fact, i) => {
    // 一对里有一只不对就算，取不对的那只（A-125 只看了好的那只）
    const wrong = (part: SeenPart) => part?.clear && (!countFits(part.count, fact) || !sameMade(part.made, fact.made, fact.part, kind) || !sameColour(part, fact, true) || (part.changed && !fact.many))
    const seen = [look.parts[i], look.second?.[i]].find(wrong)
    if (!seen) return
    // 一圈重复的小花，戴着时总有一两朵绕到背面：少看到几朵不算，少一半以上才算（C-24）
    if (worn && wraps(kind) && fact.count >= 4 && seen.count < fact.count && seen.count >= fact.count / 2 && sameMade(seen.made, fact.made, fact.part, kind) && !seen.changed) return
    if (!countFits(seen.count, fact)) diffs.push(fact.many ? { key: `count${i}`, fix: `${factLine(fact)}; the picture shows a bare string`, text: `${label}上的珠子不见了` } : { key: `count${i}`, count: seen.count, fix: `${factLine(fact)}; the picture shows ${seen.count}`, text: `${label}有一处本来是 ${fact.count} 个，变成了 ${seen.count} 个（${fact.part}）` })
    else if (sameMade(seen.made, fact.made, fact.part, kind) && sameColour(seen, fact, true)) diffs.push({ key: `shape${i}`, fix: `${factLine(fact)}; the picture shows something with another outline there`, text: `${label}有一处变了样（${fact.part}）` })
    else if (sameMade(seen.made, fact.made, fact.part, kind)) diffs.push({ key: `colour${i}`, fix: `${factLine(fact)}; the picture shows a ${tone(seen)}${seen.colour} one`, text: `${label}有一颗钻本来是${toneZh(fact)}${COLOUR_ZH[fact.colour!]}，变成了${toneZh(seen)}${COLOUR_ZH[seen.colour!]}（${fact.part}）` })
    else diffs.push({ key: `made${i}`, fix: `${factLine(fact)}; the picture shows ${seen.made}`, text: `${label}有一处本来是${MADE_ZH[fact.made]}，变成了${MADE_ZH[seen.made]}（${fact.part}）` })
  })
  // 同一处同类的件叫法不同（飘带、丝带末端）：一个多数了、一个少数了，加起来一样多就没变（D-12）。耳环的清单已经对着真图数过两遍，不用
  if (kind !== 'earring' && !isGoods(kind)) {
    const seenOf = (diff: ViralDiff) => (diff.count === undefined ? 0 : diff.count - facts[Number(diff.key.slice(5))]!.count)
    const counts = diffs.filter((diff) => diff.count !== undefined)
    for (const more of counts.filter((diff) => seenOf(diff) > 0)) {
      const less = counts.find((diff) => seenOf(diff) === -seenOf(more) && diffs.includes(diff) && alike(facts[Number(diff.key.slice(5))]!, facts[Number(more.key.slice(5))]!))
      if (less) diffs.splice(0, diffs.length, ...diffs.filter((diff) => diff !== more && diff !== less))
    }
  }
  if (share && look.share && Math.abs(look.share - share) > SHARE_GAP) {
    const longer = look.share > share
    diffs.push({ key: 'share', fix: `the part above the lowest hanging piece must be ${Math.round(share * 100)}% of the whole length but is ${Math.round(look.share * 100)}%: make the chain or connector ${longer ? 'shorter' : 'longer'}`, text: `${label}吊着的链子变${longer ? '长' : '短'}了` })
  }
  const extra = kind === 'phone_strap' ? strapExtra(look.extra) : look.extra
  if (extra.length) diffs.push(extraDiff(extra))
  return diffs
}

/** 清单上数清的几颗钻（2～9 颗），款式描述里没写对数目的，照写出来；都写对了返回空 */
const NUMBER_WORDS = ['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
export function missingStoneCounts(design: string, facts: ViralFact[]) {
  const groups = facts.filter(({ made, count }) => made === 'stone' && count >= 2 && count <= 9)
  return groups.some(({ count }) => !new RegExp(`\\b(${count}|${NUMBER_WORDS[count]})\\b`, 'i').test(design)) ? groups.map(({ part, count }) => `${part}: exactly ${count}`).join('; ') : ''
}

/** 列清单的说几个、是什么，别的回答独立再数：两次对得上才留下；对不上的整条丢掉，不拿不确定的去卡画面 */
export function settleViralFacts(listed: ViralFact[], looks: Array<ViralLook | null>): ViralFact[] {
  return listed.flatMap((fact, i) => {
    const votes = [fact, ...looks.flatMap((look) => (look?.parts[i]?.clear && look.parts[i]!.count ? [look.parts[i]!] : []))]
    const pick = <T>(values: T[]) => values.find((value) => values.filter((other) => other === value).length >= 2)
    const count = pick(votes.map((vote) => vote.count))
    if (count === undefined) return []
    const colour = pick(votes.flatMap((vote) => vote.colour ?? []))
    const pale = colour && votes.filter((vote) => vote.colour === colour && vote.pale).length >= 2
    return [{ part: fact.part, count, made: pick(votes.map((vote) => vote.made)) ?? 'other', ...(colour ? { colour } : {}), ...(pale ? { pale: true as const } : {}) }]
  })
}

/** 每张抽帧里两个模型都看到的问题，合成一条结论：数量、材质、长短要连着在两张里都不对；多出来的东西，两家说的是同一样一张就算，说的不一样要连着两张都有 */
export function viralLookVerdict(frames: Array<{ sec: number; diffs: ViralDiff[] }>) {
  const keys = new Set(frames.flatMap((frame) => frame.diffs.map((diff) => diff.key)))
  const bad = [...keys].flatMap((key) => {
    const at = frames.flatMap((frame, i) => (frame.diffs.some((diff) => diff.key === key) ? [i] : []))
    const diffAt = (i: number) => frames[i]!.diffs.find((diff) => diff.key === key)!
    const first = key === 'extra' ? at.find((i) => !diffAt(i).unsure || at.includes(i + 1)) : at.length >= 2 ? at[0] : undefined
    return first === undefined ? [] : [{ first, diff: diffAt(first) }]
  }).sort((a, b) => a.first - b.first)[0]
  return bad ? { key: bad.diff.key, reason: bad.diff.text, goodUntilSec: bad.first ? frames[bad.first - 1]!.sec : 0 } : null
}

/** 字幕是我们后加的：有字显示不出来是字体的事，重拍视频没用，只留给人看（A-172 因此白拍 4 条，12-25） */
export const isCaptionGarbled = (problem: { kind?: string; text: string }) =>
  problem.kind !== 'covered' && /字幕|caption|subtitle/i.test(problem.text) && /乱码|错字|缺字|方块|garbled|broken|unreadable|missing (letter|glyph|character)/i.test(problem.text)

/** 我们自己加的字幕前后两句不一样，不是毛病（A-41、A-105 的好视频因此白重做） */
export const isCaptionSwitch = (problem: { kind?: string; text: string }) =>
  problem.kind !== 'covered' && /字幕|caption|subtitle/i.test(problem.text) && /变|不同|不一|切换|更换|换成|chang|switch|differ/i.test(problem.text) && !/乱码|错字|重叠|挡|遮|水印|garbled|overlap/i.test(problem.text)
