import type { OutreachChange, OutreachConversation, OutreachFunnel, OutreachKind, OutreachMark, OutreachPlan, OutreachPlanInput, OutreachProductList, OutreachSettings, OutreachStartInput, OutreachTaskDetail, OutreachTaskRow } from '../shared/creatorOutreach'
import type { MuseAccount, MuseCreateInput, MuseJob, MusePromptKind, MusePromptVersion, MuseQueue, MuseSettings } from '../main/modules/muse-creative-studio/types'
import type { BrandCopy, BrandCreateInput, BrandItemView, BrandLiveRow, BrandKit, BrandKitInput, BrandTemplate, BrandTemplatesState } from '../shared/brandTemplates'
import type { BrandLineup } from '../shared/brandLineup'
import type { ImageAdviceResult, ImageLookRow } from '../shared/imageResults'
import type { ChangeKind, ChangePlan, CopyInput, CopyMode, CopyPlan, CopyTarget, EditBatch, InfoChoices, InfoPlan, InfoValues, RemovedRow, SkuChangeInput, DetailChangeInput, DetailIdea, DetailRow, TitleChangeInput, TitleIdea, TitleRewriteInput } from '../shared/storeEdits'
import type { SheetApply, SheetLang, SheetPlan } from '../shared/storeSheet'
import type { IdentityQueue, StoreCounts, StorePage, StoreProductRow, StoreQuery, StoreShop, StyleListRow } from '../shared/storeProducts'
import type { ListingAttribute, ListingCategoryOption, ListingDraftView, ListingOptions, ListingShopOption, ListingStage } from '../shared/listingDraft'
import type { ListingDraftPatch } from '../main/modules/listing-drafts/service'
import type { LaunchCreateInput, LaunchDetailCopy, LaunchJob, LaunchJobStatus, LaunchMarket, LaunchPhotoGroup, LaunchStage, LaunchVideoEngine } from '../shared/productLaunch'
import type { LaunchPublishPlan, LaunchPublishSettingsView } from '../shared/productLaunchPublish'
import type { OwnAiClaudePatch, OwnAiStatus } from '../shared/ownAi'
import type { ChatApprovalApi } from '../shared/chatApproval'
import type { MovingApi } from '../shared/moving'
import type { ViralClipOutcome, ViralShootJob } from '../shared/viralShoot'
import type { StoryVideoApi } from '../shared/storyVideo'
import type { SceneSwapBatch, SceneSwapCreateInput, SceneSwapInfo, SceneSwapScene, SwapModel } from '../shared/sceneSwap'
import type { MatrixAccountSettings } from '../shared/publishMatrix'
import type { PublishProfitReport } from '../shared/publishProfit'
type WarmupStatus = Record<string, { today?: import('../main/modules/tiktok-publisher/geelarkWarmup').WarmupLog; doneDays: number }>
type GeelarkStatus = { configured: boolean; baseUrl: string; appId: string; maskedKey: string; maskedToken: string; platforms: Array<'tiktok' | 'youtube' | 'instagram' | 'facebook'> }
type RadarState = { competitors: import('../shared/competitorRadar').RadarCompetitor[]; breakouts: import('../shared/competitorRadar').RadarBreakout[]; lastRunAt?: number; refreshing: boolean }
type AutopilotToday = { settings: import('../shared/autopilot').AutopilotSettings; day: import('../shared/autopilot').AutopilotDay | null; used: number }
type CreativeGeneJob = { productId: string; running: boolean; total: number; done: number; failed: number; current?: string; stage?: 'downloading' | 'analyzing'; finishedAt?: number; lastError?: string }
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { CapabilityStoredProviderKey, ChatPlatformProfile, ImagePlatformProfile, PlatformProfile } from '../shared/platformSettings'
import { storageCleanupConfirmation, type StorageCategoryId } from '../shared/storageManagement'
import type { CreatorHubContact, CreatorHubContactChannel, CreatorHubContactInput, CreatorHubFetchContactsResult, CreatorHubMessageTemplate, CreatorHubCreatorDetail,CreatorHubDiscoverQuery, CreatorHubDiscoverResult, CreatorHubPoolRow, CreatorHubCreatorProfile, CreatorHubCrmRow,CreatorHubFulfillmentReport, CreatorHubImportCookiesInput, CreatorHubOrder, CreatorHubOverview, CreatorHubProductCost, CreatorHubSample, CreatorHubSettings, CreatorHubShop, CreatorHubSyncJob, CreatorHubSyncProgress, CreatorHubSyncStage, CreatorHubVideo } from '../shared/creatorHub'
import type { CreatorHubExclusions, CreatorHubExportInput, CreatorHubImportProgress, CreatorHubList, CreatorHubListSummary, CreatorHubMarketPage, CreatorHubMarketQuery, CreatorHubMyRow, CreatorHubPickProgress, CreatorHubCompetitorShop } from '../shared/creatorHubFind'
import type { MorningReport, ReportSettings } from '../shared/shopAnalysis'
import type { CodeImportPreview, CodeStatsDetail, CodeStatsOverview } from '../shared/productCodeStats'
import type { LiveAccount, LiveOverview, LiveSyncState } from '../shared/liveAccounts'
import type { ProductCodeLink, ProductCodeOverview } from '../shared/productCode'
import type { ShopReport, ShopsOverview, SiAddMoveInput, SiDashboard, SiMappingRow, SiSettings, SiShop, SiStockMove, SiSyncProgress, SiSkuSettings } from '../shared/sellerInventory'
import type { PcOverview } from '../shared/productCards'
import type {
  SourcingOrigin, SourcingProfile, SourcingRun, SourcingRunDetail, SourcingSettings, SourcingSource, SourcingSourceKind,
  SourcingSourcePreview, SourcingTags, SourcingWriteBackInput, SourcingWriteBackResult,
  SourcingDataCost, SourcingTrendItem, SourcingTrendPlatform, PageLoginStatus,
} from '../shared/sourcingPick'
import type { JustoneUsageSummary } from '../shared/justone'
import type { BattleRun, BattleShopCandidate, FastmossStatus } from '../shared/shopBattle'
import type { BattleDirectionDraft } from '../shared/shopBattleDirection'
import type { ProductResearchFirewall, ProductResearchPairing, ProductResearchSnapshot, ProductResearchTask, ProductResearchScheme, ProductResearchSchemeState } from '../shared/productResearch'
import type { CloudLicenseStatus } from '../main/lib/cloudLicense'
import type { TeamLogPage, TeamLogQuery, TeamMember, TeamMemberInput, TeamMemberPatch, TeamOverview, TeamPermissions, TeamRequest, TeamRole } from '../shared/cloud/team'
import type { CloudSyncStatus } from '../main/modules/cloud-sync/service'
import type { CloudDevice, CloudMeResponse, CloudOrder, CloudPage, CloudPayChannel, CloudPlansResponse } from '../shared/cloud/types'
import type { CloudRedeemResult } from '../shared/cloud/client'
import type { CreditsResponse, PricingResponse } from '../shared/cloud/billing'

type CloudIpcResult<T> = ({ ok: true } & T) | { ok: false; error: string; code: string; details?: unknown }
type CloudActivation = { ok: true } | { ok: false; reason: CloudLicenseStatus['reason']; message: string; devices?: CloudDevice[]; maxDevices?: number }
type CloudAuthResult = { status: CloudLicenseStatus; activation: CloudActivation }


function normalizeFilePickerOptions(opts?: { title?: string; filters?: Electron.FileFilter[]; multiple?: boolean }) {
  return {
    ...(typeof opts?.title === 'string' ? { title: opts.title } : {}),
    ...(typeof opts?.multiple === 'boolean' ? { multiple: opts.multiple } : {}),
    ...(Array.isArray(opts?.filters) ? {
      filters: opts.filters.map((filter) => ({
        name: String(filter?.name || ''),
        extensions: Array.isArray(filter?.extensions) ? filter.extensions.map((extension) => String(extension)) : [],
      })),
    } : {}),
  }
}


