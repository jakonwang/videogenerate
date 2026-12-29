import './lib/ipcGuardBootstrap'
import { app, BrowserWindow, ipcMain, dialog, protocol, Menu, Tray, nativeImage, powerMonitor, screen, crashReporter, webContents } from 'electron'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { freemem } from 'node:os'
import { basename, join } from 'node:path'
import { createReadStream, existsSync } from 'node:fs'
import { appendFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { ensureAppDirs, getAppPaths } from './lib/paths'
import { getRecentSlowIpc } from './lib/ipcTiming'
import sharp from 'sharp'
import { mediaStats } from './modules/ffmpeg/pool'
import { canThumbnail, getThumbnail, normalizeThumbnailWidth } from './lib/mediaThumbnails'
import { backgroundRecordStore } from './lib/backgroundRecordStore'
import { gmvMaxWorkerClient } from './modules/tiktok-gmv-max/workerClient'
import { analyzeVideoFolderAndSuggestTemplate } from './modules/style/analyzeVideos'
import { normalizeAppLocale, type AppLocale } from '../shared/locale'
import { defaultOpenDialogTitle } from './lib/dialogDefaults'
import { registerUpdaterIpc, setupAutoUpdater } from './lib/updater'
import { getCloudApiBase, getCloudSyncSession, initCloudLicense, isSpendUrl, maskManagedCredentialsForRenderer, overlayManagedCredentials, registerCloudLicenseIpc, registerManagedCredentialsBridge, teamRemote } from './lib/cloudLicense'
import { installTeamSpendGuard, teamGate, whenAutomationAllowed } from './lib/teamGate'
import { memberEvent } from './lib/teamIpc'
import { installTeamMemberHeader } from './lib/teamMember'
import { collectVideoFilesFromDropRoots } from './lib/collectVideoFiles'
import { registerMediaAssetsIpc } from './ipc/registerMediaAssetsIpc'
import { stopPreviewHttpServer } from './lib/previewHttpServer'
import { ensureWebApiServer, getWebApiServerPort, stopWebApiServer } from './lib/webApiServer'
import { cloneRepo } from './modules/clone/repo'
import { cloneService } from './modules/clone/service'
import { livePhotoService } from './modules/live-photo/service'
import { productsRepo } from './modules/products/repo'
import { templatesRepo } from './modules/templates/repo'
import { webPlatformRepo } from './modules/web-platform/repo'
import { configureWindowsStorageRoot, cleanupLegacyWindowsStorage, migrateLegacyWindowsUserData } from './lib/windowsStorage'
import { registerAppShellMediaIpc } from './ipc/registerAppShellMediaIpc'
import { registerLiveSlicerIpc } from './ipc/registerLiveSlicerIpc'
import { registerProductsIpc } from './ipc/registerProductsIpc'
import { registerCloneIpc } from './ipc/registerCloneIpc'
import { registerClonePromptTemplatesIpc } from './ipc/registerClonePromptTemplatesIpc'
import { registerLivePhotoIpc } from './ipc/registerLivePhotoIpc'
import { registerStyleReferenceIpc } from './ipc/registerStyleReferenceIpc'
import { registerProductImageMaterialsIpc } from './ipc/registerProductImageMaterialsIpc'
import { registerTiktokCreativeStudioIpc } from './ipc/registerTiktokCreativeStudioIpc'
import { registerMuseCreativeStudioIpc } from './ipc/registerMuseCreativeStudioIpc'
import { registerTiktokListingIpc } from './ipc/registerTiktokListingIpc'
import { registerTemplatesTasksIpc } from './ipc/registerTemplatesTasksIpc'
import { registerVideoParserDownloadIpc } from './ipc/registerVideoParserDownloadIpc'
import { registerAgentOsIpc } from './ipc/registerAgentOsIpc'
import { registerContentHubIpc } from './ipc/registerContentHubIpc'
import { registerVideoWatermarkIpc } from './ipc/registerVideoWatermarkIpc'
import { registerStorageManagementIpc } from './ipc/registerStorageManagementIpc'
import { registerTiktokGmvMaxIpc } from './ipc/registerTiktokGmvMaxIpc'
import { registerLiveAccountsIpc } from './ipc/registerLiveAccountsIpc'
import { registerSellerInventoryIpc } from './ipc/registerSellerInventoryIpc'
import { registerTiktokCreatorHubIpc } from './ipc/registerTiktokCreatorHubIpc'
import { closeHubWorker } from './modules/tiktok-creator-hub/hubWorker'
import { closeCreatorHubDb } from './modules/tiktok-creator-hub/repo'
import { creatorOutreachService } from './modules/creator-outreach/service'
import { registerProductWatermarkIpc } from './ipc/registerProductWatermarkIpc'
import { registerAssetLibraryIpc } from './ipc/registerAssetLibraryIpc'
import { registerMixPoolIpc, registerMixStudioIpc } from './ipc/registerMixPoolIpc'
import { registerProductReplacementIpc } from './ipc/registerProductReplacementIpc'
import { registerSceneSwapIpc } from './ipc/registerSceneSwapIpc'
import { registerViralShootIpc } from './ipc/registerViralShootIpc'
import { registerStoryVideoIpc } from './ipc/registerStoryVideoIpc'
import { registerProductLaunchIpc } from './ipc/registerProductLaunchIpc'
import { registerListingDraftsIpc } from './ipc/registerListingDraftsIpc'
import { registerHiddenPagesIpc } from './ipc/registerHiddenPagesIpc'
import { registerStoreEditsIpc } from './ipc/registerStoreEditsIpc'
import { registerImageResultsIpc } from './ipc/registerImageResultsIpc'
import { registerStoreProductsIpc } from './ipc/registerStoreProductsIpc'
import { registerBrandTemplatesIpc } from './ipc/registerBrandTemplatesIpc'
import { registerProductResearchIpc } from './ipc/registerProductResearchIpc'
import { registerSourcingPickIpc } from './ipc/registerSourcingPickIpc'
import { registerShopBattleIpc } from './ipc/registerShopBattleIpc'
import { registerCloudSyncIpc } from './ipc/registerCloudSyncIpc'
import { startCloudSync, stopCloudSync } from './modules/cloud-sync/service'
import { recordAllIpcHandlers, recordIpcHandlers, registerRelayHandler, setRelayClientSource, startRelayWorker, stopRelayWorker } from './modules/cloud-sync/relayWorker'
import { registerProductManageRelay } from './ipc/registerProductManageRelay'
import { defaultRelayMediaDeps, publishLocalMedia, type RelayMediaDeps } from './modules/cloud-sync/relayMedia'

let relayMediaDeps: Promise<RelayMediaDeps> | null = null
const getRelayMediaDeps = () => (relayMediaDeps ??= defaultRelayMediaDeps())
import { productReplacementService } from './modules/product-replacement/service'
import { agentOsService } from './modules/agent-os/service'
import { productImageMaterialsService } from './modules/product-image-materials/service'
import { productImageMaterialsRepo } from './modules/product-image-materials/repo'
import { tiktokListingRepo } from './modules/tiktok-listing/repo'
import { tiktokCreativeStudioRepo } from './modules/tiktok-creative-studio/repo'
import { tiktokCreativeStudioService } from './modules/tiktok-creative-studio/service'
import { closeTiktokOfficialBrowser } from './modules/tiktok-creative-studio/officialClient'
import { closeMuseBrowsers } from './modules/muse-creative-studio/browser'
import { museCreativeStudioService } from './modules/muse-creative-studio/service'
import { livePhotoRepo } from './modules/live-photo/repo'
import { videoParserDownloadService } from './modules/video-parser-download/service'
import { extractLegacyCapabilityPlatform, mapPlatformToStoredProvider, normalizeCapabilityProfileState } from '../shared/platformSettings'
import { pauseHeartbeat, stopAlwaysOn } from './lib/alwaysOn'
import { workerCounts } from './lib/mainWorker'
import { sampleStalls, type Stall } from './lib/stallProfile'
import { registerMovingIpc } from './ipc/registerMovingIpc'
import { focusMovingWindow, movingBoot } from './modules/moving/boot'
import { startDutyWatch } from './modules/moving/duty'
import { applyDataLocation, hasPendingMovingJob } from './modules/moving/location'
import { isForcedRestart, restartApp } from './modules/moving/restart'
import { gmvMaxScheduler } from './modules/tiktok-gmv-max/scheduler'
import { gmvMaxMcpClient } from './modules/tiktok-gmv-max/mcpClient'
import { closeGmvMaxSqlite } from './modules/tiktok-gmv-max/sqlite'
import { productResearchService } from './modules/product-research/service'

// Keep fatal startup errors available before Electron app paths are initialized.
const earlyDiagnosticPath = join(process.env.TEMP || process.cwd(), 'VideoGenerate-startup.log')
function writeEarlyDiagnostic(event: string, error: unknown) {
  try {
    const value = error instanceof Error ? `${error.stack || error.message}` : String(error)
    require('node:fs').appendFileSync(
      earlyDiagnosticPath,
      `[${new Date().toISOString()}] ${event}: ${value}\n`,
      'utf8',
    )
  } catch {
    // Diagnostics must never interfere with application startup.
  }
}

process.on('uncaughtException', (error) => writeEarlyDiagnostic('uncaughtException', error))
process.on('unhandledRejection', (reason) => writeEarlyDiagnostic('unhandledRejection', reason))

// 图片处理默认按核数开线程，十几张一起处理时峰值高很多，速度却一样
sharp.concurrency(Math.min(4, sharp.concurrency()))
sharp.cache({ memory: 20, files: 0, items: 50 })

let mainWindow: BrowserWindow | null = null
let restoreConsoleBridge: (() => void) | null = null
let appTray: Tray | null = null
let isAppQuitting = false
let pendingWindowReveal = false
let rendererRecoveryTimestamps: number[] = []
const appStartupStartedAt = performance.now()
const RENDERER_RECOVERY_WINDOW_MS = 60_000
const MAX_RENDERER_RECOVERIES = 2
const eventLoopDelay = monitorEventLoopDelay({ resolution: 20 })
let eventLoopMonitorTimer: NodeJS.Timeout | null = null
let lastEventLoopWarningAt = 0

function startEventLoopMonitoring() {
  if (eventLoopMonitorTimer) return
  startMemoryWatch()
  eventLoopDelay.enable()
  eventLoopMonitorTimer = setInterval(() => {
    const maxDelayMs = eventLoopDelay.max / 1_000_000
    const meanDelayMs = eventLoopDelay.mean / 1_000_000
    eventLoopDelay.reset()
    if (maxDelayMs < 250 || Date.now() - lastEventLoopWarningAt < 30_000) return
    lastEventLoopWarningAt = Date.now()
    const memory = process.memoryUsage()
    const details = {
      maxDelayMs: Math.round(maxDelayMs),
      meanDelayMs: Math.round(meanDelayMs),
      rssMb: Math.round(memory.rss / 1024 / 1024),
      heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
      url: mainWindow?.webContents.getURL() || '',
      recentSlowIpc: getRecentSlowIpc(),
    }
    console.warn('[performance] main event loop delayed', details)
    void persistRendererDiagnostic('main-event-loop-delay', details)
    // 卡得久的，接下来一分钟采样，记下是哪个函数占着主线程
    if (maxDelayMs >= 500) sampleStalls((stalls) => { if (stalls.length) void persistStalls(stalls) })
  }, 5_000)
  eventLoopMonitorTimer.unref()
}

function stopEventLoopMonitoring() {
  if (eventLoopMonitorTimer) clearInterval(eventLoopMonitorTimer)
  eventLoopMonitorTimer = null
  eventLoopDelay.disable()
}

function markStartupStage(stage: string, details: Record<string, unknown> = {}) {
  console.log('[startup-performance]', {
    stage,
    elapsedMs: Math.round(performance.now() - appStartupStartedAt),
    ...details,
  })
}

/** 诊断文件只留最近 200 个（以前不清理，长期开着会堆上万个） */
const MAX_DIAGNOSTIC_FILES = 200
let diagnosticWrites = 0
async function pruneDiagnostics(diagnosticsDir: string) {
  if (diagnosticWrites++ % 20 !== 0) return
  const files = (await readdir(diagnosticsDir)).filter((name) => /^renderer-\d+\.json$/.test(name))
  if (files.length <= MAX_DIAGNOSTIC_FILES) return
  const stale = files.sort((a, b) => Number(a.slice(9, -5)) - Number(b.slice(9, -5))).slice(0, files.length - MAX_DIAGNOSTIC_FILES)
  for (const name of stale) await rm(join(diagnosticsDir, name), { force: true }).catch(() => undefined)
}

/** 正在跑的 ffmpeg 一共占多少，只算自己开的；没有就不查 */
async function readFfmpegMb(pids: number[]) {
  if (!pids.length || process.platform !== 'win32') return 0
  const text = await new Promise<string>((done) => execFile('tasklist', ['/FI', 'IMAGENAME eq ffmpeg.exe', '/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 10_000 }, (_error, stdout) => done(String(stdout || ''))))
  const own = new Set(pids.map(String))
  const kb = text.split('\n').map((line) => line.split('","')).filter((cells) => own.has(cells[1] || '')).reduce((sum, cells) => sum + Number((cells[4] || '').replace(/\D/g, '')), 0)
  return Math.round(kb / 1024)
}

/** 内存都去哪了：主进程、所有自家进程、ffmpeg、隐藏网页 */
async function readMemoryUse() {
  const metrics = app.getAppMetrics()
  const mb = (kb = 0) => Math.round(kb / 1024)
  const memory = process.memoryUsage()
  const { pids, ...media } = mediaStats()
  const ffmpegMb = await readFfmpegMb(pids)
  const appMb = mb(metrics.reduce((sum, item) => sum + (item.memory.privateBytes || 0), 0))
  return {
    mainPrivateMb: mb(metrics.find((item) => item.type === 'Browser')?.memory.privateBytes),
    heapUsedMb: mb(memory.heapUsed / 1024),
    heapTotalMb: mb(memory.heapTotal / 1024),
    externalMb: mb(memory.external / 1024),
    appMb,
    media,
    ffmpegMb,
    totalMb: appMb + ffmpegMb,
    hiddenWindows: BrowserWindow.getAllWindows().filter((item) => item !== mainWindow && !item.isDestroyed() && !item.isVisible()).length,
    freeMb: mb(freemem() / 1024),
  }
}

/** 合计超过 4GB 记一条，最多十分钟一条 */
const HIGH_MEMORY_MB = 4096
let memoryTimer: NodeJS.Timeout | null = null
/** 开过的网页（含隐藏的）累计数 */
let webContentsCreated = 0
/** 推给窗口的消息不经过 IPC 检查：成员在用时按权限过滤（规则在 lib/teamIpc），店主照旧 */
app.on('web-contents-created', (_event, contents) => {
  const send = contents.send.bind(contents)
  contents.send = (channel: string, ...args: any[]) => {
    const gate = teamGate()
    const allowed = gate.kind === 'owner' ? args : memberEvent(gate.kind === 'member' ? gate.access : null, channel, args)
    if (allowed) send(channel, ...allowed)
  }
})
app.on('web-contents-created', () => { webContentsCreated += 1 })

const monthOf = () => new Date().toISOString().slice(0, 7)
async function appendDiagnostic(name: string, row: Record<string, unknown>) {
  const dir = join(getAppPaths().dataDir, 'diagnostics')
  await mkdir(dir, { recursive: true })
  await appendFile(join(dir, `${name}-${monthOf()}.jsonl`), `${JSON.stringify({ at: new Date().toISOString(), ...row })}\n`, 'utf8')
}
const persistStalls = (stalls: Stall[]) => appendDiagnostic('stalls', { stalls }).catch(() => undefined)

/** 每 10 分钟记一行内存和线程、网页的开关次数，看内存跟着谁涨 */
const MEMORY_LOG_MS = 10 * 60_000
let memoryLogTimer: NodeJS.Timeout | null = null
async function logMemory() {
  const { arrayBuffers, rss } = process.memoryUsage()
  await appendDiagnostic('memory', {
    upMin: Math.round(process.uptime() / 60),
    ...await readMemoryUse(),
    rssMb: Math.round(rss / 1024 / 1024),
    arrayBuffersMb: Math.round(arrayBuffers / 1024 / 1024),
    workers: workerCounts(),
    webContentsCreated,
    webContentsAlive: webContents.getAllWebContents().length,
    sharp: { ...sharp.counters(), cacheMb: sharp.cache().memory.current },
  })
}
let lastHighMemoryAt = 0
function startMemoryWatch() {
  memoryLogTimer ??= setInterval(() => void logMemory().catch(() => undefined), MEMORY_LOG_MS)
  memoryLogTimer.unref()
  memoryTimer ??= setInterval(() => {
    if (Date.now() - lastHighMemoryAt < 600_000) return
    void readMemoryUse().then((memory) => {
      if (memory.totalMb < HIGH_MEMORY_MB) return
      lastHighMemoryAt = Date.now()
      return persistRendererDiagnostic('high-memory')
    }).catch(() => undefined)
  }, 60_000)
  memoryTimer.unref()
}

async function persistRendererDiagnostic(event: string, details: Record<string, unknown> = {}) {
  try {
    const diagnosticsDir = join(getAppPaths().dataDir, 'diagnostics')
    await mkdir(diagnosticsDir, { recursive: true })
    const metrics = app.getAppMetrics().map((metric) => ({
      pid: metric.pid,
      type: metric.type,
      cpuPercent: metric.cpu.percentCPUUsage,
      workingSetSizeKb: metric.memory.workingSetSize,
      peakWorkingSetSizeKb: metric.memory.peakWorkingSetSize,
      privateBytesKb: metric.memory.privateBytes,
    }))
    const recordedAt = new Date().toISOString()
    const payload = JSON.stringify({ recordedAt, event, details, memory: await readMemoryUse(), metrics }, null, 2)
    await Promise.all([
      writeFile(join(diagnosticsDir, 'renderer-latest.json'), payload, 'utf8'),
      writeFile(
        join(diagnosticsDir, `renderer-${Date.now()}.json`),
        payload,
        'utf8',
      ),
    ])
    await pruneDiagnostics(diagnosticsDir)
  } catch (error) {
    console.error('[window] failed to persist renderer diagnostic', error)
  }
}

function recoverRendererAfterCrash(details: Electron.RenderProcessGoneDetails) {
  if (isAppQuitting || !mainWindow || mainWindow.isDestroyed()) return
  if (details.reason === 'clean-exit' || details.reason === 'killed') return

  const now = Date.now()
  rendererRecoveryTimestamps = rendererRecoveryTimestamps.filter(
    (timestamp) => now - timestamp < RENDERER_RECOVERY_WINDOW_MS,
  )
  if (rendererRecoveryTimestamps.length >= MAX_RENDERER_RECOVERIES) {
    console.error('[window] renderer recovery limit reached')
    return
  }

  rendererRecoveryTimestamps.push(now)
  const crashedWindow = mainWindow
  const recoveryUrl = crashedWindow.webContents.getURL()
  setTimeout(() => {
    if (isAppQuitting || mainWindow !== crashedWindow) return
    console.warn('[window] recreating renderer after crash')
    crashedWindow.destroy()
    mainWindow = null
    createWindow(recoveryUrl)
  }, 750)
}

function loadRendererContent(window: BrowserWindow, initialUrl = '') {
  if (initialUrl) return window.loadURL(initialUrl)
  const devUrl = process.env.VITE_DEV_SERVER_URL || process.env.ELECTRON_RENDERER_URL
  return devUrl
    ? window.loadURL(devUrl)
    : window.loadFile(join(getAppPaths().rendererDist, 'index.html'))
}

function createTrayIcon() {
  const candidates = [
    join(process.cwd(), 'resources', 'icon-brand-green.png'),
    join(process.cwd(), 'resources', 'icon-brand.png'),
    join(process.resourcesPath, 'icon-brand.png'),
  ]
  for (const filePath of candidates) {
    if (!existsSync(filePath)) continue
    const icon = nativeImage.createFromPath(filePath)
    if (!icon.isEmpty()) return icon.resize({ width: 16, height: 16 })
  }
  return nativeImage.createEmpty()
}

function ignoreBrokenPipeOnStdStreams() {
  const swallowBrokenPipe = (error: unknown) => {
    const code = String((error as any)?.code ?? '')
    const message = String((error as any)?.message ?? error ?? '')
    if (code === 'EPIPE' || /broken pipe/i.test(message)) return
    throw error
  }
  process.stdout?.on?.('error', swallowBrokenPipe)
  process.stderr?.on?.('error', swallowBrokenPipe)
}

configureWindowsStorageRoot()
const dataLocation = applyDataLocation()
ignoreBrokenPipeOnStdStreams()
if (process.platform === 'win32') {
  const softwareRenderingRequested = process.env.VIDEOGENERATE_SOFTWARE_RENDERING === '1'
    || process.argv.includes('--software-rendering')
  if (softwareRenderingRequested) {
    app.disableHardwareAcceleration()
    app.commandLine.appendSwitch('disable-gpu')
    app.commandLine.appendSwitch('disable-gpu-compositing')
    app.commandLine.appendSwitch('in-process-gpu')
  }
  // The packaged app runs in environments where Chromium's sandbox broker
  // cannot create a renderer process (exit code 49). Disable it on Windows so
  // the renderer can start consistently.
  app.commandLine.appendSwitch('no-sandbox')
}
// 后台网页（TikTok 卖家中心等）会尝试打开 bytedance:// 之类的外部协议，Windows 会弹「需要使用新应用以打开此链接」。
// 软件自己的外部链接走 shell:openExternal，不受影响；网页自己想拉起外部应用一律不允许，其它权限保持默认允许。
app.on('session-created', (ses) => {
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission !== 'openExternal') return callback(true)
    let from = ''
    try { from = new URL(contents.getURL()).host } catch { /* 空页面 */ }
    console.log('[app] blocked external app link', { from, scheme: String((details as { externalURL?: string }).externalURL || '').split(':')[0] })
    callback(false)
  })
})
const hasSingleInstanceLock = app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) app.quit()
const electronCacheDir = hasPendingMovingJob() ? join(getAppPaths().userData, 'moving-cache') : getAppPaths().cacheDir
app.commandLine.appendSwitch('disk-cache-dir', electronCacheDir)
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')

