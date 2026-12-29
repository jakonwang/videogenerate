/** 首图效果：该换、换回、变好、还在看，和每种拍法的点击率。数据全是假的。 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { imageResultsService as service, setImageResultsTestDependencies } from '../src/main/modules/image-results/service'
import { imageUsesStore } from '../src/main/modules/image-results/uses'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import type { BrandSwapRecord } from '../src/shared/brandTemplates'
import { changeAdvice, isLiveRoomTitle, levelAdvice } from '../src/shared/imageResults'
import { shiftDate } from '../src/shared/sellerInventory'
import { judgeEffect } from '../src/shared/storeEdits'

const TODAY = '2026-12-29'
let now = Date.UTC(2026, 11, 29, 8)
const at = (date: string) => Date.parse(`${date}T05:00:00Z`)
type Rate = number | ((date: string) => number)
type Card = { id: string; name: string; viewers: Rate; ctr: Rate }
const of = (value: Rate, date: string) => (typeof value === 'number' ? value : value(date))
/** 点击率写成万分之几，人数都是一万的约数，算出来是整数 */
function seed(shopKey: string, cards: Card[], days = 60) {
  for (let back = days; back >= 1; back -= 1) {
    const date = shiftDate(TODAY, -back)
    sellerInventoryRepo.replaceProductCardDay(shopKey, date, cards.map((card) => {
      const viewers = of(card.viewers, date), clickUsers = Math.round(viewers * of(card.ctr, date))
      return { shopKey, productId: card.id, date, name: card.name, views: viewers * 2, viewers, clicks: clickUsers * 2, clickUsers, cartAdds: 0, cartUsers: 0, buyers: 0, skuOrders: 0, gmv: 0 }
    }), now)
  }
}
const SWAP = '2026-12-10'
const swap = (shopKey: string, productId: string, date = SWAP, more: Partial<BrandSwapRecord> = {}): BrandSwapRecord => ({ batch: `b-${productId}-${date}`, shopKey, productId, name: `Dây chuyền ${productId}`, status: 'done', at: at(date), submittedAt: at(date), canRestore: true, ...more })
const made = (record: BrandSwapRecord, look: string | undefined, more: Record<string, unknown> = {}) => ({
  id: `i-${record.batch}`, category: 'necklace', name: record.name, live: { shopKey: record.shopKey, productId: record.productId }, liveSwap: { status: 'done', batch: record.batch, at: record.at, keepOld: true },
  shots: { macro: { look: '不是首图' }, 'cover:life': { look }, 'cover:life-2': { look: '备选' } }, outputs: [{ key: 'cover:life', kind: 'main', path: '' }, { key: 'cover:life-2', kind: 'main', path: '' }], ...more,
}) as any
const before = (then: number, after: number, day = SWAP) => (date: string) => (date < day ? then : after)

