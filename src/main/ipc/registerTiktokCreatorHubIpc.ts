import { Notification, type BrowserWindow, type IpcMain } from 'electron'
import { creatorOutreachService } from '../modules/creator-outreach/service'
import { productFacts } from '../modules/creator-outreach/productFacts'
import { inboxService } from '../modules/creator-outreach/inbox'
import { cancelPageAsk, pageAsk } from '../lib/pageAsk'
import type { CreatorHubSyncStage } from '../../shared/creatorHub'
import type { InboxChange } from '../../shared/creatorInbox'
import { creatorHubService } from '../modules/tiktok-creator-hub/service'
import { cnyRatesFor } from '../modules/money/rates'
import { withLocalAvatars } from '../modules/tiktok-creator-hub/avatarCache'
import { configureSparkAds, ledgerService } from '../modules/tiktok-creator-hub/ledger'
import { gmvMaxWorkerClient } from '../modules/tiktok-gmv-max/workerClient'
import { creatorMoneyService } from '../modules/tiktok-creator-hub/moneyReport'
import { creatorHubRepo } from '../modules/tiktok-creator-hub/repo'
import { withPlays } from '../modules/tiktok-creator-hub/sampleFacts'

/** 软件不在前面时，新回复从电脑右下角提醒；点了直接打开那家店、那个人（跟着「桌面通知」开关） */
const shownNotices = new Set<Notification>()
async function notifyReplies(getWindow: () => BrowserWindow | null | undefined, change: InboxChange) {
  const first = change.fresh[0]
  const front = getWindow()
  if (!first || (front && !front.isDestroyed() && front.isFocused()) || !Notification.isSupported()) return
  const { contentHubService } = await import('../modules/content-hub/service')
  if (!(await contentHubService.getAutomationSettings()).desktopNotifications) return
  const shop = creatorHubRepo.getShop(change.shopId)
  const notice = new Notification({
    title: `${shop?.name || 'KLIPMILL'}：${change.fresh.length === 1 ? `@${first.handle} 回复了` : `${change.fresh.length} 位达人回复了`}`,
    body: first.text.slice(0, 120),
  })
  // 不留着的话，通知还没点就被回收，点了没反应
  shownNotices.add(notice)
  notice.on('close', () => shownNotices.delete(notice))
  notice.on('click', () => {
    shownNotices.delete(notice)
    const window = getWindow()
    if (!window || window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    window.webContents.send('plugin:tiktokCreatorHub:inboxOpen', { shopId: change.shopId, conversationId: first.conversationId })
  })
  notice.show()
}

/** 几千行的列表切成几段文字传：两头都一段一段处理，中间让出，不会一下卡住 */
async function rowsText(rows: unknown[]) {
  const out: string[] = []
  for (let at = 0; at < rows.length; at += 400) {
    if (at) await new Promise<void>((resolve) => setImmediate(resolve))
    out.push(JSON.stringify(withLocalAvatars(rows.slice(at, at + 400))))
  }
  return out
}

export function registerTiktokCreatorHubIpc(ipcMain: IpcMain, getWindow: () => BrowserWindow | null = () => null) {
  ipcMain.handle('plugin:tiktokCreatorHub:listShops', () => creatorHubService.listShops())
  ipcMain.handle('plugin:tiktokCreatorHub:importCookies', (_e, payload) => creatorHubService.importCookies(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:verifyShop', (_e, id: string) => creatorHubService.verifyShop(id))
  ipcMain.handle('plugin:tiktokCreatorHub:renameShop', (_e, payload: { id: string; name: string }) => creatorHubService.renameShop(payload.id, payload.name))
  ipcMain.handle('plugin:tiktokCreatorHub:removeShop', (_e, id: string) => creatorHubService.removeShop(id))
  ipcMain.handle('plugin:tiktokCreatorHub:openBackend', (_e, payload: { id: string; path?: string }) => creatorHubService.openBackend(payload.id, payload.path))
  ipcMain.handle('plugin:tiktokCreatorHub:syncSamples', (_e, id: string) => creatorHubService.syncSamples(id))
  ipcMain.handle('plugin:tiktokCreatorHub:syncShop', (_e, payload: { id: string; stages?: CreatorHubSyncStage[] }) => creatorHubService.syncShop(payload.id, payload.stages?.length ? payload.stages : undefined))
  ipcMain.handle('plugin:tiktokCreatorHub:listVideos', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listVideos(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:listVideosText', async (_e, shopId?: string) => rowsText(await creatorHubService.videoRows(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:listOrders', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listOrders(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:ordersPage', (_e, query) => creatorHubService.ordersPage(query))
  ipcMain.handle('plugin:tiktokCreatorHub:poolRows', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.poolRows(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:poolRowsText', async (_e, shopId?: string) => rowsText(await creatorHubService.poolRows(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:poolSummary', (_e, shopId?: string) => creatorHubService.poolSummary(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:listCrm', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listCrm(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:saveProfile', (_e, payload) => creatorHubService.saveProfile(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:getOverview', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.getOverview(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:cnyRates', (_e, currencies: string[]) => cnyRatesFor(Array.isArray(currencies) ? currencies.map(String) : []))
  ipcMain.handle('plugin:tiktokCreatorHub:getSyncProgress', (_e, id: string) => creatorHubService.getSyncProgress(id))
  ipcMain.handle('plugin:tiktokCreatorHub:listSyncJobs', (_e, id: string) => creatorHubService.listSyncJobs(id))
  ipcMain.handle('plugin:tiktokCreatorHub:listSamples', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listSamples(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:updateSample', (_e, payload) => creatorHubService.updateSample(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:listCosts', (_e, shopId?: string) => creatorHubService.listCosts(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:sampleCosts', (_e, shopId?: string) => creatorHubService.sampleCosts(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:saveCost', (_e, payload) => creatorHubService.saveCost(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:removeCost', (_e, id: string) => creatorHubService.removeCost(id))
  ipcMain.handle('plugin:tiktokCreatorHub:getSettings', () => creatorHubService.getSettings())
  // 每天自动同步：和 AI 店长里是同一个开关
  const autoSync = async () => {
    const [{ aiManager }, { creatorAutoSync }] = await Promise.all([import('../modules/ai-manager/service'), import('../modules/ai-manager/creators')])
    return creatorAutoSync(await aiManager.settings())
  }
  ipcMain.handle('plugin:tiktokCreatorHub:getAutoSync', autoSync)
  ipcMain.handle('plugin:tiktokCreatorHub:saveAutoSync', async (_e, input: { on?: boolean; hour?: number }) => {
    const { contentHubService } = await import('../modules/content-hub/service')
    const { aiManager } = await import('../modules/ai-manager/service')
    const { creators } = await aiManager.settings()
    const hour = Math.round(Number(input?.hour))
    creatorHubRepo.saveSettings({ ...creatorHubRepo.getSettings(), autoSyncAlone: input?.on === true })
    await contentHubService.aiManagerSaveSettings({ creators: { ...creators, autoSync: input?.on === true, syncHour: hour >= 0 && hour <= 23 ? hour : creators.syncHour } })
    return autoSync()
  })
  ipcMain.handle('plugin:tiktokCreatorHub:saveSettings', (_e, payload) => creatorHubService.saveSettings(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:getFulfillment', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.getFulfillment(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:discoverCreators', async (_e, payload) => withLocalAvatars(await pageAsk('market-discover', () => creatorHubService.discoverCreators(payload))))
  // 第一期「找人」
  ipcMain.handle('plugin:tiktokCreatorHub:marketBrowse', async (_e, payload) => { cancelPageAsk('market'); return withLocalAvatars(await pageAsk('market', () => creatorHubService.marketBrowse(payload))) })
  ipcMain.handle('plugin:tiktokCreatorHub:marketMeta', (_e, payload) => creatorHubService.marketMeta(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:creatorPicks', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.creatorPicks(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:ownAccounts', () => creatorHubService.ownAccounts())
  ipcMain.handle('plugin:tiktokCreatorHub:setOwnAccount', (_e, payload) => creatorHubService.setOwnAccount(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:repeatCandidates', async (_e, shopId?: string) => withLocalAvatars(await creatorOutreachService.repeatCandidates(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:repeatStart', (_e, payload) => creatorOutreachService.repeatStart(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:marketPickStart', (_e, payload) => pageAsk('market-pick', () => creatorHubService.marketPickStart(payload)))
  ipcMain.handle('plugin:tiktokCreatorHub:marketPickProgress', (_e, shopId: string) => creatorHubService.marketPickProgress(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:marketWarm', (_e, shopId: string) => creatorHubService.marketWarm(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:marketPickStop', (_e, shopId: string) => creatorHubService.marketPickStop(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:marketPickResult', (_e, shopId: string) => withLocalAvatars(creatorHubService.marketPickResult(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:importStart', (_e, payload: { shopId: string; text: string }) => pageAsk('market-import', () => creatorHubService.importStart(payload)))
  ipcMain.handle('plugin:tiktokCreatorHub:importProgress', (_e, shopId: string) => withLocalAvatars(creatorHubService.importProgress(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:importStop', (_e, shopId: string) => creatorHubService.importStop(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:platformQuota', (_e, payload: { shopId: string; fresh?: boolean }) => pageAsk('market-quota', () => creatorHubService.platformQuota(payload.shopId, payload.fresh)))
  ipcMain.handle('plugin:tiktokCreatorHub:competitorCreators', () => creatorHubService.competitorCreators())
  ipcMain.handle('plugin:tiktokCreatorHub:importFileText', (_e, payload: { name: string; data: Uint8Array }) => creatorHubService.importFileText(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:saveToLibrary', (_e, payload) => creatorHubService.saveToLibrary(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:listLists', (_e, shopId?: string) => creatorHubService.listLists(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:createList', (_e, name: string) => creatorHubService.createList(name))
  ipcMain.handle('plugin:tiktokCreatorHub:renameList', (_e, payload: { id: string; name: string }) => creatorHubService.renameList(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:removeList', (_e, id: string) => creatorHubService.removeList(id))
  ipcMain.handle('plugin:tiktokCreatorHub:setListMembers', (_e, payload: { ids: string[]; listId: string; member: boolean }) => creatorHubService.setListMembers(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:listMyCreators', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listMyCreators(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:listMyCreatorsText', async (_e, shopId?: string) => rowsText(await creatorHubService.listMyCreators(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:listContacts', () => creatorHubService.listContacts())
  ipcMain.handle('plugin:tiktokCreatorHub:exportCreators', (_e, input) => creatorHubService.exportCreators(input))
  ipcMain.handle('plugin:tiktokCreatorHub:listPool', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listPool(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:setPoolStar', (_e, payload: { ids: string[]; starred: boolean }) => creatorHubService.setPoolStar(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:removePool', (_e, ids: string[]) => creatorHubService.removePool(ids))
  ipcMain.handle('plugin:tiktokCreatorHub:fetchContacts', (_e, payload) => pageAsk('market-discover', () => creatorHubService.fetchContacts(payload)))
  ipcMain.handle('plugin:tiktokCreatorHub:saveContact', (_e, payload) => creatorHubService.saveContact(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:logContact', (_e, payload) => creatorHubService.logContact(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:listTemplates', () => creatorHubService.listTemplates())
  ipcMain.handle('plugin:tiktokCreatorHub:saveTemplate', (_e, payload) => creatorHubService.saveTemplate(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:removeTemplate', (_e, id: string) => creatorHubService.removeTemplate(id))
  ipcMain.handle('plugin:tiktokCreatorHub:openCreatorBackend', (_e, payload: { shopId: string; creatorId: string }) => creatorHubService.openCreatorBackend(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:getCreatorDetail', async (_e, payload: { shopId: string; creatorId?: string; handle?: string }) => withLocalAvatars(await creatorHubService.getCreatorDetail(payload)))

  // ===== 邀约 / 私信 =====
  ipcMain.handle('plugin:tiktokCreatorHub:outreachSettings', () => creatorOutreachService.getSettings())
  ipcMain.handle('plugin:tiktokCreatorHub:outreachSaveSettings', (_e, payload) => creatorOutreachService.saveSettings(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachPlan', (_e, payload) => creatorOutreachService.plan(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachCreate', (_e, payload) => creatorOutreachService.create(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachList', (_e, shopId?: string) => creatorOutreachService.list(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachDetail', async (_e, id: string) => withLocalAvatars(await creatorOutreachService.detail(id)))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachPause', (_e, id: string) => creatorOutreachService.pause(id))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachResume', (_e, id: string) => creatorOutreachService.resume(id))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachFollow', (_e, id: string, on: boolean) => creatorOutreachService.setFollow(id, on === true))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachStop', (_e, id: string) => creatorOutreachService.stop(id))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachRetry', (_e, id: string) => creatorOutreachService.retryFailed(id))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachRemove', (_e, id: string) => creatorOutreachService.remove(id))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachVerified', (_e, shopId: string) => creatorOutreachService.verified(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachOpenVerify', (_e, shopId: string) => creatorOutreachService.openVerify(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachOpenChat', (_e, payload: { shopId: string; creatorId: string }) => creatorOutreachService.openChat(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachMarks', (_e, shopId?: string) => creatorOutreachService.marks(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachProducts', (_e, payload: { shopId: string; q?: string }) => creatorOutreachService.products(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachProductFacts', (_e, payload: import('../../shared/productFacts').ProductFactsInput) => productFacts(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachToday', (_e, shopId?: string) => creatorOutreachService.today(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachChinese', (_e, payload) => creatorOutreachService.chinese(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachRewrite', (_e, payload) => creatorOutreachService.rewrite(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachConversations', async (_e, shopId?: string) => withLocalAvatars(await creatorOutreachService.conversations(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:outreachFunnel', (_e, shopId?: string, days?: number) => creatorOutreachService.effect(shopId, days))
  // 第二期：邀约组
  ipcMain.handle('plugin:tiktokCreatorHub:groupsSummary', (_e, shopId: string) => creatorOutreachService.groupsSummary(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:groupsList', (_e, query) => creatorOutreachService.groupsList(query))
  ipcMain.handle('plugin:tiktokCreatorHub:groupsSync', (_e, shopId: string) => creatorOutreachService.groupsSync(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:groupsPreview', (_e, input) => creatorOutreachService.groupsPreview(input))
  ipcMain.handle('plugin:tiktokCreatorHub:groupsStart', (_e, input) => creatorOutreachService.groupsStart(input))
  ipcMain.handle('plugin:tiktokCreatorHub:fillPlan', (_e, input) => creatorOutreachService.fillPlan(input))
  ipcMain.handle('plugin:tiktokCreatorHub:fillStart', (_e, input) => creatorOutreachService.fillStart(input))
  // 样品（第三期）
  ipcMain.handle('plugin:tiktokCreatorHub:samplesReview', (_e, shopId?: string) => withLocalAvatars(withPlays(creatorOutreachService.samplesReview(shopId))))
  ipcMain.handle('plugin:tiktokCreatorHub:samplesRules', (_e, shopId: string) => creatorOutreachService.samplesRules(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:saveSamplesRules', (_e, shopId: string, input) => creatorOutreachService.saveSamplesRules(shopId, input))
  ipcMain.handle('plugin:tiktokCreatorHub:samplesRulesPreview', (_e, shopId: string, input) => creatorOutreachService.samplesRulesPreview(shopId, input))
  ipcMain.handle('plugin:tiktokCreatorHub:samplesStart', (_e, input) => creatorOutreachService.samplesStart(input))
  ipcMain.handle('plugin:tiktokCreatorHub:samplesRefresh', (_e, shopId: string) => creatorOutreachService.samplesRefresh(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:samplesShip', (_e, shopId?: string) => withLocalAvatars(creatorOutreachService.samplesShip(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:saveSamplesNudge', (_e, shopId: string, input) => creatorOutreachService.saveSamplesNudge(shopId, input))
  ipcMain.handle('plugin:tiktokCreatorHub:samplesNudge', (_e, input) => creatorOutreachService.samplesNudge(input))
  ipcMain.handle('plugin:tiktokCreatorHub:samplesEffect', async (_e, shopId?: string) => withLocalAvatars(await creatorOutreachService.samplesEffect(shopId)))
  // 收件箱（第四期）
  ipcMain.handle('plugin:tiktokCreatorHub:inboxList', (_e, query) => withLocalAvatars(inboxService.list(query)))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxRefresh', async (_e, shopId: string, quiet?: boolean, more?: boolean) => withLocalAvatars(await (quiet ? inboxService.refresh(shopId) : pageAsk('inbox-list', () => inboxService.refresh(shopId, more === true)))))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxThread', async (_e, payload) => {
    // 又点开了另一个聊天：前一个还在排队的就不读了
    if (!payload?.local) cancelPageAsk('inbox-thread')
    return withLocalAvatars(await pageAsk('inbox-thread', () => inboxService.thread(payload)))
  })
  ipcMain.handle('plugin:tiktokCreatorHub:inboxSuggest', (_e, payload) => inboxService.suggest(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxTranslate', (_e, payload) => inboxService.translate(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxSend', async (_e, payload) => withLocalAvatars(await pageAsk('inbox-send', () => inboxService.send(payload))))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxSetCategory', (_e, payload) => withLocalAvatars(inboxService.setCategory(payload)))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxArchive', (_e, payload) => withLocalAvatars(inboxService.archive(payload)))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxAutoSettings', (_e, shopId: string) => inboxService.autoSettings(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:saveInboxAutoSettings', (_e, shopId: string, input) => inboxService.saveAutoSettings(shopId, input))
  ipcMain.handle('plugin:tiktokCreatorHub:inboxSummary', (_e, shopId?: string) => inboxService.summary(shopId))
  // 第五期：一本账、名单、升降级、授权码
  ipcMain.handle('plugin:tiktokCreatorHub:creatorMoney', async (_e, payload) => await creatorMoneyService.report(payload || {}))
  ipcMain.handle('plugin:tiktokCreatorHub:creatorMoneyRows', async (_e, payload) => { const page = await creatorMoneyService.rows(payload); return payload?.by === 'product' ? page : { ...page, rows: withLocalAvatars(page.rows), own: page.own && withLocalAvatars(page.own) } })
  ipcMain.handle('plugin:tiktokCreatorHub:creatorMoneyMap', async (_e, payload) => await creatorMoneyService.map(payload || {}))
  ipcMain.handle('plugin:tiktokCreatorHub:ledgerList', async (_e, shopId?: string, days?: number) => { const page = await ledgerService.list(shopId, days); return { ...page, rows: withLocalAvatars(page.rows) } })
  ipcMain.handle('plugin:tiktokCreatorHub:ledgerListPacked', async (_e, shopId?: string, days?: number) => await ledgerService.listPacked(shopId, days))
  ipcMain.handle('plugin:tiktokCreatorHub:orderIndexProgress', () => creatorHubRepo.orderIndexProgress())
  ipcMain.handle('plugin:tiktokCreatorHub:ledgerDetail', async (_e, payload) => { const detail = await ledgerService.detail(payload); return detail ? { ...detail, row: withLocalAvatars(detail.row) } : null })
  ipcMain.handle('plugin:tiktokCreatorHub:levelRules', (_e, shopId: string) => ledgerService.rules(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:saveLevelRules', (_e, payload) => ledgerService.saveRules(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:previewLevelRules', async (_e, payload) => { const out = await ledgerService.previewRules(payload); return { ...out, up: withLocalAvatars(out.up), down: withLocalAvatars(out.down), block: withLocalAvatars(out.block) } })
  ipcMain.handle('plugin:tiktokCreatorHub:setRepeat', async (_e, payload) => {
    const out = ledgerService.setRepeat(payload)
    // 店长「达人」页的名单也跟着变
    ;(await import('../modules/ai-manager/service')).invalidateCreatorReport()
    return out
  })
  ipcMain.handle('plugin:tiktokCreatorHub:setLevel', (_e, payload) => ledgerService.setLevel(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:saveFilterList', (_e, payload) => ledgerService.saveFilterList(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:sparkList', (_e, shopId?: string) => ({ records: ledgerService.sparkList(shopId), worth: ledgerService.worth(shopId), auto: ledgerService.sparkAuto() }))
  ipcMain.handle('plugin:tiktokCreatorHub:sparkRequested', (_e, payload) => ledgerService.sparkRequested(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:sparkSetCode', (_e, payload) => ledgerService.sparkSetCode(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:sparkApply', (_e, payload) => ledgerService.sparkApply(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:saveSparkAuto', (_e, on: boolean) => ledgerService.saveSparkAuto(on))
  configureSparkAds((input) => gmvMaxWorkerClient.call('applySparkCode', [input]), () => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send('plugin:tiktokCreatorHub:sparkChanged')
  })
  inboxService.onChanged((payload) => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send('plugin:tiktokCreatorHub:inboxChanged', payload)
    void notifyReplies(getWindow, payload).catch((error) => console.warn('[inbox] notification failed', error))
  })
  creatorOutreachService.subscribe((payload) => {
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send('plugin:tiktokCreatorHub:outreachChanged', payload)
  })
  // 上次没发完的，等软件开稳了再接着发
  setTimeout(() => {
    try { creatorOutreachService.start() } catch (error) { console.error('[outreach] resume failed', error) }
    try { inboxService.start() } catch (error) { console.error('[inbox] start failed', error) }
    // 第一次整理订单要十几秒：开稳了就在后台线程做掉，不等用户点进来
    if (creatorHubRepo.listShops().length) void creatorHubRepo.warmOrderIndex().catch((error) => console.warn('[creator-hub] 订单索引没建成', error instanceof Error ? error.message : error))
  }, 20_000).unref?.()
}
