/**
 * 子账号规则表：每个操作要什么权限。三端共用，类型和判断在 ./team.ts。
 *
 * 怎么看：下面按命名空间列表。name: view(...) 是看，edit(...) 是能操作（引号里是操作记录显示的话），OWNER 是只有店主。
 * 怎么加：新功能在对应的表里加一行。没加 = 成员一律不能用，test/team-rules.smoke.ts 也会不通过。
 * 电脑代办（relay）和电脑端同名通道用同一条规则，只写一遍。
 * 第三列的缩写：S = 带店铺数据，P = 带成本利润，SP = 都带；can(...) = 还要打开这些开关。
 */
import { checkTeamRule, TEAM_FEATURES, type TeamAccess, type TeamCheck, type TeamFeature, type TeamRule, type TeamSwitch } from './team'
import { MEMBER_TRIMMED, PROFIT_STRIPPED, SHOP_SCOPED } from './teamScope'
import { RELAY_MODULES, relayAllows, relayChannel, type RelayNamespace } from './relay'

type Extra = Pick<TeamRule, 'switches' | 'shopData' | 'profitData' | 'requestable' | 'ownerPoints'>
/** 有的操作要看参数才知道做什么；分不清返回 null（拒绝） */
type ByArgs = (args: unknown[]) => TeamRule | null
type Table = Record<string, TeamRule | ByArgs>

const OWNER: TeamRule = { owner: true }
const SELF: TeamRule = { self: true }
const S: Extra = { shopData: true }
const P: Extra = { profitData: true }
const SP: Extra = { shopData: true, profitData: true }
/** 花的点数只能算店主：设了每天上限的成员不能用 */
const OWNER_POINTS: Extra = { ownerPoints: true }
const can = (...switches: TeamSwitch[]): Extra => ({ switches })
const list = (features: string) => features.split(' ') as TeamFeature[]
const view = (features: TeamFeature[], ...extra: Extra[]): TeamRule => Object.assign({ features, level: 'view' as const }, ...extra)
/** log 留空 = 搜索、检查、停止读取这类不改东西的 */
const edit = (features: TeamFeature[], log: string, ...extra: Extra[]): TeamRule => Object.assign({ features, level: 'edit' as const, ...(log ? { log } : {}) }, ...extra)
/** AI 店长、审核收件箱：不看功能档位，只看开关 */
const approve = (log: string, ...more: TeamSwitch[]): TeamRule => ({ switches: ['approve', ...more], shopData: true, profitData: true, ...(log ? { log } : {}) })
const all = (rule: TeamRule, names: string): Table => Object.fromEntries(names.trim().split(/\s+/).map((name) => [name, rule]))

/* ------------------------------------------------------------------ 常用的功能组合 */

const ANY = [...TEAM_FEATURES]
const CREATE = list('create')
const PUBLISH = list('publish')
const RESEARCH = list('research')
const PRODUCTS = list('products')
const ADS = list('ads')
const CREATORS = list('creators')
const BUSINESS = list('business')
/** 款式库：选品和商品管理都能改 */
const STYLES = list('research products')
/** 做图做视频和商品管理共用的工具 */
const MAKING = list('create products')
/** 店名列表：好几个页面都要选店 */
const SHOP_PICKERS = list('business products creators ads publish')

const SPEND = can('spendPoints')
const OUT = can('publishOut')
const CONTACT = can('contactCreators')
const EDIT_ADS = can('editAds')
const EDIT_PRODUCTS = can('editShopProducts')
const EXPORT = can('exportDelete')
const SEE_PROFIT = can('seeProfit')
/** 只有卡片编号、看不出是哪种卡：所有可能动到的开关都要有 */
const EVERY_CARD: TeamSwitch[] = ['editAds', 'publishOut', 'contactCreators', 'editShopProducts', 'spendPoints']

/* ------------------------------------------------------------------ 看参数的 */

const object = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
const MEDIA = /\.(png|jpe?g|webp|gif|bmp|heic|mp4|mov|m4v|webm|mkv|mp3|wav|m4a|aac)$/i
const SHEET = /\.(xlsx|xls|csv)$/i
/** 只认普通的本地路径：网络共享、带冒号的隐藏流都不算 */
const kindOfFile = (value: unknown): 'media' | 'sheet' | null => {
  const path = typeof value === 'string' ? value.trim() : ''
  if (!path || /^[\\/]{2}/.test(path) || path.indexOf(':', 2) >= 0 || /[\0\r\n]/.test(path)) return null
  return MEDIA.test(path) ? 'media' : SHEET.test(path) ? 'sheet' : null
}
/** 打开 / 读取一个文件：图片、视频可以，别的只有店主 */
const mediaFile = (pick: (args: unknown[]) => unknown): ByArgs => (args) => (kindOfFile(pick(args)) === 'media' ? view(ANY) : OWNER)

/** 外部链接：只能开这些网站（含子域名） */
const OPEN_SITES = ['klipmill.com', 'tiktok.com', 'tiktokglobalshop.com', 'douyin.com', 'xiaohongshu.com', '1688.com', 'taobao.com', 'tmall.com', 'aliexpress.com', 'zalo.me', 'feishu.cn', 'larksuite.com']
const openSite: ByArgs = ([value]) => {
  try {
    const url = new URL(String(value ?? '').trim())
    const known = OPEN_SITES.some((site) => url.hostname === site || url.hostname.endsWith(`.${site}`))
    return known && /^https?:$/.test(url.protocol) && !url.username && !url.password ? view(ANY) : OWNER
  } catch {
    return OWNER
  }
}

/** 批量字幕页面走的本机接口：只认页面真的用到的路径 */
const SUBTITLE = '/plugins/video-batch-subtitle'
const webApi: ByArgs = ([input]) => {
  const request = object(input)
  const method = String(request.method || 'GET').toUpperCase()
  const path = String(request.path || '').split('?')[0]!
  if (method === 'GET') return ['/clone/projects', `${SUBTITLE}/jobs`, `${SUBTITLE}/outputs`].includes(path) ? view(CREATE) : null
  if (method !== 'POST' || !path.startsWith(`${SUBTITLE}/`)) return null
  const rest = path.slice(SUBTITLE.length + 1)
  if (rest === 'preview-frame') return edit(CREATE, '')
  if (rest === 'generate-titles' || rest === 'generate-viral-titles') return edit(CREATE, 'AI 写字幕标题', SPEND)
  if (rest === 'jobs') return edit(CREATE, '新建批量字幕', SPEND)
  const job = /^jobs\/[\w-]+(?:\/([a-z-]+))?$/.exec(rest)
  if (!job) return null
  switch (job[1]) {
    case undefined: return edit(CREATE, '改批量字幕')
    case 'reflow': return edit(CREATE, '改批量字幕')
    case 'pause': return edit(CREATE, '暂停批量字幕')
    case 'asr': return edit(CREATE, '识别字幕', SPEND)
    case 'run':
    case 'resume': return edit(CREATE, '开始批量字幕', SPEND)
    case 'export-capcut': return edit(CREATE, '导出剪映草稿')
    default: return null
  }
}

/**
 * 一键上新：选了自动发，或给国家配了店铺、账号，做完会真的发出去。
 * 只存草稿的也标店铺数据：列表还不能只看部分店铺，限定店铺的建了也看不到结果，就先不让建
 */
const launchCreate: ByArgs = ([input]) => {
  const { publishMode, targets } = object(input)
  const hasTarget = Object.values(object(targets)).some((item) => object(item).shopKey || (object(item).accounts as unknown[] | undefined)?.length)
  const onlyDraft = (publishMode === undefined || publishMode === 'draft') && !hasTarget
  return onlyDraft ? edit(MAKING, '新建一键上新', SPEND, S) : edit(MAKING, '新建一键上新（做完自动发）', can('spendPoints', 'publishOut', 'editShopProducts'), S)
}
/** 动别人建的记录：参数里看不出它做完会不会自动发、自动上架，一律按会发的算 */
const LAUNCH_STEP = can('spendPoints', 'publishOut', 'editShopProducts')

