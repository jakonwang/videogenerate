/**
 * 网页版「达人管理 → 寄样 / 达人账」：本地云端 + 真的电脑端（假店铺、临时数据目录）+ 网页版。
 * 通过样品换成假的，不连平台。
 * Usage: npx electron-vite build && (cd apps/mobile && npx vite build --mode web) && node test/web-creator-ledger.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { spawn, spawnSync } = require('node:child_process')
const { generateKeyPairSync } = require('node:crypto')
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises')
const net = require('node:net')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { chromium, _electron: electron } = require('playwright')

const { DatabaseSync } = require('node:sqlite')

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

const repo = join(__dirname, '..')
const TSX = join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const VITE = join(repo, 'apps', 'mobile', 'node_modules', 'vite', 'bin', 'vite.js')
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer()
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)) })
  server.on('error', reject)
})
async function waitFor(url) {
  for (let i = 0; i < 160; i += 1) {
    if (await fetch(url).then((res) => res.ok, () => false)) return
    await new Promise((done) => setTimeout(done, 250))
  }
  throw new Error(`没有启动：${url}`)
}
const stop = (child) => { if (child && child.exitCode === null) process.platform === 'win32' ? spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']) : child.kill('SIGTERM') }

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-web-ledger-'))
  const shots = process.argv[2] || join(root, 'shots')
  const userData = join(root, 'pc')
  const dataDir = join(userData, '.videogenerate')
  await Promise.all([mkdir(shots, { recursive: true }), mkdir(dataDir, { recursive: true }), mkdir(join(root, 'cloud'))])
  const keys = generateKeyPairSync('ed25519')
  const keyPath = join(root, 'cloud', 'ent.pem')
  await writeFile(keyPath, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const [cloudPort, webPort] = [await freePort(), await freePort()]
  const base = `http://127.0.0.1:${cloudPort}`
  const errors = []
  let cloud, preview, pc, browser
  try {
    cloud = spawn(process.execPath, [TSX, 'services/cloud/server.ts'], { cwd: repo, stdio: 'ignore', env: { ...process.env, CLOUD_DATA_DIR: join(root, 'cloud'), CLOUD_PORT: String(cloudPort), CLOUD_HOST: '127.0.0.1', CLOUD_PAY_MOCK: '1', CLOUD_ALLOW_REGISTRATION: '1', CLOUD_ENTITLEMENT_PRIVATE_KEY: keyPath } })
    preview = spawn(process.execPath, [VITE, 'preview', '--mode', 'web', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort', '--outDir', process.env.VG_E2E_WEB || 'dist-web'], { cwd: join(repo, 'apps', 'mobile'), stdio: 'ignore', env: { ...process.env, CLOUD_DEV_TARGET: base } })
    await Promise.all([waitFor(`${base}/api/v1/health`), waitFor(`http://127.0.0.1:${webPort}/app/`)])

    const call = async (method, path, body, token) => {
      const res = await fetch(`${base}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) })
      const json = await res.json()
      assert.ok(res.ok, `${path}: ${JSON.stringify(json)}`)
      return json
    }
    const user = { account: 'ledger@e2e.test', password: 'password-123' }
    await call('POST', '/auth/register', user)
    const web = (await call('POST', '/auth/login', { ...user, client: 'web' })).sessionToken
    const plans = await call('GET', '/plans', undefined, web)
    const order = await call('POST', '/orders', { planCode: plans.plans[0].code, channel: 'mock' }, web)
    await call('POST', `/orders/${order.order.orderNo}/mock-pay`, {}, web)

    browser = await chromium.launch()
    const context = await browser.newContext({ viewport: { width: 1536, height: 864 }, acceptDownloads: true })
    await context.addInitScript((token) => {
      localStorage.setItem('CapacitorStorage.session.token', token)
      localStorage.setItem('CapacitorStorage.session.user', JSON.stringify({ id: 'u', account: 'ledger@e2e.test' }))
    }, web)
    const page = await context.newPage()
    page.setDefaultTimeout(40_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    const id = (name) => page.locator(`[data-testid="${name}"]`)
    const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
    const open = async (hash) => { await page.evaluate((next) => { location.hash = next }, hash) }

    // 打开电脑端
    const env = { ...process.env, VIDEOGENERATE_USER_DATA_DIR: userData, VIDEOGENERATE_DATA_DIR: dataDir, VG_CLOUD_API_BASE: base, VG_ENTITLEMENT_PUBLIC_KEY_PEM: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
    await mkdir(join(dataDir, 'db'), { recursive: true })
    seed(join(dataDir, 'db', 'tiktok-creator-hub.sqlite'))
    pc = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: repo, env, timeout: 60_000 })
    const pcPage = await pc.firstWindow()
    await pc.evaluate(({ ipcMain }) => {
      globalThis.__calls = []
      const fake = (name, work) => { ipcMain.removeHandler(name); ipcMain.handle(name, (_event, input) => { globalThis.__calls.push([name, input]); return work(input) }) }
      fake('plugin:tiktokCreatorHub:samplesStart', (input) => ({ id: 'fake', shopId: input.shopId, kind: 'samples', name: input.name, status: 'running', createdAt: Date.now(), total: input.items.length, counts: { queued: input.items.length, running: 0, done: 0, skipped: 0, failed: 0, stopped: 0 } }))
      for (const name of ['syncShop', 'samplesNudge', 'outreachCreate', 'marketWarm']) fake(`plugin:tiktokCreatorHub:${name}`, () => { throw new Error('测试里不该调用') })
    })
    await pcPage.fill('[data-testid="cloud-login-account"]', user.account, { timeout: 60_000 })
    await pcPage.fill('[data-testid="cloud-login-password"]', user.password)
    await pcPage.click('[data-testid="cloud-login-submit"]')
    for (let i = 0; i < 80 && !(await call('GET', '/relay/status', undefined, web)).online; i += 1) await page.waitForTimeout(500)
    assert.equal((await call('GET', '/relay/status', undefined, web)).online, true, '电脑端没有接上')
    console.log('ok 电脑端接上')

    // 达人管理：就是电脑端那一页，每次操作都交给电脑
    await page.goto(`http://127.0.0.1:${webPort}/app/#/creators`)
    await id('creator-hub-page').waitFor()
    await id('creator-hub-tab-samples').click()
    await id('creator-hub-samples-todo-review').waitFor()
    for (const sub of ['ship', 'nudge', 'records', 'effect', 'fulfillment', 'review']) { await id(`creator-hub-samples-sub-${sub}`).click(); await page.waitForTimeout(700); await shot(`samples-${sub}`) }
    assert.equal(await id('creator-hub-sample-review').locator('tbody tr').count(), 1)
    await id('creator-hub-sample-approve-A5').click()
    await id('creator-hub-sample-review-dialog').locator('.vg-btn--primary').click()
    await id('creator-hub-sample-review-dialog').waitFor({ state: 'detached' })
    assert.equal((await pc.evaluate(() => globalThis.__calls)).filter(([name]) => name.endsWith('samplesStart')).length, 1)
    assert.equal(await id('creator-hub-sample-review').isVisible(), true, '审完留在原页')
    await shot('samples-stay')
    console.log('ok 寄样')

    await id('creator-hub-tab-effect').click()
    const ledger = id('creator-hub-ledger')
    await ledger.locator('tbody tr', { hasText: 'Bob' }).waitFor()
    await shot('ledger')
    await id('creator-hub-ledger-list').click()
    await id('creator-hub-ledger-smart-sold30').waitFor()
    await shot('ledger-list')
    await id('creator-hub-ledger-all').click()
    await ledger.locator('tbody tr', { hasText: 'Alice' }).locator('[data-testid="creator-hub-ledger-eye"]').click()
    await id('creator-hub-ledger-dialog').waitFor()
    await shot('ledger-book')
    await page.keyboard.press('Escape')
    await id('creator-hub-ledger-dialog').waitFor({ state: 'detached' })
    for (const sub of ['money', 'videos', 'orders']) { await id(`creator-hub-effect-${sub}`).click(); await id(`creator-hub-${sub}`).waitFor(); await page.waitForTimeout(700); await shot(sub) }
    console.log('ok 达人账')

    assert.deepEqual(errors, [])
    console.log('web creator ledger e2e ok')
  } finally {
    await pc?.close().catch(() => undefined)
    await browser?.close().catch(() => undefined)
    stop(preview)
    stop(cloud)
    if (process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
