/**
 * 达人发来的授权码自动填到广告后台：选对账户、+ 的写法、码对应错视频时挪过去、失败留原因、自动开关默认关。
 * 平台接口用假的。Usage: npx tsx test/creator-spark-ads.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const CODE = '#fAKe/A1b2C3d4E5A1b2C3d4E5A1b2C3d4E5A1b2C3d4E5A1b2C3d4E5A1b+wxyz='
const OTHER = '#E4fZ2Ab9QxL0pqRs7tUvWx8yZ1aB2cD3eF4gH5iJ6kL='

async function main() {
  const dataDir = mkdtempSync(join(tmpdir(), 'creator-spark-ads-'))
  configureAppPathRuntime({ dataDir, userDataDir: dataDir })
  const { gmvMaxRepo } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
  const { gmvMaxMcpClient } = await import('../src/main/modules/tiktok-gmv-max/mcpClient')
  const { applySparkCode } = await import('../src/main/modules/tiktok-gmv-max/sparkCode')
  const { creatorHubRepo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { configureSparkAds, ledgerService } = await import('../src/main/modules/tiktok-creator-hub/ledger')
  const now = Date.now()

  for (const [id, state] of [['old', 'disconnected'], ['idle', 'connected'], ['main', 'connected']]) {
    gmvMaxRepo.saveConnection({ id, name: id, state, serverUrl: 'https://example.test', missingTools: [], createdAt: now, updatedAt: now } as any)
    gmvMaxRepo.saveBinding({ id: `b-${id}`, connectionId: id, advertiserId: `adv-${id}`, advertiserName: id, currency: 'VND', timezone: 'UTC', storeId: 'store-1', storeName: 'Shop', campaignType: 'PRODUCT', active: true, updatedAt: id === 'main' ? now - 1000 : now } as any)
  }
  for (const id of ['old', 'main']) gmvMaxRepo.saveCampaign({ id: `c-${id}`, bindingId: `b-${id}`, advertiserId: `adv-${id}`, storeId: 'store-1', name: id, campaignType: 'PRODUCT', operationStatus: 'ENABLE', budget: '1', roasBid: '1', promotionDaysEnabled: false, lastSyncedAt: now, raw: {} } as any)

  const calls: Array<[string, string, any]> = []
  let fail: (tool: string, args: any) => string | undefined = () => undefined
  let itemId = '111'
  let schemas: Record<string, unknown> = { tt_video_authorize_apply: {}, tt_video_info_get: {} }
  const client = gmvMaxMcpClient as any
  client.connect = async () => ({ toolSchemas: schemas })
  client.call = async (connection: string, tool: string, args: any) => {
    calls.push([connection, tool, args])
    const message = fail(tool, args)
    if (message) throw new Error(message)
    return { data: tool === 'tt_video_info_get' ? { code: 0, data: { item_info: { item_id: itemId }, auth_info: { auth_end_time: '2027-01-28 03:06:14' } } } : { code: 0, data: {} } }
  }

  // 连着的、在投的那个账户；+ 写成 %2B
  assert.deepEqual(await applySparkCode({ storeId: 'store-1', code: CODE }), { advertiserId: 'adv-main', itemId: '111', endAt: Date.UTC(2027, 0, 28, 3, 6, 14) })
  assert.deepEqual(calls[0], ['main', 'tt_video_authorize_apply', { advertiser_id: 'adv-main', auth_code: CODE.replace('+', '%2B') }])
  // %2B 不认才按原样再试
  calls.length = 0
  fail = (tool, args) => (tool === 'tt_video_authorize_apply' && args.auth_code.includes('%2B') ? 'TikTok MCP tool failed: tt_video_authorize_apply (code=40002, invalid code)' : undefined)
  await applySparkCode({ storeId: 'store-1', code: CODE })
  assert.deepEqual(calls.map((item) => item[2].auth_code), [CODE.replace('+', '%2B'), CODE, CODE])
  // 超时不重发
  calls.length = 0
  fail = () => 'Request timed out'
  await assert.rejects(applySparkCode({ storeId: 'store-1', code: CODE }), /timed out/)
  assert.equal(calls.length, 1)
  // 填上了但读不到视频：也算成
  fail = (tool) => (tool === 'tt_video_info_get' ? 'boom' : undefined)
  assert.equal((await applySparkCode({ storeId: 'store-1', code: CODE })).itemId, undefined)
  fail = () => 'TikTok MCP tool failed: x (code=40002, expired)'
  await assert.rejects(applySparkCode({ storeId: 'store-1', code: OTHER }), /CREATOR_HUB_SPARK_REFUSED:\(code=40002, expired\)/)
  fail = () => undefined
  await assert.rejects(applySparkCode({ storeId: 'none', code: CODE }), /SPARK_NO_ADS/)
  schemas = {}
  await assert.rejects(applySparkCode({ storeId: 'store-1', code: CODE }), /SPARK_NO_TOOL/)
  schemas = { tt_video_authorize_apply: {} }

  creatorHubRepo.saveShop({ id: 's', name: 'Shop', region: 'VN', shopId: 'store-1', loginState: 'ok', createdAt: now, updatedAt: now } as any)
  const ask = (id: string) => ledgerService.sparkRequested({ shopId: 's', videos: [{ videoId: `s:${id}`, creatorId: 'c' }] })
  const row = (id: string) => ledgerService.sparkList('s').find((item) => item.videoId === `s:${id}`)
  let applied = 0
  let changed = 0
  configureSparkAds(async (input) => { applied += 1; return await applySparkCode(input) }, () => { changed += 1 })

  // 自动默认关：只存不填
  ask('111')
  assert.equal(ledgerService.sparkFromMessage('s', 'c', CODE, now), true)
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(applied, 0)
  // 同时点两次只填一次
  await Promise.all([ledgerService.sparkApply({ videoId: 's:111' }), ledgerService.sparkApply({ videoId: 's:111' })])
  assert.equal(applied, 1)
  assert.equal(row('111')?.ads?.state, 'ok')
  assert.equal(row('111')?.expireAt, Date.UTC(2027, 0, 28, 3, 6, 14))

  // 打开自动：收到就填；平台说是另一条视频的，码挪过去，原来那条接着等
  ledgerService.saveSparkAuto(true)
  itemId = '333'
  ask('222')
  ledgerService.sparkFromMessage('s', 'c', OTHER, now)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(row('222')?.status, 'requested')
  assert.equal(row('222')?.code, undefined)
  assert.equal(row('333')?.code, OTHER)
  assert.equal(row('333')?.ads?.state, 'ok')
  assert.equal(changed, 2)

  // 失败：码留着，原因留着，能再试
  ledgerService.saveSparkAuto(false)
  ledgerService.sparkSetCode({ videoId: 's:222', code: `${OTHER.slice(0, -2)}Z=` })
  fail = () => 'TikTok MCP tool failed: x (code=40002, expired)'
  await assert.rejects(ledgerService.sparkApply({ videoId: 's:222' }))
  assert.equal(row('222')?.status, 'got')
  assert.match(row('222')?.ads?.error || '', /expired/)
  try { rmSync(dataDir, { recursive: true, force: true }) } catch { /* Windows 上库还开着 */ }
  console.log('creator-spark-ads ok')
  process.exit(0)
}
void main().catch((error) => { console.error(error); process.exit(1) })
