/**
 * 店主电脑上已经接好「按店过滤 / 去掉成本利润」的代办方法（`命名空间.方法`），实现在 src/main/modules/cloud-sync/teamScope.ts。
 * 规则表标了 shopData / profitData、但不在这里的方法：限定店铺（或看不到利润）的成员不能用。
 */
const of = (ns: string, methods: string) => methods.split(' ').map((method) => `${ns}.${method}`)
export const SHOP_SCOPED: ReadonlySet<string> = new Set<string>([
  ...of('sellerInventory', 'listShops getDashboard getShopsOverview getShopReport getAfterSales getProductCards listReports getProgress dataVersion getSettings listMappings setMapping sync'),
  ...of('storeProducts', 'shops list counts styles ids get byProductIds style loadImages preloadImages setCode identity dismiss'),
  ...of('storeEdits', 'planInfo planChange infoChoices fillInfo setShelf remove rewriteTitles rewriteDetails exportSheetFile changeSkus changeTitles changeDetails applySheet readDetails copyTargets planCopy copy removed bringBack importSheetFile records stop retry restore'),
  ...of('imageResults', 'advice looks'),
  ...of('productCodes', 'links ofProducts next stats detail'),
  ...of('listingDrafts', 'shops settings list create reprice get update retry translateTitle remove addImages publish cancelPublish searchCategories recommendCategories categoryChildren categoryAttributes'),
  ...of('tiktokPublisher', 'geelarkStatus warmupStatus connections matrixAccounts listTasks refresh autoQueue products productsPage trendingMusic music removeTask updateTask createDraftsFromPaths createDrafts photoProducts savePhotoPost precheck submit submitRelease matrixRetryVariants matrixUseOriginal localizeRetry checkPhotos submitCheck matrixDistribute localizeCreate'),
  ...of('tiktokCreatorHub', 'listShops cnyRates listTemplates getSettings getAutoSync outreachSettings outreachRewrite outreachChinese outreachToday syncSamples syncShop getSyncProgress listSyncJobs listVideos listVideosText listOrders listCrm listSamples poolRows poolRowsText listPool listMyCreators listMyCreatorsText listContacts poolSummary listLists ordersPage getOverview getFulfillment listCosts sampleCosts sparkList levelRules outreachVerified setLevel setRepeat removePool createList updateSample saveProfile saveContact logContact getCreatorDetail setPoolStar setListMembers saveToLibrary platformQuota marketBrowse marketPickStart marketPickProgress marketPickStop marketPickResult marketWarm marketMeta repeatCandidates repeatStart importStart importProgress importStop outreachPlan outreachCreate outreachProducts outreachProductFacts creatorPicks setOwnAccount outreachList outreachMarks outreachConversations outreachFunnel outreachDetail outreachPause outreachResume outreachStop outreachFollow outreachRetry outreachRemove groupsSummary groupsSync groupsList groupsPreview groupsStart fillPlan fillStart samplesReview samplesRules samplesRulesPreview samplesStart samplesRefresh samplesNudge samplesShip samplesEffect inboxList inboxRefresh inboxThread inboxSuggest inboxTranslate inboxSend inboxSetCategory inboxArchive inboxAutoSettings inboxSummary'),
  ...of('tiktokGmvMax', 'getDashboard getAlerts getCampaignWorkspace getReport getCampaignPage getCreativePage getProductPage getActionPage getOutcomePage getAuditPage getListEntryPage getV2Workspace saveV2Settings recordV2Change undoV2Change applyManualChange applyManualChanges approve reject rollback approveBatch'),
  ...of('mixStudio', 'library ledger preview'),
  ...of('media', 'publish'),
])
/** 成本、利润已经去掉（或核对过本来就没有） */
export const PROFIT_STRIPPED: ReadonlySet<string> = new Set<string>([
  ...of('sellerInventory', 'listShops getDashboard getShopsOverview getShopReport getAfterSales getProductCards listReports getProgress dataVersion getSettings listMappings setMapping sync listMoves addMove'),
  ...of('storeProducts', 'shops list counts styles ids get byProductIds style loadImages preloadImages setCode identity dismiss'),
  ...of('storeEdits', 'planInfo planChange infoChoices fillInfo setShelf remove rewriteTitles rewriteDetails exportSheetFile changeSkus changeTitles changeDetails applySheet readDetails copyTargets planCopy copy removed bringBack importSheetFile records stop retry restore'),
  ...of('imageResults', 'advice looks'),
  ...of('productCodes', 'links ofProducts next overview board stats detail'),
  ...of('listingDrafts', 'shops settings list create get update retry translateTitle remove addImages publish cancelPublish searchCategories recommendCategories categoryChildren categoryAttributes'),
  ...of('tiktokPublisher', 'geelarkStatus warmupStatus connections matrixAccounts listTasks refresh autoQueue products productsPage trendingMusic music removeTask updateTask createDraftsFromPaths createDrafts photoProducts savePhotoPost precheck submit submitRelease matrixRetryVariants matrixUseOriginal localizeRetry checkPhotos submitCheck matrixDistribute localizeCreate'),
  ...of('tiktokCreatorHub', 'listShops cnyRates listTemplates getSettings getAutoSync outreachSettings outreachRewrite outreachChinese outreachToday syncSamples syncShop getSyncProgress listSyncJobs listVideos listVideosText listOrders listCrm listSamples poolRows poolRowsText listPool listMyCreators listMyCreatorsText listContacts poolSummary listLists ordersPage getOverview getFulfillment listCosts sampleCosts sparkList levelRules outreachVerified setLevel setRepeat removePool createList updateSample saveProfile saveContact logContact getCreatorDetail setPoolStar setListMembers saveToLibrary platformQuota marketBrowse marketPickStart marketPickProgress marketPickStop marketPickResult marketWarm marketMeta repeatCandidates repeatStart importStart importProgress importStop outreachPlan outreachCreate outreachProducts outreachProductFacts creatorPicks setOwnAccount outreachList outreachMarks outreachConversations outreachFunnel outreachDetail outreachPause outreachResume outreachStop outreachFollow outreachRetry outreachRemove groupsSummary groupsSync groupsList groupsPreview groupsStart fillPlan fillStart samplesReview samplesRules samplesRulesPreview samplesStart samplesRefresh samplesNudge samplesShip samplesEffect inboxList inboxRefresh inboxThread inboxSuggest inboxTranslate inboxSend inboxSetCategory inboxArchive inboxAutoSettings inboxSummary'),
  ...of('tiktokGmvMax', 'getDashboard getAlerts getCampaignWorkspace getReport getCampaignPage getCreativePage getProductPage getActionPage getOutcomePage getAuditPage getListEntryPage getV2Workspace savePolicy recordV2Change undoV2Change applyManualChange applyManualChanges approve reject rollback approveBatch'),
  ...of('media', 'publish'),
])
/** 任何成员都要先去掉一些参数或结果（任务编号、自动执行开关、密钥）：只能交给新版电脑 */
export const MEMBER_TRIMMED: ReadonlySet<string> = new Set<string>([
  ...of('tiktokPublisher', 'credentialStatus geelarkStatus warmupStatus updateTask createDraftsFromPaths createDrafts savePhotoPost'),
  ...of('tiktokGmvMax', 'savePolicy'),
  ...of('contentHub', 'latestBriefs'),
])

/** 建议里的说明会写出保本线、毛利的数 （电脑过滤和云端摘要共用） */
export const PROFIT_WORDS = /break.?even|profit|margin|floor|settle|保本|盈亏|利润|毛利|成本|结算|cost data/i
