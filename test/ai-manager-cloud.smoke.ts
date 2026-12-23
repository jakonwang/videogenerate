/**
 * AI 店长二期 b：真实云端服务 + 电脑端同步 + 模拟网页。
 * 覆盖：电脑上传店长摘要；网页在电脑离线时用摘要拼出页面状态、操作排队；电脑同步时按顺序执行并写回结果；
 * 超过 48 小时的作废；云端闹钟到点推飞书、一天一次、关掉就不推。
 * 运行：npx tsx test/ai-manager-cloud.smoke.ts
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { managerLineText } from '../apps/mobile/src/lib/managerText'
import { hideContacts } from '../src/main/modules/ai-manager/claudeSkills/growthOpsDeps'
import words from '../src/renderer/src/locales/ai-manager/zh-CN.json'

const root = mkdtempSync(join(tmpdir(), 'vg-ai-manager-cloud-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'desktop')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'desktop-user')

const HOUR = 3_600_000

/** 手机、网页：新开关只能关，额度不能放宽；摘要不带达人联系方式、不超限 */
function remoteRules(shared: any, normalize: any, closeOnly: any, refused: any) {
  const opened = normalize({ enabled: true, alwaysOn: true, claudeDesk: true, claudeDirect: true, claudeGroups: { ads: true }, production: { enabled: true, perDay: 20 }, autoPublish: { mode: 'approved', perDay: 5, accounts: [{ uid: 'a', name: 'A' }, { uid: 'b', name: 'B' }] }, caps: { creators: { kinds: { comeback: { auto: true, perShop: 3 } } } } })
  const closed = normalize({ enabled: true })
  for (const patch of [
    { alwaysOn: true }, { claudeDesk: true }, { claudeDirect: true }, { claudeGroups: { ads: true } }, { production: { enabled: true } }, { production: { perDay: 200 } },
    { autoPublish: { mode: 'approved' } }, { autoPublish: { mode: 'bogus' } }, { autoPublish: { accounts: [{ uid: 'x', name: 'X' }] } }, { autoPublish: { perDay: 200 } }, { autoPublish: { since: 0 } },
    { caps: { ads: { maxDailySpend: 9 } } }, { caps: { creators: { messagesPerDay: 50, kinds: { comeback: { auto: true, perShop: 20 } } } } },
  ]) {
    const kept = closeOnly(patch, closed)
    assert.deepEqual(kept, {}, JSON.stringify(patch))
    assert.equal(refused(patch, kept), true, '要告诉用户没存')
  }
  assert.equal(refused({}, {}), false)
  assert.deepEqual(closeOnly({ autoPublish: { mode: 'checked', perDay: 3, accounts: [{ uid: 'b' }, { uid: 'x' }] } }, opened), { autoPublish: { accounts: [{ uid: 'b', name: 'B' }], perDay: 3 } }, '只收往紧里改的')
  const off = [{ alwaysOn: false }, { claudeGroups: { ads: false } }, { production: { enabled: false } }, { autoPublish: { mode: 'off' } }, { caps: { creators: { kinds: { comeback: { auto: false } } } } }]
  const stateOf = (settings: any, extra: any = {}) => ({ settings, pending: [], alerts: [], actions: [], chat: [], recentDecided: [], ...extra })
  const queue = off.map((patch, index) => ({ id: `q${index}`, data: { kind: 'saveSettings', patch, decidedAt: 1000 + index } }))
  const after = shared.offlineState({ ...stateOf(opened), at: 1, dailyRanOn: '' }, queue, 2000).settings
  assert.deepEqual([after.alwaysOn, after.claudeGroups.ads, after.production.enabled, after.autoPublish.mode, after.caps.creators.kinds.comeback.auto], [false, false, false, 'off', false], '关都能关')
  assert.deepEqual([after.production.perDay, after.autoPublish.accounts.length, after.caps.creators.kinds.comeback.perShop, after.caps.ads.cooldownDays], [20, 2, 3, 3], '别的不动')
  // 老版本电脑的摘要没有这些设置
  const { caps: _caps, production: _production, autoPublish: _publish, claudeGroups: _groups, ...older } = opened
  assert.equal(shared.offlineState({ ...stateOf(older), at: 1, dailyRanOn: '' }, queue, 2000).settings.caps, undefined)

  // 手机上「要你处理的」：认得的说人话，以后新加的种类不露编码
  assert.match(managerLineText({ key: 'selfDiskStop', values: { left: 3, canClean: 2 } }, words), /硬盘只剩 3 GB/)
  assert.match(managerLineText({ key: 'needSize', links: [{ text: 'A-291', route: '/x' }] }, words), /真实尺寸.*A-291/)
  assert.match(managerLineText({ problem: { key: 'login', count: 2, tool: 'creator_reply' } }, words), /有 2 件没做成/)
  for (const line of [{ key: 'brandNew' }, { problem: { key: 'x', count: 1, tool: 'brand_new' } }]) assert.doesNotMatch(managerLineText(line as any, words), /brand|digest|undefined/i)
  assert.equal(managerLineText('出片先停着', words), '出片先停着')

  const chat = { id: 'c', handle: 'amy', avatar: `https://x/${'a'.repeat(300)}`, them: '地址：12 Nguyen Trai, 0912 345 678', asking: '寄到 0912345678', reply: '好的 0900000000', at: 1 }
  const creators = { at: 1, shops: [{ shopId: 's', samples: [], inbox: [{ conversationId: 'c', lastText: '0912345678', lastAt: 1 }] }] }
  const hidden = shared.buildAiManagerDigest(stateOf(opened, { pending: [{ id: 'p', status: 'pending', chats: [chat] }], creators, claudeWork: [{ id: 'w', at: 1, group: 'store', status: 'done', message: '给 0912345678 回了' }] }), { at: 1, dailyRanOn: '', hide: hideContacts })
  assert.ok(!/345 ?678|Nguyen/.test(JSON.stringify(hidden)), '达人的电话、地址不上云')
  assert.equal(hidden.pending[0].chats[0].reply, chat.reply, '要发出去的回复一字不改')

  const text = '字'.repeat(400)
  const huge = shared.buildAiManagerDigest(stateOf(opened, {
    pending: Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, status: 'pending', title: text, people: Array.from({ length: 40 }, (_x, j) => ({ id: `${j}`, handle: `h${j}`, avatar: chat.avatar })) })),
    production: { rows: Array.from({ length: 300 }, () => ({ name: text })), results: Array.from({ length: 100 }, () => ({ label: text })) },
    autoPublish: { posts: Array.from({ length: 30 }, () => ({ title: text })) },
    insights: { products: Array.from({ length: 300 }, () => ({ name: text })) },
  }), { at: 1, dailyRanOn: '' })
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) < 256 * 1024, '新字段再多也不超过单条上限')
  assert.ok(huge.pending.length >= 10, '要你批的最后才砍')
}