/** 发布草稿：普通修改没事，直接改状态等于跳过提交 */
const updatePublishTask: ByArgs = ([, patch]) => ('state' in object(patch) || 'remoteJobId' in object(patch)
  ? edit(PUBLISH, '改发布状态', OUT, S)
  : edit(PUBLISH, '改发布草稿', S))

const updateSop: ByArgs = ([input]) => ('automationEnabled' in object(input) || 'automationMode' in object(input) ? OWNER : edit(ADS, '改投放打法', EDIT_ADS, SP))

/** 审核成片：通过后可能被自动发布接着发出去，所以通过要有「对外发布」 */
const decideReview: ByArgs = ([input]) => (['redo', 'discarded'].includes(String(object(input).decision)) ? approve('打回成片') : approve('通过成片', 'publishOut'))

/** 网页取电脑上的文件：图片视频是显示用的，表格是导出 */
const publishMedia: ByArgs = ([input]) => {
  const kind = kindOfFile(object(input).path)
  return kind === 'media' ? view(ANY) : kind === 'sheet' ? view(ANY, EXPORT) : null
}
const saveFileAs: ByArgs = ([input]) => {
  const kind = kindOfFile(object(input).sourcePath)
  return kind === 'media' ? { ...view(ANY), log: '保存图片或视频' } : kind === 'sheet' ? { ...view(ANY, EXPORT), log: '保存表格' } : { ...OWNER, log: '保存文件' }
}

/* ------------------------------------------------------------------ 规则表 */