/** 与渲染进程语言同步，供未传 title 的系统对话框默认文案；`app.whenReady` 后再对齐系统 locale */
let mainUiLocale: AppLocale = 'zh-CN'

// 让渲染进程通过安全协议读取本地媒体（解决 file:// 播放受限问题）
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vg',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
])

function guessMimeByPath(p: string) {
  const s = p.toLowerCase()
  if (s.endsWith('.png')) return 'image/png'
  if (s.endsWith('.jpg') || s.endsWith('.jpeg')) return 'image/jpeg'
  if (s.endsWith('.webp')) return 'image/webp'
  if (s.endsWith('.gif')) return 'image/gif'
  if (s.endsWith('.bmp')) return 'image/bmp'
  if (s.endsWith('.svg')) return 'image/svg+xml'
  if (s.endsWith('.mp4')) return 'video/mp4'
  if (s.endsWith('.mov')) return 'video/quicktime'
  if (s.endsWith('.webm')) return 'video/webm'
  if (s.endsWith('.mkv')) return 'video/x-matroska'
  return 'application/octet-stream'
}

/** 成员只能看图片、视频、声音和字体；数据文件、表格不给 */
const MEDIA_FILE = /\.(png|jpe?g|webp|gif|bmp|svg|avif|mp4|mov|webm|mkv|avi|m4v|mp3|wav|m4a|aac|ogg|flac|ttf|otf|woff2?)$/i

