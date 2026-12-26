import { registerSpendIpc } from './registerSpendIpc'
import { competitorRadar } from '../modules/content-hub/competitorRadar'
import { autopilot } from '../modules/content-hub/autopilot'
import { creativeGenes } from '../modules/content-hub/creativeGenes'
import type { BrowserWindow, IpcMain } from 'electron'
import { REMOTE_CLOSE_ONLY, closeOnlyRemote, remoteRefused, type AiManagerSettings } from '../../shared/aiManager'
import { contentHubService } from '../modules/content-hub/service'
import { registerRelayHandler } from '../modules/cloud-sync/relayWorker'

const EVENT_CHANNEL = 'contentHub:changed'

/** 同意时的调整：去掉哪些人、回复改成什么（只收认得的字段） */
function cleanApproveOptions(input: unknown): import('../../shared/aiManager').AiManagerApproveOptions {
  const src = input && typeof input === 'object' ? input as { exclude?: unknown; texts?: unknown } : {}
  const exclude = Array.isArray(src.exclude) ? src.exclude.map(String).slice(0, 500) : undefined
  const texts = src.texts && typeof src.texts === 'object' ? Object.fromEntries(Object.entries(src.texts as Record<string, unknown>).slice(0, 100).map(([key, value]) => [key, String(value || '').slice(0, 2000)])) : undefined
  return { exclude, texts }
}