const RULES: Record<string, Table> = {
  /* ---------------- 软件本身 */
  'app:': {
    ...all(SELF, 'getPaths setUiLocale getUiLocale'),
    // 本机接口的地址：拿到就能绕过这张表直接调用
    getWebApiInfo: OWNER,
  },
  'window:': all(SELF, 'minimize maximizeToggle close isMaximized'),
  'updater:': all(SELF, 'quitAndInstall checkForUpdates'),
  'cloudSync:': all(SELF, 'status run'),
  'cloud:': {
    ...all(SELF, 'getStatus refresh login register logout me pricing getConfig changePassword'),
    ...all(OWNER, 'unbindDevice listPlans createOrder getOrder mockPay listOrders redeem credits'),
  },
  // 员工和权限：能看能改多少由云端按身份再查一遍，改角色只有店主
  'cloud:team:': {
    ...all(SELF, 'overview addMember patchMember logs requests submitRequest decideRequest'),
    ...all(OWNER, 'addRole saveRole removeRole'),
  },
  'hiddenPages:': { cancel: view(ANY) },
  'moving:': all(OWNER, 'pickPackDest startPack pickPackage pickTarget startRestore getView retryJob cancelJob takeOver cancelTakeOver openAnyway openFolder quit sendUiPrefs'),
  'storage:': all(OWNER, 'getOverview getCategory cleanup'),
  'chatApproval:': all(OWNER, 'status saveSettings connect startPairing sendTest disconnect'),
  'ownAi:': all(OWNER, 'status setChatgpt logoutChatgpt setClaude'),
  // 员工能调用任何工具，看不出这句话会让它做什么
  'agentOs:': all(OWNER, 'listEmployees createEmployee updateEmployee duplicateEmployee archiveEmployee createConversation listConversations getConversation sendMessage getRun approveRun rejectRun pauseRun resumeRun confirmStep estimateRun cancelRun listArtifacts openArtifact listEvents'),

  /* ---------------- 文件 */
  'fs:': {
    ...all(view(ANY), 'pickFiles pickDir pathExists describeFiles stageAttachment'),
    collectVideoFilesFromDrop: view(CREATE),
    readFileAsBase64: mediaFile(([input]) => object(input).path),
    saveFileAs,
  },
  'shell:': {
    showItemInFolder: mediaFile(([path]) => path),
    openPath: mediaFile(([path]) => path),
    openExternal: openSite,
  },
  'relayMedia:': { publish: publishMedia },
  'media:': { getInfo: view(CREATE), segmentSplit: edit(CREATE, '切分视频') },

  /* ---------------- 做图、做视频 */
  'style:': { analyzeVideos: edit(CREATE, '') },
  'luts:': { list: view(CREATE) },
  'stickers:': { ...all(view(CREATE), 'list listUser'), import: edit(CREATE, '导入贴纸') },
  'fonts:': { ...all(view(CREATE), 'list listUser'), import: edit(CREATE, '导入字体') },
  'preview:': { getMobilePlayUrl: view(CREATE) },
  'templates:': {
    list: view(CREATE),
    upsert: edit(CREATE, '改剪辑模板'),
    remove: edit(CREATE, '删除剪辑模板'),
    analyzeVideo: edit(CREATE, 'AI 分析视频出模板', SPEND),
  },
  'tasks:': {
    ...all(view(CREATE), 'list stats'),
    ...all(edit(CREATE, '重做成片任务'), 'retry'),
    ...all(edit(CREATE, '取消成片任务'), 'cancel cancelAll'),
    remove: edit(CREATE, '删除成片任务', EXPORT),
    enqueueBatch: edit(CREATE, '批量出成片'),
    pause: edit(CREATE, '暂停成片队列'),
    resume: edit(CREATE, '继续成片队列'),
  },
  'assetLibrary:': {
    ...all(view(list('create publish products')), 'list listFolders listAllFolders getFolderPath folderStats thumbnail'),
    listTrash: view(CREATE),
    ...all(edit(CREATE, '上传素材'), 'upload importPaths createUploadSession'),
    ...all(edit(CREATE, '整理素材'), 'createFolder renameFolder moveAssets copyAssets renameAsset moveFolder updateUsageStatus'),
    ...all(edit(CREATE, '删除素材', EXPORT), 'remove removeMany removeFolder trashAssets trashFolder purgeTrash'),
    restoreTrash: edit(CREATE, '恢复素材'),
    audit: edit(CREATE, '检查素材库'),
    editImage: edit(CREATE, '编辑素材图片'),
    exportBackup: edit(CREATE, '备份素材库', EXPORT),
  },
  'clone:': {
    // 密钥、模型、运行参数
    ...all(OWNER, 'getModelCredentials setModelCredentials setRuntimeOptions getGrsAiCredits'),
    ...all(view(CREATE), `debugLog getRuntimeOptions listShotAlternatives getClonePipelineStatus getProject listCloneGroups getProjectSummary refreshProjectStatus
      listProjects listProjectSummaries listModelIdentityLibrary listModelTasks getGenerationQueue getShotConsistencyReport listShotConsistencyAnchors listShotConsistencyPatches
      getShotVideoPromptPreview getModelIdentityPromptPreview getProjectIdentityGridPromptPreview listSessionResults
      describePromptTemplates listPromptTemplates listActivePromptTemplateScopes`),
    // 查远程结果、检查图片：会改项目状态，但不是用户的决定
    ...all(edit(CREATE, ''), 'getShotImagePromptPreview forceDownloadShotVideoResult reconcileRemoteStoryboardVideos syncShotVideoTask diagnoseProductImages recompileShotConsistency'),
    ...all(edit(CREATE, '新建复刻项目'), 'createDraftProject createModelTask'),
    ...all(edit(CREATE, 'AI 分析参考视频', SPEND), 'createBlueprint analyzeReference reanalyzeShotScript'),
    ...all(edit(CREATE, 'AI 写复刻脚本', SPEND), 'expandCommercialPrompt generateScriptVariants generateVariants generateShotVariants scoreShotVariants'),
    ...all(edit(CREATE, 'AI 出复刻图片', SPEND), `prepareMaterials generateStoryboardGrids generateConsistencyAssets generateShotKeyframes regenerateShotKeyframe
      generateShotFrames generateAllShotFrames generateModelIdentityPack generateGptShotFrames`),
    ...all(edit(CREATE, 'AI 出复刻视频', SPEND), `generateShotVideosFromStoryboard autoRunToStoryboardVideos generatePreviewBatch runStoryboardAndVideoBatch
      generateAiShots generateShotVideos generateShotClip regenerateShotVideo createSession createReplicas resumeGenerationQueue`),
    ...all(edit(CREATE, '合成复刻成片', SPEND), 'composeCloneVideo renderPreview renderBatch'),
    ...all(edit(CREATE, '给复刻成片加字幕', SPEND), 'generateSubtitleVideosForProjects'),
    ...all(edit(CREATE, '送去创意室出视频', SPEND), 'sendProjectToCreative sendShotToMuse sendShotToCreative'),
    qualityCheckCurrentShot: edit(CREATE, 'AI 检查镜头', SPEND),
    ...all(edit(CREATE, '改复刻项目'), `saveProjectProductImages bindProjectProduct selectScriptVariant replaceShotVideo useShotAlternative updateProjectMeta
      applySubtitleVideoToProject revertSubtitleVideoFromProject updateProjectRenderHints assignCloneProjectsToGroup bindProjectReferenceVideo
      buildVideoPlans buildScriptCandidates updateVariantReview updateVideoPlanStatus selectProjectModelIdentity updateShot updateShotEnhanced uploadShotAssets
      selectModelIdentityPack confirmGptShotFrames updateSessionReview updateReplicaReview`),
    ...all(edit(CREATE, '改复刻分组'), 'createCloneGroup renameCloneGroup removeCloneGroup'),
    pauseGenerationQueue: edit(CREATE, '暂停复刻出片'),
    renameModelIdentity: edit(CREATE, '改模特名字'),
    deleteModelIdentity: edit(CREATE, '删除模特', EXPORT),
    ...all(edit(CREATE, '存成剪辑模板'), 'saveCloneTemplate convertToNormalTemplate'),
    exportFinalVideos: edit(CREATE, '保存复刻成片'),
    removeProject: edit(CREATE, '删除复刻项目', EXPORT),
    ...all(edit(CREATE, '改复刻提示词'), 'savePromptTemplate activatePromptTemplate rollbackPromptTemplate removePromptTemplate'),
  },
  'plugin:livePhoto:': {
    ...all(view(CREATE), 'list listSummaries get getSettings listVideoModels listPromptVersions getPlacement getStillCandidates'),
    saveSettings: edit(CREATE, '改图生视频设置'),
    ...all(edit(CREATE, '改图生视频提示词'), 'createPromptVersion updatePromptVersion activatePromptVersion rollbackPromptVersion'),
    ...all(edit(CREATE, 'AI 图生视频', SPEND), `enqueueReference startReference enqueueClone startClone createFromReference createHitVideos createFromStyleReference
      createFromCloneShots retry regenerateStills confirmPlacement pickStill resumeAutoFlow continueWithVideo`),
    analyzeStyleReference: edit(CREATE, 'AI 分析参考视频', SPEND),
    generateSubtitleVideosForItems: edit(CREATE, '给图生视频加字幕', SPEND),
    ...all(edit(CREATE, '改图生视频字幕'), 'applySubtitleVideoToItem revertSubtitleVideoFromItem revertSubtitleVideosFromItems'),
    pauseAutoFlow: edit(CREATE, '暂停图生视频'),
    exportItems: edit(CREATE, '保存图生视频成片'),
    remove: edit(CREATE, '删除图生视频', EXPORT),
  },
  'webApi:': { request: webApi },
  'viralShoot:': {
    ...all(view(CREATE), 'list outcomes costs'),
    ...all(edit(CREATE, 'AI 爆款复刻', SPEND), 'create start retry reanalyze'),
    ...all(edit(CREATE, '改爆款复刻成片'), 'keep restoreFinal'),
    stop: edit(CREATE, '停止爆款复刻'),
    remove: edit(CREATE, '删除爆款复刻', EXPORT),
  },
  'storyVideo:': {
    ...all(view(CREATE), 'list costs defaultLanguage'),
    ...all(edit(CREATE, 'AI 剧情创意', SPEND), 'create moreIdeas choose redrawShot redrawCast shoot reshoot retry saveLines'),
    backToIdeas: edit(CREATE, '改剧情创意'),
    // 和审核收件箱点通过一样：之后可能被自动发布接着发出去
    approve: edit(CREATE, '通过剧情创意', OUT),
    stop: edit(CREATE, '停止剧情创意'),
    remove: edit(CREATE, '删除剧情创意', EXPORT),
  },
  'mixPool:': {
    ...all(view(CREATE), 'overview latestProgress'),
    syncLinked: edit(CREATE, ''),
    ...all(edit(CREATE, '导入混剪素材'), 'importFiles importPaths'),
    ...all(edit(CREATE, 'AI 切分打标素材', SPEND), 'process retag resplitSource'),
    ...all(edit(CREATE, '改混剪素材'), 'updateClip setSourceOrigin setLivePhotoMismatch'),
    removeSource: edit(CREATE, '删除混剪素材', EXPORT),
  },
  'mixStudio:': {
    listFormulas: view(CREATE),
    ...all(view(CREATE, S), 'ledger library insights listCreatives'),
    ...all(edit(CREATE, '', S), 'refreshIfStale refreshPerformance'),
    ...all(edit(CREATE, '改混剪公式'), 'saveFormula removeFormula'),
    ...all(edit(CREATE, 'AI 分析参考视频出公式', SPEND), 'formulaFromReference formulaFromReferencePath'),
    preview: edit(CREATE, 'AI 写混剪方案', SPEND, S),
    enqueue: edit(CREATE, '批量混剪', SPEND),
    ...all(edit(CREATE, '删除混剪成片', EXPORT), 'removeFromLibrary removeLedgerEntry'),
    markSent: edit(CREATE, '关联混剪成片'),
    linkCreative: edit(CREATE, '关联混剪成片', S),
    // 建的是发布草稿，和发布页建草稿一样
    sendToPublish: edit(PUBLISH, '建发布草稿', S),
  },
  'liveSlicer:': {
    ...all(view(CREATE), 'probe thumbnail'),
    analyze: edit(CREATE, ''),
    export: edit(CREATE, '切直播片段'),
    cancel: edit(CREATE, ''),
  },
  'plugin:museCreative:': {
    // 账号、代理、登录
    ...all(OWNER, 'listAccounts createAccount updateAccount setEnabled acceptExit testAccount login cancelLogin importCookies removeAccount moveAccount queryQuota'),
    ...all(view(CREATE), 'listAccountSummaries listJobs getJob getStillCandidates listPrompts'),
    ...all(edit(CREATE, 'Muse 出视频', SPEND), 'createJobs retryJob approveImages redoImage pickStill regenerateStills'),
    ...all(edit(CREATE, '改 Muse 任务'), 'dismissJob setQueuePaused setQueueConcurrency saveSettings revertSubtitles'),
    collectJob: edit(CREATE, ''),
    ...all(edit(CREATE, '取消 Muse 任务'), 'cancelJob cancelQueuedJobs'),
    removeJobs: edit(CREATE, '删除 Muse 视频', EXPORT),
    addSubtitles: edit(CREATE, '给 Muse 视频加字幕', SPEND),
    exportJobs: edit(CREATE, '保存 Muse 视频'),
    ...all(edit(CREATE, '改 Muse 提示词'), 'updatePrompt copyPrompt activatePrompt rollbackPrompt'),
  },
  'plugin:tiktokCreative:': {
    // 账号名单里有登录状态
    ...all(OWNER, 'importAccount updateAccount testAccount removeAccount'),
    ...all(view(CREATE), 'list listSummary getTask getSettings listAccounts listPromptVersions getStillCandidates'),
    saveSettings: edit(CREATE, '改 tk创意室设置'),
    ...all(edit(CREATE, '改 tk创意室提示词'), 'createPromptVersion updatePromptVersion activatePromptVersion rollbackPromptVersion'),
    ...all(edit(CREATE, 'tk创意室出视频', SPEND), 'createFromReference createFromStyleReference retryShot pickStill regenerateStills continueWithVideo'),
    generateSubtitles: edit(CREATE, '给 tk创意室视频加字幕', SPEND),
    ...all(edit(CREATE, '去掉 tk创意室字幕'), 'revertSubtitles revertSubtitlesBatch'),
    exportItems: edit(CREATE, '保存 tk创意室视频'),
    ...all(edit(CREATE, '删除 tk创意室视频', EXPORT), 'removeShot remove'),
  },
  'plugin:styleReference:': { list: view(CREATE), analyze: edit(CREATE, 'AI 分析参考视频', SPEND) },
  'plugin:productImageMaterials:': {
    ...all(view(CREATE), 'listCategories listBatches listPromptVersions listMaterials resolveMaterialImages listProducts'),
    ...all(edit(CREATE, 'AI 拆图换景', SPEND), 'createBatch retryBatch createBackgroundVariants createImageVariants'),
    importSceneResults: edit(CREATE, '导入换景图'),
    ...all(edit(CREATE, '改拆图换景提示词'), 'savePromptVersion activatePromptVersion rollbackPromptVersion'),
    ...all(edit(CREATE, '改图片素材'), 'updateUsageStatus bindProduct'),
    ...all(edit(CREATE, '删除图片素材', EXPORT), 'deleteMaterial deleteMaterials'),
    exportMaterials: edit(CREATE, '保存图片素材'),
  },
  'plugin:productReplacement:': {
    ...all(view(CREATE), 'listProducts listBatches listPromptVersions pickImages'),
    importPaths: edit(CREATE, ''),
    ...all(edit(CREATE, 'AI 商品替换', SPEND), 'createBatch resumeBatch retryFailed'),
    ...all(edit(CREATE, '停止商品替换'), 'pauseBatch cancelBatch'),
    ...all(edit(CREATE, '改商品替换提示词'), 'savePromptVersion activatePromptVersion rollbackPromptVersion'),
    exportResults: edit(CREATE, '保存商品替换图'),
  },
  'sceneSwap:': {
    ...all(view(CREATE), 'pick expandPaths imagePath info list'),
    upload: edit(CREATE, ''),
    create: edit(CREATE, 'AI 批量换景', SPEND),
    ...all(edit(CREATE, '处理换景图', SPEND), 'action item'),
    ...all(edit(CREATE, '改换景场景和模特'), 'addScene removeScene addModel removeModel'),
    remove: edit(CREATE, '删除换景批次', EXPORT),
    exportResults: edit(CREATE, '保存换景图'),
  },
  'productWatermark:': {
    listTemplates: view(MAKING),
    ...all(edit(MAKING, '改水印模板'), 'saveTemplate renameTemplate deleteTemplate'),
    processBatch: edit(MAKING, '批量加商品水印'),
  },
  'videoWatermark:': {
    getState: view(CREATE),
    preview: edit(CREATE, ''),
    ...all(edit(CREATE, '批量加视频水印'), 'start retryFailed'),
    removeBatch: edit(CREATE, '删除水印成片', EXPORT),
  },
  'plugin:videoParserDownload:': {
    listItems: view(CREATE),
    ...all(edit(CREATE, '下载参考视频'), 'importShareUrls retryItem'),
    deleteItem: edit(CREATE, '删除参考视频', EXPORT),
  },

  /* ---------------- 选品、款式 */
  'products:': {
    ...all(view(list('research create publish products ads creators')), 'list cloudIdOf'),
    listPromptVersions: view(list('research create products')),
    upsert: edit(STYLES, '改款式库'),
    remove: edit(STYLES, '删除款式'),
    ensureSegmentBucketsFromTemplates: edit(STYLES, ''),
    ...all(edit(STYLES, '改款式分析提示词'), 'savePromptVersion activatePromptVersion rollbackPromptVersion'),
    ...all(edit(STYLES, 'AI 分析款式', SPEND), 'refreshCanonicalSource refreshProductAnalysis'),
  },
  'productCodes:': {
    next: view(STYLES, S),
    links: view(STYLES, S),
    ofProducts: view(list('research products publish'), S),
    ...all(view(STYLES, SP), 'overview stats detail board syncCandidates researchYield'),
    ...all(edit(STYLES, '款号建成款式', S), 'archive syncApply'),
    ...all(edit(STYLES, '', S), 'importPreview importPreviewFile'),
    importApply: edit(STYLES, '导入款号表', S),
    applySuggestions: edit(STYLES, '采用推荐款号', S),
    ...all({ ...view(STYLES, EXPORT, S), log: '导出款号表' }, 'export exportFile'),
  },
  'productResearch:': {
    // 连接采集手机、改防火墙
    ...all(OWNER, 'createPairing allowFirewall'),
    ...all(view(RESEARCH), 'snapshot firewallStatus listSchemes getSchemeState'),
    createTask: edit(RESEARCH, '新建采集任务'),
    cancelTask: edit(RESEARCH, '取消采集任务'),
    ...all(edit(RESEARCH, '删除采集结果'), 'removeTask removeResult removeResults clearResults'),
    ...all(edit(RESEARCH, '改选品方案'), 'createScheme updateScheme saveSchemeState'),
    deleteScheme: edit(RESEARCH, '删除选品方案'),
  },
  'shopBattle:': {
    // FastMoss 登录窗口
    ...all(OWNER, 'openLogin openShopPage'),
    ...all(view(RESEARCH), 'status listRuns getRun'),
    ...all(edit(RESEARCH, ''), 'checkLogin searchShops'),
    ...all(edit(RESEARCH, 'AI 竞店分析', SPEND), 'start resume retryShop makeDirections'),
    cancel: edit(RESEARCH, '取消竞店分析'),
    useDirection: edit(RESEARCH, '采用竞店分析方向'),
    removeRun: edit(RESEARCH, '删除竞店分析'),
    exportPdf: { ...view(RESEARCH, EXPORT), log: '导出竞店分析' },
  },
  'sourcingPick:': {
    // 飞书密钥，飞瓜、蝉妈妈登录
    ...all(OWNER, 'saveSettings openFeiguaLogin openChanmamaLogin importChanmamaCookies'),
    ...all(view(RESEARCH), 'getSettings listProfiles estimate dataUsage listRuns getRun feiguaStatus chanmamaStatus'),
    ...all(edit(RESEARCH, ''), 'checkFeigua checkChanmama trendSamples'),
    ...all(edit(RESEARCH, '改爆款画像'), 'saveProfile deleteProfile'),
    ...all(edit(RESEARCH, '搜索货源和爆款', SPEND), 'previewSource trendSearch'),
    extractTags: edit(RESEARCH, 'AI 分析爆款画像', SPEND),
    ...all(edit(RESEARCH, 'AI 挑货源', SPEND), 'start resume refill'),
    cancel: edit(RESEARCH, '取消挑货源'),
    ...all(edit(RESEARCH, '改挑货源结果'), 'renameRun setPicked pickTop markTop'),
    removeRun: edit(RESEARCH, '删除挑货源记录'),
    exportExcel: { ...view(RESEARCH, EXPORT), log: '导出货源表' },
    writeBack: edit(RESEARCH, '挑款结果写回飞书表格'),
    addToResearch: edit(RESEARCH, '货源加入选品方案'),
  },

  /* ---------------- 商品管理 */
  'storeProducts:': {
    // 直接打开已登录的店铺后台
    openEditor: OWNER,
    ...all(view(SHOP_PICKERS, S), 'shops byProductIds'),
    ...all(view(PRODUCTS, S), 'list counts styles ids get style loadImages preloadImages identity'),
    ...all(edit(PRODUCTS, '改店铺商品款号', S), 'setCode dismiss'),
  },
  'storeEdits:': {
    ...all(view(PRODUCTS, S), 'copyTargets removed records'),
    ...all(edit(PRODUCTS, '', S), 'planInfo infoChoices planChange readDetails planCopy importSheet importSheetFile check'),
    rewriteTitles: edit(PRODUCTS, 'AI 改商品标题', SPEND, S),
    rewriteDetails: edit(PRODUCTS, 'AI 改商品详情', SPEND, S),
    fillInfo: edit(PRODUCTS, '补商品资料', EDIT_PRODUCTS, S),
    changeSkus: edit(PRODUCTS, '改商品价格库存', EDIT_PRODUCTS, S),
    changeTitles: edit(PRODUCTS, '改商品标题', EDIT_PRODUCTS, S),
    changeDetails: edit(PRODUCTS, '改商品详情', EDIT_PRODUCTS, S),
    setShelf: edit(PRODUCTS, '商品上下架', EDIT_PRODUCTS, S),
    copy: edit(PRODUCTS, '复制商品到店铺', EDIT_PRODUCTS, S),
    remove: edit(PRODUCTS, '删除店铺商品', EDIT_PRODUCTS, S),
    bringBack: edit(PRODUCTS, '恢复删除的商品', EDIT_PRODUCTS, S),
    applySheet: edit(PRODUCTS, '用表格批量改商品', EDIT_PRODUCTS, S),
    retry: edit(PRODUCTS, '重试改商品', EDIT_PRODUCTS, S),
    restore: edit(PRODUCTS, '商品改回原样', EDIT_PRODUCTS, S),
    stop: edit(PRODUCTS, '停止批量改商品', S),
    ...all({ ...view(PRODUCTS, EXPORT, S), log: '导出商品表' }, 'exportSheet exportSheetFile'),
  },
  'imageResults:': all(view(PRODUCTS, S), 'advice looks'),
  'brandTemplates:': {
    ...all(view(MAKING, S), 'state get'),
    ...all(view(PRODUCTS, S), 'liveShops liveProducts'),
    ...all(edit(MAKING, '改品牌模板'), 'saveKit createTemplate removeTemplate'),
    ...all(edit(MAKING, 'AI 批量做图', SPEND, S), 'create confirmLineup retry addCover'),
    ...all(edit(MAKING, '改批量做图', S), 'setCover updateCopy recompose acceptShot skipShot'),
    applyToDraft: edit(PRODUCTS, '做好的图放进上架草稿', S),
    swapLive: edit(PRODUCTS, '换在售商品图片', EDIT_PRODUCTS, S),
    restoreLive: edit(PRODUCTS, '恢复商品原图', EDIT_PRODUCTS, S),
    checkLive: edit(PRODUCTS, '', S),
    remove: edit(MAKING, '删除批量做图', EXPORT, S),
    ...all({ ...view(MAKING, S), log: '保存批量做图' }, 'export exportFiles'),
  },
  'listingDrafts:': {
    // 草稿里有 1688 拿货价和定价
    ...all(view(PRODUCTS, SP), 'list get settings'),
    ...all(view(PRODUCTS, S), 'shops searchCategories categoryChildren categoryAttributes recommendCategories'),
    ...all(edit(PRODUCTS, 'AI 做上架草稿', SPEND, SP), 'create retry'),
    translateTitle: edit(PRODUCTS, '', SPEND, SP),
    ...all(edit(PRODUCTS, '改上架草稿', SP), 'update addImages'),
    reprice: edit(PRODUCTS, '改上架定价', SEE_PROFIT, SP),
    remove: edit(PRODUCTS, '删除上架草稿', SP),
    publish: edit(PRODUCTS, '提交商品上架', EDIT_PRODUCTS, SP),
    cancelPublish: edit(PRODUCTS, '取消商品上架', EDIT_PRODUCTS, SP),
  },
  'plugin:tiktokListing:': {
    list: view(MAKING),
    createOrUpdate: edit(MAKING, '改上架文案'),
    generate: edit(MAKING, 'AI 写上架文案和图', SPEND),
    remove: edit(MAKING, '删除上架文案'),
  },
  'productLaunch:': {
    // 自动发的总设置、暂停恢复
    ...all(OWNER, 'savePublishSettings setPublishPaused resumeAccount'),
    info: view(MAKING),
    ...all(view(MAKING, S), 'list get publishSettings publishPlan'),
    create: launchCreate,
    retry: edit(MAKING, '重做一键上新', LAUNCH_STEP, S),
    skip: edit(MAKING, '跳过一键上新步骤', LAUNCH_STEP, S),
    setPaused: edit(MAKING, '暂停或继续一键上新', LAUNCH_STEP, S),
    pick: edit(MAKING, '一键上新挑图', LAUNCH_STEP, S),
    approveImages: edit(MAKING, '一键上新看过图、接着上架', LAUNCH_STEP, S),
    // 结果里有店里同款的店铺和标题
    groupPhotos: edit(MAKING, '', SPEND, S),
    rerenderLong: edit(MAKING, '重排上新长图', S),
    remove: edit(MAKING, '删除一键上新记录', can('publishOut', 'editShopProducts'), S),
    publishNow: edit(MAKING, '马上发布一键上新', can('publishOut', 'editShopProducts'), S),
  },

  /* ---------------- 视频发布 */
  'plugin:tiktokPublisher:': {
    // 发布平台的密钥、云手机、自动发的账号设置
    ...all(OWNER, 'saveCredential clearCredential testCredential matrixSaveAccounts geelarkSave geelarkClear geelarkTest warmupRunNow'),
    ...all(view(PUBLISH), 'credentialStatus productPhotos photoShots photoShotsQueue'),
    ...all(view(PUBLISH, S), 'geelarkStatus warmupStatus trendingMusic music photoProducts connections products productsPage listTasks autoQueue refresh matrixAccounts'),
    profitReport: view(PUBLISH, SP),
    ...all(edit(PUBLISH, '', S), 'checkPhotos precheck submitCheck'),
    ...all(edit(PUBLISH, '建发布草稿', S), 'createDrafts createDraftsFromPaths'),
    savePhotoPost: edit(PUBLISH, '改图文草稿', S),
    updateTask: updatePublishTask,
    removeTask: edit(PUBLISH, '删除发布任务', S),
    ...all(edit(PUBLISH, 'AI 出图文图片', SPEND), 'startPhotoShots startPhotoShotsBatch retryPhotoShot'),
    ...all(edit(PUBLISH, '改图文图片'), 'stopPhotoShots removePhotoShot savePhotoShotStyle'),
    submit: edit(PUBLISH, '提交视频发布', OUT, S, { requestable: true }),
    submitRelease: edit(PUBLISH, '没过检查照样发布', OUT, S),
    ...all(edit(PUBLISH, '分发到多个账号', SPEND, S), 'matrixDistribute matrixRetryVariants'),
    matrixUseOriginal: edit(PUBLISH, '改用原片发布', S),
    ...all(edit(PUBLISH, 'AI 做外语版视频', SPEND, S), 'localizeCreate localizeRetry'),
  },

  /* ---------------- GMV MAX：结果里几乎都有保本线、毛利 */
  'plugin:tiktokGmvMax:': {
    // 广告授权、通知
    ...all(OWNER, 'connect disconnect reconnect saveNotificationConfig'),
    ...all(view(ADS, SP), `getDashboard getAlerts getCampaignWorkspace getCampaignPage getCreativePage getProductPage getProductCostPage getProductCost
      getListEntryPage getActionPage getOutcomePage getAuditPage getV2Workspace getLiveBoard getSopWorkspace getCoachWorkspace getCoachRun getCommandCenter getReport`),
    getProductSpecs: view(ADS, S),
    getSyncJob: view(ADS),
    exportSupplementalMetricsTemplate: view(ADS),
    ...all(edit(ADS, '同步投放数据', S), 'sync syncAccounts syncCampaigns syncCatalogs runSyncJob syncRealtime'),
    ...all(edit(ADS, '', SP), 'analyzeGrowth backtest'),
    ...all(edit(ADS, 'AI 分析投放', SPEND, SP), 'refreshCoachDecision'),
    // 开了自动执行的计划，重新评估时会直接改
    ...all(edit(ADS, '重新评估投放', EDIT_ADS, SP), 'evaluate runSopAutomation'),
    ...all(edit(ADS, '改投放打法', EDIT_ADS, SP), 'startSop completeSopTask createSopInterventionDraft recordExternalSopIntervention verifyExternalSopIntervention'),
    updateSop,
    selectEvidenceAttachment: edit(ADS, ''),
    retryWinnerDraft: edit(ADS, '爆款素材建复刻草稿', S),
    ...all(edit(ADS, '补投放数据', SP), 'saveSupplementalMetrics importSupplementalMetrics'),
    recordV2Change: edit(ADS, '记录投放改动', SP),
    undoV2Change: edit(ADS, '记录投放改动', S),
    saveV2Settings: edit(ADS, '改投放判断标准', can('editAds', 'seeProfit'), SP),
    // 页面整份提交，里面有自动执行的开关：runScoped 会去掉，保持店主现在的设置
    ...all(edit(ADS, '改投放规则', EDIT_ADS, SP), 'savePolicy saveRuleGroup removeRuleGroup bindRuleGroup unbindRuleGroup saveListEntry removeListEntry'),
    ...all(edit(ADS, '批准投放建议', EDIT_ADS, SP), 'approve approveBatch approvePortfolio'),
    ...all(edit(ADS, '拒绝投放建议', EDIT_ADS, SP), 'reject rejectPortfolio'),
    pushCreativeChanges: edit(ADS, '增减投放素材', EDIT_ADS, SP),
    ...all(edit(ADS, '改预算、出价或状态', EDIT_ADS, SP), 'applyManualChange applyManualChanges'),
    rollback: edit(ADS, '撤回投放改动', EDIT_ADS, SP),
    setEmergencyStop: edit(ADS, '投放急停或解除', EDIT_ADS, S),
    ...all(edit(list('ads products'), '改商品成本', SEE_PROFIT, SP), 'saveStoreCost saveProductCost removeProductCost importProductCosts'),
    exportProductCosts: { ...view(ADS, EXPORT, SP), log: '导出成本表' },
  },

  /* ---------------- 达人 */
  'plugin:tiktokCreatorHub:': {
    // 店铺登录、已登录的后台窗口、自动审样品 / 自动催 / 自动回复
    ...all(OWNER, `importCookies verifyShop renameShop removeShop openBackend openCreatorBackend outreachOpenVerify outreachOpenChat
      saveSamplesRules saveSamplesNudge saveInboxAutoSettings sparkApply saveSparkAuto`),
    listShops: view(SHOP_PICKERS, S),
    cnyRates: view(ANY, S),
    ...all(view(CREATORS, S), 'getSettings getAutoSync outreachSettings listTemplates'),
    ...all(view(CREATORS), 'orderIndexProgress competitorCreators importFileText ownAccounts'),
    ...all(view(CREATORS, S), `poolRows poolRowsText poolSummary getSyncProgress listSyncJobs marketPickProgress marketPickResult importProgress platformQuota
      listContacts listPool outreachPlan outreachToday outreachList outreachDetail outreachMarks outreachProducts outreachConversations
      groupsSummary groupsList groupsPreview fillPlan marketMeta inboxList inboxThread inboxAutoSettings inboxSummary levelRules`),
    ...all(view(CREATORS, SP), `listVideos listVideosText listLists listOrders ordersPage listCrm getOverview listSamples listCosts sampleCosts getFulfillment listMyCreators listMyCreatorsText getCreatorDetail
      outreachFunnel outreachProductFacts creatorPicks repeatCandidates samplesReview samplesRules samplesRulesPreview samplesShip samplesEffect creatorMoney creatorMoneyRows creatorMoneyMap
      ledgerList ledgerListPacked ledgerDetail previewLevelRules sparkList`),
    ...all(edit(CREATORS, '同步达人数据', SP), 'syncSamples syncShop'),
    ...all(edit(CREATORS, '同步达人数据', S), 'groupsSync samplesRefresh'),
    ...all(edit(CREATORS, '', S), 'discoverCreators marketBrowse marketWarm marketPickStart marketPickStop importStart importStop inboxRefresh'),
    fetchContacts: edit(CREATORS, '查达人联系方式', S),
    // 下面标了 S 的设置、模板是全部店共用的，只看部分店铺的不能改
    saveSettings: edit(CREATORS, '改达人统计口径', S),
    saveAutoSync: OWNER,
    ...all(edit(CREATORS, '改达人资料', S), 'saveToLibrary saveProfile setPoolStar saveContact logContact setRepeat setLevel setOwnAccount'),
    removePool: edit(CREATORS, '从达人库移除', S),
    ...all(edit(CREATORS, '改达人名单', S), 'createList renameList removeList setListMembers saveFilterList'),
    saveLevelRules: edit(CREATORS, '改达人分级规则', S),
    ...all(edit(CREATORS, '改私信模板', S), 'saveTemplate removeTemplate'),
    updateSample: edit(CREATORS, '改样品记录', SP),
    ...all(edit(CREATORS, '改样品成本', SEE_PROFIT, SP), 'saveCost removeCost'),
    exportCreators: { ...view(CREATORS, EXPORT), log: '导出达人表' },
    // 真的会发到平台上
    outreachCreate: edit(CREATORS, '发达人邀约或私信', CONTACT, S),
    repeatStart: edit(CREATORS, '给老达人发新品', CONTACT, S),
    ...all(edit(CREATORS, '继续发达人消息', CONTACT, S), 'outreachResume outreachRetry outreachVerified outreachFollow'),
    ...all(edit(CREATORS, '停止发达人消息', CONTACT, S), 'outreachPause outreachStop outreachRemove'),
    outreachSaveSettings: edit(CREATORS, '改达人发送速度', CONTACT, S),
    ...all(edit(CREATORS, '改达人邀约组', CONTACT, S), 'groupsStart fillStart'),
    samplesStart: edit(CREATORS, '批样品申请', CONTACT, SP),
    samplesNudge: edit(CREATORS, '催达人发视频', CONTACT, SP),
    inboxSend: edit(CREATORS, '回复达人私信', CONTACT, S),
    ...all(edit(CREATORS, '', SPEND, S), 'inboxSuggest inboxTranslate outreachRewrite outreachChinese'),
    ...all(edit(CREATORS, '整理达人私信', S), 'inboxSetCategory inboxArchive'),
    ...all(edit(CREATORS, '改视频授权码', S), 'sparkRequested sparkSetCode'),
  },

  /* ---------------- 经营数据、店铺、库存 */
  'plugin:sellerInventory:': {
    // 店铺后台窗口、早报定时
    ...all(OWNER, 'openSellerCenter saveReportSettings'),
    listShops: view(SHOP_PICKERS, S),
    getReportSettings: view(BUSINESS),
    ...all(view(BUSINESS, S), 'dataVersion getSettings getProgress listMappings'),
    ...all(view(BUSINESS, SP), 'getDashboard getShopsOverview getShopReport getAfterSales getProductCards listReports getRealProfit getAdLink listMoves'),
    generateReport: edit(BUSINESS, '生成经营早报', SP),
    sync: edit(BUSINESS, '同步店铺数据', S),
    saveMissingCost: edit(BUSINESS, '补商品成本', SEE_PROFIT, SP),
    setAdLink: edit(BUSINESS, '改店铺对应的广告户', SEE_PROFIT, SP),
    ...all(edit(BUSINESS, '改库存对应的款号', S), 'setMapping applySuggestions'),
    saveSkuSettings: edit(BUSINESS, '改库存和成本设置', SEE_PROFIT, SP),
    addMove: edit(BUSINESS, '改库存数量', SP),
    removeMove: edit(BUSINESS, '删除库存记录', SP),
    saveSettings: edit(BUSINESS, '改备货设置', S),
  },
  'plugin:liveAccounts:': {
    ...all(OWNER, 'importCookies verify rename remove openBackend'),
    ...all(view(BUSINESS, S), 'list getProgress overview'),
    sync: edit(BUSINESS, '同步直播数据', S),
  },

  /* ---------------- 内容中心、AI 店长、审核收件箱 */
  'contentHub:': {
    // 自动运行的总开关和设置、刹车解除、飞书推送、AI 单价
    ...all(OWNER, `getAutomationSettings saveAutomationSettings testFeishuPush pushLatestBrief autopilotSaveSettings aiManagerSaveSettings aiManagerGrowthSave
      aiManagerResumeTool aiManagerReleasePost aiManagerSpendPrice aiManagerSpendRate aiManagerSpendFill aiManagerSpendCheck`),
    // AI 店长：看
    ...all(approve(''), `aiManagerState aiManagerStockPanel aiManagerGrowth aiManagerSupply aiManagerSpend aiManagerSpendLedger autopilotToday listReviews`),
    ...all({ switches: ['approve'] }, 'aiManagerPendingCount reviewCounts'),
    // AI 店长：做
    ...all({ ...approve('让 AI 店长看店', ...EVERY_CARD), ownerPoints: true }, 'aiManagerRun autopilotGenerate'),
    ...all({ ...approve('批准 AI 店长建议', ...EVERY_CARD), ownerPoints: true }, 'aiManagerApprove autopilotApprove'),
    aiManagerApproveAll: { ...approve('批准全部 AI 店长建议', ...EVERY_CARD), ownerPoints: true },
    ...all(approve('不要 AI 店长建议'), 'aiManagerSkip autopilotSkip'),
    aiManagerUndo: approve('撤销 AI 店长做的事', 'editAds'),
    aiManagerCreatorSample: approve('审样品申请', 'contactCreators'),
    aiManagerCreatorReply: approve('回复达人私信', 'contactCreators'),
    aiManagerCancelPost: approve('撤下自动发布的视频', 'publishOut'),
    ...all(approve('处理 AI 店长提醒'), 'aiManagerDismissTip aiManagerAcknowledgeAlert aiManagerClearChat'),
    aiManagerStockJudge: approve('挑备好的图'),
    aiManagerStockRestart: { ...approve('重新备图', 'spendPoints'), ownerPoints: true },
    // 下面标了 OWNER_POINTS 的：内容中心的花费整块算店主（见 teamMember.ts）
    aiManagerReview: { ...approve('AI 店长复盘', 'spendPoints'), ...OWNER_POINTS },
    aiManagerAsk: { ...approve('问 AI 店长', 'spendPoints'), ...OWNER_POINTS },
    aiManagerSpendExport: approve('导出花费账本', 'exportDelete'),
    // 审核收件箱
    decideReview,
    reopenReview: approve('重新审核成片'),
    // 内容和品牌
    ...all(view(CREATE), 'listContent recentProjects lineageFor'),
    ...all(view(list('research create products')), 'getBrandMemory getProductMemory'),
    ...all(edit(MAKING, '改品牌资料'), 'saveBrand removeFeedback'),
    saveProductMemory: edit(list('research create products'), '改商品记忆'),
    importProductFromLink: edit(STYLES, '从链接导入款式', SPEND, OWNER_POINTS),
    // 款式和投放成绩
    productOverview: view(list('research products ads business'), SP),
    linkProductChannels: edit(STYLES, '关联店铺商品', S),
    ...all(edit(list('create ads'), '关联投放素材', SP), 'linkContentPerformance unlinkContentPerformance'),
    creativeGenes: view(list('create ads'), S),
    analyzeCreativeGenes: edit(list('create ads'), 'AI 分析爆款基因', SPEND, S, OWNER_POINTS),
    downloadCreativeVideo: edit(list('create ads'), '下载投放视频', S),
    // 竞品雷达：抖音、小红书的数据按次收点数
    radarState: view(RESEARCH),
    ...all(edit(RESEARCH, '改竞品雷达'), 'radarRemove radarDismiss'),
    radarAdd: edit(RESEARCH, '盯竞品账号', SPEND, OWNER_POINTS),
    ...all(edit(RESEARCH, '刷新竞品雷达', SPEND, OWNER_POINTS), 'radarRefresh'),
    ...all(edit(RESEARCH, '搜索爆款视频', SPEND, OWNER_POINTS), 'radarSearch radarTopics'),
    radarDownload: edit(RESEARCH, '下载竞品视频'),
    // 经营数据
    healthCheck: view(BUSINESS, S),
    ...all(view(BUSINESS, SP), 'overview insights latestBriefs listBriefs'),
    generateBrief: edit(BUSINESS, '生成经营简报', SPEND, SP, OWNER_POINTS),
  },
}

