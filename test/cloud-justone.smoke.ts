/**
 * 电商数据接口（JustOneAPI）冒烟测试：真实 HTTP 服务 + 临时数据库 + 模拟 JustOneAPI。
 * 覆盖：没配令牌报错、白名单、令牌由服务器加上、按单价扣点、共享缓存不扣点、失败不扣点、点数不足、每日上限、
 * 超管不扣点但记账、用户用量、后台统计与令牌掩码。
 * 运行：npx tsx test/cloud-justone.smoke.ts
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCloudApp } from '../services/cloud/src/app'
import { hashPassword, newId } from '../services/cloud/src/security'
import { CloudClientError, createCloudClient } from '../src/shared/cloud/client'

const dir = mkdtempSync(join(tmpdir(), 'vg-justone-'))
const keyPath = join(dir, 'ent.pem')
writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())

const upstream: Array<{ url: URL; method: string; body: string }> = []
const realFetch = fetch
const fakeFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  if (url.hostname !== 'api.justoneapi.com') return realFetch(input as any, init)
  upstream.push({ url, method: String(init?.method || 'GET'), body: String(init?.body || '') })
  const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } })
  if (url.searchParams.get('token') !== 'jo-secret-token') return json({ code: 100, message: 'bad token', data: null })
  if (url.pathname === '/api/1688/search-item-list/v2') {
    if (url.searchParams.get('keyword') === 'boom') return json({ code: 301, message: 'Collection Failed', data: null })
    return json({ code: 0, message: '', data: { page: Number(url.searchParams.get('page') || 1), has_next_page: true, items: [{ item_id: 1, title: `戒指 ${url.searchParams.get('keyword')}`, price: '3.50' }] } })
  }
  if (url.pathname === '/api/1688/convert-image/v1') return json({ code: 0, data: { image_url: 'ibank/abc.jpg' } })
  return json({ code: 300, message: 'not found', data: null })
}

const app = createCloudApp(
  { dataDir: dir, dbPath: join(dir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true, publicBaseUrl: 'PLACEHOLDER', isProduction: false },
  { fetchImpl: fakeFetch },
)

async function expectError(promise: Promise<unknown>, code: string, status: number, message?: RegExp) {
  try {
    await promise
  } catch (error) {
    assert.ok(error instanceof CloudClientError, String(error))
    assert.equal(error.code, code, error.message)
    assert.equal(error.status, status, error.message)
    if (message) assert.match(error.message, message)
    return error
  }
  assert.fail(`expected ${code}`)
}

async function main() {
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const clientWith = (token: string) => createCloudClient({ getBaseUrl: () => base, getToken: () => token })
  app.repo.insertUser({ id: newId('u'), account: 'owner@example.com', passwordHash: await hashPassword('owner-pass-123'), displayName: 'owner', role: 'super_admin', now: Date.now() })
  const owner = clientWith((await clientWith('').login({ account: 'owner@example.com', password: 'owner-pass-123', client: 'admin' })).sessionToken)
  const reg = await clientWith('').register({ account: 'alice@example.com', password: 'password-123' })
  const alice = clientWith(reg.sessionToken)

  // 没配令牌
  assert.equal((await alice.justonePrices()).configured, false)
  await expectError(alice.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: 'a' } }), 'NOT_CONFIGURED', 503)

  // 后台配置：令牌只显示掩码，单价 ¥0.10、¥1 = 10 点
  const saved = await owner.admin.saveJustone({ token: 'jo-secret-token', pointsPerYuan: 10, dailyLimitYuan: 0.25 })
  assert.equal(saved.hasToken, true)
  assert.ok(!JSON.stringify(saved).includes('jo-secret-token'))
  await owner.admin.saveJustone({ ...saved, token: saved.token })
  assert.equal((await owner.admin.getJustone()).hasToken, true, '保存掩码不能把令牌冲掉')
  const prices = await alice.justonePrices()
  assert.equal(prices.configured, true)
  assert.equal(prices.prices.find((p) => p.path === '/api/1688/search-item-list/v2')?.points, 1)

  // 白名单
  await expectError(alice.justoneCall({ path: '/api/xiaohongshu/get-note/v1' }), 'FORBIDDEN', 403)

  // 点数不足：新用户 0 点
  await expectError(alice.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: '戒指' } }), 'INSUFFICIENT_CREDITS', 402)
  assert.equal(upstream.length, 0, '点数不够不应调用平台')
  await owner.admin.adjustCredits(reg.user.id, 5, '测试')

  // 正常调用：令牌由服务器加，用户传的 token 被忽略
  const first = await alice.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: '戒指', page: 1, token: 'stolen' }, feature: 'sourcing' })
  assert.equal(first.cost.cached, false)
  assert.equal(first.cost.fen, 10)
  assert.equal(first.cost.points, 1)
  assert.equal(first.data.items[0].title, '戒指 戒指')
  assert.equal(upstream.at(-1)!.url.searchParams.get('token'), 'jo-secret-token')
  assert.equal((await alice.credits()).balance, 4)

  // 共享缓存：同参数（顺序不同）不再调平台、不扣点
  const before = upstream.length
  const again = await alice.justoneCall({ path: '/api/1688/search-item-list/v2', params: { page: 1, keyword: '戒指' } })
  assert.equal(again.cost.cached, true)
  assert.equal(again.cost.points, 0)
  assert.equal(upstream.length, before)
  assert.equal((await alice.credits()).balance, 4)

  // 平台失败：不扣点，错误转成中文
  await expectError(alice.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: 'boom' } }), 'UPSTREAM', 502, /采集失败/)
  assert.equal((await alice.credits()).balance, 4)

  // POST 接口
  const conv = await alice.justoneCall({ path: '/api/1688/convert-image/v1', body: { url: 'https://x/a.jpg' } })
  assert.equal(conv.data.image_url, 'ibank/abc.jpg')
  assert.equal(upstream.at(-1)!.method, 'POST')
  assert.equal(JSON.parse(upstream.at(-1)!.body).url, 'https://x/a.jpg')

  // 每日上限 ¥0.25：已花 ¥0.20，再花 ¥0.10 超限
  await expectError(alice.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: '项链' } }), 'RATE_LIMITED', 429)

  const usage = await alice.justoneUsage()
  assert.equal(usage.today.fen, 20)
  assert.equal(usage.today.points, 2)
  assert.equal(usage.today.cached, 1)

  // 超管不扣点不受限，但记账
  await owner.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: '手链' } })
  await owner.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: '耳环' } })
  await owner.justoneCall({ path: '/api/1688/search-item-list/v2', params: { keyword: '发夹' } })

  const stats = await owner.admin.justoneStats(7)
  assert.equal(stats.total.fen, 50)
  assert.equal(stats.total.cached, 1)
  assert.equal(stats.total.savedFen, 10)
  assert.equal(stats.total.failed >= 1, true)
  assert.equal(stats.byUser.find((u) => u.account === 'owner@example.com')?.points, 0)
  assert.equal(stats.byEndpoint[0].label, '1688 · 关键词搜索')
  await expectError(alice.admin.justoneStats(7), 'FORBIDDEN', 403)

  console.log('cloud justone smoke ok')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    app.server.close()
    app.close?.()
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* Windows 下数据库可能还占着 */
    }
  })