async function wireMediaProtocol() {
  protocol.handle('vg', async (request) => {
    try {
      const u = new URL(request.url)
      if (u.hostname !== 'file') return new Response('not found', { status: 404 })
      let filePath = u.searchParams.get('path') ?? ''
      if (!filePath) return new Response('bad request', { status: 400 })
      const gate = teamGate().kind
      if (gate === 'blocked' || (gate === 'member' && !MEDIA_FILE.test(filePath))) return new Response('forbidden', { status: 403 })
      // 成员看的店铺、商品图片在店主电脑上：本机没有就取过来
      if (gate === 'member' && !(await stat(filePath).catch(() => null))) {
        const want = canThumbnail(filePath) ? normalizeThumbnailWidth(u.searchParams.get('w')) : null
        const local = await teamRemote.ownerFile(filePath, want ?? undefined).catch(() => null)
        if (!local) return new Response('not found', { status: 404 })
        filePath = local
      }
      const fileStat = await stat(filePath)
      const size = fileStat.size
      const range = request.headers.get('range')
      const mime = guessMimeByPath(filePath)

      // `&w=` asks for a downscaled, disk-cached thumbnail (see mediaThumbnails.ts).
      const thumbWidth = normalizeThumbnailWidth(u.searchParams.get('w'))
      if (thumbWidth && !range && canThumbnail(filePath)) {
        const thumbnail = await getThumbnail(filePath, thumbWidth, fileStat.mtimeMs, size)
        if (thumbnail) {
          return new Response(new Uint8Array(thumbnail), {
            status: 200,
            headers: {
              'Content-Length': String(thumbnail.length),
              'Content-Type': 'image/webp',
            },
          })
        }
      }

      if (range) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim())
        if (!match) {
          return new Response('range not satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${size}` },
          })
        }
        const requestedStart = match[1] ? Number(match[1]) : 0
        const requestedEnd = match[2] ? Number(match[2]) : size - 1
        const start = Math.max(0, Math.min(requestedStart, size - 1))
        const end = Math.max(start, Math.min(requestedEnd, size - 1))
        const chunkSize = end - start + 1
        const stream = createReadStream(filePath, { start, end })
        const webStream = Readable.toWeb(stream) as any
        return new Response(webStream, {
          status: 206,
          headers: {
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Content-Type': mime,
          },
        })
      }

      const stream = createReadStream(filePath)
      const webStream = Readable.toWeb(stream) as any
      return new Response(webStream, {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(size),
          'Content-Type': mime,
        },
      })
    } catch {
      return new Response('not found', { status: 404 })
    }
  })
}

