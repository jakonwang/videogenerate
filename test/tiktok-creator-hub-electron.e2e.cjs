// Electron e2e for the creator hub plugin. Runs against a throw-away user data directory with
// seeded samples, so it never touches the real profile and never contacts TikTok.
// Requires a build first: `npx electron-vite build`.
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const { mkdir, mkdtemp, rm } = require('node:fs/promises')
const { DatabaseSync } = require('node:sqlite')
const { _electron: electron } = require('playwright')

const DAY = 86_400_000
const SHOP = 'e2e-shop-1'

function seed(dbFile) {
  const db = new DatabaseSync(dbFile)
  // Same tables the app creates (CREATE IF NOT EXISTS on its side keeps this compatible).
  db.exec(`
    CREATE TABLE IF NOT EXISTS ch_shops (id TEXT PRIMARY KEY, shop_id TEXT, updated_at INTEGER NOT NULL, cookie_encrypted TEXT, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ch_samples (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, product_id TEXT NOT NULL, status INTEGER NOT NULL, created_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ch_product_costs (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, product_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ch_videos (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, posted_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ch_creator_perf (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ch_orders (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, created_at INTEGER NOT NULL, synced_at INTEGER NOT NULL, payload TEXT NOT NULL);
  `)
  const now = Date.now()
  const shop = { id: SHOP, name: 'E2E Jewelry VN', region: 'VN', shopId: '7000000000000000001', loginState: 'valid', cookieImportedAt: now, lastSyncAt: now, createdAt: now, updatedAt: now }
  db.prepare('INSERT INTO ch_shops (id, shop_id, updated_at, cookie_encrypted, payload) VALUES (?, ?, ?, NULL, ?)').run(shop.id, shop.shopId, now, JSON.stringify(shop))
  const rows = [
    ['A1', 'C1', 'alice', 'Alice', 'P1', 100, 'completed', true, 60],
    ['A2', 'C1', 'alice', 'Alice', 'P1', 40, 'awaiting_content', true, 45],
    ['A3', 'C1', 'alice', 'Alice', 'P2', 40, 'awaiting_content', true, 5],
    ['A4', 'C2', 'bob', 'Bob', 'P2', 100, 'completed', true, 50],
    ['A5', 'C2', 'bob', 'Bob', 'P1', 10, 'pending_review', false, 1],
    ['A6', 'C3', 'carol', 'Carol', 'P2', 52, 'cancelled', false, 20],
  ]
  const insert = db.prepare('INSERT INTO ch_samples (id, shop_id, creator_id, product_id, status, created_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  for (const [applyId, creatorId, handle, nick, productId, status, stage, hasOrder, ageDays] of rows) {
    const createdAt = now - ageDays * DAY
    const sample = {
      id: `${SHOP}:${applyId}`, shopId: SHOP, applyId, creatorId, creatorHandle: handle, creatorNickname: nick, followers: 4200, platformFulfillmentRate: 0.9,
      productId, productTitle: productId === 'P1' ? 'Star zircon earrings' : 'Silver heart necklace', skuId: `${productId}-S`, status, stage, hasSampleOrder: hasOrder,
      createdAt, platformOverdue: false, firstSeenAt: now, syncedAt: now,
    }
    insert.run(sample.id, SHOP, creatorId, productId, status, createdAt, now, JSON.stringify(sample))
  }
  const cost = { id: `${SHOP}:P1:*`, shopId: SHOP, productId: 'P1', productTitle: 'Star zircon earrings', unitCost: 30000, shippingCost: 15000, updatedAt: now }
  db.prepare('INSERT INTO ch_product_costs (id, shop_id, product_id, updated_at, payload) VALUES (?, ?, ?, ?, ?)').run(cost.id, SHOP, 'P1', now, JSON.stringify(cost))

  const window = { start: now - 29 * DAY, end: now - DAY }
  const metrics = (gmv, extra = {}) => ({ gmv, refundedGmv: 0, commission: gmv / 10, orders: Math.round(gmv / 100000), itemsSold: 1, refundedItems: 0, videos: 0, lives: 0, samplesShipped: 0, sampleContent: 0, views: 0, videoGmv: gmv, liveGmv: 0, productCardGmv: 0, ...extra })
  const perf = [
    ['C1', 'alice', 'Alice', metrics(900000, { videos: 6, lives: 1 }), metrics(600000)],
    ['C2', 'bob', 'Bob', metrics(300000, { videos: 2 }), metrics(300000)],
    ['C4', 'dave', 'Dave', metrics(0), metrics(50000)],
  ]
  for (const [creatorId, handle, nick, m, prev] of perf) {
    const row = { id: `${SHOP}:${creatorId}`, shopId: SHOP, creatorId, creatorHandle: handle, creatorNickname: nick, followers: 4200, metrics: m, previous: prev, window, syncedAt: now }
    db.prepare('INSERT INTO ch_creator_perf (id, shop_id, creator_id, synced_at, payload) VALUES (?, ?, ?, ?, ?)').run(row.id, SHOP, creatorId, now, JSON.stringify(row))
  }
  const video = (itemId, creatorId, handle, productId, gmv, ageDays) => ({
    id: `${SHOP}:${itemId}`, shopId: SHOP, itemId, title: `Video ${itemId} #earrings`, postedAt: now - ageDays * DAY, creatorId, creatorHandle: handle, creatorNickname: handle,
    followers: 4200, productIds: [productId], productTitles: [productId === 'P1' ? 'Star zircon earrings' : 'Silver heart necklace'], gmv, orders: Math.round(gmv / 100000), itemsSold: 1, views: gmv / 100,
    likes: 0, comments: 0, shares: 0, refundedGmv: 0, refundedItems: 0, commission: gmv / 10, finishRate: 0.12, ctr: 0.08, gpm: 100000, aov: 100000, productImpressions: 0, productClicks: 0, window, syncedAt: now,
  })
  for (const row of [video('V1', 'C1', 'alice', 'P1', 600000, 50), video('V2', 'C1', 'alice', 'P2', 300000, 3), video('V3', 'C2', 'bob', 'P1', 300000, 10)]) {
    db.prepare('INSERT INTO ch_videos (id, shop_id, creator_id, posted_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, SHOP, row.creatorId, row.postedAt, now, JSON.stringify(row))
  }
  const order = (orderId, creatorId, handle, productId, amount, extra = {}) => ({
    id: `${SHOP}:${orderId}:S`, shopId: SHOP, orderId, skuId: 'S', productId, productTitle: productId, creatorId, creatorHandle: handle, creatorNickname: handle, contentType: 'video',
    createdAt: now - 2 * DAY, unitPrice: amount, quantity: 1, amount, refundQuantity: 0, returnQuantity: 0, settlementStatus: 300, commissionBase: amount, estCommission: amount / 10, estAdsCommission: amount / 50, standardRate: 0.1, syncedAt: now, ...extra,
  })
  for (const row of [order('O1', 'C1', 'alice', 'P1', 200000), order('O2', 'C1', 'alice', 'P1', 100000, { refundQuantity: 1 }), order('O3', 'C2', 'bob', 'P2', 50000, { settledAt: now - DAY, actualCommission: 5000 })]) {
    db.prepare('INSERT INTO ch_orders (id, shop_id, creator_id, created_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, SHOP, row.creatorId, row.createdAt, now, JSON.stringify(row))
  }

  // Creator pool (as a marketplace search would leave it). Alice matches the CRM by id.
  db.exec('CREATE TABLE IF NOT EXISTS ch_pool (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, last_seen_at INTEGER NOT NULL, payload TEXT NOT NULL);')
  const poolCreator = (creatorId, handle, nickname, extra = {}) => ({
    id: `${SHOP}:${creatorId}`, shopId: SHOP, creatorId, handle, nickname, region: 'VN', followers: 25000, level: 5, categories: ['Fashion Accessories'],
    gmv: 12000000, gmvRange: '1M₫+', unitsSold: 900, avgViews: 8000, medianViews: 900, engagementRate: 0.012, liveAvgViewers: 0,
    topGender: { key: 'Female', share: 0.41 }, topAges: ['25-34'], risingStar: false, invitedIn90d: false, collaborated: false, blockedByShop: false,
    topVideos: [{ itemId: '7600000000000000001', title: 'Hoa tai bac', plays: 120000, likes: 3000, comments: 40, products: ['Earring'] }],
    starred: false, sources: ['"hoa tai" · Fashion Accessories'], firstSeenAt: now, lastSeenAt: now, ...extra,
  })
  for (const row of [
    poolCreator('C1', 'alice', 'Alice'),
    poolCreator('M1', 'newstar', 'New Star', { followers: 3000, gmv: undefined, unitsSold: 40, avgViews: 600, level: 2 }),
    poolCreator('M2', 'invited.one', 'Invited One', { invitedIn90d: true }),
  ]) {
    db.prepare('INSERT INTO ch_pool (id, shop_id, creator_id, last_seen_at, payload) VALUES (?, ?, ?, ?, ?)').run(row.id, SHOP, row.creatorId, now, JSON.stringify(row))
  }
  db.exec('CREATE TABLE IF NOT EXISTS ch_contacts (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, updated_at INTEGER NOT NULL, payload TEXT NOT NULL);')
  for (const contact of [
    { id: `${SHOP}:C1`, shopId: SHOP, creatorId: 'C1', handle: 'alice', zalo: '0912345678', bio: 'Zalo 0912 345 678', contactInfoAvailable: false, bioFetchedAt: now, status: 'none', log: [], updatedAt: now },
    { id: `${SHOP}:M1`, shopId: SHOP, creatorId: 'M1', handle: 'newstar', bio: 'review đồ xinh', contactInfoAvailable: true, bioFetchedAt: now, status: 'none', log: [], updatedAt: now },
  ]) {
    db.prepare('INSERT INTO ch_contacts (id, shop_id, creator_id, updated_at, payload) VALUES (?, ?, ?, ?, ?)').run(contact.id, SHOP, contact.creatorId, now, JSON.stringify(contact))
  }
  db.close()
}

async function main() {
  const root = path.resolve(__dirname, '..')
  const artifacts = path.join(root, 'test-artifacts', 'tiktok-creator-hub')
  await mkdir(artifacts, { recursive: true })
  const temp = await mkdtemp(path.join(os.tmpdir(), 'videogenerate-creator-hub-'))
  const userData = path.join(temp, 'userData')
  const dataDir = path.join(userData, '.videogenerate')
  await mkdir(path.join(dataDir, 'db'), { recursive: true })
  seed(path.join(dataDir, 'db', 'tiktok-creator-hub.sqlite'))

  const electronApp = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: root, env: { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: userData, VIDEOGENERATE_DATA_DIR: dataDir } })
  const page = await electronApp.firstWindow()
  page.setDefaultTimeout(30_000)
  const pageErrors = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error' && /creator|i18n|intlify/i.test(message.text())) pageErrors.push(message.text()) })

  try {
    await page.waitForLoadState('domcontentloaded')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => { localStorage.setItem('creatorHub.tab', 'overview'); localStorage.setItem('creatorHub.currentShop', 'all'); localStorage.setItem('creatorHub.findSource', 'library'); window.location.hash = '#/plugins/tiktok-creator-hub' })
    await page.locator('[data-testid="creator-hub-page"]').waitFor({ state: 'visible' })

    // Today: the to-do list, then the sales of the last 30 days on the right.
    const overview = page.locator('[data-testid="creator-hub-overview"]')
    await overview.waitFor({ state: 'visible' })
    await page.locator('[data-testid="creator-hub-today"] :is(.ct-todo, .ct-ok)').first().waitFor()
    await page.locator('[data-testid="creator-hub-today-shops"] tbody td').first().waitFor()
    await page.screenshot({ path: path.join(artifacts, 'overview-dark-teal.png') })

    // Videos: 3 videos; the sample-video filter keeps the two alice posted after receiving samples.
    await page.locator('[data-testid="creator-hub-tab-effect"]').click()
    await page.locator('[data-testid="creator-hub-effect-videos"]').click()
    const videos = page.locator('[data-testid="creator-hub-videos"]')
    await videos.waitFor({ state: 'visible' })
    assert.equal(await videos.locator('tbody tr').count(), 3)
    await videos.locator('label.vg-switch:not([data-testid])').first().click()
    // V1 (alice, P1 sample 60 days ago) and V2 (alice, P2 sample 5 days ago) are sample videos; bob's P1 sample was never shipped.
    assert.equal(await videos.locator('tbody tr').count(), 2)
    assert.doesNotMatch(await videos.locator('tbody').innerText(), /Video V3/)
    await videos.locator('label.vg-switch:not([data-testid])').first().click()
    await page.screenshot({ path: path.join(artifacts, 'videos-dark-teal.png') })

    // Creators (the ledger): tag a creator through the profile dialog.
    await page.locator('[data-testid="creator-hub-effect-creators"]').click()
    const ledger = page.locator('[data-testid="creator-hub-ledger"]')
    await ledger.waitFor({ state: 'visible' })
    await ledger.locator('tbody tr', { hasText: 'Bob' }).first().waitFor()
    await ledger.locator('tbody tr', { hasText: 'Bob' }).first().locator('[data-testid="creator-hub-ledger-more"]').click()
    await page.locator('[data-testid="creator-hub-ledger-edit"]').click()
    const profile = page.locator('[data-testid="creator-hub-profile-dialog"]')
    await profile.waitFor({ state: 'visible' })
    await profile.locator('input').first().fill('vip, repeat')
    await profile.locator('textarea').fill('Prefers Zalo')
    await profile.locator('[data-testid="creator-hub-profile-save"]').click()
    await profile.waitFor({ state: 'detached' })
    const bob = await page.evaluate(async () => (await window.api.tiktokCreatorHub.listCrm()).find((row) => row.creatorHandle === 'bob'))
    assert.deepEqual([bob.tags, bob.note], [['vip', 'repeat'], 'Prefers Zalo'])
    await page.screenshot({ path: path.join(artifacts, 'creators-dark-teal.png') })

    // 达人账：一行合计、名单收在按钮里、停更/赚钱分段、每行有下一步；改了标签只补那一行，不整张重读
    assert.match(await ledger.locator('[data-testid="creator-hub-stat-line"]').innerText(), /1/)
    assert.equal(await ledger.locator('thead th').count(), 14)
    const people = await ledger.locator('tbody tr').count()
    await page.locator('[data-testid="creator-hub-ledger-list"]').click()
    for (const name of ['all', 'smart-sold30', 'smart-repeat', 'smart-roi3', 'smart-noVideo', 'smart-repliedNoDeal', 'smart-bigNoSale', 'new-filter', 'blocked']) await page.locator(`[data-testid="creator-hub-ledger-${name}"]`).waitFor()
    await page.locator('[data-testid="creator-hub-ledger-blocked"]').click()
    await ledger.locator('tbody tr', { hasText: 'Bob' }).waitFor({ state: 'detached' })
    await page.locator('[data-testid="creator-hub-ledger-list"]').click()
    await page.locator('[data-testid="creator-hub-ledger-all"]').click()
    await ledger.locator('tbody tr', { hasText: 'Bob' }).waitFor()
    assert.equal(await ledger.locator('tbody tr').count(), people)
    await electronApp.evaluate(({ ipcMain }) => { const key = 'plugin:tiktokCreatorHub:ledgerListPacked'; const run = ipcMain._invokeHandlers.get(key); global.__ledgerReads = 0; ipcMain._invokeHandlers.set(key, (...args) => { global.__ledgerReads += 1; return run(...args) }) })
    await ledger.locator('tbody tr', { hasText: 'Bob' }).locator('input[type="checkbox"]').check()
    await page.locator('[data-testid="creator-hub-ledger-add"]').selectOption('repeat')
    await page.locator('.vg-toast').last().waitFor()
    await page.waitForTimeout(400)
    assert.equal(await electronApp.evaluate(() => global.__ledgerReads), 0, '加进名单不整张重读')
    await page.locator('[data-testid="creator-hub-ledger-list"]').click()
    assert.match(await page.locator('[data-testid="creator-hub-ledger-smart-repeat"]').innerText(), /[1-9]/, '复投名单的人数跟着变')
    await page.locator('[data-testid="creator-hub-ledger-smart-repeat"]').click()
    await ledger.locator('tbody tr', { hasText: 'Bob' }).waitFor()
    await page.locator('[data-testid="creator-hub-ledger-list"]').click()
    await page.locator('[data-testid="creator-hub-ledger-all"]').click()

    // Discover: pool hides creators invited in 90 days by default; Alice carries our sample history.
    await page.locator('[data-testid="creator-hub-tab-discover"]').click()
    const discover = page.locator('[data-testid="creator-hub-discover"]')
    await discover.waitFor({ state: 'visible' })
    await discover.locator('tbody tr', { hasText: 'Alice' }).waitFor()
    assert.equal(await discover.locator('tbody tr').count(), 2, 'invited creator hidden by default')
    await discover.locator('button.ch-tog', { hasText: /90/ }).click()
    assert.equal(await discover.locator('tbody tr').count(), 3)
    assert.match(await discover.locator('tbody tr').first().innerText(), /Alice/, 'highest score first')
    assert.match(await discover.locator('tbody tr', { hasText: 'Alice' }).innerText(), /3/, 'our sample count shown')
    await page.screenshot({ path: path.join(artifacts, 'discover-dark-teal.png') })

    await discover.locator('tbody tr', { hasText: 'Alice' }).locator('[data-testid="creator-hub-discover-detail"]').click()
    const detail = page.locator('[data-testid="creator-hub-detail-dialog"]')
    await detail.waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.querySelector('[data-testid="creator-hub-detail-dialog"]')?.textContent?.includes('Star zircon earrings'))
    assert.match(await detail.innerText(), /Hoa tai bac/, 'top video listed')
    await page.screenshot({ path: path.join(artifacts, 'discover-detail-dark-teal.png') })
    await detail.locator('textarea').fill('Found via search')
    await detail.locator('[data-testid="creator-hub-detail-save"]').click()
    await detail.waitFor({ state: 'detached' })
    await discover.locator('tbody tr', { hasText: 'New Star' }).locator('button[title]').first().click()
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="creator-hub-discover"] tbody tr')].some((tr) => tr.textContent.includes('New Star') && tr.querySelector('.ch-star')))

    // Put a creator into a new list: the count, the list filter and the row update without re-reading the whole library.
    await discover.locator('tbody tr', { hasText: 'New Star' }).locator('input[type="checkbox"]').check()
    await discover.locator('button:has(svg.lucide-folder-plus)').click()
    await page.locator('[data-testid="creator-hub-save-list-dialog"] input.vg-input').fill('E2E list')
    await page.locator('[data-testid="creator-hub-save-list-confirm"]').click()
    await page.locator('[data-testid="creator-hub-save-list-dialog"]').waitFor({ state: 'detached' })
    const list = page.locator('[data-testid="creator-hub-lists"] .cf-lists__it', { hasText: 'E2E list' })
    await list.waitFor()
    assert.match(await list.innerText(), /1/)
    await list.click()
    assert.equal(await discover.locator('tbody tr').count(), 1)
    await page.locator('[data-testid="creator-hub-lists"] .cf-lists__it').first().click()
    await discover.locator('tbody tr', { hasText: 'New Star' }).locator('input[type="checkbox"]').uncheck()

    // Contacts: Alice has a Zalo number from her bio, New Star only shared contact info on the backend.
    assert.match(await discover.locator('tbody tr', { hasText: 'New Star' }).innerText(), /后台有联系方式|Contact on backend|quan tri/)
    await discover.locator('[data-testid="creator-hub-contact-filter"]').selectOption('zalo')
    assert.equal(await discover.locator('tbody tr').count(), 1)
    await electronApp.evaluate(({ shell }) => { global.__openedUrls = []; shell.openExternal = async (url) => { global.__openedUrls.push(url) } })
    await discover.locator('tbody tr', { hasText: 'Alice' }).locator('[data-testid="creator-hub-zalo"]').click()
    const zalo = page.locator('[data-testid="creator-hub-zalo-dialog"]')
    await zalo.waitFor({ state: 'visible' })
    assert.match(await zalo.locator('[data-testid="creator-hub-zalo-message"]').inputValue(), /Alice[\s\S]*E2E Jewelry VN/, 'template filled with creator and shop')
    assert.equal(await zalo.locator('#ch-zalo-number').inputValue(), '0912345678')
    await page.screenshot({ path: path.join(artifacts, 'zalo-dialog-dark-teal.png') })
    await zalo.locator('[data-testid="creator-hub-zalo-send"]').click()
    await zalo.waitFor({ state: 'detached' })
    assert.deepEqual(await electronApp.evaluate(() => global.__openedUrls), ['https://zalo.me/0912345678'])
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="creator-hub-discover"] tbody tr')].some((tr) => tr.textContent.includes('Alice') && /已联系|Contacted|Da lien he/.test(tr.textContent)))

    // Detail: contact section; fill New Star's number by hand and mark replied.
    await discover.locator('[data-testid="creator-hub-contact-filter"]').selectOption('all')
    await discover.locator('tbody tr', { hasText: 'New Star' }).locator('[data-testid="creator-hub-discover-detail"]').click()
    await detail.waitFor({ state: 'visible' })
    const contactSection = detail.locator('[data-testid="creator-hub-detail-contact"]')
    await contactSection.waitFor({ state: 'visible' })
    await contactSection.locator('#ch-contact-zalo').fill('+84 987 654 321')
    await contactSection.locator('#ch-contact-status').selectOption('replied')
    await page.screenshot({ path: path.join(artifacts, 'detail-contact-dark-teal.png') })
    await detail.locator('[data-testid="creator-hub-detail-save"]').click()
    await detail.waitFor({ state: 'detached' })
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="creator-hub-discover"] tbody tr')].some((tr) => tr.textContent.includes('New Star') && tr.querySelector('[data-testid="creator-hub-zalo"]') && /已回复|Replied|Da tra loi/.test(tr.textContent)))

    // Orders: 3 orders, by-creator view groups alice.
    await page.locator('[data-testid="creator-hub-tab-effect"]').click()
    await page.locator('[data-testid="creator-hub-effect-orders"]').click()
    const orders = page.locator('[data-testid="creator-hub-orders"]')
    await orders.waitFor({ state: 'visible' })
    await orders.locator('tbody tr').nth(2).waitFor()
    assert.equal(await orders.locator('tbody tr').count(), 3)
    assert.match(await orders.locator('[data-testid="creator-hub-stat-line"]').innerText(), /350\.000/)
    await orders.locator('.vg-search input').fill('BOB')
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="creator-hub-orders"] tbody tr').length === 1)
    assert.match(await orders.locator('[data-testid="creator-hub-stat-line"]').innerText(), /50\.000/, 'totals follow the filter')
    await orders.locator('.vg-search input').fill('')
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="creator-hub-orders"] tbody tr').length === 3)
    await orders.locator('select').nth(1).selectOption('refunded')
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="creator-hub-orders"] tbody tr').length === 1)
    await orders.locator('select').nth(1).selectOption('all')
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="creator-hub-orders"] tbody tr').length === 3)
    await orders.locator('.vg-seg').first().locator('.vg-seg__btn').nth(1).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="creator-hub-orders"] tbody tr').length === 2)
    await page.screenshot({ path: path.join(artifacts, 'orders-dark-teal.png') })

    await page.locator('[data-testid="creator-hub-tab-samples"]').click()
    await page.locator('[data-testid="creator-hub-samples-sub-fulfillment"]').click()
    await page.locator('[data-testid="creator-hub-fulfillment"]').waitFor({ state: 'visible' })

    // Fulfilment: C1 = 1 fulfilled + 1 已查到同款视频 (A3) + 1 overdue (45d), C2 = 1 fulfilled => 3 / 4.
    const statsText = await page.locator('[data-testid="creator-hub-fulfillment"] [data-testid="creator-hub-stat-line"]').innerText()
    assert.match(statsText, /75\.0%/, `overall rate in stats: ${statsText}`)
    const rows = page.locator('[data-testid="creator-hub-fulfillment"] tbody tr')
    assert.equal(await rows.count(), 2, 'only creators with due samples are listed by default')
    assert.match(await rows.first().innerText(), /Alice[\s\S]*66\.7%/)
    await page.screenshot({ path: path.join(artifacts, 'fulfillment-dark-teal.png') })

    // Samples tab: 6 samples, filter overdue -> 1.
    await page.locator('[data-testid="creator-hub-tab-samples"]').click()
    await page.locator('[data-testid="creator-hub-samples-sub-records"]').click()
    const samples = page.locator('[data-testid="creator-hub-sample-records"]')
    await samples.waitFor({ state: 'visible' })
    assert.equal(await samples.locator('tbody tr').count(), 6)
    await samples.locator('select').nth(1).selectOption('overdue')
    assert.equal(await samples.locator('tbody tr').count(), 1)
    assert.match(await samples.locator('tbody tr').first().innerText(), /Alice/)
    await samples.locator('select').nth(1).selectOption('all')
    await page.screenshot({ path: path.join(artifacts, 'samples-dark-teal.png') })

    // 审完留在原页，提示里写清几份，点「看进度」才去消息；催视频同样不跳
    await electronApp.evaluate(({ ipcMain }) => {
      global.__started = []
      const key = 'plugin:tiktokCreatorHub:samplesStart'
      ipcMain.removeHandler(key)
      ipcMain.handle(key, (_event, input) => { global.__started.push(input); return { id: 'fake', shopId: input.shopId, kind: 'samples', name: input.name, status: 'running', createdAt: Date.now(), total: input.items.length, counts: { queued: input.items.length, running: 0, done: 0, skipped: 0, failed: 0, stopped: 0 } } })
    })
    await page.locator('[data-testid="creator-hub-samples-sub-review"]').click()
    await page.locator('[data-testid="creator-hub-samples-todo-review"]').waitFor()
    await page.locator('[data-testid="creator-hub-sample-approve-A5"]').click()
    await page.locator('[data-testid="creator-hub-sample-review-dialog"] .vg-btn--primary').click()
    await page.locator('[data-testid="creator-hub-sample-review-dialog"]').waitFor({ state: 'detached' })
    assert.equal(await electronApp.evaluate(() => global.__started.length), 1)
    assert.equal(await page.locator('[data-testid="creator-hub-sample-review"]').isVisible(), true, '审完还在待审页')
    await page.screenshot({ path: path.join(artifacts, 'sample-review-stay.png') })
    await page.locator('.vg-toast button', { hasText: /看进度|See progress|Xem tiến độ/ }).click()
    await page.locator('[data-testid="creator-hub-samples"]').waitFor({ state: 'detached' })
    await page.locator('[data-testid="creator-hub-tab-samples"]').click()
    await page.locator('[data-testid="creator-hub-sample-review"]').waitFor({ state: 'visible' })

    // Costs tab needs a single shop; switch shop, then save a cost for P2.
    await page.locator('[data-testid="creator-hub-tab-samples"]').click()
    await page.locator('[data-testid="creator-hub-samples-sub-costs"]').click()
    assert.equal(await page.locator('[data-testid="creator-hub-costs"]').count(), 0)
    await page.locator('[data-testid="creator-hub-shop-switch"]').selectOption(SHOP)
    const costs = page.locator('[data-testid="creator-hub-costs"]')
    await costs.waitFor({ state: 'visible' })
    const p2 = costs.locator('tbody tr', { hasText: 'Silver heart necklace' })
    await p2.locator('input').nth(0).fill('20000')
    await p2.locator('input').nth(1).fill('10000')
    await p2.locator('button', { hasText: /保存|Save|Luu/ }).click()
    await page.waitForFunction(() => document.querySelector('[data-testid="creator-hub-costs"]')?.textContent?.includes('30.000'))
    await page.screenshot({ path: path.join(artifacts, 'costs-dark-teal.png') })

    // Fulfilment cost total now includes P2: C1 shipped P1 x2 (45000) + P2 x1 (30000).
    await page.locator('[data-testid="creator-hub-tab-samples"]').click()
    await page.locator('[data-testid="creator-hub-samples-sub-fulfillment"]').click()
    await page.locator('[data-testid="creator-hub-fulfillment"]').waitFor({ state: 'visible' })
    assert.match(await page.locator('[data-testid="creator-hub-fulfillment"] tbody tr', { hasText: 'Alice' }).innerText(), /120\.000/)

    // Shops live in the settings dialog + cookie dialog validation (local errors only, nothing is sent to TikTok).
    await page.locator('[data-testid="creator-hub-settings"]').click()
    await page.locator('[data-testid="creator-hub-shops"]').waitFor({ state: 'visible' })
    assert.match(await page.locator('[data-testid="creator-hub-shops"] tbody').innerText(), /E2E Jewelry VN/)
    // 店铺账号只在一处管：达人设置里是清单，按钮带着店过去
    await page.screenshot({ path: path.join(artifacts, 'settings-shops.png') })
    await page.locator('[data-testid^="creator-hub-shop-manage-"]').first().click()
    await page.locator('[data-testid="shops-accounts"]').waitFor({ state: 'visible' })
    await page.locator('.shops-card.is-pointed', { hasText: 'E2E Jewelry VN' }).waitFor({ state: 'visible' })
    await page.waitForFunction(() => location.hash.endsWith('/shops/accounts'))
    await page.screenshot({ path: path.join(artifacts, 'shop-accounts.png') })
    await page.locator('[data-testid="shops-add"]').click()
    const dialog = page.locator('[data-testid="creator-hub-cookie-dialog"]')
    await dialog.waitFor({ state: 'visible' })
    await dialog.locator('textarea').fill('not json')
    await dialog.locator('[data-testid="creator-hub-cookie-submit"]').click()
    await dialog.locator('.vg-notice--danger').waitFor({ state: 'visible' })
    await dialog.locator('textarea').fill(JSON.stringify([{ domain: '.tiktok.com', name: 'ttwid', value: 'x', path: '/' }]))
    await dialog.locator('[data-testid="creator-hub-cookie-submit"]').click()
    await page.waitForFunction(() => /Cookie|cookie/.test(document.querySelector('[data-testid="creator-hub-cookie-dialog"] .vg-notice--danger')?.textContent || '') && !/CREATOR_HUB_/.test(document.querySelector('[data-testid="creator-hub-cookie-dialog"] .vg-notice--danger')?.textContent || ''))
    await page.screenshot({ path: path.join(artifacts, 'cookie-dialog-dark-teal.png') })
    // Esc 和关闭按钮一样：组词时不关；填过内容先问一句，取消后内容还在；关掉后焦点回到原来的按钮
    const ask = page.locator('[data-testid="ask-dialog"]')
    const pasted = await dialog.locator('textarea').inputValue()
    await dialog.locator('textarea').focus()
    await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true })))
    await page.waitForTimeout(200)
    assert.equal(await ask.count(), 0, 'Esc while composing is left to the input method')
    await page.keyboard.press('Escape')
    await ask.waitFor({ state: 'visible' })
    assert.doesNotMatch(await ask.innerText(), /creatorHub\./, 'the question is translated')
    await page.keyboard.press('Escape')
    await ask.waitFor({ state: 'detached' })
    assert.equal(await dialog.locator('textarea').inputValue(), pasted, 'cancelling keeps what was typed')
    await dialog.locator('.vg-dialog__head .vg-icon-btn').click()
    await ask.locator('button[type="submit"]').click()
    await dialog.waitFor({ state: 'detached' })
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'shops-add')
    // 没填内容：直接关
    await page.keyboard.press('Enter')
    await dialog.waitFor({ state: 'visible' })
    await page.waitForFunction(() => document.activeElement?.id === 'ch-cookie-json')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal(await ask.count(), 0)

    // 以前指向被并掉的标签的链接，要落到新位置
    await page.keyboard.press('Escape')
    await page.locator('[data-testid="creator-hub-settings-dialog"]').waitFor({ state: 'detached' })
    for (const [old, target] of [['fulfillment', 'creator-hub-fulfillment'], ['costs', 'creator-hub-costs'], ['shops', 'creator-hub-settings-dialog']]) {
      await page.evaluate((key) => { window.location.hash = `#/plugins/tiktok-creator-hub?tab=${key}` }, old)
      await page.locator(`[data-testid="${target}"]`).waitFor({ state: 'visible' })
    }

    // Themes: the page must follow the theme tokens.
    for (const theme of ['light-teal', 'mono', 'dark-teal']) {
      await page.evaluate((key) => { localStorage.setItem('videogenerate.ui.theme', key); localStorage.setItem('creatorHub.tab', 'overview') }, theme)
      await page.reload()
      await page.locator('[data-testid="creator-hub-overview"]').waitFor({ state: 'visible' })
      const applied = await page.evaluate(() => document.documentElement.dataset.appTheme)
      assert.equal(applied, theme)
      await page.screenshot({ path: path.join(artifacts, `overview-${theme}.png`) })
    }

    // Narrow window: no horizontal page overflow.
    await page.setViewportSize({ width: 900, height: 800 })
    await page.waitForTimeout(300)
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="creator-hub-page"]')
      return el ? el.scrollWidth - el.clientWidth : 0
    })
    assert.ok(overflow <= 1, `page overflows horizontally by ${overflow}px`)
    await page.screenshot({ path: path.join(artifacts, 'overview-narrow.png') })

    assert.deepEqual(pageErrors, [])
    console.log('tiktok-creator-hub electron e2e: ok')
  } finally {
    await electronApp.close().catch(() => undefined)
    await rm(temp, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
