/**
 * 挑图第二关：和真货并排放大比，只问「哪里不一样」。
 * 这里只有提示词和解析（纯函数）；裁图、调看图在 main/modules/viral-shoot/pickCheck.ts。
 */
import type { ViralKind } from './viralKinds'

export type PickBox = [number, number, number, number]
export type PickPiece = { box: PickBox; worn: boolean }

const NOUN: Record<string, string> = { earring: 'earring', necklace: 'necklace', bracelet: 'bracelet', anklet: 'anklet', ring: 'ring' }
export const pickNoun = (kind: ViralKind) => NOUN[kind] ?? 'piece of jewelry'

/** 框哪一块：耳环框整只；项链框吊坠连同旁边链子上的小件；手链框一整排花片；戒指框整只 */
const WHERE: Record<string, string> = {
  earring: 'One box for each separate earring, around the whole earring from its very top (post, ball, hook or hoop top) to its lowest tip.',
  necklace: 'One box: around the pendant together with every small charm, star, stone or motif on the chain near it, down to the lowest tip. Leave out the plain chain above them.',
  bracelet: 'One box: around the whole decorated row, from the first motif to the last. Leave out plain chain.',
  anklet: 'One box: around the whole decorated row, from the first motif to the last. Leave out plain chain.',
  ring: 'One box for each ring, around the whole ring including the band.',
}

export function pickLocatePrompt(kind: ViralKind) {
  const noun = pickNoun(kind)
  return `Find every ${noun} in this photo. ${WHERE[kind] ?? 'One box for each piece.'}
Boxes are [left, top, right, bottom] from 0 to 1000, relative to the full picture. Fit them tightly. Order them from the clearest, largest one to the least clear. Skip reflections and anything too small or blurred to see.
worn = it is on a body (ear, neck, wrist, finger), not held or lying.
Reply JSON: {"pieces":[{"box":[0,0,0,0],"worn":true}]}`
}

/** 答了，说一只都没看到。没回、答得不成样子的不算 */
export const pickSawNone = (raw: unknown) => {
  const list = (raw as { pieces?: unknown } | null)?.pieces
  return Array.isArray(list) && !list.length
}

export function parsePickPieces(raw: unknown): PickPiece[] {
  const list = (raw as { pieces?: unknown } | null)?.pieces
  if (!Array.isArray(list)) return []
  return list.flatMap((one) => {
    const box = (one as { box?: unknown })?.box
    if (!Array.isArray(box) || box.length !== 4) return []
    const [l, t, r, b] = box.map(Number) as PickBox
    if (![l, t, r, b].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) || r - l < 3 || b - t < 3) return []
    return [{ box: [l, t, r, b] as PickBox, worn: (one as { worn?: unknown }).worn === true }]
  })
}

/** 裁一块正方形：首饰占同样的比例，两张图才好比。戴着的耳环多留一点，耳垂边要看得到 */
export function pickCrop(box: PickBox, width: number, height: number, pad = 1.4) {
  const [l, t, r, b] = box.map((n, i) => (n / 1000) * (i % 2 ? height : width)) as PickBox
  const side = Math.max(8, Math.floor(Math.min(width, height, Math.max(r - l, b - t) * pad)))
  const at = (center: number, full: number) => Math.round(Math.min(full - side, Math.max(0, center - side / 2)))
  return { left: at((l + r) / 2, width), top: at((t + b) / 2, height), width: side, height: side }
}

export type PickSame = 'same' | 'different' | 'hidden' | 'unclear'
export type PickPart = { part: string; real: string; now: string; verdict: PickSame }
export type PickTable = { parts: PickPart[]; extra: string[] }

const SPECIAL: Record<string, string> = {
  earring: `- "how it sits on the ear" (only when the NEW one is worn): follow the metal between the top piece on the lobe and the part below. Is that post, wire or hook visible ON THE FRONT of the lobe skin, or does it go through the lobe and stay hidden BEHIND it? Say it for the REAL one and for the NEW one. If the REAL picture shows a bare ball or stud on the lobe with skin below it, a wire drawn over that skin is different.
- "the ring or post": closed ring, open hook, straight post; how thick; one band or several; extra bands or stumps behind the lobe.
- "where the motif sits": is the decoration fixed ON THE FRONT FACE of the hoop, with bare hoop still running on below or behind it, or does it HANG BELOW the lowest point of the hoop, or sit on a stud? Say it for the REAL one and for the NEW one.
- "both earrings" (when two are visible in the NEW picture): is each of them complete and the same design.`,
  necklace: `- "small pieces on the chain": for each side of the chain, name every star, stone or charm, in order, starting at the pendant. Say how far each one is from the pendant and from its neighbour, measured in pendant widths (touching / half a width / two widths).
- "what hangs below the pendant": each drop, its shape, its length and which spot it hangs from.`,
  bracelet: `- "the row": name every motif in order from one end to the other, with the number of stones in EACH motif, one by one. A worn bracelet hides the motifs behind the arm: those are hidden, not missing. But plain chain on the visible side, where the REAL one has motifs, is different.
- "the main motif": how many petals, loops, tails or wings, which are open and which are filled, and how many stones.`,
  ring: `- "the head": how many stones round the centre stone, their shape, one by one; the size of the centre stone against them.
- "the band": plain or with stones, how many bands. A ring drawn as a bracelet or a chain is different.`,
}

