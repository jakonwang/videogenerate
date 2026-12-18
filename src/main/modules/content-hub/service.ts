import { geelarkWarmup } from '../tiktok-publisher/geelarkWarmup'
import { competitorRadar } from './competitorRadar'
import { radarAuthorName, radarMetricLabel } from '../../../shared/competitorRadar'
import { aiManager, invalidateCreatorReport } from '../ai-manager/service'
import { creatorReportText, creatorSyncTick } from '../ai-manager/creators'
import { buildAlertCard } from '../ai-manager/watch'
import { join } from 'node:path'
import { Notification } from 'electron'
import { getAppPaths } from '../../lib/paths'
import { readJsonFile, writeJsonFile } from '../../lib/storeJson'
import { agentOsService } from '../agent-os/service'
import { importProductFromLink } from '../agent-os/contentHubCapabilities'
import { briefs } from './briefs'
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
import type { BrandProfile, ContentLine, ContentStatus, ProductMemory, ReviewDecision } from './types'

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

type ChangeListener = (payload: { kind: string; counts?: Awaited<ReturnType<typeof reviewInbox.counts>> }) => void
const listeners = new Set<ChangeListener>()
let schedulerTimer: NodeJS.Timeout | null = null
let syncTimer: NodeJS.Timeout | null = null
let initialized = false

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

async function emitChange(kind: string) {
  contentIndex.invalidate()
  invalidateBusinessOverview()
  const counts = await reviewInbox.counts().catch(() => undefined)
  for (const listener of listeners) listener({ kind, counts })
}

/** 达人数据每天自动同步：一次只同步一个店，同步要几分钟，不挡别的定时任务 */
let creatorSyncing = false
async function runCreatorSync() {
  if (creatorSyncing) return
  creatorSyncing = true
  try {
    const managerSettings = await aiManager.settings()
    const result = await creatorSyncTick(managerSettings)
    if (result) {
      if (!result.ok) console.warn('[content-hub] creator auto sync failed', result)
      invalidateCreatorReport()
      await emitChange('aiManager')
    }
  } catch (error) {
    console.warn('[content-hub] creator auto sync failed', error)
  } finally {
    creatorSyncing = false
  }
}

async function runScheduledAutomations() {
  void runCreatorSync()
  const settings = await readSettings()
  const now = new Date()
  try {
    if (settings.dailyBrief.enabled && now.getHours() >= settings.dailyBrief.hour) {
      const latest = await briefs.latest('daily')
      if (!latest || latest.periodKey !== briefs.dayKey(now)) {
        const brief = await briefs.generateDaily({ summarize: settings.aiSummary })
        const problems = brief.items.filter((item) => item.level !== 'ok').length
        if (problems) notify('KLIPMILL 每日简报', brief.headline)
        await pushBrief(settings, brief)
        await emitChange('brief')
      }
    }
    if (settings.weeklyReview.enabled && now.getDay() === settings.weeklyReview.weekday && now.getHours() >= settings.weeklyReview.hour) {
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
    const run = await aiManager.runDaily()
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
    const fresh = await aiManager.runHourly()
    if (fresh?.length) {
      await sendManagerAlerts(settings, fresh)
      await emitChange('aiManager')
    }
  } catch (error) {
    console.warn('[content-hub] ai manager hourly check failed', error)
  }
  try {
    const review = await aiManager.runWeekly()
    if (review) {
      const managerSettings = (await aiManager.state()).settings
      if (managerSettings.alertDesktop) showNotification('AI 店长 · 每周复盘', review.summary.slice(0, 120))
      if (managerSettings.alertFeishu && settings.feishu.enabled && settings.feishu.webhookUrl) {
        await sendFeishuMessage(settings.feishu, buildReviewCard(review)).catch((error) => console.warn('[content-hub] feishu review push failed', error))
      }
      await emitChange('aiManager')
    }
  } catch (error) {
    console.warn('[content-hub] ai manager weekly review failed', error)
  }
  // 云手机自动养号：给养号期内的 GeeLark TikTok 号建今天的养号任务
  try {
    await geelarkWarmup.run()
    await geelarkWarmup.sync()
  } catch (error) {
    console.warn('[content-hub] geelark warmup failed', error)
  }
  // 竞品爆款雷达：每 6 小时看一次竞品账号
  try {
    const radar = await competitorRadar.runScheduled()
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
}

export const contentHubService = {
  init() {
    if (initialized) return
    initialized = true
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
          notify('有新内容待审核', `${added} 条新产出进入审核收件箱`)
          void emitChange('inbox')
        }
      }).catch(() => undefined)
    }, 90_000)
    schedulerTimer = setInterval(() => void runScheduledAutomations(), 10 * 60_000)
    setTimeout(() => void runScheduledAutomations(), 20_000)
  },

  stop() {
    if (syncTimer) clearInterval(syncTimer)
    if (schedulerTimer) clearInterval(schedulerTimer)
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
    return await reviewInbox.list(filter)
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
  async aiManagerApproveAll() {
    const result = await aiManager.approveAll()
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
    await emitChange('aiManager')
    return result
  },
  async aiManagerAcknowledgeAlert(id: string) {
    const result = await aiManager.acknowledgeAlert(id)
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
    void aiManager.review().catch((error) => console.warn('[ai-manager] review failed', error)).finally(() => void emitChange('aiManager'))
    return true
  },
  /** 问店长：要等大模型回答，所以在后台跑，先把问题记下来 */
  async aiManagerAsk(question: string) {
    const pending = aiManager.ask(question)
    void pending.catch(() => undefined).finally(() => void emitChange('aiManager'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    return await aiManager.state()
  },
  async aiManagerClearChat() {
    const result = await aiManager.clearChat()
    await emitChange('aiManager')
    return result
  },
  async aiManagerSaveSettings(input: Partial<import('../../../shared/aiManager').AiManagerSettings>) {
    const result = await aiManager.saveSettings(input || {})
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
