/**
 * AI 店长六期（达人）：设置、按人数算的每天上限、手机排队后列表去掉、摘要瘦身、日报文字、店铺当地时间。
 * 运行：npx tsx test/ai-manager-creators.smoke.ts
 */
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

  console.log('ai-manager creators smoke ok')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
