/**
 * 改目标 ROI / 预算 / 停素材的执行链路：读回核对、超时先读回、撤销恢复原值、停素材自己核对。TikTok 用假的。
 * Usage: npx tsx test/gmv-max-write-recovery.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const dataDir = mkdtempSync(join(tmpdir(), 'gmv-write-recovery-'))
  configureAppPathRuntime({ dataDir, userDataDir: dataDir })
  const { gmvMaxRepo } = await import('../src/main/modules/tiktok-gmv-max/sqlite')
  const { gmvMaxMcpClient } = await import('../src/main/modules/tiktok-gmv-max/mcpClient')
  const { gmvMaxService } = await import('../src/main/modules/tiktok-gmv-max/service')
  const now = Date.now()
  gmvMaxRepo.saveConnection({ id: 'conn', name: 'Demo', state: 'connected', serverUrl: 'https://example.test', missingTools: [], createdAt: now, updatedAt: now } as any)
  gmvMaxRepo.saveBinding({ id: 'bind', connectionId: 'conn', advertiserId: 'adv', advertiserName: 'Demo', currency: 'VND', timezone: 'Asia/Ho_Chi_Minh', storeId: 'store', storeName: 'Shop', campaignType: 'PRODUCT', active: true, updatedAt: now })
  gmvMaxRepo.saveCampaign({ id: 'c', bindingId: 'bind', advertiserId: 'adv', storeId: 'store', name: 'c', campaignType: 'PRODUCT', operationStatus: 'ENABLE', budget: '1000000', roasBid: '5', promotionDaysEnabled: false, lastSyncedAt: now, raw: {} } as any)

  const remote = { budget: 1_000_000, roas_bid: 5, operation_status: 'ENABLE' } as Record<string, any>
  const calls: Array<{ tool: string; args: any }> = []
  let failure: '' | 'timeoutApplied' | 'timeoutLost' | 'paramRejected' = ''
  const client = gmvMaxMcpClient as any
  let toolSchemas: Record<string, unknown> = {}
  client.connect = async () => ({ capabilities: { core_read: true, campaign_write: true, creative_write: true, status_write: true }, toolSchemas, missingTools: [] })
  client.call = async (_connection: string, tool: string, args: any) => {
    calls.push({ tool, args })
    if (tool === 'campaign_gmv_max_info_get') return { data: { ...remote } }
    if (tool === 'gmv_max_creative_update') return { data: { code: 0 } }
    if (tool === 'campaign_gmv_max_status_update' && failure === 'paramRejected') throw new Error(`TikTok MCP tool failed: ${tool} (code=40002, bad field)`)
    if (failure === 'timeoutLost') throw new Error('Request timed out')
    if ('budget' in args) remote.budget = args.budget
    if ('roas_bid' in args) remote.roas_bid = args.roas_bid
    if ('operation_status' in args) remote.operation_status = args.operation_status
    if (failure === 'timeoutApplied') throw new Error('Request timed out')
    return { data: { code: 0, request_id: 'r' } }
  }
  const suggest = (id: string, patch: Record<string, unknown>) => gmvMaxRepo.saveRecommendation({
    id, campaignId: 'c', bindingId: 'bind', kind: 'scale_up', actionType: 'roi', status: 'pending', risk: 'low', preset: 'roi_guard',
    currentBudget: '1000000', proposedBudget: '1000000', currentRoasBid: '5', proposedRoasBid: '4.5', reason: 'x', reversible: true, shadow: true, autoExecutable: false,
    actionPayload: { budget: '1000000', roasBid: '4.5' }, rollbackPayload: { budget: '1000000', roasBid: '5' },
    evidence: { startDate: '2026-12-16', endDate: '2026-12-22', metricIds: [], consecutiveDays: 7, totalOrders: '50', averageRoi: '5', averageBudgetUtilization: '0.05', targetRoi: '5', dataFreshness: 'complete' },
    idempotencyKey: id, createdAt: now, updatedAt: now, ...patch,
  } as any)

  // 1. 降目标 ROI：只发目标 ROI，读回对上
  suggest('roi', {})
  assert.equal((await gmvMaxService.approveRecommendation('roi')).status, 'executed')
  assert.deepEqual(calls.find((call) => call.tool === 'campaign_gmv_max_update')!.args, { advertiser_id: 'adv', campaign_id: 'c', roas_bid: 4.5 })
  assert.equal(gmvMaxRepo.listCampaigns()[0]!.roasBid, '4.5')
  // 2. 撤销：恢复原来的 5
  await gmvMaxService.rollbackAction('roi')
  assert.equal(remote.roas_bid, 5)
  assert.equal(gmvMaxRepo.listCampaigns()[0]!.roasBid, '5')

  // 3. 写入超时但 TikTok 已经改好：读回对上就算成
  failure = 'timeoutApplied'
  suggest('budget', { actionType: 'budget', proposedBudget: '1200000', proposedRoasBid: '5', actionPayload: { budget: '1200000', roasBid: '5' } })
  const recovered = await gmvMaxService.approveRecommendation('budget')
  assert.deepEqual([recovered.status, recovered.platformStateVerified, remote.budget], ['executed', true, 1_200_000])

  // 4. 写入超时、TikTok 没收到：记失败，不说成了；之后核对出没变，锁放开
  failure = 'timeoutLost'
  suggest('lost', { currentBudget: '1200000', proposedBudget: '1200000' })
  await assert.rejects(() => gmvMaxService.approveRecommendation('lost'), /timed out/)
  assert.equal(gmvMaxRepo.getRecommendation('lost')!.status, 'failed')
  await gmvMaxService.settlePendingActions(Date.now() + 10 * 60_000)
  assert.equal(gmvMaxRepo.listActionLocks().length, 0)

  // 5. 新的开关接口不认参数：退回旧接口
  failure = 'paramRejected'
  toolSchemas = { campaign_status_update: {}, campaign_gmv_max_status_update: { properties: { advertiser_id: {}, campaign_ids: {}, operation_status: {} } } }
  calls.length = 0
  suggest('off', { actionType: 'status', kind: 'scale_down', currentBudget: '1200000', proposedBudget: '1200000', proposedRoasBid: '5', actionPayload: { operationStatus: 'DISABLE' }, rollbackPayload: { operationStatus: 'ENABLE' } })
  assert.equal((await gmvMaxService.approveRecommendation('off')).status, 'executed')
  assert.deepEqual(calls.map((call) => call.tool).filter((tool) => /status_update/.test(tool)), ['campaign_gmv_max_status_update', 'campaign_status_update'])

  // 6. 计划关着：停素材在写之前就拦下
  const metric = (creativeId: string, status: string, syncedAt: number, statDate = new Date(now).toISOString().slice(0, 10)) => gmvMaxRepo.saveCreativeMetric({
    id: `${creativeId}-${statDate}`, campaignId: 'c', storeId: 'store', creativeId, itemId: creativeId, itemGroupId: 'spu', source: 'owned', statDate, cost: '5', grossRevenue: '0', roi: '0', orders: '0', cpa: '0', ctr: '0', playDepth: '0', status, raw: {}, syncedAt,
  } as any)
  for (const id of ['v1', 'v2']) metric(id, 'DELIVERING', now - 1000)
  const stop = (id: string, creativeId: string) => suggest(id, { actionType: 'creative', kind: 'scale_down', currentBudget: '1200000', proposedBudget: '1200000', proposedRoasBid: '5', actionPayload: { creativeId, operation: 'REMOVE', spuIds: ['spu'] }, rollbackPayload: { creativeId, operation: 'ADD', spuIds: ['spu'] } })
  failure = ''
  stop('stop-closed', 'v1')
  await assert.rejects(() => gmvMaxService.approveRecommendation('stop-closed'), /GMV_MAX_CAMPAIGN_NOT_ENABLED/)
  assert.equal(gmvMaxRepo.getRecommendation('stop-closed')!.writeAttempted, false)

  // 7. 同计划连着停两条不同素材：第二条不用等第一条核对完
  remote.operation_status = 'ENABLE'
  stop('stop-1', 'v1')
  stop('stop-2', 'v2')
  assert.equal((await gmvMaxService.approveRecommendation('stop-1')).status, 'executed')
  assert.equal((await gmvMaxService.approveRecommendation('stop-2')).status, 'executed')
  assert.equal(gmvMaxService.reconcileCreativeActions(), 0, '还没同步到新状态')
  // 8. 同步到 EXCLUDED：两条都核对成功，锁也放开
  for (const id of ['v1', 'v2']) metric(id, 'EXCLUDED', Date.now() + 5_000)
  assert.equal(gmvMaxService.reconcileCreativeActions(), 2)
  assert.deepEqual(['stop-1', 'stop-2'].map((id) => gmvMaxRepo.getRecommendation(id)!.platformStateVerified), [true, true])
  assert.equal(gmvMaxRepo.listActionLocks().length, 0)
  assert.equal(gmvMaxRepo.listAudits().find((item) => item.recommendationId === 'stop-1')!.status, 'succeeded', '操作记录也跟着改成成功')

  console.log('gmv-max write recovery smoke passed')
  try { rmSync(dataDir, { recursive: true, force: true }) } catch { /* sqlite file may still be open on Windows */ }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
