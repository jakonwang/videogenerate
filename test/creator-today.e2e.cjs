/**
 * 达人中心「今天」和「达人与效果」：三家店的清单、办完了、一起发、名单勾选切页还在、旧链接落对地方、窄窗口不溢出。
 * 会写平台的接口全部换成假的，不会真发。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/creator-today.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, readFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { _electron: electron } = require('playwright')

const DAY = 86_400_000
const HOUR = 3_600_000
const SHOPS = [['t-a', 'LUMÉE 测试店', 'valid'], ['t-b', 'ARUA 测试店', 'valid'], ['t-c', 'FASHION 测试店', 'expired']]

async function seed(dir) {
  const now = Date.now()
  const db = new DatabaseSync(join(dir, 'tiktok-creator-hub.sqlite'))
  // 建表语句和达人中心的主测试同一份
  db.exec((await readFile(join(__dirname, 'tiktok-creator-hub-electron.e2e.cjs'), 'utf8')).match(/db\.exec\(`([\s\S]*?)`\)/)[1])
  SHOPS.forEach(([id, name, loginState], index) => {
    const shop = { id, name, region: 'VN', shopId: `700000000000000000${index}`, loginState, cookieImportedAt: now, lastSyncAt: now - HOUR, stageSyncedAt: Object.fromEntries(['samples', 'creators', 'videos', 'orders'].map((key) => [key, now - HOUR])), createdAt: now, updatedAt: now }
    db.prepare('INSERT INTO ch_shops (id, shop_id, updated_at, cookie_encrypted, payload) VALUES (?, ?, ?, NULL, ?)').run(id, shop.shopId, now, JSON.stringify(shop))
    for (const product of ['P1', 'P2']) {
      const cost = { id: `${id}:${product}:*`, shopId: id, productId: product, productTitle: `Bông tai ${product}`, unitCost: 21000, shippingCost: 14000, updatedAt: now }
      if (index < 2) db.prepare('INSERT INTO ch_product_costs (id, shop_id, product_id, updated_at, payload) VALUES (?, ?, ?, ?, ?)').run(cost.id, id, product, now, JSON.stringify(cost))
    }
    for (let n = 1; n <= 6; n += 1) {
      const creatorId = `${index + 1}00${n}`
      const who = { creatorId, creatorHandle: `daren${creatorId}`, creatorNickname: `达人 ${creatorId}` }
      const stage = n === 6 ? 'pending_review' : n === 5 ? 'awaiting_content' : 'completed'
      const sample = { id: `${id}:s${n}`, shopId: id, applyId: `s${n}`, ...who, followers: 3000 * n, productId: 'P1', productTitle: 'Bông tai P1', skuId: 'x', status: 40, stage, hasSampleOrder: stage !== 'pending_review', canApprove: true, createdAt: now - 25 * DAY, stageSince: now - 9 * DAY, firstSeenAt: now, syncedAt: now }
      db.prepare('INSERT INTO ch_samples (id, shop_id, creator_id, product_id, status, created_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(sample.id, id, creatorId, 'P1', 40, sample.createdAt, now, JSON.stringify(sample))
      if (n > 4) continue
      const video = { id: `${id}:v${n}`, shopId: id, itemId: `v${n}`, title: `Video ${n}`, postedAt: now - (creatorId === '1001' ? 20 : 10) * DAY, ...who, productIds: ['P1'], productTitles: [], followers: 3000, views: 900 * n, likes: 9, comments: 1, shares: 0, itemsSold: 0, refundedGmv: 0, refundedItems: 0, finishRate: 0.02, gpm: 0, gmv: 0, orders: 0, commission: 0, syncedAt: now }
      db.prepare('INSERT INTO ch_videos (id, shop_id, creator_id, posted_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?)').run(video.id, id, creatorId, video.postedAt, now, JSON.stringify(video))
      for (let k = 0; k < (5 - n) * 6; k += 1) {
        const order = { id: `${id}:o${n}-${k}:S`, shopId: id, orderId: `o${n}-${k}`, skuId: 'S', productId: 'P1', productTitle: 'Bông tai P1', ...who, contentType: 'video', createdAt: now - (2 + k) * DAY, unitPrice: 129000, quantity: 1, amount: 129000, refundQuantity: 0, returnQuantity: 0, settlementStatus: 300, commissionBase: 129000, estCommission: 12900, estAdsCommission: 0, standardRate: 0.1, syncedAt: now }
        db.prepare('INSERT INTO ch_orders (id, shop_id, creator_id, created_at, synced_at, payload) VALUES (?, ?, ?, ?, ?, ?)').run(order.id, id, creatorId, order.createdAt, now, JSON.stringify(order))
      }
    }
  })
  // 达人库里一位正在卖耳环的新人
  db.exec('CREATE TABLE IF NOT EXISTS ch_pool (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, last_seen_at INTEGER NOT NULL, payload TEXT NOT NULL)')
  const fresh = { id: 't-b:9001', shopId: 't-b', creatorId: '9001', handle: 'nganbling', nickname: 'Ngân Bling', followers: 4820, categories: ['Fashion Accessories'], gmv: 62000000, unitsSold: 300, avgViews: 5000, medianViews: 2930, liveAvgViewers: 0, topAges: [], risingStar: false, invitedIn90d: false, collaborated: false, blockedByShop: false, topVideos: [{ itemId: 'a', title: 'x', plays: 9000, likes: 9, products: ['Bông tai nữ'], postedAt: now - 2 * DAY }, { itemId: 'b', title: 'y', plays: 9000, likes: 9, products: ['Bông tai bạc'], postedAt: now - 4 * DAY }], starred: false, sources: ['Market'], firstSeenAt: now, lastSeenAt: now }
  db.prepare('INSERT INTO ch_pool (id, shop_id, creator_id, last_seen_at, payload) VALUES (?, ?, ?, ?, ?)').run(fresh.id, 't-b', '9001', now, JSON.stringify(fresh))
  db.close()
}

function installFakes({ ipcMain }) {
  const g = globalThis
  g.sent = []
  const HOUR = 3_600_000
  const now = Date.now()
  const fake = (name, run) => { ipcMain.removeHandler(`plugin:tiktokCreatorHub:${name}`); ipcMain.handle(`plugin:tiktokCreatorHub:${name}`, (_event, ...args) => run(...args)) }
  const zero = { count: 0 }
  const row = (shopId, extra = {}) => ({ shopId, loginExpired: false, samplesKnown: true, inboxKnown: true, review: { ...zero, expiring: 0, over: 0 }, ship: { ...zero }, reply: { ...zero }, nudge: { ...zero, tomorrow: 0 }, stopped: [], done: { review: 0, reply: 0, nudge: 0 }, sending: [], ...extra })
  g.busy = () => [
    row('t-a', { review: { count: 9, expiring: 3, over: 0, firstAt: now + 6.5 * HOUR }, ship: { count: 4, firstBy: now + 26 * HOUR }, reply: { count: 5, oldestAt: now - 50 * HOUR }, nudge: { count: 21, tomorrow: 3 }, done: { review: 12, reply: 8, nudge: 3 }, sending: [{ kind: 'invite', used: 120, limit: 200, left: 1480 }], follow: { at: now + 24 * HOUR, people: 34 } }),
    row('t-b', { review: { count: 4, expiring: 0, over: 0, firstAt: now + 70 * HOUR }, reply: { count: 2, oldestAt: now - 5 * HOUR }, stopped: [{ taskId: 'halt', kind: 'invite', name: '邀约 12-27', note: 'failures', left: 48 }] }),
    row('t-c', { loginExpired: true, inboxKnown: false }),
  ]
  g.quiet = () => ['t-a', 't-b', 't-c'].map((id) => row(id, { nudge: { count: 0, tomorrow: id === 't-a' ? 6 : 0 }, done: { review: 13, reply: 7, nudge: 21 } }))
  g.todayRows = g.busy
  fake('outreachToday', (shopId) => g.todayRows().filter((item) => !shopId || item.shopId === shopId))
  const counts = { queued: 2, running: 0, done: 0, skipped: 0, failed: 0, stopped: 0 }
  const task = (input, extra = {}) => ({ id: 'halt', shopId: input.shopId, shopName: '店', kind: input.kind, name: '邀约 12-27', status: 'paused', note: 'failures', message: '', createdAt: now, total: 2, counts, ...extra })
  fake('outreachList', () => [task({ shopId: 't-b', kind: 'invite' })])
  fake('outreachDetail', () => ({ task: task({ shopId: 't-b', kind: 'invite' }), items: [{ id: 'i1', taskId: 'halt', creatorId: '1', handle: 'a', nickname: 'A', status: 'queued' }] }))
  fake('platformQuota', () => null)
  fake('outreachPlan', ({ creators }) => { const ready = creators.filter((item) => !item.creatorId.endsWith('4')); return { ready: ready.length, today: ready.length, leftToday: 200, limit: 200, usedToday: 0, seconds: 60, skipped: {}, skippedWho: creators.filter((item) => item.creatorId.endsWith('4')).map((item) => ({ creatorId: item.creatorId, skip: 'messaged' })) } })
  fake('outreachProducts', ({ shopId }) => ({ total: 1, rows: [], last: shopId === 't-a' ? [{ productId: '900', title: '耳环', commission: 12 }] : [], adsCommission: 3 }))
  g.failOnce = ''
  fake('outreachCreate', (input) => { if (g.failOnce === input.shopId) { g.failOnce = ''; throw new Error('OUTREACH_PAGE_OFFLINE') } g.sent.push(input); return task(input, { counts: { ...counts, queued: input.creators.length }, status: 'running' }) })
  fake('outreachChinese', ({ text }) => `中文：${text.slice(0, 20)}`)
  for (const name of ['syncShop', 'samplesNudge', 'samplesStart', 'marketWarm', 'inboxRefresh']) fake(name, () => { throw new Error('测试里不该调用 ' + name) })
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-today-e2e-'))
  const shots = process.argv[2] || join(__dirname, '..', 'test-artifacts', 'creator-today')
  const dataDir = join(root, '.videogenerate')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  await seed(join(dataDir, 'db'))
  const env = { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir }
  delete env.ELECTRON_RUN_AS_NODE
  const app = await electron.launch({ args: ['--proxy-server=127.0.0.1:9', process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env })
  const errors = []
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if ((message.type() === 'error' || /intlify|\[Vue warn\]/i.test(message.text())) && !/ERR_|Failed to load resource/.test(message.text())) errors.push(message.text()) })
    await page.waitForLoadState('domcontentloaded')
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    await app.evaluate(installFakes)
    const id = (name) => page.locator(`[data-testid="${name}"]`)
    const shot = async (name) => { await page.waitForTimeout(500); await page.screenshot({ path: join(shots, `${name}.png`) }) }
    const open = async (tab, shop = 'all') => {
      await page.evaluate(([tab, shop]) => { localStorage.setItem('creatorHub.tab', tab); localStorage.setItem('creatorHub.currentShop', shop); localStorage.setItem('creatorHub.ledgerList', 'all'); window.location.hash = '#/' }, [tab, shop])
      await page.waitForTimeout(300)
      await page.evaluate(() => { window.location.hash = '#/plugins/tiktok-creator-hub' })
      await id('creator-hub-page').waitFor({ timeout: 60_000 })
    }
    /** 页面不能横着溢出（表格自己可以滚） */
    const fits = async (what) => {
      const wide = await page.evaluate(() => {
        const box = document.querySelector('[data-testid="creator-hub-page"]').getBoundingClientRect()
        return [...document.querySelectorAll('[data-testid="creator-hub-page"] *')].filter((el) => !el.closest('.ch-table-scroll, .cl-board, svg') && el.getBoundingClientRect().width && el.getBoundingClientRect().right > box.right + 1).slice(0, 3).map((el) => el.className || el.tagName)
      })
      assert.deepEqual(wide, [], `${what} 有东西伸出页面`)
    }

    /* 1. 今天：六件事按急的排，只有第一条是实心按钮 */
    await open('overview')
    const today = id('creator-hub-today')
    await id('creator-hub-today-review').waitFor()
    assert.deepEqual(await today.locator('.ct-todo').evaluateAll((list) => list.map((el) => el.dataset.testid.slice(18))), ['review', 'ship', 'reply', 'nudge', 'stopped', 'login'])
    assert.equal(await today.locator('.vg-btn--primary').count(), 1)
    assert.match(await id('creator-hub-today-review').innerText(), /13[\s\S]*3[\s\S]*6/)
    assert.match(await id('creator-hub-tab-overview').innerText(), /6/, '标签上是还有几件事')
    await id('creator-hub-today-shops').locator('tbody tr').nth(2).waitFor()
    await shot('1-today')
    await fits('今天')
    await page.setViewportSize({ width: 1440, height: 1400 })
    await shot('1-today-full')
    await page.setViewportSize({ width: 1100, height: 800 })
    await shot('1-today-1100')
    await fits('今天（窄）')
    await page.setViewportSize({ width: 1440, height: 900 })

    /* 1b. 今天最值得联系的三组人；三家店的账；自己的号马上拿掉 */
    const pickGroup = (key) => id(`creator-hub-picks-${key}`)
    await pickGroup('back').locator('.ct-man', { hasText: '1001' }).waitFor()
    assert.match(await pickGroup('back').innerText(), /24[\s\S]*20 天/)
    assert.match(await pickGroup('cross').innerText(), /ARUA 测试店 24 单 → LUMÉE 测试店|2001/)
    assert.match(await pickGroup('fresh').innerText(), /Ngân Bling[\s\S]*62/)
    const shopsTable = id('creator-hub-today-shops')
    assert.equal(await shopsTable.locator('thead th').count(), 13)
    await shopsTable.locator('tfoot tr').waitFor()
    await page.waitForFunction(() => /\d/.test(document.querySelector('[data-testid="creator-hub-today-book"] td.num').textContent))
    assert.match(await id('creator-hub-picks-all').innerText(), /[4-7] 人/)
    await pickGroup('back').locator('[data-testid="creator-hub-picks-one"]').first().click()
    await page.locator('.vg-overlay [role="dialog"], [role="dialog"].vg-dialog').first().waitFor()
    await shot('1-pick-message')
    await page.keyboard.press('Escape')
    await page.locator('[role="dialog"]').first().waitFor({ state: 'detached' })
    await pickGroup('fresh').locator('.ch-person-btn').click()
    await id('creator-hub-detail-own').click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="creator-hub-picks-fresh"] .ct-man'))
    await id('creator-hub-detail-own').scrollIntoViewIfNeeded()
    await shot('1-own')
    await id('creator-hub-detail-own').click()
    await pickGroup('fresh').locator('.ct-man').waitFor()
    await page.keyboard.press('Escape')
    await id('creator-hub-detail-dialog').waitFor({ state: 'detached' })

    /* 每条都到能办的地方 */
    await id('creator-hub-today-stopped-go').click()
    await page.locator('.co-row-on').waitFor()
    await id('creator-hub-tab-overview').click()
    await id('creator-hub-today-login-go').click()
    await id('creator-hub-cookie-dialog').waitFor()
    await page.keyboard.press('Escape')
    await id('creator-hub-cookie-dialog').waitFor({ state: 'detached' })
    await id('creator-hub-today-nudge-go').click()
    await id('creator-hub-sample-nudge-dialog').waitFor()
    await shot('1-nudge')
    await page.keyboard.press('Escape')
    await id('creator-hub-today-review-go').click()
    await id('creator-hub-samples').waitFor()
    await shot('1-review')

    /* 2. 办完了 */
    await app.evaluate(() => { globalThis.todayRows = globalThis.quiet })
    await id('creator-hub-tab-overview').click()
    await id('creator-hub-today-clear').waitFor()
    await shot('2-clear')

    /* 3. 达人库：勾选跨三家店，切走再回来还在 */
    await id('creator-hub-tab-effect').click()
    const ledger = id('creator-hub-ledger')
    await ledger.locator('tbody tr').nth(5).waitFor()
    const names = ['1001', '1004', '2001', '3001']
    const box = (name) => ledger.locator('tbody tr', { hasText: name }).locator('input[type=checkbox]')
    for (const name of names) await box(name).check()
    await shot('3-ledger')
    await fits('达人库')
    await page.setViewportSize({ width: 1100, height: 800 })
    await shot('3-ledger-1100')
    await fits('达人库（窄）')
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const sub of ['money', 'videos', 'orders']) {
      await id(`creator-hub-effect-${sub}`).click()
      await id(`creator-hub-${sub}`).waitFor()
      await shot(`3-${sub}`)
      await fits(sub)
    }
    await id('creator-hub-effect-creators').click()
    await id('creator-hub-ledger-bar').waitFor()
    assert.equal(await ledger.locator('tbody input:checked').count(), 4, '切页回来勾选还在')
    await ledger.locator('tbody tr', { hasText: '1001' }).locator('[data-testid="creator-hub-ledger-more"]').click()
    await id('creator-hub-ledger-open').waitFor()
    await shot('3-menu')
    await page.keyboard.press('Escape')
    await id('creator-hub-ledger-open').waitFor({ state: 'detached' })

    /* 4. 三家店一起发：过期的这次不发、跳过的写名字；一家出错，再点只补没成的 */
    await id('creator-hub-ledger-message').click()
    const multi = id('creator-hub-multi-dialog')
    await multi.waitFor()
    await page.waitForFunction(() => !document.querySelector('[data-testid="creator-hub-multi-send"]').disabled || !document.querySelector('[data-testid="creator-hub-multi-text"]').value)
    await id('creator-hub-multi-text').fill('Chào {name}, shop có mẫu mới')
    await multi.locator('button.cx-zh').click()
    await multi.locator('div.cx-zh').waitFor()
    assert.match(await id('creator-hub-multi-t-a').innerText(), /1004/, '跳过的人写出名字')
    await shot('4-message')
    await app.evaluate(() => { globalThis.failOnce = 't-b' })
    await id('creator-hub-multi-send').click()
    await multi.locator('.vg-notice--danger').waitFor()
    await id('creator-hub-multi-send').click()
    await multi.waitFor({ state: 'detached' })
    const sent = await app.evaluate(() => globalThis.sent.splice(0))
    assert.deepEqual(sent.map((item) => item.shopId), ['t-a', 't-b'], '每家店只建一次，登录过期的不发')
    assert.deepEqual(sent[0].window, { from: '09:00', to: '21:00' })
    assert.equal(sent[0].kind, 'message')

    /* 邀约：没选过商品的店这次不发，可以单独发；合作过的自动改成私信 */
    await id('creator-hub-tab-effect').click()
    await ledger.waitFor()
    assert.equal(await ledger.locator('tbody input:checked').count(), 0, '发完清掉勾选')
    for (const name of ['1001', '2001']) await box(name).check()
    await id('creator-hub-ledger-invite').click()
    await multi.waitFor()
    await page.waitForFunction(() => !document.querySelector('[data-testid="creator-hub-multi-send"]').disabled)
    await shot('4-invite')
    await id('creator-hub-multi-send').click()
    await multi.waitFor({ state: 'detached' })
    const [invite, ...rest] = await app.evaluate(() => globalThis.sent.splice(0))
    assert.equal(rest.length, 0)
    assert.equal(invite.shopId, 't-a')
    assert.deepEqual(invite.products, [{ productId: '900', title: '耳环', commission: 12, adsCommission: 3 }])
    assert.equal(invite.kind, 'message', '合作过的人不发邀约，改私信介绍')
    assert.doesNotMatch(invite.message, /\{goods\}/)

    /* 5. 旧链接 */
    for (const [old, target] of [['videos', 'creator-hub-videos'], ['orders', 'creator-hub-orders'], ['creators', 'creator-hub-ledger'], ['overview', 'creator-hub-overview'], ['samples', 'creator-hub-samples']]) {
      await page.evaluate((key) => { window.location.hash = `#/plugins/tiktok-creator-hub?tab=${key}` }, old)
      await id(target).waitFor()
    }
    /* 6. 越南语、浅色、窄窗口也放得下 */
    await app.evaluate(() => { globalThis.todayRows = globalThis.busy })
    await id('app-account-entry').click()
    await id('app-locale-select').selectOption('vi-VN')
    await page.evaluate(() => { document.documentElement.dataset.appTheme = 'light-teal' })
    await page.setViewportSize({ width: 1100, height: 800 })
    await open('overview')
    await id('creator-hub-picks-back').locator('.ct-man').first().waitFor()
    await page.setViewportSize({ width: 1100, height: 1900 })
    await shot('6-today-vi-light-1100')
    await fits('今天（越南语）')
    await page.setViewportSize({ width: 700, height: 1900 })
    await shot('6-today-vi-700')
    await fits('今天（很窄）')
    assert.deepEqual(errors, [])
    console.log('creator-today e2e ok')
  } catch (error) {
    console.log('页面报错', errors)
    const page = app.windows()[0]
    await page?.screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined)
    throw error
  } finally {
    await app.close()
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
