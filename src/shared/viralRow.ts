/**
 * 手链、脚链戴着时，正面那一排小件从左到右怎么排（C-24：真货左右各 3 簇，三张首图全画成各 2 簇，外面接光链子，12-25）。
 * 只写「6 簇、1 个蝴蝶结」画不对：要告诉出图的顺序，查的时候也按顺序对，绕到背面看不见的不算少。
 */

export type ViralRowItem = { name: string; /** 大钻几颗；没有是 0 */ stones: number }
export type ViralRow = { items: ViralRowItem[]; /** 这一排占整圈的百分之几 */ covers: number }

export type SeenRowItem = { kind: number; stones?: number }
export type SeenRow = { items: SeenRowItem[]; /** 最外面那一件再往外，肢体边缘以内，还看得见光链子 */ leftChain: boolean; rightChain: boolean }

/** 三件以上才算一排；再多一张图里也看不全 */
const [MIN_ITEMS, MAX_ITEMS] = [3, 15]
const words = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const count = (value: unknown) => (Number.isInteger(Number(value)) && Number(value) >= 0 ? Number(value) : undefined)

export const viralRowPrompt = (noun: string) => [
  `Product photo of one ${noun}. On most of them the decorated front is ONE row of motifs, joined one after another, and the rest of the loop is plain chain with the clasp.`,
  'single: true only when there is exactly one such row on one single chain; false for two or more strands, or when something hangs from the row.',
  'items: walk along that row from its one end to its other end, as it runs from left to right in the photo, and list EVERY motif, one entry each, never grouped. Same motif, same name, word for word: 2 to 6 English words for its outline, no position. stones: how many separate large stones this one motif has, 0 when it has none. Leave out plain links and connecting rings.',
  'covers: how many percent of the whole closed loop, clasp and plain chain included but not the loose extension tail, this row takes up.',
  'JSON: {"single":boolean,"items":[{"name":"","stones":0}],"covers":0}',
].join('\n')

export function parseViralRow(raw: any): ViralRow | null | undefined {
  if (typeof raw?.single !== 'boolean') return undefined
  if (!raw.single) return null
  if (!Array.isArray(raw.items)) return undefined
  const items = raw.items.map((item: any) => ({ name: words(item?.name, 60).toLowerCase(), stones: count(item?.stones) ?? 0 }))
  if (items.some((item: ViralRowItem) => !item.name)) return undefined
  const covers = Number(raw.covers)
  return items.length < MIN_ITEMS || items.length > MAX_ITEMS ? null : { items, covers: covers > 0 && covers <= 100 ? Math.round(covers) : 0 }
}

/** 一样的小件归成一种，按第一次出现的顺序 */
const kindsOf = (row: ViralRow) => row.items.reduce<ViralRowItem[]>((all, item) => (all.some((one) => one.name === item.name && one.stones === item.stones) ? all : [...all, item]), [])
const kindNo = (kinds: ViralRowItem[], item: ViralRowItem) => kinds.findIndex((one) => one.name === item.name && one.stones === item.stones)
const pattern = (row: ViralRow) => { const kinds = kindsOf(row); return row.items.map((item) => kindNo(kinds, item)) }

/** 两次认的是不是同一排：名字可以不一样，几件、怎么排、几颗钻要一样；反着排也算 */
export function sameRow(a: ViralRow, b: ViralRow) {
  const shape = (row: ViralRow) => row.items.map((item, at) => `${pattern(row)[at]}:${item.stones}`).join(' ')
  return shape(a) === shape(b) || shape(a) === shape({ ...b, items: [...b.items].reverse() })
}

const say = (item: ViralRowItem) => `${item.name}${item.stones ? ` (${item.stones} stone${item.stones > 1 ? 's' : ''})` : ''}`
/** 戴着时看得见的是半圈 */
const HALF = 40

export function rowPlacement(row: ViralRow, body: string) {
  const total = row.items.length
  const long = row.covers >= HALF
  return [
    `THE ROW, count it while drawing. Along the front, one directly after another, joined only by one small ring each: ${row.items.map((item, i) => `${i + 1}. ${say(item)}`).join(', ')}. ${total} motifs, in exactly this order, equal ones equal in size and stones.`,
    long
      ? `The row is as long as the whole visible front of the ${body}: it reaches from one edge of the ${body} to the other. Number ${Math.ceil(total / 2)} is in the middle; numbers 1 and ${total} are right at the two edges of the ${body}, seen from the side because they already turn round behind it. No plain chain is in the picture at all. If they do not all fit, make every motif a little smaller, never leave one out and never let plain chain take its place.`
      : `Number ${Math.ceil(total / 2)} is in the middle and all ${total} are seen from the front. Plain chain begins only outside numbers 1 and ${total} and runs round behind the ${body}.`,
  ].join(' ')
}
/** 尾链、扣头在背面：首图和视频里都不出现 */
export const tailHidden = (noun: string, body: string) => `The clasp and the short extension tail are at the back of the ${body}, out of sight: nothing hangs or swings from the ${noun} beside or below the ${body}.`

