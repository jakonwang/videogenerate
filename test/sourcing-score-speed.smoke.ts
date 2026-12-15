import assert from 'node:assert/strict'
import { finalizeScores, groupDuplicates, hammingDistance, SAME_IMAGE_DISTANCE, type SourcingItem } from '../src/shared/sourcingPick'

// 2000 款时每评一批都要重算总分：以前逐字符比指纹，一次卡住主进程 2–3 秒，窗口像崩溃一样
let seed = 7
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
const hash = () => Array.from({ length: 16 }, () => Math.floor(random() * 16).toString(16)).join('')
const make = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `i${i}`, rowKey: `r${i}`, title: `款 ${i}`, priceText: '', factory: '', hash: hash(), tags: [`t${i}`], category: '手链', sales: i,
  scores: { element: Math.floor(random() * 40), finesse: Math.floor(random() * 25), price: 0, unique: 0 },
})) as unknown as SourcingItem[]

const items = make(2000)
const start = performance.now()
finalizeScores(items)
groupDuplicates(items)
const ms = performance.now() - start
assert.ok(ms < 700, `2000 款重算 + 合并用了 ${Math.round(ms)}ms`)

// 快的比法和原来逐位比的结果一样
const pair = make(60)
pair.forEach((item, i) => { if (i % 3 === 1) item.hash = pair[i - 1].hash!.slice(0, 15) + ((parseInt(pair[i - 1].hash![15], 16) ^ 5).toString(16)) })
const before = pair.map((item) => item.hash!)
groupDuplicates(pair)
const leads: string[] = []
before.forEach((value, i) => {
  const dup = leads.some((lead) => hammingDistance(lead, value) <= SAME_IMAGE_DISTANCE)
  if (!dup) leads.push(value)
  assert.equal(pair[i].rejected === 'duplicate', dup)
})
assert.equal(pair.filter((item) => item.rejected === 'duplicate').length, 20)
console.log('sourcing-score-speed smoke ok', `${Math.round(ms)}ms`)
