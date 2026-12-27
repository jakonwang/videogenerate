import { geelarkWarmup } from '../tiktok-publisher/geelarkWarmup'
import { competitorRadar } from './competitorRadar'
import { radarAuthorName, radarMetricLabel } from '../../../shared/competitorRadar'
import { aiManager, invalidateCreatorReport } from '../ai-manager/service'
import { autoPublish } from '../ai-manager/autoPublish'
import { claudeDesk } from '../ai-manager/claudeDesk'
import { claudeDo, claudeDoReadOnly } from '../ai-manager/claudeDo'
import { creatorReportText, creatorSyncTick } from '../ai-manager/creators'
import { selfRun } from '../ai-manager/selfRun'
import { stockDaily } from '../ai-manager/stockDaily'
import { onStockDrawn } from '../viral-shoot/drawSignal'
import { buildAlertCard } from '../ai-manager/watch'
import { join } from 'node:path'
import { Notification } from 'electron'
import { getAppPaths } from '../../lib/paths'
import { applyAlwaysOn } from '../../lib/alwaysOn'
import { assertOnDuty } from '../moving/duty'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { agentOsService } from '../agent-os/service'
import { importProductFromLink } from '../agent-os/contentHubCapabilities'
import { briefs } from './briefs'
import { productsRepo } from '../products/repo'
import { contentIndex } from './contentIndex'
import { downloadCreativeVideo } from './creativeVideo'
import { runHealthCheck, getHealthReport } from './healthCheck'
import { buildInsights } from './insights'
import { getBusinessOverview, invalidateBusinessOverview } from './overview'
import { contentPerformance } from './performance'
import { DEFAULT_FEISHU_SETTINGS, buildBriefCard, normalizeFeishuSettings, pushBriefToFeishu, sendFeishuMessage, type FeishuPushSettings } from './feishuPush'
import { productSpine, readPublishTasks } from './productSpine'
import { reviewInbox } from './reviewInbox'
import { brandMemoryStore, lineage } from './stores'
import { contentHubAreas, contentHubClipsChanged, type ContentHubArea, type ContentHubChange, type ContentHubCounts } from '../../../shared/contentHubChange'
import type { BrandProfile, ContentLine, ContentStatus, ProductMemory, ReviewDecision } from './types'
import { automationAllowed, onAutomationBack } from '../../lib/teamGate'

export type AutomationSettings = {
  dailyBrief: { enabled: boolean; hour: number }
  weeklyReview: { enabled: boolean; weekday: number; hour: number }
  aiSummary: boolean
  desktopNotifications: boolean
  feishu: FeishuPushSettings
}

const DEFAULT_SETTINGS: AutomationSettings = {
  dailyBrief: { enabled: true, hour: 8 },
  weeklyReview: { enabled: true, weekday: 1, hour: 9 },
  aiSummary: true,
  desktopNotifications: true,
  feishu: DEFAULT_FEISHU_SETTINGS,
}

function settingsPath() {
  return join(getAppPaths().dbDir, 'content-hub-settings.json')
}

function clampHour(value: unknown, fallback: number) {
  const hour = Number(value)
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : fallback
}

async function readSettings(): Promise<AutomationSettings> {
  const raw = await readJsonFile<Partial<AutomationSettings>>(settingsPath(), {})
  return {
    dailyBrief: { enabled: raw.dailyBrief?.enabled ?? true, hour: clampHour(raw.dailyBrief?.hour, 8) },
    weeklyReview: {
      enabled: raw.weeklyReview?.enabled ?? true,
      weekday: Number.isInteger(raw.weeklyReview?.weekday) && raw.weeklyReview!.weekday >= 0 && raw.weeklyReview!.weekday <= 6 ? raw.weeklyReview!.weekday : 1,
      hour: clampHour(raw.weeklyReview?.hour, 9),
    },
    aiSummary: raw.aiSummary ?? DEFAULT_SETTINGS.aiSummary,
    desktopNotifications: raw.desktopNotifications ?? DEFAULT_SETTINGS.desktopNotifications,
    feishu: normalizeFeishuSettings(raw.feishu),
  }
}

async function pushBrief(settings: AutomationSettings, brief: Awaited<ReturnType<typeof briefs.generateDaily>>) {
  try {
    await pushBriefToFeishu(settings.feishu, brief)
  } catch (error) {
    console.warn('[content-hub] feishu push failed', error)
    notify('飞书推送失败', error instanceof Error ? error.message : String(error))
  }
}