/** 查表；没登记返回 null */
function find(channel: string, args: unknown[]): TeamRule | null {
  const cut = channel.lastIndexOf(':') + 1
  const table = RULES[channel.slice(0, cut)]
  const name = channel.slice(cut)
  if (!table || !Object.hasOwn(RULES, channel.slice(0, cut)) || !Object.hasOwn(table, name)) return null
  const rule = table[name]!
  return typeof rule === 'function' ? rule(Array.isArray(args) ? args : []) : rule
}

/** 登记过的全部通道（测试用来对照源码：漏登记、写错名字都能发现） */
export const ruledChannels = () => Object.entries(RULES).flatMap(([prefix, table]) => Object.keys(table).map((name) => `${prefix}${name}`))

/** 电脑端 IPC 通道（成员登录电脑端时用）；没登记返回 null */
export function ipcRule(channel: string, args: unknown[] = []): TeamRule | null {
  return find(String(channel), args)
}
/** 电脑代办 / 服务器引擎的一次调用要什么权限；没登记返回 null */
export function relayRule(ns: string, method: string, args: unknown[] = []): TeamRule | null {
  if (!Object.hasOwn(RELAY_MODULES, ns) || !relayAllows(ns, method)) return null
  return find(relayChannel(ns as RelayNamespace, method), args)
}

