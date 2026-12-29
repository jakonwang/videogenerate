/** 谁排前面、今天三组人、自己的号。不连平台。运行：npx tsx test/creator-picks.smoke.ts */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ownChecker } from '../src/shared/creatorOwn'
import { byPickRank, emptyPicks, isFreshPick, mergePicks, pickSellers, videoTimeOf, type PickHistory } from '../src/shared/creatorPicks'

const root = mkdtempSync(join(tmpdir(), 'vg-creator-picks-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')
const DAY = 86_400_000
const now = Date.UTC(2026, 11, 30)
const video = (days: number, products: string[] = ['Bông tai']) => ({ itemId: 'x', title: '', plays: 1, likes: 1, products, postedAt: now - days * DAY })
const row = (id: string, extra: any = {}): any => ({ id: `a:${id}`, shopId: 'a', creatorId: id, handle: `h${id}`, nickname: id, topVideos: [], avgViews: 0, medianViews: 0, ourSamples: 0, ourFulfilled: 0, ourOverdue: 0, ...extra })
const fit = (reason: string, level = 'strong', extra = {}) => ({ level, reason, ...extra })

function rank() {
  const list = [
    row('粉丝多', { followers: 9e6, avgViews: 9e6, fit: fit('other', 'weak') }),
    row('服装', { fit: fit('style', 'maybe') }),
    row('别的首饰', { fit: fit('jewelry', 'maybe') }),
    row('同类', { fit: fit('sold') }),
    row('别的类出过单', { fit: fit('style', 'maybe'), links: [{ shopId: 'b', shopName: 'B', samples: 0, orders: 3 }] }),
    row('卖过', { fit: fit('sales', 'strong', { orders: 5 }) }),
  ]
  assert.deepEqual(byPickRank(list, now).map((item) => item.nickname), ['卖过', '别的类出过单', '同类', '别的首饰', '服装', '粉丝多'])
  const same = [
    row('拿样不发', { fit: fit('sold'), platformFulfillmentRate: 1, topVideos: [video(1)], ourSamples: 2, ourOverdue: 2 }),
    row('很久没发', { fit: fit('sold'), platformFulfillmentRate: 0.9, topVideos: [video(90)] }),
    row('没读到', { fit: fit('sold'), topVideos: [video(3)] }),
    row('履约低', { fit: fit('sold'), platformFulfillmentRate: 0.1, topVideos: [video(3)], followers: 1e7 }),
    row('履约高', { fit: fit('sold'), platformFulfillmentRate: 0.95, topVideos: [video(3)] }),
    row('服装', { fit: fit('style', 'maybe') }),
  ]
  assert.deepEqual(byPickRank(same, now).map((item) => item.nickname), ['履约高', '没读到', '很久没发', '履约低', '服装', '拿样不发'])
  const sellers = [row('卖过但欠视频', { fit: fit('sales', 'strong', { orders: 9 }), ourOverdue: 1 }), row('同类', { fit: fit('sold'), platformFulfillmentRate: 1, topVideos: [video(1)] }), row('卖过', { fit: fit('sales', 'strong', { orders: 1 }) })]
  assert.deepEqual(byPickRank(sellers, now).map((item) => item.nickname)[0], '卖过', '欠视频的在自己那档垫底')
  const id = String((BigInt(Math.floor(now / 1000)) << 32n) + 7n)
  assert.equal(videoTimeOf({ itemId: id }, now), Math.floor(now / 1000) * 1000)
  assert.equal(videoTimeOf({ itemId: '12' }, now), undefined)
}

function groups() {
  const h = (shopId: string, creatorId: string, orders: number, days: number | undefined, extra: Partial<PickHistory> = {}): PickHistory => ({ shopId, creatorId, handle: `h${creatorId}`, orders, videoOrders: orders, gmv: orders * 10, kinds: ['earring'], region: 'VN', lastVideoAt: days == null ? undefined : now - days * DAY, ...extra })
  const shops = [{ id: 'a', goods: ['earring' as const], region: 'VN' }, { id: 'b', goods: ['earring' as const], region: 'VN' }, { id: 'c', goods: ['bracelet' as const], region: 'VN' }, { id: 'th', goods: ['earring' as const], region: 'TH' }]
  const history = [
    h('a', '停了', 30, 20), h('a', '单少', 19, 20), h('a', '刚发', 30, 14, { gmv: 1 }), h('a', '直播卖的', 50, 30, { videoOrders: 2 }), h('a', '不知道', 40, undefined),
    h('a', '别的店还在发', 30, 40), h('b', '别的店还在发', 2, 3),
    h('a', '自己的号', 99, 40),
    h('b', '给 a', 8, 2), h('b', '来往过', 8, 2), h('b', '四单', 4, 2), h('b', '卖手链', 8, 2, { kinds: ['bracelet'] }),
  ]
  const known = (shopId: string, id: string) => history.some((item) => item.shopId === shopId && item.creatorId === id) || (shopId === 'a' && id === '来往过')
  const out = pickSellers({ shops, history, known, now, skip: (item) => item.creatorId === '自己的号' })
  assert.deepEqual(out.back.map((item) => item.creatorId), ['停了'])
  const cross = Object.fromEntries(out.cross.map((item) => [item.creatorId, [item.fromShopId, item.shopId]]))
  assert.deepEqual(cross['给 a'], ['b', 'a'])
  assert.deepEqual(cross['卖手链'], ['b', 'c'], '只给卖同类的店')
  assert.deepEqual(cross['刚发'], ['a', 'b'])
  for (const id of ['来往过', '四单', '停了', '别的店还在发', '自己的号', '不知道']) assert.equal(cross[id], undefined, id)
  assert.ok(!out.cross.some((item) => item.shopId === 'th'), '别的国家的店不算')
  const one = pickSellers({ shops: shops.slice(0, 1), history, known, now, skip: () => false })
  assert.ok(one.cross.every((item) => item.shopId === 'a'), '只看一家店时，只推给这家')

  const fresh = row('新', { fit: fit('sold'), topVideos: [video(3)] })
  assert.equal(isFreshPick(fresh, now), true)
  for (const bad of [{ topVideos: [video(60)] }, { fit: fit('sold', 'maybe') }, { invitedIn90d: true }, { collaborated: true }, { platformFulfillmentRate: 0.2 }, { blocked: true }]) assert.equal(isFreshPick({ ...fresh, ...bad }, now), false, JSON.stringify(bad))
  const page = (ids: string[], total = ids.length) => { const value = emptyPicks(); value.groups.fresh = { total, rows: ids.map((id) => ({ row: row(id), orders: 0 })) }; return value }
  assert.deepEqual([mergePicks([page(['1', '2'], 9), page(['2', '3'])]).groups.fresh.total, mergePicks([page(['1', '2']), page(['2', '3'])]).groups.fresh.rows.length], [10, 3])
}

async function own() {
  const check = ownChecker({ auto: ['@Lumee.VN'], marks: { 7: true, other: false } })
  assert.deepEqual([check({ handle: 'lumee.vn' }), check({ creatorId: '7', handle: 'x' }), check({ handle: 'Other' }), check({ handle: '' })], [true, true, false, false])
  const { creatorHubRepo: repo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { ownAccountList, setOwnAccount, isOwnCreator } = await import('../src/main/modules/tiktok-creator-hub/ownAccounts')
  const { creatorMoneyService } = await import('../src/main/modules/tiktok-creator-hub/moneyReport')
  repo.setKv('ownAccountsAuto', ['mine'])
  assert.equal(isOwnCreator()({ handle: 'Mine' }), true)
  setOwnAccount({ creatorId: '5', handle: '@Mine', own: false })
  assert.equal(isOwnCreator()({ handle: 'mine' }), false, '手动的优先')
  setOwnAccount({ creatorId: '5', handle: '@mine', own: true })
  assert.deepEqual(ownAccountList().marks, { 5: true, mine: true })
  assert.throws(() => setOwnAccount({ own: true }), /REQUIRED/)
  // 排名里没有自己的号，合计照样算着
  repo.saveShop({ id: 's', name: 'S', region: 'VN', shopId: '1', loginState: 'valid', createdAt: 1, updatedAt: 1 } as any)
  const at = Date.now() - 3 * DAY
  const order = (id: string, creatorId: string, creatorHandle: string, createdAt = at) => ({ id: `s:${id}:k`, shopId: 's', orderId: id, skuId: 'k', productId: 'p', productTitle: 'Bông tai', creatorId, creatorHandle, creatorNickname: creatorHandle, contentType: 'video', createdAt, unitPrice: 100, quantity: 1, amount: 100, syncedAt: at, exactIds: true, refundQuantity: 0, returnQuantity: 0, settlementStatus: 0, commissionBase: 0, estCommission: 0, estAdsCommission: 0 }) as any
  repo.upsertOrders([order('1', '5', 'mine'), order('2', '5', 'mine'), order('3', '6', 'other'), order('0', '6', 'other', Date.now() - 45 * DAY)])
  const page = await creatorMoneyService.rows({ days: 30, by: 'creator' } as any)
  const report = await creatorMoneyService.report({ days: 30 } as any)
  assert.deepEqual([page.rows.map((item) => item.name || item.key).length, page.total, page.own?.length], [1, 1, 1])
  assert.deepEqual([report.money.orders, report.shops[0]!.sellers, report.shops[0]!.own], [3, 1, { gmv: 200, orders: 2, accounts: 1 }])
}

async function main() { rank(); groups(); await own(); console.log('creator-picks smoke ok') }
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