type ChangeListener = (payload: ContentHubChange) => void
const listeners = new Set<ChangeListener>()
let schedulerTimer: NodeJS.Timeout | null = null
let claudeTimer: ReturnType<typeof setInterval> | null = null
let syncTimer: NodeJS.Timeout | null = null
let initialized = false
let firstRound: NodeJS.Timeout | null = null
let stopBack: (() => void) | null = null

function showNotification(title: string, body: string) {
  if (!Notification.isSupported()) return
  try {
    new Notification({ title, body, silent: false }).show()
  } catch {
    // Notifications are best-effort.
  }
}

/** 店长巡检发现的新提醒：按店长自己的开关发电脑通知和飞书（机器人地址用自动化设置里的） */
async function sendManagerAlerts(settings: AutomationSettings, alerts: Array<{ level: 'critical' | 'warning'; title: string; detail: string }>) {
  const managerSettings = (await aiManager.state()).settings
  if (managerSettings.alertDesktop) {
    const top = alerts[0]!
    showNotification(alerts.length === 1 ? `AI 店长：${top.title}` : `AI 店长：${alerts.length} 件事要注意`, alerts.length === 1 ? top.detail : alerts.slice(0, 3).map((item) => item.title).join('；'))
  }
  if (managerSettings.alertFeishu && settings.feishu.enabled && settings.feishu.webhookUrl) {
    try {
      await sendFeishuMessage(settings.feishu, buildAlertCard(alerts))
    } catch (error) {
      console.warn('[content-hub] feishu alert push failed', error)
    }
  }
}

function buildReviewCard(review: { summary: string; wins: string[]; problems: string[]; lessons: string[]; nextWeek: string[]; week: string }) {
  const section = (title: string, items: string[]) => (items.length ? [`**${title}**`, ...items.map((item) => `• ${item}`)].join('\n') : '')
  const content = [review.summary, section('做得好的', review.wins), section('问题', review.problems), section('记住的经验', review.lessons), section('下周先做', review.nextWeek)].filter(Boolean).join('\n\n')
  return {
    msg_type: 'interactive',
    card: {
      config: { wide_screen_mode: true },
      header: { template: 'blue', title: { tag: 'plain_text', content: 'KLIPMILL AI 店长 · 每周复盘' } },
      elements: [{ tag: 'div', text: { tag: 'lark_md', content } }, { tag: 'note', elements: [{ tag: 'plain_text', content: `${review.week} 这周 · 打开 KLIPMILL → AI 店长查看` }] }],
    },
  }
}

function notify(title: string, body: string) {
  void readSettings().then((settings) => {
    if (!settings.desktopNotifications || !Notification.isSupported()) return
    try {
      new Notification({ title, body, silent: false }).show()
    } catch {
      // Notifications are best-effort.
    }
  })
}

let lastCounts: ContentHubCounts | undefined
/** 只清、只通知受影响的那几块（见 contentHubChange）。only：这里确切知道只动了哪几块 */
async function emitChange(kind: string, only?: ContentHubArea[]) {
  const areas = new Set(only ?? contentHubAreas({ kind }))
  if (areas.has('content')) contentIndex.invalidate()
  if (areas.has('overview')) invalidateBusinessOverview()
  const counts = await reviewInbox.counts().catch(() => undefined)
  // 数待审时会顺手把新成片收进来，之后就不会再单独通知了：这次一起带上
  if (contentHubClipsChanged(kind, lastCounts, counts)) {
    for (const area of ['content', 'overview', 'reviews'] as const) areas.add(area)
    invalidateBusinessOverview()
  }
  lastCounts = counts
  for (const listener of listeners) listener({ kind, areas: [...areas], counts })
}

/** 只动了店长自己的记录（提醒、对话、复盘）：作品、总览、审核都没变 */
const MANAGER_ONLY: ContentHubArea[] = []

/** 达人数据每天自动同步：一次只同步一个店，同步要几分钟，不挡别的定时任务 */
let creatorSyncing = false
async function runCreatorSync() {
  if (creatorSyncing || !automationAllowed()) return
  creatorSyncing = true
  try {
    const managerSettings = await aiManager.settings()
    const result = await creatorSyncTick(managerSettings)
    if (result) {
      if (!result.ok) console.warn('[content-hub] creator auto sync failed', result)
      invalidateCreatorReport()
      // 达人带货、寄样只进经营总览
      await emitChange('aiManager', ['overview'])
    }
  } catch (error) {
    console.warn('[content-hub] creator auto sync failed', error)
  } finally {
    creatorSyncing = false
  }
}

