/** 每周新款：打分、毛利、不要的记住、点要进选品方案、自动搜默认关和每周上限 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const dir = mkdtempSync(join(tmpdir(), 'picks-'))
configureAppPathRuntime({ dataDir: dir, userDataDir: dir })

async function main() {
  const { isRejected, rankPicks, searchPlan } = await import('../src/main/modules/ai-manager/growth/picks')
  const { collectPickItems, settledShareOf, adoptPick } = await import('../src/main/modules/ai-manager/growth/pickSource')
  const { growthGaps, growthStyles } = await import('../src/main/modules/ai-manager/growth/compute')
  const { growth, setGrowthDependenciesForTest } = await import('../src/main/modules/ai-manager/growth/service')
  const { normalizeGrowthSettings } = await import('../src/shared/aiManagerGrowth')
  const { candidatesFromNewStyles } = await import('../src/main/modules/ai-manager/candidates')
  const { shiftDate } = await import('../src/shared/sellerInventory')

  const today = '2026-12-23'
  const sku = (skuId: string, title: string, code: string, stock = 50) => ({ shopKey: 's1', skuId, productId: `p${skuId}`, title, skuName: '', code, stock, live: true })
  const daily = (skuId: string, units: number, amount: number, more = 0) => Array.from({ length: 30 }, (_, i) => ({ shopKey: 's1', skuId, date: shiftDate(today, -(i + 1)), units: units + (i < 7 ? more : 0), amount: units * amount, orders: units }))
  const source = {
    now: Date.parse(`${today}T05:00:00Z`), today, currency: 'VND', shops: [{ shopKey: 's1', name: '一店', syncedAt: Date.parse(`${today}T04:00:00Z`) }], days: [],
    skus: [sku('1', 'Bông tai bướm A-1', 'A-1'), sku('2', 'Dây chuyền ngôi sao D-1', 'D-1'), sku('3', 'Bông tai ngôi sao A-2', 'A-2')],
    sales: [...daily('1', 20, 40_000, 10), ...daily('2', 1, 100_000), ...daily('3', 20, 40_000)],
    moves: [], costCodes: new Set<string>(), costProducts: new Set<string>(), adProducts: new Set<string>(),
  }
  const styles = growthStyles(source)
  const gaps = growthGaps(styles)
  const facts = { rate: 3900, firstMile: 1000, settledShare: 0.6, refs: new Map([['necklace' as const, 12]]) }
  const hash = (n: number) => String(n).repeat(16)
  const item = (id: string, title: string, patch = {}) => ({ id, kind: 'necklace' as const, title, hash: '', tags: ['细链条', '银白'], match: 90, costCny: 5, costText: '¥5', sales: 1000, url: `https://x/${id}`, ...patch })
  const price = { low: 50_000, high: 100_000 }
  const rank = (items: any[], rejected: any[] = [], patch = {}) => rankPicks({ items, styles, gaps, rejected, facts: { ...facts, ...patch }, today, price, limit: 5 })

  // 毛利 = 自己项链均价 10 万 × 结算 60% − 进价 − 头程
  const [best] = rank([item('a', '小众蝴蝶项链')])
  assert.equal(best!.goods!.salePrice, 100_000)
  assert.equal(best!.goods!.profit!.amount, 100_000 * 0.6 - 19_500 - 1000)
  assert.equal(best!.goods!.gapUnits, 670)
  assert.deepEqual([best!.goods!.growth!.from, Number(best!.goods!.growth!.rate.toFixed(2))], ['pattern', 0.5])
  assert.equal(best!.goods!.refs, 12)
  // 算不出就是 null，不编
  for (const [patch, goods] of [[{ firstMile: null }, {}], [{ settledShare: null }, {}], [{}, { costCny: undefined }]] as const) assert.equal(rank([item('a', '小众蝴蝶项链', goods)], [], patch)[0]!.goods!.profit, null)
  assert.equal(rank([item('a', '小众蝴蝶项链')], [], { refs: null })[0]!.goods!.refs, null)
  // 亏本的、店里已有的（星星项链）、直播专拍、大牌、银饰、不能调的戒指都不推
  assert.equal(rank([item('a', '蝴蝶项链', { costCny: 50 }), item('b', '星星项链'), item('c', '蝴蝶项链直播间下单链接'), item('d', '梵克蝴蝶项链'), item('e', 'S925银蝴蝶项链'), item('f', '蝴蝶戒指', { kind: 'ring' }), item('g', '手机链', { kind: 'phone' })]).length, 0)
  // 卖得多、剩得多的在前；同品类同图案只留一个，同一品类最多 2 个
  const many = rank([item('a', '蝴蝶项链', { sales: 10 }), item('b', '蝴蝶项链 新', { sales: 90_000 }), item('c', '爱心项链'), item('d', '珍珠项链'), item('e', '花朵手链', { kind: 'bracelet' }), item('f', '无图案手链', { kind: 'bracelet' })])
  assert.equal(many[0]!.key, 'picked:b')
  assert.ok(!many.some((entry) => entry.key === 'picked:a'))
  assert.equal(many.filter((entry) => entry.kind === 'necklace').length, 2)
  assert.equal(many.find((entry) => entry.key === 'picked:f')!.goods!.unsure, true)

  // 不要的：同图、同链接、同品类同图案又同样做法都不再推；做法不一样的还能推；整个方向不要就全不推
  const no = { key: 'picked:a', kind: 'necklace' as const, pattern: 'butterfly' as const, hash: hash(1), url: 'https://x/a', tags: ['细链条', '银白', '小巧'], whole: false, at: 1 }
  assert.equal(rank([item('z', '蝴蝶项链 换个标题')], [no]).length, 0)
  assert.equal(rank([item('z', '爱心项链', { hash: hash(1) })], [no]).length, 0)
  assert.equal(rank([item('z', '蝴蝶项链', { tags: ['粗链', '玫瑰金'] })], [no]).length, 1)
  assert.equal(rank([item('z', '蝴蝶项链', { tags: ['粗链'] })], [{ ...no, whole: true }]).length, 0)
  assert.equal(isRejected({ kind: 'bracelet', pattern: 'butterfly', tags: no.tags }, [no]), false)

  // 竞店方向：换一次竞店分析编号就变，「不要」过的不能再推；没图案的按品类 + 关键词比
  const { shopBattleService } = await import('../src/main/modules/shop-battle/service')
  const { loadGrowthHints } = await import('../src/main/modules/ai-manager/growth/source')
  const listRuns = shopBattleService.listRuns
  const rivals = async (id: string, directions: Array<[string, string]>) => {
    shopBattleService.listRuns = (async () => [{ id, title: '竞店', direction: { currency: 'VND', directions: directions.map(([title, keyword], index) => ({ id: `${id}-${index}`, title, keyword, why: '', priceLow: 1, priceHigh: 2 })) } }]) as never
    return (await loadGrowthHints(source.now, 'VND')).filter((hint) => hint.source === 'rival')
  }
  const asNo = (hint: any) => ({ key: hint.key, kind: hint.kind, pattern: hint.pattern, keyword: hint.keyword, tags: [], whole: true, at: 1 })
  const old = (await rivals('run1', [['甜美项链', '蝴蝶 项链'], ['通勤手链', 'Vòng tay, basic']])).map(asNo)
  assert.deepEqual(old.map((entry) => entry.pattern), ['butterfly', undefined])
  const again = await rivals('run2', [['新的蝴蝶项链', '项链'], ['日常手链', 'BASIC vòng  tay'], ['爱心项链', '爱心项链'], ['编织手链', '编织手链']])
  assert.deepEqual(again.map((hint) => isRejected(hint, old)), [true, true, false, false])
  assert.equal(isRejected({ key: 'radar:2', kind: 'necklace', keyword: '项链' }, [{ ...old[0]!, key: 'radar:1', pattern: undefined, keyword: '项链' }]), false, '只有品类名的不能一杆子打死')
  shopBattleService.listRuns = listRuns

  // 零售价不当进价；同图在批发货源里找得到就用批发价；隔了 5 天的同一链接才比销量
  const run = (kind: string, ago: number, items: any[]) => ({ run: { name: '越南项链爆款 × x', createdAt: source.now - ago * 86_400_000, source: { kind, input: '', label: '', fields: {} } } as any, items })
  const raw = (id: string, patch = {}) => ({ id, rowKey: id, title: '蝴蝶项链女款', price: 39, priceText: '39', factory: '', url: `https://shop/${id}`, imagePath: 'x.jpg', hash: hash(5), score: 90, tags: [], category: '蝴蝶', reason: '', picked: false, sales: 300, ...patch })
  const collected = await collectPickItems([run('feigua', 1, [raw('r1'), raw('r2', { hash: hash(9) })]), run('feigua', 9, [raw('r1', { sales: 200 })]), run('chanmama', 10, [raw('r2', { sales: 1 })]), run('1688search', 2, [raw('w1', { price: 4, score: 60, url: 'https://1688/w1' })])])
  assert.deepEqual(collected.map((entry) => [entry.id, entry.costCny, entry.url, entry.earlier]), [['r1', 4, 'https://1688/w1', 200], ['r2', undefined, 'https://shop/r2', undefined]])
  assert.equal(collected[0]!.kind, 'necklace')

  // 结算占比：取消的不算，少于 10 单算不出
  const line = (n: number, status = 122) => ({ shopKey: 's', orderId: `${n}`, skuId: '', productId: '', sellerSku: '', skuName: '', date: today, quantity: 1, amount: 100, status })
  const pay = (n: number) => ({ shopKey: 's', orderId: `${n}`, tradeType: 1, settled: true, settlement: 60 })
  const ten = Array.from({ length: 10 }, (_, i) => i)
  assert.equal(settledShareOf([...ten.map((n) => line(n)), line(11, 140)], [...ten, 11].map(pay)), 0.6)
  assert.equal(settledShareOf(ten.slice(1).map((n) => line(n)), ten.slice(1).map(pay)), null)

  // 服务：点要 / 不要 / 撤回
  const adopted: string[] = []
  let started: string[] = []
  let ready = true
  let status: { running: boolean; done: string[] } = { running: false, done: [] }
  let items: any[] = [item('a', '蝴蝶项链'), item('c', '爱心手链', { kind: 'bracelet' })]
  setGrowthDependenciesForTest({
    now: () => source.now, load: async () => source, hints: async () => [], picks: async () => items, pickFacts: async () => facts, ads: async () => new Map(), breakEven: async () => new Map(), rate: async () => 1, stamp: async () => 'x',
    adopt: async (candidate, _week, schemeId) => { adopted.push(`${candidate.key}|${schemeId || ''}`); return 'scheme1' },
    prepareSearch: async (kind, from) => { if (!ready) throw new Error('没登录'); return async (keyword) => { started.push(`${from}:${kind}:${keyword}`); return `run${started.length}` } },
    searchStatus: async () => status,
  })
  const view = async () => await growth.view() as any
  let current = await view()
  assert.ok(current.candidates.length <= 5 && current.candidates[0].key === 'picked:a')
  current = await growth.save({ answer: { key: 'picked:a', value: 'yes' } }) as any
  await growth.save({ answer: { key: 'picked:a', value: 'yes' } })
  await growth.save({ answer: { key: 'picked:a', value: 'no' } })
  assert.deepEqual(adopted, ['picked:a|'], '点两次只放一次，放进去了不能再改成不要')
  assert.equal(current.candidates[0].goods.schemeId, 'scheme1')
  await growth.save({ answer: { key: 'picked:c', value: 'no' } })
  const idea = current.candidates.find((entry: any) => !entry.goods)
  await growth.save({ answer: { key: idea.key, value: 'no' } })
  await growth.save({ answer: { key: idea.key, value: 'undo' } })
  current = await view()
  assert.deepEqual(current.candidates.map((entry: any) => entry.answer || '').slice(0, 3), ['yes', 'no', ''])
  await assert.rejects(growth.save({ answer: { key: '没有', value: 'yes' } }), /不在这周/)

  // 店长每周一条，答完就没有
  const weekly = await growth.weekly()
  const [card] = candidatesFromNewStyles(weekly)
  assert.equal(card!.tool, 'reminder')
  assert.match(card!.title, /个新款，要不要进/)
  assert.deepEqual(candidatesFromNewStyles({ week: 'x', waiting: [] }), [])
  assert.deepEqual(started, [], '自动搜默认关')
  assert.deepEqual(normalizeGrowthSettings({ search: { ali: 1, perWeek: 99 } } as never).search, { ali: false, feigua: false, perWeek: 3 })

  // 网页上不能开；没条件搜不算次数；每周最多几次写死；搜到新货源重定单子但留着你答过的
  await growth.saveRemote({ search: { ali: true, perWeek: 3 } })
  assert.equal((await view()).settings.search.ali, false)
  await growth.save({ search: { ali: true, perWeek: 2 } })
  ready = false
  await growth.weekly()
  current = await view()
  assert.deepEqual([current.searched.used, current.searched.note], [0, '没登录'])
  ready = true
  await growth.weekly()
  status = { running: true, done: [] }
  assert.equal(await growth.weekly(), null, '正在搜先不提')
  await growth.weekly()
  assert.equal(started.length, 2)
  assert.equal(new Set(started).size, 2)
  status = { running: false, done: ['run1', 'run2'] }
  items = [item('new', '珍珠项链'), item('c2', '爱心手链', { kind: 'bracelet' })]
  current = await view()
  assert.deepEqual(current.candidates.slice(0, 2).map((entry: any) => entry.answer), ['yes', 'no'])
  assert.ok(current.candidates.some((entry: any) => entry.key === 'picked:new') && !current.candidates.some((entry: any) => entry.key === 'picked:c2'), '相似的不再推')
  await growth.saveRemote({ search: { ali: false } })
  assert.equal((await view()).settings.search.ali, false)
  assert.ok(searchPlan(gaps, [], []).slice(0, 2).every((entry, _i, all) => all.filter((other) => other.kind === entry.kind).length === 1))

  // 真的放进选品方案：同一周加进同一个方案，重复不加
  const { productResearchService } = await import('../src/main/modules/product-research/service')
  const scheme = await adoptPick(best!, '2026-12-21')
  assert.equal(await adoptPick({ ...best!, key: 'picked:b' }, '2026-12-21', scheme), scheme)
  await adoptPick(best!, '2026-12-21', scheme)
  const saved = (await productResearchService.listSchemes()).filter((entry) => entry.name.startsWith('本周新款'))
  assert.deepEqual(saved.map((entry) => [entry.resultCount, entry.candidateCount]), [[2, 2]])
  assert.notEqual(await adoptPick(best!, '2026-12-28', '删掉的方案'), scheme)
  console.log('ai-manager-new-picks smoke ok')
}
main().then(() => { rmSync(dir, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
