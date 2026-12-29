/**
 * 复投名单：不再够条件的只提示、不自动移出；手动放的不提示；成本没填全的写算不准。邀约效果分段读订单，结果不变。
 * 运行：npx tsx test/creator-repeat-out.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanLevelRules, repeatOutOf } from '../src/shared/creatorLedger'

const root = mkdtempSync(join(tmpdir(), 'vg-repeat-out-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')
const DAY = 86_400_000

async function main() {
  const rules = cleanLevelRules()
  const row = (extra: object = {}) => ({ gmv30: 100_000, sampleBack: 1.89, ruleNet: 50_000, orders: 3, noVideo: 0, ruleUnsure: false, ...extra })
  assert.deepEqual(repeatOutOf(row(), rules), { kind: 'roi', value: 1.8, need: 5 })
  assert.deepEqual(repeatOutOf(row({ sampleBack: 4.97 }), rules), { kind: 'roi', value: 4.9, need: 5 }, '不写成 5 倍没到 5 倍')
  assert.equal(repeatOutOf(row({ sampleBack: 5 }), rules), undefined)
  assert.equal(repeatOutOf(row({ gmv30: 3_000_000 }), rules), undefined)
  assert.deepEqual(repeatOutOf(row({ ruleNet: -1, sampleBack: -0.1 }), rules), { kind: 'loss' })
  assert.deepEqual(repeatOutOf(row({ sampleBack: undefined }), rules), { kind: 'gmv' })
  assert.deepEqual(repeatOutOf(row({ gmv30: 9e9, noVideo: 2 }), rules), { kind: 'noVideo', value: 2 })
  assert.deepEqual(repeatOutOf(row({ ruleUnsure: true }), rules), { kind: 'unsure' })
  assert.deepEqual(repeatOutOf(row({ ruleUnsure: true, sampleBack: 9 }), rules), { kind: 'unsure' }, '靠算不全的净赚够条件的也算不准')
  assert.equal(repeatOutOf(row({ ruleUnsure: true, gmv30: 3_000_000 }), rules), undefined, '看成交就够了，和成本没关系')

  assert.equal(repeatOutOf(row(), { ...rules, upA: { ...rules.upA, on: false } }), undefined, '没有标准就不提示')

  const { creatorHubRepo: repo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { ledgerService } = await import('../src/main/modules/tiktok-creator-hub/ledger')
  await import('../src/main/modules/tiktok-creator-hub/service')
  const { creatorOutreachService } = await import('../src/main/modules/creator-outreach/service')
  const { outreachRepo } = await import('../src/main/modules/creator-outreach/repo')
  const { repeatList } = await import('../src/main/modules/ai-manager/creators')
  const now = Date.now()
  repo.saveShop({ id: 's1', name: 'S', region: 'VN', shopId: '1', loginState: 'valid', lastSyncAt: now, createdAt: now, updatedAt: now } as any)
  repo.saveCost({ id: 's1:p1:*', shopId: 's1', productId: 'p1', unitCost: 20_000, shippingCost: 0, updatedAt: now } as any)
  const ids = ['rule', 'mine', 'nocost']
  repo.replaceCreatorPerf('s1', ids.map((id) => ({ id: `s1:${id}`, shopId: 's1', creatorId: id, creatorHandle: id, creatorNickname: id, followers: 1, metrics: { gmv: 1, orders: 1, commission: 0, videos: 1, lives: 0 }, syncedAt: now })) as any)
  repo.upsertOrders(ids.map((id) => ({ id: `s1:o-${id}`, shopId: 's1', orderId: `o-${id}`, skuId: 'x', productId: id === 'nocost' ? 'p2' : 'p1', productTitle: 'P', creatorId: id, creatorHandle: id, creatorNickname: id, contentType: 'video', createdAt: now - DAY, unitPrice: 50_000, quantity: 1, amount: 50_000, refundQuantity: 0, returnQuantity: 0, settlementStatus: 0, commissionBase: 0, estCommission: 0, estAdsCommission: 0, syncedAt: now })) as any)
  // 以前规则放的没写是谁放的
  for (const id of ['rule', 'nocost']) repo.saveProfile({ id: `s1:${id}`, shopId: 's1', creatorId: id, tags: [], blocked: false, repeat: true, repeatAt: now - 9 * DAY, updatedAt: now } as any)
  assert.deepEqual(ledgerService.setRepeat({ keys: ['s1:mine'], repeat: true }), { changed: 1 })
  const outOf = async () => Object.fromEntries((await ledgerService.list('s1')).rows.filter((item) => item.repeat).map((item) => [item.creatorId, item.repeatOut?.kind]))
  assert.deepEqual(await outOf(), { rule: 'gmv', mine: undefined, nocost: 'unsure' })
  assert.deepEqual(repeatList(await ledgerService.rowsFor('s1')), { total: 3, out: [{ key: 's1:rule', handle: 'rule', nickname: 'rule', out: { kind: 'gmv' } }, { key: 's1:nocost', handle: 'nocost', nickname: 'nocost', out: { kind: 'unsure' } }] })
  // 看多少次都不会自动移出；你手动加一次就不再提示，进名单的时间不变
  assert.equal(Object.keys(await outOf()).length, 3)
  assert.deepEqual(ledgerService.setRepeat({ keys: ['s1:nocost'], repeat: true }), { changed: 1 })
  assert.equal((await outOf()).nocost, undefined)
  assert.equal(repo.listProfiles('s1').find((item) => item.creatorId === 'nocost')!.repeatAt, now - 9 * DAY)
  // 移出后不会被放回去；正在算账的时候移出也一样
  const running = ledgerService.list('s1')
  assert.deepEqual(ledgerService.setRepeat({ keys: ['s1:rule'], repeat: false }), { changed: 1 })
  await running
  assert.deepEqual(Object.keys(await outOf()).sort(), ['mine', 'nocost'])

  // 够条件的人被你移出后，规则不再放回；手动再加就清掉这个记号
  ledgerService.saveRules({ shopId: 's1', rules: { upA: { on: true, gmv30: 10_000, roi: 5 } } })
  const inList = async () => (await ledgerService.list('s1')).rows.filter((item) => item.repeat).map((item) => item.creatorId).sort()
  assert.deepEqual(await inList(), ['mine', 'nocost'], '刚才移出的 rule 现在够条件了也不回来')
  assert.deepEqual(ledgerService.setRepeat({ keys: ['s1:mine'], repeat: false }), { changed: 1 })
  assert.deepEqual(await inList(), ['nocost'])
  assert.deepEqual(await inList(), ['nocost'])
  assert.deepEqual(ledgerService.setRepeat({ keys: ['s1:mine'], repeat: true }), { changed: 1 })
  assert.deepEqual(await inList(), ['mine', 'nocost'])
  assert.equal(repo.listProfiles('s1').find((item) => item.creatorId === 'mine')!.repeatOff, undefined)

  // 邀约效果：一个店 / 全部店都读得到订单
  ;(outreachRepo as any).doneInvites = () => [{ taskId: 't', shopId: 's1', creatorId: 'mine', at: now - 2 * DAY }]
  for (const shop of ['s1', undefined]) {
    const effect = await creatorOutreachService.effect(shop)
    assert.deepEqual([effect.invited, effect.sold, effect.gmv], [1, 1, 50_000])
  }
  console.log('creator repeat out smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
