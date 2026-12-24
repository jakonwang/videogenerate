/**
 * 视频发布页：各种窗口大小下，勾选视频后列表还能露出几行。列表、账号都是假的，不发任何东西。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/publish-layout.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

/** 每种窗口大小至少要完整露出的行数 */
const SIZES = [[1280, 720, 3], [1366, 768, 4], [1480, 920, 6], [1920, 1080, 8]]

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-publish-layout-'))
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'publish-layout')
  await mkdir(shots, { recursive: true })
  const errors = []
  const low = []
  const app = await electron.launch({ args: [repo], cwd: root, env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ ipcMain }) => {
      const stub = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn) }
      const tasks = Array.from({ length: 12 }, (_, i) => ({
        id: `t${i}`, sourceVideoPath: `D:/videos/pearl-${i}.mp4`, accountUid: 'acc-main', accountName: '主号 @pearl.shop', videoTitle: i % 3 ? `Pearl drop earrings ${i}` : '', description: i % 2 ? 'Everyday look' : '',
        productId: i % 4 ? '172900000000' : '', productTitle: i % 4 ? 'Pearl drop earrings with zircon' : '', state: i === 5 ? 'failed' : 'draft', createdAt: Date.now() - i * 1000, updatedAt: Date.now() - i * 1000,
        ...(i === 2 ? { variant: { status: 'failed', error: 'x' } } : {}), ...(i === 3 ? { localize: { status: 'failed', error: 'x', language: 'vi' } } : {}),
      }))
      Object.assign(tasks[0], { localProductId: 'style-a' }); Object.assign(tasks[4], { localProductId: 'style-a' })
      stub('products:list', async () => [{ id: 'style-a', name: '蝴蝶结耳环', type: 'earring' }])
      stub('plugin:tiktokPublisher:credentialStatus', async () => ({ configured: true, masked: 'test...stub' }))
      stub('plugin:tiktokPublisher:connections', async () => [{ uid: 'acc-main', name: '主号 @pearl.shop' }])
      stub('plugin:tiktokPublisher:productsPage', async () => ({ items: [{ id: '172900000000', title: 'Pearl drop earrings with zircon' }] }))
      for (const name of ['listTasks', 'refresh']) stub(`plugin:tiktokPublisher:${name}`, async () => tasks)
    })
    page.setDefaultTimeout(12_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/publish' })
    const rows = page.locator('.pub-table__body .pub-row')
    // 「待发布」不含失败的那条，看全部 12 条
    await page.locator('.pub-bar .vg-tabs__btn', { hasText: '全部' }).click()
    await rows.nth(11).waitFor()
    // 按商品筛选：弹窗选商品，再改回全部
    const productFilter = page.locator('.pub-filters__product')
    await productFilter.locator('button').click()
    await page.locator('.product-dialog__card', { hasText: 'Pearl drop earrings' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.pub-table__body .pub-row').length === 9)
    await productFilter.locator('button').click()
    await page.locator('[data-testid="product-dialog-all"]').click()
    await rows.nth(11).waitFor()
    // 从成片库送来的视频还没选店铺商品，也能按款式筛出来
    await productFilter.locator('button').click()
    await page.locator('.product-dialog__card', { hasText: '蝴蝶结耳环' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.pub-table__body .pub-row').length === 2)
    await productFilter.locator('button').click()
    await page.locator('[data-testid="product-dialog-all"]').click()
    await rows.nth(11).waitFor()
    for (const i of [1, 2, 3]) await rows.nth(i).locator('input[type=checkbox]').check()
    for (const [width, height, want] of SIZES) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(250)
      const got = await page.evaluate(() => {
        const box = document.querySelector('.pub-table__body').getBoundingClientRect()
        const high = (selector) => Math.round(document.querySelector(selector)?.getBoundingClientRect().height || 0)
        const wide = [...document.querySelectorAll('.pub-main, .pub-bar, .pub-filters, .pub-selbar, .pub-head')].filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className)
        return { rows: [...document.querySelectorAll('.pub-table__body .pub-row')].filter((row) => { const r = row.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1 }).length, table: Math.round(box.height), row: high('.pub-table__body .pub-row'), head: high('.pub-head'), bar: high('.pub-bar'), filters: high('.pub-filters'), selbar: high('.pub-selbar'), wide }
      })
      console.log(`${width}x${height}`, JSON.stringify(got))
      await page.screenshot({ path: join(shots, `${width}x${height}.png`) })
      if (got.rows < want || got.wide.length) low.push(`${width}x${height}: ${got.rows}/${want} ${got.wide}`)
    }
    // 「更多」「发布连接」：点开、点别处收起；检查结果说得出来
    await page.setViewportSize({ width: 1366, height: 768 })
    const more = page.locator('[data-testid="publish-more"]')
    await more.click()
    await page.screenshot({ path: join(shots, 'more.png') })
    await page.locator('.pub-head h1').click()
    await page.locator('.pub-selbar .vg-menu').waitFor({ state: 'detached' })
    await page.locator('[data-testid="publish-connections"]').click()
    await page.screenshot({ path: join(shots, 'connections.png') })
    await page.locator('[data-testid="geelark-open"]').click()
    await page.locator('.vg-backdrop').last().waitFor()
    await page.keyboard.press('Escape')
    await page.evaluate(() => document.querySelector('.vg-backdrop .vg-icon-btn')?.click())
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('plugin:tiktokPublisher:precheck')
      ipcMain.handle('plugin:tiktokPublisher:precheck', async () => { throw new Error('网络不通') })
    })
    await more.click()
    await page.getByText('检查能不能发布').click()
    await page.locator('.pub-precheck').waitFor()
    assert.equal((await page.locator('.pub-alert').innerText()).trim(), '网络不通')
    await page.screenshot({ path: join(shots, 'checked.png') })
    assert.deepEqual(errors, [])
    assert.deepEqual(low, [])
    console.log(`publish-layout e2e passed; screenshots in ${shots}`)
  } finally {
    await app.close().catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
