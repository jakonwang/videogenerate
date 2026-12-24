/**
 * Drives the built Electron app through the AI manager: home card → approvals → activity → goals → settings.
 * Seeds the manager's store with a realistic day (no model or GMV MAX is called).
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/ai-manager-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const day = (at) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function seed(now) {
  const runId = 'run-1'
  const base = { runId, status: 'pending', createdAt: now - 3600_000, expiresAt: now + 40 * 3600_000 }
  return {
    schemaVersion: 1,
    migrated: true,
    settings: {
      enabled: true, mode: 'suggest', hour: 9, useAi: true,
      areas: { content: true, publish: true, ads: true },
      permissions: { variants: 'auto', publish_drafts: 'auto', ads_stop_loss: 'approve', ads_scale_up: 'approve' },
      limits: { variants: 3, publish_drafts: 1, ads_stop_loss: 5, ads_scale_up: 3 },
      goals: { monthlyGmv: 30000, minMarginPct: 25, monthlyTaskCap: 60, direction: '主推夏季女装，越南站为主' },
    },
    runs: [{
      id: runId, day: day(now), trigger: 'daily', startedAt: now - 3600_000, finishedAt: now - 3590_000, status: 'done', usedAi: true,
      counts: { done: 2, pending: 4, blocked: 1 },
      brief: {
        summary: '冰丝防晒袖套越南计划连续 3 天 ROI 1.1，低于保本线 1.6，建议先降预算止损；碎花连衣裙的爆款素材 ROI 3.4，已照它出 3 条变体送审。',
        highlights: [
          { tag: 'loss', text: '冰丝防晒袖套 · 越南连续 3 天 ROI 1.1，低于保本 1.6' },
          { tag: 'winner', text: '碎花连衣裙素材 #A12 ROI 3.4，已照它出 3 条变体' },
          { tag: 'publish', text: '5 条审核通过的成片还没发布' },
        ],
      },
    }],
    proposals: [
      { ...base, id: 'p1', key: 'gmv:down1', tool: 'ads_stop_loss', area: 'ads', title: '降低日预算「冰丝防晒袖套 · 越南」', reason: '近 3 天平均 ROI 1.1，目标 ROI 2，保本 ROI 1.6，预算用了 92%，出单 14。', change: { label: '日预算', from: '80', to: '68' }, guard: 'GMV MAX 改之前、改之后都会核对 TikTok 的实际状态', waitReason: 'suggest_mode', undoable: true, route: '/plugins/tiktok-gmv-max-optimizer', payload: { type: 'gmv', recommendationId: 'down1', reversible: true } },
      { ...base, id: 'p2', key: 'autopilot:stop_loss:p9', tool: 'reminder', area: 'ads', title: '「凉感枕套」投放在亏钱', reason: '近 14 天 ROI 0.9，低于保本 ROI 1.7。', waitReason: 'reminder', undoable: false, route: '/plugins/tiktok-gmv-max-optimizer', payload: { type: 'reminder' } },
      { ...base, id: 'p3', key: 'autopilot:publish_approved:all', tool: 'publish_drafts', area: 'publish', title: '把 5 条审核通过的成片送进「视频发布」', reason: '这些成片已经审核通过但还没发布。会在「视频发布」建好草稿（不会自动提交）。', guard: '只建发布草稿，不会自动提交', waitReason: 'suggest_mode', undoable: false, payload: { type: 'reminder' } },
      { ...base, id: 'p4', key: 'autopilot:more_content:7100000000000000003', tool: 'variants', area: 'content', title: '给「凉感枕套」补几条投放素材', reason: '近 3 天在投素材只有 1 条，少于 3 条，素材不够轮换。照花费最高的「开箱」做变体。', guard: '亏钱的商品不补；同一条素材 3 天内不重复', waitReason: 'over_limit', undoable: false, payload: { type: 'reminder' } },
    ],
    actions: [
      { id: 'a1', at: now - 3595_000, runId, key: 'autopilot:scale_winner:7100000000000000002', tool: 'variants', title: '照爆款「#A12 上身展示」多做几条', reason: '「#A12」ROI 3.4，比商品平均 2.1 高，已出 38 单。', by: 'auto', status: 'done', result: '已出片，去审核收件箱看' },
      { id: 'a2', at: now - 3594_000, runId, tool: 'ads_scale_up', title: '提高日预算「碎花连衣裙 · 泰国」', reason: '利润率 12%，低于你设的底线 25%，不建议加预算', change: { label: '日预算', from: '120', to: '138' }, by: 'blocked', status: 'blocked', result: '利润率 12%，低于你设的底线 25%，不建议加预算' },
      { id: 'a3', at: now - 26 * 3600_000, tool: 'ads_stop_loss', title: '暂停计划「凉感枕套 · 泰国」', reason: '近 3 天平均 ROI 0.8，保本 ROI 1.7。', change: { label: '计划状态', from: '投放中', to: '暂停' }, by: 'approved', status: 'done', result: 'GMV MAX 已改好，并核对了 TikTok 上的实际状态', undo: { kind: 'gmv_rollback', recommendationId: 'x', until: now + 6 * 86400_000 } },
    ],
    skipped: [],
    alerts: [
      { id: 'al1', key: 'gmv:k1', at: now - 1800_000, kind: 'ads_loss', level: 'critical', title: '「冰丝防晒袖套 · 越南」在亏钱', detail: '近 3 天 ROI 1.10，低于保本 1.60', route: '/plugins/tiktok-gmv-max-optimizer' },
      { id: 'al2', key: 'paused:variants', at: now - 1700_000, kind: 'tool_paused', level: 'warning', title: '「出素材变体」连续出错，已改成等你批准', detail: '最近连续 3 次没做成（出片服务不可用）。24 小时内这类事都先等你批准。' },
    ],
    checks: [{ at: now - 1800_000, found: 2, alerts: 2 }, { at: now - 5400_000, found: 0, alerts: 0 }],
    paused: { variants: { at: now - 1700_000, until: now + 20 * 3600_000, reason: '最近连续 3 次没做成（出片服务不可用）' } },
    reviews: [{
      id: 'rv1', week: day(now - 86400_000 * ((new Date(now).getDay() + 6) % 7)), at: now - 7200_000, usedAi: true,
      summary: '上周店长做成 9 件事，你拒绝 2 件；投放 GMV 涨了 18%，ROI 从 3.9 到 4.3。补素材有 3 件失败，原因是出片服务不可用。',
      wins: ['爆款 #A12 的 3 条变体都过审，ROI 4.1'], problems: ['3 件补素材失败'], lessons: ['出片失败先查服务再补', '凉感枕套亏钱时先止损，不补素材'], nextWeek: ['先修出片服务'],
      numbers: { done: 6, approved: 3, skipped: 2, failed: 3, blocked: 1, adGmv: 253643948, adCost: 53604664, prevAdGmv: 214000000, prevAdCost: 54800000 },
    }],
    lessons: ['出片失败先查服务再补', '凉感枕套亏钱时先止损，不补素材'],
    chat: [],
  }
}

/** Polls the AI manager state in the app until the check passes (waitForFunction does not await async predicates reliably). */
async function waitForState(page, check, timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs
  for (;;) {
    const state = await page.evaluate(() => window.api.contentHub.aiManagerState())
    if (check(state)) return state
    if (Date.now() > until) throw new Error(`AI manager state did not settle: ${JSON.stringify({ running: state.running, latestRun: state.latestRun?.status, pending: state.pending.length, actions: state.actions.slice(0, 3) })}`)
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-ai-manager-ui-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  await writeFile(join(dataDir, 'db', 'ai-manager.json'), JSON.stringify(seed(Date.now())), 'utf8')
  const errors = []
  let app
  try {
    app = await electron.launch({
      args: ['.'],
      cwd: join(__dirname, '..'),
      env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir },
    })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/home' })

    const noRawKeys = async (selector) => {
      const text = await page.locator(selector).innerText()
      assert.ok(!/aiManager\./.test(text), `no untranslated keys in ${selector}`)
      return text
    }
    const noOverflow = async (selector) => {
      const overflow = await page.locator(selector).evaluate((node) => node.scrollWidth - node.clientWidth)
      assert.ok(overflow <= 1, `${selector} does not overflow (${overflow}px)`)
    }

    // Home: the card replaces the pipeline strip and the daily panel.
    await page.waitForSelector('[data-testid="ai-manager-card"]')
    await page.waitForFunction(() => document.querySelector('[data-testid="ai-manager-pending-count"]')?.textContent?.trim() === '4')
    assert.equal(await page.locator('[data-testid="home-autopilot"]').count(), 0, 'the old pipeline strip is gone')
    assert.equal(await page.locator('[data-testid="autopilot-daily"]').count(), 0, 'the old daily panel is gone')
    const card = await noRawKeys('[data-testid="ai-manager-card"]')
    for (const label of ['AI 店长', '今日简报', '亏钱', '等你批准', '全部同意', '一条龙出片']) assert.ok(card.includes(label), `card shows ${label}`)
    await noOverflow('[data-testid="ai-manager-card"]')
    await page.locator('[data-testid="ai-manager-card"]').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, '01-home-card.png') })
    // Sidebar entry with the pending badge
    const nav = page.locator('a[href="#/ai-manager"], .vg-nav__item:has-text("AI 店长")').first()
    assert.ok(await nav.count(), 'sidebar has the AI manager entry')

    // Overview: alerts strip, weekly review with lessons, hourly checks in the timeline
    await page.locator('[data-testid="ai-manager-card"] button:has-text("打开 AI 店长")').click()
    await page.waitForSelector('[data-testid="ai-manager-alerts"]')
    await page.locator('[data-testid="ai-manager-more-toggle"]').click()
    await page.locator('[data-testid="ai-manager-brief-more"]').click()
    const overviewText = await noRawKeys('[data-testid="ai-manager-page"]')
    for (const label of ['2 件事要注意', '在亏钱', '每周复盘', '学到', '出片失败先查服务再补', '每小时巡检', '不花点数', '问店长']) assert.ok(overviewText.includes(label), `overview shows ${label}`)
    await noOverflow('[data-testid="ai-manager-page"]')
    await page.screenshot({ path: join(shots, '02a-overview-phase2.png'), fullPage: true })
    await page.locator('[data-testid="ai-manager-alert-ads_loss"] button:has-text("知道了")').click()
    await waitForState(page, (state) => state.alerts.length === 1)
    // Ask the manager: no model configured in this profile, so the answer is an error message, but the chat works
    await page.locator('[data-testid="ai-manager-chat-input"]').fill('这周为什么掉量？')
    await page.locator('[data-testid="ai-manager-chat-send"]').click()
    await waitForState(page, (state) => !state.asking && state.chat.length === 2)
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="ai-manager-chat"] .aim-chat__msg').length === 2)
    await page.locator('[data-testid="ai-manager-review"]').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, '02b-review-chat.png') })
    await page.evaluate(() => { window.location.hash = '#/home' })
    await page.waitForSelector('[data-testid="ai-manager-card-alerts"]')

    // Approvals
    await page.locator('[data-testid="ai-manager-card"] button:has-text("逐条看")').click()
    await page.waitForSelector('[data-testid="ai-manager-approvals"]')
    const approvals = await noRawKeys('[data-testid="ai-manager-page"]')
    for (const label of ['降低日预算', '日预算', '68', '只建议模式', '超出今天上限', '提醒', '7 天内可撤销']) assert.ok(approvals.includes(label), `approvals show ${label}`)
    await noOverflow('[data-testid="ai-manager-page"]')
    await page.screenshot({ path: join(shots, '02-approvals.png'), fullPage: true })
    // A reminder is acknowledged
    await page.locator('[data-testid="ai-manager-proposal-reminder"] button:has-text("知道了")').click()
    await waitForState(page, (state) => state.pending.filter((item) => item.status === 'pending').length === 3)
    await page.waitForFunction(() => document.querySelector('[data-testid="ai-manager-tab-approvals"] .vg-count')?.textContent?.trim() === '3')

    // Overview
    await page.locator('[data-testid="ai-manager-tab-overview"]').click()
    await page.waitForSelector('[data-testid="ai-manager-summary"]')
    await page.locator('[data-testid="ai-manager-brief-more"]').click()
    const overview = await noRawKeys('[data-testid="ai-manager-page"]')
    assert.match(await page.locator('[data-testid="ai-manager-data-note"]').innerText(), /本月还没有投放数据/)
    for (const label of ['本月投放 GMV', '30,000', '今日简报', 'AI 排的优先级', '今天的运行', '每日计划']) assert.ok(overview.includes(label), `overview shows ${label}`)
    await noOverflow('[data-testid="ai-manager-page"]')
    await page.screenshot({ path: join(shots, '03-overview.png'), fullPage: true })

    // Activity
    await page.locator('[data-testid="ai-manager-tab-log"]').click()
    await page.waitForSelector('[data-testid="ai-manager-log"]')
    await page.locator('[data-testid="ai-manager-log"] .aim-log__filter').nth(1).click()
    const log = await noRawKeys('[data-testid="ai-manager-page"]')
    for (const label of ['自动', '被护栏拦下', '你批准的', '撤销', '利润率 12%']) assert.ok(log.includes(label), `log shows ${label}`)
    await page.screenshot({ path: join(shots, '04-log.png'), fullPage: true })

    // Goals: save a new GMV goal
    await page.locator('[data-testid="ai-manager-tab-goals"]').click()
    await page.waitForSelector('[data-testid="ai-manager-goals"]')
    await noRawKeys('[data-testid="ai-manager-page"]')
    await page.locator('[data-testid="ai-manager-goal-gmv"]').fill('45000')
    await page.locator('[data-testid="ai-manager-goal-save"]').click()
    await waitForState(page, (state) => state.settings.goals.monthlyGmv === 45000)
    await page.screenshot({ path: join(shots, '05-goals.png'), fullPage: true })

    // Settings: advanced permissions
    await page.locator('[data-testid="ai-manager-tab-settings"]').click()
    await page.waitForSelector('[data-testid="ai-manager-settings"]')
    await page.locator('.aim-set__adv summary').click()
    assert.ok(await page.locator('[data-testid="ai-manager-paused-variants"]').count(), 'paused tool is listed')
    await page.locator('[data-testid="ai-manager-paused-variants"] button').click()
    await waitForState(page, (state) => !state.paused.variants)
    await page.locator('[data-testid="ai-manager-hourly"]').waitFor()
    await page.locator('[data-testid="ai-manager-perm-ads_stop_loss-auto"]').click()
    await waitForState(page, (state) => state.settings.permissions.ads_stop_loss === 'auto')
    await noRawKeys('[data-testid="ai-manager-page"]')
    await noOverflow('[data-testid="ai-manager-page"]')
    await page.screenshot({ path: join(shots, '06-settings.png'), fullPage: true })

    // Narrow window
    await page.setViewportSize({ width: 900, height: 900 }).catch(() => undefined)
    await page.locator('[data-testid="ai-manager-tab-overview"]').click()
    await page.waitForSelector('[data-testid="ai-manager-summary"]')
    await noOverflow('[data-testid="ai-manager-page"]')
    await page.screenshot({ path: join(shots, '07-overview-narrow.png'), fullPage: true })

    const relevant = errors.filter((text) => !/favicon|DevTools|Autofill|net::ERR|Failed to load resource/i.test(text))
    assert.deepEqual(relevant, [], 'no page errors')
    console.log(`ai-manager ui e2e passed, screenshots in ${shots}`)
  } finally {
    await app?.close().catch(() => undefined)
    if (!process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => { console.error(error); process.exit(1) })
