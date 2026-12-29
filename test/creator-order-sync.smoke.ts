/** 联盟订单同步：2.5 万单读全；偶尔超时重试；中途断了已读到的和以前存的都在；到上限要说没读全 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { orderListBody, parseOrderPage } from '../src/main/modules/tiktok-creator-hub/analyticsParser'
import { isPassingError, readPage, readShort, stageResult, readAllOrders } from '../src/main/modules/tiktok-creator-hub/syncOrders'

const dir = mkdtempSync(path.join(os.tmpdir(), 'creator-order-sync-'))
configureAppPathRuntime({ dataDir: dir })

const TOTAL = 25_000
const END = 1_798_000_000_000
const WINDOW = { start: END - 30 * 86_400_000, end: END }
const orderNo = (index: number) => String(587_990_000_000_000_000n + BigInt(TOTAL - index))

/** 假接口：和平台一样按 50 单一页、用游标翻页，从新到旧 */
function platform(options: { fail?: (request: number, offset: number) => string | undefined; amount?: number; total?: number; syncedAt?: number } = {}) {
  const total = options.total ?? TOTAL
  const state = { requests: 0, offsets: [] as number[] }
  const fetch = async (cursor: string | undefined) => {
    const body = orderListBody(WINDOW, cursor) as { page_size: number; cursor?: string }
    const offset = Number(body.cursor || 0)
    state.requests += 1
    const problem = options.fail?.(state.requests, offset)
    if (problem) throw new Error(problem)
    state.offsets.push(offset)
    const next = Math.min(total, offset + body.page_size)
    return parseOrderPage({
      code: 0,
      data: {
        total_count: total,
        has_more: next < total,
        next_cursor: next < total ? String(next) : undefined,
        sku_order_list: Array.from({ length: next - offset }, (_, i) => ({
          sku_order_base_info_for_affiliate_seller: {
            creator_info: { creator_oec_id: String(7_493_000_000_000_000_000n + BigInt((offset + i) % 900)), creator_username: `c${(offset + i) % 900}` },
            product_info: { product_id: '1729384756102930123', product_name: 'P' },
            sku_order_info: { main_order_id: orderNo(offset + i), sku_id: '1729384756102938471', create_time: END - (offset + i) * 1000, sale_price: { amount: String(options.amount ?? 100), currency: 'VND' }, sale_quantity: 1 },
          },
        })),
      },
    }, 'shop', options.syncedAt ?? END)
  }
  return { state, fetch }
}