function revealMainWindow() {
  if (!mainWindow) return
  let bounds = mainWindow.getBounds()
  if (bounds.width < 640 || bounds.height < 480) {
    const display = screen.getDisplayMatching(bounds)
    const workArea = display?.workArea
    const width = Math.min(1080, workArea?.width || 1080)
    const height = Math.min(720, workArea?.height || 720)
    mainWindow.setBounds({
      x: workArea ? workArea.x + Math.max(0, Math.floor((workArea.width - width) / 2)) : 100,
      y: workArea ? workArea.y + Math.max(0, Math.floor((workArea.height - height) / 2)) : 100,
      width,
      height,
    })
    bounds = mainWindow.getBounds()
  }
  const display = screen.getDisplayMatching(bounds)
  const workArea = display?.workArea
  const isOffScreen =
    !workArea ||
    bounds.x + bounds.width < workArea.x ||
    bounds.y + bounds.height < workArea.y ||
    bounds.x > workArea.x + workArea.width ||
    bounds.y > workArea.y + workArea.height
  if (isOffScreen) {
    mainWindow.center()
  }
  mainWindow.setSkipTaskbar(false)
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.moveTop()
  mainWindow.focus()
}

// macOS：关窗后程序留在托盘 / Dock，点 Dock 图标要能把窗口找回来
app.on('activate', () => {
  pendingWindowReveal = true
  revealMainWindow()
})

app.on('second-instance', () => {
  // The first instance may still be initializing its BrowserWindow when the
  // second launch arrives. Defer the reveal instead of dropping the request.
  if (focusMovingWindow()) return
  pendingWindowReveal = true
  revealMainWindow()
})

function hideMainWindowToTray() {
  if (!mainWindow) return
  mainWindow.hide()
  mainWindow.setSkipTaskbar(true)
}