/** 近图里框到的换算回整张图；挑离原来那个框最近的，免得一对里两次都框成同一只。近图没框到就用原来的 */
export function nearestPiece(found: PickPiece[], piece: PickPiece, area: { left: number; top: number; width: number; height: number }, width: number, height: number): PickPiece {
  const back = found.map(({ box }) => ({
    box: box.map((n, i) => (i % 2 ? ((area.top + (n / 1000) * area.height) / height) * 1000 : ((area.left + (n / 1000) * area.width) / width) * 1000)) as PickBox,
    worn: piece.worn,
  }))
  const middle = ({ box }: PickPiece) => [((box[0] + box[2]) / 2) * width, ((box[1] + box[3]) / 2) * height] as const
  const [x, y] = middle(piece)
  const far = (one: PickPiece) => Math.hypot(middle(one)[0] - x, middle(one)[1] - y)
  return back.sort((a, b) => far(a) - far(b))[0] ?? piece
}

/** 前几张是真货、后几张是新图；一对的两只各一张 */
export type PickViews = { real: number; now: number }
export function pickViewsLine(kind: ViralKind, { real, now }: PickViews) {
  const noun = pickNoun(kind)
  const range = (from: number, count: number) => (count > 1 ? `Images ${from} and ${from + 1} are` : `Image ${from} is`)
  return `${range(1, real)} the REAL ${noun}, a photo of the product${real > 1 ? ' (the two pieces of the pair, from two angles)' : ''}. ${range(real + 1, now)} from a NEW picture that a computer drew of the same ${noun}${now > 1 ? ' (its two pieces; check both, a fault in either one counts)' : ''}. All are enlarged so that the ${noun} is about the same size.`
}

/** 逐部位写「真货是什么 / 图里是什么」。不给「像不像」这个选项：问像不像它总说像 */
export function pickComparePrompt(kind: ViralKind, views: PickViews = { real: 1, now: 1 }) {
  const noun = pickNoun(kind)
  return `${pickViewsLine(kind, views)} Computers often draw small parts wrong. Your job is to find where the two differ. Do not say whether they look alike.

First list the parts of the REAL ${noun}, from top to bottom (or from one end to the other): every ball, post, ring, link, charm, stone group, petal, loop, tail and drop. For each part write what you see in the REAL one, then look at the same spot of the NEW one and write what you see there. Write shape, plain metal or stones, how many, size against its neighbours, and where it is attached. Count one by one, never guess from the REAL one.
Always include these entries as well:
${SPECIAL[kind] ?? ''}
Then list everything in the NEW picture that is on or right next to the ${noun} and that the REAL one does not have: an extra stone, an extra link or charm, a second ring, a stump, another piece of jewelry of the same design.

verdict for each part:
- "different" = the part itself is made differently: another shape, another number, another place, another distance, missing, broken, or melted into something that cannot be made.
- "same" = the difference comes only from the camera angle, the turn or swing of the piece, light, reflections, colour of the light, or sharpness. A piece seen from the front looks narrower than one seen from the side. A left and a right earring may be mirror images.
- "hidden" = the part is behind skin, hair, fingers or cloth, or outside the picture, so it cannot be compared.
- "unclear" = it is in view but too blurred to tell.

Reply JSON only: {"parts":[{"part":"","real":"","new":"","verdict":"same|different|hidden|unclear"}],"extra":["what and where"]}`
}

