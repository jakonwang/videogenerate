/**
 * 实况图（参考图 → 实况）桌面端界面回归：选商品、选参考图、创建任务，等本地模拟生成打包完成，
 * 在「库」里勾选并导出，检查成片视频被复制到选的目录、卡片菜单里能打开所在文件夹。
 *
 * 不登录云端、不调真实模型：用关授权的构建 + 临时数据目录，凭据里打开 allowMockWhenNoKey 走本地模拟。
 * 用法：VG_LICENSE_MODE=off npx electron-vite build && node test/live-photo-desktop.e2e.cjs [截图目录]
 */
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { _electron: electron } = require('playwright')
const ffmpeg = require('ffmpeg-static')

const ROOT = path.resolve(__dirname, '..')
const PRODUCT_NAME = 'Live Photo Smoke Product'

async function waitFor(condition, timeoutMs, intervalMs = 250) {
  const startedAt = Date.now()
  while (Date.now() - startedAt < timeoutMs) {
    const value = await condition()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  throw new Error(`Timed out after ${timeoutMs}ms`)
}

async function openLivePhoto(page) {
  await page.evaluate(() => { window.location.hash = '#/plugins/live-photo-generator' })
  await page.waitForSelector('[data-testid="live-photo-page"]', { timeout: 30000 })
}

async function useMockGeneration(page) {
  await page.evaluate(async () => {
    const current = await window.api.clone.getModelCredentials()
    const off = (hub) => ({ ...(hub || {}), enabled: false, apiKey: '' })
    await window.api.clone.setModelCredentials({
      ...current,
      allowMockWhenNoKey: true,
      imageProviderPrimary: 'openai',
      openaiApiKey: '',
      seedanceApiKey: '',
      grsaiApiKey: '',
      klingApiKey: '',
      ai666Hub: off(current.ai666Hub),
      vectorEngineHub: off(current.vectorEngineHub),
      xibapiHub: off(current.xibapiHub),
      apifoxHub: off(current.apifoxHub),
    })
  })
}

async function seedProduct(page, imagePath) {
  return await page.evaluate(async ({ inputPath, name }) => {
    const created = await window.api.products.upsert({
      name,
      type: 'general',
      images: [{ id: `img-${Date.now()}`, productId: 'pending', filePath: inputPath, fileName: 'live-photo-source.png', fileSize: 1, createdAt: Date.now(), updatedAt: Date.now(), isCover: true }],
      coverImagePath: inputPath,
      analysisBoardPath: inputPath,
      analysisBoardStatus: 'done',
      canonicalSourcePath: inputPath,
      canonicalSourceStatus: 'done',
    })
    return created.id
  }, { inputPath: imagePath, name: PRODUCT_NAME })
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'videogen-live-photo-desktop-'))
  const userDataDir = path.join(root, 'userData')
  const dataDir = path.join(userDataDir, '.videogenerate')
  const exportDir = path.join(root, 'export')
  const shots = process.argv[2] || path.join(root, 'shots')
  for (const dir of [dataDir, exportDir, shots]) fs.mkdirSync(dir, { recursive: true })
  const testImage = path.join(root, 'reference.png')
  execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=720x1280', '-frames:v', '1', testImage], { stdio: 'ignore' })

  let app
  try {
    app = await electron.launch({
      args: ['.'],
      cwd: ROOT,
      env: {
        ...process.env,
        VG_APP_ENV: 'development',
        VG_ALLOW_MOCK_GENERATION: 'true',
        VIDEOGENERATE_USER_DATA_DIR: userDataDir,
        VIDEOGENERATE_DATA_DIR: dataDir,
      },
    })
    const page = await app.firstWindow()
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')

    await useMockGeneration(page)
    const productId = await seedProduct(page, testImage)
    // 重新加载，让页面读到刚预置的商品和凭据
    await page.reload({ waitUntil: 'domcontentloaded' })
    await openLivePhoto(page)
    await page.screenshot({ path: path.join(shots, '01-live-photo-home.png') })

    await page.evaluate(({ image, dir }) => {
      window.__VG_TEST_pickFiles = async () => [image]
      window.__VG_TEST_pickDir = async () => dir
    }, { image: testImage, dir: exportDir })

    // 选商品 → 选参考图
    // 打开先看任务与成片，点「新建」才是表单
    await page.click('[data-testid="live-photo-tab-reference"]')
    await page.click('[data-testid="live-photo-product-select"]')
    await page.locator('.product-dialog__card').filter({ hasText: PRODUCT_NAME }).first().click()
    await page.locator('[data-testid="live-photo-pick-reference"]').first().click()
    await page.waitForFunction(() => {
      const input = document.querySelector('[data-testid="live-photo-reference-path"]')
      return Boolean(input && String(input.value || '').trim())
    }, null, { timeout: 30000 })
    await page.screenshot({ path: path.join(shots, '02-reference-picked.png') })

    // 创建后自动切到「库」，出现一张任务卡
    await page.click('[data-testid="live-photo-create-reference"]')
    const card = page.locator('[data-testid^="live-photo-item-"]').first()
    await card.waitFor({ timeout: 30000 })
    const itemId = String(await card.getAttribute('data-testid')).replace('live-photo-item-', '')
    assert.ok(itemId, 'expected a created Live Photo item')
    const created = await page.evaluate(async (id) => (await window.api.livePhoto.list()).find((item) => item.id === id), itemId)
    assert.equal(created.productId, productId, 'item belongs to the picked product')
    assert.match(String(created.sourceType), /^reference/, 'item comes from the reference flow')
    await page.screenshot({ path: path.join(shots, '03-item-created.png') })

    await waitFor(
      () => page.evaluate(async (id) => (await window.api.livePhoto.list()).some((item) => item.id === id && item.packagingStatus === 'completed'), itemId),
      120000,
    )

    // 勾选卡片 → 批量栏出现「导出选中」
    await page.locator(`[data-testid="live-photo-item-${itemId}"] .lpc__check`).click()
    await page.waitForFunction((id) => document.querySelector(`[data-testid="live-photo-select-${id}"]`)?.checked, itemId, { timeout: 30000 })
    const exportButton = page.locator('[data-testid="live-photo-export-selected"]')
    await exportButton.waitFor({ timeout: 30000 })
    await exportButton.click()

    const exported = await waitFor(
      () => page.evaluate(async (id) => (await window.api.livePhoto.list()).find((item) => item.id === id && item.exportBundlePath) || null, itemId),
      90000,
    ).catch(async (error) => {
      const debug = await page.evaluate(async (id) => ({
        notice: document.querySelector('[data-testid="live-photo-notice"]')?.textContent || '',
        error: document.querySelector('[data-testid="live-photo-error"]')?.textContent || '',
        item: (await window.api.livePhoto.list()).find((item) => item.id === id) || null,
      }), itemId)
      console.error('[live-photo-desktop] export debug:', JSON.stringify(debug, null, 2))
      throw error
    })
    await page.screenshot({ path: path.join(shots, '04-item-exported.png') })

    // 导出 = 把成片视频复制到选的目录（文件名带商品名和任务号）
    const exportedPath = String(exported.exportBundlePath)
    assert.equal(path.dirname(exportedPath), exportDir, `exported into the picked directory: ${exportedPath}`)
    assert.ok(fs.statSync(exportedPath).size > 0, 'exported video is not empty')
    assert.ok(path.basename(exportedPath).includes(PRODUCT_NAME), `file name carries the product name: ${exportedPath}`)
    const exportedFiles = fs.readdirSync(exportDir)
    await page.waitForFunction(() => /1/.test(document.querySelector('[data-testid="live-photo-notice"]')?.textContent || ''), null, { timeout: 10000 })

    // 卡片「更多」菜单里能打开所在文件夹
    await page.locator(`[data-testid="live-photo-more-${itemId}"]`).click()
    const revealButton = page.locator(`[data-testid="live-photo-reveal-${itemId}"]`)
    await revealButton.waitFor({ timeout: 10000 })
    assert.equal(await revealButton.isDisabled(), false, 'reveal menu entry is enabled')

    console.log(`live photo desktop e2e: ok (${exportedFiles.length} file exported, screenshots in ${shots})`)
  } finally {
    await app?.close().catch(() => undefined)
    if (!process.argv[2]) fs.rmSync(root, { recursive: true, force: true })
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('[live-photo-desktop] failed:', error)
  process.exit(1)
})
