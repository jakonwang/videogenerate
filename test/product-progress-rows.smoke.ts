import assert from 'node:assert/strict'
import { canApprove, countStates, progressRows, shotsOf } from '../src/renderer/src/ui/views/product-launch/progressRows'

/** 商品管理 · 进度：后台的各种任务归到哪一栏、能不能提交 */
const shot = (kind: string, check = 'ok', extra = {}) => ({ status: 'done', shot: kind, templateId: 'life', path: `${kind}.png`, check, ...extra })
const brand = (id: string, extra: Record<string, unknown> = {}) => {
  const shots = (extra.shots as Record<string, { check: string }>) || { 'cover:life': shot('cover'), wear: shot('wear') }
  const held = Object.entries(shots).filter(([, entry]) => entry.check === 'bad').map(([key]) => key)
  return { id, name: id, sourceImages: [], refs: ['real.png'], shots, outputs: Object.keys(shots).map((key) => ({ key, path: `${key}.png` })), held, ready: !held.includes('cover:life'), status: held.length ? 'partial' : 'done', createdAt: 1, ...extra } as any
}
const live = { shopKey: 's1', shopName: 'LUMÉE', region: 'VN', productId: '1' }
const stage = (status: string, error?: string) => ({ status, updatedAt: 1, ...(error ? { error } : {}) })
const item = (id: string, stages: Record<string, unknown>, extra = {}) => ({ id, productName: id, images: [], copy: {}, videos: [], sourceImagePath: 'real.png', stages: Object.fromEntries(['product', 'images', 'pick', 'copy', 'detail', 'videos', 'review', 'publish'].map((name) => [name, stages[name] || stage('pending')])), ...extra })
const job = (items: unknown[]) => ({ id: 'j', title: 'j', markets: ['VN'], options: {}, targets: { VN: { shopKey: 's1', shopName: 'LUMÉE', accounts: [] } }, createdAt: 2, items }) as any

const rows = progressRows({
  jobs: [job([
    item('look', { product: stage('done'), images: stage('waiting') }, { brandItemId: 'b1' }),
    item('broken', { product: stage('done'), images: stage('done'), copy: stage('failed', '连不上') }),
    item('making', { product: stage('running') }),
  ])],
  brands: [
    brand('b1', { launchItemId: 'look' }),
    brand('swap', { live }),
    brand('held', { live, shots: { 'cover:life': shot('cover', 'bad'), wear: shot('wear') } }),
    brand('colors', { live, status: 'confirm' }),
    brand('review', { live, liveSwap: { status: 'review' } }),
    brand('drawing', { live, status: 'running' }),
    brand('only', {}),
  ],
  drafts: [],
})
const of = (name: string) => rows.find((row) => row.name === name)!
assert.equal(rows.length, 9, '一键上新自己的做图记录不重复列出来')
assert.deepEqual(countStates(rows), { all: 9, making: 2, look: 4, review: 1, failed: 1, done: 1 })
assert.deepEqual([of('look').kind, of('look').need, canApprove(of('look'))], ['new', 'images', true])
assert.deepEqual([of('swap').kind, canApprove(of('swap'))], ['swap', true])
assert.equal(canApprove(of('held')), false, '首图被拦下不能提交')
assert.deepEqual([of('colors').need, canApprove(of('colors'))], ['colors', false])
assert.equal(of('broken').error, '连不上')
assert.equal(of('only').kind, 'images')
const covers = shotsOf(brand('two', { shots: { 'cover:life': shot('cover', 'bad'), wear: shot('wear'), 'cover:stone': shot('cover') } }))
assert.deepEqual(covers.map((entry) => entry.key), ['cover:stone', 'wear', 'cover:life'], '第一张没被拦下的首图排最前')
console.log('product progress rows smoke ok')
