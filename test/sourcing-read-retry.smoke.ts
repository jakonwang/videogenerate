/**
 * 接口货源读取的重试冒烟测试：模拟抖音店铺列表一半请求「采集失败」。
 * 覆盖：同一页失败会重试；某页一直失败就跳过接着读、最后补读；读不到的页记进 gaps；参数错误不重试。
 * 运行：npx tsx test/sourcing-read-retry.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.VIDEOGENERATE_DATA_DIR = mkdtempSync(join(tmpdir(), 'vg-sourcing-retry-'))

async function main() {
  const { setJustoneProvider } = await import('../src/main/modules/justone/client')
  const { CostMeter, setSourcingRetryDelays } = await import('../src/main/modules/sourcing-pick/platforms')
  const { sourcingPickService } = await import('../src/main/modules/sourcing-pick/service')
  setSourcingRetryDelays([0, 0, 0, 0])

  const PAGES = 6
  const calls: Record<string, number> = {}
  let brokenPage = 4
  let paramError = false
  setJustoneProvider({
    available: () => true,
    call: async (input) => {
      const shopId = String(input.params?.shopId)
      const page = Number(input.params?.page)
      const key = `${shopId}:${page}`
      calls[key] = (calls[key] || 0) + 1
      if (paramError) throw new Error('这个接口不支持该参数值')
      // 每页前两次都采集失败；brokenPage 一直失败
      if (calls[key] <= 2 || page === brokenPage) throw new Error('平台采集失败，请稍后重试')
      const products = Array.from({ length: 10 }, (_, i) => ({ product_id: `${shopId}-${page}-${i}`, title: `款 ${page}-${i}`, price: 99, cover: 'https://img.example.com/a.jpg', month_sales: 10 }))
      return { data: { products, total: PAGES * 10, total_pages: PAGES, shop_name: '测试店' }, cost: { fen: 10, points: 0, cached: false } }
    },
    prices: async () => ({ prices: [] }) as any,
    usage: async () => ({}) as any,
  })
  const info = console.info
  const warn = console.warn
  console.info = () => undefined
  console.warn = () => undefined
  const read = (input: string, limit = 2000) =>
    (sourcingPickService as any).readApiRows({ kind: 'douyinshop', input, label: '', fields: {}, options: { limit } }, new CostMeter())

  try {
    // 一家店：第 4 页一直失败 → 其余 5 页都读到，记下少读 1 页
    let result = await read('280212155')
    assert.equal(result.rows.length, 50)
    assert.deepEqual(result.gaps, { pages: 1, items: 10, entries: [] })
    assert.equal(calls['280212155:1'], 3, '第 1 页失败两次后第三次成功')
    assert.equal(calls['280212155:4'], 10, '一直失败的页：读的时候试 5 次，最后补读再试 5 次')
    assert.equal(calls['280212155:7'], undefined, '知道总页数，不多读')

    // 都能读到时没有 gaps；读的数量受 limit 限制
    brokenPage = 0
    result = await read('111111', 25)
    assert.equal(result.rows.length, 25)
    assert.equal(result.gaps, undefined)

    // 多家店：一家整店读不到也不影响另一家
    brokenPage = -1
    const origin = calls
    for (const key of Object.keys(origin)) delete origin[key]
    result = await read('222222\n333333')
    assert.equal(result.rows.length, 120)

    // 参数错误不算临时失败，不重试
    paramError = true
    for (const key of Object.keys(calls)) delete calls[key]
    await assert.rejects(read('444444'), /不支持该参数值/)
    assert.equal(calls['444444:1'], 1)
  } finally {
    console.info = info
    console.warn = warn
    setJustoneProvider(null)
  }
  console.log('sourcing-read-retry smoke ok')
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
