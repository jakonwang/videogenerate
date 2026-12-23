/**
 * 设置 → 体检与自动化 → 手机审核：默认关、没填应用时只显示第一步；填错应用要有中文提示，密钥不回显。
 * 会用一组假的编号真连一次飞书（只为看报错），不发任何消息。
 * Usage: npx electron-vite build && node test/chat-approval-ui.e2e.cjs [screenshotDir] [mainEntry]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, readFile, readdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-chat-approval-'))
  const shots = process.argv[2] || join(root, 'shots')
  const dataDir = join(root, 'data')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  let app
  try {
    app = await electron.launch({ args: [process.argv[3] || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/settings?section=automation' })
    const card = page.locator('[data-testid="phone-approval"]')
    await card.waitFor({ timeout: 60_000 })
    await page.locator('[data-testid="phone-approval-setup"]').waitFor({ timeout: 30_000 })
    const first = await page.evaluate(() => window.api.chatApproval.status())
    assert.deepEqual([first.link, first.settings.enabled, first.secretSet], ['off', false, false])
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'phone-setup.png') })
    await card.locator('input').nth(0).fill('cli_0000000000000000')
    await card.locator('input[type="password"]').fill('not-a-real-secret-0000')
    await card.locator('button[type="submit"]').click()
    let status
    for (let i = 0; i < 80; i += 1) {
      status = await page.evaluate(() => window.api.chatApproval.status())
      if (status.link === 'error') break
      await page.waitForTimeout(250)
    }
    console.log('status', JSON.stringify(status))
    assert.equal(status.link, 'error')
    assert.ok(!JSON.stringify(status).includes('not-a-real'))
    await page.waitForTimeout(3500)
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'phone-error.png') })
    // 硬盘上也不能有明文
    for (const file of await readdir(dataDir, { recursive: true })) if (/chat-approval.*\.json/.test(file)) assert.ok(!(await readFile(join(dataDir, file), 'utf8')).includes('not-a-real'), file)
    const cleared = await page.evaluate(() => window.api.chatApproval.disconnect())
    assert.deepEqual([cleared.link, cleared.secretSet], ['off', false])
    assert.deepEqual(errors, [])
    console.log('chat-approval-ui ok', shots)
  } finally {
    await app?.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
