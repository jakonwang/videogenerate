/**
 * The AI manager in the built Electron app, with real ad data and the real AI producer (the model ranking is
 * switched off so no AI is called): home card → check now → a tiring creative made here becomes a
 * "creative variants" item waiting for approval → approve → a real AI producer run is created and approved
 * on the user's behalf, and the activity log records it.
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/ai-manager-daily.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtemp, mkdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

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
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-ai-manager-daily-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'ai-manager-daily')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  const env = { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir }
  const seedOutput = execFileSync(process.execPath, [join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(repo, 'test', 'profit-runway.seed.ts')], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  const { cloneRef } = JSON.parse(seedOutput.split(/\r?\n/).find((line) => line.startsWith('SEED_RESULT ')).slice('SEED_RESULT '.length))

  const errors = []
  let app
  try {
    app = await electron.launch({ args: ['.'], cwd: repo, env })
    const page = await app.firstWindow()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 1000 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    // The tiring main creative "开箱展示" (cr-b) was made from this clone project.
    await page.evaluate(async ({ ref }) => { await window.api.contentHub.linkContentPerformance({ ref, creativeId: 'cr-b', creativeName: '开箱展示' }) }, { ref: cloneRef })

    await page.evaluate(() => { window.location.hash = '#/home' })
    const card = page.locator('[data-testid="ai-manager-card"]')
    await card.waitFor()
    assert.match(await card.innerText(), /打开后，店长每天看一遍投放数据/)
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, '01-off.png') })

    // Turn it on from the card; keep the default "suggest only" so the item waits for approval. No model call.
    await card.locator('[data-testid="ai-manager-enabled"]').click()
    await card.getByText(/运行中 · 每天 9:00/).waitFor()
    await page.evaluate(async () => { await window.api.contentHub.aiManagerSaveSettings({ useAi: false }) })

    // Check now: runs in the background, the card shows the brief when it is done.
    await card.locator('[data-testid="ai-manager-run"]').click()
    await waitForState(page, (state) => !state.running && state.latestRun?.status === 'done')
    await card.getByText(/按规则排的/).waitFor()
    await page.screenshot({ path: join(shots, '02-brief.png') })

    // The tiring creative became a variants item waiting for approval.
    await card.locator('button:has-text("逐条看")').click()
    const item = page.locator('[data-testid="ai-manager-proposal-variants"]').filter({ hasText: '开箱展示' })
    await item.waitFor()
    const text = await item.innerText()
    assert.match(text, /照「开箱展示」给「珍珠耳环 Pearl」补一批变体/)
    assert.match(text, /跌破底线|撑不住/)
    assert.match(text, /只建议模式/)
    await page.screenshot({ path: join(shots, '03-approvals.png'), fullPage: true })

    // Approve → a real AI producer plan is created for the clone project and approved.
    await item.locator('[data-testid="ai-manager-approve-variants"]').click()
    const state = await waitForState(page, (next) => next.actions.some((action) => action.tool === 'variants' && action.by === 'approved' && action.agentRunId))
    const action = state.actions.find((entry) => entry.tool === 'variants' && entry.by === 'approved')
    // A failed generation (no model configured in this test profile) is not counted against the monthly task cap.
    assert.equal(state.stats.tasksThisMonth, action.status === 'failed' ? 0 : 1, `action ${action.status}: ${action.result}`)
    console.log('approved action:', action.status, action.result)
    const conversations = await page.evaluate(() => window.api.agentOs.listConversations(10))
    const conversation = conversations.find((c) => c.id === action.conversationId)
    assert.ok(conversation, 'the run shows up in the AI producer')
    assert.match(conversation.title, /^自动驾驶 · /)
    const run = await page.evaluate((id) => window.api.agentOs.getRun(id), action.agentRunId)
    assert.notEqual(run.run.status, 'waiting_approval', "approved on the user's behalf")
    assert.equal(run.run.context?.variantOfProjectId ?? run.steps[0]?.input?.variantOfProjectId, cloneRef.slice('clone:'.length))

    // The activity log shows it as approved by you.
    await page.locator('[data-testid="ai-manager-tab-log"]').click()
    await page.locator('[data-testid="ai-manager-log"]').getByText('你批准的').first().waitFor()
    await page.screenshot({ path: join(shots, '04-log.png'), fullPage: true })

    assert.deepEqual(errors, [])
    console.log('ai-manager-daily e2e passed; screenshots in', shots)
  } finally {
    await app?.close().catch(() => undefined)
  }
}

main().catch((error) => { console.error(error); process.exit(1) })
