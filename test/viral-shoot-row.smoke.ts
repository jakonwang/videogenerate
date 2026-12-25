import { join } from 'node:path'
/**
 * 手链戴着：一排小件的顺序、尾链不出现、视频里凭空冒出来的尾链。不花钱。
 * 运行：npx tsx test/viral-shoot-row.smoke.ts
 */
import assert from 'node:assert/strict'
import { parseSeenRow, parseViralRow, rowFault, rowPlacement, sameRow, withoutTail, type SeenRow, type ViralRow } from '../src/shared/viralRow'
import { tailFrom } from '../src/main/modules/viral-shoot/grewOutside'

const cluster = { name: 'three-lobed cluster', stones: 3 }
const bow = { name: 'ribbon bow', stones: 1 }
const row: ViralRow = { items: [cluster, cluster, cluster, bow, cluster, cluster, cluster], covers: 42 }
const seen = (kinds: number[], leftChain = false, rightChain = false, stones: Array<number | undefined> = []): SeenRow => ({ items: kinds.map((kind, i) => ({ kind, ...(stones[i] === undefined ? {} : { stones: stones[i]! }) })), leftChain, rightChain })

// 认排列
assert.deepEqual(parseViralRow({ single: true, items: row.items, covers: 42 }), row)
assert.equal(parseViralRow({ single: false, items: [] }), null, '两层的不按一排算')
assert.equal(parseViralRow({}), undefined, '没答')
assert.ok(sameRow(row, { ...row, items: row.items.map((item) => ({ ...item, name: `${item.name} x` })) }), '名字不同、排法一样就是一样')
assert.ok(!sameRow(row, { ...row, items: row.items.slice(1) }))

// 12-25 的坏图：每边只有 2 簇，外面接光链子
assert.match(rowFault(row, seen([1, 1, 2, 1, 1], true, true)), /must be 7[\s\S]*plain chain/)
assert.match(rowFault(row, seen([1, 1, 2, 1, 1], false, true)), /must be 7/)
// 绕到背面看不见的不算少；反着戴也算对
assert.equal(rowFault(row, seen([1, 1, 2, 1, 1])), '')
assert.equal(rowFault(row, seen([1, 1, 1, 2, 1, 1, 1], true, true)), '')
assert.equal(rowFault(row, seen([1, 1, 2, 1, 1, 1], false, true)), '')
// 蝴蝶结两边不能多、钻数要对
assert.notEqual(rowFault(row, seen([1, 1, 1, 1, 2, 1, 1])), '')
assert.match(rowFault(row, seen([1, 1, 2, 1, 1], false, false, [3, 4])), /exactly 3 stones/)
assert.equal(parseSeenRow({ row: [{ kind: 1, stones: null }], leftChain: false }), null)
assert.match(rowPlacement(row, 'wrist'), /No plain chain is in the picture/)
assert.match(rowPlacement({ ...row, covers: 25 }, 'wrist'), /Plain chain begins only outside/)

// 戴着时描述里不提尾链
const clean = withoutTail('Its parts: bow: exactly one, stone; drop at the extender tip: exactly one, metal. The chain is fine. A lobster clasp closes it.')
assert.match(clean, /bow: exactly one/)
assert.doesNotMatch(clean, /extender|clasp/)

// 一截尾链冒出来就不走了才算；闪一下、贴着手不动的不算
const at = (i: number, size: number, around = 4) => ({ sec: i / 10, size, joined: true, around, same: 0, like: 1 })
assert.equal(tailFrom(Array.from({ length: 30 }, (_, i) => at(i, i >= 8 ? 0.12 : 0))), 0.8)
assert.equal(tailFrom(Array.from({ length: 30 }, (_, i) => at(i, i === 8 || i === 9 ? 0.12 : 0))), undefined)
assert.equal(tailFrom(Array.from({ length: 30 }, (_, i) => at(i, 0.12, 30))), undefined, '旁边也跟着变的是手在动')
assert.equal(tailFrom([]), undefined)
console.log('ok')

// 个数、顺序只听「按顺序数」那一问；它没答上来不能当合格（C-24 好图被另两问说成少了，12-25）
{
  const { readFileSync } = require('node:fs') as typeof import('node:fs')
  const engine = readFileSync(join(__dirname, '../src/main/modules/viral-shoot/engine.ts'), 'utf8')
  assert.equal(engine.split('${counting}').length - 1, 2)
  assert.match(engine, /const counting = row \?/)
  assert.match(engine, /order === null\) return unknown\(true\)/)
}
