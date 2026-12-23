/** 结算单读不到（code=98001001）：缓一缓、改小份再读；还不行就留着旧的、说清楚，不影响别的数据 */
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { sellerInventoryRepo as repo } from '../src/main/modules/seller-inventory/repo'
import { sellerInventoryService, setSellerInventoryDependenciesForTest } from '../src/main/modules/seller-inventory/service'
import { friendlyStageError } from '../src/shared/sellerSyncText'

const NOW = Date.parse('2026-12-23T05:00:00Z')
const BAD = { code: 98001001, message: 'internal error' }

async function main() {
  configureAppPathRuntime({ dataDir: await mkdtemp(path.join(os.tmpdir(), 'settlements-')) })
  repo.close()
  const totals = { pending: 330, settled: 320 }
  let fail = (_status: string, _from: number, _size: number) => false
  let calls: string[] = []
  let waits = 0
  setSellerInventoryDependenciesForTest({
    now: () => NOW,
    delay: async () => { waits += 1 },
    markLogin: () => undefined,
    listShops: () => [{ id: 's', name: 'S', region: 'VN', loginState: 'valid', timezone: 'Asia/Ho_Chi_Minh' }],
    createSession: () => ({
      open: async () => undefined,
      close: () => undefined,
      api: async (input) => {
        if (input.path.endsWith('get_all_sellers')) return { code: 0, data: { sellers_data: { g: { global_seller: { seller_map: [{ seller_id: '1', region: 'VN' }] } } } } }
        const query = input.query as Record<string, string>
        const status = query.settlement_status === '1' ? 'pending' : 'settled'
        const [from, size] = [Number(query.from), Number(query.size)]
        calls.push(`${status}:${from}:${size}`)
        if (fail(status, from, size)) return BAD
        const count = Math.max(0, Math.min(size, totals[status] - from))
        return { code: 0, data: { total_record: totals[status], order_records: Array.from({ length: count }, (_, index) => ({ statement_detail_id: `${status}-${from + index}`, placed_time: String(NOW - 86_400_000), settlement_time: String(NOW - 86_400_000) })) } }
      },
    }),
  })
  const counts = () => { const all = repo.listSettlements('s'); return [all.filter((item) => item.status === 'pending').length, all.filter((item) => item.status === 'settled').length] }
  const sync = async () => { calls = []; waits = 0; return await sellerInventoryService.syncShop('s', ['account', 'finance']) }

  let job = await sync()
  assert.equal(job.stageErrors, undefined)
  assert.deepEqual(counts(), [330, 320])
  assert.deepEqual([...calls].sort(), ['pending:0:200', 'pending:200:200', 'settled:0:200', 'settled:200:200'], '不要根本没有的后几页')

  // 大份读不到、小份可以：一条不少
  fail = (_status, _from, size) => size > 50
  totals.pending = 333
  job = await sync()
  assert.equal(job.stageErrors, undefined)
  assert.deepEqual(counts(), [333, 320])
  assert.equal(calls.filter((call) => call.endsWith(':200')).length, 1, '试过一次就都改小份')

  // 只有待结算读不到：旧的留着，已结算照样更新
  fail = (status) => status === 'pending'
  totals.settled = 325
  job = await sync()
  assert.equal(job.status, 'done')
  assert.deepEqual(counts(), [333, 325])
  assert.match(String(job.stageErrors?.finance), /98001001.*until=2026-12-22/)
  assert.equal(friendlyStageError('finance', job.stageErrors!.finance, 'zh-CN'), '结算数据没有更新（后台出错），利润先按 2026-12-22 为止的结算单算，下次同步会自动再读；其它数据已更新。')

  // 中间一页读不到：不能拿半份把旧的换掉
  fail = (status, from) => status === 'pending' && from >= 200
  totals.pending = 400
  await sync()
  assert.equal(counts()[0], 333)

  // 全都读不到：很快停下，不一直打扰平台
  fail = () => true
  job = await sync()
  assert.ok(calls.length <= 5, calls.join(' '))
  assert.equal(waits, 3)
  assert.deepEqual(counts(), [333, 325])
  assert.equal(job.status, 'done')

  // 好了以后提醒自己消失
  fail = () => false
  job = await sync()
  assert.equal(repo.getShopState('s').stageErrors, undefined)
  assert.deepEqual(counts(), [400, 325])
  repo.close()
  console.log('seller settlements smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
