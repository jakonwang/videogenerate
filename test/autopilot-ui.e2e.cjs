/**
 * Drives the built Electron app through the autopilot entry points:
 * workbench AI manager card (pipeline link) → autopilot recipe form → plan card (not approved, so no model is called).
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/autopilot-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-autopilot-ui-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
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

    // Workbench: the pipeline strip was folded into the AI manager card; its start link stays there.
    await page.waitForSelector('[data-testid="ai-manager-card"]')
    assert.equal(await page.locator('[data-testid="home-autopilot"]').count(), 0, 'the old pipeline strip is gone')
    const link = await page.locator('[data-testid="home-autopilot-start"]').innerText()
    assert.ok(link.includes('一条龙出片'), 'the card keeps the end-to-end pipeline entry')
    await page.screenshot({ path: join(shots, '01-home-autopilot.png') })

    // Start autopilot: with no research scheme the form falls back to the product library.
    await page.evaluate(async () => await window.api.products.upsert({ name: '珍珠耳环 Pearl', type: 'earring' }))
    await page.locator('[data-testid="home-autopilot-start"]').click()
    await page.waitForSelector('[data-testid="ai-recipe-submit"]')
    const form = page.locator('.ai-recipe-form')
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.ai-recipe-form .vg-chip')).some((node) => node.textContent.includes('珍珠耳环')))
    const formText = await form.innerText()
    for (const label of ['全自动打爆', '商品从哪里来', '参考爆款视频', '每个商品参考几条爆款', '成片自动通过审核并生成发布草稿']) {
      assert.ok(formText.includes(label), `form shows ${label}`)
    }
    assert.ok(!/ai\.(fields|recipes)\./.test(formText), 'no untranslated keys in the form')
    assert.ok(!formText.includes('每条间隔'), 'schedule fields stay hidden until auto-approval is on')
    await page.screenshot({ path: join(shots, '02-autopilot-form.png') })

    // Required product is enforced, then the plan card lists the whole pipeline.
    await page.locator('[data-testid="ai-recipe-submit"]').click()
    await page.waitForSelector('.ai-recipe-form .vg-field__error')
    await form.locator('.vg-chip', { hasText: '珍珠耳环' }).click()
    await page.locator('[data-testid="ai-recipe-submit"]').click()
    await page.waitForSelector('[data-testid="ai-plan-approve"]', { timeout: 20000 }).catch(async (error) => {
      await page.screenshot({ path: join(shots, 'failure.png') })
      console.log('ERRORS', errors.join(' | '))
      console.log('PANEL', await page.locator('[data-testid="ai-producer-panel"]').innerText().catch(() => ''))
      throw error
    })
    const steps = await page.locator('[data-testid="ai-plan-card"] .ai-plan__step-title').allInnerTexts()
    assert.equal(steps.length, 8, `plan has 8 steps: ${steps.join(' | ')}`)
    for (const [index, label] of ['系统体检', '商品识别分析', '自动挑选参考爆款', '复刻视频', '分镜送去', '等待出片完成', '送入审核收件箱', '内容复盘'].entries()) {
      assert.ok(steps[index].includes(label), `step ${index + 1} is ${label}, got ${steps[index]}`)
    }
    await page.screenshot({ path: join(shots, '03-autopilot-plan.png') })

    // English UI has no leftover Chinese on the strip.
    await page.locator('[data-testid="ai-panel-close"]').click()
    // English UI: switch the stored language and reload so the English bundle is loaded, like the language menu does.
    await page.evaluate(() => {
      const key = 'videogenerate-app-settings'
      const current = JSON.parse(localStorage.getItem(key) || '{}')
      localStorage.setItem(key, JSON.stringify({ ...current, locale: 'en-US' }))
      window.location.hash = '#/home'
      window.location.reload()
    })
    await page.waitForFunction(() => document.querySelector('[data-testid="ai-manager-card"]')?.textContent.includes('AI Manager'))
    const englishCard = await page.locator('[data-testid="ai-manager-card"]').innerText()
    assert.ok(!/[一-鿿]/.test(englishCard), `no Chinese left in the English AI manager card: ${englishCard}`)
    await page.screenshot({ path: join(shots, '04-home-autopilot-en.png') })

    assert.deepEqual(errors, [], `renderer errors: ${errors.join('\n')}`)
    console.log(`autopilot ui e2e: ok (screenshots in ${shots})`)
  } finally {
    await app?.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