function ensureTray() {
  if (appTray) return appTray
  const trayIcon = createTrayIcon()
  appTray = new Tray(trayIcon)
  appTray.setToolTip(app.getName())
  appTray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: '显示主窗口',
        click: () => revealMainWindow(),
      },
      {
        label: '退出',
        click: () => {
          isAppQuitting = true
          app.quit()
        },
      },
    ]),
  )
  appTray.on('double-click', () => revealMainWindow())
  appTray.on('click', () => revealMainWindow())
  return appTray
}

function setupCloneDebugConsoleBridge() {
  if (restoreConsoleBridge) return
  const originalConsoleLog = console.log.bind(console)
  console.log = (...args: unknown[]) => {
    originalConsoleLog(...args)
    try {
      const first = String(args[0] ?? '')
      if (!first.includes('[clone-debug]') && !first.includes('[vectorengine-debug]') && !first.includes('[web-platform-debug]')) {
        return
      }
      mainWindow?.webContents.send('clone:runtimeLog', {
        level: 'info',
        message: args
          .map((item) => {
            if (typeof item === 'string') return item
            try {
              return JSON.stringify(item)
            } catch {
              return String(item)
            }
          })
          .join(' '),
        time: Date.now(),
      })
    } catch {
      // ignore bridge errors
    }
  }
  restoreConsoleBridge = () => {
    console.log = originalConsoleLog
    restoreConsoleBridge = null
  }
}

function createWindow(initialUrl = '') {
  const { preload } = getAppPaths()
  ensureTray()
  const iconCandidates = [
    join(process.cwd(), 'resources', 'icon-brand-green.png'),
    join(process.cwd(), 'resources', 'icon-brand.png'),
    join(process.resourcesPath, 'icon-brand.png'),
  ]
  const windowIcon = iconCandidates
    .map((filePath) => (existsSync(filePath) ? nativeImage.createFromPath(filePath) : nativeImage.createEmpty()))
    .find((icon) => !icon.isEmpty())
  mainWindow = new BrowserWindow({
    width: 1080,
    height: 720,
    show: false,
    backgroundColor: '#070910',
    frame: false,
    titleBarStyle: 'hidden',
    ...(windowIcon && !windowIcon.isEmpty() ? { icon: windowIcon } : {}),
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  const createdWindow = mainWindow

  mainWindow.center()
  const revealFallbackTimer = setTimeout(() => {
    console.warn('[window] reveal fallback triggered')
    markStartupStage('window-reveal-fallback')
    revealMainWindow()
  }, 15000)
  mainWindow.once('ready-to-show', () => {
    markStartupStage('window-ready-to-show')
    revealMainWindow()
  })
  mainWindow.on('close', (event) => {
    if (isAppQuitting) return
    event.preventDefault()
    hideMainWindowToTray()
  })
  mainWindow.on('closed', () => {
    clearTimeout(revealFallbackTimer)
    if (mainWindow === createdWindow) mainWindow = null
  })
  mainWindow.webContents.on('did-finish-load', () => {
    clearTimeout(revealFallbackTimer)
    markStartupStage('renderer-loaded')
    revealMainWindow()
  })
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    clearTimeout(revealFallbackTimer)
    console.error('[window] failed to load renderer', {
      errorCode,
      errorDescription,
      validatedURL,
    })
    revealMainWindow()
  })
  mainWindow.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    console.log('[renderer-console]', { level, message, line, sourceId })
  })
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    clearTimeout(revealFallbackTimer)
    console.error('[window] render-process-gone', details)
    void persistRendererDiagnostic('render-process-gone', { ...details })
    revealMainWindow()
    recoverRendererAfterCrash(details)
  })
  mainWindow.webContents.on('unresponsive', () => {
    clearTimeout(revealFallbackTimer)
    console.error('[window] renderer unresponsive')
    void persistRendererDiagnostic('renderer-unresponsive')
    revealMainWindow()
  })
  mainWindow.webContents.on('responsive', () => {
    console.info('[window] renderer responsive')
  })

  void loadRendererContent(mainWindow, initialUrl)
  markStartupStage('window-created')
  if (pendingWindowReveal) {
    pendingWindowReveal = false
    revealMainWindow()
  }
}