export function registerContentHubIpc(ipcMain: IpcMain, getWindow: () => BrowserWindow | null) {
  ipcMain.handle('contentHub:listContent', async (_event, payload) => await contentHubService.listContent(payload))
  ipcMain.handle('contentHub:recentProjects', async (_event, limit?: number) => await contentHubService.recentProjects(limit))
  ipcMain.handle('contentHub:productOverview', async (_event, productId: string) => await contentHubService.productOverview(productId))

  ipcMain.handle('contentHub:linkProductChannels', async (_event, payload) => await contentHubService.linkProductChannels(payload))

  ipcMain.handle('contentHub:linkContentPerformance', async (_event, payload) => await contentHubService.linkContentPerformance(payload))
  ipcMain.handle('contentHub:unlinkContentPerformance', async (_event, ref: string) => await contentHubService.unlinkContentPerformance(ref))
  ipcMain.handle('contentHub:radarState', async () => await competitorRadar.state())
  ipcMain.handle('contentHub:radarAdd', async (_event, input) => await competitorRadar.add(input || {}))
  ipcMain.handle('contentHub:radarRemove', async (_event, handle: string) => await competitorRadar.remove(String(handle || '')))
  ipcMain.handle('contentHub:radarDismiss', async (_event, videoId: string) => await competitorRadar.dismiss(String(videoId || '')))
  ipcMain.handle('contentHub:radarRefresh', async (_event, handle?: string) => { await competitorRadar.refresh(handle || undefined); return await competitorRadar.state() })
  ipcMain.handle('contentHub:radarDownload', async (_event, videoId: string) => await competitorRadar.download(String(videoId || '')))
  ipcMain.handle('contentHub:radarSearch', async (_event, input) => await competitorRadar.search(input || {}))
  ipcMain.handle('contentHub:radarTopics', async (_event, input) => await competitorRadar.topics(input || {}))
  ipcMain.handle('contentHub:autopilotToday', async () => await autopilot.today())
  ipcMain.handle('contentHub:autopilotGenerate', async () => await autopilot.generate())
  ipcMain.handle('contentHub:autopilotApprove', async (_event, id: string) => await autopilot.approve(String(id || '')))
  ipcMain.handle('contentHub:autopilotSkip', async (_event, id: string) => await autopilot.skip(String(id || '')))
  ipcMain.handle('contentHub:autopilotSaveSettings', async (_event, settings) => await autopilot.saveSettings(settings || {}))
  ipcMain.handle('contentHub:aiManagerState', async () => await contentHubService.aiManagerState())
  // 侧边栏角标只要件数，不算整份状态
  ipcMain.handle('contentHub:aiManagerPendingCount', async () => await (await import('../modules/ai-manager/service')).aiManager.pendingCount())
  ipcMain.handle('contentHub:aiManagerRun', async () => await contentHubService.aiManagerRun())
  ipcMain.handle('contentHub:aiManagerApprove', async (_event, id: string, options?: unknown) => await contentHubService.aiManagerApprove(String(id || ''), cleanApproveOptions(options)))
  ipcMain.handle('contentHub:aiManagerCreatorSample', async (_event, input: { shopId?: string; applyId?: string; action?: string }) => await contentHubService.aiManagerCreatorDecision({ kind: 'creatorSample', decidedAt: Date.now(), creator: { shopId: String(input?.shopId || ''), applyId: String(input?.applyId || ''), action: input?.action === 'reject' ? 'reject' : 'approve' } }))
  ipcMain.handle('contentHub:aiManagerCreatorReply', async (_event, input: { shopId?: string; conversationId?: string; text?: string; zh?: string }) => await contentHubService.aiManagerCreatorDecision({ kind: 'creatorReply', decidedAt: Date.now(), creator: { shopId: String(input?.shopId || ''), conversationId: String(input?.conversationId || ''), text: String(input?.text || '').slice(0, 2000), zh: input?.zh ? String(input.zh).slice(0, 2000) : undefined } }))
  ipcMain.handle('contentHub:aiManagerApproveAll', async (_event, ids?: unknown) => await contentHubService.aiManagerApproveAll(Array.isArray(ids) ? ids.map(String) : undefined))
  ipcMain.handle('contentHub:aiManagerSkip', async (_event, id: string) => await contentHubService.aiManagerSkip(String(id || '')))
  ipcMain.handle('contentHub:aiManagerUndo', async (_event, id: string) => await contentHubService.aiManagerUndo(String(id || '')))
  ipcMain.handle('contentHub:aiManagerDismissTip', async (_event, tool: string) => await contentHubService.aiManagerDismissTip(String(tool || '')))
  ipcMain.handle('contentHub:aiManagerAcknowledgeAlert', async (_event, id: string) => await contentHubService.aiManagerAcknowledgeAlert(String(id || '')))
  // 先挑图再拍。「重新打开」会接着花钱画图，只在这台电脑上点，不开放给网页、手机
  ipcMain.handle('contentHub:aiManagerStockPanel', async () => await contentHubService.aiManagerStockPanel())
  ipcMain.handle('contentHub:aiManagerStockJudge', async (_event, input) => await contentHubService.aiManagerStockJudge(input || {}))
  ipcMain.handle('contentHub:aiManagerStockRestart', async (_event, productId: string) => await contentHubService.aiManagerStockRestart(String(productId || '')))
  ipcMain.handle('contentHub:aiManagerCancelPost', async (_event, ref: string) => await contentHubService.aiManagerCancelPost(String(ref || '')))
  // 只在这台电脑上点，不开放给网页、手机和 Claude
  ipcMain.handle('contentHub:aiManagerReleasePost', async (_event, ref: string) => await contentHubService.aiManagerReleasePost(String(ref || '')))
  ipcMain.handle('contentHub:aiManagerResumeTool', async (_event, tool: string) => await contentHubService.aiManagerResumeTool(String(tool || '')))
  ipcMain.handle('contentHub:aiManagerReview', async () => await contentHubService.aiManagerReview())
  ipcMain.handle('contentHub:aiManagerGrowth', async () => await (await import('../modules/ai-manager/growth/service')).growth.view())
  // 补货清单、选品上新清单：只读
  ipcMain.handle('contentHub:aiManagerSupply', async () => await (await import('../modules/ai-manager/growth/supplyService')).supplyView())
  ipcMain.handle('contentHub:aiManagerGrowthSave', async (_event, patch) => await (await import('../modules/ai-manager/growth/service')).growth.save(patch || {}))
  // 网页、手机：每周自动搜货源只能关，不能开
  registerRelayHandler('contentHub:aiManagerGrowthSave', async (_event, patch) => await (await import('../modules/ai-manager/growth/service')).growth.saveRemote((patch || {}) as import('../../shared/aiManagerGrowth').GrowthPatch))
  ipcMain.handle('contentHub:aiManagerSpend', async () => await (await import('../modules/ai-manager/spend')).aiSpendSummary())
  ipcMain.handle('contentHub:aiManagerSpendLedger', async () => await (await import('../modules/ai-manager/spendLedger')).spendLedger())
  registerSpendIpc(ipcMain)
  ipcMain.handle('contentHub:aiManagerAsk', async (_event, question: string) => await contentHubService.aiManagerAsk(String(question || '')))
  ipcMain.handle('contentHub:aiManagerClearChat', async () => await contentHubService.aiManagerClearChat())
  ipcMain.handle('contentHub:aiManagerSaveSettings', async (_event, settings) => await contentHubService.aiManagerSaveSettings(settings || {}))
  // 网页、手机实时转过来的设置：会自己动手、花钱的新开关只能关；自动做的额度、每天出片只能在电脑上改
  registerRelayHandler('contentHub:aiManagerSaveSettings', async (_event, settings) => {
    const patch = (settings || {}) as Partial<AiManagerSettings>
    const { aiManager } = await import('../modules/ai-manager/service')
    const kept = closeOnlyRemote(patch, await aiManager.settings())
    if (remoteRefused(patch, kept)) throw new Error(REMOTE_CLOSE_ONLY)
    return await contentHubService.aiManagerSaveSettings(kept)
  })
  ipcMain.handle('contentHub:creativeGenes', async (_event, productId: string) => await creativeGenes.report(String(productId || '')))
  ipcMain.handle('contentHub:analyzeCreativeGenes', async (_event, productId: string) => await creativeGenes.analyze(String(productId || '')))
  ipcMain.handle('contentHub:downloadCreativeVideo', async (_event, creativeId: string) => await contentHubService.downloadCreativeVideo(creativeId))

  ipcMain.handle('contentHub:listReviews', async (_event, payload) => await contentHubService.listReviews(payload))
  ipcMain.handle('contentHub:reviewCounts', async () => await contentHubService.reviewCounts())
  ipcMain.handle('contentHub:decideReview', async (_event, payload) => await contentHubService.decideReview(payload))
  ipcMain.handle('contentHub:reopenReview', async (_event, ref: string) => await contentHubService.reopenReview(ref))

  ipcMain.handle('contentHub:lineageFor', async (_event, ref: string) => await contentHubService.lineageFor(ref))

  ipcMain.handle('contentHub:getBrandMemory', async () => await contentHubService.getBrandMemory())
  ipcMain.handle('contentHub:saveBrand', async (_event, payload) => await contentHubService.saveBrand(payload))
  ipcMain.handle('contentHub:getProductMemory', async (_event, productId: string) => await contentHubService.getProductMemory(productId))
  ipcMain.handle('contentHub:saveProductMemory', async (_event, payload) => await contentHubService.saveProductMemory(payload))
  ipcMain.handle('contentHub:removeFeedback', async (_event, id: string) => await contentHubService.removeFeedback(id))

  ipcMain.handle('contentHub:healthCheck', async (_event, force?: boolean) => await contentHubService.healthCheck(Boolean(force)))
  ipcMain.handle('contentHub:overview', async (_event, rangeDays?: number) => await contentHubService.overview(Number(rangeDays) || 7))
  ipcMain.handle('contentHub:insights', async (_event, rangeDays?: number) => await contentHubService.insights(rangeDays))
  ipcMain.handle('contentHub:latestBriefs', async () => await contentHubService.latestBriefs())
  ipcMain.handle('contentHub:generateBrief', async (_event, kind: 'daily' | 'weekly') => await contentHubService.generateBrief(kind))
  ipcMain.handle('contentHub:listBriefs', async (_event, limit?: number) => await contentHubService.listBriefs(limit))
  ipcMain.handle('contentHub:getAutomationSettings', async () => await contentHubService.getAutomationSettings())
  ipcMain.handle('contentHub:saveAutomationSettings', async (_event, payload) => await contentHubService.saveAutomationSettings(payload))
  ipcMain.handle('contentHub:testFeishuPush', async (_event, payload) => await contentHubService.testFeishuPush(payload))
  ipcMain.handle('contentHub:pushLatestBrief', async (_event, kind: 'daily' | 'weekly') => await contentHubService.pushLatestBrief(kind === 'weekly' ? 'weekly' : 'daily'))

  ipcMain.handle('contentHub:importProductFromLink', async (_event, payload) => await contentHubService.importProductFromLink(payload))

  contentHubService.init()
  return contentHubService.subscribe((payload) => {
    const window = getWindow()
    if (!window || window.isDestroyed()) return
    window.webContents.send(EVENT_CHANNEL, payload)
  })
}
