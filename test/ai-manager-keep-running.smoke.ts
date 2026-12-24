import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

const HOUR = 3_600_000

/** 店长不停工：数据没跟上自动补、失败重试放慢、建议每份数据只算一次、同类提醒合并 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-ai-manager-keep-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
    const { setSelfRunTestDependencies } = await import('../src/main/modules/ai-manager/selfRun')
    // 别看这台电脑真的还剩多少硬盘：剩得少会多出一条提醒，和这里要测的无关
    setSelfRunTestDependencies({ freeBytes: async () => 500 * 1024 ** 3 })
    const { mergeReminders, topAdCandidates } = await import('../src/main/modules/ai-manager/candidates')
    const { normalizeAiManagerSettings } = await import('../src/shared/aiManager')
    let now = new Date(2026, 11, 22, 7, 0, 0).getTime()
    let through = '2026-12-20'
    let conn: 'valid' | 'expired' | 'none' = 'valid'
    let failure = ''
    let syncs = 0
    let evals = 0
    let evalFails = false
    let alerts: any[] = []
    setAiManagerTestDependencies({
      now: () => now,
      autopilotProposals: async () => [],
      gmv: () => ({ recommendations: [], campaigns: [] }),
      gmvAlerts: () => alerts,
      adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: through, currency: 'VND', recent: null, adIssue: through < '2026-12-20' ? { kind: 'stale', since: through } : null }),
      adRange: () => ({ gmv: 0, cost: 0, currency: 'VND' }),
      adConnection: () => conn,
      syncAds: async () => { syncs += 1; if (failure) throw new Error(failure); through = '2026-12-21' },
      evaluateAds: async () => { evals += 1; if (evalFails) throw new Error('x') },
      profitRows: () => [], researchPicks: async () => [], publishDrafts: async () => [], reviewPending: async () => 0, publishTasks: async () => [],
    })
    await aiManager.saveSettings({ enabled: true, useAi: false, areas: { creators: false } as any })

    // 失败：每小时再试；连着 3 次后放慢到 3 小时
    failure = 'auth service unavailable'
    for (let i = 0; i < 3; i += 1) { await aiManager.runHourly(now); now += HOUR }
    assert.equal(syncs, 3)
    await aiManager.runHourly(now); now += HOUR
    assert.equal(syncs, 3, '连错 3 次后不再每小时撞'); now += HOUR
    await aiManager.runHourly(now)
    assert.equal(syncs, 4, '隔 3 小时再试')
    assert.equal(evals, 0, '数据不是昨天的不算建议')
    // 恢复：补上数据，算一次建议；同一份数据不重复算、不重复同步
    failure = ''; now += 3 * HOUR; evalFails = true
    await aiManager.runHourly(now)
    assert.equal(through, '2026-12-21'); assert.equal(evals, 1)
    evalFails = false; now += HOUR
    await aiManager.runHourly(now); assert.equal(evals, 2, '算建议失败下一小时再算')
    now += HOUR
    await aiManager.runHourly(now); assert.equal(evals, 2); assert.equal(syncs, 5)
    // 凌晨不补
    now = new Date(2026, 11, 23, 2, 0, 0).getTime()
    await aiManager.runHourly(now); assert.equal(syncs, 5)
    // 真过期了不硬试
    conn = 'expired'; now += 5 * HOUR
    await aiManager.runHourly(now); assert.equal(syncs, 5)

    // 提醒合并：3 个计划一条；没有新计划不再提醒；出现新的替换旧的
    const tired = (name: string, value = '3') => ({ key: `${name}${value}${now}`, kind: 'creative_fatigue', severity: 'warning', campaignName: name, value })
    alerts = [tired('甲'), tired('乙'), tired('丙')]
    now += HOUR
    let fresh = await aiManager.runHourly(now)
    assert.equal(fresh!.length, 1); assert.match(fresh![0]!.title, /3 个投放计划素材疲劳/)
    alerts = [tired('甲', '4'), tired('乙')]; now += HOUR
    assert.equal((await aiManager.runHourly(now))!.length, 0)
    alerts = [tired('甲'), tired('丁')]; now += HOUR
    assert.equal((await aiManager.runHourly(now))!.length, 1)
    alerts = [tired('丙')]; now += HOUR
    assert.equal((await aiManager.runHourly(now))!.length, 0, '今天提醒过的不再重复')
    assert.equal((await aiManager.state()).alerts.filter((item) => item.kind === 'creative_fatigue').length, 1)

    // 待办卡合并、投放建议只留最该做的
    const card = (key: string, extra: any = {}) => ({ key, tool: 'reminder', area: 'ads', title: key, reason: 'r', priority: 1, undoable: false, payload: { type: 'reminder' }, ...extra }) as any
    const merged = mergeReminders([card('autopilot:stop_loss:1'), card('autopilot:stop_loss:2'), card('cost:9')])
    assert.deepEqual(merged.map((item) => item.key), ['autopilot:stop_loss:all', 'cost:9'])
    assert.match(merged[0]!.title, /2 个商品投放在亏钱/)
    const top = topAdCandidates(Array.from({ length: 30 }, (_, i) => card(`g${i}`, { tool: 'ads_stop_loss', weight: i })), normalizeAiManagerSettings({}))
    assert.equal(top.length, 5); assert.equal(top[0]!.key, 'g29')
    // 出素材：耳环走爆款拍法，一天最多自动开 5 条；收件箱压太多先停；其他品类照旧
    const viralCalls: string[] = []
    const swaps: boolean[] = []
    let offline = false
    const oldCalls: string[] = []
    let backlog = 0
    const status = new Map<string, 'running' | 'done' | 'failed'>()
    const want = (productId: string, n: number) => Array.from({ length: n }, (_, i) => ({ id: `${productId}${i}`, kind: 'scale_winner', productId, productName: productId, creativeId: `71${productId === 'ear' ? 1 : 2}${i}`, title: `${productId}${i}`, reason: 'r', action: { type: 'plan', source: 'creative' }, status: 'pending' })) as any
    let wanted = [...want('ear', 7), ...want('bag', 1)]
    setAiManagerTestDependencies({
      autopilotProposals: async () => wanted, reviewPending: async () => backlog,
      isViralProduct: async (id) => id === 'ear', closedGoods: async (id) => (id === 'strap' ? '「手机挂绳」这个品类的出片没打开，没有开工，也没花点数' : ''),
      startViralVariant: async (item, { maySwap }) => { if (item.productId !== 'ear') return null; swaps.push(maySwap); if (offline) throw new Error('参考视频没下载下来：fetch failed'); viralCalls.push(item.creativeId!); status.set(`viral:${item.creativeId}`, 'running'); return { projectId: `viral:${item.creativeId}` } },
      startVariant: async (item) => { oldCalls.push(item.creativeId!); return { runId: 'r', conversationId: 'c' } },
      variantStatus: async () => ({ status: 'running' }),
      cloneStatus: async (id) => ({ status: status.get(id)!, error: '花纹不对', shotReports: [] }), registerClone: async () => undefined,
    })
    now = new Date(2026, 11, 24, 9, 0, 0).getTime()
    await aiManager.saveSettings({ mode: 'suggest', limits: { variants: 20 } as any })
    await aiManager.run('manual')
    assert.equal(viralCalls.length, 0, '只建议时不动手')
    await aiManager.saveSettings({ mode: 'auto' })
    backlog = 10
    await aiManager.run('manual')
    assert.equal(viralCalls.length, 0, '收件箱压着 10 条没看就不出新的'); assert.equal(oldCalls.length, 1)
    backlog = 0; wanted = want('ear', 7)
    await aiManager.run('manual')
    assert.equal(viralCalls.length, 4, '今天已经自动做了 1 件，最多再 4 条')
    // 店长自己做的才能换参考；你点同意的只照那一条，下不下来就是没做成
    assert.deepEqual(swaps, [true, true, true, true])
    offline = true
    const waiting = (await aiManager.state()).pending.find((item) => item.tool === 'variants')!
    const failed = await aiManager.approve(waiting.id)
    assert.equal(swaps.at(-1), false)
    assert.equal(failed.status, 'failed')
    assert.match(failed.error!, /参考视频没下载下来/)
    offline = false
    status.set('viral:7110', 'done'); status.set('viral:7111', 'failed')
    const done = (await aiManager.state()).actions
    assert.match(done.find((item) => item.cloneProjectId === 'viral:7110')!.result!, /审核收件箱/)
    assert.match(done.find((item) => item.cloneProjectId === 'viral:7111')!.result!, /花纹不对/)

    // 手机挂绳、其他商品没打开：店长不走老的 AI 制片人，说明原因、不算失败；Claude 代批也不行；你自己点的照旧
    now += 24 * HOUR; await aiManager.resumeTool('brake:failures:variants'); await aiManager.resumeTool('variants'); oldCalls.length = 0; backlog = 0; wanted = [...want('strap', 4), { ...want('case', 1)[0], creativeId: '7199' }]
    await aiManager.run('manual')
    assert.equal(oldCalls.length, 1, '只有别的品类照旧')
    const strapState = await aiManager.state()
    const strapCard = strapState.pending.find((item) => item.tool === 'variants' && item.title.startsWith('strap'))!
    assert.match(strapCard.waitNote!, /没打开.*没花点数/)
    assert.equal(strapState.actions.some((item) => item.title.startsWith('strap')), false)
    await assert.rejects(aiManager.approve(strapCard.id, {}, true), /没打开.*没花点数/); assert.equal(oldCalls.length, 1)
    await aiManager.approve(strapCard.id); assert.equal(oldCalls.length, 2, '你自己点的照旧')

    // 投放建议：不给「替补没核对款式」的换素材、已排除过的素材、还在赚钱却叫止损的
    const { candidatesFromGmv } = await import('../src/main/modules/ai-manager/candidates')
    const rec = (id: string, extra: any) => ({ id, campaignId: 'c', status: 'pending', kind: 'scale_down', createdAt: now, evidence: { averageRoi: '1.2' }, profitGuard: { complete: true, breakEvenRoi: '1.7', contributionMarginRate: '0.5' }, ...extra }) as any
    const kept = candidatesFromGmv({ now, settings: normalizeAiManagerSettings({}), campaigns: [], recommendations: [
      rec('rotate', { actionType: 'creative', actionPayload: { operation: 'ROTATE' } }), rec('add', { actionType: 'creative', kind: 'scale_up', actionPayload: { operation: 'ADD' } }),
      rec('denied', { actionType: 'creative', actionPayload: { operation: 'REMOVE' }, reason: 'Creative is on the campaign exclusion list.' }),
      rec('winning', { actionType: 'budget', evidence: { averageRoi: '4.6' } }), rec('losing', { actionType: 'budget' }), rec('waste', { actionType: 'creative', actionPayload: { operation: 'REMOVE' } }),
    ] }).candidates.map((item) => item.key)
    assert.deepEqual(kept, ['gmv:losing', 'gmv:waste'])
    console.log('ai-manager-keep-running smoke passed')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
void main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
