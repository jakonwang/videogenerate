/**
 * 达人这条线：按新品类找新人（打分、排除、搜索上限、碰到滑块停）、好片参考、近 30 天效果。
 * 运行：npx tsx test/ai-manager-creator-line.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'vg-creator-line-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')
const DAY = 86_400_000

async function main() {
  const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')
  const { messageProblem } = await import('../src/shared/creatorOutreach')
  const scout = await import('../src/main/modules/ai-manager/newKindScout')
  const { filmGuide, referenceBook } = await import('../src/main/modules/ai-manager/filmGuide')
  const { creatorEffect } = await import('../src/main/modules/ai-manager/creatorEffect')
  const { splitCreatorCandidates } = await import('../src/main/modules/ai-manager/creatorGuard')
  const creators = await import('../src/main/modules/ai-manager/creators')
  const now = new Date(2026, 11, 23, 11).getTime()

  /* ---- 打分和排除 */
  const row = (id: string, extra: object = {}) => ({ creatorId: id, handle: `h${id}`, nickname: `N${id}`, followers: 8_000, unitsSold: 900, topVideos: [{ itemId: '1', title: '', plays: 1, likes: 0, comments: 0, products: ['Dây chuyền sao'] }], invitedIn90d: false, collaborated: false, blockedByShop: false, lastSeenAt: 1, ...extra })
  const avoid = { now, marks: [{ shopId: 'x', creatorId: '2', messages: 0, invitedAt: now - 60 * DAY }, { shopId: 'x', creatorId: '3', messages: 1, messagedAt: now - 40 * DAY }], known: new Set(['4']), blocked: new Set(['5']), busy: new Set(['6']), ownHandles: new Set(['h7']) }
  const earring = [{ itemId: '1', title: '', plays: 1, likes: 0, comments: 0, products: ['Bông tai hoa'] }]
  const three = [1, 2, 3].map(() => row('0').topVideos[0]!)
  const list = scout.rankScout({ kind: 'necklace', band: [2_000, 20_000], avoid, rows: [
    row('1'), row('2'), row('3'), row('4'), row('5'), row('6'), row('7'), row('8', { topVideos: earring }), row('9', { invitedIn90d: true }), row('9', { lastSeenAt: 9 }),
    row('10', { topVideos: three }), row('11', { platformFulfillmentRate: 0.1 }), row('12', { followers: 3_000_000 }),
  ] })
  assert.deepEqual(list.map((item) => item.creatorId), ['10', '1', '3', '12'], '联系过、合作过、拉黑、自己的号、没拍过项链、履约差的都不要；拍得多的在前，粉丝差太多的在后')
  assert.deepEqual(scout.followerBand([1, 2]), [2_000, 100_000])
  assert.equal(scout.scoutQuery('anklet', 's1', 'VN').keyword, 'lắc chân')

  /* ---- 搜索：限次数、碰到滑块停、登录过期停 */
  const settings = normalizeAiManagerSettings({ enabled: true, caps: { creators: { scoutSearch: true } } } as any)
  const target = (shopId: string, kind: 'necklace' | 'bracelet' | 'anklet' | 'ring') => ({ code: `D-${kind}`, kind, shopId, productId: '900', title: 'Dây chuyền sao', stock: 50 })
  let targets = [target('s1', 'necklace')]
  let searched: string[] = []
  let fail = ''
  const deps = { shops: [{ id: 's1', name: 'A', region: 'VN' }, { id: 's2', name: 'B', region: 'VN' }], targets: async () => targets, search: async (query: { shopId: string; keyword?: string }) => { searched.push(`${query.shopId}:${query.keyword}`); if (fail) throw new Error(fail); return [row('21')] } }
  const tick = async (at: number, on = settings) => { scout.resetScoutForTest(); return scout.scoutTick(on, deps, at) }
  assert.equal(await tick(now, normalizeAiManagerSettings({})), null, '店长关着不搜')
  assert.equal(await tick(now, normalizeAiManagerSettings({ enabled: true })), null, '搜索开关默认关')
  assert.deepEqual(searched, [])
  assert.equal(await tick(now, { ...settings, permissions: { ...settings.permissions, creator_invite: 'off' } }), null)
  assert.equal(await tick(new Date(2026, 11, 23, 23).getTime()), null, '夜里不搜')
  assert.equal((await tick(now))!.ok, true)
  assert.equal((await scout.scoutFound('necklace')).length, 1)
  assert.equal(await tick(now + 60 * 60_000), null, '7 天内同一个品类不重复搜')
  targets = [target('s1', 'necklace'), target('s1', 'bracelet'), target('s1', 'ring'), target('s2', 'anklet')]
  assert.equal(await tick(now + 10 * 60_000), null, '两次之间隔 30 分钟')
  fail = 'CREATOR_HUB_MARKET_VERIFY'
  assert.deepEqual(await tick(now + 60 * 60_000), { shopId: 's1', kind: 'bracelet', ok: false, stop: 'verify' })
  assert.match((await scout.scoutAlerts(now + 60 * 60_000))[0]!.title, /要你拖一下滑块/)
  assert.equal((await scout.scoutAlerts(now + 60 * 60_000))[0]!.key, 'creators:scout:s1:verify:2026-12-23', '同一个店同一种情况一天一个 key')
  fail = ''
  assert.equal((await tick(now + 2 * 60 * 60_000))!.shopId, 's2', '要拖滑块的店停一天，别的店照常')
  targets.push(target('s2', 'ring'))
  assert.equal(await tick(now + 3 * 60 * 60_000), null, '一天最多 3 次')
  assert.deepEqual(searched, ['s1:dây chuyền', 's1:vòng tay', 's2:lắc chân'])

  /* ---- 好片参考 */
  const video = (extra: object = {}) => ({ itemId: '7683118844654898452', creatorHandle: 'best.one', title: 'Xinh quá #bongtai {x} 0912345678', postedAt: now - 5 * DAY, orders: 30, productIds: ['p1'], productTitles: ['Bông tai sao'], ...extra })
  const book = referenceBook([video(), video({ creatorHandle: 'second', orders: 9 }), video({ creatorHandle: 'low', orders: 4, productIds: ['p3'] }), video({ creatorHandle: 'two', orders: 99, productIds: ['p1', 'p3'] })], new Map([['p1', ['A-36']], ['p2', ['A-36']], ['p3', ['A-9']], ['p4', ['A-36', 'A-9']]]))
  assert.equal(book.find('p1')!.creatorHandle, 'best.one')
  assert.equal(book.find('p1', '@Best.One')!.creatorHandle, 'second', '不拿他自己的视频给他看')
  assert.equal(book.find('p2')!.creatorHandle, 'best.one', '同款另一个链接也认得')
  assert.equal(book.find('p3'), undefined, '不到 5 单、挂好几个商品的不算')
  assert.equal(book.find('p4'), undefined, '一个链接好几款，分不清就不配')
  const guide = filmGuide(video() as any, 'VN')!
  assert.match(guide.text, /@best\.one, đăng ngày 18\/12.*1\) .*2\) .*3\) /)
  assert.equal(messageProblem(guide.text, 1000), undefined, '发得出去：没有网址、电话')
  assert.doesNotMatch(guide.text, /09123|[{}]|#/)
  assert.equal(guide.url, 'https://www.tiktok.com/@best.one/video/7683118844654898452')
  assert.match(guide.zh, /怎么拍/)
  assert.equal(filmGuide(video({ productTitles: ['Ốp lưng'] }) as any, 'VN'), null, '不是首饰不写')

  /* ---- 近 30 天效果 */
  const sample = (id: number, extra: object = {}) => ({ creatorId: `c${id}`, productId: 'p1', productTitle: 'Bông tai', stage: 'awaiting_content', createdAt: now - 20 * DAY, ...extra }) as any
  const effect = creatorEffect({
    now, codes: new Map([['p1', ['A-36']], ['p2', ['A-36']]]),
    samples: [...Array.from({ length: 10 }, (_, n) => sample(n)), sample(20, { stage: 'pending_review' }), sample(21, { createdAt: now - 40 * DAY }), sample(22, { createdAt: now - DAY })],
    videos: [{ creatorId: 'c1', postedAt: now - 10 * DAY, orders: 7, productIds: ['p2'] }, { creatorId: 'c2', postedAt: now - 25 * DAY, orders: 50, productIds: ['p1'] }, { creatorId: 'c3', postedAt: now - DAY, orders: 0, productIds: ['p1'] }],
    sends: [
      { task: { kind: 'message', name: 'AI 店长 · 请达人再拍 12-20' }, items: [{ creatorId: 'c1', at: now - 12 * DAY, status: 'done' }, { creatorId: 'c9', at: now - 12 * DAY, status: 'done' }] },
      { task: { kind: 'message', name: 'AI 店长 · 请达人再拍 12-21' }, items: [{ creatorId: 'c1', at: now - 11 * DAY, status: 'done' }] },
      { task: { kind: 'invite', name: 'x' }, items: [{ creatorId: 'c3', at: now - 2 * DAY, status: 'done' }] },
    ],
  })
  assert.deepEqual(effect.samples, { total: 11, posted: 2, sold: 1, orders: 7, rate: 0.2 }, '发样品以前的视频不算；同款换链接也算；刚批的不算进比例')
  assert.deepEqual(effect.styles.map((item) => [item.key, item.total]), [['A-36', 11]])
  assert.deepEqual(effect.talks.map((item) => [item.key, item.total, item.posted, item.orders, item.rate]), [['comeback', 2, 1, 7, null], ['invite', 1, 1, 0, null]], '人少不给比例')

  /* ---- 整条走一遍：主推款 → 待批准名单 → 只请留下的人 */
  const { creatorHubRepo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  const { growth } = await import('../src/main/modules/ai-manager/growth/service')
  const { creatorOutreachService } = await import('../src/main/modules/creator-outreach/service')
  const real = Date.now()
  creatorHubRepo.saveShop({ id: 's1', name: 'S', region: 'VN', shopId: '1', loginState: 'valid', lastSyncAt: real, createdAt: real, updatedAt: real } as any)
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 's1', now: real, products: [{ productId: '900', title: 'Dây chuyền sao, đẹp', status: 'live', stock: 50, skus: [], createdAt: real - 90 * DAY }] } as any)
  storeProductsRepo.saveIndex([{ id: storeProductsRepo.ids({ shopKey: 's1' } as any, ['s1'])[0]!, codes: [{ code: 'D-21', stock: 50 }], via: 'title', conflict: '', views: 1, sold: 1, search: '' }])
  growth.mainCodes = async () => ['D-21']
  creatorHubRepo.upsertPool(Array.from({ length: 8 }, (_, n) => ({ ...row(String(100 + n)), id: `s1:${100 + n}`, shopId: 's1', categories: [], sources: [], starred: false })) as any, 'test')
  // 搜索开关关着：照样用本机已有的达人出名单
  const off = normalizeAiManagerSettings({ enabled: true })
  assert.ok((await creators.creatorCandidates({ settings: off, now: real, recentKeys: new Set(), useAi: false })).some((item) => item.key.startsWith('creators:scout:')))
  // 拒绝过的人挑人时就跳过；整款拒绝过就不提
  const refusedOnly = async (topic: boolean, ids: string[]) => (await creators.creatorCandidates({ settings: off, now: real, recentKeys: new Set(), useAi: false, refused: { topic: () => topic, people: (kind) => new Set(kind === 'scout' ? ids : []) } })).find((item) => item.key.startsWith('creators:scout:'))
  assert.equal((await refusedOnly(false, ['100']))!.people!.some((item) => item.id === '100'), false)
  assert.equal(await refusedOnly(true, []), undefined)
  const auto = { ...settings, permissions: { ...settings.permissions, creator_invite: 'auto' as const } }
  const found = (await creators.creatorCandidates({ settings: auto, now: real, recentKeys: new Set(), useAi: false })).find((item) => item.key.startsWith('creators:scout:'))!
  assert.match(found.title, /给主推款 D-21（项链）请 9 位新达人/)
  assert.equal(found.forceApprove, true)
  const split = splitCreatorCandidates([found], { now: real, caps: auto.caps.creators, isAuto: () => true, actions: [] }).candidates
  assert.deepEqual([split.length, split[0]!.forceApprove, split[0]!.key.includes(':auto:')], [1, true, false], '设成自动也要你批准')
  const made: any[] = []
  ;(creatorOutreachService as any).create = (input: any) => { made.push(input); return { id: 't1', counts: { queued: input.creators.length, running: 0, done: 0 } } }
  const done = await creators.executeCreator(found.payload, { exclude: ['100'] }, settings.creators)
  assert.deepEqual([made[0].kind, made[0].creators.length, made[0].products[0].productId, made[0].products[0].adsCommission, done.size, done.background], ["invite", 8, "900", 3, 8, undefined])

  /* ---- 催视频带上同款好片；你改过的字照你的发，走原来的私信任务 */
  creatorHubRepo.replaceVideos('s1', [{ ...video({ productIds: ['901'] }), id: 's1:v', shopId: 's1', creatorId: '50', creatorNickname: 'B', followers: 1, gmv: 9, syncedAt: real }] as any)
  creatorHubRepo.upsertSamples([{ id: 's1:a1', shopId: 's1', applyId: 'a1', creatorId: '60', creatorHandle: 'late', creatorNickname: 'Lan', followers: 5, productId: '901', productTitle: 'Bông tai sao', skuId: '1', status: 50, stage: 'awaiting_content', hasSampleOrder: true, createdAt: real - 40 * DAY, stageSince: real - 30 * DAY, platformOverdue: false, syncedAt: real }] as any)
  const nudge = (await creators.creatorCandidates({ settings, now: real, recentKeys: new Set(), useAi: false })).find((item) => item.key.startsWith('creators:nudge:'))!
  assert.match(nudge.reason, /1 位带上同款好片/)
  assert.match(nudge.chats![0]!.them, /tiktok\.com\/@best\.one\/video/, '网址只给你核对')
  assert.match(nudge.chats![0]!.reply, /Lan.*@best\.one/)
  assert.doesNotMatch(nudge.chats![0]!.reply, /https?:/)
  await creators.executeCreator(nudge.payload, {}, settings.creators)
  assert.deepEqual([made.at(-1).kind, made.at(-1).texts['60'] === nudge.chats![0]!.reply], ['message', true])
  await creators.executeCreator(nudge.payload, { texts: { a1: 'sửa' } }, settings.creators)
  assert.equal(made.at(-1).texts['60'], 'sửa')

  console.log('ai-manager creator line smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