/** 店长关着就不用守店；手机、网页上改的设置也在每 10 分钟这一轮生效 */
async function syncAlwaysOn() {
  try {
    const settings = await aiManager.settings()
    applyAlwaysOn(settings.enabled && settings.alwaysOn)
  } catch (error) {
    console.warn('[content-hub] always-on failed', error)
  }
}

let postIdsAt = 0
let publishing = false
/** 收派活单和自动发布单独走：到点前只有十几分钟能提交，不能等看店 */
async function publishRound() {
  if (publishing || !automationAllowed()) return
  publishing = true
  try {
    // Claude 的派活单要先收：它说有问题的片子、先别做的事，下面自动发布和看店时才来得及拦
    try {
      const manager = await aiManager.settings()
      if (manager.enabled && manager.claudeDesk && await claudeDesk.takeOrders()) await emitChange('aiManager')
    } catch (error) {
      console.warn('[content-hub] claude orders failed', error)
    }
    // 自动发布：默认关，在店长设置里打开才动
    try {
      const manager = await aiManager.settings()
      if (manager.enabled && manager.areas.publish) {
        await assertOnDuty()
        const sent = await autoPublish.tick(manager.autoPublish, manager.launchMarkets[0] || 'VN', manager.claudeDesk)
        if (sent.failed) notify('AI 店长', `有 ${sent.failed} 条视频没发出去，打开 AI 店长设置看原因`)
        if (sent.failed || sent.published) await emitChange('aiManager')
      }
    } catch (error) {
      console.warn('[content-hub] auto publish failed', error)
    }
  } finally {
    publishing = false
  }
}

/** 每天出片：要下载参考视频，可能几分钟，单独走，不挡别的定时任务 */
async function productionRound() {
  if (!automationAllowed()) return
  try {
    if (await aiManager.produce()) await emitChange('aiManager')
  } catch (error) {
    console.warn('[content-hub] daily production failed', error)
  }
}

/** 先挑图再拍：补画、挑图要好几分钟，也单独走。没打开时什么都不做 */
async function stockRound() {
  if (!automationAllowed()) return
  try {
    if (await aiManager.produceStock()) await emitChange('aiManager')
  } catch (error) {
    console.warn('[content-hub] stock round failed', error)
  }
}

let drawnTimer: ReturnType<typeof setTimeout> | null = null
/** 画完一组：马上挑、马上接着画，不等 10 分钟一次的定时。几组差不多同时画完的并成一次；刚开画就失败的等定时，免得密钥坏了一直空转 */
function stockSoon() {
  drawnTimer ??= setTimeout(() => {
    drawnTimer = null
    void stockDaily.soon().catch(() => false).then((soon) => { if (soon && initialized) void stockRound() })
  }, 3000)
}

/** Claude 直接办事：几秒看一眼有没有新指令，平时只查一下文件时间 */
async function claudeDoRound() {
  if (!automationAllowed()) return
  try {
    const record = await claudeDo.tick(async () => {
      const manager = await aiManager.settings()
      // 办到一半换成员登录了：剩下的不做
      return automationAllowed() && manager.enabled && manager.claudeDesk && manager.claudeDirect
    }, async (group) => group !== 'read' && (await aiManager.settings()).claudeGroups[group])
    // 只看不动的不打扰你
    if (!record || record.results.every((item) => claudeDoReadOnly(item.do))) return
    notify('AI 店长', `Claude 办完了：${record.results.map((item) => item.message).join('；')}`.slice(0, 200))
    await emitChange('aiManager')
  } catch (error) {
    console.warn('[content-hub] claude do failed', error)
  }
}

let tickingAt = 0
/** 上一轮还没做完就等下一轮（卡住超过 1 小时的不等） */
async function runScheduledAutomations() {
  // 成员在用这台电脑：自动任务全停，店主回来再跑。下面每一步开始前还会再看一次
  if (!automationAllowed()) return
  void productionRound()
  void stockRound()
  void postCheckRound()
  void sourceRound()
  await publishRound()
  if (Date.now() - tickingAt < 3_600_000) return
  const mine = tickingAt = Date.now()
  try { await scheduledRound() } finally { if (tickingAt === mine) tickingAt = 0 }
}