async function main() {
  /* ---------- 纯函数 */
  assert.deepEqual(['[LIVE] Dây chuyền', 'Vòng tay livestream', 'Hàng Live 12'].map(isLiveRoomTitle), [true, true, true])
  assert.equal(isLiveRoomTitle('Nhẫn đá Olive'), false)
  const total = (viewers: number, ctr: number, products = 5) => ({ days: 14, viewers, clickUsers: Math.round(viewers * ctr), buyers: 0, orders: 0, products })
  assert.equal(levelAdvice(total(299, 0), total(50_000, 0.03)), 'low')
  assert.equal(levelAdvice(total(5000, 0.01), total(50_000, 0.03)), 'swap')
  assert.equal(levelAdvice(total(400, 0.02), total(50_000, 0.03)), 'ok', '差得不够明显')
  assert.equal(levelAdvice(total(900_000, 0.028), total(900_000, 0.03)), 'ok', '人很多时差一点点也显著，但不值得换')
  assert.equal(levelAdvice(total(5000, 0.01), total(50_000, 0.03, 2)), 'ok', '同类只有两款，不当参照')
  // 真实教训：大盘 2.95% → 2.32%，换过的 3.49% → 2.45%
  const effect = (viewers: number, a: number, b: number) => judgeEffect({ day: 14, before: total(viewers, a), after: total(viewers, b) })
  assert.equal(changeAdvice(effect(60_000, 0.0349, 0.0245), total(90_000, 0.0295), total(90_000, 0.0232)), 'restore')
  assert.equal(changeAdvice(effect(6_000, 0.0349, 0.0245), total(90_000, 0.0295), total(90_000, 0.0232)), null, '跌了，但多半是大盘')
  assert.equal(changeAdvice(effect(60_000, 0.03, 0.02), undefined, undefined), 'watch', '没同类可比，不说换坏了')
  assert.equal(changeAdvice(effect(60_000, 0.02, 0.03), total(90_000, 0.02), total(90_000, 0.031)), null, '大家都涨，不算图的功劳')

  /* ---------- 整条线 */
  const dir = await mkdtemp(path.join(os.tmpdir(), 'image-results-'))
  configureAppPathRuntime({ dataDir: dir })
  sellerInventoryRepo.close()
  imageUsesStore.resetCache()
  const N = 'Dây chuyền bạc', B = 'Vòng tay bạc'
  const peers = (kind: string, prefix: string, ctr: Rate): Card[] => [1, 2, 3, 4].map((n) => ({ id: `${prefix}${n}`, name: `${kind} ${n}`, viewers: 1000, ctr }))
  seed('a', [
    ...peers(N, 'n', 0.03), ...peers(B, 'b', before(0.03, 0.02)),
    { id: 'low', name: N, viewers: 10, ctr: 0.5 },
    { id: 'bad', name: N, viewers: 500, ctr: 0.01 },
    { id: 'good', name: N, viewers: 500, ctr: 0.05 },
    { id: 'worse', name: N, viewers: 1000, ctr: before(0.04, 0.02) },
    { id: 'better', name: N, viewers: 1000, ctr: before(0.02, 0.04) },
    { id: 'fell', name: B, viewers: 1000, ctr: before(0.03, 0.02) },
    { id: 'fresh', name: N, viewers: 1000, ctr: 0.03 },
    { id: 'back', name: N, viewers: 1000, ctr: 0.03 },
    { id: 'new', name: N, viewers: (date) => (date > '2026-12-18' ? 200 : 0), ctr: 0.01 },
    { id: 'live', name: `[LIVE] ${N}`, viewers: 90_000, ctr: 0.2 },
    { id: 'odd', name: 'Hộp quà', viewers: 1000, ctr: 0.001 },
    { id: 'nobackup', name: N, viewers: 1000, ctr: before(0.04, 0.015) },
  ])
  // 小店：同类不够；数也不能混到别家店去
  seed('s', [{ id: 'worse', name: N, viewers: 1000, ctr: before(0.04, 0.02) }, { id: 'x', name: N, viewers: 1000, ctr: 0.5 }])
  let swaps = [
    swap('a', 'worse'), swap('a', 'better'), swap('a', 'fell'), swap('a', 'fresh', '2026-12-24', { status: 'review' }), swap('a', 'nobackup', SWAP, { canRestore: false }),
    swap('a', 'back', SWAP, { status: 'restored', restoredAt: at('2026-12-14'), canRestore: false }),
    swap('a', 'bad', SWAP, { status: 'failed' }), swap('s', 'worse'),
  ]
  let items = [made(swaps[0], 'collar'), made(swaps[1], undefined, { shots: { 'cover:life': { look: '被拦下的', status: 'done', check: 'warn' }, 'cover:life-2': { look: 'knit', status: 'done', check: 'ok' } } }), made(swaps[3], undefined), made(swaps[5], 'collar'), made(swaps[7], 'collar')]
  const publish = (id: string, productId: string, mode = 'live', more: Record<string, unknown> = {}) => ({ id, title: N, images: [{ path: `${id}.jpg`, original: `${id}.jpg` }], brandImages: [`${id}.jpg`], publishes: [{ shopKey: 'a', status: 'done', mode, tiktokProductId: productId, at: at('2026-12-18') }], ...more }) as any
  let drafts: any[] = [
    publish('d1', 'new'), publish('d2', 'n1', 'draft'),
    publish('d3', 'n2', 'live', { source: { kind: 'launch', launch: { jobId: 'j', itemId: 'L' } }, brandImages: undefined }),
    publish('d4', 'n3', 'live', { brandImages: ['另一张.jpg'] }),
  ]
  const listed = (draft: string, look: string, more = {}) => ({ ...made(swap('', draft), look), live: undefined, liveSwap: undefined, draftId: draft, appliedAt: 1, ...more })
  items.push(listed('d1', 'mirror'), listed('d2', 'mirror'), listed('', 'mirror', { draftId: undefined, launchItemId: 'L' }), listed('d4', 'mirror'))
  let version = 1
  let shops = [{ shopKey: 'a', timezone: 'Asia/Ho_Chi_Minh' }, { shopKey: 's', timezone: 'Asia/Ho_Chi_Minh' }]
  setImageResultsTestDependencies({ now: () => now, shops: async () => shops, dataVersion: async () => version, swaps: async () => swaps, items: async () => items, drafts: async () => drafts })

  const result = await service.advice()
  const get = (id: string, shopKey = 'a') => result.products[`${shopKey}:${id}`]
  assert.equal(result.updatedAt, now)
  assert.deepEqual([get('low').advice, get('low').viewers, get('low').days], ['low', 280, 28])
  assert.equal(get('bad').advice, 'swap', '换图失败的不算换过')
  // 同类只算 n1–n4、low、good、new：自己、直播间、同期换过图的都不算
  const kept = [[112_000, 0.03], [280, 0.5], [14_000, 0.05], [2000, 0.01]]
  const expected = kept.reduce((sum, [viewers, ctr]) => sum + viewers * ctr, 0) / kept.reduce((sum, [viewers]) => sum + viewers, 0)
  assert.ok(Math.abs(get('bad').peerCtr! - expected) < 1e-9, `${get('bad').peerCtr} ${expected}`)
  assert.equal(get('good').advice, 'ok')
  assert.deepEqual([get('worse').advice, get('worse').day, get('worse').ctr, get('worse').viewers], ['restore', 14, 0.02, 18_000], '点击率只算换图以后')
  assert.deepEqual([get('better').advice, get('better').day], ['better', 14])
  assert.equal(get('fell').advice, 'ok', '手链整类都跌，不怪图')
  assert.deepEqual([get('fresh').advice, get('fresh').day], ['watch', 4])
  assert.deepEqual([get('back').advice, get('back').day], ['ok', undefined], '已经换回原图')
  assert.equal(get('new').advice, 'swap', '新上的只和同类比')
  assert.deepEqual([get('live').advice, get('live').peerCtr], ['ok', undefined])
  assert.deepEqual([get('odd').advice, get('odd').peerCtr], ['ok', undefined], '认不出品类就不比')
  assert.equal(get('nobackup').advice, 'swap', '没有原图备份，换不回去')
  assert.deepEqual([get('worse', 's').advice, get('worse', 's').peerCtr], ['watch', undefined])

  /* ---------- 拍法 */
  const looks = await service.looks()
  const row = (look: string) => looks.find((item) => item.look === look)!
  assert.deepEqual(looks.map((item) => item.look).sort(), ['collar', 'knit', 'mirror'], '没记下拍法的、备选首图、存草稿的不列')
  // worse 18 天 + back 只到换回前一天 3 天 + s 店 18 天
  assert.deepEqual([row('collar').products, row('collar').viewers, row('collar').clicks, row('collar').enough], [3, 39_000, 360 + 90 + 360, true])
  // d1 → new 10 天，d3（一键上新）→ n2；d4 首图被换过，不算
  assert.deepEqual([row('mirror').products, row('mirror').viewers, row('mirror').enough], [2, 2000 + 10_000, false])
  assert.equal(row('knit').ctr, 0.04)

  /* ---------- 只看部分店铺的成员 */
  assert.deepEqual((await service.looks(['s'])).map((item) => [item.look, item.products, item.enough]), [['collar', 1, false]])
  assert.deepEqual(await service.looks([]), [])

  /* ---------- 做图记录删了，拍法还在；缓存 */
  items = []
  drafts = []
  assert.equal((await service.looks()).length, 3)
  assert.equal(await service.advice(), await service.advice(), '同样的数据用上次的')
  const old = await service.advice()
  now += 2 * 60_000
  assert.equal(await service.advice(), old)
  version += 1
  assert.notEqual(await service.advice(), old, '商品数据变了要重算')
  swaps = swaps.map((item) => (item.productId === 'worse' && item.shopKey === 'a' ? { ...item, status: 'queued' as const, canRestore: false } : item))
  assert.equal((await service.advice()).products['a:worse'].advice, 'watch', '正在换图就不再催，马上生效')

  /* ---------- 有一处读不到，其他照常 */
  const warn = console.warn
  console.warn = () => undefined
  setImageResultsTestDependencies({ now: () => now, shops: async () => shops, dataVersion: async () => version, swaps: async () => { throw new Error('坏了') }, items: async () => [], drafts: async () => [] })
  assert.equal((await service.advice()).products['a:bad'].advice, 'swap')
  console.warn = warn
  shops = []
  assert.deepEqual((await service.advice()).products, {})

  sellerInventoryRepo.close()
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  console.log('image results smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
