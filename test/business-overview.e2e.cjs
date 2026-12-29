/**
 * Opens the 数据概览 page in the built Electron app with seeded ads / creators / product data
 * and checks that the headline, KPIs, problem / growth / to-do columns and the pipeline render.
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/business-overview.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtemp, mkdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-overview-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'business-overview')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  const env = { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir }
  execFileSync(process.execPath, [join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(repo, 'test', 'business-overview.seed.ts')], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

  const errors = []
  let app
  try {
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: repo, env })
    const page = await app.firstWindow()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error' && /overview|insights|i18n|intlify|contentHub/i.test(message.text())) errors.push(message.text()) })
    await page.setViewportSize({ width: 1480, height: 960 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/insights' })

    const headline = page.locator('[data-testid="overview-headline"]')
    await headline.waitFor({ state: 'visible' })
    assert.match(await headline.innerText(), /投放 GMV/)
    assert.match(await headline.innerText(), /USD/)

    const kpis = page.locator('[data-testid="overview-kpis"]')
    assert.match(await kpis.innerText(), /其中投放/)
    assert.match(await kpis.innerText(), /▼ 35%/) // 1820 vs 2800
    assert.match(await kpis.innerText(), /其中达人/)

    await page.locator('[data-testid="overview-signals-toggle"]').click()
    const signals = page.locator('[data-testid="overview-signals"]')
    const text = await signals.innerText()
    for (const pattern of [/投放 GMV 下滑/, /花费涨了/, /个计划在花钱但没出单/, /项链测款/, /在投放但没有新素材|主力素材(疲劳|约 \d+ 天后撑不住|已跌破)/, /跑出爆款素材|有达人视频在出单/, /寄样申请待审核/]) {
      assert.match(text, pattern)
    }
    await page.screenshot({ path: join(shots, '01-overview.png'), fullPage: true })

    // Clicking a problem opens the module that can fix it.
    await signals.locator('.dash-signal', { hasText: '投放 GMV 下滑' }).locator('.dash-signal__main').click()
    await page.waitForFunction(() => window.location.hash.includes('tiktok-gmv-max-optimizer'))
    // 直达拖累的那个计划：只看它一个，并打开它的详情；地址参数用完就去掉
    const focus = page.locator('[data-testid="gmv-focus"]')
    await focus.waitFor({ state: 'visible' })
    const campaigns = page.locator('[data-testid="gmv-campaigns-page"]')
    await campaigns.getByText('耳环主推').first().waitFor({ state: 'visible' })
    assert.equal(await campaigns.getByText('项链测款').count(), 0)
    assert.ok(!(await page.evaluate(() => window.location.hash)).includes('campaigns='))
    await page.screenshot({ path: join(shots, '01b-ads-one-campaign.png') })
    await page.keyboard.press('Escape')
    // 已经在投放页时再跳：换成另一个计划；动了筛选、点「看全部」就回到平常
    await page.evaluate(() => { window.location.hash = '#/plugins/tiktok-gmv-max-optimizer?campaigns=camp-1,camp-2&days=7' })
    await campaigns.getByText('项链测款').first().waitFor({ state: 'visible' })
    assert.match(await focus.innerText(), /这 2 个计划/)
    await page.screenshot({ path: join(shots, '01c-ads-two-campaigns.png') })
    await page.locator('[data-testid="gmv-focus-all"]').click()
    await focus.waitFor({ state: 'detached' })
    // 只看某个商品；投放里没有它就说没有，不摆别的商品
    await page.evaluate(() => { window.location.hash = '#/plugins/tiktok-gmv-max-optimizer?productId=NOT-THERE' })
    await page.locator('[data-testid="gmv-growth-workspace"]').waitFor({ state: 'visible' })
    await page.waitForFunction(() => /没有这个商品/.test(document.querySelector('[data-testid="gmv-focus"]')?.textContent || ''))
    await page.screenshot({ path: join(shots, '01d-ads-product.png') })

    /** 回到总览，把全部提醒展开 */
    const showSignals = async () => {
      const toggle = page.locator('[data-testid="overview-signals-toggle"]')
      await toggle.waitFor({ state: 'visible' })
      if (!(await signals.isVisible().catch(() => false))) await toggle.click()
      await signals.waitFor({ state: 'visible' })
    }
    // 有人看没人买：落到店铺商品的同名筛选，条数一样
    await page.evaluate(() => { window.location.hash = '#/insights' })
    await showSignals()
    await signals.locator('.dash-signal', { hasText: '2 个商品有人看、没人买' }).locator('.dash-signal__main').click()
    await page.waitForFunction(() => window.location.hash.includes('/launch') && window.location.hash.includes('filter=nosale'))
    await page.getByText('没人买二').first().waitFor({ state: 'visible' })
    assert.equal(await page.getByText('卖得动').count(), 0)
    assert.equal(await page.getByText('没什么人看').count(), 0)
    await page.screenshot({ path: join(shots, '01e-nosale.png') })

    // 达人没回消息：落到消息页「没回」，回过的不在里面
    await page.evaluate(() => { window.location.hash = '#/insights' })
    await showSignals()
    await signals.locator('.dash-signal', { hasText: '2 个达人的消息还没回' }).locator('.dash-signal__main').click()
    await page.getByText('creator_2').first().waitFor({ state: 'visible' })
    assert.equal(await page.getByText('creator_3').count(), 0)
    await page.screenshot({ path: join(shots, '01f-replies.png') })

    // Home shows the short version: four numbers, the top three problems, a link to the full page.
    await page.evaluate(() => { window.location.hash = '#/home' })
    const pulse = page.locator('[data-testid="home-pulse"]')
    await pulse.waitFor({ state: 'visible' })
    const pulseText = await pulse.innerText()
    assert.match(pulseText, /投放 GMV/)
    assert.match(pulseText, /▼ 35%/)
    await pulse.screenshot({ path: join(shots, '02-home-pulse.png') })

    // The daily brief now carries the business problems too, ahead of the content items.
    const brief = page.locator('[data-testid="home-brief"]')
    await brief.getByText('投放 GMV 下滑').first().waitFor({ state: 'visible' })
    await page.locator('[data-testid="home-brief-more"]').click()
    assert.match(await brief.innerText(), /个计划在花钱但没出单/)
    await brief.screenshot({ path: join(shots, '03-daily-brief.png') })
    await page.locator('[data-testid="home-pulse-all"]').click()
    await page.waitForFunction(() => window.location.hash.includes('/insights'))

    assert.deepEqual(errors, [])
    console.log(`business overview e2e passed; screenshots in ${shots}`)
  } finally {
    await app?.close().catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