async function main() {
  const { creatorHubRepo, closeCreatorHubDb } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { sellerInventoryRepo } = await import('../src/main/modules/seller-inventory/repo')
  const run = async (api: ReturnType<typeof platform>, maxPages = 1800) => {
    const log = { pauses: 0, waits: [] as number[], stepped: 0, biggestSave: 0 }
    const result = await readAllOrders({
      fetch: api.fetch,
      save: (rows) => { log.biggestSave = Math.max(log.biggestSave, rows.length); creatorHubRepo.upsertOrders(rows) },
      step: (rows) => { log.stepped += rows },
      pause: async () => { log.pauses += 1 },
      wait: async (ms) => { log.waits.push(ms) },
      maxPages,
    }).then((value) => ({ ...value, error: '' }), (error: Error) => ({ saved: -1, cut: false, error: error.message }))
    return { ...log, ...result }
  }
  const stored = async () => (await creatorHubRepo.orderTotals({ shopId: 'shop' }))[0]

  // 1. 2.5 万单读全：每页只读一次、每两页之间都停、一页一存（不在内存里攒几万单）
  let api = platform()
  let out = await run(api)
  assert.deepEqual([out.saved, out.cut, out.error, out.stepped], [TOTAL, false, '', TOTAL])
  assert.equal(api.state.requests, 500)
  assert.equal(new Set(api.state.offsets).size, 500, '没有重复读同一页')
  assert.equal(out.pauses, 499)
  assert.equal(out.biggestSave, 50)
  assert.deepEqual([(await stored())!.orders, (await stored())!.amount], [TOTAL, TOTAL * 100])

  // 2. 以前的上限 2 万单：没读全要说出来，不能当读完
  out = await run(platform(), 400)
  assert.deepEqual([out.saved, out.cut], [20_000, true])
  // 正好在最后一页读完，不算没读全
  out = await run(platform({ total: 100 }), 2)
  assert.deepEqual([out.saved, out.cut], [100, false])

  // 3. 偶尔超时、限速：等一会儿重试同一页，照样读全，不多出一份
  const flaky = new Map([[3, 'CREATOR_HUB_API_HTTP_-1'], [200, 'CREATOR_HUB_API_HTTP_429'], [201, 'CREATOR_HUB_API_HTTP_503']])
  api = platform({ fail: (request) => flaky.get(request) })
  out = await run(api)
  assert.deepEqual([out.saved, out.error, out.waits], [TOTAL, '', [5_000, 5_000, 20_000]])
  assert.equal(api.state.requests, 503)
  assert.equal((await stored())!.orders, TOTAL)

  // 4. 读到一半一直失败：读到的换成新数据，没读到的以前那份还在
  api = platform({ amount: 300, syncedAt: END + 1, fail: (_request, offset) => (offset >= 10_000 ? 'CREATOR_HUB_API_HTTP_-1' : undefined) })
  out = await run(api)
  assert.equal(out.error, 'CREATOR_HUB_API_HTTP_-1')
  assert.equal(out.waits.length, 2, '同一页最多再试两次')
  assert.deepEqual([(await stored())!.orders, (await stored())!.amount], [TOTAL, 10_000 * 300 + 15_000 * 100])

  // 5. 登录过期、接口不对：重试没用，马上停
  api = platform({ fail: (request) => (request === 2 ? 'CREATOR_HUB_LOGIN_EXPIRED:http 401' : undefined) })
  out = await run(api)
  assert.deepEqual([out.error, out.waits.length, api.state.requests], ['CREATOR_HUB_LOGIN_EXPIRED:http 401', 0, 2])
  assert.equal(isPassingError(new Error('CREATOR_HUB_API_HTTP_404')), false)

  // 6. 翻页不动了：停下来；比平台说的总数少才算没读全
  const stuck = async () => ({ ...(await platform().fetch(undefined)), cursor: 'same', hasMore: true })
  const still = (total?: number) => readAllOrders({ fetch: async () => ({ ...(await stuck()), total }), save: () => undefined, step: () => undefined, pause: async () => undefined, wait: async () => undefined, maxPages: 1800 })
  assert.deepEqual(await still(TOTAL), { saved: 50, cut: true })
  assert.deepEqual(await still(50), { saved: 50, cut: false })

  // 7. 达人、视频、样品：读到的明显偏少就不换掉旧的；连着两次差不多才认
  assert.equal(readShort({ got: 4400, total: 4401, before: 4390 }), undefined)
  assert.equal(readShort({ got: 1, total: 3, before: 3 }), undefined, '本来就几条的不算')
  assert.equal(readShort({ got: 500, total: 4400, before: 0 }), 'CREATOR_HUB_SYNC_SHORT:500/4400')
  assert.equal(readShort({ got: 100, before: 400 }), 'CREATOR_HUB_SYNC_SHORT:100/400')
  assert.equal(readShort({ got: 103, before: 400, lastShort: 100 }), undefined, '真的变少了')
  assert.equal(readShort({ got: 5, before: 400, lastShort: 100 }), 'CREATOR_HUB_SYNC_SHORT:5/400')
  // 8. 从旧版升上来：每一项先沿用旧时间，上次没读成的除外；只读一部分时别的项目的报错留着
  const oldShop = { lastSyncAt: 100, lastSyncError: 'orders: CREATOR_HUB_API_HTTP_-1' }
  const first = stageResult(oldShop, { stages: ['samples', 'videos'], synced: { samples: 200 }, errors: { videos: 'CREATOR_HUB_SYNC_SHORT:1/9' } })
  assert.deepEqual(first, { stageSyncedAt: { samples: 200, creators: 100, videos: 100 }, lastSyncError: 'orders: CREATOR_HUB_API_HTTP_-1; videos: CREATOR_HUB_SYNC_SHORT:1/9' })
  assert.deepEqual(stageResult(first, { stages: ['orders', 'videos'], synced: { orders: 300, videos: 310 }, errors: {} }), { stageSyncedAt: { samples: 200, creators: 100, videos: 310, orders: 300 }, lastSyncError: undefined })

  let asked = 0
  const waits: number[] = []
  const twice = await readPage(async () => { asked += 1; if (asked < 3) throw new Error('CREATOR_HUB_SAMPLE_API_ERROR:98001001:internal error'); return 'ok' }, async (ms) => { waits.push(ms) })
  assert.deepEqual([twice, waits], ['ok', [5_000, 20_000]])

  closeCreatorHubDb()
  sellerInventoryRepo.close()
  console.log('creator order sync smoke passed')
}
main().catch((error) => { console.error(error); process.exitCode = 1 }).finally(() => { try { rmSync(dir, { recursive: true, force: true }) } catch { /* 占用就算了 */ } })
