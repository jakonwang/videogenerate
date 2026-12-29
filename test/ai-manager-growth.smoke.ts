/** AI 店长「冲第一」：目标、补货、缺成本、候选、三道关、周报的算法 + 8 种语言文案齐不齐 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const dir = mkdtempSync(join(tmpdir(), 'growth-'))
configureAppPathRuntime({ dataDir: dir, userDataDir: dir })

async function main() {
  const { growthKindOf, growthPatternsOf, normalizeGrowthSettings, GROWTH_DEFAULTS } = await import('../src/shared/aiManagerGrowth')
  const c = await import('../src/main/modules/ai-manager/growth/compute')
  const { adFacts, filledCosts } = await import('../src/main/modules/ai-manager/growth/source')
  const { growth, setGrowthDependenciesForTest, weekOf } = await import('../src/main/modules/ai-manager/growth/service')
  const { shiftDate } = await import('../src/shared/sellerInventory')

  // 品类、图案
  assert.equal(growthKindOf('Bông tai nơ A-1', true), 'earring')
  assert.equal(growthKindOf('Dây chuyền nữ mặt trăng sao', true), 'necklace')
  assert.equal(growthKindOf('Lắc Tay Nữ', true), 'bracelet')
  assert.equal(growthKindOf('Dây Treo Điện Thoại', false), 'phone')
  assert.equal(growthKindOf('[Tặng hộp quà] Lắc Tay, Dây Chuyền Nữ', false), 'mix')
  assert.deepEqual(growthPatternsOf('Bông tai ngôi sao đính ngọc trai').sort(), ['pearl', 'star'])
  // 设置：坏值用默认，第一台阶永远是小的那个
  assert.deepEqual(normalizeGrowthSettings(null), GROWTH_DEFAULTS)
  assert.deepEqual(normalizeGrowthSettings({ targets: [5, 3], leadDays: 0, safetyDays: -1 } as never).targets, [3, 5])
  assert.equal(normalizeGrowthSettings({ leadDays: 0 } as never).leadDays, 1)
  assert.deepEqual(c.packOf('2 đôi'), { size: 2, variant: '' })
  assert.deepEqual(c.packOf('Hồng'), { size: 1, variant: 'hồng' })
  // 耳环卖单只算半对；买 1 对送 1 对一单发两对；同色同尺寸合在一起算
  const gift = '[HOT] Mua 1 Đôi Tặng 1 -Bông Tai Titan A-1000'
  assert.deepEqual(c.packOf('Tím – 1 chiếc / 3mm', gift), { size: 0.5, variant: 'tím 3mm' })
  assert.deepEqual(c.packOf('Tím – 1 đôi / 3mm', gift), { size: 2, variant: 'tím 3mm' })
  assert.deepEqual(c.packOf('Tím – 1 đôi / 3mm', 'Bông Tai'), { size: 1, variant: 'tím 3mm' })
  assert.equal(c.packOf('2 chiếc', 'Dây chuyền').size, 1)
  assert.equal(filledCosts([{ purchaseCost: '' }, { purchaseCost: '0' }, { purchaseCost: '8700' }]).length, 1)

  const today = '2026-12-23'
  const d = (ago: number) => shiftDate(today, -ago)
  const sku = (skuId: string, title: string, code: string, stock: number, extra = {}) => ({ shopKey: 's1', skuId, productId: `p${skuId}`, title, skuName: 'Mặc định', code, stock, live: true, ...extra })
  const daily = (skuId: string, units: number, days = 30, shopKey = 's1', amount = 50_000) => Array.from({ length: days }, (_, i) => ({ shopKey, skuId, date: d(i + 1), units, amount: units * amount, orders: units }))
  const day = (date: string, gmv: number) => ({ shopKey: 's1', date, gmv, affiliateVideoGmv: gmv * 0.6, affiliateLiveGmv: gmv * 0.2, sellerLiveGmv: gmv * 0.1, cardGmv: gmv * 0.1, sellerVideoGmv: 0 })
  const source = {
    now: Date.parse(`${today}T05:00:00Z`), today, currency: 'VND',
    shops: [{ shopKey: 's1', name: '一店', syncedAt: Date.parse(`${today}T04:00:00Z`) }, { shopKey: 's2', name: '二店', syncedAt: 1 }],
    days: Array.from({ length: 60 }, (_, i) => day(d(i + 1), i < 30 ? 50_000_000 : 40_000_000)).concat(day(today, 9e9)) as never,
    skus: [
      sku('1', 'Bông tai ngôi sao A-1', 'A-1', 20), sku('2', 'Bông tai ngôi sao A-1', 'A-1', 10, { shopKey: 's2' }), sku('3', 'Bông tai ngôi sao A-1', 'A-1', 500, { live: false }),
      sku('4', 'Bông tai nơ A-2', 'A-2', 5, { skuName: '2 đôi' }),
      sku('5', 'Bông tai hoa A-3', 'A-3', 100, { skuName: 'Hồng' }), sku('6', 'Bông tai hoa A-3', 'A-3', 0, { skuName: 'Trắng', productId: 'p5' }),
      sku('7', '(99k)Bông Tai Nữ', '', 0), sku('8', 'Dây chuyền ngôi sao D-1', 'D-1', 9), sku('9', 'Bông tai bướm A-4', 'A-4', 1),
    ],
    sales: [...daily('1', 10), ...daily('2', 5, 30, 's2'), ...daily('4', 7), ...daily('5', 1), ...daily('6', 3), ...daily('7', 9), { shopKey: 's1', skuId: '1', date: today, units: 20, amount: 9e9, orders: 999 }],
    moves: [], costCodes: new Set(['A-1']), costProducts: new Set(['p4']), adProducts: new Set(['p5']),
  }
  const styles = c.growthStyles(source)

  // 目标：只算到昨天，今天的 90 亿不算
  const goal = c.growthGoal(source, [2e9, 3e9])
  assert.equal(goal.gmv30, 1.5e9)
  assert.equal(goal.prev30, 1.2e9)
  assert.equal(goal.channels[0]!.key, 'affiliateVideo')
  assert.ok(Math.abs(goal.channels.reduce((total, item) => total + item.share, 0) - 1) < 1e-9)

  // 补货：两家店合成一款、下架链接的 500 件不算、2 对装折成单件、颜色分开算、直播价位链接不算
  const restock = c.growthRestock(styles, source, { leadDays: 10, safetyDays: 7 })
  const row = (code: string) => restock.items.find((item) => item.code === code)!
  assert.equal(row('A-1').units7, 105)
  assert.equal(row('A-1').stock, 30)
  assert.equal(row('A-1').suggest, 15 * 17 - 30)
  assert.equal(row('A-1').daysLeft, 2)
  assert.deepEqual(row('A-1').shops, ['一店', '二店'])
  assert.equal(row('A-2').suggest, 14 * 17 - 10)
  assert.deepEqual(row('A-3').variants.map((part) => [part.name, part.suggest]), [['trắng', 51]])
  assert.equal(row('A-3').suggest, 51)
  assert.equal(restock.skipped, 1)
  assert.deepEqual(restock.uncounted, [])
  // 卖得多、后台库存看着够，但没盘点过：提醒先盘；盘点过就不提
  const plenty = { ...source, skus: source.skus.map((item) => (item.skuId === '1' ? { ...item, stock: 9999 } : item)) }
  assert.deepEqual(c.growthRestock(c.growthStyles(plenty), plenty, { leadDays: 10, safetyDays: 7 }).uncounted, ['A-1'])
  assert.deepEqual(c.growthRestock(c.growthStyles(plenty), { ...plenty, moves: [{ id: 'm', code: 'A-1', kind: 'count', quantity: 9999, date: d(3), createdAt: 1 }] as never }, { leadDays: 10, safetyDays: 7 }).uncounted, [])
  // 以平台库存为准（和「库存补货」页一样）；盘点往后扣的数单独给，只拿来对照
  const counted = c.growthRestock(styles, { ...source, moves: [{ id: 'm', code: 'A-1', kind: 'count', quantity: 200, date: d(3), createdAt: 1 }] as never }, { leadDays: 10, safetyDays: 7 }).items.find((item) => item.code === 'A-1')!
  assert.equal(counted.counted, true)
  assert.deepEqual([counted.stock, counted.suggest, counted.onPlatform], [30, 15 * 17 - 30, true])
  assert.ok(counted.countedStock! < 200 && counted.countedStock! > 100, `${counted.countedStock}`)
  // 平台上已经没有在卖的：还是用盘点的数
  const offShelf = { ...source, skus: source.skus.map((item) => (item.code === 'A-1' ? { ...item, live: false } : item)), moves: [{ id: 'm', code: 'A-1', kind: 'count', quantity: 100, date: d(3), createdAt: 1 }] as never }
  const gone = c.growthRestock(c.growthStyles(offShelf), offShelf, { leadDays: 10, safetyDays: 7 }).items.find((item) => item.code === 'A-1')!
  assert.equal(gone.onPlatform, false)
  assert.equal(gone.stock, gone.countedStock)

  // 缺成本：A-1 填过、A-2 商品上填过；其余按成交排，能直接填的跳投放成本窗口
  const missing = c.growthMissingCost(styles, source)
  assert.deepEqual(missing.map((item) => item.code), ['', 'A-3'])
  assert.match(missing[1]!.route, /tab=profit&productId=p5/)

  // 候选：星星有项链了，只提手链；别的来源补满；最多 5 个；四叶草带提醒
  const gaps = c.growthGaps(styles)
  assert.ok(gaps.some((item) => item.key === 'gap:star:bracelet') && !gaps.some((item) => item.key === 'gap:star:necklace'))
  const other = (key: string, low = 50_000, extra = {}) => ({ key, source: 'rival' as const, kind: 'anklet' as const, params: {}, keyword: 'x', price: { low, high: low * 2 }, ...extra })
  const picks = c.pickCandidates({ gaps, others: [other('dear', 170_000), other('a'), other('b', 50_000, { kind: 'bracelet', pattern: 'clover' }), other('d'), other('e')], price: { low: 50_000, high: 100_000 } })
  assert.equal(picks.length, 5)
  assert.ok(!picks.some((item) => item.key === 'dear'), '贵的排最后')
  assert.equal(picks.find((item) => item.key === 'b')!.care, 'clover')

  // 三道关
  const style = styles.find((item) => item.code === 'A-1')!
  const weak = { ...style, orders7: [1, 0, 2, 0, 0, 1, 0] }
  const ads = { videos: 10, soldVideos: 2, soldFirst10: 2, clicks: 1000, clickOrders: 25, cost30: 100, revenue30: 500 }
  const main = (patch: object, breakEvenRoi: number | null = 3.5, base = weak) => { const item = c.growthMain({ style: base, ads: { ...ads, ...patch }, breakEvenRoi }); return `${item.gate}:${item.verdict}` }
  assert.equal(`${c.growthMain({ style: weak, breakEvenRoi: null }).verdict}`, 'nodata')
  assert.equal(main({ videos: 6, soldFirst10: 1, soldVideos: 1 }), 'trial:wait')
  assert.equal(main({ soldFirst10: 1, soldVideos: 1 }), 'trial:swap')
  assert.equal(main({ clickOrders: 5 }), 'trial:swap')
  assert.equal(main({ clicks: 0, clickOrders: 0 }), 'trial:wait')
  assert.equal(main({}), 'push:wait')
  assert.equal(main({ videos: 30 }, null), 'push:cost')
  assert.equal(main({ videos: 30, revenue30: 300 }), 'push:swap')
  assert.equal(main({ videos: 30 }), 'scale:wait')
  assert.equal(main({ videos: 30 }, 3.5, style), 'scale:done')
  // 广告明细：商品卡不算视频，前 10 条按最早出现排
  const facts = adFacts([{ id: 'card', day: d(2), cost: 5, revenue: 10, orders: 1, clicks: 9 }, ...Array.from({ length: 12 }, (_, i) => ({ id: `90000000${10 + i}`, day: d(40 - i), cost: 1, revenue: 2, orders: i > 9 ? 1 : 0, clicks: 10 }))], d(30))
  assert.deepEqual([facts.videos, facts.soldVideos, facts.soldFirst10, facts.clicks], [12, 2, 0, 120])

  // 服务：设置、每品类最多 2 款、候选一周只定一次
  let hints = 0
  let broken = false
  const line = (code: string, state: string, daysLeft: number, suggest: number | null) => ({ code, title: code, state, daysLeft, suggest })
  const rows = [line('A-1', 'buy', 2, 225), line('A-7', 'buy', 25, 9), line('A-152', 'check', 20, null), line('A-300', 'unsure', 1, null), line('A-5', 'loss', 1, null)]
  setGrowthDependenciesForTest({ now: () => source.now, load: async () => source, hints: async () => { hints += 1; return [other('a')] }, picks: async () => [], ads: async () => new Map(), restock: async () => { if (broken) throw new Error('算不出'); return rows as any }, breakEven: async () => new Map([['p1', { roi: 3.2, guess: false }]]), rate: async (from, to) => (from === to ? 1 : 25_000), stamp: async () => 'x' })
  assert.equal(weekOf(today), '2026-12-21')
  const view = await growth.view()
  assert.ok(!('empty' in view))
  await growth.view()
  assert.equal(hints, 1)
  assert.deepEqual((view as any).staleShops, ['二店'])
  assert.deepEqual((view as any).uncostedKinds, [])
  await growth.save({ main: { code: 'A-1', on: true } })
  const two = await growth.save({ main: { code: 'A-2', on: true } }) as any
  assert.equal(two.mains.length, 2)
  assert.equal(two.mains[0].breakEvenRoi, 3.2)
  await assert.rejects(growth.save({ main: { code: 'A-3', on: true } }), /已经有 2 款/)
  await growth.save({ main: { code: 'D-1', on: true } })
  await assert.rejects(growth.save({ main: { code: '不存在', on: true } }), /没找到/)
  assert.equal(((await growth.save({ main: { code: 'A-1', on: false } })) as any).mains.length, 2)
  const saved = await growth.save({ targets: [4e9, 1e9], leadDays: 20 }) as any
  assert.deepEqual([saved.settings.targets, saved.settings.leadDays, saved.settings.safetyDays], [[1e9, 4e9], 20, 7])
  // 周报
  const review = (await growth.review())!
  assert.match(review.gap, /15 亿 VND，离第二台阶 40 亿 VND 还差 25 亿 VND（完成 37%）/)
  // 和「商品」页同样分组：看不准的不催补，靠不住的先数，亏的先别补
  assert.match(review.next[0]!, /^先补货：A-1 补 225 件（.*；A-152 的库存数靠不住.*；A-5 在亏钱，先别补$/)
  assert.doesNotMatch(review.next.join(''), /A-300|A-7/)
  broken = true
  assert.match((await growth.review())!.next[0]!, /没算出来/, '清单算不出，复盘照样出')
  assert.ok(review.why.some((text) => text.includes('多')))
  setGrowthDependenciesForTest({ load: async () => null, stamp: async () => 'y' })
  assert.equal(await growth.review(), undefined)

  // 文案：8 种语言键一样、占位符一样
  const flat = (value: object, prefix = ''): Array<[string, string]> => Object.entries(value).flatMap(([key, item]) => (typeof item === 'string' ? [[prefix + key, item] as [string, string]] : flat(item, `${prefix}${key}.`)))
  const read = (lang: string) => new Map(flat(JSON.parse(readFileSync(join(__dirname, `../src/renderer/src/locales/ai-growth/${lang}.json`), 'utf8'))))
  const zh = read('zh-CN')
  const holes = (text: string) => (text.match(/\{\w+\}/g) || []).sort().join()
  for (const lang of ['en-US', 'vi-VN', 'th-TH', 'id-ID', 'ms-MY', 'ja-JP', 'ko-KR']) {
    const other = read(lang)
    assert.deepEqual([...other.keys()], [...zh.keys()], lang)
    for (const [key, text] of zh) assert.equal(holes(other.get(key)!), holes(text), `${lang} ${key}`)
  }
  const vue = readFileSync(join(__dirname, '../src/renderer/src/ui/views/ai-manager/ManagerGrowth.vue'), 'utf8')
  for (const [, key] of vue.matchAll(/'aiGrowth\.([\w.]+)'/g)) assert.ok(zh.has(key!), `缺文案 ${key}`)
  console.log('ai-manager-growth smoke ok')
}
main().then(() => { rmSync(dir, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
