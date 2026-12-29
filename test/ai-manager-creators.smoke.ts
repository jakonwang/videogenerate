/**
 * AI 店长六期（达人）：设置、按人数算的每天上限、手机排队后列表去掉、摘要瘦身、日报文字、店铺当地时间。
 * 运行：npx tsx test/ai-manager-creators.smoke.ts
 */
import { replyNeedsOwner } from '../src/shared/creatorInbox'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'vg-ai-manager-creators-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')

const HOUR = 3_600_000

async function main() {
  const shared = await import('../src/shared/aiManager')
  const sync = await import('../src/shared/cloud/aiManagerSync')
  const creators = await import('../src/main/modules/ai-manager/creators')

  // ---- 设置：默认值、范围
  const defaults = shared.normalizeAiManagerSettings({})
  assert.equal(defaults.areas.creators, true)
  for (const tool of shared.AI_MANAGER_CREATOR_TOOLS) assert.equal(defaults.permissions[tool], 'approve', `${tool} 默认等批准`)
  assert.equal(defaults.creators.autoSync, true)
  assert.equal(defaults.creators.feishuDaily, false)
  const odd = shared.normalizeAiManagerSettings({ creators: { syncHour: 30, commission: 500, productCount: 0, offShops: ['a', 'a', 2], template: { name: 'x' } } })
  assert.equal(odd.creators.syncHour, 23)
  assert.equal(odd.creators.commission, 80)
  // 广告佣金：老设置里没有就是 3，普通佣金不变
  const adsOf = (input: object) => { const { commission, adsCommission } = shared.normalizeAiManagerSettings({ creators: { commission: 12, ...input } }).creators; return [commission, adsCommission] }
  assert.deepEqual([{}, { adsCommission: 5 }, { adsCommission: 500 }, { adsCommission: -4 }].map(adsOf), [[12, 3], [12, 5], [12, 80], [12, 1]])
  assert.equal(odd.creators.productCount, 1)
  assert.deepEqual(odd.creators.offShops, ['a', '2'])
  assert.equal(odd.creators.template, undefined, '模板没有筛选条件就不要')

  // ---- 店铺当地时间：越南 UTC+7
  const at = Date.UTC(2026, 11, 18, 20, 0) // 越南 19 日 03:00
  assert.equal(new Date(creators.shopDayStart(at, 'VN') + 7 * HOUR).toISOString(), '2026-12-19T00:00:00.000Z')

  // ---- 手机排队：排过的样品、回复从列表里拿掉；同意带上调整
  const shop = {
    shopId: 's1', shopName: 'Shop', currency: 'VND', day: '2026-12-17', gmv: 6_310_000, prevGmv: 5_350_000, orders: 12,
    newSellers: [], monthSellers: 27, pendingSamples: 3, needLook: 2, overdue: 5, nudgeToday: 3, replies: 4, repliesWaiting: 2,
    sync: { at, state: 'ok' as const }, summary: '', todo: [],
    samples: [1, 2, 3].map((n) => ({ applyId: `a${n}`, creatorId: `c${n}`, handle: `h${n}`, followers: 1000, productTitle: 'p', appliedAt: at, shipped: 0, videos: 0, gmv: 0, verdict: 'review' as const, why: '' })),
    inbox: [1, 2].map((n) => ({ conversationId: `v${n}`, creatorId: `c${n}`, handle: `h${n}`, gmv: 0, lastText: 'hi', lastAt: at })),
  }
  const state = {
    settings: defaults, stats: {} as never, latestRun: null, runsToday: [], pending: [{ id: 'p1', status: 'pending' }] as never, recentDecided: [], actions: [],
    running: false, alerts: [], checksToday: [], paused: {}, latestReview: null, lessons: [], chat: [], asking: false, delegationTips: [],
    creators: { at, shops: [shop] },
  } as unknown as Parameters<typeof sync.buildAiManagerDigest>[0]
  const digest = sync.buildAiManagerDigest(state, { at, dailyRanOn: '2026-12-18' })
  const offline = sync.offlineState(digest, [
    { id: 'd1', data: { kind: 'creatorSample', decidedAt: at, creator: { shopId: 's1', applyId: 'a2', action: 'approve' } } },
    { id: 'd2', data: { kind: 'creatorReply', decidedAt: at, creator: { shopId: 's1', conversationId: 'v1', text: 'ok' } } },
    { id: 'd3', data: { kind: 'approve', decidedAt: at, target: 'p1', options: { exclude: ['a1'] } } },
  ], at + HOUR)
  assert.deepEqual(offline.creators!.shops[0]!.samples.map((item) => item.applyId), ['a1', 'a3'])
  assert.deepEqual(offline.creators!.shops[0]!.inbox.map((item) => item.conversationId), ['v2'])
  assert.equal(offline.pending[0]!.queued, 'approve')
  assert.equal(offline.offline.queued, 3)

  // ---- 摘要太大：先砍达人列表
  const big = { ...state, creators: { at, shops: [{ ...shop, samples: Array.from({ length: 30 }, (_, n) => ({ ...shop.samples[0]!, applyId: `b${n}`, why: 'x'.repeat(9000) })) }] } } as typeof state
  const small = sync.buildAiManagerDigest(big, { at, dailyRanOn: '2026-12-18' })
  assert.ok(new TextEncoder().encode(JSON.stringify(small)).length <= 200 * 1024)
  assert.ok(small.creators!.shops[0]!.samples.length < 30)

  // ---- 日报文字（推飞书）
  const text = creators.creatorReportText({ at, shops: [shop] })
  assert.match(text, /Shop 昨天达人成交 6\.3M VND（\+18%）/)
  assert.match(text, /待审样品 3 份，2 份要你看/)
  assert.match(text, /5 人超期没发视频，今天可以催 3 人/)

  // ---- 审样品：24 小时内到期的最先，其余出单多的在前
  const row = (id: string, hours?: number) => ({ sample: { creatorId: id }, expireAt: hours == null ? undefined : at + hours * HOUR })
  const book = new Map([['big', { orders: 90, gmv30: 1 }], ['mid', { orders: 9, gmv30: 1 }]])
  assert.deepEqual(creators.sortSampleRows([row('none', 30), row('mid', 100), row('big', 150), row('late', 20), row('mid2', 25), row('soon', 2), row('gone', -5)], book, at).map((item) => item.sample.creatorId), ['soon', 'late', 'big', 'mid', 'mid2', 'none', 'gone'])
  // 复投名单里不再够条件的排后面；算不准的不动；快到期的照样最先
  const weak = new Map<string, any>([['a', { orders: 90, gmv30: 9, repeatOut: { kind: 'roi' } }], ['b', { orders: 50, gmv30: 1, repeatOut: { kind: 'unsure' } }], ['c', { orders: 5, gmv30: 1 }], ['d', { orders: 1, gmv30: 1, repeatOut: { kind: 'loss' } }]])
  assert.deepEqual(creators.sortSampleRows([row('a', 100), row('b', 100), row('c', 100), row('d', 3)], weak, at).map((item) => item.sample.creatorId), ['d', 'b', 'c', 'a'])
  // 两次收样不发视频：你自己的规则判通过、出过单、A 级，也建议拒绝
  const ledgerRow = (extra: object) => ({ noVideo: 0, samplesShipped: 3, gmv: 0, level: 'A', ...extra }) as unknown as Parameters<typeof creators.sampleAdvice>[1]
  const pass = { verdict: 'approve' as const, reasons: [] }
  assert.equal(creators.sampleAdvice(pass, ledgerRow({ noVideo: 2, gmv: 9e6 })).advice, 'reject')
  assert.equal(creators.sampleAdvice(pass, ledgerRow({ noVideo: 1 })).advice, 'approve')
  assert.equal(creators.sampleAdvice(pass, ledgerRow({ level: 'C' })).advice, 'skip')

  // ---- 照出单达人的样子找新人
  const seller = (n: number, followers: number, orders = 50) => ({ creatorId: `c${n}`, handle: `H${n}`, followers, orders })
  const sellers = [seller(1, 200), seller(2, 2000), seller(3, 3000), seller(4, 4000), seller(5, 6000), seller(6, 900_000), seller(7, 50, 19)]
  const categories = new Map([['c1', ['Fashion Accessories', 'Shoes']], ['c2', ['Fashion Accessories']], ['c3', ['Fashion Accessories', 'Health']]])
  const like = creators.lookalikeOf({ sellers, categories, ownHandles: new Set() })!
  assert.deepEqual(like.query, { categoryIds: ['605248'], followersMin: 2000, followersMax: 6000, sort: 'units' })
  assert.equal(like.from, 6)
  assert.match(like.text, /粉丝 2\.0K～6\.0K、做过 Fashion Accessories 类目/)
  assert.equal(creators.lookalikeOf({ sellers, categories: new Map(), ownHandles: new Set() })!.query.categoryIds, undefined, '不知道类目就不乱填')
  assert.equal(creators.lookalikeOf({ sellers: sellers.slice(0, 4), categories, ownHandles: new Set() }), null, '不到 5 位不提')
  assert.equal(creators.lookalikeOf({ sellers: sellers.slice(0, 5), categories, ownHandles: new Set(['h1']) }), null, '自己的号不算')

  // ---- 执行用存下来的条件，不看现在的模板；没有条件也没模板就不做
  const { creatorHubService } = await import('../src/main/modules/tiktok-creator-hub/service')
  const { creatorOutreachService } = await import('../src/main/modules/creator-outreach/service')
  const asked: Array<{ query: object; count: number }> = []
  const created: any[] = []
  const hub = creatorHubService as any
  const outreach = creatorOutreachService as any
  hub.marketPickProgress = () => (asked.length ? { status: 'done' } : null)
  hub.marketPickStart = (input: any) => { asked.push(input) }
  hub.marketPickResult = () => [{ creatorId: '9', handle: 'h9', nickname: 'N9' }]
  outreach.products = async () => ({ rows: [{ productId: 'p1', title: 'P', sold: 1 }], last: [] })
  outreach.create = (input: any) => { created.push(input); return { counts: { queued: input.creators.length } } }
  const withTemplate = { ...defaults.creators, adsCommission: 5, template: { name: 'mine', query: { followersMin: 1 } } }
  const invite = await creators.executeCreator({ type: 'creator', op: 'invite', shopId: 's1', count: 3, query: like.query }, {}, withTemplate)
  await invite.background!()
  assert.deepEqual(asked[0]!.query, { ...like.query, shopId: 's1' })
  assert.equal(created[0].kind, 'invite')
  const rates = () => created.at(-1).products.map((item: any) => [item.productId, item.commission, item.adsCommission])
  assert.deepEqual(rates(), [['p1', 15, 5]], '商品带设置里的佣金和广告佣金')
  asked.length = 0
  await (await creators.executeCreator({ type: 'creator', op: 'invite', shopId: 's1', count: 3 }, {}, withTemplate)).background!()
  assert.deepEqual(asked[0]!.query, { followersMin: 1, shopId: 's1' }, '有模板的照旧')
  await assert.rejects(creators.executeCreator({ type: 'creator', op: 'invite', shopId: 's1', count: 3 }, {}, defaults.creators), /还没选挑人用的筛选模板/)
  // 找会卖项链的：搜索词、类目换成首饰，只带项链去邀约；没有在售的就不发
  asked.length = 0
  await assert.rejects((await creators.executeCreator({ type: 'creator', op: 'invite', shopId: 's1', count: 3, goods: 'necklace' }, {}, withTemplate)).background!(), /没有在售的项链/)
  outreach.products = async () => ({ rows: [{ productId: 'p1', title: 'Bông tai', sold: 9 }, { productId: 'p2', title: 'Dây chuyền sao', sold: 1 }], last: [] })
  await (await creators.executeCreator({ type: 'creator', op: 'invite', shopId: 's1', count: 3, goods: 'necklace' }, {}, withTemplate)).background!()
  assert.deepEqual(asked.at(-1)!.query, { followersMin: 1, keyword: 'necklace', categoryIds: ['605248', '953224'], shopId: 's1' })
  assert.deepEqual(created.at(-1).products.map((item: any) => item.productId), ['p2'])
  assert.equal(creators.goodsQuery('bracelet', 'VN').keyword, 'vòng tay')
  assert.deepEqual([shared.normalizeAiManagerSettings({ creators: { inviteGoods: 'necklace' } }).creators.inviteGoods, shared.normalizeAiManagerSettings({ creators: { inviteGoods: 'x' } }).creators.inviteGoods], ['necklace', undefined])
  // 没有在售商品、用上次的：也换成设置里的
  outreach.products = async () => ({ rows: [], last: [{ productId: 'p3', title: 'P', commission: 8 }] })
  await (await creators.executeCreator({ type: 'creator', op: 'invite', shopId: 's1', count: 3 }, {}, withTemplate)).background!()
  assert.deepEqual(rates(), [['p3', 15, 5]])
  // 指定了人和商品的：提案里有广告佣金照提案，以前存着没批的旧提案批准时补上
  const make = outreach.create
  outreach.create = (input: any) => ({ id: 't', ...make(input), counts: { queued: input.creators.length, running: 0, done: 0 } })
  await creators.executeCreator({ type: 'creator', op: 'invite', shopId: 's1', count: 1, creators: [{ creatorId: '1', handle: 'a', nickname: 'A' }], products: [{ productId: 'p1', title: 'P', commission: 10 }, { productId: 'p2', title: 'P', commission: 10, adsCommission: 2 }] }, {}, withTemplate)
  outreach.create = make
  assert.deepEqual(rates(), [['p1', 10, 5], ['p2', 10, 2]])
  // 新款私信走同一条路，只是任务名不同
  const people = [{ creatorId: '1', handle: 'a', nickname: 'A', text: 'x1' }, { creatorId: '2', handle: 'b', nickname: 'B', text: 'x2' }]
  await creators.executeCreator({ type: 'creator', op: 'comeback', shopId: 's1', creators: people, task: '请达人拍新款' }, { exclude: ['1'], texts: { '2': 'sửa' } })
  assert.match(created.at(-1).name, /请达人拍新款/)
  assert.deepEqual(created.at(-1).texts, { '2': 'sửa' })
  await creators.executeCreator({ type: 'creator', op: 'comeback', shopId: 's1', creators: people })
  assert.match(created.at(-1).name, /请达人再拍/)
  assert.equal(created.at(-1).window, undefined, '你点同意的马上发')
  await creators.executeCreator({ type: 'creator', op: 'comeback', shopId: 's1', creators: people, auto: true })
  assert.deepEqual(created.at(-1).window, { from: '09:00', to: '21:00' }, '店长自己发的只在白天')
  const real = outreach.create
  outreach.create = () => ({ id: 't', counts: { queued: 1, running: 1, done: 0, failed: 0, skipped: 0, stopped: 0 } })
  assert.equal((await creators.executeCreator({ type: 'creator', op: 'comeback', shopId: 's1', creators: people })).size, 2, '第一条马上就开始发，也要算进人数')
  outreach.create = real
  let nudged: any
  outreach.samplesNudge = (input: any) => { nudged = input; return [{ id: 't', counts: { queued: 1, running: 0, done: 0 } }] }
  await creators.executeCreator({ type: 'creator', op: 'nudge', shopId: 's1', applyIds: ['a'], auto: true })
  assert.deepEqual(nudged.window, { from: '09:00', to: '21:00' }, '自己催视频也只在白天')

  // 从看店开始走一遍：没模板时按出单达人提邀约，设成自动也先给你看；有模板的不变
  const { creatorHubRepo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const now = Date.now()
  creatorHubRepo.saveShop({ id: 's1', name: 'S', region: 'VN', shopId: '1', loginState: 'valid', lastSyncAt: now - HOUR, createdAt: now, updatedAt: now })
  creatorHubRepo.replaceCreatorPerf('s1', sellers.map((item) => ({ id: `s1:${item.creatorId}`, shopId: 's1', creatorId: item.creatorId, creatorHandle: item.handle, creatorNickname: item.handle, followers: item.followers, metrics: { orders: item.orders }, window: { start: 0, end: now }, syncedAt: now })) as any)
  const invites = async (creatorSettings: object) => (await creators.creatorCandidates({ settings: { ...defaults, permissions: { ...defaults.permissions, creator_invite: 'auto' }, creators: { ...defaults.creators, ...creatorSettings } }, now, recentKeys: new Set(), useAi: false })).filter((item) => item.tool === 'creator_invite')
  const [auto] = await invites({})
  assert.equal(auto!.forceApprove, true)
  assert.match(auto!.reason, /近 30 天出单最多的 6 位达人.*粉丝 2\.0K～6\.0K/)
  assert.deepEqual(auto!.payload, { type: 'creator', op: 'invite', shopId: 's1', count: 40, query: { followersMin: 2000, followersMax: 6000, sort: 'units' } })
  const [chosen] = await invites({ template: withTemplate.template })
  assert.deepEqual([chosen!.forceApprove, chosen!.title, 'query' in chosen!.payload], [undefined, '给 40 位新达人发邀约', false])
  creatorHubRepo.replaceCreatorPerf('s1', [])
  assert.equal((await invites({})).length, 0)

  // 新款请老达人拍：从店铺商品、视频里挑，设成自动也先给你看
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 's1', now, products: [{ productId: 'n1', title: '#01 Bông tai mới, đẹp', status: 'live', stock: 9, skus: [], createdAt: now - 5 * 24 * HOUR }] } as any)
  creatorHubRepo.replaceVideos('s1', [{ id: 's1:v1', shopId: 's1', itemId: 'v1', title: '', postedAt: now - 48 * HOUR, creatorId: '77', creatorHandle: 'active', creatorNickname: 'An', followers: 2000, productIds: ['old'], productTitles: ['Khuyên tai cũ'], gmv: 100, orders: 25, syncedAt: now }] as any)
  const nudges = async (recentKeys: string[] = []) => (await creators.creatorCandidates({ settings: { ...defaults, permissions: { ...defaults.permissions, creator_nudge: 'auto' } }, now, recentKeys: new Set(recentKeys), useAi: false })).filter((item) => item.key.startsWith('creators:newstyle:'))
  const [style] = await nudges()
  assert.match(style!.key, /^creators:newstyle:s1:\d{4}-\d{2}-\d{2}$/)
  assert.deepEqual([style!.forceApprove, style!.size, (style!.payload as any).op, (style!.payload as any).task], [true, 1, 'comeback', '请达人拍新款'])
  assert.match((style!.payload as any).creators[0].text, /An.*mẫu mới Bông tai mới,/)
  assert.equal((await nudges([style!.key])).length, 0, '今天做过就不再提')

  // ---- 回消息：砍价、投诉、退款、要更高佣金、特殊要求留给你
  const message = (lastText: string, extra: object = {}) => ({ category: 'commission', categoryBy: 'ai', classifiedAt: 5, creatorAt: 5, lastText, ...extra }) as Parameters<typeof replyNeedsOwner>[0]
  for (const text of ['Hoa hồng bao nhiêu vậy shop?', 'Dạ em cảm ơn shop', 'Cho mình xin mẫu miễn phí nhé', 'What is the commission?', 'Mình đã nhận hàng rồi ạ', 'Mong shop đồng ý duyệt mẫu cho em']) assert.equal(replyNeedsOwner(message(text)), false, text)
  for (const text of [
    'Shop giảm giá thêm cho mình được không', 'Can you give a discount?', 'Mình muốn khiếu nại', 'Hàng bị hỏng rồi shop', 'Cho mình hoàn tiền', 'I want a refund',
    'Shop tăng hoa hồng cho mình nhé', 'Hoa hồng thấp quá', 'Cho mình 20% được không', 'Can I get a higher commission?', 'Mình nhận booking, phí 500k', 'Do you offer paid collab? my fee is 50', '佣金能高一点吗', '可以便宜点吗',
  ]) assert.equal(replyNeedsOwner(message(text)), true, text)
  assert.equal(replyNeedsOwner(message('ok', { lastZh: '我要退款' })), true, '翻译里看得出来也算')
  assert.equal(replyNeedsOwner(message('ok'), ['Shop hoàn tiền cho mình']), true, '前面没回的几句也要看')
  for (const extra of [{ category: 'other' }, { category: 'no' }, { category: 'offsite' }, { category: undefined }, { categoryBy: 'rule' }, { classifiedAt: 4 }]) assert.equal(replyNeedsOwner(message('ok', extra)), true, JSON.stringify(extra))
  // 分成两件：要你定的那件一直等你批准
  const conversations = [message('Dạ ok shop', { conversationId: 'v1', creatorId: '1', handle: 'a', category: 'yes' }), message('Hoàn tiền cho mình', { conversationId: 'v2', creatorId: '2', handle: 'b', category: 'yes' }), message('Dạ được ạ', { conversationId: 'v3', creatorId: '3', handle: 'c', category: 'yes' })].map((item) => ({ ...item, unreply: true, lastFromMe: false, lastAt: at, creatorAt: at, classifiedAt: at }))
  const askedToFilm = new Set<string>()
  const fake = {
    inbox: { inboxService: { autoSettings: () => ({ enabled: false }), suggest: async (query: { conversationId: string }) => ({ text: 'ok', zh: '好', asking: '问样品', sure: query.conversationId !== 'v3' }) } },
    outreachRepo: { inboxRepo: { conversations: () => conversations, messages: () => [] }, outreachRepo: { sentTo: (_shop: string, id: string) => (askedToFilm.has(id) ? [{ kind: 'message', at: at - HOUR, text: 'Dạo này bạn có muốn quay thêm video cho shop không?' }] : []) } },
  } as unknown as Parameters<typeof creators.replyCandidate>[0]
  const replies = await creators.replyCandidate(fake, { id: 's1', name: 'S' } as Parameters<typeof creators.replyCandidate>[1], at + HOUR, new Map(), 10)
  assert.deepEqual(replies.map((item) => [item.chats!.map((chat) => chat.id).join(), Boolean(item.forceApprove), item.size]), [['v1', false, 1], ['v2,v3', true, 2]])
  assert.equal(replies[0].chats![0].asking, '问样品')
  // 我们请他拍、他回「Dạ ok shop」：说清是答应拍了，放到要你定的那件
  askedToFilm.add('1')
  const agreed = await creators.replyCandidate(fake, { id: 's1', name: 'S' } as Parameters<typeof creators.replyCandidate>[1], at + HOUR, new Map(), 10)
  assert.deepEqual(agreed.map((item) => [item.title, Boolean(item.forceApprove)]), [['3 位达人的消息要你来定，其中 1 位答应拍视频了', true]])
  assert.deepEqual(agreed[0].chats!.map((chat) => Boolean(chat.agreed)), [true, false, false])

  // ---- 每天自动同步：没读成的过 1 小时只补那一项，一天最多 3 次；店长关着、达人中心开着也同步
  {
    const { creatorHubRepo } = await import('../src/main/modules/tiktok-creator-hub/repo')
    const hubService = (await import('../src/main/modules/tiktok-creator-hub/service')).creatorHubService as any
    const at = Date.UTC(2027, 0, 5, 5)
    for (const old of creatorHubRepo.listShops()) creatorHubRepo.removeShop?.(old.id)
    creatorHubRepo.saveShop({ id: 'auto', name: 'Auto', region: 'VN', shopId: '9', loginState: 'valid', createdAt: 1, updatedAt: 1 } as any)
    const read: string[][] = []
    let broken: string[] = ['videos']
    const realSync = hubService.syncShop
    const realQuota = hubService.platformQuota
    hubService.platformQuota = async () => null
    let clock = at
    hubService.syncShop = async (id: string, stages: string[]) => {
      read.push(stages)
      const shop = creatorHubRepo.getShop(id)!
      const good = stages.filter((stage) => !broken.includes(stage))
      if (!good.length) throw new Error('CREATOR_HUB_API_HTTP_-1')
      creatorHubRepo.saveShop({ ...shop, lastSyncAt: clock, stageSyncedAt: { ...shop.stageSyncedAt, ...Object.fromEntries(good.map((stage) => [stage, clock])) } })
    }
    const off = { ...defaults, enabled: false }
    const go = async (minutes: number) => { clock = at + minutes * 60_000; return creators.creatorSyncTick(off, clock) }
    assert.equal(await go(0), null, '店长关着、达人中心也没开：不同步')
    creatorHubRepo.saveSettings({ ...creatorHubRepo.getSettings(), autoSyncAlone: true })
    assert.deepEqual(await creators.creatorAutoSync(off), { on: true, hour: 8 })
    assert.deepEqual(await creators.creatorAutoSync({ ...off, creators: { ...off.creators, autoSync: false } }), { on: false, hour: 8 })
    await go(0); await go(30); await go(61); await go(130); await go(200)
    assert.deepEqual(read.map((stages) => stages.length), [4, 1, 1], '只补没读成的那一项，一天最多 3 次')
    broken = []
    await go(24 * 60); await go(24 * 60 + 90)
    assert.deepEqual(read.slice(3).map((stages) => stages.length), [4], '第二天重新开始，读全了就不再读')
    creatorHubRepo.saveShop({ ...creatorHubRepo.getShop('auto')!, loginState: 'expired' })
    await go(48 * 60)
    assert.equal(read.length, 4, '登录过期的等你登录')
    hubService.syncShop = realSync
    hubService.platformQuota = realQuota
  }

  console.log('ai-manager creators smoke ok')
}

// 达人中心有后台定时器，跑完直接退出
main().then(() => process.exit(0), (error) => {
  console.error(error)
  process.exit(1)
})