/** 自动发布开着时：后台慢慢查参考视频是谁发的，下一轮排发布就用得上 */
async function sourceRound() {
  if (!automationAllowed()) return
  try {
    const manager = await aiManager.settings()
    if (!manager.enabled || !manager.areas.publish || manager.autoPublish.mode === 'off') return
    const { warmSources } = await import('../ai-manager/publishGuard')
    await warmSources(async () => (await import('../tiktok-publisher/repo')).creatokPublisherRepo.list())
  } catch (error) {
    console.warn('[content-hub] reference sources failed', error)
  }
}

let checkingPosts = false
/** 发出去的到点后核对：真发了没有、视频编号是多少；一天还没对上提醒一次 */
async function postCheckRound() {
  if (checkingPosts || !automationAllowed()) return
  checkingPosts = true
  try {
    const { found, failed, overdue } = await (await import('../tiktok-publisher/postCheck')).postCheck.run()
    if (failed) notify('视频发布', `有 ${failed} 条视频平台收下了，但没发出去，打开「视频发布」看原因`)
    if (overdue) notify('视频发布', `有 ${overdue} 条视频到点一天了，还没在 TikTok 上对上，去账号里看一眼`)
    if (found || failed || overdue) await emitChange('aiManager')
  } catch (error) {
    console.warn('[content-hub] post check failed', error)
  } finally {
    checkingPosts = false
  }
}

async function scheduledRound() {
  if (!automationAllowed()) return
  await syncAlwaysOn()
  void runCreatorSync()
  if (Date.now() - postIdsAt > 3 * 3_600_000) {
    postIdsAt = Date.now()
    void import('../mix-studio/service').then(({ mixStudioService }) => mixStudioService.fillPostIds()).catch((error) => console.warn('[content-hub] post ids', (error as Error)?.message || error))
  }
  const settings = await readSettings()
  const now = new Date()
  try {
    if (automationAllowed() && settings.dailyBrief.enabled && now.getHours() >= settings.dailyBrief.hour) {
      const latest = await briefs.latest('daily')
      if (!latest || latest.periodKey !== briefs.dayKey(now)) {
        const brief = await briefs.generateDaily({ summarize: settings.aiSummary })
        const problems = brief.items.filter((item) => item.level !== 'ok').length
        if (problems) notify('KLIPMILL 每日简报', brief.headline)
        await pushBrief(settings, brief)
        await emitChange('brief')
      }
    }
    if (automationAllowed() && settings.weeklyReview.enabled && now.getDay() === settings.weeklyReview.weekday && now.getHours() >= settings.weeklyReview.hour) {
      const latest = await briefs.latest('weekly')
      if (!latest || latest.periodKey !== briefs.weekKey(now)) {
        const brief = await briefs.generateWeekly({ summarize: settings.aiSummary })
        notify('KLIPMILL 每周复盘', brief.headline)
        await pushBrief(settings, brief)
        await emitChange('brief')
      }
    }
  } catch (error) {
    console.warn('[content-hub] scheduled automation failed', error)
  }
  // AI 店长（代替原来的每日自动驾驶）：到点看一遍全店，权限内的自己做，其余放进待批准
  try {
    const run = automationAllowed() ? await aiManager.runDaily() : null
    if (run) {
      const { done, pending } = run.counts
      if (done || pending) {
        notify('AI 店长', done
          ? `今天已经做了 ${done} 件事${pending ? `，还有 ${pending} 件等你批准` : ''}`
          : `今日计划已出：${pending} 件事等你批准，打开 AI 店长查看`)
      }
      // 达人日报推飞书（默认关）
      const managerState = await aiManager.state()
      if (managerState.settings.creators.feishuDaily && managerState.creators?.shops.length && settings.feishu.enabled && settings.feishu.webhookUrl) {
        await sendFeishuMessage(settings.feishu, { msg_type: 'text', content: { text: `KLIPMILL 店长 · 达人日报\n\n${creatorReportText(managerState.creators)}` } }).catch((error) => console.warn('[content-hub] feishu creator report failed', error))
      }
      await emitChange('aiManager')
    }
  } catch (error) {
    console.warn('[content-hub] ai manager failed', error)
  }
  // AI 店长每小时巡检（只用程序看，不花点数）和每周复盘
  try {
    const fresh = automationAllowed() ? await aiManager.runHourly() : null
    if (fresh?.length) {
      await sendManagerAlerts(settings, fresh)
      await emitChange('aiManager')
    }
    // 巡检到点的这一次，顺手把放开了的达人小事做掉
    if (fresh && automationAllowed() && await aiManager.creatorsHourly()) await emitChange('aiManager')
  } catch (error) {
    console.warn('[content-hub] ai manager hourly check failed', error)
  }
  try {
    const review = automationAllowed() ? await aiManager.runWeekly() : null
    if (review) {
      const managerSettings = (await aiManager.state()).settings
      if (managerSettings.alertDesktop) showNotification('AI 店长 · 每周复盘', review.summary.slice(0, 120))
      if (managerSettings.alertFeishu && settings.feishu.enabled && settings.feishu.webhookUrl) {
        await sendFeishuMessage(settings.feishu, buildReviewCard(review)).catch((error) => console.warn('[content-hub] feishu review push failed', error))
      }
      await emitChange('aiManager', MANAGER_ONLY)
    }
  } catch (error) {
    console.warn('[content-hub] ai manager weekly review failed', error)
  }
  // 云手机自动养号：给养号期内的 GeeLark TikTok 号建今天的养号任务
  try {
    if (automationAllowed()) {
      await geelarkWarmup.run()
      await geelarkWarmup.sync()
    }
  } catch (error) {
    console.warn('[content-hub] geelark warmup failed', error)
  }
  // 竞品爆款雷达：每 6 小时看一次竞品账号
  try {
    const radar = automationAllowed() ? await competitorRadar.runScheduled() : null
    if (radar?.newBreakouts.length) {
      const top = radar.newBreakouts[0]!
      notify('竞品爆款雷达', radar.newBreakouts.length === 1
        ? `${radarAuthorName(top)} 有条视频跑爆了：${radarMetricLabel(top)}是平时的 ${top.multiple} 倍，打开「选品中心 → 对手监控」可以一键复刻`
        : `发现 ${radar.newBreakouts.length} 条竞品爆款，最高是平时的 ${top.multiple} 倍，打开「选品中心 → 对手监控」查看`)
      await emitChange('radar')
    }
  } catch (error) {
    console.warn('[content-hub] competitor radar failed', error)
  }
  // 要拼图、可能慢，放最后，不耽误巡检和复盘
  // Claude 值班：收了单、今天的看店又没用上，就照着再看一遍；然后更新给它看的数据
  try {
    const manager = await aiManager.settings()
    if (automationAllowed() && manager.enabled && manager.claudeDesk) {
      const before = await aiManager.state()
      if (!before.running && await claudeDesk.needsRun()) {
        await aiManager.run('manual')
        notify('AI 店长', 'Claude 看过店了，打开 AI 店长看它的安排')
        await emitChange('aiManager')
      }
      const latest = await aiManager.state({ fresh: true })
      await claudeDesk.writePack(latest)
      await aiManager.writeHealth(latest)
    }
  } catch (error) {
    console.warn('[content-hub] claude desk failed', error)
  }
}