async function main() {
  const { createCloudApp } = await import('../services/cloud/src/app')
  const { createCloudClient } = await import('../src/shared/cloud/client')
  const sync = await import('../src/main/modules/cloud-sync/service')
  const { SYNC_COLLECTIONS } = await import('../src/shared/cloud/sync')
  const shared = await import('../src/shared/cloud/aiManagerSync')
  const { closeOnlyRemote, normalizeAiManagerSettings, remoteRefused } = await import('../src/shared/aiManager')

  // ---- 共享逻辑：闹钟什么时候响（越南时间，时区偏移 -420）
  const vn = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) - 7 * HOUR
  const alarmDigest = (extra: Record<string, unknown> = {}) => ({
    settings: normalizeAiManagerSettings({ enabled: true, offlineAlarm: true, hour: 9 }),
    dailyRanOn: '2026-12-02',
    alarm: { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc', secret: '', dailyHour: 9, tzOffsetMinutes: -420 },
    ...extra,
  }) as any
  assert.equal(shared.alarmDue({ now: vn(2026, 12, 3, 9, 30), digest: alarmDigest(), desktopSeenAt: 0 }), null, '9 点后 1 小时内不响')
  assert.deepEqual(shared.alarmDue({ now: vn(2026, 12, 3, 10, 5), digest: alarmDigest(), desktopSeenAt: 0 }), { day: '2026-12-03' })
  assert.equal(shared.alarmDue({ now: vn(2026, 12, 3, 10, 5), digest: alarmDigest({ dailyRanOn: '2026-12-03' }), desktopSeenAt: 0 }), null, '今天看过店不响')
  assert.equal(shared.alarmDue({ now: vn(2026, 12, 3, 10, 5), digest: alarmDigest(), desktopSeenAt: vn(2026, 12, 3, 10, 0) }), null, '电脑在线不响')
  assert.equal(shared.alarmDue({ now: vn(2026, 12, 3, 10, 5), digest: alarmDigest(), desktopSeenAt: 0, lastSentDay: '2026-12-03' }), null, '一天一次')
  assert.equal(shared.alarmDue({ now: vn(2026, 12, 3, 10, 5), digest: alarmDigest({ settings: normalizeAiManagerSettings({ enabled: true, offlineAlarm: false }) }), desktopSeenAt: 0 }), null, '没打开不响')

  assert.deepEqual(shared.alarmDue({ now: vn(2026, 12, 3, 23, 59), digest: alarmDigest({ settings: normalizeAiManagerSettings({ enabled: true, offlineAlarm: true, hour: 23 }), alarm: { webhookUrl: 'x', secret: '', dailyHour: 23, tzOffsetMinutes: -420 } }), desktopSeenAt: 0 }), { day: '2026-12-03' }, '23 点的计划也能在当天提醒')

  // 摘要太大：按 UTF-8 字节裁到上限以内，且一定会结束（中文对话、做过的事很多）
  const big = '很长的中文内容'.repeat(400)
  const hugeState = {
    settings: normalizeAiManagerSettings({ enabled: true }), stats: {}, latestRun: null, runsToday: [], pending: [], recentDecided: [],
    actions: Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, title: big, reason: big })), running: false,
    alerts: [], checksToday: [], paused: {}, latestReview: null, lessons: [], chat: [{ id: 'c', role: 'manager', text: big, at: 0 }], asking: false,
  } as any
  const trimmed = shared.buildAiManagerDigest(hugeState, { at: 1, dailyRanOn: '' })
  assert.ok(new TextEncoder().encode(JSON.stringify(trimmed)).length <= 200 * 1024, '按字节算不超过 200KB')

  // 全部同意：只标出点的时候看到的那几条
  const allState = { ...hugeState, actions: [], chat: [], pending: [{ id: 'x1', status: 'pending' }, { id: 'x2', status: 'pending' }], at: 1, dailyRanOn: '' } as any
  const marked = shared.offlineState(allState, [{ id: 'q', data: { kind: 'approveAll', targets: ['x1'], decidedAt: Date.now() } }] as any, Date.now())
  assert.equal(marked.pending.find((item) => item.id === 'x1')!.queued, 'approve')
  assert.equal(marked.pending.find((item) => item.id === 'x2')!.queued, undefined)

  // ---- 真实云端 + 账号
  let now = vn(2026, 12, 3, 8, 0)
  const sentToFeishu: Array<{ url: string; body: any }> = []
  const fetchImpl = (async (url: string, init: any) => {
    sentToFeishu.push({ url, body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ code: 0 }), { status: 200 })
  }) as typeof fetch
  const keyPath = join(root, 'ent.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const cloudDir = join(root, 'cloud')
  const app = createCloudApp({ dataDir: cloudDir, dbPath: join(cloudDir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true }, { fetchImpl })
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  try {
    let desktopToken = ''
    const desktop = createCloudClient({ getBaseUrl: () => base, getToken: () => desktopToken })
    await desktop.register({ account: 'aim@example.com', password: 'password-123' })
    desktopToken = (await desktop.login({ account: 'aim@example.com', password: 'password-123', client: 'desktop', machineId: 'pc' })).sessionToken
    const plans = await desktop.listPlans()
    const order = await desktop.createOrder({ planCode: plans.plans[0].code, channel: 'mock' })
    await desktop.mockPay(order.order.orderNo)
    const me = await desktop.me()
    let phoneToken = ''
    const phone = createCloudClient({ getBaseUrl: () => base, getToken: () => phoneToken })
    phoneToken = (await phone.login({ account: 'aim@example.com', password: 'password-123', client: 'mobile', machineId: 'phone' })).sessionToken

    // ---- 电脑端：假的店长（记录执行了什么）
    const applied: any[] = []
    let settings = normalizeAiManagerSettings({ enabled: true, hour: 9 })
    const managerState = () => ({
      settings,
      stats: { month: '2026-12', adGmv: 100, adCost: 25, roi: 4, adSource: 'campaign', dataThrough: '2026-12-02', currency: 'VND', recent: null, adIssue: null, monthElapsed: 0.1, tasksThisMonth: 1, autoToday: { variants: 0, publish_drafts: 0, ads_stop_loss: 0, ads_scale_up: 0 } },
      latestRun: { id: 'r', brief: { summary: '今天先稳住', highlights: [], by: 'claude' } }, runsToday: [],
      pending: [
        { id: 'p1', runId: 'r', key: 'k1', tool: 'ads_stop_loss', area: 'ads', title: '降低日预算「袖套」', reason: 'ROI 1.1', waitReason: 'needs_approval', undoable: true, claude: { verdict: 'hold', why: '昨天刚换过图，再看一天' }, status: applied.some((d) => d.target === 'p1') ? 'done' : 'pending', createdAt: now, expiresAt: now + 40 * HOUR },
        { id: 'p2', runId: 'r', key: 'k2', tool: 'variants', area: 'content', title: '补素材「枕套」', reason: '素材不够', waitReason: 'suggest_mode', undoable: false, status: 'pending', createdAt: now, expiresAt: now + 40 * HOUR },
      ],
      recentDecided: [], actions: [], running: false,
      alerts: [{ id: 'a1', key: 'x', at: now, kind: 'ads_loss', level: 'critical', title: '袖套在亏钱', detail: 'ROI 1.1' }],
      checksToday: [], paused: {}, latestReview: null, lessons: [], chat: [], asking: false,
    }) as any
    sync.setCloudSyncSessionSource(() => ({ client: desktop, userId: me.user.id, canWrite: true }))
    sync.setCloudSyncGmvSource(async () => null)
    sync.setCloudSyncBusinessSources({})
    sync.setCloudSyncAiManagerSource(async () => ({
      state: async () => managerState(),
      dailyRanOn: async () => '2026-12-02',
      apply: async (decision) => {
        if (decision.target === 'boom') throw new Error('执行失败了')
        applied.push(decision)
        if (decision.kind === 'saveSettings') settings = normalizeAiManagerSettings({ ...settings, ...decision.patch })
      },
      alarm: async () => (settings.offlineAlarm ? { webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/abc', secret: 's3', dailyHour: 9, tzOffsetMinutes: -420 } : undefined),
    }))

    // 1. 电脑上传摘要
    let result = await sync.runCloudSync()
    assert.equal(result.lastError, '', result.lastError)
    const digestChange = (await phone.sync.pull(0, [SYNC_COLLECTIONS.aiManagerDigest])).changes[0]!
    const digest = digestChange.data as any
    assert.equal(digest.pending.length, 2)
    assert.deepEqual(digest.pending[0].claude, { verdict: 'hold', why: '昨天刚换过图，再看一天' }, 'Claude 的意见跟着摘要上云')
    assert.equal(digest.latestRun.brief.by, 'claude')
    assert.equal(digest.dailyRanOn, '2026-12-02')
    assert.equal(digest.alarm, undefined, '没打开闹钟不带飞书地址')
    assert.equal('running' in digest, false)
    result = await sync.runCloudSync()
    assert.equal((await phone.sync.pull(digestChange.seq, [SYNC_COLLECTIONS.aiManagerDigest])).changes.length, 0, '没变化不重复上传')

    // 2. 网页：电脑离线时用摘要拼状态，排队的操作显示出来
    const t0 = Date.now()
    const decisions = [
      { id: 'd1', data: { kind: 'approve', target: 'p1', decidedAt: t0 - 3000 } },
      { id: 'd2', data: { kind: 'saveSettings', patch: { mode: 'auto', claudeDesk: true }, decidedAt: t0 - 2000 } },
      { id: 'd3', data: { kind: 'acknowledgeAlert', target: 'a1', decidedAt: t0 - 1000 } },
      { id: 'd4', data: { kind: 'skip', target: 'boom', decidedAt: t0 - 500 } },
      { id: 'd5', data: { kind: 'approve', target: 'p2', decidedAt: t0 - 49 * HOUR } },
    ] as any[]
    const offline = shared.offlineState(digest, decisions, t0)
    assert.equal(offline.offline.queued, 4, '超过 48 小时的不算')
    assert.equal(offline.offline.since, digest.at)
    assert.equal(offline.settings.mode, 'auto', '排队的设置先显示出来')
    assert.equal(digest.settings.claudeDesk, false)
    remoteRules(shared, normalizeAiManagerSettings, closeOnlyRemote, remoteRefused)
    assert.equal(offline.settings.claudeDesk, false, '网页上打不开 Claude 值班，排队时也不显示已打开')
    assert.equal(offline.pending.find((item) => item.id === 'p1')!.claude?.verdict, 'hold')
    // 老版本电脑上报的摘要没有 claude / claudeDesk：照样能拼出状态
    const { claudeDesk: _desk, ...oldSettings } = digest.settings
    const old = shared.offlineState({ ...digest, settings: oldSettings, pending: digest.pending.map(({ claude: _claude, ...item }: any) => item) }, [], t0)
    assert.equal(old.pending[0]!.claude, undefined)
    assert.equal(Boolean(old.settings.claudeDesk), false)
    assert.equal(offline.pending.find((item) => item.id === 'p1')!.queued, 'approve')
    assert.equal(offline.pending.find((item) => item.id === 'p2')!.queued, undefined)
    assert.equal(offline.alerts.length, 0, '排队的「知道了」先隐藏')
    assert.equal(offline.running, false)

    // 3. 网页把决定写进云端，电脑同步时按顺序执行并写回
    await phone.sync.push(decisions.map((item) => ({ collection: SYNC_COLLECTIONS.aiManagerDecisions, id: item.id, updatedAt: Date.now(), deleted: false, data: item.data })))
    result = await sync.runCloudSync()
    assert.equal(result.lastError, '', result.lastError)
    assert.deepEqual(applied.map((item) => `${item.kind}:${item.target || ''}`), ['approve:p1', 'saveSettings:', 'acknowledgeAlert:a1'], '按排队先后执行，过期的不执行')
    const back = (await phone.sync.pull(0, [SYNC_COLLECTIONS.aiManagerDecisions])).changes
    const resultOf = (id: string) => (back.filter((item) => item.id === id).pop()!.data as any)
    assert.equal(resultOf('d1').result, 'done')
    assert.equal(resultOf('d4').result, 'failed')
    assert.match(resultOf('d4').error, /执行失败了/)
    assert.equal(resultOf('d5').result, 'expired')
    // 执行后的状态同一轮就传上去了
    const after = (await phone.sync.pull(0, [SYNC_COLLECTIONS.aiManagerDigest])).changes.pop()!.data as any
    assert.equal(after.settings.mode, 'auto')
    assert.equal(after.pending.find((item: any) => item.id === 'p1').status, 'done')
    // 已有结果的不再执行
    applied.length = 0
    await sync.runCloudSync()
    assert.equal(applied.length, 0)

    // 4. 云端闹钟：打开后摘要带上飞书地址；电脑不在线、过了 10 点就推一次
    settings = normalizeAiManagerSettings({ ...settings, offlineAlarm: true })
    await sync.runCloudSync()
    const withAlarm = (await phone.sync.pull(0, [SYNC_COLLECTIONS.aiManagerDigest])).changes.pop()!.data as any
    assert.equal(withAlarm.alarm.dailyHour, 9)
    const alarmApp = createCloudApp({ dataDir: cloudDir, dbPath: join(cloudDir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true }, { fetchImpl, now: () => now })
    try {
      // 电脑刚同步过（在线）：不推
      now = Date.now()
      assert.equal(await alarmApp.aiManagerAlarm.check(), 0)
      // 电脑 2 小时没上报、到了第二天 10 点后、那天没看店
      const tomorrow10 = (() => { const { day } = shared.localClock(Date.now(), -420); const [y, m, d] = day.split('-').map(Number); return vn(y!, m!, d! + 1, 10, 30) })()
      now = tomorrow10
      assert.equal(await alarmApp.aiManagerAlarm.check(), 1)
      assert.equal(sentToFeishu.length, 1)
      assert.equal(sentToFeishu[0]!.url, 'https://open.feishu.cn/open-apis/bot/v2/hook/abc')
      assert.match(sentToFeishu[0]!.body.content.text, /电脑好像没开/)
      assert.ok(sentToFeishu[0]!.body.sign, '有密钥就签名')
      now += 20 * 60_000
      assert.equal(await alarmApp.aiManagerAlarm.check(), 0, '一天一次')
      const alarmRecord = (await phone.sync.pull(0, [SYNC_COLLECTIONS.aiManagerAlarm])).changes.pop()!.data as any
      assert.equal(alarmRecord.lastSentDay, shared.localClock(tomorrow10, -420).day)
    } finally {
      alarmApp.db.close()
    }
    // 网页上关掉了提醒（还在排队）：不推；电脑连着电脑代办：不推
    const alarmApp2 = createCloudApp({ dataDir: cloudDir, dbPath: join(cloudDir, 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true }, { fetchImpl, now: () => now })
    try {
      const { day } = shared.localClock(now, -420)
      const [y, m, d] = day.split('-').map(Number)
      now = vn(y!, m!, d! + 1, 10, 30)
      const before = sentToFeishu.length
      await phone.sync.push([{ collection: SYNC_COLLECTIONS.aiManagerDecisions, id: 'off', updatedAt: Date.now(), deleted: false, data: { kind: 'saveSettings', patch: { offlineAlarm: false }, decidedAt: now } }])
      assert.equal(await alarmApp2.aiManagerAlarm.check(), 0, '排队关掉了就不推')
      await phone.sync.push([{ collection: SYNC_COLLECTIONS.aiManagerDecisions, id: 'off', updatedAt: Date.now() + 1, deleted: true, data: null }])
      const { createAiManagerAlarm } = await import('../services/cloud/src/aiManagerAlarm')
      const online = createAiManagerAlarm({ db: alarmApp2.db, sync: alarmApp2.sync, now: () => now, fetchImpl, desktopOnline: () => true })
      assert.equal(await online.check(), 0, '电脑连着代办就不推')
      assert.equal(sentToFeishu.length, before)
      assert.equal(await alarmApp2.aiManagerAlarm.check(), 1, '两样都不成立时照常推')
    } finally {
      alarmApp2.db.close()
    }
    // 不安全的地址一律不发
    const { safeFeishuWebhook } = await import('../services/cloud/src/aiManagerAlarm')
    assert.equal(safeFeishuWebhook('https://evil.example.com/open-apis/bot/v2/hook/abc'), null)
    assert.equal(safeFeishuWebhook('http://open.feishu.cn/open-apis/bot/v2/hook/abc'), null)

    console.log('ai-manager cloud smoke passed')
  } finally {
    await new Promise<void>((resolve) => app.server.close(() => resolve()))
    app.db.close()
    // The clone repo keeps its SQLite file open until the process exits; Windows cannot delete it before then.
    try {
      rmSync(root, { recursive: true, force: true })
    } catch {
      /* temp dir is cleaned up by the OS */
    }
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