export function viralRowCheckPrompt(row: ViralRow, noun: string, body: string) {
  const kinds = kindsOf(row)
  return [
    `Image 1 is a new photo of a ${noun} worn round the ${body}. The other images show the real product. Kinds of motif it has: ${kinds.map((item, i) => `${i + 1} = ${item.name}`).join('; ')}.`,
    `row: walk along the ${noun} in image 1 from the left edge of the ${body} to the right edge and list EVERY motif you see, one entry each. Look at both ends extra closely, that is where mistakes are: a half-hidden thing at the edge is a motif only when at least one of its own stones or its own outline can be made out, as large as on the neighbouring motif; a few small links, rings or bright dots bunched up at the edge are plain chain, not a motif. kind: its number, 0 if it is none of these. stones: how many separate large stones it shows; null when it is too small, half hidden or turned to the side. Report what is there, not what should be there.`,
    `leftChain: beyond the leftmost motif, still on the visible skin or at the edge of the ${body}, three or more plain chain links in a row can be seen, that is more than the one ring that joins two motifs. false when that motif itself sits at the edge and goes out of sight. rightChain: the same beyond the rightmost motif.`,
    'JSON: {"row":[{"kind":1,"stones":3}],"leftChain":boolean,"rightChain":boolean}',
  ].join('\n')
}

export function parseSeenRow(raw: any): SeenRow | null {
  if (!Array.isArray(raw?.row) || !raw.row.length || typeof raw.leftChain !== 'boolean' || typeof raw.rightChain !== 'boolean') return null
  const items = raw.row.map((item: any) => ({ kind: count(item?.kind) ?? -1, ...(item?.stones === null || count(item?.stones) === undefined ? {} : { stones: count(item.stones)! }) }))
  return items.some((item: SeenRowItem) => item.kind < 0) ? null : { items, leftChain: raw.leftChain, rightChain: raw.rightChain }
}

/** 看到的这一段放得进真货那一排就是对的；外面还看得见光链子的那头，必须正好是真货那一排的头。对的返回空 */
export function rowFault(row: ViralRow, seen: SeenRow): string {
  const kinds = kindsOf(row)
  const fits = (items: SeenRowItem[], headEnds: boolean, tailEnds: boolean) => {
    const want = pattern(row)
    for (let at = 0; at + items.length <= want.length; at += 1) {
      if ((headEnds && at) || (tailEnds && at + items.length !== want.length)) continue
      if (items.every((item, i) => item.kind === want[at + i]! + 1)) return true
    }
    return false
  }
  // 手腕反过来放，左右就调了头
  const right = fits(seen.items, seen.leftChain, seen.rightChain) || fits([...seen.items].reverse(), seen.rightChain, seen.leftChain)
  const order = row.items.map(say).join(', ')
  if (!right) return `the row of motifs is wrong: it must be ${row.items.length} in this order: ${order}. The picture shows ${seen.items.length} (${seen.items.map(({ kind }) => kinds[kind - 1]?.name ?? 'something else').join(', ')})${seen.leftChain || seen.rightChain ? ' and then plain chain where more motifs must be' : ''}`
  const odd = seen.items.find((item) => item.stones !== undefined && item.kind > 0 && item.stones !== kinds[item.kind - 1]!.stones)
  return odd ? `every ${kinds[odd.kind - 1]!.name} has exactly ${kinds[odd.kind - 1]!.stones} stones; one in the picture has ${odd.stones}` : ''
}

/** 说到尾链、扣头、尾牌的 */
const TAIL = /\b(exten\w*|clasps?|lobster|spring ring|tail (?:tag|chain)|tags?)\b/i
/** 戴着拍时把描述里的尾链、扣头去掉：写着「尾牌挂在延长链上」，视频就凭空甩出一条来（C-24） */
export function withoutTail(text: string) {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((line) => {
      if (!TAIL.test(line)) return line
      const [, lead = '', rest = line] = /^([^:;]*\bparts:\s*)?(.*)$/s.exec(line) ?? []
      const kept = rest.replace(/[.!?]\s*$/, '').split(/;\s*/).filter((part) => !TAIL.test(part))
      return kept.length ? `${lead}${kept.join('; ')}.` : ''
    })
    .filter(Boolean)
    .join(' ')
}
export const saysTail = (line: string) => TAIL.test(line)

/** 视频里忽然冒出一截链子：第一格是开头，第二格是后来 */
export const viralTailPrompt = (noun: string, body: string) => [
  `Two frames of one phone video of a ${noun} worn round a ${body}: left the first frame, right a later one, cut out at the same place.`,
  `appeared: true only when the right frame clearly shows a piece of chain, a tag or another silver part hanging beside or below the ${body} that is NOT there in the left frame. Reflections, fingers, nails and the ${noun} itself seen from another side are not that.`,
  'JSON: {"what":"at most 12 words","appeared":boolean}',
].join('\n')