/** 电脑端通道对应的代办方法；不能代办的返回 null。店铺过滤、去利润按代办方法登记，电脑端用同一份 */
export function relayKeyOfChannel(channel: string): { ns: RelayNamespace; method: string } | null {
  const cut = String(channel).lastIndexOf(':') + 1
  const method = String(channel).slice(cut)
  const prefix = String(channel).slice(0, cut)
  const ns = (Object.keys(RELAY_MODULES) as RelayNamespace[]).find((name) => RELAY_MODULES[name].channel === prefix && relayAllows(name, method))
  return ns && method ? { ns, method } : null
}

/* ------------------------------------------------------------------ 同步集合：读、写分开 */

type SyncRule = { read: TeamRule; write: TeamRule }
const sync = (read: TeamRule, write: TeamRule): SyncRule => ({ read, write })
const NOT_FOR_MEMBERS = sync(OWNER, OWNER)
/** 生成进度这类一直在写的，不进操作记录 */
const PROGRESS = edit(CREATE, '')

const COLLECTIONS: Record<string, SyncRule> = {
  // 选品、款式
  products: sync(view(list('research create publish products ads creators')), edit(STYLES, '改款式库')),
  'product-memory': sync(view(list('research create products')), edit(list('research create products'), '改商品记忆')),
  'product-analysis-prompts': sync(view(list('research create products')), edit(STYLES, '改款式分析提示词')),
  'research-tasks': sync(view(RESEARCH), edit(RESEARCH, '')),
  'research-results': sync(view(RESEARCH), edit(RESEARCH, '')),
  'pr-schemes': sync(view(RESEARCH), edit(RESEARCH, '改选品方案')),
  'pr-tasks': sync(view(RESEARCH), edit(RESEARCH, '')),
  'pr-results': sync(view(RESEARCH), edit(RESEARCH, '')),
  'pr-requests': sync(view(RESEARCH), edit(RESEARCH, '让电脑采集选品')),
  'pr-status': sync(view(RESEARCH), OWNER),
  'competitor-radar': sync(view(RESEARCH), edit(RESEARCH, '改竞品雷达')),
  'sourcing-profiles': sync(view(RESEARCH), edit(RESEARCH, '改爆款画像')),

  // 素材和出片
  models: sync(view(CREATE), edit(CREATE, '改模特库')),
  assets: sync(view(list('create publish products')), edit(CREATE, '改素材库')),
  'asset-folders': sync(view(list('create publish products')), edit(CREATE, '整理素材')),
  generations: sync(view(list('create publish')), PROGRESS),
  'video-tool-runs': sync(view(CREATE), PROGRESS),
  'live-photo-items': sync(view(CREATE), PROGRESS),
  'image-materials': sync(view(CREATE), PROGRESS),
  'image-material-batches': sync(view(CREATE), PROGRESS),
  'image-material-prompts': sync(view(CREATE), edit(CREATE, '改拆图换景提示词')),
  'replace-batches': sync(view(CREATE), PROGRESS),
  'replace-prompts': sync(view(CREATE), edit(CREATE, '改商品替换提示词')),
  'clone-projects': sync(view(CREATE), PROGRESS),
  'clone-workspaces': sync(view(CREATE), PROGRESS),
  'clone-groups': sync(view(CREATE), edit(CREATE, '改复刻分组')),
  templates: sync(view(CREATE), edit(CREATE, '改剪辑模板')),
  'watermark-templates': sync(view(MAKING), edit(MAKING, '改水印模板')),
  'mix-pools': sync(view(CREATE), OWNER),
  'mix-formulas': sync(view(CREATE), edit(CREATE, '改混剪公式')),
  'mix-pool-edits': sync(view(CREATE), edit(CREATE, '改混剪素材')),
  // 下面三个写进去，店主电脑就会照着做，花的点数只能算店主
  'mix-pool-imports': sync(view(CREATE), edit(CREATE, '导入混剪素材', SPEND, OWNER_POINTS)),
  'mix-orders': sync(view(CREATE), edit(CREATE, '批量混剪', SPEND, OWNER_POINTS)),
  'creative-requests': sync(view(CREATE), edit(CREATE, 'tk创意室出视频', SPEND, OWNER_POINTS)),
  // 店主和 AI 制片人的对话，什么都可能聊到
  'producer-chats': NOT_FOR_MEMBERS,

  // 商品和发布
  brand: sync(view(list('research create products')), edit(MAKING, '改品牌资料')),
  listings: sync(view(MAKING), edit(MAKING, '改上架文案')),
  'publish-records': sync(view(PUBLISH), edit(PUBLISH, '记录视频发布')),
  // 这几样由店主电脑写；成员改商品走电脑代办
  'brand-templates': sync(view(MAKING, S), OWNER),
  'listing-drafts': sync(view(PRODUCTS, SP), OWNER),
  'store-identity': sync(view(PRODUCTS, S), OWNER),
  'store-edits': sync(view(PRODUCTS, S), OWNER),

  // 经营和投放
  briefs: sync(view(BUSINESS, SP), edit(BUSINESS, '生成经营简报', SP)),
  'business-digest': sync(view(BUSINESS, SP), OWNER),
  'gmv-digest': sync(view(ADS, S), OWNER),
  'gmv-decisions': sync(view(ADS, S), edit(ADS, '处理投放建议', EDIT_ADS, S)),

  // AI 店长。摘要里可能带飞书机器人的地址和密钥，云端没去掉以前不给成员读
  'ai-manager-digest': NOT_FOR_MEMBERS,
  'ai-manager-alarm': NOT_FOR_MEMBERS,
  // 写进去等于下命令：按命令的种类定，见 DECISIONS
  'ai-manager-decisions': sync(approve(''), OWNER),

  'desktop-status': sync(SELF, OWNER),
  'desktop-duty': NOT_FOR_MEMBERS,
}