export const contentHubService = {
  init() {
    if (initialized) return
    initialized = true
    // 先认出没开的这段错过了哪些发布，再开始排
    void selfRun.start().catch((error) => console.warn('[content-hub] self run', error))
    // 一打开就守着，不等第一轮发布做完
    void syncAlwaysOn()
    agentOsService.subscribe((events) => {
      for (const event of events) {
        if (event.type === 'agent.run.completed' || event.type === 'agent.run.failed') {
          void reviewInbox.sync().then(() => emitChange('run'))
          if (event.type === 'agent.run.completed') notify('AI 制片人', '计划已执行完成，产出已进入审核收件箱。')
          else notify('AI 制片人', `计划执行失败：${String(event.payload?.error || '请打开 AI 制片人查看')}`)
        } else if (event.type === 'agent.step.awaiting_confirmation') {
          notify('AI 制片人需要你确认', String(event.payload?.title || '有一个步骤等待确认'))
        }
      }
    })
    // Pull finished work into the inbox periodically so badges stay fresh without user action.
    syncTimer = setInterval(() => {
      void reviewInbox.sync().then(({ added }) => {
        if (added) {
          if (automationAllowed()) notify('有新内容待审核', `${added} 条新产出进入审核收件箱`)
          void emitChange('inbox')
        }
      }).catch(() => undefined)
    }, 90_000)
    schedulerTimer = setInterval(() => void runScheduledAutomations(), 10 * 60_000)
    firstRound = setTimeout(() => void runScheduledAutomations(), 20_000)
    stopBack = onAutomationBack(() => { if (initialized) void runScheduledAutomations() })
    onStockDrawn(stockSoon)
    void claudeDo.recover().catch((error) => console.warn('[content-hub] claude do recover', error)).finally(() => { if (initialized) claudeTimer = setInterval(() => void claudeDoRound(), 3000) })
  },

  stop() {
    selfRun.stop()
    onStockDrawn()
    if (drawnTimer) clearTimeout(drawnTimer)
    drawnTimer = null
    if (syncTimer) clearInterval(syncTimer)
    if (schedulerTimer) clearInterval(schedulerTimer)
    if (claudeTimer) clearInterval(claudeTimer)
    if (firstRound) clearTimeout(firstRound)
    stopBack?.()
    stopBack = null
    firstRound = null
    claudeTimer = null
    syncTimer = null
    schedulerTimer = null
  },

  subscribe(listener: ChangeListener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },

  // ---------- content index
  async listContent(filter?: { productId?: string; line?: ContentLine; status?: ContentStatus; limit?: number }) {
    return await contentIndex.list(filter)
  },
  async recentProjects(limit?: number) {
    return await contentIndex.recentProjects(limit)
  },
  async productOverview(productId: string) {
    const items = await contentIndex.list({ productId, limit: 1000 })
    const records = await reviewInbox.records()
    const byRef = new Map(records.map((record) => [record.ref, record]))
    const lines: ContentLine[] = ['clone', 'creative', 'muse', 'livephoto', 'production', 'publish']
    const stats = Object.fromEntries(lines.map((line) => {
      const rows = items.filter((item) => item.line === line)
      return [line, {
        total: rows.length,
        ready: rows.filter((item) => item.status === 'ready').length,
        running: rows.filter((item) => item.status === 'running').length,
        failed: rows.filter((item) => item.status === 'failed').length,
        approved: rows.filter((item) => byRef.get(item.ref)?.decision === 'approved').length,
      }]
    }))
    const edges = await lineage.listByProduct(productId)
    const spine = await productSpine.build(productId)
    const performance = await contentPerformance.forProduct({ items, tiktokProductIds: spine.tiktokProductIds, publishTasks: await readPublishTasks() })
    return {
      items: items.map((item) => ({ ...item, review: byRef.get(item.ref), performance: performance.byRef[item.ref] })),
      stats,
      lineage: edges.slice(-200),
      memory: await brandMemoryStore.getProduct(productId),
      spine,
      performance: { ...performance, byRef: undefined },
    }
  },
  async linkContentPerformance(input: { ref: string; creativeId: string; creativeName?: string }) {
    const link = await contentPerformance.link(input)
    await emitChange('performance')
    return link
  },
  async unlinkContentPerformance(ref: string) {
    const result = await contentPerformance.unlink(ref)
    await emitChange('performance')
    return result
  },
  /** The TikTok video behind an ad creative (often a creator post), downloaded for cloning. */
  async downloadCreativeVideo(creativeId: string) {
    return await downloadCreativeVideo({ creativeId })
  },
  async linkProductChannels(input: { productId: string; tiktokProductIds: string[] }) {
    const tiktokProductIds = await productSpine.link(input)
    await emitChange('product')
    return { tiktokProductIds }
  },

  // ---------- review inbox
  async listReviews(filter?: { decision?: ReviewDecision | 'all'; line?: ContentLine; productId?: string }) {
    const covers = new Map((await productsRepo.list().catch(() => [])).map((item) => [item.id, item.coverImagePath]))
    const items = (await reviewInbox.list(filter)).map((item) => ({ ...item, productCover: (item.productId && covers.get(item.productId)) || undefined }))
    // 关了 Claude 值班就不显示它的意见
    return (await aiManager.settings()).claudeDesk ? items : items.map((item) => ({ ...item, review: { ...item.review, claude: undefined } }))
  },
  async reviewCounts() {
    return await reviewInbox.counts()
  },
  async decideReview(input: { ref: string; decision: Exclude<ReviewDecision, 'pending'>; reason?: string; note?: string }) {
    const result = await reviewInbox.decide(input)
    await emitChange('review')
    return result
  },
  async reopenReview(ref: string) {
    const result = await reviewInbox.reopen(ref)
    await emitChange('review')
    return result
  },

  // ---------- lineage
  async lineageFor(ref: string) {
    return await lineage.listFor(ref)
  },

  // ---------- brand memory
  async getBrandMemory() {
    const db = await brandMemoryStore.read()
    return { brand: db.brand, feedback: db.feedback.slice(-100).reverse() }
  },
  async saveBrand(input: Partial<BrandProfile>) {
    return await brandMemoryStore.saveBrand(input)
  },
  async getProductMemory(productId: string) {
    return await brandMemoryStore.getProduct(productId)
  },
  async saveProductMemory(input: Partial<ProductMemory> & { productId: string }) {
    return await brandMemoryStore.saveProduct(input)
  },
  async removeFeedback(id: string) {
    return await brandMemoryStore.removeFeedback(id)
  },

  // ---------- health / insights / briefs
  async healthCheck(force = false) {
    return force ? await runHealthCheck() : await getHealthReport()
  },
  async insights(rangeDays = 7) {
    return await buildInsights(rangeDays)
  },
  async overview(rangeDays = 7) {
    return await getBusinessOverview(rangeDays)
  },
  async latestBriefs() {
    const settings = await readSettings()
    let daily = await briefs.latest('daily')
    if (!daily || daily.periodKey !== briefs.dayKey()) daily = await briefs.generateDaily({ summarize: false })
    const weekly = await briefs.latest('weekly')
    return { daily, weekly, settings }
  },
  async generateBrief(kind: 'daily' | 'weekly') {
    const settings = await readSettings()
    const brief = kind === 'weekly'
      ? await briefs.generateWeekly({ force: true, summarize: settings.aiSummary })
      : await briefs.generateDaily({ force: true, summarize: settings.aiSummary })
    await emitChange('brief')
    return brief
  },
  async listBriefs(limit?: number) {
    return await briefs.list(limit)
  },
  // ---------- AI 店长 ----------
  async aiManagerState() {
    return await aiManager.state()
  },
  /** 立即看一遍：在后台跑（要一两分钟），先返回当前状态，跑完发 aiManager 变更 */
  async aiManagerRun() {
    void aiManager.run('manual').catch((error) => console.warn('[ai-manager] run failed', error)).finally(() => void emitChange('aiManager'))
    return await aiManager.state()
  },
  async aiManagerApprove(id: string, options?: import('../../../shared/aiManager').AiManagerApproveOptions) {
    const result = await aiManager.approve(id, options)
    await emitChange('aiManager')
    return result
  },
  /** 手机 / 网页上审样品、回消息（电脑在线时直接做） */
  async aiManagerCreatorDecision(decision: import('../../../shared/cloud/aiManagerSync').AiManagerDecision) {
    await aiManager.applyDecision(decision)
    await emitChange('aiManager')
    return true
  },
  async aiManagerApproveAll(ids?: string[]) {
    const result = await aiManager.approveAll(ids)
    await emitChange('aiManager')
    return result
  },
  async aiManagerSkip(id: string) {
    const result = await aiManager.skip(id)
    await emitChange('aiManager')
    return result
  },
  async aiManagerUndo(actionId: string) {
    const result = await aiManager.undo(actionId)
    await emitChange('aiManager')
    return result
  },
  /** 店长状态在别处变了（例如执行了网页排队的决定）：通知界面刷新 */
  async aiManagerChanged() {
    await emitChange('aiManager')
  },
  async aiManagerDismissTip(tool: string) {
    const result = await aiManager.dismissTip(tool as import('../../../shared/aiManager').AiManagerToolKey)
    await emitChange('aiManager', MANAGER_ONLY)
    return result
  },
  /** 先挑图再拍：图库面板、点合格、重新打开停掉的款 */
  async aiManagerStockPanel() {
    return await aiManager.stockPanel()
  },
  async aiManagerStockJudge(input: import('../../../shared/viralStockPanel').StockJudgeInput) {
    const panel = await aiManager.stockJudge(input)
    // 有合格的图了马上拍，不合格的马上补，不用等下一轮定时
    if (initialized) {
      void productionRound()
      void stockRound()
    }
    await emitChange('aiManager')
    return panel
  },
  async aiManagerStockRestart(productId: string) {
    const panel = await aiManager.stockRestart(productId)
    if (initialized) void stockRound()
    await emitChange('aiManager')
    return panel
  },
  async aiManagerAcknowledgeAlert(id: string) {
    const result = await aiManager.acknowledgeAlert(id)
    await emitChange('aiManager', MANAGER_ONLY)
    return result
  },
  async aiManagerCancelPost(ref: string) {
    const result = await autoPublish.cancel(ref)
    await emitChange('aiManager')
    return result
  },
  /** 人点的「照样发」 */
  async aiManagerReleasePost(ref: string) {
    const result = await autoPublish.release(ref)
    await emitChange('aiManager')
    return result
  },
  async aiManagerResumeTool(tool: string) {
    const result = await aiManager.resumeTool(tool as import('../../../shared/aiManager').AiManagerToolKey)
    await emitChange('aiManager')
    return result
  },
  /** 立即复盘：在后台跑，跑完发 aiManager 变更 */
  async aiManagerReview() {
    void aiManager.review().catch((error) => console.warn('[ai-manager] review failed', error)).finally(() => void emitChange('aiManager', MANAGER_ONLY))
    return true
  },
  /** 问店长：要等大模型回答，所以在后台跑，先把问题记下来 */
  async aiManagerAsk(question: string) {
    const pending = aiManager.ask(question)
    void pending.catch(() => undefined).finally(() => void emitChange('aiManager', MANAGER_ONLY))
    await new Promise((resolve) => setTimeout(resolve, 50))
    return await aiManager.state()
  },
  async aiManagerClearChat() {
    const result = await aiManager.clearChat()
    await emitChange('aiManager', MANAGER_ONLY)
    return result
  },
  async aiManagerSaveSettings(input: Partial<import('../../../shared/aiManager').AiManagerSettings>) {
    const result = await aiManager.saveSettings(input || {})
    // 一打开、一调大就开工，不用等下一轮
    if (input?.production) {
      void productionRound()
      void stockRound()
    }
    await syncAlwaysOn()
    await emitChange('aiManager')
    return result
  },

  async getAutomationSettings() {
    return await readSettings()
  },
  async saveAutomationSettings(input: Partial<AutomationSettings>) {
    const current = await readSettings()
    const next: AutomationSettings = {
      dailyBrief: { ...current.dailyBrief, ...(input.dailyBrief || {}) },
      weeklyReview: { ...current.weeklyReview, ...(input.weeklyReview || {}) },
      aiSummary: input.aiSummary ?? current.aiSummary,
      desktopNotifications: input.desktopNotifications ?? current.desktopNotifications,
      feishu: { ...current.feishu, ...(input.feishu || {}) },
    }
    if (input.feishu?.webhookUrl !== undefined && String(input.feishu.webhookUrl).trim() && !normalizeFeishuSettings(next.feishu).webhookUrl) {
      throw new Error('飞书 Webhook 地址无效，请粘贴群机器人的完整 Webhook 地址（https://open.feishu.cn/open-apis/bot/v2/hook/...）')
    }
    next.feishu = normalizeFeishuSettings(next.feishu)
    next.dailyBrief.hour = clampHour(next.dailyBrief.hour, 8)
    next.weeklyReview.hour = clampHour(next.weeklyReview.hour, 9)
    await writeJsonFile(settingsPath(), next)
    return next
  },

  async testFeishuPush(input?: Partial<FeishuPushSettings>) {
    const current = await readSettings()
    const target = normalizeFeishuSettings({ ...current.feishu, ...(input || {}) })
    if (!target.webhookUrl) throw new Error('请先填写有效的飞书 Webhook 地址')
    await sendFeishuMessage(target, { msg_type: 'text', content: { text: 'KLIPMILL：飞书推送已连通，之后的每日简报和每周复盘会发到这个群。' } })
    return { ok: true }
  },
  async pushLatestBrief(kind: 'daily' | 'weekly') {
    const settings = await readSettings()
    if (!settings.feishu.webhookUrl) throw new Error('请先填写有效的飞书 Webhook 地址')
    const brief = kind === 'weekly' ? await briefs.latest('weekly') : await briefs.generateDaily({ summarize: settings.aiSummary })
    if (!brief) throw new Error('还没有每周复盘，可先在经营数据页生成')
    await sendFeishuMessage(settings.feishu, buildBriefCard(brief))
    return { ok: true }
  },

  // ---------- products
  async importProductFromLink(input: { url: string; name?: string; type?: string }) {
    const result = await importProductFromLink(input)
    await lineage.record({ fromRef: `url:${input.url}`, toRef: `product:${result.product.id}`, relation: 'derived_from', productId: result.product.id })
    return result
  },
}