const api = {
  sourcingPick: {
    getSettings: () => ipcRenderer.invoke('sourcingPick:getSettings') as Promise<SourcingSettings>,
    saveSettings: (input: { feishuAppId?: string; feishuAppSecret?: string }) => ipcRenderer.invoke('sourcingPick:saveSettings', input) as Promise<SourcingSettings>,
    listProfiles: () => ipcRenderer.invoke('sourcingPick:listProfiles') as Promise<SourcingProfile[]>,
    saveProfile: (input: Partial<SourcingProfile> & { name: string }) => ipcRenderer.invoke('sourcingPick:saveProfile', input) as Promise<SourcingProfile>,
    deleteProfile: (id: string) => ipcRenderer.invoke('sourcingPick:deleteProfile', id) as Promise<boolean>,
    extractTags: (input: { sampleImages: string[]; description: string }) => ipcRenderer.invoke('sourcingPick:extractTags', input) as Promise<SourcingTags>,
    previewSource: (input: { kind: SourcingSourceKind; input: string; options?: SourcingSource['options'] }) => ipcRenderer.invoke('sourcingPick:previewSource', input) as Promise<SourcingSourcePreview>,
    estimate: (input: { source: SourcingSource; maxPrice?: number; excludeFactories: string[] }) =>
      ipcRenderer.invoke('sourcingPick:estimate', input) as Promise<{ total: number; afterFilter: number; aiCalls: number; data?: { calls: number; fen: number; points: number } }>,
    trendSearch: (input: { platform: SourcingTrendPlatform; keyword: string; region?: string; next?: Record<string, string> }) =>
      ipcRenderer.invoke('sourcingPick:trendSearch', input) as Promise<{ items: SourcingTrendItem[]; next?: Record<string, string>; cost: { fen: number; points: number; cached: boolean } }>,
    trendSamples: (urls: string[]) => ipcRenderer.invoke('sourcingPick:trendSamples', urls) as Promise<string[]>,
    dataUsage: () =>
      ipcRenderer.invoke('sourcingPick:dataUsage') as Promise<{
        ready: boolean
        loggedIn: boolean
        local: JustoneUsageSummary
        account: JustoneUsageSummary | null
        pointsPerYuan: number
        spentRuns: SourcingDataCost
      }>,
    listRuns: () => ipcRenderer.invoke('sourcingPick:listRuns') as Promise<SourcingRun[]>,
    getRun: (runId: string) => ipcRenderer.invoke('sourcingPick:getRun', runId) as Promise<SourcingRunDetail>,
    start: (input: { profileId: string; source: SourcingSource; origin?: SourcingOrigin }) => ipcRenderer.invoke('sourcingPick:start', input) as Promise<SourcingRun>,
    resume: (runId: string) => ipcRenderer.invoke('sourcingPick:resume', runId) as Promise<SourcingRun>,
    refill: (runId: string, limit?: number) => ipcRenderer.invoke('sourcingPick:refill', runId, limit) as Promise<SourcingRun>,
    cancel: (runId: string) => ipcRenderer.invoke('sourcingPick:cancel', runId) as Promise<boolean>,
    feiguaStatus: () => ipcRenderer.invoke('sourcingPick:feiguaStatus') as Promise<PageLoginStatus>,
    checkFeigua: () => ipcRenderer.invoke('sourcingPick:checkFeigua') as Promise<PageLoginStatus>,
    openFeiguaLogin: () => ipcRenderer.invoke('sourcingPick:openFeiguaLogin') as Promise<PageLoginStatus>,
    chanmamaStatus: () => ipcRenderer.invoke('sourcingPick:chanmamaStatus') as Promise<PageLoginStatus>,
    checkChanmama: () => ipcRenderer.invoke('sourcingPick:checkChanmama') as Promise<PageLoginStatus>,
    openChanmamaLogin: () => ipcRenderer.invoke('sourcingPick:openChanmamaLogin') as Promise<PageLoginStatus>,
    importChanmamaCookies: (text: string) => ipcRenderer.invoke('sourcingPick:importChanmamaCookies', text) as Promise<PageLoginStatus>,
    renameRun: (runId: string, name: string) => ipcRenderer.invoke('sourcingPick:renameRun', runId, name) as Promise<SourcingRun>,
    removeRun: (runId: string) => ipcRenderer.invoke('sourcingPick:removeRun', runId) as Promise<boolean>,
    setPicked: (runId: string, ids: string[], picked: boolean) => ipcRenderer.invoke('sourcingPick:setPicked', runId, ids, picked) as Promise<SourcingRunDetail>,
    pickTop: (runId: string, n: number) => ipcRenderer.invoke('sourcingPick:pickTop', runId, n) as Promise<SourcingRunDetail>,
    markTop: (runId: string, k: number) => ipcRenderer.invoke('sourcingPick:markTop', runId, k) as Promise<SourcingRunDetail>,
    exportExcel: (runId: string) => ipcRenderer.invoke('sourcingPick:exportExcel', runId) as Promise<{ path: string; fileName: string; count: number }>,
    writeBack: (input: SourcingWriteBackInput) => ipcRenderer.invoke('sourcingPick:writeBack', input) as Promise<SourcingWriteBackResult>,
    addToResearch: (runId: string) => ipcRenderer.invoke('sourcingPick:addToResearch', runId) as Promise<{ schemeId: string; count: number }>,
  },
  /** 竞店分析：读用户自己登录的 FastMoss 页面，只在桌面端有 */
  shopBattle: {
    status: () => ipcRenderer.invoke('shopBattle:status') as Promise<FastmossStatus>,
    checkLogin: () => ipcRenderer.invoke('shopBattle:checkLogin') as Promise<FastmossStatus>,
    openLogin: () => ipcRenderer.invoke('shopBattle:openLogin') as Promise<FastmossStatus>,
    openShopPage: (sellerId: string) => ipcRenderer.invoke('shopBattle:openShopPage', sellerId) as Promise<FastmossStatus>,
    searchShops: (input: { text: string; region: string }) => ipcRenderer.invoke('shopBattle:searchShops', input) as Promise<BattleShopCandidate[]>,
    listRuns: () => ipcRenderer.invoke('shopBattle:listRuns') as Promise<BattleRun[]>,
    getRun: (runId: string) => ipcRenderer.invoke('shopBattle:getRun', runId) as Promise<BattleRun>,
    start: (input: { region: string; shops: Array<{ sellerId: string; name: string; avatar?: string }> }) => ipcRenderer.invoke('shopBattle:start', input) as Promise<BattleRun>,
    resume: (runId: string) => ipcRenderer.invoke('shopBattle:resume', runId) as Promise<BattleRun>,
    retryShop: (runId: string, sellerId: string) => ipcRenderer.invoke('shopBattle:retryShop', runId, sellerId) as Promise<BattleRun>,
    cancel: (runId: string) => ipcRenderer.invoke('shopBattle:cancel', runId) as Promise<boolean>,
    removeRun: (runId: string) => ipcRenderer.invoke('shopBattle:removeRun', runId) as Promise<boolean>,
    makeDirections: (runId: string) => ipcRenderer.invoke('shopBattle:makeDirections', runId) as Promise<BattleRun>,
    useDirection: (runId: string, input: BattleDirectionDraft) => ipcRenderer.invoke('shopBattle:useDirection', runId, input) as Promise<{ run: BattleRun; profileId: string }>,
    exportPdf: (input: { html: string; fileName: string }) => ipcRenderer.invoke('shopBattle:exportPdf', input) as Promise<{ path: string } | null>,
  },
  productResearch: {
    snapshot: (schemeId?: string) => ipcRenderer.invoke('productResearch:snapshot', schemeId) as Promise<ProductResearchSnapshot>,
    createPairing: () => ipcRenderer.invoke('productResearch:createPairing') as Promise<ProductResearchPairing>,
    firewallStatus: () => ipcRenderer.invoke('productResearch:firewallStatus') as Promise<ProductResearchFirewall>,
    allowFirewall: () => ipcRenderer.invoke('productResearch:allowFirewall') as Promise<ProductResearchFirewall>,
    createTask: (payload: { keyword: string; schemeId?: string; sort: 'comprehensive' | 'sales'; targetCount: number }) =>
      ipcRenderer.invoke('productResearch:createTask', payload) as Promise<ProductResearchTask>,
    cancelTask: (taskId: string) => ipcRenderer.invoke('productResearch:cancelTask', taskId) as Promise<ProductResearchTask | undefined>,
    removeTask: (taskId: string) => ipcRenderer.invoke('productResearch:removeTask', taskId) as Promise<boolean>,
    removeResult: (resultId: string, schemeId?: string) => ipcRenderer.invoke('productResearch:removeResult', { resultId, schemeId }) as Promise<boolean>,
    removeResults: (resultIds: string[], schemeId?: string) => ipcRenderer.invoke('productResearch:removeResults', { resultIds, schemeId }) as Promise<number>,
    clearResults: (schemeId?: string) => ipcRenderer.invoke('productResearch:clearResults', schemeId) as Promise<number>,
    createScheme: (payload: { name: string; need: string; market: string; keywords: string[]; note?: string }) => ipcRenderer.invoke('productResearch:createScheme', payload) as Promise<ProductResearchScheme>,
    listSchemes: () => ipcRenderer.invoke('productResearch:listSchemes') as Promise<ProductResearchScheme[]>,
    updateScheme: (id: string, patch: any) => ipcRenderer.invoke('productResearch:updateScheme', id, patch) as Promise<ProductResearchScheme | null>,
    deleteScheme: (id: string) => ipcRenderer.invoke('productResearch:deleteScheme', id) as Promise<boolean>,
    getSchemeState: (id: string) => ipcRenderer.invoke('productResearch:getSchemeState', id) as Promise<ProductResearchSchemeState | null>,
    saveSchemeState: (id: string, patch: Partial<ProductResearchSchemeState>) => ipcRenderer.invoke('productResearch:saveSchemeState', id, patch) as Promise<boolean>,
  },
  assetLibrary: {
    list: (payload?: { query?: string; type?: 'all' | 'image' | 'video'; folderId?: string | null }) => ipcRenderer.invoke('assetLibrary:list', payload),
    upload: (folderId?: string | null) => ipcRenderer.invoke('assetLibrary:upload', folderId),
    importPaths: (payload: { paths: string[]; folderId?: string | null }) => ipcRenderer.invoke('assetLibrary:importPaths', payload),
    listFolders: (parentId?: string | null) => ipcRenderer.invoke('assetLibrary:listFolders', parentId),
    listAllFolders: () => ipcRenderer.invoke('assetLibrary:listAllFolders'),
    getFolderPath: (folderId?: string | null) => ipcRenderer.invoke('assetLibrary:getFolderPath', folderId),
    createFolder: (payload: { name: string; parentId?: string | null }) => ipcRenderer.invoke('assetLibrary:createFolder', payload),
    renameFolder: (payload: { id: string; name: string }) => ipcRenderer.invoke('assetLibrary:renameFolder', payload),
    removeFolder: (id: string) => ipcRenderer.invoke('assetLibrary:removeFolder', id),
    moveAssets: (payload: { ids: string[]; folderId?: string | null }) => ipcRenderer.invoke('assetLibrary:moveAssets', payload),
    copyAssets: (payload: { ids: string[]; folderId?: string | null }) => ipcRenderer.invoke('assetLibrary:copyAssets', payload),
    renameAsset: (payload: { id: string; name: string }) => ipcRenderer.invoke('assetLibrary:renameAsset', payload),
    removeMany: (ids: string[]) => ipcRenderer.invoke('assetLibrary:removeMany', ids),
    moveFolder: (payload: { id: string; parentId?: string | null }) => ipcRenderer.invoke('assetLibrary:moveFolder', payload),
    folderStats: (id: string) => ipcRenderer.invoke('assetLibrary:folderStats', id),
    trashAssets: (ids: string[]) => ipcRenderer.invoke('assetLibrary:trashAssets', ids),
    trashFolder: (id: string) => ipcRenderer.invoke('assetLibrary:trashFolder', id),
    listTrash: () => ipcRenderer.invoke('assetLibrary:listTrash'),
    restoreTrash: (payload: { kind: 'asset' | 'folder'; id: string }) => ipcRenderer.invoke('assetLibrary:restoreTrash', payload),
    purgeTrash: (payload?: { kind?: 'asset' | 'folder'; id?: string }) => ipcRenderer.invoke('assetLibrary:purgeTrash', payload),
    audit: (repair?: boolean) => ipcRenderer.invoke('assetLibrary:audit', repair),
    exportBackup: () => ipcRenderer.invoke('assetLibrary:exportBackup'),
    remove: (id: string) => ipcRenderer.invoke('assetLibrary:remove', id),
    updateUsageStatus: (payload: { id: string; pluginId: string; usageStatus: 'used' | 'unused' }) => ipcRenderer.invoke('assetLibrary:updateUsageStatus', payload),
    thumbnail: (id: string) => ipcRenderer.invoke('assetLibrary:thumbnail', id),
    editImage: (payload: { id: string; input: import('../shared/assetLibrary').AssetImageEditInput }) => ipcRenderer.invoke('assetLibrary:editImage', payload),
    createUploadSession: () => ipcRenderer.invoke('assetLibrary:createUploadSession'),
  },
  getPaths: () => ipcRenderer.invoke('app:getPaths'),
  getWebApiInfo: () => ipcRenderer.invoke('app:getWebApiInfo'),
  setUiLocale: (locale: string) => ipcRenderer.invoke('app:setUiLocale', locale),
  getUiLocale: () => ipcRenderer.invoke('app:getUiLocale'),
  storage: {
    getOverview: () => ipcRenderer.invoke('storage:getOverview'),
    getCategory: (categoryId: StorageCategoryId, force = false) => ipcRenderer.invoke('storage:getCategory', {
      categoryId,
      force: Boolean(force),
    }),
    cleanup: (categoryId: StorageCategoryId, challenge = '') => ipcRenderer.invoke('storage:cleanup', {
      categoryId,
      confirmation: storageCleanupConfirmation(categoryId),
      challenge: String(challenge || ''),
    }),
  },

  pickFiles: (opts?: { title?: string; filters?: Electron.FileFilter[]; multiple?: boolean }) =>
    ipcRenderer.invoke('fs:pickFiles', normalizeFilePickerOptions(opts)),
  pickDir: (opts: { title?: string }) => ipcRenderer.invoke('fs:pickDir', opts),
  productWatermark: {
    /** ownerComputer：成员做上架时要店主电脑上的模板 */
    listTemplates: (from?: { ownerComputer: true }) => ipcRenderer.invoke('productWatermark:listTemplates', from),
    saveTemplate: (payload: { filePath: string; name: string }) => ipcRenderer.invoke('productWatermark:saveTemplate', payload),
    renameTemplate: (payload: { id: string; name: string }) => ipcRenderer.invoke('productWatermark:renameTemplate', payload),
    deleteTemplate: (id: string) => ipcRenderer.invoke('productWatermark:deleteTemplate', id),
    processBatch: (payload: { templateId: string; sourcePaths: string[]; outputDir: string }) => ipcRenderer.invoke('productWatermark:processBatch', payload),
  },
  pathExists: (input: { path: string }) => ipcRenderer.invoke('fs:pathExists', input) as Promise<boolean>,
  describeFiles: (paths: string[]) => ipcRenderer.invoke(
    'fs:describeFiles',
    Array.isArray(paths) ? paths.map((path) => String(path)) : [],
  ) as Promise<Array<{
    path: string
    exists: boolean
    isFile: boolean
    size: number
    modifiedAt: number
  }>>,
  stageAttachment: (input: { name: string; base64: string }) => ipcRenderer.invoke('fs:stageAttachment', {
    name: String(input?.name || 'attachment.bin'),
    base64: String(input?.base64 || ''),
  }) as Promise<{ path: string; name: string; size: number }>,
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  saveFileAs: (input: { sourcePath: string; defaultFileName?: string; title?: string }) =>
    ipcRenderer.invoke('fs:saveFileAs', input) as Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>,
  readFileAsBase64: (input: { path: string }) => ipcRenderer.invoke('fs:readFileAsBase64', input),
  collectVideoFilesFromDrop: (roots: string[]) =>
    ipcRenderer.invoke('fs:collectVideoFilesFromDrop', roots) as Promise<string[]>,

  luts: {
    list: () =>
      ipcRenderer.invoke('luts:list') as Promise<Array<{ fileName: string; displayName: string }>>,
  },

  style: {
    analyzeVideos: (payload: { dir?: string }) =>
      ipcRenderer.invoke('style:analyzeVideos', payload) as Promise<{
        summary: {
          sourceDir: string
          fileCount: number
          sampledForCut: number
          durationAvgSec: number
          durationMedianSec: number
          durationMinSec: number
          durationMaxSec: number
          fpsAvg: number
          mainResolution: string
          vBitrateAvgKbps: number
          audioPresentRate: number
          cutsPer10sAvg: number
          cutTendency: 'steady_single_shot' | 'mixed' | 'fast_cut'
        }
        suggestedTemplatePayload: any
      }>,
  },

  clone: {
    debugLog: (payload: { message: string; level?: 'info' | 'error' }) =>
      ipcRenderer.invoke('clone:debugLog', payload),
    describePromptTemplates: () => ipcRenderer.invoke('clone:describePromptTemplates'),
    listPromptTemplates: (payload: { kind: string; productType?: string }) =>
      ipcRenderer.invoke('clone:listPromptTemplates', payload),
    listActivePromptTemplateScopes: (payload: { kind: string }) =>
      ipcRenderer.invoke('clone:listActivePromptTemplateScopes', payload),
    savePromptTemplate: (payload: { id?: string; kind: string; productType?: string; name?: string; prompt: string }) =>
      ipcRenderer.invoke('clone:savePromptTemplate', payload),
    activatePromptTemplate: (payload: { id: string; kind: string; productType?: string }) =>
      ipcRenderer.invoke('clone:activatePromptTemplate', payload),
    rollbackPromptTemplate: (payload: { id: string; kind: string; productType?: string }) =>
      ipcRenderer.invoke('clone:rollbackPromptTemplate', payload),
    removePromptTemplate: (payload: { id: string }) => ipcRenderer.invoke('clone:removePromptTemplate', payload),
    createDraftProject: (payload?: {
      locale?: 'vi-VN' | 'zh-CN'
      strength?: 'structure'
      title?: string
      description?: string
      runMode?: 'auto' | 'manual'
    }) =>
      ipcRenderer.invoke('clone:createDraftProject', payload ?? {}),
    updateProjectMeta: (payload: { cloneProjectId: string; title?: string; description?: string }) =>
      ipcRenderer.invoke('clone:updateProjectMeta', payload),
    applySubtitleVideoToProject: (payload: {
      cloneProjectId: string
      subtitleVideoPath: string
      subtitleCoverImagePath?: string
    }) => ipcRenderer.invoke('clone:applySubtitleVideoToProject', payload),
    generateSubtitleVideosForProjects: (payload: {
      name: string
      sourceItems: Array<{
        id: string
        sourceType: 'upload' | 'clone_final'
        sourceVideoPath: string
        sourceProjectId?: string
        sourceProjectTitle?: string
        fileName: string
        coverImagePath?: string
      }>
      subtitleMode?: 'static_title' | 'timed_caption' | 'hybrid'
      subtitleSource?: 'whisper_compatible' | 'manual'
      exportEngine?: 'capcut_mate' | 'ass_fallback'
      titleRenderMode?: 'overlay_image' | 'ass_text'
      titleConfig?: {
        strategy?: 'single_for_all' | 'random_pool'
        singleText?: string
        titlePool?: string[]
      }
      titleItems?: Array<{ sourceItemId: string; text: string; updatedAt: number }>
      overlayImageConfig?: {
        canvasWidth?: number
        canvasHeight?: number
        fontName?: string
        fontSize?: number
        fontColor?: string
        strokeColor?: string
        strokeWidth?: number
        shadowColor?: string
        shadowBlur?: number
        position?: 'top' | 'center' | 'bottom'
        safeMargin?: number
        textAlign?: 'left' | 'center' | 'right'
        maxLines?: number
        maxWidthRatio?: number
        lineGap?: number
        bottomMargin?: number
      }
      captionStyle?: {
        fontName?: string
        fontSize?: number
        fontColor?: string
        strokeColor?: string
        strokeWidth?: number
        shadowColor?: string
        shadowBlur?: number
        position?: 'top' | 'center' | 'bottom'
        safeMargin?: number
        textAlign?: 'left' | 'center' | 'right'
        maxLines?: number
        maxWidthRatio?: number
        lineGap?: number
        bottomMargin?: number
      }
      layoutPolicy?: {
        maxLines?: number
        maxWidthRatio?: number
        reflowStrategy?: 'balanced' | 'punctuation'
        avoidPosition?: 'auto' | 'top' | 'bottom'
      }
    }) => ipcRenderer.invoke('clone:generateSubtitleVideosForProjects', payload),
    revertSubtitleVideoFromProject: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:revertSubtitleVideoFromProject', payload),
    updateProjectRenderHints: (payload: {
      cloneProjectId: string
      aspectRatio?: '9:16' | '16:9'
      resolution?: '720x1280' | '1280x720' | '1080x1920' | '1920x1080'
    }) => ipcRenderer.invoke('clone:updateProjectRenderHints', payload),
    listCloneGroups: () =>
      ipcRenderer.invoke('clone:listCloneGroups'),
    createCloneGroup: (payload: { name: string }) =>
      ipcRenderer.invoke('clone:createCloneGroup', payload),
    renameCloneGroup: (payload: { groupId: string; name: string }) =>
      ipcRenderer.invoke('clone:renameCloneGroup', payload),
    removeCloneGroup: (payload: { groupId: string }) =>
      ipcRenderer.invoke('clone:removeCloneGroup', payload),
    assignCloneProjectsToGroup: (payload: { cloneProjectIds: string[]; groupId?: string }) =>
      ipcRenderer.invoke('clone:assignCloneProjectsToGroup', payload),
    bindProjectReferenceVideo: (payload: { cloneProjectId: string; videoPath: string }) =>
      ipcRenderer.invoke('clone:bindProjectReferenceVideo', payload),
    listProjectSummaries: (payload?: { query?: string; status?: string; archived?: boolean }) =>
      ipcRenderer.invoke('clone:listProjectSummaries', payload ?? {}),
    getProjectSummary: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:getProjectSummary', payload),
    createBlueprint: (payload: { videoPath: string; locale?: 'vi-VN' | 'zh-CN'; strength?: 'structure'; cloneProjectId?: string }) =>
      ipcRenderer.invoke('clone:createBlueprint', payload),
    analyzeReference: (payload: { videoPath: string; locale?: 'vi-VN' | 'zh-CN'; strength?: 'structure' }) =>
      ipcRenderer.invoke('clone:analyzeReference', payload),
    expandCommercialPrompt: (payload: { cloneProjectId: string; prompt?: string; sceneHint?: string; styleHint?: string }) =>
      ipcRenderer.invoke('clone:expandCommercialPrompt', payload),
    prepareMaterials: (payload: {
      cloneProjectId: string
      productType?: 'earrings' | 'necklace' | 'ring' | 'bracelet' | 'phone_case' | 'clothes' | 'bag' | 'shoes' | 'toy' | 'general'
      productPoints?: string
      productReferenceImagePaths?: string[]
      generateModelPack?: boolean
      forceRegenerateModelPack?: boolean
    }) => ipcRenderer.invoke('clone:prepareMaterials', payload),
    saveProjectProductImages: (payload: {
      cloneProjectId: string
      productReferenceImagePaths?: string[]
    }) => ipcRenderer.invoke('clone:saveProjectProductImages', payload),
    bindProjectProduct: (payload: {
      cloneProjectId: string
      productId: string
    }) => ipcRenderer.invoke('clone:bindProjectProduct', payload),
    generateVariants: (payload: {
      cloneProjectId: string
      targetProductId?: string
      variantsPerShot?: number
    }) => ipcRenderer.invoke('clone:generateVariants', payload),
    generateScriptVariants: (payload: {
      cloneProjectId: string
      variantCount: number
    }) => ipcRenderer.invoke('clone:generateScriptVariants', payload),
    selectScriptVariant: (payload: {
      cloneProjectId: string
      variantId: string
    }) => ipcRenderer.invoke('clone:selectScriptVariant', payload),
    generateStoryboardGrids: (payload: {
      cloneProjectId: string
      productReferenceImagePaths?: string[]
      selectedModelIdentityId?: string
    }) => ipcRenderer.invoke('clone:generateStoryboardGrids', payload),
    generateShotVideosFromStoryboard: (payload: {
      cloneProjectId: string
      maxAutoRetryPerShot?: number
    }) => ipcRenderer.invoke('clone:generateShotVideosFromStoryboard', payload),
    autoRunToStoryboardVideos: (payload: {
      cloneProjectId: string
      variantCount?: number
      selectedModelIdentityId?: string
      productReferenceImagePaths?: string[]
      autoBindModelPack?: boolean
    }) => ipcRenderer.invoke('clone:autoRunToStoryboardVideos', payload),
    replaceShotVideo: (payload: {
      cloneProjectId: string
      shotId: string
      videoPath: string
    }) => ipcRenderer.invoke('clone:replaceShotVideo', payload),
    listShotAlternatives: (payload: { cloneProjectId: string }) => ipcRenderer.invoke('clone:listShotAlternatives', payload),
    useShotAlternative: (payload: { cloneProjectId: string; shotId: string; ref: string }) => ipcRenderer.invoke('clone:useShotAlternative', payload),
    sendProjectToCreative: (payload: { cloneProjectId: string }) => ipcRenderer.invoke('clone:sendProjectToCreative', payload),
    sendShotToCreative: (payload: { cloneProjectId: string; shotId: string }) => ipcRenderer.invoke('clone:sendShotToCreative', payload),
    sendShotToMuse: (payload: { cloneProjectId: string; shotId: string }) => ipcRenderer.invoke('clone:sendShotToMuse', payload),
    composeCloneVideo: (payload: {
      cloneProjectId: string
      outputDir?: string
    }) => ipcRenderer.invoke('clone:composeCloneVideo', payload),
    generatePreviewBatch: (payload: {
      cloneProjectId: string
      topN?: number
      onlyMissing?: boolean
      variantsPerShot?: number
      productReferenceImagePaths?: string[]
      targetProductId?: string
      previewFirst?: boolean
    }) => ipcRenderer.invoke('clone:generatePreviewBatch', payload),
    getClonePipelineStatus: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:getClonePipelineStatus', payload),
    getProject: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:getProject', payload),
    listModelIdentityLibrary: () => ipcRenderer.invoke('clone:listModelIdentityLibrary'),
    listModelTasks: () => ipcRenderer.invoke('clone:listModelTasks'),
    createModelTask: (payload?: {
      title?: string
      description?: string
      sourceProjectId?: string
      productType?: 'earrings' | 'necklace' | 'ring' | 'bracelet' | 'phone_case' | 'clothes' | 'bag' | 'shoes' | 'toy' | 'general'
    }) => ipcRenderer.invoke('clone:createModelTask', payload ?? {}),
    reanalyzeShotScript: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:reanalyzeShotScript', payload),
    generateShotVariants: (payload: {
      cloneProjectId: string
      shotIds?: string[]
      targetProductId?: string
      variantsPerShot?: number
      strategy?: 'balanced' | 'low_cost' | 'high_conversion' | 'anti_duplicate'
    }) => ipcRenderer.invoke('clone:generateShotVariants', payload),
    scoreShotVariants: (payload: { cloneProjectId: string; shotIds?: string[]; targetProductId?: string }) =>
      ipcRenderer.invoke('clone:scoreShotVariants', payload),
    buildVideoPlans: (payload: {
      cloneProjectId: string
      targetProductId?: string
      planCount?: number
      maxVideosToGenerate?: number
      strategy?: 'balanced' | 'hook_first' | 'conversion_first' | 'anti_duplicate'
    }) => ipcRenderer.invoke('clone:buildVideoPlans', payload),
    buildScriptCandidates: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:buildScriptCandidates', payload),
    generateConsistencyAssets: (payload: {
      cloneProjectId: string
      productType?: 'earrings' | 'necklace' | 'ring' | 'bracelet' | 'phone_case' | 'clothes' | 'bag' | 'shoes' | 'toy' | 'general'
      productPoints?: string
      productReferenceImagePaths?: string[]
      generateModelPack?: boolean
      forceRegenerateModelPack?: boolean
    }) => ipcRenderer.invoke('clone:generateConsistencyAssets', payload),
    runStoryboardAndVideoBatch: (payload: {
      cloneProjectId: string
      topN?: number
      onlyMissing?: boolean
      variantsPerShot?: number
      productReferenceImagePaths?: string[]
      targetProductId?: string
      previewFirst?: boolean
    }) => ipcRenderer.invoke('clone:runStoryboardAndVideoBatch', payload),
    updateVariantReview: (payload: {
      cloneProjectId: string
      shotId: string
      variantId: string
      reviewStatus: 'pending' | 'keep' | 'reject'
    }) => ipcRenderer.invoke('clone:updateVariantReview', payload),
    updateVideoPlanStatus: (payload: {
      cloneProjectId: string
      videoPlanId: string
      status: 'draft' | 'selected' | 'generating' | 'done' | 'failed' | 'rejected'
    }) => ipcRenderer.invoke('clone:updateVideoPlanStatus', payload),
    listProjects: () => ipcRenderer.invoke('clone:listProjects'),
    removeProject: (payload: { cloneProjectId: string; force?: boolean }) =>
      ipcRenderer.invoke('clone:removeProject', payload),
    updateShot: (payload: {
      cloneProjectId: string
      shotId: string
      sourceMode?: 'uploaded' | 'pending' | 'ai'
      uploadedAssetIds?: string[]
      aiEnabled?: boolean
      promptOverrides?: Partial<{ positive: string; negative: string; cameraMotion: string }>
      reviewStatus?: 'pending' | 'keep' | 'reject'
    }) => ipcRenderer.invoke('clone:updateShot', payload),
    updateShotEnhanced: (payload: {
      cloneProjectId: string
      shotId: string
      replaceMode?: 'upload_video' | 'upload_image_to_video' | 'ai_generate' | 'locked'
      uploadedAssetPath?: string
      uploadedImagePath?: string
      aiPrompt?: string
      negativePrompt?: string
      locked?: boolean
      qualityMode?: 'fast' | 'standard' | 'high'
      productType?: 'earrings' | 'necklace' | 'ring' | 'bracelet' | 'phone_case' | 'clothes' | 'bag' | 'shoes' | 'toy' | 'general'
      cloneEligible?: boolean
      filterReason?: string
      cloneClass?: 'real_product' | 'model_demo' | 'screen_recording' | 'tutorial_talking' | 'ui_demo' | 'result_showcase'
      productMainImage?: string
      productDetailImages?: string[]
      productUsageImages?: string[]
      styleReferenceImages?: string[]
      forceAi?: boolean
      scriptText?: string
      scriptRole?: 'hook' | 'pain_point' | 'solution' | 'proof' | 'offer' | 'cta' | 'transition' | 'unknown'
      narrationText?: string
      onScreenText?: string
      visualDescription?: string
      actionDescription?: string
      cameraDescription?: string
      productFocus?: string
      generationPrompt?: string
      scriptConfidence?: number
      analysisNotes?: string[]
    }) => ipcRenderer.invoke('clone:updateShotEnhanced', payload),
    uploadShotAssets: (payload: {
      cloneProjectId: string
      shotId: string
      targetProductId: string
      filePaths: string[]
    }) => ipcRenderer.invoke('clone:uploadShotAssets', payload),
    generateAiShots: (payload: {
      cloneProjectId: string
      shotIds: string[]
      videoPlanId?: string
      providerPolicy?: { chain?: Array<'seedance' | 'grsai'> }
      qualityProfile?: 'high'
    }) => ipcRenderer.invoke('clone:generateAiShots', payload),
    generateShotKeyframes: (payload: {
      cloneProjectId: string
      shotIds: string[]
      targetProductId?: string
      providerPolicy?: { chain?: Array<'seedance'> }
    }) => ipcRenderer.invoke('clone:generateShotKeyframes', payload),
    regenerateShotKeyframe: (payload: {
      cloneProjectId: string
      shotId: string
      which: 'start' | 'end'
      promptOverrides?: Partial<{ positive: string; negative: string; cameraMotion: string }>
    }) => ipcRenderer.invoke('clone:regenerateShotKeyframe', payload),
    generateShotVideos: (payload: {
      cloneProjectId: string
      sessionId?: string
      shotIds: string[]
      consistencyMode?: 'soft' | 'hard'
      providerPolicy?: { chain?: Array<'seedance'> }
    }) => ipcRenderer.invoke('clone:generateShotVideos', payload),
    getShotConsistencyReport: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:getShotConsistencyReport', payload),
    getShotImagePromptPreview: (payload: {
      cloneProjectId: string
      shotId: string
      selectedModelIdentityId?: string
    }) =>
      ipcRenderer.invoke('clone:getShotImagePromptPreview', payload),
    getShotVideoPromptPreview: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:getShotVideoPromptPreview', payload),
    recompileShotConsistency: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:recompileShotConsistency', payload),
    listShotConsistencyAnchors: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:listShotConsistencyAnchors', payload),
    listShotConsistencyPatches: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:listShotConsistencyPatches', payload),
    generateShotFrames: (payload: {
      cloneProjectId: string
      shotId: string
      productReferenceImagePaths?: string[]
    }) => ipcRenderer.invoke('clone:generateShotFrames', payload),
    generateAllShotFrames: (payload: {
      cloneProjectId: string
      onlyMissing?: boolean
      which?: 'start' | 'end' | 'both'
      forceRegenerate?: boolean
      shotIds?: string[]
      productReferenceImagePaths?: string[]
    }) => ipcRenderer.invoke('clone:generateAllShotFrames', payload),
    generateModelIdentityPack: (payload: {
      cloneProjectId?: string
      modelTaskId?: string
      productType?: 'earrings' | 'necklace' | 'ring' | 'bracelet' | 'phone_case' | 'clothes' | 'bag' | 'shoes' | 'toy' | 'general'
      productPoints?: string
      modelProfileOptions?: import('../shared/modelProfileOptions').ModelProfileOptions
      productReferenceImagePaths?: string[]
      imageProviderPrimary?: 'openai' | 'kling' | 'grsai' | 'apifox_hub'
      openaiApiKey?: string
      openaiImageModel?: string
      openaiImageQuality?: 'low' | 'medium' | 'high'
      grsaiApiKey?: string
      grsaiHost?: string
      grsaiImageModel?: string
      imageProviderCredentials?: Record<string, unknown>
    }) => ipcRenderer.invoke('clone:generateModelIdentityPack', payload),
    getModelIdentityPromptPreview: (payload: {
      cloneProjectId?: string
      modelTaskId?: string
      productType?: 'earrings' | 'necklace' | 'ring' | 'bracelet' | 'phone_case' | 'clothes' | 'bag' | 'shoes' | 'toy' | 'general'
      productPoints?: string
      modelProfileOptions?: import('../shared/modelProfileOptions').ModelProfileOptions
      productReferenceImagePaths?: string[]
    }) => ipcRenderer.invoke('clone:getModelIdentityPromptPreview', payload),
    getProjectIdentityGridPromptPreview: (payload: {
      cloneProjectId: string
      productType?: 'earrings' | 'necklace' | 'ring' | 'bracelet' | 'phone_case' | 'clothes' | 'bag' | 'shoes' | 'toy' | 'general'
      productPoints?: string
      modelProfileOptions?: import('../shared/modelProfileOptions').ModelProfileOptions
      productReferenceImagePaths?: string[]
    }) => ipcRenderer.invoke('clone:getProjectIdentityGridPromptPreview', payload),
    getGenerationQueue: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:getGenerationQueue', payload),
    pauseGenerationQueue: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:pauseGenerationQueue', payload),
    resumeGenerationQueue: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:resumeGenerationQueue', payload),
    renameModelIdentity: (payload: { id: string; name: string }) =>
      ipcRenderer.invoke('clone:renameModelIdentity', payload),
    deleteModelIdentity: (payload: { id: string }) =>
      ipcRenderer.invoke('clone:deleteModelIdentity', payload),
    selectProjectModelIdentity: (payload: { cloneProjectId: string; identityId: string }) =>
      ipcRenderer.invoke('clone:selectProjectModelIdentity', payload),
    exportFinalVideos: (payload: { cloneProjectIds: string[]; outputDir: string }) =>
      ipcRenderer.invoke('clone:exportFinalVideos', payload) as Promise<{
        outputDir: string
        total: number
        exported: Array<{ cloneProjectId: string; title: string; sourcePath: string; targetPath: string }>
        skipped: Array<{ cloneProjectId: string; title: string; reason: string }>
      }>,
    selectModelIdentityPack: (payload: { cloneProjectId: string; packId: string; confirmed?: boolean }) =>
      ipcRenderer.invoke('clone:selectModelIdentityPack', payload),
    generateGptShotFrames: (payload: {
      cloneProjectId: string
      shotId: string
      which?: 'start' | 'end' | 'both'
      forceRegenerate?: boolean
      selectedModelIdentityId?: string
      productReferenceImagePaths?: string[]
      imageProviderPrimary?: 'openai' | 'kling' | 'grsai' | 'apifox_hub'
      openaiApiKey?: string
      openaiImageModel?: string
      openaiImageQuality?: 'low' | 'medium' | 'high'
      grsaiApiKey?: string
      grsaiHost?: string
      grsaiImageModel?: string
      imageProviderCredentials?: Record<string, unknown>
    }) => ipcRenderer.invoke('clone:generateGptShotFrames', payload),
    confirmGptShotFrames: (payload: { cloneProjectId: string; shotId: string; confirmed?: boolean }) =>
      ipcRenderer.invoke('clone:confirmGptShotFrames', payload),
    generateShotClip: (payload: { cloneProjectId: string; shotId: string; forceRegenerate?: boolean }) =>
      ipcRenderer.invoke('clone:generateShotClip', payload),
    regenerateShotVideo: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:regenerateShotVideo', payload),
    refreshProjectStatus: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:refreshProjectStatus', payload),
    reconcileRemoteStoryboardVideos: (payload: { cloneProjectId: string }) =>
      ipcRenderer.invoke('clone:reconcileRemoteStoryboardVideos', payload),
    syncShotVideoTask: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:syncShotVideoTask', payload),
    forceDownloadShotVideoResult: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:forceDownloadShotVideoResult', payload),
    qualityCheckCurrentShot: (payload: { cloneProjectId: string; shotId: string }) =>
      ipcRenderer.invoke('clone:qualityCheckCurrentShot', payload),
    diagnoseProductImages: (payload: { imagePaths: string[] }) =>
      ipcRenderer.invoke('clone:diagnoseProductImages', payload),
    renderPreview: (payload: { cloneProjectId: string; outputDir?: string }) =>
      ipcRenderer.invoke('clone:renderPreview', payload),
    renderBatch: (payload: { cloneProjectId: string; count: number; outputDir?: string; retryFailed?: boolean }) =>
      ipcRenderer.invoke('clone:renderBatch', payload),
    saveCloneTemplate: (payload: { cloneProjectId: string; name?: string }) =>
      ipcRenderer.invoke('clone:saveCloneTemplate', payload),
    convertToNormalTemplate: (payload: { cloneProjectId: string; name?: string }) =>
      ipcRenderer.invoke('clone:convertToNormalTemplate', payload),
    createSession: (payload: {
      cloneProjectId: string
      targetProductId: string
      count: number
      outputDir?: string
      qualityProfile?: 'high'
      variantStrength?: 'low' | 'medium' | 'high'
      pipelineMode?: 'keyframe_then_video'
    }) => ipcRenderer.invoke('clone:createSession', payload),
    listSessionResults: (payload: {
      cloneProjectId: string
      sessionId?: string
      filters?: {
        status?: Array<'pending' | 'passed' | 'rejected' | 'failed'>
        onlyLowScore?: boolean
        targetProductId?: string
      }
    }) => ipcRenderer.invoke('clone:listSessionResults', payload),
    updateSessionReview: (payload: {
      cloneProjectId: string
      taskId: string
      reviewStatus: 'pending' | 'keep' | 'reject'
    }) => ipcRenderer.invoke('clone:updateSessionReview', payload),
    createReplicas: (payload: {
      cloneProjectId: string
      count: number
      outputDir?: string
      reviewMode?: 'manual'
    }) => ipcRenderer.invoke('clone:createReplicas', payload),
    updateReplicaReview: (payload: {
      cloneProjectId: string
      taskId: string
      reviewStatus: 'pending' | 'keep' | 'reject'
    }) => ipcRenderer.invoke('clone:updateReplicaReview', payload),
    getModelCredentials: () =>
      ipcRenderer.invoke('clone:getModelCredentials') as Promise<{
        seedanceApiKey?: string
        seedanceHost?: string
        grsaiApiKey?: string
        grsaiHost?: string
        qiniuAccessKey?: string
        qiniuSecretKey?: string
        qiniuBucket?: string
        qiniuDomain?: string
        qiniuUploadHost?: string
        qiniuPrefix?: string
        allowMockWhenNoKey: boolean
        keyframeModel?: string
        videoModelPrimary?: string
        videoModelFallback?: string
        grsaiVideoModel?: string
        grsaiAnalysisModel?: string
        chatProviderPrimary?: CapabilityStoredProviderKey
        videoProviderPrimary?: 'seedance' | 'kling' | 'grsai' | 'apifox_hub'
        videoProviderFallback?: 'seedance' | 'kling' | 'grsai' | 'apifox_hub'
        openaiApiKey?: string
        openaiImageModel?: string
        openaiImageQuality?: 'low' | 'medium' | 'high'
        imageProviderPrimary?: 'openai' | 'kling' | 'grsai' | 'apifox_hub'
        grsaiImageModel?: string
        apifoxHubProfile?: Exclude<PlatformProfile, 'grsai'>
        videoApifoxHubProfile?: Exclude<PlatformProfile, 'grsai'>
        imageApifoxHubProfile?: ImagePlatformProfile
        chatApifoxHubProfile?: ChatPlatformProfile
        ai666Hub?: import('../main/modules/clone/types').ApifoxHubCredentials
        xibapiHub?: import('../main/modules/clone/types').ApifoxHubCredentials
        gaoruiHub?: import('../main/modules/clone/types').ApifoxHubCredentials
        apifoxHub?: import('../main/modules/clone/types').ApifoxHubCredentials
      }>,
    getRuntimeOptions: () =>
      ipcRenderer.invoke('clone:getRuntimeOptions') as Promise<{
        storyboardFrameConcurrency: number
        globalStoryboardFrameConcurrency: number
      }>,
    setModelCredentials: (payload: {
      seedanceApiKey?: string
      seedanceHost?: string
      grsaiApiKey?: string
      grsaiHost?: string
      tikhubApiKey?: string
      qiniuAccessKey?: string
      qiniuSecretKey?: string
      qiniuBucket?: string
      qiniuDomain?: string
      qiniuUploadHost?: string
      qiniuPrefix?: string
      allowMockWhenNoKey?: boolean
      keyframeModel?: string
      videoModelPrimary?: string
      videoModelFallback?: string
      grsaiVideoModel?: string
      grsaiAnalysisModel?: string
      chatProviderPrimary?: CapabilityStoredProviderKey
      videoProviderPrimary?: 'seedance' | 'kling' | 'grsai' | 'apifox_hub'
      videoProviderFallback?: 'seedance' | 'kling' | 'grsai' | 'apifox_hub'
      openaiApiKey?: string
      openaiImageModel?: string
      openaiImageQuality?: 'low' | 'medium' | 'high'
      imageProviderPrimary?: 'openai' | 'kling' | 'grsai' | 'apifox_hub'
      grsaiImageModel?: string
      apifoxHubProfile?: Exclude<PlatformProfile, 'grsai'>
      videoApifoxHubProfile?: Exclude<PlatformProfile, 'grsai'>
      imageApifoxHubProfile?: ImagePlatformProfile
      chatApifoxHubProfile?: ChatPlatformProfile
      ai666Hub?: import('../main/modules/clone/types').ApifoxHubCredentials
      xibapiHub?: import('../main/modules/clone/types').ApifoxHubCredentials
      gaoruiHub?: import('../main/modules/clone/types').ApifoxHubCredentials
      apifoxHub?: import('../main/modules/clone/types').ApifoxHubCredentials
    }) =>
      ipcRenderer.invoke('clone:setModelCredentials', payload),
    setRuntimeOptions: (payload: {
      storyboardFrameConcurrency?: number
      globalStoryboardFrameConcurrency?: number
    }) =>
      ipcRenderer.invoke('clone:setRuntimeOptions', payload),
    getGrsAiCredits: () =>
      ipcRenderer.invoke('clone:getGrsAiCredits') as Promise<{ available?: number; raw: unknown }>,
    onRuntimeLog: (cb: (payload: { level?: 'info' | 'success' | 'error'; message?: string; time?: number }) => void) => {
      const handler = (_: unknown, payload: { level?: 'info' | 'success' | 'error'; message?: string; time?: number }) => cb(payload)
      ipcRenderer.on('clone:runtimeLog', handler)
      return () => {
        ipcRenderer.off('clone:runtimeLog', handler)
      }
    },
  },

  stickers: {
    list: () =>
      ipcRenderer.invoke('stickers:list') as Promise<
        Array<{ ref: string; fileName: string; displayName: string; scope?: 'bundled' | 'user' }>
      >,
    listUser: () =>
      ipcRenderer.invoke('stickers:listUser') as Promise<{ dir: string; files: string[] }>,
    import: (paths: string[]) =>
      ipcRenderer.invoke('stickers:import', paths) as Promise<{ imported: string[] }>,
  },

  fonts: {
    list: () =>
      ipcRenderer.invoke('fonts:list') as Promise<{
        bundledDir: string
        bundledFiles: string[]
        userDir: string
        userFiles: string[]
        bundledFonts?: Array<{ fileName: string; sourceFile: string; familyName: string; renderReady: boolean; message: string }>
        userFonts?: Array<{ fileName: string; sourceFile: string; familyName: string; renderReady: boolean; message: string }>
        renderableFamilies?: Array<{ fileName: string; sourceFile: string; familyName: string; renderReady: boolean; message: string }>
      }>,
    listUser: () =>
      ipcRenderer.invoke('fonts:listUser') as Promise<{
        dir: string
        files: string[]
        fonts?: Array<{ fileName: string; sourceFile: string; familyName: string; renderReady: boolean; message: string }>
      }>,
    import: (paths: string[]) =>
      ipcRenderer.invoke('fonts:import', paths) as Promise<{
        imported: string[]
        fonts?: Array<{ fileName: string; sourceFile: string; familyName: string; renderReady: boolean; message: string }>
      }>,
  },

  media: {
    getInfo: (filePath: string) => ipcRenderer.invoke('media:getInfo', filePath),
    segmentSplit: (payload: { inputPath: string; segmentTimeSec: number; outputDir?: string; outputFormat?: 'source' | 'mp4' }) =>
      ipcRenderer.invoke('media:segmentSplit', payload) as Promise<
        { ok: true; outputPaths: string[] } | { ok: false; error: string }
      >,
    onSegmentSplitProgress: (cb: (p: Record<string, unknown>) => void) => {
      const fn = (_: unknown, p: Record<string, unknown>) => cb(p)
      ipcRenderer.on('media:segmentSplitProgress', fn)
      return () => {
        ipcRenderer.removeListener('media:segmentSplitProgress', fn)
      }
    },
  },

  liveSlicer: {
    probe: (inputPath: string) =>
      ipcRenderer.invoke('liveSlicer:probe', inputPath) as Promise<
        | { ok: true; source: import('../main/modules/live-slicer/analyze').LiveSlicerSource }
        | { ok: false; error: string }
      >,
    analyze: (payload: { jobId: string; inputPath: string }) =>
      ipcRenderer.invoke('liveSlicer:analyze', payload) as Promise<
        | { ok: true; analysis: import('../main/modules/live-slicer/analyze').LiveSlicerAnalysis }
        | { ok: false; cancelled: boolean; error: string }
      >,
    thumbnail: (payload: { inputPath: string; atSec: number; width?: number; height?: number }) =>
      ipcRenderer.invoke('liveSlicer:thumbnail', payload) as Promise<string | null>,
    export: (payload: {
      jobId: string
      inputPath: string
      segments: import('../main/modules/live-slicer/export').LiveSlicerExportSegment[]
      options: import('../main/modules/live-slicer/export').LiveSlicerExportOptions
    }) =>
      ipcRenderer.invoke('liveSlicer:export', payload) as Promise<
        | { ok: true; outputDir: string; results: import('../main/modules/live-slicer/export').LiveSlicerExportResult[] }
        | { ok: false; cancelled: boolean; error: string }
      >,
    cancel: (jobId: string) => ipcRenderer.invoke('liveSlicer:cancel', jobId),
    onProgress: (cb: (p: Record<string, any>) => void) => {
      const fn = (_: unknown, p: Record<string, any>) => cb(p)
      ipcRenderer.on('liveSlicer:progress', fn)
      return () => {
        ipcRenderer.removeListener('liveSlicer:progress', fn)
      }
    },
  },

  shell: {
    showItemInFolder: (fullPath: string) => ipcRenderer.invoke('shell:showItemInFolder', fullPath),
    openPath: (fullPath: string) => ipcRenderer.invoke('shell:openPath', fullPath),
    openExternal: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  },

  preview: {
    getMobilePlayUrl: (taskId: string) =>
      ipcRenderer.invoke('preview:getMobilePlayUrl', taskId) as Promise<
        | { ok: true; url: string; port: number; ip: string }
        | { ok: false; code: 'not_done' | 'no_lan' | 'server'; detail?: string }
      >,
  },

  productCodes: {
    overview: () => ipcRenderer.invoke('productCodes:overview') as Promise<ProductCodeOverview>,
    links: (code: string) => ipcRenderer.invoke('productCodes:links', code) as Promise<ProductCodeLink[]>,
    ofProducts: (ids: string[]) => ipcRenderer.invoke('productCodes:ofProducts', ids) as Promise<Record<string, { codes: string[]; image?: string; title: string }>>,
    next: (payload: { start: string; count?: number; reserved?: string[] }) => ipcRenderer.invoke('productCodes:next', payload) as Promise<string[]>,
    stats: () => ipcRenderer.invoke('productCodes:stats') as Promise<CodeStatsOverview>,
    detail: (code: string) => ipcRenderer.invoke('productCodes:detail', code) as Promise<CodeStatsDetail | null>,
    board: () => ipcRenderer.invoke('productCodes:board') as Promise<import('../shared/styleBoard').StyleBoard>,
    researchYield: (by: import('../shared/styleBoard').YieldBy) => ipcRenderer.invoke('productCodes:researchYield', by) as Promise<{ rows: import('../shared/styleBoard').YieldRow[]; currency: string }>,
    archive: (code: string) => ipcRenderer.invoke('productCodes:archive', code) as Promise<{ productId: string; created: boolean; image: boolean }>,
    syncCandidates: () => ipcRenderer.invoke('productCodes:syncCandidates') as Promise<import('../shared/productCodeStats').CodeSyncCandidate[]>,
    syncApply: (codes: string[]) => ipcRenderer.invoke('productCodes:syncApply', codes) as Promise<import('../shared/productCodeStats').CodeSyncResult>,
    importPreview: () => ipcRenderer.invoke('productCodes:importPreview') as Promise<CodeImportPreview | null>,
    importApply: (token: string) => ipcRenderer.invoke('productCodes:importApply', token) as Promise<{ created: number; updated: number; failed: number }>,
    exportSheet: () => ipcRenderer.invoke('productCodes:export') as Promise<{ count: number; path?: string; canceled?: boolean }>,
    applySuggestions: () => ipcRenderer.invoke('productCodes:applySuggestions') as Promise<{ applied: number; skipped: number }>,
  },
  products: {
    list: () => ipcRenderer.invoke('products:list'),
    upsert: (payload: any) => ipcRenderer.invoke('products:upsert', payload),
    remove: (id: string) => ipcRenderer.invoke('products:remove', id),
    listPromptVersions: () => ipcRenderer.invoke('products:listPromptVersions'),
    savePromptVersion: (payload: { id?: string; name?: string; prompt: string }) => ipcRenderer.invoke('products:savePromptVersion', payload),
    activatePromptVersion: (id: string) => ipcRenderer.invoke('products:activatePromptVersion', id),
    rollbackPromptVersion: (id: string) => ipcRenderer.invoke('products:rollbackPromptVersion', id),
    refreshCanonicalSource: (payload: { productId: string; force?: boolean }) => ipcRenderer.invoke('products:refreshCanonicalSource', payload),
    refreshProductAnalysis: (payload: { productId: string }) => ipcRenderer.invoke('products:refreshProductAnalysis', payload),
    ensureSegmentBucketsFromTemplates: () =>
      ipcRenderer.invoke('products:ensureSegmentBucketsFromTemplates') as Promise<{ ok: true; patched: number }>,
  },
  productImageMaterials: {
    listCategories: () => ipcRenderer.invoke('plugin:productImageMaterials:listCategories'),
    createBatch: (payload: {
      userId: string
      category: string
      sourceVideoPaths: string[]
      parserVideoIds?: string[]
    }) => ipcRenderer.invoke('plugin:productImageMaterials:createBatch', payload),
    listBatches: (payload: { userId: string }) => ipcRenderer.invoke('plugin:productImageMaterials:listBatches', payload),
    retryBatch: (payload: { userId: string; batchId: string }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:retryBatch', payload),
    createBackgroundVariants: (payload: { userId: string; materialIds: string[]; variantCount: number; promptVersionId?: string; prompt?: string }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:createBackgroundVariants', payload),
    createImageVariants: (payload: { userId: string; sourceImagePath: string; category: string; variantCount: number; promptVersionId?: string; prompt?: string }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:createImageVariants', payload),
    importSceneResults: (payload: { userId: string; items: Array<{ key: string; fileId: string; sourceName: string; category: string; derivedFromMaterialId?: string; variantIndex?: number }> }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:importSceneResults', payload) as Promise<{ count: number }>,
    listPromptVersions: () => ipcRenderer.invoke('plugin:productImageMaterials:listPromptVersions'),
    savePromptVersion: (payload: { id?: string; name?: string; prompt: string }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:savePromptVersion', payload),
    activatePromptVersion: (id: string) => ipcRenderer.invoke('plugin:productImageMaterials:activatePromptVersion', id),
    rollbackPromptVersion: (id: string) => ipcRenderer.invoke('plugin:productImageMaterials:rollbackPromptVersion', id),
    listMaterials: (payload: {
      userId: string
      filters?: {
        category?: string
        usageStatus?: 'unused' | 'used' | 'all'
        boundProductId?: string
      }
    }) => ipcRenderer.invoke('plugin:productImageMaterials:listMaterials', payload),
    resolveMaterialImages: (payload: { userId: string; materialIds: string[] }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:resolveMaterialImages', payload),
    updateUsageStatus: (payload: { userId: string; materialId: string; usageStatus: 'unused' | 'used' }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:updateUsageStatus', payload),
    bindProduct: (payload: { userId: string; materialId: string; productId?: string }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:bindProduct', payload),
    deleteMaterial: (payload: { userId: string; materialId: string }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:deleteMaterial', payload),
    deleteMaterials: (payload: { userId: string; materialIds: string[] }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:deleteMaterials', payload),
    exportMaterials: (payload: { userId: string; materialIds: string[]; outputDir: string }) =>
      ipcRenderer.invoke('plugin:productImageMaterials:exportMaterials', payload),
    listProducts: () => ipcRenderer.invoke('plugin:productImageMaterials:listProducts'),
  },
  /** 一键上新：商品图 → 各国标题详情 → 视频 → 审核收件箱 */
  productLaunch: {
    info: () => ipcRenderer.invoke('productLaunch:info') as Promise<{ videoEngines: LaunchVideoEngine[]; /** 做图用批量做图那一套（服务器上没有） */ brandImages?: boolean }>,
    list: () => ipcRenderer.invoke('productLaunch:list') as Promise<Array<LaunchJob & { status: LaunchJobStatus }>>,
    get: (id: string) => ipcRenderer.invoke('productLaunch:get', id) as Promise<(LaunchJob & { status: LaunchJobStatus }) | null>,
    create: (input: LaunchCreateInput) => ipcRenderer.invoke('productLaunch:create', input) as Promise<LaunchJob & { status: LaunchJobStatus }>,
    groupPhotos: (input: { paths: string[] }) => ipcRenderer.invoke('productLaunch:groupPhotos', input) as Promise<{ groups: LaunchPhotoGroup[] }>,
    approveImages: (input: { jobId: string; itemId: string }) => ipcRenderer.invoke('productLaunch:approveImages', input) as Promise<(LaunchJob & { status: LaunchJobStatus }) | null>,
    retry: (input: { jobId: string; itemId: string; stage: LaunchStage }) => ipcRenderer.invoke('productLaunch:retry', input) as Promise<(LaunchJob & { status: LaunchJobStatus }) | null>,
    skip: (input: { jobId: string; itemId: string; stage: LaunchStage }) => ipcRenderer.invoke('productLaunch:skip', input) as Promise<(LaunchJob & { status: LaunchJobStatus }) | null>,
    setPaused: (input: { jobId: string; paused: boolean }) => ipcRenderer.invoke('productLaunch:setPaused', input) as Promise<(LaunchJob & { status: LaunchJobStatus }) | null>,
    remove: (id: string) => ipcRenderer.invoke('productLaunch:remove', id) as Promise<{ ok: true }>,
    pick: (input: { jobId: string; itemId: string; video?: string[]; long?: string[] }) => ipcRenderer.invoke('productLaunch:pick', input) as Promise<(LaunchJob & { status: LaunchJobStatus }) | null>,
    rerenderLong: (input: { jobId: string; itemId: string; market: LaunchMarket; detail?: LaunchDetailCopy; style?: 'paper' | 'ink' }) => ipcRenderer.invoke('productLaunch:rerenderLong', input) as Promise<(LaunchJob & { status: LaunchJobStatus }) | null>,
    publishSettings: () => ipcRenderer.invoke('productLaunch:publishSettings') as Promise<LaunchPublishSettingsView>,
    savePublishSettings: (patch: Partial<LaunchPublishSettingsView>) => ipcRenderer.invoke('productLaunch:savePublishSettings', patch) as Promise<LaunchPublishSettingsView>,
    publishPlan: () => ipcRenderer.invoke('productLaunch:publishPlan') as Promise<LaunchPublishPlan>,
    setPublishPaused: (input: { paused: boolean }) => ipcRenderer.invoke('productLaunch:setPublishPaused', input) as Promise<LaunchPublishSettingsView>,
    resumeAccount: (input: { uid: string }) => ipcRenderer.invoke('productLaunch:resumeAccount', input) as Promise<LaunchPublishPlan>,
    publishNow: () => ipcRenderer.invoke('productLaunch:publishNow') as Promise<LaunchPublishPlan>,
  },
  /** 一键上新 · 1688 链接上架：采集 → AI 优化 → 检查 → 发到 TikTok 店铺 */
  listingDrafts: {
    list: () => ipcRenderer.invoke('listingDrafts:list') as Promise<ListingDraftView[]>,
    get: (id: string) => ipcRenderer.invoke('listingDrafts:get', id) as Promise<ListingDraftView | null>,
    settings: () => ipcRenderer.invoke('listingDrafts:settings') as Promise<{ options: ListingOptions; publishGapMinutes: [number, number] }>,
    create: (input: { links: string; options?: Partial<ListingOptions> }) => ipcRenderer.invoke('listingDrafts:create', input) as Promise<{ drafts: ListingDraftView[]; skipped: string[] }>,
    update: (input: { id: string; patch: ListingDraftPatch }) => ipcRenderer.invoke('listingDrafts:update', input) as Promise<ListingDraftView | null>,
    addImages: (input: { id: string; paths: string[]; target?: 'main' | 'description' }) => ipcRenderer.invoke('listingDrafts:addImages', input) as Promise<{ draft: ListingDraftView | null; added: number; failed: string[] }>,
    reprice: (input: { id: string; pricing: Partial<ListingOptions['pricing']> }) => ipcRenderer.invoke('listingDrafts:reprice', input) as Promise<ListingDraftView | null>,
    retry: (input: { id: string; stage: ListingStage; watermarkTemplateId?: string }) => ipcRenderer.invoke('listingDrafts:retry', input) as Promise<ListingDraftView | null>,
    remove: (id: string) => ipcRenderer.invoke('listingDrafts:remove', id) as Promise<{ ok: true }>,
    shops: () => ipcRenderer.invoke('listingDrafts:shops') as Promise<ListingShopOption[]>,
    searchCategories: (input: { shopKey: string; keyword: string; lang?: string }) => ipcRenderer.invoke('listingDrafts:searchCategories', input) as Promise<ListingCategoryOption[]>,
    translateTitle: (input: { id: string; title: string }) => ipcRenderer.invoke('listingDrafts:translateTitle', input) as Promise<string>,
    recommendCategories: (input: { shopKey: string; draftId: string; lang?: string }) => ipcRenderer.invoke('listingDrafts:recommendCategories', input) as Promise<{ recent: ListingCategoryOption[]; suggested: ListingCategoryOption[] }>,
    categoryChildren: (input: { shopKey: string; parentId?: string; lang?: string }) => ipcRenderer.invoke('listingDrafts:categoryChildren', input) as Promise<Array<{ id: string; name: string; leaf: boolean }>>,
    categoryAttributes: (input: { shopKey: string; categoryId: string; lang?: string }) => ipcRenderer.invoke('listingDrafts:categoryAttributes', input) as Promise<ListingAttribute[]>,
    publish: (input: { ids: string[]; shopKeys: string[]; gapMinutes?: [number, number]; mode?: 'draft' | 'live' }) => ipcRenderer.invoke('listingDrafts:publish', input) as Promise<ListingDraftView[]>,
    cancelPublish: (input: { id: string; shopKey: string }) => ipcRenderer.invoke('listingDrafts:cancelPublish', input) as Promise<ListingDraftView | null>,
  },
  /** 商品管理 · 店铺商品：所有店的商品一处查（只读店铺），认同款只改本机的款号绑定 */
  storeProducts: {
    shops: () => ipcRenderer.invoke('storeProducts:shops') as Promise<StoreShop[]>,
    list: (query: StoreQuery) => ipcRenderer.invoke('storeProducts:list', query) as Promise<StorePage<StoreProductRow>>,
    counts: (query: StoreQuery) => ipcRenderer.invoke('storeProducts:counts', query) as Promise<StoreCounts>,
    styles: (query: StoreQuery) => ipcRenderer.invoke('storeProducts:styles', query) as Promise<StorePage<StyleListRow>>,
    ids: (query: StoreQuery) => ipcRenderer.invoke('storeProducts:ids', query) as Promise<string[]>,
    get: (ids: string[]) => ipcRenderer.invoke('storeProducts:get', ids) as Promise<StoreProductRow[]>,
    byProductIds: (productIds: string[]) => ipcRenderer.invoke('storeProducts:byProductIds', productIds) as Promise<StoreProductRow[]>,
    style: (code: string) => ipcRenderer.invoke('storeProducts:style', code) as Promise<Array<StoreProductRow & { price?: number; styleStock: number }>>,
    loadImages: (id: string) => ipcRenderer.invoke('storeProducts:loadImages', id) as Promise<StoreProductRow>,
    preloadImages: (ids: string[]) => ipcRenderer.invoke('storeProducts:preloadImages', ids) as Promise<StoreProductRow[]>,
    openEditor: (id: string) => ipcRenderer.invoke('storeProducts:openEditor', id) as Promise<unknown>,
    setCode: (input: { ids: string[]; code: string }) => ipcRenderer.invoke('storeProducts:setCode', input) as Promise<StoreProductRow[]>,
    identity: () => ipcRenderer.invoke('storeProducts:identity') as Promise<IdentityQueue>,
    dismiss: (input: { id?: string; code?: string; key?: string; undo?: boolean }) => ipcRenderer.invoke('storeProducts:dismiss', input) as Promise<{ ok: true }>,
  },
  /** 商品管理 · 首图效果：该不该换图、哪种拍法点的人多（只读） */
  imageResults: {
    advice: () => ipcRenderer.invoke('imageResults:advice') as Promise<ImageAdviceResult>,
    looks: () => ipcRenderer.invoke('imageResults:looks') as Promise<ImageLookRow[]>,
  },
  /** 商品管理 · 批量补资料、操作记录和恢复 */
  storeEdits: {
    planInfo: (input: { ids: string[]; overwrite?: boolean }) => ipcRenderer.invoke('storeEdits:planInfo', input) as Promise<InfoPlan>,
    infoChoices: (input: { id: string; lang?: string }) => ipcRenderer.invoke('storeEdits:infoChoices', input) as Promise<InfoChoices>,
    fillInfo: (input: { ids: string[]; values: InfoValues; overwrite?: boolean }) => ipcRenderer.invoke('storeEdits:fillInfo', input) as Promise<{ batchId: string; count: number }>,
    planChange: (input: { ids: string[]; kind: ChangeKind }) => ipcRenderer.invoke('storeEdits:planChange', input) as Promise<ChangePlan>,
    changeSkus: (input: SkuChangeInput) => ipcRenderer.invoke('storeEdits:changeSkus', input) as Promise<{ batchId: string; count: number }>,
    changeTitles: (input: TitleChangeInput) => ipcRenderer.invoke('storeEdits:changeTitles', input) as Promise<{ batchId: string; count: number }>,
    rewriteTitles: (input: TitleRewriteInput) => ipcRenderer.invoke('storeEdits:rewriteTitles', input) as Promise<TitleIdea[]>,
    readDetails: (ids: string[]) => ipcRenderer.invoke('storeEdits:readDetails', ids) as Promise<DetailRow[]>,
    changeDetails: (input: DetailChangeInput) => ipcRenderer.invoke('storeEdits:changeDetails', input) as Promise<{ batchId: string; count: number }>,
    rewriteDetails: (input: TitleRewriteInput) => ipcRenderer.invoke('storeEdits:rewriteDetails', input) as Promise<DetailIdea[]>,
    setShelf: (input: { ids: string[]; to: 'live' | 'off' }) => ipcRenderer.invoke('storeEdits:setShelf', input) as Promise<{ batchId: string; count: number }>,
    copyTargets: (input: { ids: string[] }) => ipcRenderer.invoke('storeEdits:copyTargets', input) as Promise<CopyTarget[]>,
    planCopy: (input: { ids: string[]; shopKey: string; mode?: CopyMode }) => ipcRenderer.invoke('storeEdits:planCopy', input) as Promise<CopyPlan>,
    copy: (input: CopyInput) => ipcRenderer.invoke('storeEdits:copy', input) as Promise<{ batchId: string; count: number }>,
    remove: (input: { ids: string[] }) => ipcRenderer.invoke('storeEdits:remove', input) as Promise<{ batchId: string; count: number }>,
    removed: (input: { shopKey: string }) => ipcRenderer.invoke('storeEdits:removed', input) as Promise<RemovedRow[]>,
    bringBack: (input: { shopKey: string; items: Array<Pick<RemovedRow, 'productId' | 'title' | 'thumb'>> }) => ipcRenderer.invoke('storeEdits:bringBack', input) as Promise<{ batchId: string; count: number }>,
    /** 没选文件就关掉时返回 null */
    exportSheet: (input: { ids: string[]; lang: SheetLang }) => ipcRenderer.invoke('storeEdits:exportSheet', input) as Promise<{ count: number; path: string } | null>,
    importSheet: () => ipcRenderer.invoke('storeEdits:importSheet') as Promise<SheetPlan | null>,
    applySheet: (input: SheetApply) => ipcRenderer.invoke('storeEdits:applySheet', input) as Promise<{ batchId: string; count: number }>,
    records: () => ipcRenderer.invoke('storeEdits:records') as Promise<{ batches: EditBatch[]; running: boolean }>,
    stop: (batchId: string) => ipcRenderer.invoke('storeEdits:stop', batchId) as Promise<{ count: number }>,
    retry: (batchId: string) => ipcRenderer.invoke('storeEdits:retry', batchId) as Promise<{ count: number }>,
    restore: (input: { batchId: string; productId?: string }) => ipcRenderer.invoke('storeEdits:restore', input) as Promise<{ done: number; failed: Array<{ title: string; error: string }> }>,
    check: () => ipcRenderer.invoke('storeEdits:check') as Promise<{ done: number; waiting: number; errors: string[]; verify: Array<{ shopKey: string; name: string }> }>,
  },
  /** 一键上新 · 品牌模板：批量给商品套整套主图和详情图 */
  brandTemplates: {
    state: () => ipcRenderer.invoke('brandTemplates:state') as Promise<BrandTemplatesState>,
    get: (id: string) => ipcRenderer.invoke('brandTemplates:get', id) as Promise<BrandItemView | null>,
    acceptShot: (input: { id: string; key: string; accepted?: boolean }) => ipcRenderer.invoke('brandTemplates:acceptShot', input) as Promise<BrandItemView>,
    skipShot: (input: { id: string; key: string }) => ipcRenderer.invoke('brandTemplates:skipShot', input) as Promise<BrandItemView>,
    saveKit: (input: BrandKitInput) => ipcRenderer.invoke('brandTemplates:saveKit', input) as Promise<BrandKit>,
    createTemplate: (input: { name: string; description?: string; referencePath?: string }) => ipcRenderer.invoke('brandTemplates:createTemplate', input) as Promise<BrandTemplate>,
    removeTemplate: (id: string) => ipcRenderer.invoke('brandTemplates:removeTemplate', id) as Promise<{ ok: true }>,
    create: (input: BrandCreateInput) => ipcRenderer.invoke('brandTemplates:create', input) as Promise<BrandItemView[]>,
    /** 看过颜色和件数，开始出图；lineup = 改过的结果 */
    confirmLineup: (input: { ids?: string[]; id?: string; lineup?: BrandLineup; giftBox?: boolean }) => ipcRenderer.invoke('brandTemplates:confirmLineup', input) as Promise<{ count: number }>,
    retry: (input: { id: string; key?: string }) => ipcRenderer.invoke('brandTemplates:retry', input) as Promise<BrandItemView>,
    addCover: (input: { id: string; templateId: string }) => ipcRenderer.invoke('brandTemplates:addCover', input) as Promise<BrandItemView>,
    setCover: (input: { id: string; key: string }) => ipcRenderer.invoke('brandTemplates:setCover', input) as Promise<BrandItemView>,
    updateCopy: (input: { id: string; copy: BrandCopy }) => ipcRenderer.invoke('brandTemplates:updateCopy', input) as Promise<BrandItemView>,
    recompose: (ids: string[]) => ipcRenderer.invoke('brandTemplates:recompose', ids) as Promise<{ ok: true }>,
    applyToDraft: (ids: string[]) => ipcRenderer.invoke('brandTemplates:applyToDraft', ids) as Promise<{ count: number }>,
    liveShops: () => ipcRenderer.invoke('brandTemplates:liveShops') as Promise<Array<{ shopKey: string; name: string; region: string; loggedIn: boolean }>>,
    liveProducts: (shopKey: string) => ipcRenderer.invoke('brandTemplates:liveProducts', shopKey) as Promise<{ total: number; rows: BrandLiveRow[] }>,
    swapLive: (input: { ids: string[]; keepOld?: boolean }) => ipcRenderer.invoke('brandTemplates:swapLive', input) as Promise<{ count: number }>,
    restoreLive: (input: { shopKey: string; productId: string }) => ipcRenderer.invoke('brandTemplates:restoreLive', input) as Promise<{ ok: true }>,
    checkLive: () => ipcRenderer.invoke('brandTemplates:checkLive') as Promise<{ done: number; waiting: number }>,
    export: (ids: string[]) => ipcRenderer.invoke('brandTemplates:export', ids) as Promise<{ count: number }>,
    remove: (ids: string[]) => ipcRenderer.invoke('brandTemplates:remove', ids) as Promise<{ ok: true }>,
  },
  /** 手机审核（飞书机器人）：只在电脑上有，网页版没有这一组 */
  chatApproval: {
    status: () => ipcRenderer.invoke('chatApproval:status'),
    saveSettings: (patch) => ipcRenderer.invoke('chatApproval:saveSettings', patch),
    connect: (input) => ipcRenderer.invoke('chatApproval:connect', input),
    startPairing: () => ipcRenderer.invoke('chatApproval:startPairing'),
    sendTest: () => ipcRenderer.invoke('chatApproval:sendTest'),
    disconnect: () => ipcRenderer.invoke('chatApproval:disconnect'),
  } as ChatApprovalApi,
  /** 用自己的 AI 账号优先生成：只有内部版注册了这些接口，客户版调用会报错（界面据此隐藏） */
  ownAi: {
    status: (refresh?: boolean) => ipcRenderer.invoke('ownAi:status', refresh) as Promise<OwnAiStatus>,
    setChatgpt: (enabled: boolean) => ipcRenderer.invoke('ownAi:setChatgpt', enabled) as Promise<OwnAiStatus>,
    logoutChatgpt: () => ipcRenderer.invoke('ownAi:logoutChatgpt') as Promise<OwnAiStatus>,
    setClaude: (patch: OwnAiClaudePatch) => ipcRenderer.invoke('ownAi:setClaude', patch) as Promise<OwnAiStatus>,
  },
  /** AI 修图 · 批量换景 */
  viralShoot: {
    list: () => ipcRenderer.invoke('viralShoot:list') as Promise<ViralShootJob[]>,
    create: (input: { referencePath: string; productId: string; musicPath?: string }) => ipcRenderer.invoke('viralShoot:create', input) as Promise<ViralShootJob>,
    start: (id: string, input?: { captions?: string[] }) => ipcRenderer.invoke('viralShoot:start', id, input) as Promise<ViralShootJob>,
    retry: (id: string) => ipcRenderer.invoke('viralShoot:retry', id) as Promise<ViralShootJob>,
    reanalyze: (id: string) => ipcRenderer.invoke('viralShoot:reanalyze', id) as Promise<ViralShootJob>,
    keep: (id: string) => ipcRenderer.invoke('viralShoot:keep', id) as Promise<void>,
    restoreFinal: (id: string, path?: string) => ipcRenderer.invoke('viralShoot:restoreFinal', id, path) as Promise<ViralShootJob>,
    outcomes: () => ipcRenderer.invoke('viralShoot:outcomes') as Promise<Record<string, ViralClipOutcome>>,
    costs: () => ipcRenderer.invoke('viralShoot:costs') as Promise<Record<string, { yuan: number; unpriced: number; est: boolean }> | null>,
    stop: (id: string) => ipcRenderer.invoke('viralShoot:stop', id) as Promise<ViralShootJob>,
    remove: (id: string) => ipcRenderer.invoke('viralShoot:remove', id) as Promise<void>,
  },
  /** 剧情创意：把商品编进小短剧或创意短片 */
  storyVideo: {
    list: () => ipcRenderer.invoke('storyVideo:list'),
    defaultLanguage: () => ipcRenderer.invoke('storyVideo:defaultLanguage'),
    create: (input) => ipcRenderer.invoke('storyVideo:create', input),
    moreIdeas: (id) => ipcRenderer.invoke('storyVideo:moreIdeas', id),
    choose: (id, ideaId) => ipcRenderer.invoke('storyVideo:choose', id, ideaId),
    backToIdeas: (id) => ipcRenderer.invoke('storyVideo:backToIdeas', id),
    saveLines: (id, edits) => ipcRenderer.invoke('storyVideo:saveLines', id, edits),
    redrawShot: (id, shotId, note) => ipcRenderer.invoke('storyVideo:redrawShot', id, shotId, note),
    redrawCast: (id, castId, note) => ipcRenderer.invoke('storyVideo:redrawCast', id, castId, note),
    shoot: (id) => ipcRenderer.invoke('storyVideo:shoot', id),
    reshoot: (id, shotId) => ipcRenderer.invoke('storyVideo:reshoot', id, shotId),
    approve: (id) => ipcRenderer.invoke('storyVideo:approve', id),
    stop: (id) => ipcRenderer.invoke('storyVideo:stop', id),
    retry: (id) => ipcRenderer.invoke('storyVideo:retry', id),
    remove: (id) => ipcRenderer.invoke('storyVideo:remove', id),
    costs: () => ipcRenderer.invoke('storyVideo:costs'),
  } satisfies StoryVideoApi as StoryVideoApi,
  sceneSwap: {
    pick: (kind: 'files' | 'folder') => ipcRenderer.invoke('sceneSwap:pick', kind) as Promise<Array<{ path: string; name: string }>>,
    expandPaths: (paths: string[]) => ipcRenderer.invoke('sceneSwap:expandPaths', paths) as Promise<Array<{ path: string; name: string }>>,
    upload: (path: string) => ipcRenderer.invoke('sceneSwap:upload', path) as Promise<{ fileId: string }>,
    imagePath: (fileId: string) => ipcRenderer.invoke('sceneSwap:imagePath', fileId) as Promise<string>,
    info: () => ipcRenderer.invoke('sceneSwap:info') as Promise<SceneSwapInfo>,
    list: () => ipcRenderer.invoke('sceneSwap:list') as Promise<SceneSwapBatch[]>,
    create: (input: SceneSwapCreateInput) => ipcRenderer.invoke('sceneSwap:create', input) as Promise<SceneSwapBatch>,
    remove: (id: string) => ipcRenderer.invoke('sceneSwap:remove', id) as Promise<object>,
    action: (id: string, action: 'run' | 'pause' | 'resume' | 'retrial') => ipcRenderer.invoke('sceneSwap:action', id, action) as Promise<SceneSwapBatch>,
    item: (id: string, itemId: string, action: 'redo' | 'accept' | 'reject', reasons?: string[]) => ipcRenderer.invoke('sceneSwap:item', id, itemId, action, reasons) as Promise<SceneSwapBatch>,
    addScene: (input: { fileId: string; name: string }) => ipcRenderer.invoke('sceneSwap:addScene', input) as Promise<SceneSwapScene>,
    removeScene: (id: string) => ipcRenderer.invoke('sceneSwap:removeScene', id) as Promise<object>,
    addModel: (input: { fileId: string; name: string }) => ipcRenderer.invoke('sceneSwap:addModel', input) as Promise<SwapModel>,
    removeModel: (id: string) => ipcRenderer.invoke('sceneSwap:removeModel', id) as Promise<object>,
    exportResults: (files: Array<{ fileId: string; name: string }>) => ipcRenderer.invoke('sceneSwap:exportResults', files) as Promise<{ canceled: boolean; count: number }>,
  },
  productReplacement: {
    listProducts: () => ipcRenderer.invoke('plugin:productReplacement:listProducts'),
    pickImages: () => ipcRenderer.invoke('plugin:productReplacement:pickImages'),
    importPaths: (paths: string[]) => ipcRenderer.invoke('plugin:productReplacement:importPaths', paths),
    listBatches: () => ipcRenderer.invoke('plugin:productReplacement:listBatches'),
    createBatch: (payload: { productId?: string; productName: string; productImagePaths: string[]; sourceImages: Array<{ path: string; name: string }>; variantCount: number; promptVersionId?: string }) => ipcRenderer.invoke('plugin:productReplacement:createBatch', payload),
    pauseBatch: (id: string) => ipcRenderer.invoke('plugin:productReplacement:pauseBatch', id),
    resumeBatch: (id: string) => ipcRenderer.invoke('plugin:productReplacement:resumeBatch', id),
    cancelBatch: (id: string) => ipcRenderer.invoke('plugin:productReplacement:cancelBatch', id),
    retryFailed: (id: string) => ipcRenderer.invoke('plugin:productReplacement:retryFailed', id),
    listPromptVersions: () => ipcRenderer.invoke('plugin:productReplacement:listPromptVersions'),
    savePromptVersion: (payload: { id?: string; name?: string; prompt: string }) => ipcRenderer.invoke('plugin:productReplacement:savePromptVersion', payload),
    activatePromptVersion: (id: string) => ipcRenderer.invoke('plugin:productReplacement:activatePromptVersion', id),
    rollbackPromptVersion: (id: string) => ipcRenderer.invoke('plugin:productReplacement:rollbackPromptVersion', id),
    exportResults: (paths: string[]) => ipcRenderer.invoke('plugin:productReplacement:exportResults', paths),
  },
  videoParserDownload: {
    listItems: (payload: { userId: string }) => ipcRenderer.invoke('plugin:videoParserDownload:listItems', payload),
    importShareUrls: (payload: { userId: string; shareUrls: string[] }) => ipcRenderer.invoke('plugin:videoParserDownload:importShareUrls', payload),
    retryItem: (payload: { userId: string; id: string }) => ipcRenderer.invoke('plugin:videoParserDownload:retryItem', payload),
    deleteItem: (payload: { userId: string; id: string }) => ipcRenderer.invoke('plugin:videoParserDownload:deleteItem', payload),
  },
  liveAccounts: {
    list: () => ipcRenderer.invoke('plugin:liveAccounts:list') as Promise<LiveAccount[]>,
    importCookies: (payload: { cookieJson: string; accountId?: string; name?: string }) => ipcRenderer.invoke('plugin:liveAccounts:importCookies', payload) as Promise<{ account: LiveAccount; merged: boolean }>,
    verify: (id: string) => ipcRenderer.invoke('plugin:liveAccounts:verify', id) as Promise<LiveAccount>,
    rename: (payload: { id: string; name: string }) => ipcRenderer.invoke('plugin:liveAccounts:rename', payload) as Promise<LiveAccount>,
    remove: (id: string) => ipcRenderer.invoke('plugin:liveAccounts:remove', id) as Promise<{ ok: true }>,
    openBackend: (id: string) => ipcRenderer.invoke('plugin:liveAccounts:openBackend', id) as Promise<{ loggedIn: boolean }>,
    sync: (payload?: { accountId?: string }) => ipcRenderer.invoke('plugin:liveAccounts:sync', payload) as Promise<{ started: true }>,
    getProgress: () => ipcRenderer.invoke('plugin:liveAccounts:getProgress') as Promise<LiveSyncState[]>,
    overview: (payload?: { since?: number }) => ipcRenderer.invoke('plugin:liveAccounts:overview', payload) as Promise<LiveOverview>,
  },
  sellerInventory: {
    listShops: () => ipcRenderer.invoke('plugin:sellerInventory:listShops') as Promise<SiShop[]>,
    getDashboard: (payload?: { days?: number; shopKey?: string }) => ipcRenderer.invoke('plugin:sellerInventory:getDashboard', payload) as Promise<SiDashboard>,
    getShopsOverview: () => ipcRenderer.invoke('plugin:sellerInventory:getShopsOverview') as Promise<ShopsOverview>,
    getShopReport: (payload: { shopKey: string; days?: number }) => ipcRenderer.invoke('plugin:sellerInventory:getShopReport', payload) as Promise<ShopReport>,
    getAfterSales: (payload: { shopKey: string }) => ipcRenderer.invoke('plugin:sellerInventory:getAfterSales', payload) as Promise<import('../shared/afterSales').AfterSalesView | null>,
    getProductCards: (payload?: { days?: number; shopKey?: string }) => ipcRenderer.invoke('plugin:sellerInventory:getProductCards', payload) as Promise<PcOverview>,
    generateReport: () => ipcRenderer.invoke('plugin:sellerInventory:generateReport') as Promise<MorningReport>,
    listReports: () => ipcRenderer.invoke('plugin:sellerInventory:listReports') as Promise<MorningReport[]>,
    getReportSettings: () => ipcRenderer.invoke('plugin:sellerInventory:getReportSettings') as Promise<ReportSettings>,
    saveReportSettings: (payload: Partial<ReportSettings>) => ipcRenderer.invoke('plugin:sellerInventory:saveReportSettings', payload) as Promise<ReportSettings>,
    getRealProfit: (payload: { period: import('../shared/realProfit').ProfitPeriod | number; shopKey?: string }) => ipcRenderer.invoke('plugin:sellerInventory:getRealProfit', payload) as Promise<import('../shared/realProfit').RealProfitView>,
    saveMissingCost: (payload: { shopKey: string; code?: string; productId?: string; name?: string; cost: number }) => ipcRenderer.invoke('plugin:sellerInventory:saveMissingCost', payload) as Promise<{ savedTo: 'sku' | 'ads' | 'creator' }>,
    getAdLink: (payload: { shopKey: string }) => ipcRenderer.invoke('plugin:sellerInventory:getAdLink', payload) as Promise<import('../shared/shopProfit').ShopAdSetting>,
    setAdLink: (payload: { shopKey: string; storeId?: string; rate?: number }) => ipcRenderer.invoke('plugin:sellerInventory:setAdLink', payload) as Promise<{ ok: true }>,
    dataVersion: () => ipcRenderer.invoke('plugin:sellerInventory:dataVersion') as Promise<number>,
    getProgress: () => ipcRenderer.invoke('plugin:sellerInventory:getProgress') as Promise<SiSyncProgress[]>,
    sync: (payload?: { shopKey?: string }) => ipcRenderer.invoke('plugin:sellerInventory:sync', payload) as Promise<{ started: boolean; reason?: 'running' }>,
    openSellerCenter: (shopKey: string, path?: string) => ipcRenderer.invoke('plugin:sellerInventory:openSellerCenter', shopKey, path) as Promise<{ loggedIn: boolean }>,
    listMappings: () => ipcRenderer.invoke('plugin:sellerInventory:listMappings') as Promise<SiMappingRow[]>,
    setMapping: (payload: { skuKey: string; code: string }) => ipcRenderer.invoke('plugin:sellerInventory:setMapping', payload) as Promise<{ ok: true }>,
    applySuggestions: () => ipcRenderer.invoke('plugin:sellerInventory:applySuggestions') as Promise<{ applied: number }>,
    saveSkuSettings: (payload: { code: string; name?: string | null; leadDays?: number | null; safetyDays?: number | null; cost?: number | null }) => ipcRenderer.invoke('plugin:sellerInventory:saveSkuSettings', payload) as Promise<SiSkuSettings>,
    listMoves: (payload?: { code?: string }) => ipcRenderer.invoke('plugin:sellerInventory:listMoves', payload) as Promise<SiStockMove[]>,
    addMove: (payload: SiAddMoveInput) => ipcRenderer.invoke('plugin:sellerInventory:addMove', payload) as Promise<SiStockMove>,
    removeMove: (id: string) => ipcRenderer.invoke('plugin:sellerInventory:removeMove', id) as Promise<{ ok: true }>,
    getSettings: () => ipcRenderer.invoke('plugin:sellerInventory:getSettings') as Promise<SiSettings>,
    saveSettings: (payload: Partial<SiSettings>) => ipcRenderer.invoke('plugin:sellerInventory:saveSettings', payload) as Promise<SiSettings>,
  },
  tiktokCreatorHub: {
    listShops: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:listShops') as Promise<CreatorHubShop[]>,
    importCookies: (payload: CreatorHubImportCookiesInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:importCookies', payload) as Promise<{ shop: CreatorHubShop; merged: boolean; cookies: number; skipped: number }>,
    verifyShop: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:verifyShop', id) as Promise<CreatorHubShop>,
    renameShop: (payload: { id: string; name: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:renameShop', payload) as Promise<CreatorHubShop>,
    removeShop: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:removeShop', id) as Promise<{ ok: true }>,
    openBackend: (payload: { id: string; path?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:openBackend', payload) as Promise<{ url: string; loggedIn: boolean }>,
    syncSamples: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:syncSamples', id) as Promise<CreatorHubSyncJob>,
    syncShop: (payload: { id: string; stages?: CreatorHubSyncStage[] }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:syncShop', payload) as Promise<CreatorHubSyncJob>,
    listVideos: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listVideos', shopId) as Promise<Array<CreatorHubVideo & { sampleId?: string }>>,
    listVideosText: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listVideosText', shopId) as Promise<string[]>,
    listOrders: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listOrders', shopId) as Promise<CreatorHubOrder[]>,
    /** 联盟订单一页（筛选和合计在主进程做） */
    ordersPage: (query: import('../shared/creatorHub').CreatorHubOrdersQuery) => ipcRenderer.invoke('plugin:tiktokCreatorHub:ordersPage', query) as Promise<import('../shared/creatorHub').CreatorHubOrdersPage>,
    /** 达人库列表：同 listPool，去掉列表用不到的大字段（没有热门视频） */
    poolRows: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:poolRows', shopId) as Promise<CreatorHubPoolRow[]>,
    /** 同 poolRows，切成几段文字传（parseRows 拼回来）：几千行对象逐个复制过来会卡界面半秒，文字不会 */
    poolRowsText: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:poolRowsText', shopId) as Promise<string[]>,
    poolSummary: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:poolSummary', shopId) as Promise<{ stamp?: string; total: number; tags: string[] }>,
    listCrm: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listCrm', shopId) as Promise<CreatorHubCrmRow[]>,
    saveProfile: (payload: { shopId: string; creatorId: string; tags?: string[]; note?: string; blocked?: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveProfile', payload) as Promise<CreatorHubCreatorProfile>,
    getOverview: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:getOverview', shopId) as Promise<CreatorHubOverview>,
    /** 币种 → 人民币汇率（几家店币种不一样时页面汇总用） */
    cnyRates: (currencies: string[]) => ipcRenderer.invoke('plugin:tiktokCreatorHub:cnyRates', currencies) as Promise<Record<string, number>>,
    getSyncProgress: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:getSyncProgress', id) as Promise<CreatorHubSyncProgress | null>,
    listSyncJobs: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listSyncJobs', id) as Promise<CreatorHubSyncJob[]>,
    listSamples: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listSamples', shopId) as Promise<CreatorHubSample[]>,
    updateSample: (payload: { id: string; costOverride?: number | null; note?: string | null }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:updateSample', payload) as Promise<CreatorHubSample>,
    listCosts: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listCosts', shopId) as Promise<CreatorHubProductCost[]>,
    sampleCosts: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:sampleCosts', shopId) as Promise<CreatorHubProductCost[]>,
    saveCost: (payload: { shopId: string; productId: string; skuId?: string; productTitle?: string; unitCost: number; shippingCost?: number }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveCost', payload) as Promise<CreatorHubProductCost>,
    removeCost: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:removeCost', id) as Promise<{ ok: true }>,
    getSettings: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:getSettings') as Promise<CreatorHubSettings>,
    saveSettings: (payload: Partial<CreatorHubSettings>) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveSettings', payload) as Promise<CreatorHubSettings>,
    getFulfillment: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:getFulfillment', shopId) as Promise<CreatorHubFulfillmentReport>,
    discoverCreators: (payload: CreatorHubDiscoverQuery) => ipcRenderer.invoke('plugin:tiktokCreatorHub:discoverCreators', payload) as Promise<CreatorHubDiscoverResult>,
    // 第一期「找人」
    marketBrowse: (payload: { query: CreatorHubMarketQuery; rules?: Partial<CreatorHubExclusions>; page: number; /** 只要读到的人里「很适合」的，全部给出来 */ strong?: boolean; /** 哪个页面在要：同一个页面换了条件，旧的不再往下读 */ client?: string; /** 够一页就先给 */ quick?: boolean; /** 只再读一点，不给人 */ settle?: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:marketBrowse', payload) as Promise<CreatorHubMarketPage>,
    marketMeta: (payload: { shopId: string; categories?: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:marketMeta', payload) as Promise<import('../shared/creatorHubFind').CreatorHubMarketMeta>,
    repeatCandidates: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:repeatCandidates', shopId) as Promise<import('../shared/creatorFit').RepeatPage>,
    repeatStart: (payload: import('../shared/creatorFit').RepeatStartInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:repeatStart', payload) as Promise<import('../shared/creatorOutreach').OutreachTaskRow[]>,
    marketPickStart: (payload: { query: CreatorHubMarketQuery; rules?: Partial<CreatorHubExclusions>; count: number }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:marketPickStart', payload) as Promise<CreatorHubPickProgress>,
    marketPickProgress: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:marketPickProgress', shopId) as Promise<CreatorHubPickProgress | null>,
    marketWarm: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:marketWarm', shopId) as Promise<void>,
    marketPickStop: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:marketPickStop', shopId) as Promise<void>,
    marketPickResult: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:marketPickResult', shopId) as Promise<CreatorHubPoolRow[]>,
    importStart: (payload: { shopId: string; text: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:importStart', payload) as Promise<CreatorHubImportProgress>,
    importProgress: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:importProgress', shopId) as Promise<CreatorHubImportProgress | null>,
    importStop: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:importStop', shopId) as Promise<void>,
    platformQuota: (payload: { shopId: string; fresh?: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:platformQuota', payload) as Promise<import('../shared/creatorOutreach').OutreachPlatformQuota | null>,
    competitorCreators: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:competitorCreators') as Promise<CreatorHubCompetitorShop[]>,
    importFileText: (payload: { name: string; data: Uint8Array }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:importFileText', payload) as Promise<{ text: string }>,
    saveToLibrary: (payload: { shopId: string; ids: string[]; listId?: string; newListName?: string; source: 'market' | 'import' }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveToLibrary', payload) as Promise<{ added: number; updated: number; listId?: string }>,
    listLists: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listLists', shopId) as Promise<CreatorHubListSummary[]>,
    createList: (name: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:createList', name) as Promise<CreatorHubList>,
    renameList: (payload: { id: string; name: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:renameList', payload) as Promise<CreatorHubList>,
    removeList: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:removeList', id) as Promise<void>,
    setListMembers: (payload: { ids: string[]; listId: string; member: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:setListMembers', payload) as Promise<{ changed: number }>,
    listMyCreators: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listMyCreators', shopId) as Promise<CreatorHubMyRow[]>,
    listMyCreatorsText: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listMyCreatorsText', shopId) as Promise<string[]>,
    listContacts: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:listContacts') as Promise<import('../shared/creatorHub').CreatorHubContact[]>,
    exportCreators: (input: CreatorHubExportInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:exportCreators', input) as Promise<{ saved: boolean; path?: string; count?: number }>,
    listPool: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:listPool', shopId) as Promise<CreatorHubPoolRow[]>,
    setPoolStar: (payload: { ids: string[]; starred: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:setPoolStar', payload) as Promise<{ ok: true; count: number }>,
    removePool: (ids: string[]) => ipcRenderer.invoke('plugin:tiktokCreatorHub:removePool', ids) as Promise<{ ok: true; count: number }>,
    fetchContacts: (payload: { shopId: string; creators: Array<{ creatorId: string; handle: string }> }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:fetchContacts', payload) as Promise<CreatorHubFetchContactsResult>,
    saveContact: (payload: CreatorHubContactInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveContact', payload) as Promise<CreatorHubContact>,
    logContact: (payload: { shopId: string; creatorId: string; handle: string; channel: CreatorHubContactChannel; note?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:logContact', payload) as Promise<CreatorHubContact>,
    listTemplates: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:listTemplates') as Promise<CreatorHubMessageTemplate[]>,
    saveTemplate: (payload: { id?: string; name: string; body: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveTemplate', payload) as Promise<CreatorHubMessageTemplate[]>,
    removeTemplate: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:removeTemplate', id) as Promise<CreatorHubMessageTemplate[]>,
    openCreatorBackend: (payload: { shopId: string; creatorId: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:openCreatorBackend', payload) as Promise<{ url: string; loggedIn: boolean }>,
    getCreatorDetail: (payload: { shopId: string; creatorId?: string; handle?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:getCreatorDetail', payload) as Promise<CreatorHubCreatorDetail>,
    creatorPicks: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:creatorPicks', shopId) as Promise<import('../shared/creatorPicks').CreatorPicks>,
    ownAccounts: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:ownAccounts') as Promise<import('../shared/creatorOwn').OwnAccounts>,
    setOwnAccount: (payload: { shopId: string; creatorId?: string; handle?: string; own: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:setOwnAccount', payload) as Promise<import('../shared/creatorOwn').OwnAccounts>,
    outreachSettings: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachSettings') as Promise<OutreachSettings>,
    outreachSaveSettings: (payload: Partial<OutreachSettings>) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachSaveSettings', payload) as Promise<OutreachSettings>,
    outreachPlan: (payload: OutreachPlanInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachPlan', payload) as Promise<OutreachPlan>,
    outreachCreate: (payload: OutreachStartInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachCreate', payload) as Promise<OutreachTaskRow>,
    outreachList: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachList', shopId) as Promise<OutreachTaskRow[]>,
    outreachDetail: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachDetail', id) as Promise<OutreachTaskDetail>,
    outreachPause: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachPause', id) as Promise<OutreachTaskRow>,
    outreachResume: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachResume', id) as Promise<OutreachTaskRow>,
    outreachFollow: (id: string, on: boolean) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachFollow', id, on) as Promise<OutreachTaskRow>,
    outreachStop: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachStop', id) as Promise<OutreachTaskRow>,
    outreachRetry: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachRetry', id) as Promise<OutreachTaskRow>,
    outreachRemove: (id: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachRemove', id) as Promise<{ ok: true }>,
    outreachVerified: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachVerified', shopId) as Promise<{ ok: true }>,
    outreachOpenVerify: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachOpenVerify', shopId) as Promise<{ url: string; loggedIn: boolean }>,
    outreachOpenChat: (payload: { shopId: string; creatorId: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachOpenChat', payload) as Promise<{ url: string; loggedIn: boolean }>,
    outreachMarks: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachMarks', shopId) as Promise<OutreachMark[]>,
    outreachProducts: (payload: { shopId: string; q?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachProducts', payload) as Promise<OutreachProductList>,
    outreachProductFacts: (payload: import('../shared/productFacts').ProductFactsInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachProductFacts', payload) as Promise<import('../shared/productFacts').ProductFacts>,
    outreachToday: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachToday', shopId) as Promise<import('../shared/creatorToday').CreatorTodayShop[]>,
    outreachChinese: (payload: { text: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachChinese', payload) as Promise<string>,
    outreachRewrite: (payload: { text: string; kind: OutreachKind; count?: number }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachRewrite', payload) as Promise<string[]>,
    outreachConversations: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachConversations', shopId) as Promise<OutreachConversation[]>,
    outreachFunnel: (shopId?: string, days?: number) => ipcRenderer.invoke('plugin:tiktokCreatorHub:outreachFunnel', shopId, days) as Promise<OutreachFunnel>,
    groupsSummary: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:groupsSummary', shopId) as Promise<import('../shared/creatorOutreach').OutreachGroupSummary>,
    groupsList: (query: import('../shared/creatorOutreach').OutreachGroupQuery) => ipcRenderer.invoke('plugin:tiktokCreatorHub:groupsList', query) as Promise<import('../shared/creatorOutreach').OutreachGroupPage>,
    groupsSync: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:groupsSync', shopId) as Promise<import('../shared/creatorOutreach').OutreachGroupSummary>,
    groupsPreview: (input: import('../shared/creatorOutreach').OutreachGroupOpInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:groupsPreview', input) as Promise<import('../shared/creatorOutreach').OutreachGroupPreview>,
    groupsStart: (input: import('../shared/creatorOutreach').OutreachGroupOpInput & { name?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:groupsStart', input) as Promise<OutreachTaskRow>,
    fillPlan: (input: import('../shared/creatorOutreach').OutreachFillInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:fillPlan', input) as Promise<import('../shared/creatorOutreach').OutreachFillPlan>,
    fillStart: (input: import('../shared/creatorOutreach').OutreachFillInput & { name?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:fillStart', input) as Promise<OutreachTaskRow>,
    // 样品（第三期）
    samplesReview: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesReview', shopId) as Promise<import('../shared/creatorSamples').SampleReviewPage>,
    samplesRules: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesRules', shopId) as Promise<import('../shared/creatorSamples').SampleRules>,
    saveSamplesRules: (shopId: string, input: Partial<import('../shared/creatorSamples').SampleRules>) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveSamplesRules', shopId, input) as Promise<import('../shared/creatorSamples').SampleRules>,
    samplesRulesPreview: (shopId: string, input: Partial<import('../shared/creatorSamples').SampleRules>) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesRulesPreview', shopId, input) as Promise<{ approve: number; reject: number; keep: number; reasons: Record<string, number> }>,
    samplesStart: (input: import('../shared/creatorSamples').SampleReviewStartInput) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesStart', input) as Promise<OutreachTaskRow>,
    samplesRefresh: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesRefresh', shopId) as Promise<{ pending: number }>,
    samplesShip: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesShip', shopId) as Promise<import('../shared/creatorSamples').SampleShipPage>,
    saveSamplesNudge: (shopId: string, input: Partial<import('../shared/creatorSamples').SampleNudge>) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveSamplesNudge', shopId, input) as Promise<import('../shared/creatorSamples').SampleNudge>,
    samplesNudge: (input: { shopId: string; applyIds: string[]; message?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesNudge', input) as Promise<OutreachTaskRow[]>,
    samplesEffect: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:samplesEffect', shopId) as Promise<import('../shared/creatorSamples').SampleEffectPage>,
    inboxList: (query: import('../shared/creatorInbox').InboxQuery) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxList', query) as Promise<import('../shared/creatorInbox').InboxPage>,
    inboxRefresh: (shopId: string, quiet?: boolean, more?: boolean) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxRefresh', shopId, quiet, more) as Promise<import('../shared/creatorInbox').InboxPage>,
    inboxThread: (payload: { shopId: string; conversationId: string; local?: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxThread', payload) as Promise<import('../shared/creatorInbox').InboxThread>,
    inboxSuggest: (payload: { shopId: string; conversationId: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxSuggest', payload) as Promise<import('../shared/creatorInbox').InboxSuggestion>,
    inboxTranslate: (payload: { shopId: string; conversationId: string; text: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxTranslate', payload) as Promise<{ lang: string; text: string }>,
    inboxSend: (payload: { shopId: string; conversationId: string; text: string; zh?: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxSend', payload) as Promise<import('../shared/creatorInbox').InboxThread>,
    inboxSetCategory: (payload: { shopId: string; conversationId: string; category: import('../shared/creatorInbox').InboxCategory }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxSetCategory', payload) as Promise<import('../shared/creatorInbox').InboxConversation>,
    inboxArchive: (payload: { shopId: string; conversationId: string; archived: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxArchive', payload) as Promise<import('../shared/creatorInbox').InboxConversation>,
    inboxAutoSettings: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxAutoSettings', shopId) as Promise<import('../shared/creatorInbox').InboxAutoSettings & { usedToday: number }>,
    saveInboxAutoSettings: (shopId: string, input: Partial<import('../shared/creatorInbox').InboxAutoSettings>) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveInboxAutoSettings', shopId, input) as Promise<import('../shared/creatorInbox').InboxAutoSettings & { usedToday: number }>,
    inboxSummary: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:inboxSummary', shopId) as Promise<import('../shared/creatorInbox').InboxSummary[]>,
    creatorMoney: (payload: { shopId?: string; days?: number }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:creatorMoney', payload) as Promise<import('../shared/creatorMoney').CreatorMoneyReport>,
    creatorMoneyRows: (payload: import('../shared/creatorMoney').CreatorMoneyQuery) => ipcRenderer.invoke('plugin:tiktokCreatorHub:creatorMoneyRows', payload) as Promise<import('../shared/creatorMoney').CreatorMoneyPage>,
    creatorMoneyMap: (payload: { shopId?: string; days?: number }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:creatorMoneyMap', payload) as Promise<import('../shared/creatorMoney').CreatorMoneyMap>,
    ledgerList: (shopId?: string, days?: number) => ipcRenderer.invoke('plugin:tiktokCreatorHub:ledgerListPacked', shopId, days).then((bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes))) as Promise<import('../main/modules/tiktok-creator-hub/ledger').LedgerPage>,
    orderIndexProgress: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:orderIndexProgress') as Promise<{ done: number; total: number } | null>,
    ledgerDetail: (payload: { shopId?: string; key: string; days?: number }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:ledgerDetail', payload) as Promise<import('../shared/creatorLedger').LedgerDetail | null>,
    levelRules: (shopId: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:levelRules', shopId) as Promise<import('../shared/creatorLedger').LevelRules>,
    saveLevelRules: (payload: { shopId: string; rules: Partial<import('../shared/creatorLedger').LevelRules> }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveLevelRules', payload) as Promise<import('../shared/creatorLedger').LevelRules>,
    previewLevelRules: (payload: { shopId?: string; rules: Partial<import('../shared/creatorLedger').LevelRules> }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:previewLevelRules', payload) as Promise<import('../shared/creatorLedger').LevelPreview>,
    setRepeat: (payload: { keys: string[]; repeat: boolean }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:setRepeat', payload) as Promise<{ changed: number }>,
    setLevel: (payload: { key: string; level: import('../shared/creatorLedger').LedgerLevel | null }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:setLevel', payload) as Promise<unknown>,
    saveFilterList: (payload: { id?: string; name: string; filter: import('../shared/creatorLedger').LedgerFilter }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveFilterList', payload) as Promise<{ id: string; name: string }>,
    sparkList: (shopId?: string) => ipcRenderer.invoke('plugin:tiktokCreatorHub:sparkList', shopId) as Promise<{ records: import('../shared/creatorLedger').SparkRecord[]; worth: string[]; auto?: boolean }>,
    sparkRequested: (payload: { shopId: string; videos: Array<{ videoId: string; creatorId: string }> }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:sparkRequested', payload) as Promise<import('../shared/creatorLedger').SparkRecord[]>,
    sparkSetCode: (payload: { videoId: string; code: string | null }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:sparkSetCode', payload) as Promise<import('../shared/creatorLedger').SparkRecord>,
    sparkApply: (payload: { videoId: string }) => ipcRenderer.invoke('plugin:tiktokCreatorHub:sparkApply', payload) as Promise<import('../shared/creatorLedger').SparkRecord>,
    saveSparkAuto: (on: boolean) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveSparkAuto', on) as Promise<boolean>,
    onSparkChanged: (callback: () => void) => {
      const handler = () => callback()
      ipcRenderer.on('plugin:tiktokCreatorHub:sparkChanged', handler)
      return () => { ipcRenderer.off('plugin:tiktokCreatorHub:sparkChanged', handler) }
    },
    onInboxChanged: (callback: (payload: import('../shared/creatorInbox').InboxChange) => void) => {
      const handler = (_event: unknown, payload: import('../shared/creatorInbox').InboxChange) => callback(payload)
      ipcRenderer.on('plugin:tiktokCreatorHub:inboxChanged', handler)
      return () => { ipcRenderer.off('plugin:tiktokCreatorHub:inboxChanged', handler) }
    },
    /** 每天自动同步达人数据（和 AI 店长里的是同一个开关） */
    getAutoSync: () => ipcRenderer.invoke('plugin:tiktokCreatorHub:getAutoSync') as Promise<import('../shared/creatorHub').CreatorHubAutoSync>,
    saveAutoSync: (input: import('../shared/creatorHub').CreatorHubAutoSync) => ipcRenderer.invoke('plugin:tiktokCreatorHub:saveAutoSync', input) as Promise<import('../shared/creatorHub').CreatorHubAutoSync>,
    /** 点了电脑右下角的新回复通知：打开那家店、那个人 */
    onInboxOpen: (callback: (payload: { shopId: string; conversationId: string }) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: { shopId: string; conversationId: string }) => callback(payload)
      ipcRenderer.on('plugin:tiktokCreatorHub:inboxOpen', handler)
      return () => { ipcRenderer.off('plugin:tiktokCreatorHub:inboxOpen', handler) }
    },
    onOutreachChanged: (callback: (payload: OutreachChange) => void) => {
      const handler = (_event: unknown, payload: OutreachChange) => callback(payload)
      ipcRenderer.on('plugin:tiktokCreatorHub:outreachChanged', handler)
      return () => { ipcRenderer.off('plugin:tiktokCreatorHub:outreachChanged', handler) }
    },
  },
  tiktokGmvMax: {
    getLiveBoard: (payload?: { days?: number }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getLiveBoard', payload) as Promise<import('../shared/liveBoard').LiveBoard | null>,
    getV2Workspace: (payload?: { storeId?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getV2Workspace', payload),
    saveV2Settings: (payload: { storeId?: string; marginPercent?: number | null; thresholds?: Record<string, number> }) => ipcRenderer.invoke('plugin:tiktokGmvMax:saveV2Settings', payload),
    recordV2Change: (payload: { campaignId: string; kind: 'roi' | 'budget' | 'products' | 'status' | 'other'; from?: number; to?: number; note?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:recordV2Change', payload),
    undoV2Change: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:undoV2Change', payload),
    getDashboard: (payload?: { startDate?: string; endDate?: string; includeCreativeMetrics?: boolean }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getDashboard', payload),
    getCampaignWorkspace: (payload: { campaignId: string; startDate?: string; endDate?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getCampaignWorkspace', payload),
    getCampaignPage: (payload?: { campaignIds?: string[]; page?: number; pageSize?: number; startDate?: string; endDate?: string; storeId?: string; campaignType?: string; status?: string; pacingState?: string; search?: string; minSpend?: number; minOrders?: number; minRoi?: number; minUtilization?: number; sortBy?: string; sortDirection?: 'asc' | 'desc' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getCampaignPage', payload),
    getCreativePage: (payload?: { page?: number; pageSize?: number; startDate?: string; endDate?: string; storeId?: string; campaignId?: string; source?: string; state?: string; segment?: string; search?: string; minSpend?: number; minOrders?: number; minRoi?: number; maxCpa?: number; minCtr?: number; sortBy?: string; sortDirection?: 'asc' | 'desc' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getCreativePage', payload),
    getProductPage: (payload?: { productIds?: string[]; page?: number; pageSize?: number; startDate?: string; endDate?: string; storeId?: string; campaignId?: string; state?: string; allocationState?: string; search?: string; minSpend?: number; minOrders?: number; minRoi?: number; minScore?: number; sortBy?: string; sortDirection?: 'asc' | 'desc' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getProductPage', payload),
    getProductCostPage: (payload?: { page?: number; pageSize?: number; storeId?: string; campaignId?: string; scope?: string; completeness?: string; search?: string; sortBy?: string; sortDirection?: 'asc' | 'desc'; startDate?: string; endDate?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getProductCostPage', payload),
    getProductCost: (payload: { storeId: string; campaignId: string; productId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getProductCost', payload),
    getProductSpecs: (payload: { productId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getProductSpecs', payload) as Promise<Array<{ skuId: string; name: string; sellerSku: string }>>,
    exportProductCosts: (payload?: { storeId?: string; campaignId?: string; search?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:exportProductCosts', payload),
    importProductCosts: (payload: { csv: string; storeId?: string; campaignId?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:importProductCosts', payload),
    getListEntryPage: (payload?: { page?: number; pageSize?: number; storeId?: string; campaignId?: string; mode?: string; entityType?: string; search?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getListEntryPage', payload),
    getActionPage: (payload?: { page?: number; pageSize?: number; startDate?: string; endDate?: string; storeId?: string; campaignId?: string; status?: string; actionType?: string; risk?: string; search?: string; sortBy?: string; sortDirection?: 'asc' | 'desc' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getActionPage', payload),
    getOutcomePage: (payload?: { page?: number; pageSize?: number; startDate?: string; endDate?: string; storeId?: string; campaignId?: string; successful?: boolean; sortDirection?: 'asc' | 'desc' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getOutcomePage', payload),
    getAuditPage: (payload?: { page?: number; pageSize?: number; startDate?: string; endDate?: string; storeId?: string; campaignId?: string; status?: string; action?: string; search?: string; sortDirection?: 'asc' | 'desc' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getAuditPage', payload),
    connect: (payload?: { name?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:connect', payload),
    disconnect: (payload: { connectionId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:disconnect', payload),
    reconnect: (payload: { connectionId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:reconnect', payload),
    sync: () => ipcRenderer.invoke('plugin:tiktokGmvMax:sync'),
    syncAccounts: () => ipcRenderer.invoke('plugin:tiktokGmvMax:syncAccounts'),
    syncCampaigns: () => ipcRenderer.invoke('plugin:tiktokGmvMax:syncCampaigns'),
    syncCatalogs: () => ipcRenderer.invoke('plugin:tiktokGmvMax:syncCatalogs'),
    runSyncJob: (payload: { action: 'data' | 'catalog' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:runSyncJob', payload),
    getSyncJob: (payload: { jobId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getSyncJob', payload),
    onSyncProgress: (callback: (progress: import('../main/modules/tiktok-gmv-max/types').GmvMaxSyncProgress) => void) => {
      const handler = (_event: unknown, progress: import('../main/modules/tiktok-gmv-max/types').GmvMaxSyncProgress) => callback(progress)
      ipcRenderer.on('plugin:tiktokGmvMax:syncProgress', handler)
      return () => {
        ipcRenderer.off('plugin:tiktokGmvMax:syncProgress', handler)
      }
    },
    getSopWorkspace: () => ipcRenderer.invoke('plugin:tiktokGmvMax:getSopWorkspace'),
    getCoachWorkspace: () => ipcRenderer.invoke('plugin:tiktokGmvMax:getCoachWorkspace'),
    refreshCoachDecision: (payload?: { sopInstanceId?: string; force?: boolean }) => ipcRenderer.invoke('plugin:tiktokGmvMax:refreshCoachDecision', payload),
    getCoachRun: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getCoachRun', payload),
    getCommandCenter: () => ipcRenderer.invoke('plugin:tiktokGmvMax:getCommandCenter'),
    runSopAutomation: (payload?: { sopInstanceId?: string; force?: boolean }) => ipcRenderer.invoke('plugin:tiktokGmvMax:runSopAutomation', payload),
    startSop: (payload: { campaignId: string; productId?: string; productName?: string; startDate?: string; track?: 'new_product' | 'mature_product' | 'live'; trackOverrideReason?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:startSop', payload),
    updateSop: (payload: { id: string; status?: 'active' | 'paused' | 'completed'; productName?: string; track?: 'new_product' | 'mature_product' | 'live'; trackOverrideReason?: string; clearTrackOverride?: boolean; automationEnabled?: boolean; automationMode?: 'diagnostic_only' | 'draft_actions' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:updateSop', payload),
    completeSopTask: (payload: { id: string; evidence?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:completeSopTask', payload),
    saveSupplementalMetrics: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:saveSupplementalMetrics', payload),
    importSupplementalMetrics: (payload: { csv: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:importSupplementalMetrics', payload),
    exportSupplementalMetricsTemplate: () => ipcRenderer.invoke('plugin:tiktokGmvMax:exportSupplementalMetricsTemplate'),
    createSopInterventionDraft: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:createSopInterventionDraft', payload),
    recordExternalSopIntervention: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:recordExternalSopIntervention', payload),
    verifyExternalSopIntervention: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:verifyExternalSopIntervention', payload),
    selectEvidenceAttachment: () => ipcRenderer.invoke('plugin:tiktokGmvMax:selectEvidenceAttachment'),
    retryWinnerDraft: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:retryWinnerDraft', payload),
    getReport: (payload: { campaignId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:getReport', payload),
    evaluate: (payload?: { campaignId?: string; scope?: 'all' | 'creative' }) => ipcRenderer.invoke('plugin:tiktokGmvMax:evaluate', payload),
    analyzeGrowth: () => ipcRenderer.invoke('plugin:tiktokGmvMax:analyzeGrowth'),
    syncRealtime: () => ipcRenderer.invoke('plugin:tiktokGmvMax:syncRealtime'),
    savePolicy: (payload: {
      campaignId: string
      preset?: 'roi_guard' | 'balanced_growth' | 'gmv_growth'
      automationEnabled?: boolean
      minRoi?: string
      promotionAutoExecutionEnabled?: boolean
      targetCpa?: string
      creativeTestBudget?: string
      profitSafetyMarginPercent?: number
      budgetPermission?: boolean
      roiPermission?: boolean
      statusPermission?: boolean
      creativePermission?: boolean
      sessionPermission?: boolean
      shadowMode?: boolean
      pilotEnabled?: boolean
      pauseOnZeroOrders?: boolean
    }) => ipcRenderer.invoke('plugin:tiktokGmvMax:savePolicy', payload),
    approve: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:approve', payload),
    approveBatch: (payload: { ids: string[] }) => ipcRenderer.invoke('plugin:tiktokGmvMax:approveBatch', payload),
    pushCreativeChanges: (payload: { operation: 'REMOVE' | 'ADD'; items: Array<{ campaignId: string; creativeId: string; label?: string }> }) => ipcRenderer.invoke('plugin:tiktokGmvMax:pushCreativeChanges', payload),
    setEmergencyStop: (payload: { stopped: boolean; reason?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:setEmergencyStop', payload),
    reject: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:reject', payload),
    approvePortfolio: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:approvePortfolio', payload),
    rejectPortfolio: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:rejectPortfolio', payload),
    saveStoreCost: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:saveStoreCost', payload),
    saveProductCost: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:saveProductCost', payload),
    removeProductCost: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:removeProductCost', payload),
    saveRuleGroup: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:saveRuleGroup', payload),
    removeRuleGroup: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:removeRuleGroup', payload),
    bindRuleGroup: (payload: { campaignId: string; ruleGroupId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:bindRuleGroup', payload),
    unbindRuleGroup: (payload: { campaignId: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:unbindRuleGroup', payload),
    saveListEntry: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:saveListEntry', payload),
    removeListEntry: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:removeListEntry', payload),
    backtest: (payload?: { campaignId?: string; days?: number }) => ipcRenderer.invoke('plugin:tiktokGmvMax:backtest', payload),
    rollback: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:rollback', payload),
    getAlerts: () => ipcRenderer.invoke('plugin:tiktokGmvMax:getAlerts'),
    applyManualChange: (payload: { campaignId: string; budget?: string | number; roasBid?: string | number; operationStatus?: string }) => ipcRenderer.invoke('plugin:tiktokGmvMax:applyManualChange', payload),
    applyManualChanges: (payload: { changes: Array<{ campaignId: string; budget?: string | number; roasBid?: string | number; operationStatus?: string }> }) => ipcRenderer.invoke('plugin:tiktokGmvMax:applyManualChanges', payload),
    saveNotificationConfig: (payload: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokGmvMax:saveNotificationConfig', payload),
  },
  tiktokListing: {
    list: () => ipcRenderer.invoke('plugin:tiktokListing:list'),
    createOrUpdate: (payload: any) => ipcRenderer.invoke('plugin:tiktokListing:createOrUpdate', payload),
    generate: (payload: { id: string }) => ipcRenderer.invoke('plugin:tiktokListing:generate', payload),
    remove: (id: string) => ipcRenderer.invoke('plugin:tiktokListing:remove', id),
  },
  styleReference: {
    analyze: (payload: { videoPath: string }) => ipcRenderer.invoke('plugin:styleReference:analyze', payload),
    list: () => ipcRenderer.invoke('plugin:styleReference:list'),
  },
  museCreative: {
    /** `remote`: shown on the web, where accounts cannot be changed. */
    listAccounts: (): Promise<{ encryptionAvailable: boolean; accounts: MuseAccount[]; remote?: boolean }> => ipcRenderer.invoke('plugin:museCreative:listAccounts'),
    createAccount: (payload: { name: string; proxy: string }): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:createAccount', payload),
    updateAccount: (payload: { id: string; name?: string; proxy?: string }): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:updateAccount', payload),
    setEnabled: (payload: { id: string; enabled: boolean }): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:setEnabled', payload),
    acceptExit: (id: string): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:acceptExit', id),
    testAccount: (id: string): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:testAccount', id),
    login: (id: string): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:login', id),
    cancelLogin: (id: string): Promise<void> => ipcRenderer.invoke('plugin:museCreative:cancelLogin', id),
    importCookies: (payload: { id: string; cookieJson: string }): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:importCookies', payload),
    removeAccount: (id: string): Promise<{ ok: true }> => ipcRenderer.invoke('plugin:museCreative:removeAccount', id),
    listJobs: (): Promise<MuseQueue> => ipcRenderer.invoke('plugin:museCreative:listJobs'),
    createJobs: (payload: MuseCreateInput): Promise<MuseJob[]> => ipcRenderer.invoke('plugin:museCreative:createJobs', payload),
    retryJob: (id: string): Promise<void> => ipcRenderer.invoke('plugin:museCreative:retryJob', id),
    dismissJob: (id: string): Promise<void> => ipcRenderer.invoke('plugin:museCreative:dismissJob', id),
    approveImages: (ids: string[]): Promise<{ done: number }> => ipcRenderer.invoke('plugin:museCreative:approveImages', ids),
    redoImage: (payload: { id: string; region?: { x: number; y: number; width: number; height: number }; closing?: boolean }): Promise<void> => ipcRenderer.invoke('plugin:museCreative:redoImage', payload),
    getStillCandidates: (id: string) => ipcRenderer.invoke('plugin:museCreative:getStillCandidates', id),
    pickStill: (payload: { id: string; index: number }): Promise<void> => ipcRenderer.invoke('plugin:museCreative:pickStill', payload),
    regenerateStills: (id: string): Promise<void> => ipcRenderer.invoke('plugin:museCreative:regenerateStills', id),
    saveSettings: (payload: Partial<MuseSettings>): Promise<MuseSettings> => ipcRenderer.invoke('plugin:museCreative:saveSettings', payload),
    listPrompts: (kind: MusePromptKind): Promise<MusePromptVersion[]> => ipcRenderer.invoke('plugin:museCreative:listPrompts', kind),
    updatePrompt: (payload: { id: string; name?: string; prompt: string }): Promise<MusePromptVersion> => ipcRenderer.invoke('plugin:museCreative:updatePrompt', payload),
    copyPrompt: (payload: { kind: MusePromptKind; name?: string; prompt: string }): Promise<MusePromptVersion> => ipcRenderer.invoke('plugin:museCreative:copyPrompt', payload),
    activatePrompt: (id: string): Promise<MusePromptVersion> => ipcRenderer.invoke('plugin:museCreative:activatePrompt', id),
    rollbackPrompt: (id: string): Promise<MusePromptVersion> => ipcRenderer.invoke('plugin:museCreative:rollbackPrompt', id),
    moveAccount: (payload: { id: string; step: -1 | 1 }): Promise<void> => ipcRenderer.invoke('plugin:museCreative:moveAccount', payload),
    queryQuota: (id: string): Promise<MuseAccount> => ipcRenderer.invoke('plugin:museCreative:queryQuota', id),
    getJob: (id: string): Promise<MuseJob> => ipcRenderer.invoke('plugin:museCreative:getJob', id),
    removeJobs: (ids: string[]): Promise<{ done: number; skipped: number }> => ipcRenderer.invoke('plugin:museCreative:removeJobs', ids),
    addSubtitles: (payload: { ids: string[]; titleConfig: { strategy?: 'single_for_all' | 'random_pool'; singleText?: string; titlePool?: string[] }; captionStyle?: Record<string, unknown>; layoutPolicy?: Record<string, unknown> }): Promise<{ done: number; failed: number }> => ipcRenderer.invoke('plugin:museCreative:addSubtitles', payload),
    revertSubtitles: (ids: string[]): Promise<{ done: number }> => ipcRenderer.invoke('plugin:museCreative:revertSubtitles', ids),
    exportJobs: (payload: { ids: string[]; outputDir: string }): Promise<{ done: number; outputDir: string }> => ipcRenderer.invoke('plugin:museCreative:exportJobs', payload),
    cancelQueuedJobs: (): Promise<number> => ipcRenderer.invoke('plugin:museCreative:cancelQueuedJobs'),
    setQueuePaused: (paused: boolean): Promise<void> => ipcRenderer.invoke('plugin:museCreative:setQueuePaused', paused),
    setQueueConcurrency: (value: number): Promise<void> => ipcRenderer.invoke('plugin:museCreative:setQueueConcurrency', value),
    collectJob: (id: string): Promise<void> => ipcRenderer.invoke('plugin:museCreative:collectJob', id),
    cancelJob: (id: string): Promise<void> => ipcRenderer.invoke('plugin:museCreative:cancelJob', id),
  },
  tiktokCreative: {
    list: () => ipcRenderer.invoke('plugin:tiktokCreative:list'),
    listSummary: (payload?: { ids?: string[] }) => ipcRenderer.invoke('plugin:tiktokCreative:listSummary', payload),
    getTask: (id: string) => ipcRenderer.invoke('plugin:tiktokCreative:getTask', id),
    onChanged: (callback: (payload: { taskIds: string[] }) => void) => {
      const handler = (_event: unknown, payload: { taskIds: string[] }) => callback(payload)
      ipcRenderer.on('plugin:tiktokCreative:changed', handler)
      return () => {
        ipcRenderer.off('plugin:tiktokCreative:changed', handler)
      }
    },
    getSettings: () => ipcRenderer.invoke('plugin:tiktokCreative:getSettings'),
    saveSettings: (payload: { imageRetryLimit?: number; qualityCheckerEnabled?: boolean }) => ipcRenderer.invoke('plugin:tiktokCreative:saveSettings', payload),
    listAccounts: () => ipcRenderer.invoke('plugin:tiktokCreative:listAccounts'),
    listPromptVersions: (kind: 'image' | 'video' = 'video') => ipcRenderer.invoke('plugin:tiktokCreative:listPromptVersions', kind),
    createPromptVersion: (payload: { name: string; prompt: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:tiktokCreative:createPromptVersion', payload),
    updatePromptVersion: (payload: { id: string; name: string; prompt: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:tiktokCreative:updatePromptVersion', payload),
    activatePromptVersion: (payload: { id: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:tiktokCreative:activatePromptVersion', payload),
    rollbackPromptVersion: (payload: { id: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:tiktokCreative:rollbackPromptVersion', payload),
    importAccount: (payload: { id?: string; name: string; cookieJson: string }) => ipcRenderer.invoke('plugin:tiktokCreative:importAccount', payload),
    updateAccount: (payload: { id: string; name?: string; enabled?: boolean; priority?: number }) => ipcRenderer.invoke('plugin:tiktokCreative:updateAccount', payload),
    testAccount: (id: string) => ipcRenderer.invoke('plugin:tiktokCreative:testAccount', id),
    removeAccount: (id: string) => ipcRenderer.invoke('plugin:tiktokCreative:removeAccount', id),
    createFromReference: (payload: { referenceImagePaths: string[]; productId: string; prompt?: string; promptKind?: 'image' | 'video'; promptVersionId?: string; durationSec?: number; mode?: 'reference_to_video' | 'image_to_video'; zoomPercent?: number; styleReferenceId?: string }) => ipcRenderer.invoke('plugin:tiktokCreative:createFromReference', payload),
    createFromStyleReference: (payload: { styleReferenceId: string; productIds: string[]; mode?: 'reference_to_video' | 'image_to_video' }) => ipcRenderer.invoke('plugin:tiktokCreative:createFromStyleReference', payload),
    retryShot: (payload: {
      id: string
      shotId: string
      replacementRegion?: { x: number; y: number; width: number; height: number }
      retryMode?: 'auto' | 'manual_once'
    }) => ipcRenderer.invoke('plugin:tiktokCreative:retryShot', payload),
    getStillCandidates: (payload: { id: string; shotId: string }) => ipcRenderer.invoke('plugin:tiktokCreative:getStillCandidates', payload),
    pickStill: (payload: { id: string; shotId: string; index: number }) => ipcRenderer.invoke('plugin:tiktokCreative:pickStill', payload),
    regenerateStills: (payload: { id: string; shotId: string }) => ipcRenderer.invoke('plugin:tiktokCreative:regenerateStills', payload),
    continueWithVideo: (payload: { id: string; shotId: string }) => ipcRenderer.invoke('plugin:tiktokCreative:continueWithVideo', payload),
    exportItems: (payload: { taskId: string; shotIds: string[]; outputDir: string }) => ipcRenderer.invoke('plugin:tiktokCreative:exportItems', payload),
    removeShot: (payload: { taskId: string; shotId: string }) => ipcRenderer.invoke('plugin:tiktokCreative:removeShot', payload),
    generateSubtitles: (payload: { items: Array<{ taskId: string; shotId: string }>; titleText?: string; titleConfig?: { strategy?: 'single_for_all' | 'random_pool'; singleText?: string; titlePool?: string[] }; captionStyle?: Record<string, unknown>; overlayImageConfig?: Record<string, unknown>; layoutPolicy?: Record<string, unknown> }) => ipcRenderer.invoke('plugin:tiktokCreative:generateSubtitles', payload),
    revertSubtitles: (payload: { taskId: string; shotId: string }) => ipcRenderer.invoke('plugin:tiktokCreative:revertSubtitles', payload),
    revertSubtitlesBatch: (payload: { items: Array<{ taskId: string; shotId: string }> }) => ipcRenderer.invoke('plugin:tiktokCreative:revertSubtitlesBatch', payload),
    remove: (id: string) => ipcRenderer.invoke('plugin:tiktokCreative:remove', id),
  },
  tiktokPublisher: {
    credentialStatus: () => ipcRenderer.invoke('plugin:tiktokPublisher:credentialStatus'),
    saveCredential: (key: string) => ipcRenderer.invoke('plugin:tiktokPublisher:saveCredential', key),
    clearCredential: () => ipcRenderer.invoke('plugin:tiktokPublisher:clearCredential'),
    testCredential: () => ipcRenderer.invoke('plugin:tiktokPublisher:testCredential'),
    connections: () => ipcRenderer.invoke('plugin:tiktokPublisher:connections'),
    products: (connection?: string) => ipcRenderer.invoke('plugin:tiktokPublisher:products', connection),
    productsPage: (connection?: string, options?: { pageSize?: number; pageToken?: string; query?: string; includeTotal?: boolean }) => ipcRenderer.invoke('plugin:tiktokPublisher:productsPage', connection, options),
    trendingMusic: (connection: string) => ipcRenderer.invoke('plugin:tiktokPublisher:trendingMusic', connection),
    music: (query: string, connection?: string) => ipcRenderer.invoke('plugin:tiktokPublisher:music', query, connection),
    listTasks: () => ipcRenderer.invoke('plugin:tiktokPublisher:listTasks'),
    /** 排好时间、到点会自己发的任务编号 */
    autoQueue: () => ipcRenderer.invoke('plugin:tiktokPublisher:autoQueue') as Promise<string[]>,
    removeTask: (id: string) => ipcRenderer.invoke('plugin:tiktokPublisher:removeTask', id),
    updateTask: (id: string, patch: Record<string, unknown>) => ipcRenderer.invoke('plugin:tiktokPublisher:updateTask', id, patch),
    createDrafts: (payload: { items: Array<{ taskId: string; shotId: string }>; defaults?: Record<string, unknown> }) => ipcRenderer.invoke('plugin:tiktokPublisher:createDrafts', payload),
    createDraftsFromPaths: (payload: { paths: string[]; defaults?: Record<string, unknown> }) => ipcRenderer.invoke('plugin:tiktokPublisher:createDraftsFromPaths', payload),
    photoProducts: () => ipcRenderer.invoke('plugin:tiktokPublisher:photoProducts') as Promise<import('../shared/photoPicks').PhotoProductRow[]>,
    productPhotos: (productId: string) => ipcRenderer.invoke('plugin:tiktokPublisher:productPhotos', productId) as Promise<import('../shared/photoPicks').ProductPhoto[]>,
    checkPhotos: (payload: { paths: string[]; taskId?: string }) => ipcRenderer.invoke('plugin:tiktokPublisher:checkPhotos', payload) as Promise<import('../shared/photoPicks').PhotoCheck[]>,
    photoShots: (productId: string) => ipcRenderer.invoke('plugin:tiktokPublisher:photoShots', productId) as Promise<import('../shared/photoShots').PhotoShotsState>,
    startPhotoShots: (payload: { productId: string; kinds: Array<import('../shared/photoShots').PhotoShotKind>; each: number }) => ipcRenderer.invoke('plugin:tiktokPublisher:startPhotoShots', payload) as Promise<import('../shared/photoShots').PhotoShotsState>,
    startPhotoShotsBatch: (payload: { productIds: string[]; kinds: Array<import('../shared/photoShots').PhotoShotKind>; each: number }) => ipcRenderer.invoke('plugin:tiktokPublisher:startPhotoShotsBatch', payload) as Promise<{ queued: number; skipped: string[] }>,
    photoShotsQueue: () => ipcRenderer.invoke('plugin:tiktokPublisher:photoShotsQueue') as Promise<import('../shared/photoShots').PhotoShotsQueue>,
    stopPhotoShots: () => ipcRenderer.invoke('plugin:tiktokPublisher:stopPhotoShots') as Promise<void>,
    retryPhotoShot: (id: string) => ipcRenderer.invoke('plugin:tiktokPublisher:retryPhotoShot', id) as Promise<void>,
    removePhotoShot: (id: string) => ipcRenderer.invoke('plugin:tiktokPublisher:removePhotoShot', id) as Promise<void>,
    savePhotoShotStyle: (style: Partial<import('../shared/photoShots').PhotoShotStyle>) => ipcRenderer.invoke('plugin:tiktokPublisher:savePhotoShotStyle', style) as Promise<import('../shared/photoShots').PhotoShotStyle>,
    savePhotoPost: (payload: Record<string, unknown> & { photoPaths: string[] }) => ipcRenderer.invoke('plugin:tiktokPublisher:savePhotoPost', payload),
    precheck: (ids: string[]) => ipcRenderer.invoke('plugin:tiktokPublisher:precheck', ids),
    submitCheck: (payload: import('../shared/publishCheck').PublishCheckInput) => ipcRenderer.invoke('plugin:tiktokPublisher:submitCheck', payload) as Promise<import('../shared/publishCheck').PublishCheck>,
    submitRelease: (ids: string[]) => ipcRenderer.invoke('plugin:tiktokPublisher:submitRelease', ids) as Promise<boolean>,
    submit: (ids: string[]) => ipcRenderer.invoke('plugin:tiktokPublisher:submit', ids),
    refresh: () => ipcRenderer.invoke('plugin:tiktokPublisher:refresh'),
    matrixAccounts: () => ipcRenderer.invoke('plugin:tiktokPublisher:matrixAccounts') as Promise<MatrixAccountSettings[]>,
    matrixSaveAccounts: (list: Array<Partial<MatrixAccountSettings> & { uid: string }>) => ipcRenderer.invoke('plugin:tiktokPublisher:matrixSaveAccounts', list) as Promise<MatrixAccountSettings[]>,
    matrixDistribute: (payload: { taskIds: string[]; accounts: Array<{ uid: string; name?: string }>; startAt?: string; videoVariants?: boolean; captionVariants?: boolean }) =>
      ipcRenderer.invoke('plugin:tiktokPublisher:matrixDistribute', payload) as Promise<{ batchId: string; tasks: any[]; created: number; variants: number; skipped: Array<{ key: string; uid: string; name: string; reason: 'paused' | 'no_slot' }>; firstAt?: string; lastAt?: string }>,
    matrixRetryVariants: (ids: string[]) => ipcRenderer.invoke('plugin:tiktokPublisher:matrixRetryVariants', ids),
    matrixUseOriginal: (ids: string[]) => ipcRenderer.invoke('plugin:tiktokPublisher:matrixUseOriginal', ids),
    localizeCreate: (payload: { taskIds: string[]; languages: string[]; voice?: 'female' | 'male'; originalAudio?: 'duck' | 'mute'; coverOldSubtitles?: boolean }) =>
      ipcRenderer.invoke('plugin:tiktokPublisher:localizeCreate', payload) as Promise<{ tasks: any[] }>,
    localizeRetry: (ids: string[]) => ipcRenderer.invoke('plugin:tiktokPublisher:localizeRetry', ids),
    geelarkStatus: () => ipcRenderer.invoke('plugin:tiktokPublisher:geelarkStatus') as Promise<GeelarkStatus>,
    geelarkSave: (payload: { baseUrl?: string; appId?: string; apiKey?: string; accessToken?: string; platforms?: string[] }) => ipcRenderer.invoke('plugin:tiktokPublisher:geelarkSave', payload) as Promise<GeelarkStatus>,
    geelarkClear: () => ipcRenderer.invoke('plugin:tiktokPublisher:geelarkClear') as Promise<GeelarkStatus>,
    geelarkTest: () => ipcRenderer.invoke('plugin:tiktokPublisher:geelarkTest') as Promise<{ phones: number }>,
    warmupStatus: () => ipcRenderer.invoke('plugin:tiktokPublisher:warmupStatus') as Promise<WarmupStatus>,
    warmupRunNow: () => ipcRenderer.invoke('plugin:tiktokPublisher:warmupRunNow') as Promise<{ created: number; status: WarmupStatus }>,
    profitReport: () => ipcRenderer.invoke('plugin:tiktokPublisher:profitReport') as Promise<PublishProfitReport>,
  },
  livePhoto: {
    list: () => ipcRenderer.invoke('plugin:livePhoto:list'),
    listSummaries: (payload?: { page?: number; pageSize?: number; filter?: 'all' | 'needs_you' | 'failed' | 'running' | 'paused' | 'success_not_exported' | 'success_exported' | 'success_not_subtitled' }) => ipcRenderer.invoke('plugin:livePhoto:listSummaries', payload),
    get: (id: string) => ipcRenderer.invoke('plugin:livePhoto:get', id),
    getSettings: () => ipcRenderer.invoke('plugin:livePhoto:getSettings'),
    /** 图生视频可选模型（后台打开 + 平台有 Key）和默认模型 */
    listVideoModels: () => ipcRenderer.invoke('plugin:livePhoto:listVideoModels'),
    saveSettings: (payload: {
      referenceMotionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
      cloneMotionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
      outputResolution?: '1080x1440' | '2160x2880' | '3024x4032'
      frameRate?: '24' | '30'
      quality?: 'medium' | 'high'
      qualityCheckerEnabled?: boolean
      qualityPassThreshold?: number
      qualityRetryFloor?: number
      retryLimit?: number
    }) => ipcRenderer.invoke('plugin:livePhoto:saveSettings', payload),
    listPromptVersions: (kind: 'image' | 'video' = 'image') => ipcRenderer.invoke('plugin:livePhoto:listPromptVersions', kind),
    createPromptVersion: (payload: { name: string; prompt: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:livePhoto:createPromptVersion', payload),
    updatePromptVersion: (payload: { id: string; name: string; prompt: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:livePhoto:updatePromptVersion', payload),
    activatePromptVersion: (payload: { id: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:livePhoto:activatePromptVersion', payload),
    rollbackPromptVersion: (payload: { id: string; kind?: 'image' | 'video' }) => ipcRenderer.invoke('plugin:livePhoto:rollbackPromptVersion', payload),
    enqueueReference: (payload: { referenceImagePath?: string; referenceImagePaths?: string[]; productId: string; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'; videoModelId?: string; videoDurationSec?: number; videoResolution?: string; videoZoomPercent?: number; videoCloseUp?: boolean; placementMode?: 'auto' | 'confirm'; cutoutSourcePath?: string; swapProduct?: boolean; shotGroup?: boolean; holdRest?: boolean }) =>
      ipcRenderer.invoke('plugin:livePhoto:enqueueReference', payload),
    startReference: (payload: { ids?: string[]; nextBatch?: boolean; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      ipcRenderer.invoke('plugin:livePhoto:startReference', payload),
    enqueueClone: (payload: { cloneProjectId: string; shotIds: string[]; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'; videoModelId?: string; videoDurationSec?: number; videoResolution?: string; videoZoomPercent?: number; videoCloseUp?: boolean }) =>
      ipcRenderer.invoke('plugin:livePhoto:enqueueClone', payload),
    startClone: (payload: { ids: string[]; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      ipcRenderer.invoke('plugin:livePhoto:startClone', payload),
    createFromReference: (payload: { referenceImagePath?: string; referenceImagePaths?: string[]; productId: string; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'; videoModelId?: string; videoDurationSec?: number; videoResolution?: string; videoZoomPercent?: number; videoCloseUp?: boolean; placementMode?: 'auto' | 'confirm'; cutoutSourcePath?: string; swapProduct?: boolean; shotGroup?: boolean }) =>
      ipcRenderer.invoke('plugin:livePhoto:createFromReference', payload),
    /** 爆款拍法（耳环）：每条成片 3 段，做完自动剪好放进混剪成片库 */
    createHitVideos: (payload: { productId: string; who: 'female' | 'male'; count: number; sizeMm?: number; caption?: 'none' | 'vi-VN' | 'en-US' | 'id-ID' }) =>
      ipcRenderer.invoke('plugin:livePhoto:createHitVideos', payload),
    createFromStyleReference: (payload: { styleReferenceId: string; productIds: string[]; videoModelId?: string; videoDurationSec?: number; videoResolution?: string; videoZoomPercent?: number; videoCloseUp?: boolean }) =>
      ipcRenderer.invoke('plugin:livePhoto:createFromStyleReference', payload),
    createFromCloneShots: (payload: { cloneProjectId: string; shotIds: string[]; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'; videoModelId?: string; videoDurationSec?: number; videoResolution?: string; videoZoomPercent?: number; videoCloseUp?: boolean }) =>
      ipcRenderer.invoke('plugin:livePhoto:createFromCloneShots', payload),
    applySubtitleVideoToItem: (payload: { id: string; subtitleVideoPath: string; subtitleCoverImagePath?: string }) =>
      ipcRenderer.invoke('plugin:livePhoto:applySubtitleVideoToItem', payload),
    revertSubtitleVideoFromItem: (payload: { id: string }) => ipcRenderer.invoke('plugin:livePhoto:revertSubtitleVideoFromItem', payload),
    revertSubtitleVideosFromItems: (payload: { ids: string[] }) => ipcRenderer.invoke('plugin:livePhoto:revertSubtitleVideosFromItems', payload),
    generateSubtitleVideosForItems: (payload: {
      name: string
      sourceItems: Array<{
        id: string
        sourceType: 'upload' | 'clone_final'
        sourceVideoPath: string
        sourceProjectId?: string
        sourceProjectTitle?: string
        fileName: string
        coverImagePath?: string
      }>
      subtitleMode?: 'static_title' | 'timed_caption' | 'hybrid'
      subtitleSource?: 'whisper_compatible' | 'manual'
      exportEngine?: 'capcut_mate' | 'ass_fallback'
      titleRenderMode?: 'overlay_image' | 'ass_text'
      titleConfig?: {
        strategy?: 'single_for_all' | 'random_pool'
        singleText?: string
        titlePool?: string[]
      }
      titleItems?: Array<{ sourceItemId: string; text: string; updatedAt: number }>
      overlayImageConfig?: {
        canvasWidth?: number
        canvasHeight?: number
        fontName?: string
        fontSize?: number
        fontColor?: string
        strokeColor?: string
        strokeWidth?: number
        shadowColor?: string
        shadowBlur?: number
        position?: 'top' | 'center' | 'bottom'
        safeMargin?: number
        textAlign?: 'left' | 'center' | 'right'
        maxLines?: number
        maxWidthRatio?: number
        lineGap?: number
        bottomMargin?: number
      }
      captionStyle?: {
        fontName?: string
        fontSize?: number
        fontColor?: string
        strokeColor?: string
        strokeWidth?: number
        shadowColor?: string
        shadowBlur?: number
        position?: 'top' | 'center' | 'bottom'
        safeMargin?: number
        textAlign?: 'left' | 'center' | 'right'
        maxLines?: number
        maxWidthRatio?: number
        lineGap?: number
        bottomMargin?: number
      }
      layoutPolicy?: {
        maxLines?: number
        maxWidthRatio?: number
        reflowStrategy?: 'balanced' | 'punctuation'
        avoidPosition?: 'auto' | 'top' | 'bottom'
      }
    }) => ipcRenderer.invoke('plugin:livePhoto:generateSubtitleVideosForItems', payload),
    retry: (payload: {
      id: string
      motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
      replacementRegion?: { x: number; y: number; width: number; height: number }
      retryMode?: 'auto' | 'manual_once'
      forceImageStage?: boolean
      videoOnly?: boolean
      videoModelId?: string
      videoDurationSec?: number
      videoResolution?: string
      videoZoomPercent?: number
      videoCloseUp?: boolean
    }) =>
      ipcRenderer.invoke('plugin:livePhoto:retry', payload),
    exportItems: (payload: {
      ids: string[]
      outputDir?: string
      settings?: {
        referenceMotionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
        cloneMotionTemplate?: 'push_in' | 'push_out' | 'ambient_sway'
        outputResolution?: '1080x1440' | '2160x2880' | '3024x4032'
        frameRate?: '24' | '30'
        quality?: 'medium' | 'high'
      }
    }) => ipcRenderer.invoke('plugin:livePhoto:exportItems', payload),
    sendItemsToFeishu: (payload: { ids: string[] }) => ipcRenderer.invoke('plugin:livePhoto:sendItemsToFeishu', payload),
    remove: (id: string) => ipcRenderer.invoke('plugin:livePhoto:remove', id),
    /** 贴真实商品：「调整摆放」弹窗的数据、确认摆放（从融合那步重做） */
    getPlacement: (payload: { id: string }) => ipcRenderer.invoke('plugin:livePhoto:getPlacement', payload),
    confirmPlacement: (payload: { id: string; placement: { cx: number; cy: number; width: number; rotation: number; squash?: number; flip?: boolean }; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      ipcRenderer.invoke('plugin:livePhoto:confirmPlacement', payload),
    getStillCandidates: (payload: { id: string }) => ipcRenderer.invoke('plugin:livePhoto:getStillCandidates', payload),
    pickStill: (payload: { id: string; index: number; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      ipcRenderer.invoke('plugin:livePhoto:pickStill', payload),
    regenerateStills: (payload: { id: string; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      ipcRenderer.invoke('plugin:livePhoto:regenerateStills', payload),
    pauseAutoFlow: (payload: { id: string }) => ipcRenderer.invoke('plugin:livePhoto:pauseAutoFlow', payload),
    resumeAutoFlow: (payload: { id: string; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      ipcRenderer.invoke('plugin:livePhoto:resumeAutoFlow', payload),
    continueWithVideo: (payload: { id: string; motionTemplate?: 'push_in' | 'push_out' | 'ambient_sway' }) =>
      ipcRenderer.invoke('plugin:livePhoto:continueWithVideo', payload),
  },
  agentOs: {
    listEmployees: () => ipcRenderer.invoke('agentOs:listEmployees'),
    createEmployee: (payload: any) => ipcRenderer.invoke('agentOs:createEmployee', payload),
    updateEmployee: (payload: any) => ipcRenderer.invoke('agentOs:updateEmployee', payload),
    duplicateEmployee: (payload: { id: string; name?: string }) => ipcRenderer.invoke('agentOs:duplicateEmployee', payload),
    archiveEmployee: (id: string) => ipcRenderer.invoke('agentOs:archiveEmployee', id),
    createConversation: (payload?: any) => ipcRenderer.invoke('agentOs:createConversation', payload),
    listConversations: (limit?: number) => ipcRenderer.invoke('agentOs:listConversations', limit),
    getConversation: (id: string) => ipcRenderer.invoke('agentOs:getConversation', id),
    sendMessage: (payload: any) => ipcRenderer.invoke('agentOs:sendMessage', payload),
    getRun: (runId: string) => ipcRenderer.invoke('agentOs:getRun', runId),
    approveRun: (payload: { runId: string; revision: number; planHash: string }) => ipcRenderer.invoke('agentOs:approveRun', payload),
    rejectRun: (payload: { runId: string; revision: number; planHash: string }) => ipcRenderer.invoke('agentOs:rejectRun', payload),
    pauseRun: (runId: string) => ipcRenderer.invoke('agentOs:pauseRun', runId),
    resumeRun: (runId: string) => ipcRenderer.invoke('agentOs:resumeRun', runId),
    cancelRun: (runId: string) => ipcRenderer.invoke('agentOs:cancelRun', runId),
    confirmStep: (payload: { runId: string; stepId: string }) => ipcRenderer.invoke('agentOs:confirmStep', payload),
    estimateRun: (runId: string) => ipcRenderer.invoke('agentOs:estimateRun', runId),
    listArtifacts: (payload?: { runId?: string; conversationId?: string }) => ipcRenderer.invoke('agentOs:listArtifacts', payload),
    openArtifact: (id: string) => ipcRenderer.invoke('agentOs:openArtifact', id),
    subscribeEvents: (afterSequence: number, callback: (events: any[]) => void) => {
      let lastSequence = Math.max(0, Number(afterSequence || 0))
      const forward = (events: any[]) => {
        const fresh = (Array.isArray(events) ? events : [])
          .filter((event) => Number(event?.sequence || 0) > lastSequence)
          .sort((a, b) => Number(a.sequence || 0) - Number(b.sequence || 0))
        if (!fresh.length) return
        lastSequence = Number(fresh[fresh.length - 1].sequence || lastSequence)
        callback(fresh)
      }
      const handler = (_event: unknown, events: any[]) => forward(events)
      ipcRenderer.on('agentOs:event', handler)
      void ipcRenderer.invoke('agentOs:listEvents', { afterSequence: lastSequence, limit: 1000 }).then(forward)
      return () => {
        ipcRenderer.off('agentOs:event', handler)
      }
    },
  },

  videoWatermark: {
    getState: () => ipcRenderer.invoke('videoWatermark:getState'),
    start: (payload: { videoPaths: string[]; settings: Record<string, unknown>; outputDir?: string; archiveToLibrary?: boolean }) => ipcRenderer.invoke('videoWatermark:start', payload),
    retryFailed: (batchId: string) => ipcRenderer.invoke('videoWatermark:retryFailed', batchId),
    removeBatch: (batchId: string) => ipcRenderer.invoke('videoWatermark:removeBatch', batchId),
    preview: (settings: Record<string, unknown>) => ipcRenderer.invoke('videoWatermark:preview', settings),
    onChanged: (callback: (batch: any) => void) => {
      const handler = (_event: unknown, batch: any) => callback(batch)
      ipcRenderer.on('videoWatermark:changed', handler)
      return () => {
        ipcRenderer.off('videoWatermark:changed', handler)
      }
    },
  },

  contentHub: {
    listContent: (payload?: { productId?: string; line?: string; status?: string; limit?: number }) => ipcRenderer.invoke('contentHub:listContent', payload),
    recentProjects: (limit?: number) => ipcRenderer.invoke('contentHub:recentProjects', limit),
    productOverview: (productId: string) => ipcRenderer.invoke('contentHub:productOverview', productId),
    linkProductChannels: (payload: { productId: string; tiktokProductIds: string[] }) => ipcRenderer.invoke('contentHub:linkProductChannels', payload) as Promise<{ tiktokProductIds: string[] }>,
    linkContentPerformance: (payload: { ref: string; creativeId: string; creativeName?: string }) => ipcRenderer.invoke('contentHub:linkContentPerformance', payload),
    unlinkContentPerformance: (ref: string) => ipcRenderer.invoke('contentHub:unlinkContentPerformance', ref) as Promise<{ ok: boolean }>,
    /** Download an ad creative's TikTok video with the video download interface, for cloning. */
    radarState: () => ipcRenderer.invoke('contentHub:radarState') as Promise<RadarState>,
    radarAdd: (input: { handle: string; note?: string; platform?: import('../shared/competitorRadar').RadarPlatform; nickname?: string }) => ipcRenderer.invoke('contentHub:radarAdd', input) as Promise<RadarState>,
    radarRemove: (handle: string) => ipcRenderer.invoke('contentHub:radarRemove', handle) as Promise<RadarState>,
    radarDismiss: (videoId: string) => ipcRenderer.invoke('contentHub:radarDismiss', videoId) as Promise<RadarState>,
    radarRefresh: (handle?: string) => ipcRenderer.invoke('contentHub:radarRefresh', handle) as Promise<RadarState>,
    radarDownload: (videoId: string) => ipcRenderer.invoke('contentHub:radarDownload', videoId) as Promise<{ localVideoPath: string; title: string }>,
    /** 竞品雷达三期：按关键词搜 TikTok / 抖音 / 小红书的爆款视频（走云端数据网关，按次扣点） */
    radarSearch: (input: { platform: import('../shared/contentRadar').ContentSearchPlatform; keyword: string; region?: string; range?: import('../shared/contentRadar').ContentRange; next?: Record<string, string> }) =>
      ipcRenderer.invoke('contentHub:radarSearch', input) as Promise<{ videos: import('../shared/competitorRadar').RadarVideo[]; next?: Record<string, string>; cost: { fen: number; points: number; cached: boolean } }>,
    radarTopics: (input: { source: 'tiktok' | 'douyin'; country?: string; days?: '7' | '30' }) =>
      ipcRenderer.invoke('contentHub:radarTopics', input) as Promise<{ topics: import('../shared/contentRadar').TrendTopic[]; cost: { fen: number; points: number; cached: boolean } }>,
    autopilotToday: () => ipcRenderer.invoke('contentHub:autopilotToday') as Promise<AutopilotToday>,
    autopilotGenerate: () => ipcRenderer.invoke('contentHub:autopilotGenerate') as Promise<AutopilotToday>,
    autopilotApprove: (id: string) => ipcRenderer.invoke('contentHub:autopilotApprove', id) as Promise<import('../shared/autopilot').AutopilotProposal>,
    autopilotSkip: (id: string) => ipcRenderer.invoke('contentHub:autopilotSkip', id) as Promise<import('../shared/autopilot').AutopilotProposal>,
    autopilotSaveSettings: (settings: Partial<import('../shared/autopilot').AutopilotSettings>) => ipcRenderer.invoke('contentHub:autopilotSaveSettings', settings) as Promise<import('../shared/autopilot').AutopilotSettings>,
    aiManagerState: () => ipcRenderer.invoke('contentHub:aiManagerState') as Promise<import('../shared/aiManager').AiManagerState>,
    aiManagerPendingCount: () => ipcRenderer.invoke('contentHub:aiManagerPendingCount') as Promise<number>,
    aiManagerRun: () => ipcRenderer.invoke('contentHub:aiManagerRun') as Promise<import('../shared/aiManager').AiManagerState>,
    aiManagerApprove: (id: string, options?: import('../shared/aiManager').AiManagerApproveOptions) => ipcRenderer.invoke('contentHub:aiManagerApprove', id, options) as Promise<import('../shared/aiManager').AiManagerProposal>,
    aiManagerCreatorSample: (input: { shopId: string; applyId: string; action: 'approve' | 'reject' }) => ipcRenderer.invoke('contentHub:aiManagerCreatorSample', input) as Promise<boolean | { queued: true }>,
    aiManagerCreatorReply: (input: { shopId: string; conversationId: string; text: string; zh?: string }) => ipcRenderer.invoke('contentHub:aiManagerCreatorReply', input) as Promise<boolean | { queued: true }>,
    aiManagerApproveAll: (ids?: string[]) => ipcRenderer.invoke('contentHub:aiManagerApproveAll', ids) as Promise<{ ok: number; failed: number; repeated?: number }>,
    aiManagerSkip: (id: string) => ipcRenderer.invoke('contentHub:aiManagerSkip', id) as Promise<import('../shared/aiManager').AiManagerProposal>,
    aiManagerUndo: (actionId: string) => ipcRenderer.invoke('contentHub:aiManagerUndo', actionId) as Promise<import('../shared/aiManager').AiManagerAction>,
    aiManagerDismissTip: (tool: string) => ipcRenderer.invoke('contentHub:aiManagerDismissTip', tool) as Promise<boolean>,
    aiManagerAcknowledgeAlert: (id: string) => ipcRenderer.invoke('contentHub:aiManagerAcknowledgeAlert', id) as Promise<boolean>,
    aiManagerStockPanel: () => ipcRenderer.invoke('contentHub:aiManagerStockPanel') as Promise<import('../shared/viralStockPanel').StockPanel>,
    aiManagerStockJudge: (input: import('../shared/viralStockPanel').StockJudgeInput) => ipcRenderer.invoke('contentHub:aiManagerStockJudge', input) as Promise<import('../shared/viralStockPanel').StockPanel>,
    aiManagerStockRestart: (productId: string) => ipcRenderer.invoke('contentHub:aiManagerStockRestart', productId) as Promise<import('../shared/viralStockPanel').StockPanel>,
    aiManagerReleasePost: (ref: string) => ipcRenderer.invoke('contentHub:aiManagerReleasePost', ref) as Promise<boolean>,
    aiManagerCancelPost: (ref: string) => ipcRenderer.invoke('contentHub:aiManagerCancelPost', ref) as Promise<boolean>,
    aiManagerResumeTool: (tool: string) => ipcRenderer.invoke('contentHub:aiManagerResumeTool', tool) as Promise<boolean>,
    aiManagerReview: () => ipcRenderer.invoke('contentHub:aiManagerReview') as Promise<boolean>,
    aiManagerGrowth: () => ipcRenderer.invoke('contentHub:aiManagerGrowth') as Promise<import('../shared/aiManagerGrowth').GrowthResult>,
    aiManagerSupply: () => ipcRenderer.invoke('contentHub:aiManagerSupply') as Promise<import('../shared/aiManagerSupply').SupplyResult>,
    aiManagerGrowthSave: (patch: import('../shared/aiManagerGrowth').GrowthPatch) => ipcRenderer.invoke('contentHub:aiManagerGrowthSave', patch) as Promise<import('../shared/aiManagerGrowth').GrowthResult>,
    aiManagerSpend: () => ipcRenderer.invoke('contentHub:aiManagerSpend') as Promise<import('../shared/aiSpend').AiSpendSummary | null>,
    aiManagerSpendLedger: () => ipcRenderer.invoke('contentHub:aiManagerSpendLedger') as Promise<import('../shared/spendLedger').SpendLedger | null>,
    aiManagerSpendPrice: (input: { platform: string; model: string; unit?: string; yuan: number | null }) => ipcRenderer.invoke('contentHub:aiManagerSpendPrice', input) as Promise<void>,
    aiManagerSpendRate: (input: { platform: string; rate: number }) => ipcRenderer.invoke('contentHub:aiManagerSpendRate', input) as Promise<void>,
    aiManagerSpendFill: () => ipcRenderer.invoke('contentHub:aiManagerSpendFill') as Promise<number>,
    aiManagerSpendCheck: () => ipcRenderer.invoke('contentHub:aiManagerSpendCheck') as Promise<boolean>,
    aiManagerSpendExport: (lang?: string) => ipcRenderer.invoke('contentHub:aiManagerSpendExport', lang) as Promise<{ path: string } | null>,
    aiManagerAsk: (question: string) => ipcRenderer.invoke('contentHub:aiManagerAsk', question) as Promise<import('../shared/aiManager').AiManagerState>,
    aiManagerClearChat: () => ipcRenderer.invoke('contentHub:aiManagerClearChat') as Promise<boolean>,
    aiManagerSaveSettings: (settings: Partial<import('../shared/aiManager').AiManagerSettings>) => ipcRenderer.invoke('contentHub:aiManagerSaveSettings', settings) as Promise<import('../shared/aiManager').AiManagerSettings>,
    creativeGenes: (productId: string) =>
      ipcRenderer.invoke('contentHub:creativeGenes', productId) as Promise<{ report: import('../shared/creativeGenes').GeneReport | null; pending: number; job: CreativeGeneJob | null }>,
    analyzeCreativeGenes: (productId: string) => ipcRenderer.invoke('contentHub:analyzeCreativeGenes', productId) as Promise<CreativeGeneJob>,
    downloadCreativeVideo: (creativeId: string) =>
      ipcRenderer.invoke('contentHub:downloadCreativeVideo', creativeId) as Promise<{ creativeId: string; shareUrl: string; creatorHandle?: string; status: 'completed' | 'processing' | 'failed'; localVideoPath?: string; thumbnailPath?: string; title?: string; author?: string; error?: string }>,
    listReviews: (payload?: { decision?: string; line?: string; productId?: string }) => ipcRenderer.invoke('contentHub:listReviews', payload),
    reviewCounts: () => ipcRenderer.invoke('contentHub:reviewCounts'),
    decideReview: (payload: { ref: string; decision: 'approved' | 'daily' | 'redo' | 'discarded'; reason?: string; note?: string }) => ipcRenderer.invoke('contentHub:decideReview', payload),
    reopenReview: (ref: string) => ipcRenderer.invoke('contentHub:reopenReview', ref),
    lineageFor: (ref: string) => ipcRenderer.invoke('contentHub:lineageFor', ref),
    getBrandMemory: () => ipcRenderer.invoke('contentHub:getBrandMemory'),
    saveBrand: (payload: any) => ipcRenderer.invoke('contentHub:saveBrand', payload),
    getProductMemory: (productId: string) => ipcRenderer.invoke('contentHub:getProductMemory', productId),
    saveProductMemory: (payload: any) => ipcRenderer.invoke('contentHub:saveProductMemory', payload),
    removeFeedback: (id: string) => ipcRenderer.invoke('contentHub:removeFeedback', id),
    healthCheck: (force?: boolean) => ipcRenderer.invoke('contentHub:healthCheck', force),
    insights: (rangeDays?: number) => ipcRenderer.invoke('contentHub:insights', rangeDays),
    overview: (rangeDays?: number) => ipcRenderer.invoke('contentHub:overview', rangeDays) as Promise<import('../shared/overviewReport').OverviewReport>,
    latestBriefs: () => ipcRenderer.invoke('contentHub:latestBriefs'),
    generateBrief: (kind: 'daily' | 'weekly') => ipcRenderer.invoke('contentHub:generateBrief', kind),
    listBriefs: (limit?: number) => ipcRenderer.invoke('contentHub:listBriefs', limit),
    getAutomationSettings: () => ipcRenderer.invoke('contentHub:getAutomationSettings'),
    saveAutomationSettings: (payload: any) => ipcRenderer.invoke('contentHub:saveAutomationSettings', payload),
    testFeishuPush: (payload?: { webhookUrl?: string; secret?: string }) => ipcRenderer.invoke('contentHub:testFeishuPush', payload),
    pushLatestBrief: (kind: 'daily' | 'weekly') => ipcRenderer.invoke('contentHub:pushLatestBrief', kind),
    importProductFromLink: (payload: { url: string; name?: string; type?: string }) => ipcRenderer.invoke('contentHub:importProductFromLink', payload),
    onChanged: (callback: (payload: { kind: string; counts?: { pending: number; approved: number; daily: number; redo: number; discarded: number } }) => void) => {
      const handler = (_event: unknown, payload: any) => callback(payload)
      ipcRenderer.on('contentHub:changed', handler)
      return () => {
        ipcRenderer.off('contentHub:changed', handler)
      }
    },
  },

  templates: {
    list: () => ipcRenderer.invoke('templates:list'),
    upsert: (payload: any) => ipcRenderer.invoke('templates:upsert', payload),
    remove: (id: string) => ipcRenderer.invoke('templates:remove', id),
    /** 导入一条视频，AI 识别分镜结构，返回模板草稿（不会自动保存） */
    analyzeVideo: (payload: { videoPath: string; locale?: string }) =>
      ipcRenderer.invoke('templates:analyzeVideo', payload) as Promise<
        import('../main/modules/templates/analyzeVideoTemplate').VideoTemplateDraft
      >,
  },

  mixStudio: {
    listFormulas: () => ipcRenderer.invoke('mixStudio:listFormulas') as Promise<import('../shared/mixFormula').MixFormula[]>,
    saveFormula: (formula: Partial<import('../shared/mixFormula').MixFormula> & { name: string; beats: import('../shared/mixFormula').FormulaBeat[] }) =>
      ipcRenderer.invoke('mixStudio:saveFormula', formula) as Promise<import('../shared/mixFormula').MixFormula>,
    removeFormula: (formulaId: string) => ipcRenderer.invoke('mixStudio:removeFormula', formulaId) as Promise<{ ok: boolean }>,
    formulaFromReference: (payload?: { name?: string }) =>
      ipcRenderer.invoke('mixStudio:formulaFromReference', payload) as Promise<import('../shared/mixFormula').MixFormula | null>,
    preview: (input: import('../shared/mixFormula').MixJobInput) =>
      ipcRenderer.invoke('mixStudio:preview', input) as Promise<import('../shared/mixFormula').MixPreviewResult>,
    enqueue: (payload: { input: import('../shared/mixFormula').MixJobInput; drafts: import('../shared/mixFormula').MixDraft[] }) =>
      ipcRenderer.invoke('mixStudio:enqueue', payload) as Promise<{ enqueued: number; skipped: number }>,
    ledger: (productId?: string) => ipcRenderer.invoke('mixStudio:ledger', productId) as Promise<import('../shared/mixInsights').MixLedgerEntry[]>,
    library: () => ipcRenderer.invoke('mixStudio:library') as Promise<import('../shared/mixInsights').MixLibraryItem[]>,
    removeFromLibrary: (payload: { entryIds: string[]; deleteFiles?: boolean }) =>
      ipcRenderer.invoke('mixStudio:removeFromLibrary', payload) as Promise<{ removed: number; kept: number }>,
    markSent: (links: Array<{ entryId: string; publishTaskId: string }>) => ipcRenderer.invoke('mixStudio:markSent', links) as Promise<void>,
    insights: (productId?: string) => ipcRenderer.invoke('mixStudio:insights', productId) as Promise<import('../shared/mixInsights').MixInsights>,
    refreshPerformance: () => ipcRenderer.invoke('mixStudio:refreshPerformance') as Promise<import('../shared/mixInsights').MixRefreshResult>,
    refreshIfStale: () => ipcRenderer.invoke('mixStudio:refreshIfStale') as Promise<import('../shared/mixInsights').MixRefreshResult | null>,
    listCreatives: () => ipcRenderer.invoke('mixStudio:listCreatives') as Promise<import('../shared/mixInsights').MixCreativeOption[]>,
    linkCreative: (payload: { entryId: string; creativeId: string | null }) =>
      ipcRenderer.invoke('mixStudio:linkCreative', payload) as Promise<import('../shared/mixInsights').MixLedgerEntry | null>,
    sendToPublish: (entryIds: string[]) => ipcRenderer.invoke('mixStudio:sendToPublish', entryIds) as Promise<{ created: number }>,
    removeLedgerEntry: (entryId: string) => ipcRenderer.invoke('mixStudio:removeLedgerEntry', entryId) as Promise<void>,
  },
  mixPool: {
    overview: (productId: string) =>
      ipcRenderer.invoke('mixPool:overview', productId) as Promise<import('../shared/mixPool').MixPoolOverview & { running: boolean }>,
    syncLinked: (productId: string) => ipcRenderer.invoke('mixPool:syncLinked', productId) as Promise<{ added: number; found: number; scan: Record<'product_asset' | 'clone_output' | 'creative_studio' | 'live_photo', number> }>,
    importFiles: (payload: { productId: string; origin: import('../shared/mixPool').ClipOrigin }) =>
      ipcRenderer.invoke('mixPool:importFiles', payload) as Promise<{ added: number; skipped: number }>,
    process: (productId: string) => ipcRenderer.invoke('mixPool:process', productId) as Promise<{ started: boolean }>,
    retag: (payload: { productId: string; clipIds?: string[] }) => ipcRenderer.invoke('mixPool:retag', payload) as Promise<{ started: boolean }>,
    resplitSource: (payload: { productId: string; sourceId: string }) => ipcRenderer.invoke('mixPool:resplitSource', payload),
    updateClip: (payload: { id: string; roleOverride?: import('../shared/mixPool').ClipRole | null; disabled?: boolean }) =>
      ipcRenderer.invoke('mixPool:updateClip', payload) as Promise<import('../shared/mixPool').PoolClip | null>,
    setSourceOrigin: (payload: { sourceId: string; origin: import('../shared/mixPool').ClipOrigin }) => ipcRenderer.invoke('mixPool:setSourceOrigin', payload),
    removeSource: (sourceId: string) => ipcRenderer.invoke('mixPool:removeSource', sourceId) as Promise<{ ok: boolean }>,
    /** 图生视频「不像原款」：不拿去混剪（素材池和图生视频两边同步） */
    setLivePhotoMismatch: (payload: { itemId: string; mismatch: boolean }) =>
      ipcRenderer.invoke('mixPool:setLivePhotoMismatch', payload) as Promise<{ id: string; mixExcluded: boolean }>,
    onProgress: (callback: (p: import('../shared/mixPool').MixPoolProgress) => void) => {
      const handler = (_event: unknown, p: import('../shared/mixPool').MixPoolProgress) => callback(p)
      ipcRenderer.on('mixPool:progress', handler)
      return () => {
        ipcRenderer.off('mixPool:progress', handler)
      }
    },
  },
  tasks: {
    list: () => ipcRenderer.invoke('tasks:list'),
    stats: () => ipcRenderer.invoke('tasks:stats'),
    retry: (id: string) => ipcRenderer.invoke('tasks:retry', String(id || '')),
    cancel: (id: string) => ipcRenderer.invoke('tasks:cancel', String(id || '')),
    remove: (id: string) => ipcRenderer.invoke('tasks:remove', String(id || '')),
    enqueueBatch: (payload: { productId: string; templateId: string; count: number; outDir: string }) =>
      ipcRenderer.invoke('tasks:enqueueBatch', payload),
    pause: () => ipcRenderer.invoke('tasks:pause'),
    resume: () => ipcRenderer.invoke('tasks:resume'),
    cancelAll: () => ipcRenderer.invoke('tasks:cancelAll'),
    onEvent: (cb: (evt: any) => void) => {
      const handler = (_: any, evt: any) => cb(evt)
      ipcRenderer.on('tasks:event', handler)
      return () => {
        ipcRenderer.off('tasks:event', handler)
      }
    },
  },

  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximizeToggle: () => ipcRenderer.invoke('window:maximizeToggle'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  },

  updater: {
    checkForUpdates: () => ipcRenderer.invoke('updater:checkForUpdates'),
    quitAndInstall: () => ipcRenderer.invoke('updater:quitAndInstall'),
    /** manual = 这个平台不能自动安装（未签名的 Mac 版），要去 downloadUrl 手动下载 */
    onUpdateDownloaded: (cb: (payload: { version: string; manual?: boolean; downloadUrl?: string }) => void) => {
      const handler = (_: unknown, payload: { version: string; manual?: boolean; downloadUrl?: string }) => cb(payload)
      ipcRenderer.on('updater:update-downloaded', handler)
      return () => {
        ipcRenderer.off('updater:update-downloaded', handler)
      }
    },
  },

  /** 商品库、模特库与手机 App 经云端同步 */
  cloudSync: {
    status: () => ipcRenderer.invoke('cloudSync:status') as Promise<CloudSyncStatus>,
    run: () => ipcRenderer.invoke('cloudSync:run') as Promise<CloudSyncStatus>,
  },
  cloud: {
    getStatus: () => ipcRenderer.invoke('cloud:getStatus') as Promise<CloudLicenseStatus>,
    refresh: () => ipcRenderer.invoke('cloud:refresh') as Promise<CloudLicenseStatus>,
    login: (input: { account: string; password: string }) => ipcRenderer.invoke('cloud:login', input) as Promise<CloudIpcResult<CloudAuthResult>>,
    register: (input: { account: string; password: string; displayName?: string }) =>
      ipcRenderer.invoke('cloud:register', input) as Promise<CloudIpcResult<CloudAuthResult>>,
    logout: () => ipcRenderer.invoke('cloud:logout') as Promise<CloudIpcResult<{ status: CloudLicenseStatus }>>,
    me: () => ipcRenderer.invoke('cloud:me') as Promise<CloudIpcResult<CloudMeResponse>>,
    unbindDevice: (deviceId: string) =>
      ipcRenderer.invoke('cloud:unbindDevice', deviceId) as Promise<CloudIpcResult<{ devices: CloudDevice[]; activation: CloudActivation; status: CloudLicenseStatus }>>,
    listPlans: () => ipcRenderer.invoke('cloud:listPlans') as Promise<CloudIpcResult<CloudPlansResponse>>,
    createOrder: (input: { planCode: string; channel: CloudPayChannel }) =>
      ipcRenderer.invoke('cloud:createOrder', input) as Promise<CloudIpcResult<{ order: CloudOrder }>>,
    getOrder: (orderNo: string) => ipcRenderer.invoke('cloud:getOrder', orderNo) as Promise<CloudIpcResult<{ order: CloudOrder; status: CloudLicenseStatus }>>,
    mockPay: (orderNo: string) => ipcRenderer.invoke('cloud:mockPay', orderNo) as Promise<CloudIpcResult<{ order: CloudOrder; status: CloudLicenseStatus }>>,
    listOrders: () => ipcRenderer.invoke('cloud:listOrders') as Promise<CloudIpcResult<CloudPage<CloudOrder>>>,
    redeem: (code: string) =>
      ipcRenderer.invoke('cloud:redeem', code) as Promise<CloudIpcResult<{ status: CloudLicenseStatus; redeemed: CloudRedeemResult['redeemed']; credits: number }>>,
    credits: (page?: number) => ipcRenderer.invoke('cloud:credits', page) as Promise<CloudIpcResult<CreditsResponse>>,
    pricing: () => ipcRenderer.invoke('cloud:pricing') as Promise<CloudIpcResult<PricingResponse>>,
    getConfig: () => ipcRenderer.invoke('cloud:getConfig') as Promise<CloudIpcResult<{ values: Record<string, unknown>; version: string }>>,
    changePassword: (oldPassword: string, newPassword: string) =>
      ipcRenderer.invoke('cloud:changePassword', oldPassword, newPassword) as Promise<CloudIpcResult<{ status: CloudLicenseStatus }>>,
    /** 成员与权限（shared/cloud/team.ts）；能不能做由云端判断 */
    team: {
      overview: () => ipcRenderer.invoke('cloud:team:overview') as Promise<CloudIpcResult<TeamOverview>>,
      addMember: (input: TeamMemberInput) => ipcRenderer.invoke('cloud:team:addMember', input) as Promise<CloudIpcResult<{ member: TeamMember }>>,
      patchMember: (id: string, patch: TeamMemberPatch) => ipcRenderer.invoke('cloud:team:patchMember', id, patch) as Promise<CloudIpcResult<{ member: TeamMember }>>,
      addRole: (input: { name: string } & Omit<TeamPermissions, 'manageMembers'>) => ipcRenderer.invoke('cloud:team:addRole', input) as Promise<CloudIpcResult<{ role: TeamRole }>>,
      saveRole: (id: string, input: { name?: string } & Omit<TeamPermissions, 'manageMembers'>) => ipcRenderer.invoke('cloud:team:saveRole', id, input) as Promise<CloudIpcResult<{ role: TeamRole }>>,
      removeRole: (id: string) => ipcRenderer.invoke('cloud:team:removeRole', id) as Promise<CloudIpcResult<object>>,
      logs: (query?: TeamLogQuery) => ipcRenderer.invoke('cloud:team:logs', query) as Promise<CloudIpcResult<TeamLogPage>>,
      requests: (status?: string) => ipcRenderer.invoke('cloud:team:requests', status) as Promise<CloudIpcResult<{ requests: TeamRequest[] }>>,
      submitRequest: (input: { ns: string; method: string; args: unknown[] }) => ipcRenderer.invoke('cloud:team:submitRequest', input) as Promise<CloudIpcResult<{ request: TeamRequest }>>,
      decideRequest: (id: string, approve: boolean, reason?: string) => ipcRenderer.invoke('cloud:team:decideRequest', id, approve, reason) as Promise<CloudIpcResult<{ request: TeamRequest }>>,
    },
    onStatusChanged: (handler: (status: CloudLicenseStatus) => void) => {
      const listener = (_event: unknown, status: CloudLicenseStatus) => handler(status)
      ipcRenderer.on('cloud:statusChanged', listener)
      return () => {
        ipcRenderer.off('cloud:statusChanged', listener)
      }
    },
  },
  /** 搬家：设置 → 换电脑，以及搬家小窗口（shared/moving.ts） */
  moving: {
    pickPackDest: () => ipcRenderer.invoke('moving:pickPackDest'),
    startPack: (input) => ipcRenderer.invoke('moving:startPack', input),
    pickPackage: () => ipcRenderer.invoke('moving:pickPackage'),
    pickTarget: (input) => ipcRenderer.invoke('moving:pickTarget', input),
    startRestore: (input) => ipcRenderer.invoke('moving:startRestore', input),
    getView: () => ipcRenderer.invoke('moving:getView'),
    retryJob: () => ipcRenderer.invoke('moving:retryJob'),
    cancelJob: () => ipcRenderer.invoke('moving:cancelJob'),
    takeOver: (input) => ipcRenderer.invoke('moving:takeOver', input),
    cancelTakeOver: () => ipcRenderer.invoke('moving:cancelTakeOver'),
    openAnyway: () => ipcRenderer.invoke('moving:openAnyway'),
    openFolder: (input) => ipcRenderer.invoke('moving:openFolder', input),
    quit: () => ipcRenderer.invoke('moving:quit'),
    onView: (handler) => {
      const listener = (_event: unknown, view: Parameters<typeof handler>[0]) => handler(view)
      ipcRenderer.on('moving:view', listener)
      return () => { ipcRenderer.off('moving:view', listener) }
    },
    onUiPrefs: (handler) => {
      const listener = (_event: unknown, request: Parameters<typeof handler>[0]) => handler(request)
      ipcRenderer.on('moving:uiPrefs', listener)
      return () => { ipcRenderer.off('moving:uiPrefs', listener) }
    },
    sendUiPrefs: (input) => ipcRenderer.invoke('moving:sendUiPrefs', input),
  } satisfies MovingApi as MovingApi,
  /** 用户点的事排队等后台网页时：前面还有几件（0 = 不用等了），可以取消 */
  pageQueue: {
    onChange: (handler: (state: { key: string; ahead: number }) => void) => {
      const listener = (_event: unknown, state: { key: string; ahead: number }) => handler(state)
      ipcRenderer.on('hiddenPages:queue', listener)
      return () => { ipcRenderer.off('hiddenPages:queue', listener) }
    },
    cancel: (key: string) => ipcRenderer.invoke('hiddenPages:cancel', key) as Promise<number>,
  },
}

contextBridge.exposeInMainWorld('api', api)

export type PreloadApi = typeof api

