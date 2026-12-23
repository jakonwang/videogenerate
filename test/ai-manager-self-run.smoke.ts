/** 长期自己跑：错过发布、断网、掉登录、硬盘快满怎么说；体检文件不带密钥；看到一半关了软件怎么收尾 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MIN = 60_000
const HOUR = 60 * MIN
const GB = 1024 ** 3

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'klip-self-'))
  process.env.VIDEOGENERATE_DATA_DIR = dir
  process.env.VIDEOGENERATE_USER_DATA_DIR = dir
  await mkdir(join(dir, 'db'), { recursive: true })
  const { selfRun, setSelfRunTestDependencies, needsForDigest, needsForAlerts, folderUsage } = await import('../src/main/modules/ai-manager/selfRun')
  const { dailyDigest } = await import('../src/main/modules/ai-manager/review')
  const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')
  try {
    let now = new Date(2026, 11, 23, 9, 0).getTime()
    let online = true
    let free = 40 * GB
    let due = [{ title: 'A-1', at: now + 30 * MIN }, { title: 'A-2', at: now + 5 * HOUR }]
    let notes: any = { restarts: [], hang: null, gaveUp: null }
    let scans = 0
    const deps = {
      now: () => now, online: async () => online, notes: async () => notes, opensAtLogin: async () => true, due: async () => due, freeBytes: async () => free,
      storage: async () => { scans += 1; return { usage: [{ name: '图生视频', bytes: 32 * GB }], canClean: [{ name: '缓存', bytes: 2 * GB }] } },
      adLogin: async () => ({ state: 'connected', lastOkAt: now }), dir: () => join(dir, 'claude-desk'),
    }
    setSelfRunTestDependencies(deps)
    const stats: any = { dataThrough: '2026-12-22', adIssue: null }
    const keys = async (input: any = { stats }) => (await selfRun.needs(input)).map((item) => item.key)
    await selfRun.start()
    assert.deepEqual(await keys(), [], '一切正常就不说话')

    // 短短重启一下不算；关了 2 小时：中间那条算错过，之后的不算
    now += 10 * MIN; await selfRun.beat()
    assert.deepEqual(await keys(), [])
    now += 2 * HOUR
    due = [{ title: 'A-1', at: now + HOUR }, { title: 'A-2', at: now + 3 * HOUR }]
    await selfRun.start()
    const missed = (await selfRun.needs({ stats } as any))[0]!
    assert.equal(missed.key, 'selfMissed'); assert.equal(missed.values.count, 1)

    // 断网要满 10 分钟才说，连上自己消失
    online = false; now += 5 * MIN; await selfRun.beat()
    assert.ok(!(await keys()).includes('selfOffline'))
    now += 11 * MIN; await selfRun.beat()
    assert.ok((await keys()).includes('selfOffline'))
    online = true; now += MIN; await selfRun.beat()
    assert.ok(!(await keys()).includes('selfOffline'))

    // 几家店掉登录合成一条；硬盘两档；授权在刹车里说过的不重复
    const creators: any = { shops: [{ shopName: '一店', sync: { state: 'expired' } }, { shopName: '二店', sync: { state: 'expired' } }, { shopName: '三店', sync: { state: 'ok' } }] }
    free = 10 * GB
    assert.deepEqual(await keys({ stats, creators }), ['selfLogin', 'selfDiskLow', 'selfMissed'])
    free = 3 * GB
    const needs = await selfRun.needs({ stats: { ...stats, adIssue: { kind: 'auth_expired', since: '2026-12-20' } }, creators } as any)
    assert.deepEqual(needs.map((item) => item.key), ['selfAuth', 'selfLogin', 'selfDiskStop', 'selfMissed'])
    assert.equal(needs[1]!.values.shops, '一店、二店')
    const brakes = [{ key: 'ads_auth', scope: 'ads' as const, reason: '授权过期' }, { key: 'profit_down', scope: 'all' as const, reason: '利润连跌', needsUser: true }]
    const merged = needsForDigest(needs, brakes)
    assert.deepEqual(merged.brakes.map((item) => item.key), ['profit_down'])
    assert.equal(merged.diskStopped, true)
    const digest = dailyDigest({ today: '2026-12-23', now, actions: [], dailyProfit: [], currency: '', brakes: merged.brakes, needs: merged.needs, pending: Array.from({ length: 6 }, (_, n) => ({ title: `事 ${n}`, status: 'pending' as const })) })
    assert.equal(digest.todo.length, 7, '要你处理的一件都不能藏进「还有几条」')
    assert.deepEqual(digest.todo.slice(0, 4).map((line: any) => line.key), needs.map((item) => item.key))
    const alerts = needsForAlerts(needs, now)
    assert.deepEqual(alerts.map((item) => item.key), ['selfLogin:2026-12-23', 'selfDiskStop:2026-12-23', 'selfMissed:2026-12-23'], '一天一次，授权的巡检里已经有')

    // 看门程序停手：打开后说一天；卡死和意外退出分得清
    notes = { restarts: [now - 2 * HOUR, now - 12_000], hang: { at: now - 25_000 }, gaveUp: { at: now - MIN, why: 'hang' } }
    await selfRun.start()
    assert.ok((await keys()).includes('selfGaveUp'))

    // 体检：没有链接、密钥、账号；一天只数一次文件；关了 Claude 值班就不写
    const settings = normalizeAiManagerSettings({ enabled: true, claudeDesk: true, alwaysOn: true })
    const state: any = { settings, stats, creators, brakes: [], autoPublish: { posts: [{ status: 'scheduled' }, { status: 'blocked' }] } }
    const secret = 'sk-AbCdEf0123456789AbCdEf0123456789'
    const actions: any = [1, 2].map((n) => ({ id: `${n}`, at: now - HOUR, tool: 'creator_samples', title: '批 @lien.oi 的样品', reason: '', by: 'auto', status: 'failed', result: `请求 https://x.test/a?token=${secret} 被拒 ${secret} a@b.com 单号 5791234567890123 电话 +84 912 345 678、0912-345-678、84912345678，时间 2026-12-23 19:56 20261223195600` }))
    assert.equal(await selfRun.writeHealth({ ...state, settings: { ...settings, claudeDesk: false } }, { actions }), false)
    now += 20 * MIN
    await selfRun.writeHealth(state, { actions, adSync: { at: now, status: 'failed', error: `bearer ${secret}`, fails: 4 } })
    await selfRun.writeHealth(state, { actions })
    assert.equal(scans, 1)
    const text = await readFile(join(dir, 'claude-desk', 'health.json'), 'utf8')
    for (const word of [secret, 'https://', 'a@b.com', 'lien.oi', '5791234567890123', '345 678', '345-678', '84912345678']) assert.ok(!text.includes(word), word)
    for (const word of ['2026-12-23 19:56', '20261223195600']) assert.ok(text.includes(word), word)
    const health = JSON.parse(text)
    assert.equal(health.level, 'bad'); assert.equal(health.data.ads.daysBehind, 0); assert.equal(health.disk.canCleanGb, 2)
    assert.equal(health.failedLast24h[0].count, 2); assert.deepEqual(health.posts, { waitingToSend: 1, blocked: 1, failed: 0 })
    assert.deepEqual(health.app.restartsLast7Days.map((item: any) => item.why), ['意外退出', '卡死'])

    await mkdir(join(dir, 'x', 'plugin-live-photo', 'a'), { recursive: true }); await mkdir(join(dir, 'x', 'whatever'), { recursive: true })
    await writeFile(join(dir, 'x', 'plugin-live-photo', 'a', '1.bin'), 'x'.repeat(30)); await writeFile(join(dir, 'x', 'whatever', '1.bin'), 'x'.repeat(10))
    assert.deepEqual(await folderUsage(join(dir, 'x')), [{ name: '图生视频', bytes: 30 }, { name: '其他', bytes: 10 }])

    // 软件关在半路上：店长的记录怎么收尾
    const cut = { at: now - HOUR, reason: '', by: 'auto', status: 'running' }
    const today = '2026-12-23'
    await writeFile(join(dir, 'db', 'ai-manager.json'), JSON.stringify({
      schemaVersion: 1, migrated: true, settings: { enabled: true, hour: 9 },
      runs: [{ id: 'r1', day: today, trigger: 'daily', startedAt: now - HOUR, status: 'running', usedAi: false, counts: { done: 0, pending: 0, blocked: 0 } }],
      proposals: [{ id: 'p1', runId: 'r1', key: 'x:1', tool: 'ads_scale_up', area: 'ads', title: '加预算', reason: '', status: 'running', createdAt: now - HOUR, expiresAt: now + 24 * HOUR, payload: { type: 'gmv', recommendationId: '1' } }],
      actions: [{ ...cut, id: 'a1', key: 'creator:auto:1', tool: 'creator_samples', title: '批样品' }, { ...cut, id: 'a2', key: 'reply:1', tool: 'creator_reply', title: '回消息' }, { ...cut, id: 'a3', key: 'clone:1', tool: 'variants', title: '出片', cloneProjectId: 'viral:1' }],
    }))
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service') as any
    setAiManagerTestDependencies({ now: () => now })
    await aiManager.expire()
    const saved = JSON.parse(await readFile(join(dir, 'db', 'ai-manager.json'), 'utf8'))
    const statusOf = Object.fromEntries(saved.actions.map((item: any) => [item.id, item.status]))
    assert.deepEqual(statusOf, { a1: 'failed', a2: 'done', a3: 'running' })
    assert.match(saved.actions.find((item: any) => item.id === 'a1').result, /不确定做成没有/)
    assert.deepEqual(saved.skipped.map((item: any) => item.key), ['creator:auto:1'], '不确定的一天内不自动重做')
    assert.equal(saved.proposals[0].status, 'failed')
    assert.equal(saved.runs[0].status, 'failed')
    // 今天那次看到一半断了：补看一次，再断就不补
    let runs = 0
    const original = aiManager.run
    aiManager.run = async () => { runs += 1; return null }
    await aiManager.runDaily(now)
    assert.equal(runs, 1)
    aiManager.run = original
  } finally {
    selfRun.stop()
    await rm(dir, { recursive: true, force: true })
  }
  console.log('ai-manager-self-run smoke passed')
}
main().catch((error) => { console.error(error); process.exit(1) })