/** 电脑不在线时排队的店长命令 → 和在线时同一个操作用同一条规则 */
const DECISIONS: Record<string, string> = {
  approve: 'aiManagerApprove', approveAll: 'aiManagerApproveAll', skip: 'aiManagerSkip', acknowledgeAlert: 'aiManagerAcknowledgeAlert', dismissTip: 'aiManagerDismissTip',
  undo: 'aiManagerUndo', creatorSample: 'aiManagerCreatorSample', creatorReply: 'aiManagerCreatorReply', run: 'aiManagerRun', saveSettings: 'aiManagerSaveSettings', resumeTool: 'aiManagerResumeTool',
}
/** 删这些记录 = 删素材或成片 */
const WORKS = new Set(['assets', 'asset-folders', 'models', 'generations', 'video-tool-runs', 'live-photo-items', 'image-materials', 'image-material-batches', 'replace-batches', 'clone-projects', 'clone-workspaces'])

export const ruledCollections = () => Object.keys(COLLECTIONS)

/** 要写的那条记录；写同步时带上才能分清是删除还是修改、是哪种店长命令 */
export type TeamSyncChange = { deleted?: boolean; data?: unknown }

/** 同步集合：读、写分开；没登记返回 null */
export function syncRule(collection: string, change?: TeamSyncChange): { read: TeamRule | null; write: TeamRule | null } {
  if (!Object.hasOwn(COLLECTIONS, collection)) return { read: null, write: null }
  const { read, write } = COLLECTIONS[collection]!
  if (!change) return { read, write }
  if (collection === 'ai-manager-decisions') {
    const kind = String(object(change.data).kind)
    return { read, write: !change.deleted && Object.hasOwn(DECISIONS, kind) ? find(`contentHub:${DECISIONS[kind]}`, []) : OWNER }
  }
  if (change.deleted && WORKS.has(collection)) return { read, write: edit(write.features ?? CREATE, '删除素材或成片', EXPORT) }
  return { read, write }
}

