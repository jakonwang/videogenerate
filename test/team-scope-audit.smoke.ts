/**
 * 子账号过滤的漏洞复查：每条都用处理函数真实的返回形状（能直接跑真函数的就跑真函数）。
 * 甲店 shop-a 是他的，乙店 shop-b 不是。每条单独记，一次看全哪些没过。不连外网。
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TeamAccess, TeamRelayActor } from '../src/shared/cloud/team'

const root = mkdtempSync(join(tmpdir(), 'vg-team-audit-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'desktop')
for (const name of ['', 'db', 'cache']) mkdirSync(join(root, 'desktop', name), { recursive: true })

const features = { research: 'edit', create: 'edit', publish: 'edit', products: 'edit', ads: 'edit', creators: 'edit', business: 'edit' } as const
const who = (memberId: string, shops: string[] | null, switches: string[] = ['seeProfit']) => ({ memberId, name: memberId, shops: shops && shops.map((key) => ({ key, name: key })), switches, features }) as unknown as TeamRelayActor
const A = who('m-a', ['shop-a']), AC = who('m-ac', ['shop-a', 'shop-c']), FULL = who('m-full', null), POOR = who('m-poor', null, [])
const access = (actor: TeamRelayActor, extra: Partial<TeamAccess> = {}) => ({ ...actor, ownerId: 'o', roleId: 'r', roleName: 'r', manageMembers: false, dailyPoints: null, ...extra }) as TeamAccess
const EVERY = ['publishOut', 'contactCreators', 'editAds', 'editShopProducts', 'seeProfit', 'spendPoints', 'approve', 'exportDelete']
const has = (value: unknown, word: string | number | RegExp) => (word instanceof RegExp ? word.test(JSON.stringify(value) ?? '') : (JSON.stringify(value) ?? '').includes(String(word)))

const failed: string[] = []
async function check(name: string, run: () => unknown) {
  try { await run(); console.log(`✓ ${name}`) } catch (error) {
    failed.push(name)
    console.log(`✗ ${name}：${String((error as Error)?.message).split('\n').slice(0, 6).join(' ')}`)
  }
}

async function main() {
  await import('./seller-inventory.seed')
  const { creatorHubRepo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { creatorHubService } = await import('../src/main/modules/tiktok-creator-hub/service')
  const { sellerInventoryService } = await import('../src/main/modules/seller-inventory/service')
  const { sellerInventoryRepo } = await import('../src/main/modules/seller-inventory/repo')
  const { storeProductsRepo } = await import('../src/main/modules/store-products/repo')
  const { storeProductsService } = await import('../src/main/modules/store-products/service')
  const { creatokPublisherRepo } = await import('../src/main/modules/tiktok-publisher/repo')
  const { creatokPublisherService } = await import('../src/main/modules/tiktok-publisher/service')
  const { shiftDate, zonedDate } = await import('../src/shared/sellerInventory')
  const { runScoped, setTeamScopeDepsForTest, TEAM_SCOPE_METHODS } = await import('../src/main/modules/cloud-sync/teamScope')
  const { canPath } = await import('../src/main/modules/cloud-sync/teamScopeData')
  const { SHOP_SCOPED, PROFIT_STRIPPED } = await import('../src/shared/cloud/teamScope')
  const { checkRelay, checkSync, relayRule } = await import('../src/shared/cloud/teamRules')
  const now = Date.now()
  creatorHubRepo.saveShop({ id: 'shop-c', name: '丙店', region: 'VN', shopId: '333', timezone: 'Asia/Ho_Chi_Minh', loginState: 'valid', createdAt: now, updatedAt: now } as any)
  const productShop: Record<string, string> = { 'p-a1': 'shop-a', 'p-b1': 'shop-b' }
  const drafts: any[] = [
    { id: 'd-a', title: '甲', publishes: [{ shopKey: 'shop-a', shopName: '甲店' }], skus: [] },
    { id: 'd-b', title: '乙店的草稿', publishes: [{ shopKey: 'shop-b', shopName: '乙店' }], skus: [{ price: 5555 }] },
    { id: 'd-none', title: '别人的草稿', publishes: [], skus: [] },
  ]
  let owners: Record<string, string> = {}
  setTeamScopeDepsForTest({
    adStoreOf: async (key) => ({ 'shop-a': '111', 'shop-b': '222', 'shop-c': '333' })[key] || '',
    adBindings: async () => [],
    campaigns: async () => [{ id: 'camp-a', storeId: '111', bindingId: 'b', name: '甲系列' }, { id: 'camp-b', storeId: '222', bindingId: 'b', name: '乙系列' }] as any,
    publishTasks: async () => await creatokPublisherRepo.list() as any,
    productShops: async (ids) => new Map(ids.filter((id) => productShop[id]).map((id) => [id, [productShop[id]!]])),
    listingDraft: async (id) => drafts.find((item) => item.id === id),
    uploadRoot: async () => root,
    readOwners: async () => owners,
    writeOwners: async (next) => { owners = { ...next } },
  })
  let calls: any[][] = []
  const run = (actor: TeamRelayActor | null, ns: string, method: string, args: any[], real: any) => {
    calls = []
    return runScoped(actor, ns, method, args, async (...input: any[]) => { calls.push(input); return typeof real === 'function' ? await real(...input) : real })
  }

  /* ================================================================ 1. 发布任务只能改这些字段 */
  const TP = 'tiktokPublisher', video = join(root, 'v.mp4')
  writeFileSync(video, 'x')
  const base = { sourceVideoPath: video, posterPath: video, operationId: 'o', idempotencyKey: 'k', createdAt: 1, updatedAt: 1 }
  const reset = () => creatokPublisherRepo.upsertMany([{ ...base, id: 't-a', productId: 'p-a1', state: 'draft', videoTitle: '甲草稿' }, { ...base, id: 't-b', productId: 'p-b1', state: 'scheduled', connectionUid: 'u-b', remoteJobId: 'job-b', videoTitle: '乙店的' }] as any)
  const service = (method: string) => (...args: any[]) => (creatokPublisherService as any)[method](...args)
  const bad = { id: 't-b', state: 'published', remoteJobId: 'fake', operationId: 'x', idempotencyKey: 'x', tiktokVideoId: '1', variant: { status: 'ready' }, localize: { status: 'ready' }, matrixBatchId: 'm', matrixSourceId: 't-b', geelarkShareLink: 'x', assetId: 'x', createdAt: 9 }
  for (const actor of [A, FULL]) {
    await check(`1 改草稿不能带编号、状态（${actor.memberId}）`, async () => {
      await reset()
      await run(actor, TP, 'updateTask', ['t-a', { ...bad, videoTitle: '新标题', tags: undefined }], service('updateTask'))
      assert.deepEqual(calls[0], ['t-a', { videoTitle: '新标题', tags: undefined }])
      const saved = new Map((await creatokPublisherRepo.list()).map((task: any) => [task.id, task]))
      assert.deepEqual([saved.get('t-b').videoTitle, saved.get('t-b').state, saved.get('t-a').videoTitle, saved.get('t-a').state], ['乙店的', 'scheduled', '新标题', 'draft'])
    })
    await check(`1 新建草稿的默认值不能带编号、状态（${actor.memberId}）`, async () => {
      await reset()
      const [created]: any[] = await run(actor, TP, 'createDraftsFromPaths', [{ paths: [video], defaults: { ...bad, videoTitle: '新的' } }], service('createDraftsFromPaths'))
      assert.deepEqual(calls[0], [{ paths: [video], defaults: { videoTitle: '新的' } }])
      assert.ok(created.id !== 't-b' && created.state === 'draft' && !created.remoteJobId)
      await run(actor, TP, 'createDrafts', [{ items: [{ taskId: '1', shotId: '2' }], defaults: { ...bad, sourceRef: 'x' } }], [])
      assert.deepEqual(calls[0], [{ items: [{ taskId: '1', shotId: '2' }], defaults: { sourceRef: 'x' } }])
    })
    await check(`1 图文草稿同样（${actor.memberId}）`, async () => {
      await reset()
      const { id: _id, ...rest } = bad
      await run(actor, TP, 'savePhotoPost', [{ id: 't-a', ...rest, photoPaths: [], videoTitle: '图文' }], {})
      assert.deepEqual(calls[0], [{ id: 't-a', photoPaths: [], videoTitle: '图文' }])
    })
  }
  await check('1 电脑端自己也把编号固定住', async () => {
    await reset()
    await creatokPublisherService.updateTask('t-a', { id: 't-b', videoTitle: 'x' } as any)
    assert.equal((await creatokPublisherRepo.get('t-b'))?.videoTitle, '乙店的')
    const [created] = await creatokPublisherService.createDraftsFromPaths({ paths: [video], defaults: { id: 't-b' } as any })
    assert.notEqual(created!.id, 't-b')
  })

  /* ================================================================ 2 / 10. GMV MAX */
  const GM = 'tiktokGmvMax'
  const guard: any = { complete: true, contributionMarginRate: '0.38', breakEvenRoi: '2.63', effectiveRoiFloor: '3.0245', productCount: 1, coveredProductCount: 1, productCoveragePercent: 100, variantCount: 0, coveredVariantCount: 0, reason: '' }
  const { evaluateGmvMaxCreativeGuard } = await import('../src/main/modules/tiktok-gmv-max/guards')
  const { defaultGmvMaxPolicy } = await import('../src/main/modules/tiktok-gmv-max/optimizer')
  const dayOf = (n: number) => new Date(now - n * 86_400_000).toISOString().slice(0, 10)
  const policy = { ...defaultGmvMaxPolicy('camp-a'), profitSafetyMarginPercent: 15 }
  const recs: any[] = [evaluateGmvMaxCreativeGuard({ campaign: { id: 'camp-a', bindingId: 'b', campaignType: 'PRODUCT', budget: '50', roasBid: '2.2', storeId: '111' } as any, policy, profitGuard: guard, metrics: [2, 1].map((n) => ({ id: `m${n}`, campaignId: 'camp-a', creativeId: 'v1', itemGroupId: 'p1', statDate: dayOf(n), cost: '100', orders: '3', grossRevenue: '100', status: 'DELIVERING' })) as any, listEntries: [] } as any)].flat().filter(Boolean)
  const learning = { id: 'l', campaignId: 'camp-a', stage: 'growth', score: 88, winningCreativeCount: 3, profitFloor: '3.0245', signals: ['roi_below_profit_floor', 'roi_above_scale_threshold', 'cost_data_incomplete', 'winning_creative_found', 'order_sample_small'], recommendedFocus: 'validate_profit' }
  const insight = { id: 'i', campaignId: 'camp-a', creativeId: 'v1', state: 'winner', score: 97, recentRoi: '3.1', signals: ['profit_winner', 'below_profit_floor', 'ctr_decay'] }
  await check('2 真实算法生成的建议里没有保护线', async () => {
    assert.ok(recs.length && has(recs, '3.0245'), `要真的带保护线：${JSON.stringify(recs).slice(0, 200)}`)
    const spec = TEAM_SCOPE_METHODS[GM]!
    for (const method of Object.keys(spec).filter((name) => spec[name]!.profit && !/getAlerts|undoV2Change|getV2Workspace/.test(name))) {
      const value = await run(POOR, GM, method, [{ campaignId: 'camp-a' }], { items: recs, total: recs.length, recommendations: recs, recommendation: recs[0], actions: recs, policy, policies: [policy], evidence: recs[0].evidence, summary: {} })
      assert.ok(!has(value, /3\.02|2\.63/), `${method} 漏出 ${JSON.stringify(value).slice(0, 400)}`)
      assert.ok(!has(value, 'profitSafetyMarginPercent'), `${method} 漏出安全边际`)
    }
  })
  await check('2 从保本线推出来的目标回报：不能改广告的不给，要批准的留着', async () => {
    const { suggestionFromDiagnosis } = await import('../src/main/modules/tiktok-gmv-max/diagnosisSuggestion')
    const { buildGmvMaxRoiUnlockExperiment } = await import('../src/main/modules/tiktok-gmv-max/experimentEngine')
    const campaign = { id: 'camp-a', bindingId: 'b', budget: '50', roasBid: '2.2', operationStatus: 'ENABLE' } as any
    const up = (action: any, code: any) => suggestionFromDiagnosis({ campaign, policy, startDate: 'a', endDate: 'b', now, diagnosis: { code, action, window: { days: 7, orders: 9, avgUtilization: 0.1 }, lines: { breakEvenRoi: 2.63, actualRoi7d: 2 }, params: {} } as any })!
    const roi = up({ kind: 'raise_roi', to: 4.7 }, 'losing'), budget = up({ kind: 'raise_budget', to: 60 }, 'scale')
    const experiment = buildGmvMaxRoiUnlockExperiment({ sopInstanceId: 's', campaignId: 'camp-a', currentTargetRoi: 4.8, profitFloor: 4.7 })!
    const manual = { ...roi, id: 'hand', proposedRoasBid: '6.10', actionPayload: { budget: '50', roasBid: '6.10', source: 'manual' } }
    const task = { id: 'task', title: 'Approve ROI unlock experiment', description: 'Target ROI 4.8 to 4.7. The system will observe 3 complete delivery days.' }
    const action = { source: 'recommendation', currentValue: '2.2', targetValue: roi.proposedRoasBid }
    const seen = { items: [roi, budget, manual], recommendations: [{ ...roi, evidence: { ...roi.evidence, recommendedRoasBid: roi.proposedRoasBid } }], recommendation: roi, experiments: [experiment], tasks: [task], topActions: [action], summary: {} }
    assert.ok(has(roi, '4.7') && has(experiment, '4.7'), '样本要真的带这个数')
    const EDITOR = who('m-ads', null, ['editAds'])
    for (const method of ['getDashboard', 'getCampaignWorkspace', 'getActionPage', 'approve'].filter((name) => TEAM_SCOPE_METHODS[GM]![name])) {
      const value = await run(POOR, GM, method, [{ campaignId: 'camp-a' }], seen)
      assert.ok(!has(value, /4\.7/), `${method} 漏出 ${JSON.stringify(value).slice(0, 500)}`)
      assert.deepEqual(value.items.map((item: any) => [item.currentRoasBid, item.proposedRoasBid, item.actionPayload.roasBid, item.proposedBudget]), [['2.2', '', '', '50'], ['2.2', '2.2', '2.2', '60'], ['2.2', '6.10', '6.10', '50']], method)
      const kept = await run(EDITOR, GM, method, [{ campaignId: 'camp-a' }], seen)
      assert.deepEqual([kept.items[0].proposedRoasBid, kept.items[0].actionPayload.roasBid, kept.experiments[0].proposedTargetRoi, kept.topActions[0].targetValue], ['4.7', '4.7', experiment.proposedTargetRoi, '4.7'], method)
      assert.ok(!has(kept, '2.63'))
    }
    // 手机上看的投放摘要：都能看，云端按开关去掉同一个数（team-cloud-guard.smoke.ts 查）；限定店铺的仍然不给
    const sees = (switches: string[], shops: any = null) => checkSync(access(who('m', shops, switches)), 'gmv-digest', 'read').ok
    assert.deepEqual([sees([]), sees(['editAds']), sees(['seeProfit'])], [true, true, true])
    assert.equal(sees(['editAds', 'seeProfit'], [{ key: 'a', name: '店铺 A' }]), false)
  })
  await check('2 看不到利润的存规则时不带安全边际', async () => {
    await run(POOR, GM, 'savePolicy', [{ campaignId: 'camp-a', minOrders: 3, profitSafetyMarginPercent: 0 }], {})
    assert.deepEqual(calls[0], [{ campaignId: 'camp-a', minOrders: 3 }])
    await run(FULL, GM, 'savePolicy', [{ campaignId: 'camp-a', profitSafetyMarginPercent: 5 }], {})
    assert.equal(calls[0]![0].profitSafetyMarginPercent, 5)
  })
  await check('10 素材标签、学习信号看不出谁过了保本线', async () => {
    const value = await run(POOR, GM, 'getCreativePage', [{}], { items: ['winner', 'watch', 'testing'].map((label) => ({ id: label, label, intelligenceState: label === 'winner' ? 'winner' : 'stable', intelligenceScore: label === 'winner' ? 97 : 65, cost: '5', segment: 'earning', raw: {} })), total: 3, summary: {}, segments: { earning: 3 }, overall: {} })
    assert.deepEqual(value.items.map((item: any) => [item.label, item.intelligenceState, item.intelligenceScore]), [[undefined, 'stable', 0], [undefined, 'stable', 0], ['testing', 'stable', 0]])
    assert.equal(value.items[0].segment, 'earning', '按广告数据分的段照旧')
    const work = await run(POOR, GM, 'getCampaignWorkspace', [{ campaignId: 'camp-a' }], { learning, creativeInsights: [insight], recommendations: [{ ...recs[0], lifecycle: learning }] })
    assert.deepEqual([work.learning.signals, work.learning.winningCreativeCount, work.creativeInsights[0].signals, work.creativeInsights[0].state, work.creativeInsights[0].score], [['order_sample_small'], 0, ['ctr_decay'], 'stable', 0])
    assert.ok(!has(work, /validate_profit|profit_floor|threshold/))
  })
  await check('10 不能按「赢家」筛素材', async () => {
    await run(POOR, GM, 'getCreativePage', [{ state: 'winner,stable', sortBy: 'intelligenceScore' }], { items: [], total: 0 })
    assert.deepEqual([calls[0]![0].state, calls[0]![0].sortBy], ['all', 'cost'])
    await run(POOR, GM, 'getCreativePage', [{ state: 'testing', segment: 'earning' }], { items: [], total: 0 })
    assert.deepEqual([calls[0]![0].state, calls[0]![0].segment], ['testing', 'earning'])
  })
  // 和 pages.ts 的 actionPage 一样：搜原因原文
  const rows = Array.from({ length: 130 }, (_, index) => ({ id: `r${index}`, campaignId: index < 3 ? 'camp-a' : 'camp-b', kind: 'scale_down', actionType: 'roi', status: 'pending', reason: index === 7 ? 'break-even is 2.63' : 'ok', createdAt: 1000 - index, evidence: { targetRoi: '3.0245' } }))
  const names: Record<string, string> = { 'camp-a': '甲系列', 'camp-b': '乙系列' }
  const actionPage = ({ page = 1, pageSize = 20, search = '' }: any = {}) => {
    const found = rows.filter((row) => !search || `${names[row.campaignId]} ${row.campaignId} ${row.reason} ${row.kind}`.toLowerCase().includes(String(search).toLowerCase()))
    return { items: found.slice((page - 1) * pageSize, page * pageSize), total: found.length, page, pageSize, startDate: 'a', endDate: 'b', summary: { pending: found.length, executed: 0, failed: 0, shadow: 0 } }
  }
  await check('10 搜索不搜原因原文', async () => {
    assert.equal((await run(POOR, GM, 'getActionPage', [{ search: '2.63' }], actionPage)).total, 0)
    const byName = await run(POOR, GM, 'getActionPage', [{ search: '甲系列' }], actionPage)
    assert.deepEqual([byName.total, byName.items.length, byName.summary.pending], [3, 3, 3])
    const second = await run(POOR, GM, 'getActionPage', [{ search: '乙系列', page: 2, pageSize: 50 }], actionPage)
    assert.deepEqual([second.total, second.items.length, second.page], [127, 50, 2])
    assert.equal((await run(FULL, GM, 'getActionPage', [{ search: '2.63' }], actionPage)).total, 1, '能看利润的照旧')
  })
  await check('10 V2 诊断留着盈亏分类，不带门槛数字', async () => {
    const item = { campaignId: 'camp-a', storeId: '111', code: 'losing', severity: 'high', impactPerDay: 7777, window: { cost: 1, profit: -7777 }, lines: { breakEvenRoi: 7777, recommendedTargetRoi: 7777 }, params: { breakEven: 7777, to: 7777 }, action: { kind: 'roi', to: 7777 } }
    const value = await run(POOR, GM, 'getV2Workspace', [{}], { diagnoses: [item], checklist: [item], observing: [], stores: [], settings: {}, summary: {} })
    assert.ok(value.diagnoses[0].code === 'losing' && !has(value, 7777))
  })

  /* ================================================================ 3 / 5 / 11 / 14. 上架草稿 */
  const LD = 'listingDrafts'
  await check('3 发布返回整份草稿列表，只给他的', async () => {
    const value = await run(A, LD, 'publish', [{ ids: ['d-a'], shopKeys: ['shop-a'], gapMinutes: [1, 2] }], () => drafts)
    assert.deepEqual(value.map((item: any) => item.id), ['d-a'])
    assert.deepEqual(calls[0], [{ ids: ['d-a'], shopKeys: ['shop-a'] }], '11 间隔是全部店共用的')
    await run(FULL, LD, 'publish', [{ ids: ['d-a'], shopKeys: ['shop-a'], gapMinutes: [1, 2] }], () => drafts)
    assert.deepEqual(calls[0]![0].gapMinutes, [1, 2])
  })
  await check('5 新建返回 { drafts, skipped }，归属要记对', async () => {
    const value = await run(A, LD, 'create', [{ links: 'x' }], { drafts: [{ id: 'd-new', publishes: [], skus: [] }], skipped: ['坏链接'] })
    assert.deepEqual([value.drafts[0].id, value.skipped], ['d-new', ['坏链接']])
    assert.equal(owners['draft:d-new'], 'm-a')
    assert.ok(!Object.keys(owners).some((key) => /undefined/.test(key)))
    drafts.push({ id: 'd-new', publishes: [], skus: [] })
    assert.equal((await run(A, LD, 'get', ['d-new'], drafts.at(-1))).id, 'd-new')
  })
  await check('11 限定店铺的新建、改价不动店主的默认设置', async () => {
    await run(A, LD, 'create', [{ links: 'x' }], { drafts: [], skipped: [] })
    assert.equal(calls[0]![0].keepDefaults, true)
    await run(A, LD, 'reprice', [{ id: 'd-a', pricing: { rate: 1 } }], drafts[0])
    assert.equal(calls[0]![0].keepDefaults, true)
    await run(FULL, LD, 'reprice', [{ id: 'd-a', pricing: { rate: 1 } }], drafts[0])
    assert.equal(calls[0]![0].keepDefaults, undefined)
    // 真的存一次
    const { listingDraftsService } = await import('../src/main/modules/listing-drafts/service')
    const { getAppPaths } = await import('../src/main/lib/paths')
    const before = await listingDraftsService.settings()
    const image = join(root, 'a.png')
    writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    mkdirSync(getAppPaths().dataDir, { recursive: true })
    await listingDraftsService.syncApply({ id: 'real', market: 'VN', source: { kind: 'launch', title: '', props: [] }, options: before.options, stages: Object.fromEntries(['collect', 'copy', 'images'].map((stage) => [stage, { status: 'done', updatedAt: 1 }])), title: 'x', titleOptions: [], description: '', flags: [], images: [], sourceImages: [], detailImages: [], skuProps: [], skus: [], logistics: {}, attributes: [], publishes: [], createdAt: 1, updatedAt: 1 } as any)
    await listingDraftsService.reprice({ id: 'real', pricing: { markup: 9.5 }, keepDefaults: true } as any)
    assert.deepEqual((await listingDraftsService.settings()).options.pricing, before.options.pricing)
    await listingDraftsService.reprice({ id: 'real', pricing: { markup: 9.5 } })
    assert.equal((await listingDraftsService.settings()).options.pricing.markup, 9.5, '店主照旧会记住')
  })
  await check('14 推荐类目要是他的草稿', async () => {
    await assert.rejects(run(A, LD, 'recommendCategories', [{ shopKey: 'shop-a', draftId: 'd-b' }], []), /店主/)
    await run(A, LD, 'recommendCategories', [{ shopKey: 'shop-a', draftId: 'd-a' }], [])
    assert.equal(calls.length, 1)
  })

  /* ================================================================ 4 / 8 / 14. 达人 */
  const CH = 'tiktokCreatorHub'
  await check('4 只改备注不会清掉店主手填的成本', async () => {
    creatorHubRepo.upsertSamples([{ id: 'shop-a:s1', shopId: 'shop-a', applyId: 's1', creatorId: '1', creatorHandle: 'h', creatorNickname: 'n', followers: 1, productId: 'p-a1', productTitle: 't', skuId: 'x', status: 10, stage: 'pending_review', hasSampleOrder: false, createdAt: now, updatedAt: now, syncedAt: now, platformOverdue: false, firstSeenAt: now, lastSyncedAt: now } as any])
    creatorHubService.updateSample({ id: 'shop-a:s1', costOverride: 88 })
    await run(POOR, CH, 'updateSample', [{ id: 'shop-a:s1', note: '已联系', costOverride: undefined }], (input: any) => creatorHubService.updateSample(input))
    assert.ok(!('costOverride' in calls[0]![0]))
    const saved: any = creatorHubRepo.listSamples('shop-a').find((item: any) => item.id === 'shop-a:s1')
    assert.deepEqual([saved.costOverride, saved.note], [88, '已联系'])
  })
  await check('8 几家店合起来，时间不能相加', async () => {
    const review = (shopId: string) => ({ rows: [], counts: { pending: 1 }, todo: { pending: 1, ...(shopId === 'shop-a' ? { toShipFirst: now + 5 } : { toShipFirst: now + 9 }), missingCost: 1 }, approvedToday: 2, autoCheckedAt: shopId === 'shop-a' ? now : now - 9, syncedAt: shopId === 'shop-a' ? now - 3 : now - 1, platformAuto: { on: true } })
    const value = await run(AC, CH, 'samplesReview', [], review)
    assert.deepEqual([value.todo.toShipFirst, value.autoCheckedAt, value.syncedAt, value.todo.pending, value.approvedToday], [now + 5, now, now - 1, 2, 4])
    const none = await run(AC, CH, 'samplesReview', [], () => ({ rows: [], counts: {}, todo: { pending: 1 }, approvedToday: 0 }))
    assert.ok(!('autoCheckedAt' in none) && !('toShipFirst' in none.todo))
  })
  await check('14 待审样品看不出是成本卡住的', async () => {
    const row = (code: any) => ({ sample: { id: 's', shopId: 'shop-a', commissionRate: 0.15 }, verdict: 'review', reasons: [code] })
    const value = await run(POOR, CH, 'samplesReview', [], { rows: [row({ code: 'cost', value: 9, max: 5 }), row({ code: 'costMissing' }), row({ code: 'levelC' }), row({ code: 'cannotApprove' }), { ...row({ code: 'followers', value: 1, min: 2 }), verdict: 'reject' }], counts: {}, todo: {} })
    assert.equal(new Set(value.rows.slice(0, 4).map((item: any) => JSON.stringify(item))).size, 1, '四种要人看的行一模一样')
    assert.equal(value.rows[4].reasons[0].code, 'followers')
    assert.ok(!has(value, 'commissionRate'))
    assert.ok(!has(await run(POOR, CH, 'listSamples', [], [{ id: 's', shopId: 'shop-a', commissionRate: 0.15 }]), 'commissionRate'))
  })

  /* ================================================================ 6 / 7. 选了自己的店也按他的店算 */
  const yesterday = shiftDate(zonedDate(now, 'Asia/Ho_Chi_Minh'), -1)
  for (const [key, id] of [['shop-a', 'p-a1'], ['shop-b', 'p-b1']] as const) sellerInventoryRepo.replaceProductCardDay(key, yesterday, [{ shopKey: key, productId: id, date: yesterday, name: id, views: 200, viewers: 100, clicks: 20, clickUsers: 20, cartAdds: 5, cartUsers: 5, buyers: 2, skuOrders: 2, gmv: 100 }], now)
  const product = (id: string) => ({ productId: id, title: id, status: 'live', stock: 5, skus: [{ skuId: `s-${id}`, sellerSku: 'A-152', price: 10, stock: 5 }], images: [], updatedAt: now, createdAt: now }) as any
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'shop-a', products: [product('p-a1')], now })
  storeProductsRepo.replaceShop({ platform: 'tiktok', shopKey: 'shop-b', products: [product('p-b1')], now })
  const { productsRepo } = await import('../src/main/modules/products/repo')
  await productsRepo.upsert({ name: '款', type: 'general', code: 'A-152' } as any)
  await storeProductsService.setCode({ ids: ['tiktok:shop-a:p-a1', 'tiktok:shop-b:p-b1'], code: 'A-152' })
  await check('6 商品卡：选不选店结果一样', async () => {
    const cards = (input: any) => sellerInventoryService.getProductCards(input)
    const pick = (value: any) => value.products.map((item: any) => [item.productId, item.stock, item.daysLeft, item.restock, item.suggestQty])
    const all = pick(await run(A, 'sellerInventory', 'getProductCards', [{ days: 30 }], cards))
    assert.ok(all.length)
    assert.deepEqual(pick(await run(A, 'sellerInventory', 'getProductCards', [{ days: 30, shopKey: 'shop-a' }], cards)), all)
  })
  await check('6 款式表：选了店也没有别家店的链接', async () => {
    const styles = (input: any) => storeProductsService.styles(input)
    assert.ok(has(await storeProductsService.styles({ shopKey: 'shop-a' }), 'shop-b'), '电脑端原来的结果带着别家店')
    const value = await run(A, 'storeProducts', 'styles', [{ shopKey: 'shop-a' }], styles)
    assert.deepEqual(value, await run(A, 'storeProducts', 'styles', [{}], styles))
    assert.ok(value.total === 1 && !has(value, 'shop-b'))
  })

  /* ================================================================ 规则 */
  const boss = who('m-boss', null, EVERY), limited = who('m-limited', ['shop-a'], EVERY)
  const can = (actor: TeamRelayActor, name: string, ...args: any[]) => checkRelay(access(actor), name.split('.')[0]!, name.split('.')[1]!, args).ok
  await check('7 / 11 / 14 全部店共用的，限定店铺的不能动', () => {
    for (const name of ['productCodes.exportFile', 'productCodes.importApply', 'productCodes.applySuggestions', 'tiktokCreatorHub.saveSettings', 'tiktokCreatorHub.saveTemplate', 'tiktokCreatorHub.removeTemplate', 'tiktokCreatorHub.outreachSaveSettings', 'sellerInventory.saveSettings', 'mixStudio.linkCreative']) {
      if (relayRule(name.split('.')[0]!, name.split('.')[1]!)) assert.ok(can(boss, name), `${name}：全部店铺的照旧能用`)
      assert.equal(can(limited, name), false, name)
    }
  })
  await check('9 一键上新：没有两个开关的不能重做、跳过、删除、暂停、挑图', () => {
    for (const method of ['retry', 'skip', 'remove', 'setPaused', 'pick']) for (const args of [[], [{ stage: 'images' }], [{ jobId: '1', stage: 'copy' }], ['job-1']]) {
      const some = (switches: string[]) => can(who('m', null, ['spendPoints', ...switches]), `productLaunch.${method}`, ...args)
      assert.deepEqual([some([]), some(['publishOut']), some(['editShopProducts']), some(['publishOut', 'editShopProducts'])], [false, false, false, true], method)
      assert.equal(relayRule('productLaunch', method, args)?.shopData, true)
    }
  })
  await check('12 登记清单和规则标记一致', () => {
    const missing = (keys: ReadonlySet<string>, mark: 'shopData' | 'profitData', need: (key: string) => boolean) => [...keys].filter((key) => {
      const [ns, method] = key.split('.') as [string, string]
      return need(key) && !relayRule(ns, method, [{ path: 'a.png' }])?.[mark]
    })
    // 素材画面任何人都能看，靠「看过的才给」把关
    assert.deepEqual(missing(SHOP_SCOPED, 'shopData', (key) => key !== 'media.publish'), [], '登记了按店过滤，规则没标店铺数据')
    const { same } = require('../src/main/modules/cloud-sync/teamScopeTools')
    assert.deepEqual(missing(PROFIT_STRIPPED, 'profitData', (key) => TEAM_SCOPE_METHODS[key.split('.')[0]!]![key.split('.')[1]!]!.profit !== same), [], '登记了去利润，规则没标成本利润')
  })
  await check('15 限定店铺的看不到一键上新，也就不能新建；混剪成片看得到', () => {
    for (const method of ['create', 'list', 'get']) assert.equal(can(limited, `productLaunch.${method}`, { publishMode: 'draft' }), false, method)
    assert.ok(can(boss, 'productLaunch.create', { publishMode: 'draft' }))
    for (const method of ['library', 'ledger', 'enqueue', 'preview']) assert.ok(can(limited, `mixStudio.${method}`), method)
    for (const method of ['insights', 'listCreatives', 'refreshPerformance']) assert.equal(can(limited, `mixStudio.${method}`), false, method)
  })
  await check('加 1 写进去店主电脑就照做的：有每天上限的不能写', () => {
    const capped = access(boss, { dailyPoints: 100 })
    for (const name of ['creative-requests', 'mix-orders', 'mix-pool-imports']) {
      assert.equal(checkSync(access(boss), name, 'write', { data: {} }).ok, true, name)
      assert.equal(checkSync(capped, name, 'write', { data: {} }).ok, false, name)
      assert.equal(checkSync(capped, name, 'read').ok, true, name)
    }
    // contentHub 的花费整块算店主
    for (const method of ['aiManagerReview', 'aiManagerAsk', 'analyzeCreativeGenes', 'radarAdd', 'radarRefresh']) assert.equal(checkRelay(capped, 'contentHub', method).ok, false, method)
    // 记得到人的照旧
    for (const name of ['viralShoot.create', 'viralShoot.retry']) if (relayRule(name.split('.')[0]!, name.split('.')[1]!)) assert.equal(checkRelay(capped, name.split('.')[0]!, name.split('.')[1]!).ok, true, name)
  })
  await check('旧版电脑不会去掉字段，这些只能交给新版电脑', () => {
    const { needsScopedDesktop } = require('../src/shared/cloud/teamRules')
    const { MEMBER_TRIMMED } = require('../src/shared/cloud/teamScope')
    const done = Object.entries(TEAM_SCOPE_METHODS).flatMap(([ns, methods]) => Object.entries(methods).filter(([, spec]) => spec.member || spec.clean).map(([method]) => `${ns}.${method}`))
    assert.deepEqual([...MEMBER_TRIMMED].sort(), done.sort())
    assert.equal(needsScopedDesktop(access(boss), GM, 'savePolicy', [{}]), true)
    assert.equal(needsScopedDesktop(null, GM, 'savePolicy', [{}]), false)
    assert.equal(needsScopedDesktop(access(boss), GM, 'approve', [{}]), false)
  })
  await check('保存投放规则：电脑端、代办两条路都去掉自动执行再存', async () => {
    const { runMemberIpc } = await import('../src/main/lib/teamIpc')
    const { registerRelayHandlerForTest, runRelayCall } = await import('../src/main/modules/cloud-sync/relayWorker')
    const { gmvMaxService } = await import('../src/main/modules/tiktok-gmv-max/service')
    const channel = 'plugin:tiktokGmvMax:savePolicy'
    const auto = { automationEnabled: true, promotionAutoExecutionEnabled: true, budgetPermission: true, roiPermission: true, statusPermission: true, creativePermission: true, sessionPermission: true, shadowMode: false, pilotEnabled: true, pauseOnZeroOrders: true }
    const save = async (input: any) => await gmvMaxService.savePolicy(input)
    registerRelayHandlerForTest(channel, async (_event, input) => await save(input))
    const before: any = await save({ campaignId: 'camp-a', budgetPermission: false, pauseOnZeroOrders: false, minOrders: 5 })
    const editor = who('m-ads', null, ['editAds', 'seeProfit'])
    const paths = {
      电脑端: (actor: TeamRelayActor, input: any) => runMemberIpc({ access: access(actor), channel, args: [input], log: () => undefined, scope: async () => ({ runScoped }), run: async ([next]) => await save(next) }) as Promise<any>,
      代办: async (actor: TeamRelayActor, input: any) => {
        const allowed = checkRelay(access(actor), GM, 'savePolicy', [input])
        if (!allowed.ok) throw new Error(allowed.reason)
        const reply = await runRelayCall({ id: 'p', ns: GM, method: 'savePolicy', args: [input], actor, createdAt: now } as any)
        if (!reply.ok) throw new Error(reply.error)
        return reply.result as any
      },
    }
    let minOrders = 6
    for (const [name, go] of Object.entries(paths)) {
      const after = await go(editor, { ...before, ...auto, minOrders: ++minOrders })
      assert.equal(after.minOrders, minOrders, name)
      for (const key of Object.keys(auto)) assert.deepEqual(after[key], before[key], `${name}：${key} 要保持原值`)
      await assert.rejects(go(who('m-limited', ['shop-a'], ['editAds', 'seeProfit']), { ...before }), /店主/, `${name}：限定店铺的不能存`)
      await assert.rejects(go(who('m-none', null, ['seeProfit']), { ...before }), /改广告/, `${name}：没有改广告的不能存`)
    }
  })
  await check('加 3 取表格要有导出权限', () => {
    const plain = who('m', null, []), exporter = who('m', null, ['exportDelete'])
    for (const path of ['D:\\x\\a.xlsx', 'D:\\x\\a.xls', 'D:\\x\\a.CSV']) assert.deepEqual([can(plain, 'media.publish', { path }), can(exporter, 'media.publish', { path })], [false, true], path)
    assert.ok(can(plain, 'media.publish', { path: 'D:\\x\\a.png' }))
    for (const path of ['D:\\x\\a.json', 'D:\\x\\a.xlsx:b', '\\\\x\\a.png', '', undefined]) assert.equal(can(exporter, 'media.publish', { path }), false, String(path))
  })

  /* ================================================================ 13. 只认路径字段 */
  await check('13 标题、备注里写的路径不算看过', async () => {
    await run(A, 'storeProducts', 'shops', [], [{ shopKey: 'shop-a', name: 'C:\\secret\\1.png', note: 'C:/secret/2.png', title: '/Users/x/3.png', 'C:/secret/4.png': 1, iconPath: 'C:/ok/5.png', images: ['C:/ok/6.png'], cover: 'C:/ok/7.png' }])
    for (const path of ['C:/secret/1.png', 'C:/secret/2.png', '/Users/x/3.png', 'C:/secret/4.png']) assert.equal(await canPath('m-a', path), false, path)
    for (const path of ['C:/ok/5.png', 'C:/ok/6.png', 'C:/ok/7.png']) assert.equal(await canPath('m-a', path), true, path)
  })

  /* ================================================================ 14. 密钥 */
  await check('14 云手机状态不带密钥，养号只看他的号', async () => {
    const status = { configured: true, baseUrl: 'https://open.x', appId: 'APP123', maskedKey: 'abcd...wxyz', maskedToken: 'tok1...tok2', platforms: ['tiktok'] }
    for (const actor of [FULL, POOR, A]) assert.deepEqual(await run(actor, TP, 'geelarkStatus', [], status), { configured: true, platforms: ['tiktok'] }, actor.memberId)
    assert.equal(await run(null, TP, 'geelarkStatus', [], status), status, '店主原样')
    for (const actor of [FULL, A]) assert.deepEqual(await run(actor, TP, 'credentialStatus', [], { configured: true, masked: 'sk-1...9' }), { configured: true })
    await creatokPublisherRepo.upsert({ ...base, id: 't-sent', productId: 'p-a1', connectionUid: 'u-a', state: 'published' } as any)
    const warm = () => ({ 'u-a': { doneDays: 2, today: { uid: 'u-a', day: 'd', phoneId: 'PHONE1', taskId: 'TASK1', action: 'browse', state: 'done' } }, 'u-b': { doneDays: 1 } })
    assert.deepEqual(await run(A, TP, 'warmupStatus', [], warm()), { 'u-a': { doneDays: 2, today: { uid: 'u-a', day: 'd', action: 'browse', state: 'done' } } })
    const full = await run(FULL, TP, 'warmupStatus', [], warm())
    assert.ok(full['u-b'] && !has(full, /PHONE1|TASK1/))
  })

  /* ================================================================ 15. 混剪 */
  await check('15 混剪成片不带成绩', async () => {
    const entry = { id: 'e1', productId: 'p1', outPath: 'C:/mix/a.mp4', title: '成片一', posterPath: 'C:/mix/a.jpg', publishTaskIds: ['t-b'], posts: [{ itemId: '1', handle: 'u-b', gmv: 5555 }], link: { creativeId: 'c', campaignId: 'camp-b', creativeName: '乙' }, performance: { grade: 'S', gmv: 5555 } }
    for (const [method, value] of [['library', [{ ...entry, publishState: 'published', shots: [{ thumbnailPath: 'C:/mix/s.jpg' }] }]], ['ledger', [entry]]] as const) {
      const seen = await run(A, 'mixStudio', method, [], value)
      assert.ok(has(seen, '成片一') && !has(seen, /5555|camp-b|u-b|t-b|"grade"/), method)
      assert.ok(has(await run(FULL, 'mixStudio', method, [], value), 5555), '全部店铺的照旧')
    }
    assert.ok(await canPath('m-a', 'C:/mix/a.mp4') && await canPath('m-a', 'C:/mix/s.jpg'))
    const preview = await run(A, 'mixStudio', 'preview', [{}], { drafts: [{ id: 1 }], warnings: [], learned: { measured: 5555, winnerRefs: [{ grade: 'S' }] } })
    assert.ok(preview.drafts.length === 1 && !has(preview, 'learned'))
  })

  /* ================================================================ 加 2. 审批发布时比对内容 */
  const { registerRelayHandlerForTest, runRelayCall } = await import('../src/main/modules/cloud-sync/relayWorker')
  const { relayChannel } = await import('../src/shared/cloud/relay')
  let submitted: any[] = []
  registerRelayHandlerForTest(relayChannel('tiktokPublisher', 'listTasks'), async () => await creatokPublisherRepo.list())
  registerRelayHandlerForTest(relayChannel('tiktokPublisher', 'submit'), async (_event, ids) => { submitted.push(ids); return [] })
  const relay = (method: string, args: any[], more: any = {}) => runRelayCall({ id: 'x', ns: 'tiktokPublisher', method, args, createdAt: now, ...more } as any) as Promise<any>
  const listed = async (actor?: TeamRelayActor) => new Map((await relay('listTasks', [], actor ? { actor } : {})).result.map((task: any) => [task.id, task])) as Map<string, any>
  const mine = { ...base, id: 't-s', productId: 'p-a1', connectionUid: 'u-a', state: 'draft', videoTitle: '标题' } as any
  const expect = (stamps: any) => ({ expect: { stamps } })
  await check('加 2 任务列表带内容指纹和账号的店', async () => {
    await creatokPublisherRepo.upsertMany([mine, { ...base, id: 't-bs', productId: 'p-b1', connectionUid: 'u-b', state: 'published' }] as any)
    const all = await listed(), own = await listed(A)
    for (const task of all.values()) assert.ok(typeof task.contentStamp === 'string' && task.contentStamp && task.contentStamp.length <= 200)
    assert.equal(own.get('t-s').contentStamp, all.get('t-s').contentStamp, '成员和店主读到的一样')
    assert.deepEqual([all.get('t-s').contentShops.map((shop: any) => shop.key), all.get('t-bs').contentShops.map((shop: any) => shop.key), all.get('t-a').contentShops], [['shop-a'], ['shop-b'], []])
    assert.ok(all.get('t-s').contentShops[0].name && !has([...own.values()], /shop-b/))
  })
  await check('加 2 状态变了不算改，内容、文件变了才算', async () => {
    const stamp = async () => (await listed()).get('t-s').contentStamp
    const first = await stamp()
    await creatokPublisherRepo.upsert({ ...mine, state: 'failed', updatedAt: 99, posterPath: 'z', error: { message: 'x' } })
    assert.equal(await stamp(), first)
    for (const patch of [{ videoTitle: '改了' }, { connectionUid: 'u-z' }, { productId: 'p-b1' }, { scheduleAt: '2030-01-01' }, { music: { id: 'm' } }, { description: 'd' }, { tags: ['x'] }, { sourceVideoPath: join(root, 'none.mp4') }]) {
      await creatokPublisherRepo.upsert({ ...mine, ...patch } as any)
      assert.notEqual(await stamp(), first, JSON.stringify(patch))
    }
    await creatokPublisherRepo.upsert(mine)
    assert.equal(await stamp(), first)
    writeFileSync(video, 'xy')
    assert.notEqual(await stamp(), first, '同一个路径换了文件')
  })
  await check('加 2 对不上就整批不发', async () => {
    submitted = []
    const stamp = (await listed()).get('t-s').contentStamp
    const refusedFor = async (args: any[], more: any, method = 'submit') => { const result = await relay(method, args, more); assert.equal(result.ok, false, JSON.stringify([args, more])); if (method === 'submit') assert.equal(result.error, '内容已改，请重新提交'); assert.equal(submitted.length, 0) }
    await refusedFor([['t-s']], expect({ 't-s': 'old' }))
    await refusedFor([['t-s']], expect({}))
    await refusedFor([['t-s', 't-a']], expect({ 't-s': stamp }))
    await refusedFor([['t-s']], expect({ 't-s': stamp, 't-a': stamp }))
    await refusedFor([['gone']], expect({ gone: stamp }))
    await refusedFor([[]], expect({}))
    await refusedFor([['t-s']], { expect: null })
    await refusedFor([['t-s']], { expect: { stamps: null } })
    await refusedFor([], expect({ 't-s': stamp }), 'listTasks')
    assert.equal((await relay('submit', [['t-s']], expect({ 't-s': stamp }))).ok, true)
    assert.deepEqual(submitted, [['t-s']])
    assert.equal((await relay('submit', [['t-a']])).ok, true, '店主自己发，不用比对')
  })

  if (failed.length) throw new Error(`${failed.length} 条没过：\n${failed.join('\n')}`)
  console.log('team scope audit smoke ok')
}

main().then(() => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 数据库还开着 */ } process.exit(0) }).catch((error) => { console.error(error); process.exit(1) })
