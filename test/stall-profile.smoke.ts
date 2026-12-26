/** 卡顿采样：分得清空闲和占用，能指出是哪个函数占着主线程 */
import assert from 'node:assert/strict'
import { findStalls, sampleStalls, type Stall } from '../src/main/lib/stallProfile'

const frame = (functionName: string) => ({ functionName, url: 'app/index.js', lineNumber: 9 })
const found = findStalls({
  nodes: [
    { id: 1, callFrame: frame('(root)'), children: [2, 3, 5] }, { id: 2, callFrame: frame('(idle)') },
    { id: 3, callFrame: frame('tick'), children: [4] }, { id: 4, callFrame: frame('scan') }, { id: 5, callFrame: frame('small') },
  ],
  samples: [2, 4, 4, 3, 2, 5, 2],
  timeDeltas: [0, 100_000, 200_000, 100_000, 10_000, 500_000, 50_000],
})
assert.deepEqual(found, [{ ms: 310, stack: ['scan index.js:10', 'tick index.js:10'] }])

function blockTheMainThread() { const end = Date.now() + 400; while (Date.now() < end) Math.sqrt(end) }
async function main() {
  const done = new Promise<Stall[]>((resolve) => assert.equal(sampleStalls(resolve, 900), true))
  assert.equal(sampleStalls(() => undefined), false, '正在采样时不重复开')
  setTimeout(blockTheMainThread, 200)
  const keep = setTimeout(() => undefined, 5000)
  const stalls = await done
  clearTimeout(keep)
  assert.ok(stalls.some((item) => item.ms >= 300 && item.stack.some((line) => line.startsWith('blockTheMainThread'))), JSON.stringify(stalls))
  assert.equal(sampleStalls(() => undefined), false, '20 分钟内不再采')
  console.log('stall-profile smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
