/**
 * 第五批「选得更准」：找达人、选类目、先试发 50 人、给老达人发新品、邀约效果，在真实界面点一遍并截图。
 * 平台那一步全部换成假的，不会真发。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/creator-pick.e2e.cjs [screenshotDir] [locale]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { _electron: electron } = require('playwright')

const SHOPS = [['s-a', 'ARUAGEMSVN'], ['s-b', 'LUMÉE JEWELRY'], ['s-c', 'LUMEE FASHION']]

function seed(dir) {
  const now = Date.now()
  const hub = new DatabaseSync(join(dir, 'tiktok-creator-hub.sqlite'))
  hub.exec('CREATE TABLE IF NOT EXISTS ch_shops (id TEXT PRIMARY KEY, shop_id TEXT, updated_at INTEGER NOT NULL, cookie_encrypted TEXT, payload TEXT NOT NULL);')
  SHOPS.forEach(([id, name], index) => hub.prepare('INSERT INTO ch_shops (id, shop_id, updated_at, cookie_encrypted, payload) VALUES (?, ?, ?, NULL, ?)').run(id, `700000000000000000${index}`, now, JSON.stringify({ id, name, region: 'VN', shopId: `700000000000000000${index}`, loginState: 'valid', cookieImportedAt: now, lastSyncAt: now, createdAt: now, updatedAt: now })))
  hub.close()
}

function installFakes({ ipcMain }, { SHOPS }) {
  const g = globalThis
  g.sent = []
  g.verdict = undefined
  g.stage = 'respond'
  const DAY = 86_400_000
  const now = Date.now()
  const fake = (name, run) => { ipcMain.removeHandler(`plugin:tiktokCreatorHub:${name}`); ipcMain.handle(`plugin:tiktokCreatorHub:${name}`, (_event, ...args) => run(...args)) }
  const record = (name, reply) => fake(name, (...args) => { g.sent.push({ name, args }); return reply(...args) })
  const NAMES = ['Lan Anh Review', 'Trang Nguyễn', 'Mai Phụ Kiện', 'Thảo Xinh', 'Hà Mặc Đẹp', 'Bảo Ngọc', 'Linh Đan', 'Kho Đồ Gia Dụng Giá Rẻ Toàn Quốc Miễn Phí Vận Chuyển', 'Vy Vy', 'Quỳnh Chi']
  const video = (name, plays) => ({ itemId: String(BigInt(Math.floor((now - (plays % 9) * DAY) / 1000)) << 32n), title: name, plays, likes: 90, comments: 3, products: [name] })
  const FITS = [
    { level: 'strong', reason: 'sales', shopId: 's-a', shopName: 'ARUAGEMSVN', orders: 6, kinds: ['earring'] },
    { level: 'strong', reason: 'sold', hits: 4, total: 5, kinds: ['earring', 'necklace'] },
    { level: 'strong', reason: 'sold', hits: 1, total: 5, kinds: ['earring'] },
    { level: 'maybe', reason: 'sold', hits: 2, total: 5, kinds: ['earring'] },
    { level: 'maybe', reason: 'jewelry', hits: 2, total: 4, kinds: ['bracelet'] },
    { level: 'maybe', reason: 'style', categories: ['Womenswear & Underwear', 'Beauty & Personal Care'] },
    { level: 'weak', reason: 'live' },
    { level: 'weak', reason: 'other', categories: ['Kitchenware'] },
    { level: 'weak', reason: 'unknown' },
  ]
  const person = (n, shopId) => ({
    id: `${shopId}:${7490000000000000 + n}`, shopId, creatorId: String(7490000000000000 + n), handle: `creator.${n}`, nickname: NAMES[n % NAMES.length], region: 'VN', followers: 1200 + n * 7300, gmv: n % 5 === 4 ? undefined : 5200000 * (n + 1), gmvRange: n % 5 === 4 ? undefined : '1M₫+', currency: 'VND',
    videoGmv: n % 9 === 6 ? 100 : n % 5 === 4 ? undefined : 9000, liveGmv: n % 9 === 6 ? 9000 : 100, unitsSold: 90 + n, avgViews: 1500 + n * 910, medianViews: 900, liveAvgViewers: 0, categories: ['Fashion Accessories'], topAges: [], topVideos: n % 9 === 8 ? [] : [video('Bông tai nữ dáng tròn mạ vàng 18K không gỉ sang trọng', 32000), video('Vòng cổ ngọc trai', 9100)],
    risingStar: false, invitedIn90d: n % 7 === 5, collaborated: false, blockedByShop: false, blocked: false, starred: false, sources: [], tags: [], score: 60, tier: 'B', parts: { sales: 20, content: 20, account: 10, history: 10 }, level: n % 3 ? 4 : undefined, engagementRate: 0.021 + n / 400, platformFulfillmentRate: [0.96, 0.72, undefined, 0.31][n % 4], ourSamples: n % 6 === 0 ? 2 : 0, ourFulfilled: n % 6 === 0 ? 1 : 0, ourOverdue: 0, ourGmv: 0, ourVideos: 0, firstSeenAt: now, lastSeenAt: now, contacts: [], contactStatus: 'none',
    fit: FITS[n % FITS.length], links: n % 9 === 0 ? [{ shopId: 's-a', shopName: 'ARUAGEMSVN', invitedAt: now - 40 * DAY, samples: 1, orders: 6, kinds: ['earring'] }] : n % 4 === 1 ? [{ shopId: 's-c', shopName: 'LUMEE FASHION', invitedAt: now - 12 * DAY, samples: 0, orders: 0 }] : undefined,
  })
  g.people = (count, shopId) => Array.from({ length: count }, (_, n) => person(n, shopId))
  fake('marketMeta', ({ categories }) => ({ goods: ['earring', 'necklace'], categories: categories ? [
    { id: '605248', name: 'Fashion Accessories', children: [{ id: '905096', name: 'Costume Jewelry & Accessories' }, { id: '905224', name: 'Hair Accessories' }, { id: '905352', name: 'Eyewear' }, { id: '905480', name: 'Watches & Accessories' }, { id: '905608', name: 'Clothes Accessories' }, { id: '905609', name: '' }] },
    { id: '953224', name: 'Jewelry Accessories & Derivatives', children: [{ id: '953352', name: 'Silver' }, { id: '953480', name: 'Gold' }] },
    { id: '601152', name: 'Womenswear & Underwear', children: [{ id: '842888', name: "Women's Tops" }, { id: '842889', name: "Women's Dresses" }] },
    { id: '601450', name: 'Beauty & Personal Care', children: [] }, { id: '824584', name: 'Luggage & Bags', children: [] }, { id: '600024', name: 'Kitchenware', children: [] }, { id: '600001', name: 'Home Supplies', children: [] },
  ] : undefined }))
  record('marketBrowse', ({ query, page, strong }) => {
    const fit = query.goods?.length ? { strong: 86, maybe: 152, weak: 122 } : undefined
    const rows = g.people(strong ? 86 : 20, query.shopId).map((row) => ({ ...row, id: `${row.id}${page > 1 ? `-${page}` : ''}`, fit: fit ? (strong ? FITS[1] : row.fit) : undefined }))
    return { rows, page, pageSize: 20, loaded: 428, excluded: 68, excludedByReason: { contacted: 41, queued: 3, platformInvited: 12, connected: 8, blocked: 4, otherShop: 0, own: 2 }, kept: 360, hasMore: true, fit, splits: 0, lowFulfillment: query.fulfillMin ? 37 : 0, withFulfillment: 190 }
  })
  fake('getCreatorDetail', ({ shopId, creatorId }) => {
    const pool = g.people(20, shopId).find((row) => row.creatorId === creatorId)
    return { shopId, creatorId, handle: pool?.handle || '', nickname: '', inLibrary: false, platformRate: pool?.platformFulfillmentRate, pool, links: pool?.links, samples: [], videos: [], orders: { count: 0, amount: 0, commission: 0 } }
  })
  record('setPoolStar', () => ({ ok: true, count: 1 }))
  fake('marketPickProgress', () => null)
  fake('marketWarm', () => undefined)
  fake('outreachProductFacts', ({ productIds }) => Object.fromEntries((productIds.length ? productIds : ['900']).map((id) => [id, { title: 'Bông tai nữ dáng tròn', stock: 50, sold28: 69, creators30: 52, sampleCost: 23089, perOrder: 17000, breakEvenOrders: 2, currency: 'VND' }])))
  fake('platformQuota', () => ({ at: now, invite: { canInvite: true, groupsLimit: 200, groupsUsed: 12, groupsLeft: 188 }, message: { unlimited: true, limit: 0, used: 0, left: 0 } }))
  const products = (shopId) => [['900', 'Bông tai nữ dáng tròn mạ vàng 18K không gỉ sang trọng', 98000], ['901', 'Vòng cổ ngọc trai', 145000]].map(([productId, title, price]) => ({ productId: `${shopId}${productId}`.replace(/\D/g, ''), title, stock: 50, sold: 210, price, currency: 'VND' }))
  fake('outreachProducts', ({ shopId }) => ({ total: 2, rows: products(shopId), last: [], adsCommission: 5 }))
  fake('outreachPlan', ({ shopId, kind, creators }) => ({ kind, shopId, total: creators.length, ready: creators.length, skipped: {}, skippedWho: [], leftToday: 600, today: creators.length, perDay: 600, laterDays: 0, groups: Math.ceil(creators.length / 50), seconds: 900 }))
  const task = (shopId, kind, extra = {}) => ({ id: `t-${kind}-${shopId}`, shopId, shopName: SHOPS.find(([id]) => id === shopId)[1], kind, name: `12-28 ${kind}`, status: 'running', message: 'Chào', createdAt: now, updatedAt: now, total: 200, products: products(shopId).map((item) => ({ ...item, commission: 15 })), counts: { queued: 150, running: 0, done: 50, skipped: 0, failed: 0, stopped: 0 }, ...extra })
  g.tasks = [
    task('s-a', 'invite', { id: 'low', name: '12-28 试发没过', status: 'paused', note: 'trialLow', trial: { size: 50, pass: 45, state: 'failed', joined: 31 } }),
    task('s-a', 'invite', { id: 'now', name: '12-28 正在试发', trial: { size: 50, pass: 45, state: 'sending' }, counts: { queued: 170, running: 10, done: 20, skipped: 0, failed: 0, stopped: 0 } }),
    task('s-b', 'invite', { id: 'pass', name: '12-28 试发正常', trial: { size: 50, pass: 45, state: 'passed', joined: 48 } }),
    task('s-b', 'invite', { id: 'refused', name: '12-28 老达人', status: 'done', note: 'repeatRefused', repeat: { messageTask: 'dm' }, trial: { size: 1, pass: 1, state: 'failed', joined: 0 } }),
    task('s-c', 'invite', { id: 'wait', name: '12-28 等结果', note: 'waitTrial', repeat: { waitFor: 'x' } }),
  ]
  fake('outreachList', (shopId) => g.tasks.filter((item) => !shopId || item.shopId === shopId))
  fake('outreachDetail', (id) => ({ task: g.tasks.find((item) => item.id === id) || g.tasks[0], items: [] }))
  for (const name of ['outreachPause', 'outreachResume', 'outreachStop']) record(name, (id) => g.tasks.find((item) => item.id === id))
  record('outreachCreate', (input) => task(input.shopId, input.kind))
  fake('outreachChinese', ({ texts }) => (texts || []).map(() => '你好，店里上了新款'))
  fake('repeatCandidates', (shopId) => ({ verdict: g.verdict, rows: Array.from({ length: 64 }, (_, n) => {
    const shop = n % 3 === 2 ? 's-b' : 's-a'
    return { key: `${shop}:${8000 + n}`, shopId: shop, creatorId: String(8000 + n), handle: `old.${n}`, nickname: NAMES[n % NAMES.length], followers: 9000 + n * 311, orders: 70 - n, net: n % 6 === 5 ? -84000 : 1260000 - n * 9000, complete: n % 4 !== 3, lastVideoAt: now - (n % 11 === 10 ? 200 : 6) * DAY, kinds: n % 13 === 12 ? ['necklace'] : ['earring'], noVideo: n % 9 === 8, invited: n % 5 === 4 ? products(shop).map((item) => item.productId) : [] }
  }).filter((row) => !shopId || row.shopId === shopId) }))
  record('repeatStart', (input) => input.shops.map((shop) => task(shop.shopId, 'invite', { repeat: {} })))
  const batch = (n, stage, extra = {}) => ({ taskId: `b${n}`, shopId: n % 2 ? 's-b' : 's-a', shopName: n % 2 ? 'LUMÉE JEWELRY' : 'ARUAGEMSVN', name: `12-${20 - n} Bông tai mới về cho mùa lễ hội cuối năm`, at: now - n * 6 * DAY, invited: 500 - n * 90, responded: 12 + n * 4, sampled: 9 + n * 3, shipped: 5 + n * 2, shippedPosted: 3 + n, posted: 4 + n, postedSold: 1 + n, sold: 1 + n, gmv: 2400000 * n, spend: 900000 * n, net: n % 2 ? -210000 : 640000 * n, roi: n % 2 ? 0.8 : 1.6, costMissing: false, commission: 15, stage, strongShare: n < 2 ? 0.62 : undefined, message: 'Chào bạn! Shop mời bạn hợp tác…', groups: 8, ...extra })
  g.days = []
  fake('outreachFunnel', (_shopId, days) => {
    g.days.push(days ?? null)
    return {
      invited: 1360, creators: 1320, responded: 64, sampled: 51, shipped: 31, shippedPosted: 19, posted: 21, postedSold: 9, sold: 11, gmv: 18400000, currency: 'VND', stage: g.stage, groupsAt: now - 3 * 3_600_000,
      fit: [{ level: 'strong', invited: 420, responded: 38 }, { level: 'maybe', invited: 510, responded: 20 }, { level: 'weak', invited: 12, responded: 0 }],
      batches: [batch(0, 'early'), batch(1, 'respond'), batch(2, 'ship'), batch(3, 'post'), batch(4, 'sell'), batch(5, 'ok', { invited: 60, stage: 'few' })],
      compare: { messages: [{ text: 'Chào bạn! Shop mời bạn hợp tác, hoa hồng', invited: 640, responded: 41, rate: 0.064 }, { text: 'Bạn ơi shop có mẫu mới', invited: 700, responded: 23, rate: 0.033 }], commissions: [{ commission: 10, invited: 300, sampled: 6, rate: 0.02, roi: 1.1 }, { commission: 15, invited: 900, sampled: 45, rate: 0.05, roi: 1.6 }], products: [{ productId: '1', title: 'Bông tai nữ dáng tròn', shipped: 12, sold: 5, rate: 0.41 }] },
    }
  })
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-pick-e2e-'))
  const locale = process.argv[3] || 'zh-CN'
  const shots = process.argv[2] || join(__dirname, '..', 'test-artifacts', 'creator-pick')
  const dataDir = join(root, '.videogenerate')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  seed(join(dataDir, 'db'))
  const errors = []
  const env = { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: ['--proxy-server=127.0.0.1:9', process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if ((message.type() === 'error' || /intlify|\[Vue warn\]/i.test(message.text())) && !/ERR_PROXY|Failed to load resource|ERR_INTERNET/.test(message.text())) errors.push(message.text()) })
    await page.waitForLoadState('domcontentloaded')
    await page.setViewportSize({ width: 1440, height: 900 })
    await app.evaluate(installFakes, { SHOPS })
    const id = (name) => page.locator(`[data-testid="${name}"]`)
    const zh = locale === 'zh-CN'
    const next = async (name) => {
      for (let i = 0; i < 40; i += 1) {
        const hit = await app.evaluate((_e, name) => { const at = globalThis.sent.map((item) => item.name).lastIndexOf(name); if (at < 0) return null; const args = globalThis.sent[at].args; globalThis.sent = globalThis.sent.filter((item) => item.name !== name); return args }, name)
        if (hit) return hit
        await page.waitForTimeout(150)
      }
      throw new Error(`没送到主进程：${name}`)
    }
    /** 页面横向不能溢出；按钮、标签的字不能被裁掉 */
    const tidy = async (where) => {
      const bad = await page.evaluate(() => {
        const out = []
        if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`页面宽 ${document.documentElement.scrollWidth}`)
        for (const el of document.querySelectorAll('.vg-btn, .km-tag, .vg-seg__btn, .vg-chip, th, .vg-dialog__foot')) {
          const box = el.getBoundingClientRect()
          if (!box.width || !el.checkVisibility()) continue
          const style = getComputedStyle(el)
          if (el.scrollWidth > el.clientWidth + 2 && style.overflow !== 'visible' && !el.title && !el.closest('[title]')) out.push(`裁掉：${el.textContent.trim().slice(0, 40)}`)
          const dialog = el.closest('.vg-dialog')
          if (dialog && (box.right > innerWidth + 1 || box.left < -1)) out.push(`弹窗出界：${el.textContent.trim().slice(0, 40)}`)
        }
        return [...new Set(out)]
      })
      assert.deepEqual(bad, [], where)
    }
    const shot = async (name) => {
      for (const [tag, width] of [['', 1440], ['-1100', 1100]]) {
        await page.setViewportSize({ width, height: 900 })
        await page.waitForTimeout(350)
        await page.screenshot({ path: join(shots, `${name}${tag}-${locale}.png`) })
        await tidy(`${name} ${width}`)
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.waitForTimeout(200)
    }
    const open = async (tab, shop, keys = {}) => {
      await page.evaluate(({ tab, shop, keys }) => {
        localStorage.setItem('creatorHub.tab', tab); localStorage.setItem('creatorHub.currentShop', shop)
        for (const [key, value] of Object.entries(keys)) localStorage.setItem(key, value)
        location.hash = '#/'
      }, { tab, shop, keys })
      await page.waitForTimeout(300)
      await page.evaluate(() => { location.hash = '#/plugins/tiktok-creator-hub' })
      await id('creator-hub-page').waitFor({ timeout: 60_000 })
    }

    if (!zh) { await id('app-account-entry').click(); await id('app-locale-select').selectOption(locale); await page.waitForTimeout(800) }

    /* 1. 找达人：默认按适合程度排，选中很适合的，发邀约先试 50 人 */
    await open('discover', 's-b', { 'creatorHub.findSource': 'market' })
    const market = id('creator-hub-market')
    await id('creator-hub-market-table').locator('tbody tr').first().waitFor()
    const first = (await next('marketBrowse'))[0]
    assert.deepEqual([first.query.sort, first.query.goods], ['fit', ['earring', 'necklace']], '按店里在卖的货默认')
    assert.equal(await id('creator-hub-market-table').locator('tbody tr').count(), 20)
    if (zh) assert.match(await id('creator-hub-market-summary').innerText(), /86/)
    const firstRow = await id('creator-hub-market-table').locator('tbody tr').first().innerText()
    assert.match(firstRow, /96%/, '履约率直接在表里')
    if (zh) assert.match(firstRow, /我们寄 2 发 1/)
    // 第 1 行离窗口顶多远、一屏能看到几个人
    const seen = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="creator-hub-market-bar"]').getBoundingClientRect().top
      const rows = [...document.querySelectorAll('[data-testid="creator-hub-market-table"] tbody tr')].map((row) => row.getBoundingClientRect())
      return { top: Math.round(rows[0].top), rows: rows.filter((box) => box.bottom <= Math.min(bar, innerHeight)).length }
    })
    console.log('first row top / full rows', JSON.stringify(seen))
    if (zh) assert.ok(seen.rows >= 9, `一屏约 10 人：${JSON.stringify(seen)}`)
    await shot('1-find')

    assert.match(await id('creator-hub-break-even').first().innerText(), /23[.,]089[\s\S]*2/)
    assert.match(await id('creator-hub-ex-own').innerText(), /2/)

    /* 1b. 履约率筛选一选就生效；右侧资料；切走再回来勾选还在 */
    await id('creator-hub-market-rate').selectOption('min80')
    assert.deepEqual([(await next('marketBrowse'))[0].query].map((query) => [query.fulfillMin, query.fulfillKnown]), [[0.8, undefined]])
    await id('creator-hub-market-rate-note').waitFor()
    await id('creator-hub-market-rate').selectOption('')
    assert.equal((await next('marketBrowse'))[0].query.fulfillMin, undefined)
    const boxes = id('creator-hub-market-table').locator('tbody input[type=checkbox]')
    await boxes.nth(1).check()
    await id('creator-hub-market-table').locator('tbody tr').nth(0).locator('.ch-person-btn').click()
    const detail = id('creator-hub-detail-dialog')
    await id('creator-hub-detail-fulfill').waitFor()
    assert.match(await id('creator-hub-detail-fulfill').innerText(), /96%/)
    await shot('1b-detail')
    const theme = (value) => page.evaluate((value) => { const old = document.documentElement.dataset.appTheme; document.documentElement.dataset.appTheme = value; return old }, value)
    const dark = await theme('light-teal')
    await shot('1b-detail-light')
    await theme(dark)
    await id('creator-hub-market-table').locator('tbody tr').nth(1).locator('.ch-person-btn').click()
    await page.waitForFunction(() => /72%/.test(document.querySelector('[data-testid="creator-hub-detail-fulfill"]')?.textContent || ''))
    await id('creator-hub-detail-star').click()
    assert.equal((await next('setPoolStar'))[0].starred, true)
    await id('creator-hub-detail-invite').click()
    await id('creator-outreach-invite-dialog').waitFor()
    await page.keyboard.press('Escape')
    await id('creator-outreach-invite-dialog').waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await detail.waitFor({ state: 'detached' })
    await id('creator-hub-tab-samples').click()
    await id('creator-hub-market').waitFor({ state: 'detached' })
    await id('creator-hub-tab-discover').click()
    assert.equal(await boxes.nth(1).isChecked(), true, '切到别的页再回来，勾选还在')
    for (const source of ['library', 'my']) { await id(`creator-hub-src-${source}`).click(); await page.waitForTimeout(500); await shot(`1c-${source}`) }
    await id('creator-hub-src-market').click()
    assert.equal(await boxes.nth(1).isChecked(), true)
    // 选「全部店铺」也能找：用上次用的、登录有效的店，旁边能换
    await id('creator-hub-shop-switch').selectOption('all')
    await id('creator-hub-find-shop').waitFor()
    await id('creator-hub-find-shop').selectOption('s-c')
    for (let i = 0; i < 20 && (await next('marketBrowse'))[0].query.shopId !== 's-c'; i += 1);
    await shot('1d-all-shops')
    await id('creator-hub-shop-switch').selectOption('s-b')
    await id('creator-hub-market-table').locator('tbody tr').first().waitFor()
    await page.waitForTimeout(400)
    await app.evaluate(() => { globalThis.sent = [] })
    await id('creator-hub-market-more').click()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(shots, `1-find-more-${locale}.png`) })
    await id('creator-hub-market-more').click()
    await page.keyboard.press('Escape')

    /* 2. 选类目 */
    await id('creator-hub-category').click()
    const menu = id('creator-hub-category-menu')
    await menu.waitFor()
    await page.waitForTimeout(600)
    await shot('2-category')
    const kids = menu.locator('[aria-pressed]')
    assert.ok(await kids.count() > 1, '有类目可以选')
    await kids.nth(1).click()
    await id('creator-hub-category-done').click()
    await id('creator-hub-market-search').click()
    const picked = (await next('marketBrowse'))[0]
    assert.ok(picked.query.categoryIds?.length, `类目要带过去：${JSON.stringify(picked.query)}`)

    /* 3. 先试发 50 人 */
    await id('creator-hub-pick-strong').click()
    assert.equal((await next('marketBrowse'))[0].strong, true)
    await page.waitForTimeout(300)
    await market.locator('tbody tr input[type=checkbox]').last().check()
    await id('creator-hub-market-bar').getByRole('button').last().click()
    const invite = id('creator-outreach-invite-dialog')
    await invite.locator('.co-picker .vg-btn--soft').first().click()
    await id('creator-outreach-message').fill('Chào {shop}')
    await id('creator-outreach-mode').waitFor()
    await shot('3-trial')
    await id('creator-outreach-start').click()
    const created = (await next('outreachCreate'))[0]
    assert.deepEqual([created.trial, created.creators.length > 50, created.creators[0].fit], [true, true, 'strong'])

    /* 任务列表：试发的几种状态 */
    await open('outreach', 'all')
    await page.waitForTimeout(800)
    await shot('3b-tasks')

    /* 4. 给老达人发新品 */
    await open('discover', 'all', { 'creatorHub.findSource': 'my' })
    await id('creator-hub-repeat-open').click()
    const repeat = id('creator-hub-repeat-dialog')
    await repeat.locator('tbody tr').first().waitFor()
    for (const shop of ['s-a', 's-b']) {
      const pick = id(`creator-hub-repeat-pick-${shop}`)
      if (!(await pick.count())) continue
      await pick.click()
      await page.waitForTimeout(300)
      await repeat.locator('.co-picker__item', { hasText: 'Bông tai nữ' }).locator('button').click()
      await page.waitForTimeout(200)
    }
    await shot('4-repeat')
    await id('creator-hub-repeat-start').click()
    const started = (await next('repeatStart'))[0]
    assert.deepEqual(started.shops.map((shop) => shop.shopId).sort(), ['s-a', 's-b'])
    assert.ok(started.shops.every((shop) => shop.product.productId && shop.product.commission > 0 && shop.creatorIds.length))

    /* 5. 邀约效果 */
    await open('outreach', 'all')
    await id('creator-outreach-sub-effect').click()
    await id('creator-hub-effect-funnel').waitFor()
    assert.deepEqual(await app.evaluate(() => globalThis.days), [30], '默认看近 30 天')
    await shot('5-effect')
    await id('creator-hub-effect-view-money').click()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(shots, `5-effect-money-${locale}.png`) })
    await id('creator-hub-effect-action').click()
    await id('creator-hub-market').waitFor()
    assert.deepEqual(errors, [])
    console.log('creator pick e2e ok', locale)
  } catch (error) {
    const page = await app.firstWindow().catch(() => null)
    await page?.screenshot({ path: join(shots, `failed-${locale}.png`) }).catch(() => undefined)
    if (errors.length) console.error('页面报错：', errors.slice(0, 6))
    throw error
  } finally {
    await app.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
