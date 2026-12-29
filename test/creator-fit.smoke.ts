/**
 * 第五批「选得更准」：适不适合卖首饰、按适合程度翻页不重复、先试发 50 人、给老达人发新品、邀约效果。
 * 后台页是假的，不连平台。运行：npx tsx test/creator-fit.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { effectStage, fitOf, fitRank, goodsOf, repeatMatch, sellByOf, shopGoods } from '../src/shared/creatorFit'
import { discoverBody, parseCategoryList } from '../src/main/modules/tiktok-creator-hub/discoverParser'

const root = mkdtempSync(join(tmpdir(), 'vg-creator-fit-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')
const DAY = 86_400_000

function rules() {
  assert.deepEqual(goodsOf('Bông tai nữ khuyên tròn mạ vàng 18K'), ['earring'])
  assert.deepEqual(goodsOf('BÔNG TAI bạc'.normalize('NFD')), ['earring'], '拆开写的声调也认得')
  assert.deepEqual(goodsOf('Set dây chuyền và lắc tay'), ['necklace', 'bracelet'])
  assert.deepEqual(goodsOf('Nhẫn bạc nữ'), ['otherJewelry'])
  assert.deepEqual(goodsOf('Hạnh nhân rang bơ'), [], '杏仁不是戒指')
  assert.deepEqual(goodsOf('Khuyến mãi áo thun'), [], '促销不是耳环')
  assert.deepEqual(goodsOf('Vòng cổ cho mèo'), [], '猫项圈不算')
  assert.deepEqual(goodsOf('Đèn ring light livestream'), [])
  assert.deepEqual(goodsOf('925银耳钉'), ['earring'])
  assert.deepEqual(goodsOf('Tai nghe bluetooth'), [])
  assert.deepEqual(shopGoods([...Array(18).fill('Bông tai nữ'), 'Vòng cổ', 'Vòng cổ', 'Lắc tay']), ['earring'], '不到一成的不算主要在卖')
  assert.deepEqual(shopGoods(['Áo thun', 'Quần jean', 'Bông tai']), ['earring'])
  assert.deepEqual(shopGoods(['Áo thun', 'Quần jean', 'Váy', 'Bông tai']), [], '不是首饰店')
  assert.equal(sellByOf({ videoGmv: 9, liveGmv: 1 }), 'video')
  assert.equal(sellByOf({}), undefined)
  const video = (...products: string[]) => ({ products })
  const base = { categories: ['Fashion Accessories'], goods: ['earring' as const] }
  const sold = fitOf({ ...base, videos: [video('Bông tai A'), video('Bông tai B'), video('Áo')] })
  assert.deepEqual([sold.level, sold.reason, sold.hits, sold.total], ['strong', 'sold', 2, 3])
  assert.equal(fitOf({ ...base, videos: [video('Vòng cổ')] }).reason, 'jewelry')
  assert.equal(fitOf({ ...base, videos: [video('Bông tai')], videoGmv: 1, liveGmv: 9 }).level, 'maybe', '卖过但主要靠直播')
  assert.deepEqual([fitOf({ ...base, videos: [video('Nồi cơm')], liveGmv: 9 }).level, fitOf({ ...base, videos: [], categories: ['Beauty'] }).reason, fitOf({ ...base, videos: [], categories: ['Kitchenware'] }).reason, fitOf({ ...base, videos: [], categories: [] }).reason], ['weak', 'style', 'other', 'unknown'])
  const ours = fitOf({ ...base, videos: [], links: [{ shopId: 'b', shopName: 'B', samples: 1, orders: 6, kinds: ['earring'] }] })
  assert.deepEqual([ours.level, ours.reason, ours.orders, ours.shopName], ['strong', 'sales', 6, 'B'])
  assert.ok(fitRank(ours) > fitRank(sold) && fitRank(sold, 0) > fitRank({ level: 'maybe', reason: 'jewelry' }, 9e9))

  const at = 0
  const day = (n: number) => n * DAY
  const numbers = { invited: 500, responded: 60, shipped: 40, shippedPosted: 30, posted: 32, postedSold: 15, at }
  assert.equal(effectStage([{ ...numbers, invited: 60 }], day(60)), 'few')
  assert.equal(effectStage([numbers], day(2)), 'early')
  assert.equal(effectStage([{ ...numbers, responded: 8 }], day(6)), 'respond')
  assert.equal(effectStage([{ ...numbers, shipped: 10 }], day(13)), 'ship')
  assert.equal(effectStage([{ ...numbers, shippedPosted: 5 }], day(26)), 'post')
  assert.equal(effectStage([{ ...numbers, shippedPosted: 5 }], day(20)), 'ok', '样品刚到，先不说不发视频')
  assert.equal(effectStage([{ ...numbers, postedSold: 2 }], day(40)), 'sell')
  const row = { key: 'a:1', shopId: 'a', creatorId: '1', handle: '', nickname: '', followers: 1, orders: 3, lastVideoAt: 0, kinds: ['earring' as const], noVideo: true, invited: [] }
  const all = { orders: true, recent: true, same: true, noVideo: true }
  assert.equal(repeatMatch(row, all, ['earring'], DAY), false)
  assert.equal(repeatMatch({ ...row, lastVideoAt: 1, noVideo: false }, all, ['earring'], DAY), true)
  assert.equal(repeatMatch({ ...row, lastVideoAt: 1, noVideo: false }, all, ['necklace'], DAY), false)

  // 类目：两级、只选二级；平台没给名字就留空
  assert.deepEqual(parseCategoryList({ options: { 2: { option_list: [{ id: '605248', name: 'Fashion Accessories', option_children: [{ id: '9051', option_name: 'Hair Accessories' }, { id: '9052' }] }, { id: 'x' }] } } }), [{ id: '605248', name: 'Fashion Accessories', children: [{ id: '9051', name: 'Hair Accessories' }, { id: '9052', name: '' }] }])
  assert.match(JSON.stringify(discoverBody({ shopId: 's', categoryIds: ['605248:9051', 'bad'] } as any, {} as any, 1)), /"605248","9051"/)
}

const wrap = (value: unknown) => ({ value, is_authorized: true, status: 0 })
async function market() {
  const { creatorHubRepo: repo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { creatorHubService: service, setMarketPageForTest } = await import('../src/main/modules/tiktok-creator-hub/service')
  const { outreachRepo } = await import('../src/main/modules/creator-outreach/repo')
  const { resetCreatorLinks } = await import('../src/main/modules/tiktok-creator-hub/creatorLinks')
  const now = Date.now()
  for (const [id, name] of [['s1', 'A'], ['s2', 'B']]) repo.saveShop({ id, name, region: 'VN', shopId: id === 's1' ? '1' : '2', loginState: 'valid', createdAt: now, updatedAt: now } as any)
  outreachRepo.markInvited('s2', ['7'], now - DAY)
  resetCreatorLinks()
  // 每页 12 人共 20 页；每 10 人里 1 人卖过耳环
  const contents = { mainFrame: { executeJavaScript: async (code: string) => {
    const page = Number(/"page\\?":\s*(\d+)/.exec(code)?.[1] ?? 0)
    const people = Array.from({ length: 12 }, (_, i) => page * 12 + i + 1).map((n) => ({ creator_oecuid: wrap(String(n)), handle: wrap(`h${n}`), nickname: wrap(`N${n}`), follower_cnt: wrap('1000'), video_avg_view_cnt: wrap(String(1000 + n)), top_video_data: wrap([{ item_id: String(n), video_products: [{ name: n % 10 === 0 ? 'Bông tai nữ' : 'Nồi cơm' }] }]) }))
    return { status: 200, text: JSON.stringify({ code: 0, next_pagination: { has_more: page < 19, next_page: page + 1 }, creator_profile_list: people }) }
  } } }
  setMarketPageForTest((_target, task) => task(contents as any))
  const query = { shopId: 's1', goods: ['earring' as const], sort: 'fit' as const }
  const seen: string[] = []
  const first = await service.marketBrowse({ query, page: 1 })
  assert.equal(first.rows[0]?.fit?.level, 'strong', JSON.stringify(first.rows[0]?.topVideos))
  const strongFirst = first.rows.findIndex((row) => row.fit?.level !== 'strong')
  assert.ok(strongFirst > 0 && first.rows.slice(strongFirst).every((row) => row.fit?.level !== 'strong'), '很适合的都在前面')
  assert.equal(Object.values(first.fit!).reduce((a, b) => a + b), first.kept)
  seen.push(...first.rows.map((row) => row.id))
  for (let page = 2; page <= 4; page += 1) seen.push(...(await service.marketBrowse({ query, page })).rows.map((row) => row.id))
  assert.equal(new Set(seen).size, seen.length, '边读边翻页不重复')
  assert.deepEqual((await service.marketBrowse({ query, page: 1 })).rows[0]?.fit?.level, 'strong')
  const strong = await service.marketBrowse({ query, page: 1, strong: true })
  assert.ok(strong.rows.length > 0 && strong.rows.every((row) => row.fit?.level === 'strong'))
  const other = await service.marketBrowse({ query, rules: { otherShopDays: 30 }, page: 1 })
  assert.equal(other.excludedByReason.otherShop, 1)
  assert.equal((await service.marketBrowse({ query: { shopId: 's1', sort: 'gmv' }, page: 1 })).fit, undefined, '没选要带的货就不判断')
  service.marketPickStart({ query, count: 10 })
  for (let i = 0; service.marketPickProgress('s1')?.status === 'running' && i < 600; i += 1) await new Promise((resolve) => setTimeout(resolve, 20))
  const picked = service.marketPickResult('s1')
  assert.equal(picked.length, 10)
  assert.ok(picked.every((row) => row.fit?.level === 'strong'), '快速选人先要很适合的')
  setMarketPageForTest()
}

async function outreach() {
  const { creatorHubRepo: repo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { outreachRepo } = await import('../src/main/modules/creator-outreach/repo')
  const { creatorOutreachService: service, setOutreachDepsForTest } = await import('../src/main/modules/creator-outreach/service')
  const { resetCreatorLinks } = await import('../src/main/modules/tiktok-creator-hub/creatorLinks')
  let now = new Date(2026, 11, 28, 10).getTime()
  const shops = ['a', 'b'].map((id) => ({ id, name: `Shop ${id}`, region: 'VN', shopId: id === 'a' ? '11' : '22', loginState: 'valid', createdAt: 1, updatedAt: 1 }) as any)
  for (const shop of shops) repo.saveShop(shop)
  const groups = new Map<string, { name: string; people: string[]; accepted: Set<string> }>()
  let hide = 0 // 建好的组里少几个人（平台悄悄没放进去）
  let refuse = false
  let offline = false
  let creates = 0
  const sent: string[] = []
  const page: any = {
    async api(path: string, body: any) {
      if (path.endsWith('/quota/connection/check')) return { code: 0, data: { is_pass: true } }
      if (path.endsWith('/create')) {
        const people = body.invitation_group.creator_id_list.map((item: any) => item.base_info.creator_oec_id)
        if (refuse) return { code: 0, data: { conflict_list: people.map((id: string) => ({ creator_id: id })) } }
        creates += 1
        const id = String(9000 + creates)
        groups.set(id, { name: body.invitation_group.name, people: people.slice(hide), accepted: new Set() })
        return { code: 0, data: { invitation_group: { id } } }
      }
      if (path.endsWith('/creators_add')) { const group = groups.get(body.group_id)!; group.people.push(...body.creator_ids); return { code: 0, data: { success_cnt: body.creator_ids.length } } }
      if (path.endsWith('/detail')) {
        if (offline) throw new Error('OUTREACH_PAGE_TIMEOUT')
        const group = groups.get(body.invitation_group_id)!
        return { code: 0, data: { invitation: { id: body.invitation_group_id, name: group.name, creator_id_list: group.people.map((id) => ({ base_info: { creator_id: id, creator_oec_id: id }, product_add_cnt: group.accepted.has(id) ? 1 : 0 })) } } }
      }
      if (path.endsWith('/search')) {
        const rows = body.invitation_group_status === 4 || body.search_params.query_items ? [] : [...groups].map(([id, group]) => ({ id, name: group.name, start_time: String(now), end_time: String(now + 9 * DAY), creator_cnt: group.people.length, creator_added_cnt: group.accepted.size, group_status: 1, product_list: [] }))
        return { code: 0, data: { total: rows.length, invitation_list: rows } }
      }
      throw new Error(`unexpected ${path}`)
    },
    async sendMessage(id: string) { sent.push(id) },
    close() {},
  }
  setOutreachDepsForTest({ now: () => now, random: () => 0, shops: () => shops, page: async () => page, release: () => undefined, drop: () => undefined, markLogin: () => undefined, presetAdsCommission: async () => 6 })
  service.saveSettings({ inviteBatch: 50, inviteGapSeconds: 5, messageGapSeconds: 8, jitterSeconds: 0, dailyInvites: 1000, dailyMessages: 500 })
  const real = global.setTimeout
  ;(global as any).setTimeout = (fn: () => void, ms?: number) => real(fn, Math.min(Number(ms) || 0, 5))
  const settle = async (check: () => boolean, what: string) => { for (let i = 0; !check(); i += 1) { if (i > 800) throw new Error(`timeout ${what} ${JSON.stringify(service.list().map((t) => [t.name, t.kind, t.status, t.note, t.trial, t.repeat, t.counts]))}`); await new Promise((resolve) => real(resolve, 10)) } }
  const task = (id: string) => service.list().find((item) => item.id === id)!
  const people = (count: number, from: number) => Array.from({ length: count }, (_, i) => ({ creatorId: String(from + i), handle: `h${from + i}`, nickname: '', fit: i < 60 ? 'strong' as const : 'weak' as const }))
  const product = (productId: string) => ({ productId, title: 'Bông tai', commission: 15 })
  const input = (count: number, from: number) => ({ shopId: 'a', kind: 'invite' as const, name: `T${from}`, message: 'Chào bạn', products: [product('1')], creators: people(count, from), trial: true })
  try {
    // 试发正常：第一批只有 50 人，核对完自动发剩下的
    const good = service.create(input(120, 10_000))
    await settle(() => task(good.id).status === 'done', 'good')
    assert.deepEqual([task(good.id).trial?.state, task(good.id).trial?.joined, task(good.id).counts.done], ['passed', 50, 120])
    assert.equal(service.create(input(50, 20_000)).trial, undefined, '50 人以内不用试')
    await settle(() => service.list().every((item) => item.status === 'done'), 'small')

    // 只进组 30 人：停下，「今天」里看得到；点继续才发剩下的
    hide = 20
    const low = service.create(input(80, 30_000))
    await settle(() => task(low.id).status === 'paused', 'low')
    assert.equal(task(low.id).note, 'trialLow')
    assert.ok(task(low.id).counts.queued >= 30)
    assert.ok((await service.today('a'))[0]!.stopped.some((item) => item.note === 'trialLow'))
    hide = 0
    service.resume(low.id)
    await settle(() => task(low.id).status === 'done', 'resumed')
    assert.equal(task(low.id).counts.queued, 0)

    // 核对时没连上：不算失败，过会儿再核对
    offline = true
    const flaky = service.create(input(60, 40_000))
    await settle(() => task(flaky.id).note === 'trialCheck', 'offline')
    assert.deepEqual([task(flaky.id).status, task(flaky.id).counts.queued], ['running', 10])
    offline = false
    now += 11 * 60_000
    await settle(() => task(flaky.id).status === 'done', 'flaky')
    assert.equal(task(flaky.id).trial?.state, 'passed')

    // 效果：接受了或申请样品都算有回应；每天早上自动读一次谁接受了
    const invites = outreachRepo.doneInvites('a')
    for (const item of invites.slice(0, 12)) groups.get(item.groupId!)?.accepted.add(item.creatorId)
    now += DAY
    await service.refreshGroupsNow()
    const effect = await service.funnel('a')
    assert.equal(effect.responded, 12)
    assert.equal(effect.fit.find((item) => item.level === 'strong')!.responded, 12)
    assert.equal(effect.batches.reduce((sum, batch) => sum + batch.responded, 0), 12)
    assert.ok(effect.groupsAt === now)
    assert.equal((await service.funnel('a', undefined, 30)).creators, effect.creators)
    now += 40 * DAY
    assert.equal((await service.funnel('a', undefined, 30)).creators, 0, '30 天以前的不算')
    now -= 40 * DAY

    // 老达人：出过单的才列；拉黑的不列
    const order = (shopId: string, creatorId: string, n: number, extra = {}) => ({ id: `${shopId}:o${creatorId}${n}:1`, shopId, orderId: `o${creatorId}${n}`, skuId: '1', productId: '5', productTitle: 'Bông tai cũ', creatorId, creatorHandle: `k${creatorId}`, creatorNickname: '', contentType: 'video', createdAt: now - 10 * DAY, unitPrice: 100, quantity: 1, amount: 100, refundQuantity: 0, returnQuantity: 0, settlementStatus: 0, commissionBase: 100, estCommission: 10, estAdsCommission: 0, syncedAt: now, exactIds: true, ...extra }) as any
    repo.upsertOrders([...['10001', '801', '802', '803', '804', '805'].flatMap((id) => [1, 2, 3].map((n) => order('a', id, n))), ...['901', '902'].map((id) => order('b', id, 1)), order('b', '903', 1, { settlementStatus: 303 })])
    repo.saveProfile({ id: 'b:902', shopId: 'b', creatorId: '902', tags: [], blocked: true, updatedAt: now } as any)
    resetCreatorLinks()
    const list = await service.repeatCandidates()
    assert.equal(list.verdict, undefined)
    assert.deepEqual(list.rows.map((row) => [row.creatorId, row.orders]).sort(), [['10001', 3], ['801', 3], ['802', 3], ['803', 3], ['804', 3], ['805', 3], ['901', 1]])
    assert.deepEqual([list.rows.find((row) => row.creatorId === '10001')!.invited, list.rows[0]!.kinds], [['1'], ['earring']])

    // 平台不让：换三位都被拒才下结论，没发的和被拒的都改私信，另一家店也一样
    const start = () => service.repeatStart({ inviteMessage: 'Chào {shop}', message: 'Chào {name}, mẫu mới {product}', shops: [{ shopId: 'b', product: product('2'), creatorIds: ['901', '902'] }, { shopId: 'a', product: product('1'), creatorIds: ['10001', '801', '802', '803', '804', '805'] }] })
    refuse = true
    const tasks = await start()
    assert.deepEqual(tasks.map((item) => [item.shopId, item.kind]), [['a', 'invite'], ['b', 'invite'], ['a', 'message']], '这款已经邀约过的人直接私信')
    assert.equal(tasks[0]!.trial?.size, 1)
    await settle(() => service.list().filter((item) => item.repeat).every((item) => item.status === 'done'), 'refused')
    assert.equal(task(tasks[0]!.id).note, 'repeatRefused')
    assert.ok(task(tasks[1]!.id).repeat?.messageTask)
    assert.deepEqual([...sent].sort(), ['10001', '801', '802', '803', '804', '805', '901'])
    assert.equal((await service.repeatCandidates()).verdict, 'no')

    // 31 天后结论过期，这次平台让：先发 1 人，核对进组后两家店都接着发
    refuse = false
    now += 31 * DAY
    sent.length = 0
    const again = await start()
    await settle(() => again.every((item) => task(item.id).status === 'done'), 'allowed')
    assert.equal(task(again[0]!.id).trial?.state, 'passed')
    assert.equal(task(again[0]!.id).counts.done, 5)
    assert.equal(task(again[1]!.id).counts.done, 1)
    assert.deepEqual(sent, ['10001'])
    assert.equal((await service.repeatCandidates()).verdict, 'ok')

    // 先试的被停掉：等着的那家自己来试，不会一直等
    now += 31 * DAY
    const third = service.create({ ...input(1, 50_000), trial: undefined, repeat: true }, { repeat: { fallback: 'hi', waitFor: 'gone' }, note: 'waitTrial' })
    await settle(() => task(third.id).status === 'done', 'orphan')
    assert.equal(task(third.id).trial?.state, 'passed')
  } finally {
    ;(global as any).setTimeout = real
  }
}

async function main() {
  rules()
  await market()
  await outreach()
  console.log('creator fit smoke ok')
  process.exit(0)
}
main().catch((error) => { console.error(error); process.exit(1) })
