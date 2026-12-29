/** AI 店长两份清单：补货（合并链接、看不准、先数实物、亏钱不补、货款）、上新（去重、有依据才列、没建资料的缺口）、Claude 只读技能 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const dir = mkdtempSync(join(tmpdir(), 'supply-'))
configureAppPathRuntime({ dataDir: dir, userDataDir: dir })
globalThis.fetch = async () => { throw new Error('测试里不许联网') }

async function main() {
  const { growthStyles } = await import('../src/main/modules/ai-manager/growth/compute')
  const s = await import('../src/main/modules/ai-manager/growth/supply')
  const { setGrowthDependenciesForTest } = await import('../src/main/modules/ai-manager/growth/service')
  const { setSupplyDependenciesForTest, supplyStock, supplyView } = await import('../src/main/modules/ai-manager/growth/supplyService')
  const { storeSupplySkills } = await import('../src/main/modules/ai-manager/claudeSkills/storeOpsSupply')
  const { GROWTH_DEFAULTS } = await import('../src/shared/aiManagerGrowth')
  const { shiftDate } = await import('../src/shared/sellerInventory')

  const today = '2026-12-24'
  const d = (ago: number) => shiftDate(today, -ago)
  const sku = (skuId: string, title: string, code: string, stock: number, extra = {}) => ({ shopKey: 's1', skuId, productId: `p${skuId}`, title, skuName: 'Mặc định', code, stock, live: true, ...extra })
  const daily = (skuId: string, units: number, days = 40, shopKey = 's1') => Array.from({ length: days }, (_, i) => ({ shopKey, skuId, date: d(i + 1), units, amount: units * 40_000, orders: units }))
  const source = {
    now: Date.parse(`${today}T05:00:00Z`), today, currency: 'VND',
    shops: [{ shopKey: 's1', name: '一店', syncedAt: Date.parse(`${today}T04:00:00Z`) }, { shopKey: 's2', name: '二店', syncedAt: Date.parse(`${today}T04:00:00Z`) }],
    days: [],
    skus: [
      // 两家店同一款，合起来都不够
      sku('1', 'Bông tai ngôi sao A-1', 'A-1', 20), sku('2', 'Bông tai ngôi sao A-1', 'A-1', 10, { shopKey: 's2' }),
      // 两个链接加起来够，如果是同一堆货就不够
      sku('3', 'Bông tai nơ A-2', 'A-2', 100), sku('4', 'Bông tai nơ A-2', 'A-2', 90, { shopKey: 's2' }),
      // 新款、一天冲出来的、亏钱的、不缺的
      sku('5', 'Bông tai hoa A-3', 'A-3', 5), sku('6', 'Bông tai bướm A-4', 'A-4', 5), sku('7', 'Bông tai tua rua A-5', 'A-5', 5), sku('8', 'Bông tai A-6', 'A-6', 9999), sku('17', 'Bông tai A-60', 'A-6', 9999),
      // 盘点过，和后台差很多
      sku('9', 'Bông tai A-7', 'A-7', 5000),
      // 没款号的手机挂绳、手机壳
      sku('10', '(99k)Móc Khóa Dây Treo Điện Thoại', '', 0), sku('11', '(199k)Dây Đeo Điện Thoại Handmade', '', 0, { shopKey: 's2' }), sku('12', '(39k)Ốp Lưng Điện Thoại', '', 0),
      sku('13', 'Dây chuyền A-8', 'A-8', 3),
      // 只有紫色断货，白色还多
      sku('16', '[MUA 1 ĐÔI TẶNG 1 ĐÔI] Bông tai A-10', 'A-10', 0, { skuName: '1 đôi' }),
      sku('14', 'Bông tai A-9', 'A-9', 0, { skuName: 'Tím' }), sku('15', 'Bông tai A-9', 'A-9', 900, { skuName: 'Trắng' }),
    ],
    sales: [
      ...daily('1', 10), ...daily('2', 5, 40, 's2'), ...daily('3', 4), ...daily('4', 4, 40, 's2'), ...daily('5', 3, 6), ...daily('6', 1), { shopKey: 's1', skuId: '6', date: d(2), units: 60, amount: 60 * 40_000, orders: 60 },
      ...daily('7', 5), ...daily('8', 2), ...daily('9', 5), ...daily('10', 20), ...daily('11', 10, 40, 's2'), ...daily('12', 6), ...daily('16', 2), ...daily('14', 2), ...daily('15', 8), { shopKey: 's1', skuId: '13', date: d(3), units: 4, amount: 400_000, orders: 4 }, { shopKey: 's1', skuId: '13', date: d(20), units: 1, amount: 100_000, orders: 1 },
      // 今天的不算
      { shopKey: 's1', skuId: '1', date: today, units: 500, amount: 1, orders: 500 },
    ],
    moves: [{ id: 'm', code: 'A-7', kind: 'count', quantity: 300, date: d(3), createdAt: 1 }],
    costCodes: new Set<string>(), costProducts: new Set<string>(), adProducts: new Set<string>(),
  } as any
  const styles = growthStyles(source)
  const margin = (marginRate: number, guess = false) => ({ marginRate, ...(guess ? { guess } : {}) })
  const costs: Record<string, number> = { 'A-1': 8000, 'A-5': 9000 }
  const money = {
    margins: new Map([['p1', margin(0.4)], ['p2', margin(0.3)], ['p3', margin(0.5, true)], ['p4', margin(0.5, true)], ['p7', margin(0.2)]]),
    ads: new Map([['p1', 1_000_000], ['p7', 3_000_000]]), cost: (style: any) => costs[style.code] || null,
  }
  const { rows, skipped } = s.supplyRestock(styles, source, GROWTH_DEFAULTS, money)
  const row = (code: string) => rows.find((item) => item.code === code)!

  /* ---- 补货 ---- */
  // 公式：日均 15 ×（10 + 7）− 30；两家店合成一行；货款 = 件数 × 进价
  const a1 = row('A-1')
  assert.deepEqual([a1.state, a1.daily, a1.stock, a1.daysLeft, a1.suggest, a1.links, a1.unitCost, a1.money], ['buy', 15, 30, 2, 15 * 17 - 30, 2, 8000, (15 * 17 - 30) * 8000])
  // 成交 300×4 万×0.4 + 150×4 万×0.3 − 广告 100 万
  assert.equal(a1.profit30, 12_000_000 * 0.4 + 6_000_000 * 0.3 - 1_000_000)
  // 两个链接合计 190 够 136 件用；是同一堆的话只有 100：先数实物，不给补货数
  const a2 = row('A-2')
  assert.deepEqual([a2.state, a2.suggest, a2.stock, a2.shared], ['check', null, 190, { stock: 100, daysLeft: 12, suggest: 36 }])
  assert.equal(a2.profit30, null, '没填进价时，估的毛利不能信')
  assert.deepEqual([row('A-3').state, row('A-3').suggest, row('A-3').flags], ['unsure', null, ['new']])
  assert.deepEqual([row('A-4').state, row('A-4').flags], ['unsure', ['burst']])
  assert.ok(row('A-8').flags.includes('few') && row('A-8').state === 'unsure')
  // 真实毛利 20% × 600 万 − 广告 300 万 = 亏：缺货也不建议补
  assert.deepEqual([row('A-5').state, row('A-5').suggest, row('A-5').profit30], ['loss', null, 6_000_000 * 0.2 - 3_000_000])
  assert.equal(row('A-6'), undefined, '不缺的不列')
  assert.deepEqual([row('A-10').units7, row('A-10').units30], [28, 120], '买一送一按两对算，7 天和 30 天同一个口径')
  const a9 = row('A-9')
  assert.deepEqual([a9.state, a9.units7, a9.stock, a9.whole7, a9.units30, a9.flags, a9.suggest, a9.variants.length], ['buy', 14, 0, 70, 300, ['part'], 34, 1], '只缺一个规格要讲明白')
  const a7 = row('A-7')
  assert.deepEqual([a7.state, a7.stock, a7.counted, a7.backendStock, a7.flags], ['check', 5000, true, 5000, ['gap']], '库存显示平台的数，盘点的另外写')
  assert.ok(a7.countedStock! > 0 && a7.countedStock! < 300, `${a7.countedStock}`)
  assert.deepEqual(rows.map((item) => item.state), [...rows.map((item) => item.state)].sort((a, b) => ['buy', 'check', 'unsure', 'loss'].indexOf(a) - ['buy', 'check', 'unsure', 'loss'].indexOf(b)))
  assert.equal(skipped, 3)
  // 天数能改；没有投放数据就不判断赚亏，也不说亏
  assert.equal(s.supplyRestock(styles, source, { leadDays: 20, safetyDays: 30 }, money).rows.find((item) => item.code === 'A-1')!.suggest, 15 * 50 - 30)
  const blind = s.supplyRestock(styles, source, GROWTH_DEFAULTS, { ...money, ads: null }).rows.find((item) => item.code === 'A-5')!
  assert.deepEqual([blind.state, blind.profit30], ['buy', null])

  /* ---- 卖得好却没建资料 ---- */
  const gaps = s.supplyGaps(styles, source, { codes: new Set(['A-1', 'A-2']), tiktokIds: new Set(['p9']), kinds: new Set(['earring']) })
  const strap = gaps.find((item) => item.kind === 'phone_strap')!
  assert.deepEqual([gaps[0]!.kind, strap.units30, strap.links, strap.noneInLibrary, strap.shops], ['phone_strap', 900, 2, true, ['一店', '二店']])
  assert.equal(gaps.find((item) => item.kind === 'phone_case')!.units30, 180)
  assert.ok(gaps.some((item) => item.code === 'A-5') && !gaps.some((item) => item.code === 'A-1' || item.code === 'A-7'), '建过资料、绑过商品的不算')

  /* ---- 上新 ---- */
  const goods = (key: string, kind: string, pattern: string | undefined, extra = {}) => ({ key, source: 'picked', kind, pattern, title: key, params: {}, price: { low: 1, high: 1 }, keyword: key, goods: { score: 50, cost: 5000, costText: '¥1', costCny: 1, profit: { amount: 9000, rate: 0.2 }, salePrice: 1, sales: 10, growth: null, refs: 1, tags: [], hash: '0000000000000000', ...extra } }) as any
  const picked = s.supplyPicks({
    goods: [goods('star-ring', 'ring', 'star', { hash: 'ffffffffffffffff' }), goods('no-cost', 'ring', 'star', { profit: null, hash: 'ffffffffffffffff' }), goods('same-photo', 'bracelet', 'star'), goods('no-reason', 'anklet', undefined, { hash: 'ffffffffffffffff' })],
    library: [{ id: 'L1', code: 'A-99', title: 'Bông tai ngôi sao', kind: 'earring', cost: null }], ownHashes: ['0000000000000001'], styles,
    videos: [{ kind: 'ring', patterns: ['star'], views: 50_000, orders: 9 }, { kind: 'ring', patterns: [], views: 900_000, orders: 1 }, { kind: 'earring', patterns: [], views: 100, orders: 1 }],
    prices: new Map([['ring', 45_000]]), settledShare: 0.7, firstMile: 1000,
  })
  assert.deepEqual(picked.picks.map((item) => item.key), ['star-ring', 'library:L1'])
  assert.deepEqual([picked.picks[0]!.like!.code, picked.picks[0]!.video, picked.picks[0]!.price], ['A-1', { views: 50_000, orders: 9, samePattern: true }, 45_000])
  assert.deepEqual([picked.picks[1]!.video, picked.picks[1]!.left], [undefined, null], '播放太少的不拿来当参考；缺进价不编')
  assert.deepEqual(picked.dropped, { noCost: 1, owned: 1 })
  assert.deepEqual(s.supplyIdeas([{ key: 'g1', source: 'gap', kind: 'ring', pattern: 'star', params: {}, keyword: 'x' }, { key: 'g2', source: 'gap', kind: 'bracelet', pattern: 'bow', params: {}, keyword: 'y' }], picked.picks).map((item) => item.key), ['g2'])

  /* ---- 取数：一份数两边用；投放没读到照样出清单；没数据不硬编 ---- */
  let reads = 0
  setGrowthDependenciesForTest({ now: () => source.now, load: async () => source, stamp: async () => 'x', rate: async () => 1 })
  const fake = {
    now: () => source.now, library: async () => { reads += 1; return [{ id: 'L1', code: 'A-1', name: 'A-1', type: 'earring', images: [] }, { id: 'L2', code: 'A-60', name: 'A-60', type: 'earring', images: [] }] as any }, margins: async () => money.margins, costs: async () => money.cost,
    numbers: async () => { throw new Error('投放库忙') }, picks: async () => [], pickFacts: async () => ({ rate: 1, firstMile: null, settledShare: null, refs: null }), hints: async () => [], hash: async () => '', rate: async () => 1,
  }
  setSupplyDependenciesForTest(fake)
  const run = async (command: any): Promise<any> => { const skill = storeSupplySkills.find((item) => item.do === command.do)!; skill.check?.(command); return skill.run(command, {} as any) }
  // 复盘、stock 技能先要补货那一半，页面随后要整份：底数只算一次，结果是同一份
  const [early, first, second] = await Promise.all([supplyStock(), supplyView(), supplyView()])
  assert.ok(!('empty' in early) && !('empty' in first) && early.rows === first.rows && (await supplyStock()) === early)
  assert.ok(first === second && reads === 1 && !('empty' in first) && first.noAds)
  const restock = await run({ do: 'restock', codes: ['a-1', 'Z-9'] })
  assert.equal(restock.status, 'done')
  assert.match(restock.message, /要补 1 款.*1,800,000 VND.*先数实物/)
  assert.deepEqual([restock.detail.rows[0].buy, restock.detail.rows[0].result, restock.detail.notListed], [225, '要补', ['Z-9']])
  assert.match((await run({ do: 'restock' })).detail.rows.find((item: any) => item.code === 'A-2').why[0], /同一堆货/)
  const fresh = await run({ do: 'pick_new' })
  assert.deepEqual([fresh.detail.picks, fresh.detail.sellingWithoutRecord[0].kind, fresh.detail.sellingWithoutRecord[0].missing], [[], '手机挂绳', '商品库里这个品类一个都没有'])
  await assert.rejects(run({ do: 'restock', codes: 'A-1' }), /列表/)
  for (const skill of storeSupplySkills) { assert.equal(skill.group, 'read'); skill.check?.(skill.example) }
  setGrowthDependenciesForTest({ load: async () => null, stamp: async () => 'y' })
  setSupplyDependenciesForTest(fake)
  assert.equal((await run({ do: 'restock' })).status, 'failed')

  /* ---- 界面用到的文案都有 ---- */
  const zh = JSON.parse(readFileSync(join(__dirname, '../src/renderer/src/locales/ai-growth/zh-CN.json'), 'utf8'))
  const has = (path: string) => typeof path.split('.').reduce((value: any, key) => value?.[key], zh) === 'string'
  const vue = readFileSync(join(__dirname, '../src/renderer/src/ui/views/ai-manager/ManagerSupply.vue'), 'utf8')
  for (const [, key] of vue.matchAll(/'aiGrowth\.([\w.]+)'/g)) assert.ok(has(key!), `缺文案 ${key}`)
  for (const [, key] of vue.matchAll(/\bs\('([\w.]+)'/g)) assert.ok(has(`supply.${key}`), `缺文案 supply.${key}`)
  for (const [, keys] of vue.matchAll(/heads\(\[([^\]]+)\]/g)) for (const [, key] of keys!.matchAll(/'(\w+)'/g)) assert.ok(has(`supply.col.${key}`), `缺文案 col.${key}`)
  for (const key of ['new', 'few', 'burst', 'links', 'gap', 'never', 'part', 'loss']) assert.ok(has(`supply.flag.${key}`))
  for (const key of ['buy', 'check', 'unsure', 'loss']) assert.ok(has(`supply.state.${key}`) && has(`supply.stateHint.${key}`))
  assert.doesNotMatch(vue, /#[0-9a-f]{3,8}\b/i)
  console.log('ai-manager-supply smoke ok')
}
main().then(() => { rmSync(dir, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