function wireIpc() {
  setupCloneDebugConsoleBridge()

  // 电脑代办：记下所有 IPC 处理函数（网页能调用哪些由 RELAY_MODULES 决定）
  recordAllIpcHandlers(ipcMain)
  registerRelayHandler('relayMedia:publish', async (_event, input) => publishLocalMedia(await getRelayMediaDeps(), input as { path?: string; width?: number }))
  registerProductManageRelay()
  ipcMain.handle('app:getPaths', async () => getAppPaths())
  ipcMain.handle('app:getWebApiInfo', async () => ({
    port: getWebApiServerPort(),
    baseUrl: getWebApiServerPort() ? `http://127.0.0.1:${getWebApiServerPort()}` : '',
  }))

  ipcMain.handle('app:setUiLocale', async (_e, locale: string) => {
    mainUiLocale = normalizeAppLocale(locale)
    return { ok: true, locale: mainUiLocale }
  })
  ipcMain.handle('app:getUiLocale', async () => mainUiLocale)

  ipcMain.handle('window:minimize', async () => {
    mainWindow?.minimize()
    return { ok: true }
  })
  ipcMain.handle('window:maximizeToggle', async () => {
    if (!mainWindow) return { ok: false }
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return { ok: true, maximized: mainWindow.isMaximized() }
  })
  ipcMain.handle('window:close', async () => {
    mainWindow?.close()
    return { ok: true }
  })
  ipcMain.handle('window:isMaximized', async () => {
    return { maximized: Boolean(mainWindow?.isMaximized()) }
  })

  ipcMain.handle(
    'fs:pickFiles',
    async (_e, opts: { title?: string; filters?: Electron.FileFilter[]; multiple?: boolean }) => {
      const res = await dialog.showOpenDialog({
        title: opts?.title ?? defaultOpenDialogTitle(mainUiLocale, 'pickFiles'),
        properties: opts?.multiple === false ? ['openFile'] : ['openFile', 'multiSelections'],
        filters: opts?.filters,
      })
      if (res.canceled) return []
      return res.filePaths
    },
  )

  ipcMain.handle('fs:pickDir', async (_e, opts: { title?: string }) => {
    const res = await dialog.showOpenDialog({
      title: opts?.title ?? defaultOpenDialogTitle(mainUiLocale, 'pickDir'),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (res.canceled) return null
    return res.filePaths[0] ?? null
  })

  ipcMain.handle('fs:pathExists', async (_e, input: { path: string }) => {
    const targetPath = String(input?.path || '').trim()
    if (!targetPath) return false
    return existsSync(targetPath)
  })

  ipcMain.handle('fs:describeFiles', async (_e, paths: string[]) => {
    const uniquePaths = Array.from(new Set((Array.isArray(paths) ? paths : []).map((item) => String(item || '').trim()).filter(Boolean)))
    return await Promise.all(uniquePaths.map(async (targetPath) => {
      try {
        const details = await stat(targetPath)
        return {
          path: targetPath,
          exists: true,
          isFile: details.isFile(),
          size: details.size,
          modifiedAt: details.mtimeMs,
        }
      } catch {
        return { path: targetPath, exists: false, isFile: false, size: 0, modifiedAt: 0 }
      }
    }))
  })

  ipcMain.handle('fs:stageAttachment', async (_e, input: { name?: string; base64?: string }) => {
    const encoded = String(input?.base64 || '').trim()
    const maxBytes = 64 * 1024 * 1024
    if (!encoded || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error('The attachment data is invalid.')
    if (encoded.length > Math.ceil(maxBytes / 3) * 4) throw new Error('The attachment exceeds the 64 MB clipboard limit.')
    const buffer = Buffer.from(encoded, 'base64')
    if (!buffer.length) throw new Error('The attachment is empty.')
    if (buffer.length > maxBytes) throw new Error('The attachment exceeds the 64 MB clipboard limit.')
    const requestedName = basename(String(input?.name || 'attachment.bin'))
    const safeName = requestedName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 160) || 'attachment.bin'
    const targetDir = join(getAppPaths().dataDir, 'attachments', 'inbox')
    await mkdir(targetDir, { recursive: true })
    const targetPath = join(targetDir, `${Date.now()}-${randomUUID()}-${safeName}`)
    await writeFile(targetPath, buffer)
    return { path: targetPath, name: safeName, size: buffer.length }
  })

  ipcMain.handle('fs:collectVideoFilesFromDrop', async (_e, roots: string[]) => {
    return await collectVideoFilesFromDropRoots(Array.isArray(roots) ? roots.map((x) => String(x)) : [])
  })

  ipcMain.handle('fs:readFileAsBase64', async (_e, input: { path: string }) => {
    const targetPath = String(input?.path || '').trim()
    if (!targetPath) throw new Error('文件路径不能为空')
    const buffer = await readFile(targetPath)
    return buffer.toString('base64')
  })

  registerMediaAssetsIpc(ipcMain)

  ipcMain.handle('style:analyzeVideos', async (_e, payload: { dir?: string }) => {
    return await analyzeVideoFolderAndSuggestTemplate({
      dir: String(payload?.dir ?? '').trim(),
    })
  })

  registerCloneIpc(recordIpcHandlers(ipcMain))
  // Also served to the web 设置 → 模型与 AI through the live relay (managed keys stay masked).
  recordIpcHandlers(ipcMain).handle('clone:getModelCredentials', async () => {
    // 后台统一下发密钥时，渲染进程只能看到掩码
    return maskManagedCredentialsForRenderer(await cloneService.getModelCredentials())
  })
  const saveModelCredentialsPayload = async (
      payload: {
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
        chatProviderPrimary?: 'apifox_hub' | 'grsai'
        videoProviderPrimary?: 'seedance' | 'kling' | 'grsai' | 'apifox_hub'
        videoProviderFallback?: 'seedance' | 'kling' | 'grsai' | 'apifox_hub'
        openaiApiKey?: string
        openaiImageModel?: string
        openaiImageQuality?: 'low' | 'medium' | 'high'
        imageProviderPrimary?: 'openai' | 'kling' | 'grsai' | 'apifox_hub'
        grsaiImageModel?: string
        apifoxHubProfile?: 'ai666' | 'xibapi' | 'gaorui'
        videoApifoxHubProfile?: 'ai666' | 'xibapi' | 'gaorui'
        imageApifoxHubProfile?: 'ai666'
        chatApifoxHubProfile?: 'ai666'
        ai666Hub?: import('./modules/clone/types').ApifoxHubCredentials
        xibapiHub?: import('./modules/clone/types').ApifoxHubCredentials
        gaoruiHub?: import('./modules/clone/types').ApifoxHubCredentials
        apifoxHub?: import('./modules/clone/types').ApifoxHubCredentials
        replicateApiToken?: string
        livePhotoReplaceImageModel?: string
        viralImageModels?: import('./modules/clone/types').ModelCredentials['viralImageModels']
        videoModelSwitches?: Record<string, boolean>
        videoDefaultModelId?: string
      },
    ) => {
      const normalizedProfiles = normalizeCapabilityProfileState({
        apifoxHubProfile: payload?.apifoxHubProfile,
        videoApifoxHubProfile: payload?.videoApifoxHubProfile,
        imageApifoxHubProfile: payload?.imageApifoxHubProfile,
        chatApifoxHubProfile: payload?.chatApifoxHubProfile,
        videoProviderPrimary: payload?.videoProviderPrimary,
        videoProviderFallback: payload?.videoProviderFallback,
        imageProviderPrimary: payload?.imageProviderPrimary,
        chatProviderPrimary: payload?.chatProviderPrimary,
      })
      const hasLegacyVideoProfile = Boolean(extractLegacyCapabilityPlatform('video', payload?.videoProviderPrimary, payload?.videoProviderFallback))
      const hasLegacyImageProfile = Boolean(extractLegacyCapabilityPlatform('image', payload?.imageProviderPrimary))
      const hasLegacyChatProfile = Boolean(extractLegacyCapabilityPlatform('chat', payload?.chatProviderPrimary))
      const normalizedVideoProviderPrimary =
        hasLegacyVideoProfile
          ? (mapPlatformToStoredProvider(normalizedProfiles.videoApifoxHubProfile).provider as 'grsai' | 'apifox_hub')
          : payload?.videoProviderPrimary
      const normalizedVideoProviderFallback =
        hasLegacyVideoProfile
          ? (mapPlatformToStoredProvider(normalizedProfiles.videoApifoxHubProfile).provider as 'grsai' | 'apifox_hub')
          : payload?.videoProviderFallback
      const normalizedImageProviderPrimary =
        hasLegacyImageProfile
          ? (mapPlatformToStoredProvider(normalizedProfiles.imageApifoxHubProfile).provider as 'grsai' | 'apifox_hub')
          : payload?.imageProviderPrimary
      const normalizedChatProviderPrimary =
        hasLegacyChatProfile
          ? (mapPlatformToStoredProvider(normalizedProfiles.chatApifoxHubProfile).provider as 'grsai' | 'apifox_hub')
          : payload?.chatProviderPrimary
      return await cloneService.setModelCredentials({
        seedanceApiKey: payload?.seedanceApiKey,
        seedanceHost: payload?.seedanceHost,
        grsaiApiKey: payload?.grsaiApiKey,
        grsaiHost: payload?.grsaiHost,
        tikhubApiKey: payload?.tikhubApiKey,
        qiniuAccessKey: payload?.qiniuAccessKey,
        qiniuSecretKey: payload?.qiniuSecretKey,
        qiniuBucket: payload?.qiniuBucket,
        qiniuDomain: payload?.qiniuDomain,
        qiniuUploadHost: payload?.qiniuUploadHost,
        qiniuPrefix: payload?.qiniuPrefix,
        allowMockWhenNoKey: Boolean(payload?.allowMockWhenNoKey ?? false),
        keyframeModel: payload?.keyframeModel,
        videoModelPrimary: payload?.videoModelPrimary,
        videoModelFallback: payload?.videoModelFallback,
        grsaiVideoModel: payload?.grsaiVideoModel,
        grsaiAnalysisModel: payload?.grsaiAnalysisModel,
        chatProviderPrimary: normalizedChatProviderPrimary,
        videoProviderPrimary: normalizedVideoProviderPrimary,
        videoProviderFallback: normalizedVideoProviderFallback,
        openaiApiKey: payload?.openaiApiKey,
        openaiImageModel: payload?.openaiImageModel,
        openaiImageQuality: payload?.openaiImageQuality,
        imageProviderPrimary: normalizedImageProviderPrimary,
        grsaiImageModel: payload?.grsaiImageModel,
        apifoxHubProfile: normalizedProfiles.apifoxHubProfile,
        videoApifoxHubProfile: normalizedProfiles.videoApifoxHubProfile,
        imageApifoxHubProfile: normalizedProfiles.imageApifoxHubProfile,
        chatApifoxHubProfile: normalizedProfiles.chatApifoxHubProfile,
        ai666Hub: payload?.ai666Hub,
        xibapiHub: payload?.xibapiHub,
        gaoruiHub: payload?.gaoruiHub,
        apifoxHub: payload?.apifoxHub,
        // 后台下发的这几项以前没列在这里，保存时被丢掉：换商品一直用默认模型、模型开关和默认视频模型不生效
        replicateApiToken: payload?.replicateApiToken,
        livePhotoReplaceImageModel: payload?.livePhotoReplaceImageModel,
        viralImageModels: payload?.viralImageModels,
        videoModelSwitches: payload?.videoModelSwitches,
        videoDefaultModelId: payload?.videoDefaultModelId,
      })
    }
  registerManagedCredentialsBridge({
    load: () => cloneService.getModelCredentials() as Promise<Record<string, unknown>>,
    save: (payload) => saveModelCredentialsPayload(payload as Parameters<typeof saveModelCredentialsPayload>[0]),
  })
  recordIpcHandlers(ipcMain).handle('clone:setModelCredentials', async (_e, payload: Parameters<typeof saveModelCredentialsPayload>[0]) => {
    // 托管模式下：用户改的其它字段照常保存，后台负责的字段始终以后台为准
    return await saveModelCredentialsPayload(overlayManagedCredentials(payload as Record<string, unknown>) as Parameters<typeof saveModelCredentialsPayload>[0])
  })
  ipcMain.handle(
    'clone:setRuntimeOptions',
    async (
      _e,
      payload: {
        storyboardFrameConcurrency?: number
        globalStoryboardFrameConcurrency?: number
      },
    ) => {
      return await cloneService.setRuntimeOptions({
        storyboardFrameConcurrency: payload?.storyboardFrameConcurrency,
        globalStoryboardFrameConcurrency: payload?.globalStoryboardFrameConcurrency,
      })
    },
  )
  ipcMain.handle('clone:getGrsAiCredits', async () => {
    return await cloneService.getGrsAiCredits()
  })

  registerAppShellMediaIpc(ipcMain, () => mainWindow, () => mainUiLocale)
  registerLiveSlicerIpc(ipcMain)
  registerProductsIpc(recordIpcHandlers(ipcMain))
  registerClonePromptTemplatesIpc(ipcMain)
  registerLivePhotoIpc(ipcMain)
  registerStyleReferenceIpc(ipcMain)
  registerProductImageMaterialsIpc(ipcMain)
  registerTiktokCreativeStudioIpc(recordIpcHandlers(ipcMain), () => mainWindow)
  registerMuseCreativeStudioIpc(ipcMain)
  registerTiktokListingIpc(ipcMain)
  registerTemplatesTasksIpc(ipcMain, () => mainWindow)
  registerMixPoolIpc(ipcMain, () => mainWindow)
  registerMixStudioIpc(recordIpcHandlers(ipcMain))
  registerVideoParserDownloadIpc(ipcMain)
  registerAgentOsIpc(ipcMain, () => mainWindow)
  registerContentHubIpc(recordIpcHandlers(ipcMain), () => mainWindow)
  void import('./modules/clone/crossLineShots').then(({ startCloneShotBackfillWatcher }) => startCloneShotBackfillWatcher()).catch((error) => console.warn('[clone] shot backfill watcher failed to start', error))
  registerVideoWatermarkIpc(ipcMain, () => mainWindow)
  registerStorageManagementIpc(ipcMain)
  registerMovingIpc(ipcMain)
  // 网页版的 GMV Max / 达人中心页面通过云端实时转交到这台电脑执行（cloud-sync/relayWorker）
  registerTiktokGmvMaxIpc(recordIpcHandlers(ipcMain))
  registerSellerInventoryIpc(recordIpcHandlers(ipcMain))
  registerLiveAccountsIpc(ipcMain)
  registerTiktokCreatorHubIpc(recordIpcHandlers(ipcMain), () => mainWindow)
  registerProductWatermarkIpc(ipcMain)
  registerAssetLibraryIpc(ipcMain)
  registerProductReplacementIpc(ipcMain)
  registerSceneSwapIpc(ipcMain)
  registerViralShootIpc(ipcMain)
  registerStoryVideoIpc(ipcMain)
  registerProductLaunchIpc(ipcMain)
  registerListingDraftsIpc(ipcMain)
  registerStoreProductsIpc(ipcMain)
  registerStoreEditsIpc(ipcMain)
  registerImageResultsIpc(ipcMain)
  registerHiddenPagesIpc(ipcMain)
  registerBrandTemplatesIpc(ipcMain)
  registerProductResearchIpc(ipcMain)
  registerSourcingPickIpc(ipcMain)
  registerShopBattleIpc(ipcMain)
  registerCloudSyncIpc(ipcMain)
  // 花费账本：更新公开价目、和平台用量记录对账（只读）
  void import('./modules/clone/spendRecords').then(({ startSpendChecks }) => startSpendChecks()).catch((error) => console.error('[spend] 启动失败', error))
  // 「用自己的 AI 账号」：ChatGPT 订阅正式版也有；Claude 套餐只在内部版（见 own-ai/service.ts）
  void import('./ipc/registerOwnAiIpc')
    .then(({ registerOwnAiIpc }) => registerOwnAiIpc(ipcMain))
    .catch((error) => console.error('[own-ai] 启动失败', error))
  // 手机审核（飞书机器人）：默认关，绑定好才往外发
  void import('./ipc/registerChatApprovalIpc')
    .then(({ registerChatApprovalIpc }) => registerChatApprovalIpc(ipcMain))
    .catch((error) => console.error('[chat-approval] 启动失败', error))
  whenAutomationAllowed(() => productReplacementService.recoverOnStartup())
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return
  markStartupStage('app-ready')
  mainUiLocale = normalizeAppLocale(app.getLocale())
  await migrateLegacyWindowsUserData()
  markStartupStage('legacy-storage-migrated')
  registerCloudLicenseIpc()
  await initCloudLicense()
  installTeamSpendGuard(isSpendUrl)
  installTeamMemberHeader(getCloudApiBase)
  markStartupStage('cloud-license-ready')
  if (dataLocation.missing && !hasPendingMovingJob()) {
    dialog.showErrorBox('找不到数据文件夹', `数据放在这里：${dataLocation.missing}\n\n如果在移动硬盘上，插好后再打开软件。数据没有丢。`)
    app.quit()
    return
  }
  // 搬家没做完、这台在待命：停在小窗口，下面的服务都不启动
  if (!(await movingBoot())) return
  await ensureAppDirs()
  markStartupStage('app-directories-ready')
  const crashDumpsDir = join(getAppPaths().dataDir, 'crashDumps')
  await mkdir(crashDumpsDir, { recursive: true })
  app.setPath('crashDumps', crashDumpsDir)
  // Keep startup paths ready before renderer IPC requests begin.
  wireIpc()
  void productResearchService.ensureServer().catch((error) => {
    console.error('[product-research] startup failed', error)
  })
  // 商品库、模特库与手机 App 经云端同步（未登录时自动跳过）
  startCloudSync()
  // 网页代办只在店主登录时接。成员登录后收到的请求（正在等的那一轮）退回去，不做
  setRelayClientSource(async () => {
    const session = getCloudSyncSession()
    if (!session?.canWrite || session.access) return null
    const { relay } = session.client
    return {
      result: relay.result,
      next: async (waitMs) => {
        const { calls } = await relay.next(waitMs)
        if (getCloudSyncSession()?.client === session.client) return { calls }
        for (const call of calls) void relay.result({ id: call.id, ok: false, error: '电脑上换了账号，请稍后再试' }).catch(() => undefined)
        return { calls: [] }
      },
    }
  })
  startRelayWorker()
  // 搬过家的电脑才看：被另一台接手了就停下，重开进待命
  const duty = startDutyWatch({ onLost: () => restartApp({ force: true }) })
  powerMonitor.on('resume', () => void duty.checkNow())
  await wireMediaProtocol()
  createWindow()
  markStartupStage('window-created')
  try {
    crashReporter.start({
        productName: 'KLIPMILL',
      companyName: 'KLIPMILL',
      submitURL: '',
      uploadToServer: false,
      compress: false,
    })
  } catch (error) {
    console.warn('[startup] crash reporter unavailable', error)
  }
  registerUpdaterIpc(() => mainWindow)
  setupAutoUpdater(() => mainWindow)
  startEventLoopMonitoring()

  setTimeout(() => {
    void (async () => {
      markStartupStage('background-initialization-start')
      try {
        await cleanupLegacyWindowsStorage()
        await agentOsService.initialize()
        await productsRepo.ensureSeed()
        const productImageMigration = await productsRepo.migrateExternalImages()
        if (productImageMigration.migrated || productImageMigration.missing) {
          console.log('[products] external-image-migration', productImageMigration)
        }
        await templatesRepo.ensureSeed()
        await cloneRepo.ensureSeed()
        await webPlatformRepo.ensureSeed()
        // Run large asset migrations in slices so startup work does not saturate disk I/O at once.
        const managedAssetMigrations: Array<{ migrated: number }> = []
        const migrationSteps = [
          () => templatesRepo.migrateExternalAssets(),
          () => cloneRepo.migrateExternalAssets(),
          () => webPlatformRepo.migrateBatchSubtitleExternalAssets(),
          () => productImageMaterialsRepo.migrateExternalAssets(),
          () => tiktokListingRepo.migrateExternalAssets(),
          () => tiktokCreativeStudioRepo.migrateExternalAssets(),
          () => livePhotoRepo.migrateExternalAssets(),
        ]
        for (const migrate of migrationSteps) {
          managedAssetMigrations.push(await migrate())
          await new Promise<void>((resolve) => setImmediate(resolve))
        }
        const migratedManagedAssets = managedAssetMigrations.reduce((total, item) => total + item.migrated, 0)
        if (migratedManagedAssets) {
          console.log('[managed-assets] external-asset-migration', { migrated: migratedManagedAssets })
        }
        await videoParserDownloadService.initialize()
        whenAutomationAllowed(() => productImageMaterialsService.initialize())
        await ensureWebApiServer()
        // 上次没做完的：店主在用才接着跑，成员登录时先放着
        // 以前几处填得不一样的进价，升级后统一一次
        whenAutomationAllowed(() => void import('./modules/money/costSync').then((mod) => mod.alignOldCosts()).catch((error) => console.warn('[cost-sync] 旧进价没统一成', error)))
        whenAutomationAllowed(async () => {
          // 一个接不上，不能连累后面的
          await cloneService.resumePendingRemoteStoryboardVideosOnStartup().catch((error) => console.error('[clone] startup resume failed', error))
          await livePhotoService.resumePendingTasksOnStartup().catch((error) => console.error('[live-photo] startup resume failed', error))
          try {
            const resumedTiktokTasks = await tiktokCreativeStudioService.resumePending()
            markStartupStage('tiktok-creative-auto-resume-complete', resumedTiktokTasks)
          } catch (error) {
            console.error('[tiktok-creative] startup resume failed', error)
            markStartupStage('tiktok-creative-auto-resume-failed')
          }
          try {
            markStartupStage('muse-creative-auto-resume-complete', await museCreativeStudioService.resumeJobs())
          } catch (error) {
            console.error('[muse-creative] startup resume failed', error)
          }
        })
        // Background synchronization must be started explicitly by the user.
        markStartupStage('background-initialization-complete')
      } catch (error: any) {
        console.error('[app-startup] bootstrap-failed', {
          message: String(error?.message ?? error ?? 'unknown error'),
          stack: String(error?.stack ?? ''),
        })
        if (!mainWindow || mainWindow.isDestroyed()) {
          dialog.showErrorBox(
            'KLIPMILL Startup Failed',
            String(error?.message ?? error ?? 'Unknown startup error'),
          )
        }
      }
    })()
  }, 150)
})

app.on('window-all-closed', () => {
  if (isAppQuitting && process.platform !== 'darwin') app.quit()
})

app.on('before-quit', (event) => {
  const museJobs = museCreativeStudioService.activeJobs()
  if (museJobs > 0 && !isForcedRestart()) {
    pauseHeartbeat(true)
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      buttons: ['继续等待', '仍要退出'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      message: `Muse 创意室还有 ${museJobs} 条任务在运行`,
      detail: '现在退出可能找不回正在生成的视频，额度也可能已经扣除。',
    })
    pauseHeartbeat(false)
    if (choice === 0) {
      event.preventDefault()
      isAppQuitting = false
      return
    }
  }
  isAppQuitting = true
  stopAlwaysOn()
  stopEventLoopMonitoring()
  void closeTiktokOfficialBrowser()
  void closeMuseBrowsers()
  void museCreativeStudioService.stopJobs()
  void stopPreviewHttpServer()
  void stopWebApiServer()
  void productResearchService.stop()
  stopCloudSync()
  stopRelayWorker()
  gmvMaxScheduler.stop()
  void backgroundRecordStore.close()
  void gmvMaxWorkerClient.close()
  creatorOutreachService.shutdown()
  void closeHubWorker()
  closeCreatorHubDb()
  void gmvMaxMcpClient.closeAll().finally(() => closeGmvMaxSqlite())
})