/* ------------------------------------------------------------------ 检查 */

const limited = (access: TeamAccess, rule: TeamRule, key: string): TeamCheck => {
  if (rule.shopData && access.shops && !SHOP_SCOPED.has(key)) return { ok: false, reason: '这个功能还不能只看部分店铺，请找店主' }
  if (rule.profitData && !access.switches.includes('seeProfit') && !PROFIT_STRIPPED.has(key)) return { ok: false, reason: '需要店主开通「看成本和利润」', missing: 'seeProfit' }
  return { ok: true }
}

export function checkRelay(access: TeamAccess | null, ns: string, method: string, args: unknown[] = []): TeamCheck {
  if (!access) return { ok: true }
  const rule = relayRule(ns, method, args)
  const first = checkTeamRule(access, rule)
  return first.ok ? limited(access, rule!, `${ns}.${method}`) : first
}
/** 要店主电脑过滤参数或结果的调用：电脑端版本太旧（不会过滤）时云端要拒绝 */
export function needsScopedDesktop(access: TeamAccess | null, ns: string, method: string, args: unknown[] = []) {
  const rule = access && relayRule(ns, method, args)
  return Boolean(access && rule && (MEMBER_TRIMMED.has(`${ns}.${method}`) || (rule.shopData && access.shops) || (rule.profitData && !access.switches.includes('seeProfit'))))
}
/** 写的时候把那条记录也传进来：AI 店长的命令不传一律拒绝，删素材成片不传就分不出来 */
export function checkSync(access: TeamAccess | null, collection: string, mode: 'read' | 'write', change?: TeamSyncChange): TeamCheck {
  if (!access) return { ok: true }
  const rule = syncRule(collection, change)[mode]
  const first = checkTeamRule(access, rule)
  return first.ok ? limited(access, rule!, `sync:${collection}`) : first
}
export function checkIpc(access: TeamAccess | null, channel: string, args: unknown[] = []): TeamCheck {
  if (!access) return { ok: true }
  const rule = ipcRule(channel, args)
  const first = checkTeamRule(access, rule)
  if (!first.ok) return first
  const relay = relayKeyOfChannel(channel)
  return limited(access, rule!, relay ? `${relay.ns}.${relay.method}` : `ipc:${channel}`)
}
