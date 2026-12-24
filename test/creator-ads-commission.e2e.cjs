/**
 * 达人邀约的广告佣金：店长「设置 → 达人」里先设好 → 手动邀约带出来 → 发之前还能改 → 交上去的内容里有它。
 * 提交那一步拦在本机，不会真发。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/creator-ads-commission.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { _electron: electron } = require('playwright')

const SHOP = 'e2e-shop-1'

function seed(dir) {
  const now = Date.now()
  const hub = new DatabaseSync(join(dir, 'tiktok-creator-hub.sqlite'))
  hub.exec(`
    CREATE TABLE IF NOT EXISTS ch_shops (id TEXT PRIMARY KEY, shop_id TEXT, updated_at INTEGER NOT NULL, cookie_encrypted TEXT, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ch_pool (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, last_seen_at INTEGER NOT NULL, payload TEXT NOT NULL);
  `)
  const shop = { id: SHOP, name: 'E2E Jewelry VN', region: 'VN', shopId: '7000000000000000001', loginState: 'valid', cookieImportedAt: now, lastSyncAt: now, createdAt: now, updatedAt: now }
  hub.prepare('INSERT INTO ch_shops (id, shop_id, updated_at, cookie_encrypted, payload) VALUES (?, ?, ?, NULL, ?)').run(SHOP, shop.shopId, now, JSON.stringify(shop))
  const creator = {
    id: `${SHOP}:7490000000000000001`, shopId: SHOP, creatorId: '7490000000000000001', handle: 'alice', nickname: 'Alice', region: 'VN', followers: 4200, level: 5, gmv: 12000000, gmvRange: '1M₫+', unitsSold: 900, avgViews: 8000, medianViews: 900, engagementRate: 0.012, liveAvgViewers: 0, topGender: { key: 'Female', share: 0.41 }, categories: [], topVideos: [],
    topAges: [], risingStar: false, invitedIn90d: false, collaborated: false, blockedByShop: false, starred: false, sources: ['hoa tai'], firstSeenAt: now, lastSeenAt: now,
  }
  hub.prepare('INSERT INTO ch_pool (id, shop_id, creator_id, last_seen_at, payload) VALUES (?, ?, ?, ?, ?)').run(creator.id, SHOP, '7490000000000000001', now, JSON.stringify(creator))
  hub.close()
  // 上次邀约用的商品：那时候还没有广告佣金
  const outreach = new DatabaseSync(join(dir, 'creator-outreach.sqlite'))
  outreach.exec('CREATE TABLE IF NOT EXISTS co_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  outreach.prepare('INSERT INTO co_settings (key, value) VALUES (?, ?)').run(`products:${SHOP}`, JSON.stringify([{ productId: '900', title: 'Bông tai ngôi sao đính đá zircon full – phong cách nhẹ nhàng sang trọng', price: 98000, currency: 'VND', commission: 10 }]))
  outreach.close()
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-ads-commission-'))
  const shots = process.argv[2] || join(__dirname, '..', 'test-artifacts', 'creator-ads-commission')
  const dataDir = join(root, '.videogenerate')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  seed(join(dataDir, 'db'))
  const errors = []
  const app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error' || /intlify|i18n/i.test(message.text())) errors.push(message.text()) })
    await page.waitForLoadState('domcontentloaded')
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    // 不连平台：额度查不到就算了，提交只记下来
    await app.evaluate(({ ipcMain }) => {
      const fake = (name, run) => { ipcMain.removeHandler(`plugin:tiktokCreatorHub:${name}`); ipcMain.handle(`plugin:tiktokCreatorHub:${name}`, run) }
      fake('platformQuota', () => null)
      fake('outreachCreate', (_event, payload) => { globalThis.sentInvite = payload; throw new Error('OUTREACH_TEST_STOP') })
    })

    /* 店长里先设好 */
    await page.evaluate(() => { window.location.hash = '#/ai-manager?tab=settings' })
    const preset = page.locator('[data-testid="ai-manager-creator-ads-commission"]')
    await preset.waitFor({ timeout: 60_000 })
    assert.equal(await preset.inputValue(), '3', '默认 3%')
    const before = (await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.creators.commission
    await preset.fill('5')
    await preset.blur()
    for (let i = 0; ; i += 1) {
      const creators = (await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.creators
      if (creators.adsCommission === 5) { assert.equal(creators.commission, before, '普通佣金没动'); break }
      assert.ok(i < 40, '广告佣金没存下')
      await page.waitForTimeout(250)
    }
    await preset.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'settings.png') })

    /* 手动邀约带出来，发之前能改 */
    await page.evaluate((shop) => { localStorage.setItem('creatorHub.tab', 'discover'); localStorage.setItem('creatorHub.findSource', 'library'); localStorage.setItem('creatorHub.currentShop', shop); window.location.hash = '#/plugins/tiktok-creator-hub' }, SHOP)
    const discover = page.locator('[data-testid="creator-hub-discover"]')
    await discover.waitFor()
    await discover.locator('tbody tr', { hasText: 'Alice' }).locator('td').first().locator('button, input, [role="checkbox"]').first().click()
    await page.locator('[data-testid="creator-outreach-invite-btn"]').click()
    const ads = page.locator('[data-testid="creator-invite-ads-commission"]')
    await ads.waitFor()
    assert.equal(await ads.inputValue(), '5', '带出预设的广告佣金')
    const next = page.locator('[data-testid="creator-outreach-next"]')
    await page.screenshot({ path: join(shots, 'invite.png') })
    await ads.fill('0')
    assert.equal(await next.isDisabled(), true, '0% 不能下一步')
    await ads.fill('4')
    await next.click()
    await page.locator('[data-testid="creator-outreach-message"]').waitFor()
    await next.click()
    await page.locator('[data-testid="creator-outreach-start"]').click()
    let sent
    for (let i = 0; i < 40 && !sent; i += 1) { sent = await app.evaluate(() => globalThis.sentInvite); await page.waitForTimeout(250) }
    assert.deepEqual(sent?.products.map((item) => [item.productId, item.commission, item.adsCommission]), [['900', 10, 4]])

    assert.deepEqual(errors, [])
    console.log('creator ads commission e2e: ok，截图在', shots)
  } catch (error) {
    console.error('页面报错', errors)
    await (await app.firstWindow()).screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined)
    throw error
  } finally {
    await app.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => { console.error(error); process.exit(1) })