const VERDICTS: PickSame[] = ['same', 'different', 'hidden', 'unclear']
const text = (value: unknown, max = 240) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** 没有部位、答得不成样子 = 没答上来，返回 null，绝不当合格 */
export function parsePickTable(raw: unknown): PickTable | null {
  const table = raw as { parts?: unknown; extra?: unknown } | null
  if (!table || !Array.isArray(table.parts)) return null
  const parts = table.parts.flatMap((one): PickPart[] => {
    const row = (one ?? {}) as Record<string, unknown>
    const verdict = text(row.verdict).toLowerCase() as PickSame
    const part = text(row.part, 80)
    return part && VERDICTS.includes(verdict) && text(row.new) ? [{ part, real: text(row.real), now: text(row.new), verdict }] : []
  })
  if (parts.length < 2 || parts.length < table.parts.length / 2) return null
  const extra = (Array.isArray(table.extra) ? table.extra : []).map((one) => text(typeof one === 'object' ? Object.values(one ?? {}).join(' ') : one)).filter((one) => one && !/^(none|nothing|no extra|n\/a|无|没有)\b/i.test(one))
  return { parts, extra }
}

/** 首饰有一截被裁到图外了：要放宽重裁，不然那一截等于没比 */
export const pickCutOff = (table: PickTable) => table.parts.some((one) => one.verdict === 'hidden' && /outside|out of (the )?(frame|picture|view)|cut off|cropped/i.test(one.now))

/** 大半看不见、看不清：没挑出毛病也不能算合格 */
export const pickBlind = (table: PickTable) => table.parts.filter((one) => one.verdict === 'hidden' || one.verdict === 'unclear').length > table.parts.length * 0.6

export const pickClaims = (table: PickTable) => [
  ...table.parts.filter((one) => one.verdict === 'different').map((one) => `${one.part}: the real one has ${one.real}; the new picture shows ${one.now}`),
  ...table.extra.map((one) => `extra in the new picture: ${one}`),
]

/** 上一步说不一样的，一条条拿回图上核一遍，分轻重：链节粗一点、爪子多一颗买家看不出来，不算画错 */
export function pickConfirmPrompt(kind: ViralKind, claims: string[], views: PickViews = { real: 1, now: 1 }) {
  const noun = pickNoun(kind)
  return `${pickViewsLine(kind, views)} Someone compared them and wrote the differences below. Check each one with your own eyes on the images. Look at the exact spot, count again.

${claims.map((claim, i) => `${i + 1}. ${claim}`).join('\n')}

For each one answer with one word:
- "wrong" = both show it clearly and a shopper would say this is not the same ${noun}. Only these count:
  a) another number of stones, petals, motifs, charms or drops;
  b) a decorative part is missing, extra, doubled, broken, melted together, or cannot be made;
  c) a decorative part has turned into another thing: a plain metal ball into a stone, a round stone into a pointed or square one, a flower or star into a plain stone, a pave star into a pave band, a plain link or connector into a pointed, sparkling or leaf-like piece;
  d) a decorative part sits somewhere else: on the other side, in another order, below instead of on the ring, or its distance is more than about one and a half times or less than about two thirds of the real distance (measure both in widths of the main motif, write both numbers);
  e) the whole hanging part is much shorter or longer: compare the drop from the hoop or stud down to the charm with the size of the charm, in both; under two thirds or over one and a half times is wrong;
  f) in plain, sharp view the catch, pin or hoop is broken: a stub sticks out, it is melted, or it is doubled;
  g) a post, wire or chain runs over the front of the earlobe where the REAL one shows bare skin there;
  h) it is another kind of jewelry.
- "small" = it is there, but it is still the same ${noun}: the shape, thickness or number of single chain links, jump rings, connectors and hinges; prongs and tiny metal beads that hold a stone; a part slightly bigger, broader or longer than its neighbours; the exact curve, notch or opening of a petal, loop or tail; surface texture, polish, engraving.
- "view" = it is explained by the camera angle, the turn or swing, a mirrored left and right piece, light, reflection, blur, or skin, hair, fingers or cloth covering it, or the claim is not true.
Reply JSON only: {"checks":[{"no":1,"see":"what the real one and the new one show at that spot","answer":"wrong|small|view"}]}`
}

export type PickGrade = 'wrong' | 'small' | 'view'
const GRADES: PickGrade[] = ['wrong', 'small', 'view']

/** 每条都要答到，漏一条 = 没答上来 */
export function parsePickConfirm(raw: unknown, count: number): PickGrade[] | null {
  const list = (raw as { checks?: unknown } | null)?.checks
  if (!Array.isArray(list)) return null
  const out: Array<PickGrade | undefined> = Array.from({ length: count })
  for (const one of list) {
    const { no, answer } = (one ?? {}) as { no?: unknown; answer?: unknown }
    const said = text(answer).toLowerCase() as PickGrade
    if (GRADES.includes(said)) out[Number(no) - 1] = said
  }
  const all = out.slice(0, count)
  return all.every((one) => one !== undefined) ? (all as PickGrade[]) : null
}
