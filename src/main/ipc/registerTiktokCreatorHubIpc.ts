import type { IpcMain } from 'electron'
import type { CreatorHubSyncStage } from '../../shared/creatorHub'
import { creatorHubService } from '../modules/tiktok-creator-hub/service'
import { cnyRatesFor } from '../modules/money/rates'
import { withLocalAvatars } from '../modules/tiktok-creator-hub/avatarCache'

export function registerTiktokCreatorHubIpc(ipcMain: IpcMain) {
  ipcMain.handle('plugin:tiktokCreatorHub:listShops', () => creatorHubService.listShops())
  ipcMain.handle('plugin:tiktokCreatorHub:importCookies', (_e, payload) => creatorHubService.importCookies(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:verifyShop', (_e, id: string) => creatorHubService.verifyShop(id))
  ipcMain.handle('plugin:tiktokCreatorHub:renameShop', (_e, payload: { id: string; name: string }) => creatorHubService.renameShop(payload.id, payload.name))
  ipcMain.handle('plugin:tiktokCreatorHub:removeShop', (_e, id: string) => creatorHubService.removeShop(id))
  ipcMain.handle('plugin:tiktokCreatorHub:openBackend', (_e, payload: { id: string; path?: string }) => creatorHubService.openBackend(payload.id, payload.path))
  ipcMain.handle('plugin:tiktokCreatorHub:syncSamples', (_e, id: string) => creatorHubService.syncSamples(id))
  ipcMain.handle('plugin:tiktokCreatorHub:syncShop', (_e, payload: { id: string; stages?: CreatorHubSyncStage[] }) => creatorHubService.syncShop(payload.id, payload.stages?.length ? payload.stages : undefined))
  ipcMain.handle('plugin:tiktokCreatorHub:listVideos', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listVideos(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:listOrders', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listOrders(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:listCrm', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listCrm(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:saveProfile', (_e, payload) => creatorHubService.saveProfile(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:getOverview', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.getOverview(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:cnyRates', (_e, currencies: string[]) => cnyRatesFor(Array.isArray(currencies) ? currencies.map(String) : []))
  ipcMain.handle('plugin:tiktokCreatorHub:getSyncProgress', (_e, id: string) => creatorHubService.getSyncProgress(id))
  ipcMain.handle('plugin:tiktokCreatorHub:listSyncJobs', (_e, id: string) => creatorHubService.listSyncJobs(id))
  ipcMain.handle('plugin:tiktokCreatorHub:listSamples', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listSamples(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:updateSample', (_e, payload) => creatorHubService.updateSample(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:listCosts', (_e, shopId?: string) => creatorHubService.listCosts(shopId))
  ipcMain.handle('plugin:tiktokCreatorHub:saveCost', (_e, payload) => creatorHubService.saveCost(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:removeCost', (_e, id: string) => creatorHubService.removeCost(id))
  ipcMain.handle('plugin:tiktokCreatorHub:getSettings', () => creatorHubService.getSettings())
  ipcMain.handle('plugin:tiktokCreatorHub:saveSettings', (_e, payload) => creatorHubService.saveSettings(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:getFulfillment', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.getFulfillment(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:discoverCreators', async (_e, payload) => withLocalAvatars(await creatorHubService.discoverCreators(payload)))
  ipcMain.handle('plugin:tiktokCreatorHub:listPool', async (_e, shopId?: string) => withLocalAvatars(await creatorHubService.listPool(shopId)))
  ipcMain.handle('plugin:tiktokCreatorHub:setPoolStar', (_e, payload: { ids: string[]; starred: boolean }) => creatorHubService.setPoolStar(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:removePool', (_e, ids: string[]) => creatorHubService.removePool(ids))
  ipcMain.handle('plugin:tiktokCreatorHub:fetchContacts', (_e, payload) => creatorHubService.fetchContacts(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:saveContact', (_e, payload) => creatorHubService.saveContact(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:logContact', (_e, payload) => creatorHubService.logContact(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:listTemplates', () => creatorHubService.listTemplates())
  ipcMain.handle('plugin:tiktokCreatorHub:saveTemplate', (_e, payload) => creatorHubService.saveTemplate(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:removeTemplate', (_e, id: string) => creatorHubService.removeTemplate(id))
  ipcMain.handle('plugin:tiktokCreatorHub:openCreatorBackend', (_e, payload: { shopId: string; creatorId: string }) => creatorHubService.openCreatorBackend(payload))
  ipcMain.handle('plugin:tiktokCreatorHub:getCreatorDetail', async (_e, payload: { shopId: string; creatorId?: string; handle?: string }) => withLocalAvatars(await creatorHubService.getCreatorDetail(payload)))
}
