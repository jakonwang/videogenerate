/** 结算单漏了几天：读完最新的自动往回补，一次补不完下次接着；平台那天本来就少的只看一遍；要拖滑块就停。平台是假的，不联网。 */
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { sellerInventoryRepo as repo } from '../src/main/modules/seller-inventory/repo'
import { sellerInventoryService, setSellerInventoryDependenciesForTest } from '../src/main/modules/seller-inventory/service'
import { findSettlementGaps, MAX_GAP_PAGES } from '../src/main/modules/seller-inventory/settlementGaps'
import { shiftDate } from '../src/shared/sellerInventory'

const TODAY = '2026-12-23'
const PER_DAY = 900
/** 平台上那天本来就少 */
const QUIET = '2026-12-06'

async function main() {
  /* 哪天算漏 */
  const usual = (count: number) => new Map(Array.from({ length: 30 }, (_, index) => [shiftDate(TODAY, -index), count]))
  const big = usual(700)
  big.set('2026-12-15', 67)
  big.delete('2026-12-09')
  big.set('2026-12-17', 500)
  big.set(TODAY, 3)
  big.set('2026-11-24', 5)
  assert.deepEqual(findSettlementGaps(big, TODAY), ['2026-12-15', '2026-12-09'], '今天没到齐、第一天只读了一半、一般的多少都不算')
  assert.deepEqual(findSettlementGaps(big, TODAY, { '2026-12-15': 'done' }), ['2026-12-09'])
  const small = usual(12)
  small.delete('2026-12-15')
  small.set('2026-12-10', 1)
  assert.deepEqual(findSettlementGaps(small, TODAY), [], '单量小的店忽多忽少是常事')
  const long = usual(700)
  for (let step = 3; step < 26; step += 1) long.delete(shiftDate(TODAY, -step))
  assert.equal(findSettlementGaps(long, TODAY).length, 23, '连着漏好多天也认得出')
  assert.deepEqual(findSettlementGaps(new Map(), TODAY), [])

  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'gaps-'))
  configureAppPathRuntime({ dataDir })
  repo.close()
  /* 假平台：最新的在前，一天 900 条同一时间到账 */
  type Row = { statement_detail_id: string; placed_time: string; settlement_time: string }
  let platform: Row[] = []
  let now = Date.parse('2026-12-23T05:00:00Z')
  const addDay = (date: string, count: number) => { platform = [...Array.from({ length: count }, (_, index) => ({ statement_detail_id: `${date}-${index}`, placed_time: String(Date.parse(`${date}T01:00:00Z`) - 86_400_000), settlement_time: String(Date.parse(`${date}T01:00:00Z`)) })), ...platform] }
  for (let step = 24; step >= 0; step -= 1) { const date = shiftDate(TODAY, -step); addDay(date, date === QUIET ? 30 : PER_DAY) }
  const save = (keep: (row: Row) => boolean) => repo.upsertSettled(platform.filter(keep).map((row) => ({ id: row.statement_detail_id, shopKey: 's', orderId: row.statement_detail_id, placedAt: Number(row.placed_time), placedDate: '2026-12-01', settledAt: Number(row.settlement_time), status: 'settled' as const, tradeType: 1, revenue: 0, fees: 0, settlement: 0, shipping: 0 })))
  // 本机漏了两段；今天的 900 条还没读到
  save((row) => !/^2026-12-(23|15|10|09)/.test(row.statement_detail_id) || /^2026-12-15-(\d|[1-5]\d)$/.test(row.statement_detail_id))

  let calls: number[] = []
  let seenGap: Array<string | undefined> = []
  let fail: (from: number) => unknown = () => undefined
  setSellerInventoryDependenciesForTest({
    now: () => now,
    delay: async () => undefined,
    markLogin: () => undefined,
    listShops: () => [{ id: 's', name: 'S', region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh' }],
    createSession: () => ({
      open: async () => undefined,
      close: () => undefined,
      api: async (input) => {
        if (input.path.endsWith('get_all_sellers')) return { code: 0, data: { sellers_data: { g: { global_seller: { seller_map: [{ seller_id: '1', region: 'VN' }] } } } } }
        const query = input.query as Record<string, string>
        if (query.settlement_status === '1') return { code: 0, data: { total_record: 0, order_records: [] } }
        const [from, size] = [Number(query.from), Number(query.size)]
        calls.push(from)
        seenGap.push(sellerInventoryService.getProgress().find((item) => item.shopKey === 's')?.gapDate)
        const bad = fail(from)
        if (bad instanceof Error) throw bad
        if (bad) return bad
        return { code: 0, data: { total_record: platform.length, order_records: platform.slice(from, from + size) } }
      },
    }),
  })
  const days = () => { const out = new Map<string, number>(); for (const { at, count } of repo.settledTimes('s')) { const day = new Date(at).toISOString().slice(0, 10); out.set(day, (out.get(day) || 0) + count) } return out }
  const sync = async () => { calls = []; seenGap = []; return await sellerInventoryService.syncShop('s', ['account', 'finance']) }
  const deep = () => calls.filter((_, index) => seenGap[index])

  /* 平台忙：最新的没读全，就先不补 */
  fail = () => ({ code: 98001001, message: 'internal error' })
  let job = await sync()
  assert.match(String(job.stageErrors?.finance), /98001001/)
  assert.equal(deep().length, 0, '最新的没读到，不去翻旧的')
  fail = () => undefined

  /* 第一次：先读最新，再补最近的那天，用完页数就停，记住到哪 */
  job = await sync()
  assert.equal(job.stageErrors, undefined)
  assert.equal(calls[0], 0)
  assert.equal(days().get(TODAY), PER_DAY, '最新的先到齐')
  assert.equal(calls.length - seenGap.findIndex(Boolean), MAX_GAP_PAGES, '最新的全读完才开始补')
  assert.equal(deep().length, MAX_GAP_PAGES)
  assert.equal(days().get('2026-12-15'), PER_DAY, '先补最近的')
  assert.equal(job.gapDate, undefined, '补完提示要收掉')
  const left = repo.getShopState('s').settlementGap
  assert.equal(left?.date, '2026-12-10')
  assert.ok(left?.aligned)

  /* 隔天多了新的一天，位置整个往后挪：接着补，不从头来 */
  now += 86_400_000
  addDay('2026-12-24', PER_DAY)
  const before = days().get('2026-12-10')!
  assert.ok(before > 0 && before < PER_DAY)
  await sync()
  assert.ok(Math.min(...deep()) > platform.findIndex((row) => row.statement_detail_id === '2026-12-10-0'), '接着上次的地方')
  for (let turn = 0; turn < 3 && repo.getShopState('s').settlementChecked?.[QUIET] !== 'done'; turn += 1) await sync()
  assert.equal(days().get('2026-12-10'), PER_DAY)
  assert.equal(days().get('2026-12-09'), PER_DAY)

  /* 平台那天本来就只有 30 条：看过一遍记下来，不再反复读 */
  assert.equal(days().get(QUIET), 30)
  assert.equal(repo.getShopState('s').settlementChecked?.[QUIET], 'done')
  assert.equal(repo.getShopState('s').settlementGap, undefined)
  await sync()
  assert.equal(deep().length, 0)
  const all = [...days().values()].reduce((sum, count) => sum + count, 0)
  assert.equal(all, platform.length, '一条不漏')

  /* 要拖滑块、登录失效：马上停，照常提示，下次接着 */
  const forget = () => {
    const state = repo.getShopState('s')
    repo.saveShopState({ ...state, settlementChecked: { [QUIET]: 'done' }, settlementGap: undefined })
    const db = new DatabaseSync(path.join(dataDir, 'db', 'seller-inventory.sqlite'))
    db.prepare('DELETE FROM si_settlements WHERE settled_at = ?').run(Date.parse('2026-12-12T01:00:00Z'))
    db.close()
  }
  forget()
  fail = (from) => (from > 4000 ? new Error('SELLER_NEEDS_VERIFY') : undefined)
  job = await sync()
  assert.equal(job.status, 'done')
  assert.match(String(job.stageErrors?.finance), /SELLER_NEEDS_VERIFY.*until=2026-12-24/)
  assert.equal(deep().length, 1, '碰到滑块不再试')
  fail = (from) => (from > 4000 ? new Error('SELLER_LOGIN_REQUIRED') : undefined)
  job = await sync()
  assert.equal(job.status, 'failed')
  assert.equal(deep().length, 1)
  /* 补的时候平台忙：最新的都有，不吓人 */
  fail = (from) => (from > 4000 ? { code: 98001001, message: 'internal error' } : undefined)
  job = await sync()
  assert.equal(job.stageErrors, undefined)
  fail = () => undefined
  await sync()
  assert.equal(days().get('2026-12-12'), PER_DAY)

  /* 平台不让翻那么靠后：试 3 次就算了 */
  forget()
  fail = (from) => (from > 4000 ? { code: 0, data: { total_record: platform.length, order_records: [] } } : undefined)
  for (let turn = 0; turn < 3; turn += 1) { await sync(); assert.equal(deep().length, 1) }
  assert.equal(repo.getShopState('s').settlementChecked?.['2026-12-12'], 'unreachable')
  await sync()
  assert.equal(deep().length, 0)
  repo.close()
  console.log('seller settlement gaps smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
