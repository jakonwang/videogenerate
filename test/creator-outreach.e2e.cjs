/**
 * 邀约与消息：每个会往平台写东西的按钮都在真实界面点到最后一步，核对送到主进程的内容。
 * 平台那一步全部换成假的，不会真发。查过的老毛病：响应式对象传给主进程报「could not be cloned」、换店/换会话后发错人、断网没提示。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/creator-outreach.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { _electron: electron } = require('playwright')

const A = 'e2e-shop-a'
const B = 'e2e-shop-b'
const CREATOR = '7490000000000000001'
const OLD = '7490000000000000002'

function seed(dir) {
  const now = Date.now()
  const hub = new DatabaseSync(join(dir, 'tiktok-creator-hub.sqlite'))
  hub.exec(`
    CREATE TABLE IF NOT EXISTS ch_shops (id TEXT PRIMARY KEY, shop_id TEXT, updated_at INTEGER NOT NULL, cookie_encrypted TEXT, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ch_pool (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL, creator_id TEXT NOT NULL, last_seen_at INTEGER NOT NULL, payload TEXT NOT NULL);
  `)
  for (const [id, name, shopId] of [[A, 'Shop A', '7000000000000000001'], [B, 'Shop B', '7000000000000000002']]) {
    const shop = { id, name, region: 'VN', shopId, loginState: 'valid', cookieImportedAt: now, lastSyncAt: now, createdAt: now, updatedAt: now }
    hub.prepare('INSERT INTO ch_shops (id, shop_id, updated_at, cookie_encrypted, payload) VALUES (?, ?, ?, NULL, ?)').run(id, shopId, now, JSON.stringify(shop))
  }
  const creator = {
    id: `${A}:${CREATOR}`, shopId: A, creatorId: CREATOR, handle: 'alice', nickname: 'Alice', region: 'VN', followers: 4200, level: 5, gmv: 12000000, gmvRange: '1M₫+', unitsSold: 900, avgViews: 8000, medianViews: 900, engagementRate: 0.012, liveAvgViewers: 0, topGender: { key: 'Female', share: 0.41 }, categories: [], topVideos: [],
    topAges: [], risingStar: false, invitedIn90d: false, collaborated: false, blockedByShop: false, starred: false, sources: ['hoa tai'], lists: ['L1'], firstSeenAt: now, lastSeenAt: now,
  }
  hub.prepare('INSERT INTO ch_pool (id, shop_id, creator_id, last_seen_at, payload) VALUES (?, ?, ?, ?, ?)').run(creator.id, A, CREATOR, now, JSON.stringify(creator))
  // 合作过的人：平台不收邀约，发邀约时要自动改成私信
  const old = { ...creator, id: `${A}:${OLD}`, creatorId: OLD, handle: 'bob', nickname: 'Bob', collaborated: true, lists: [], topVideos: [{ title: 'x', products: ['Bông tai nơ'] }] }
  hub.prepare('INSERT INTO ch_pool (id, shop_id, creator_id, last_seen_at, payload) VALUES (?, ?, ?, ?, ?)').run(old.id, A, OLD, now, JSON.stringify(old))
  hub.close()
}

/** 在主进程里换掉会联网、会写平台的接口 */
function installFakes({ ipcMain }, { A, B, CREATOR }) {
  const g = globalThis
  g.sent = []
  g.offline = false
  g.waits = {}
  const DAY = 86_400_000
  const now = Date.now()
  const fake = (name, run) => { ipcMain.removeHandler(`plugin:tiktokCreatorHub:${name}`); ipcMain.handle(`plugin:tiktokCreatorHub:${name}`, (_event, ...args) => run(...args)) }
  const record = (name, reply) => fake(name, (...args) => { g.sent.push({ name, args }); return reply(...args) })
  const task = (shopId, kind, extra = {}) => ({ id: `t-${kind}`, shopId, shopName: 'Shop', kind, name: `任务 ${kind}`, status: 'done', message: '', createdAt: now, total: 1, counts: { queued: 0, running: 0, done: 1, skipped: 0, failed: 0, stopped: 0 }, ...extra })
  g.tasks = []
  fake('outreachList', () => g.tasks)
  fake('outreachDetail', (id) => ({ task: g.tasks.find((item) => item.id === id) || task(A, 'invite'), items: [{ id: 'i1', taskId: id, creatorId: CREATOR, handle: 'alice', nickname: 'Alice', status: 'failed', error: 'OUTREACH_HTTP_502', at: now }] }))
  fake('platformQuota', () => null)
  fake('outreachProducts', (payload) => ({ total: 2, rows: [{ productId: '900', title: '耳环', stock: 5, sold: 1, price: 98000, currency: 'VND' }, { productId: '901', title: '项链', stock: 5, sold: 1 }], last: [{ productId: '900', title: '耳环', commission: 10 }], adsCommission: 3, q: payload.q }))
  record('outreachCreate', (input) => { if (g.failKind === input.kind) { g.failKind = ''; throw new Error('OUTREACH_PAGE_OFFLINE') } return task(input.shopId, input.kind, { counts: { queued: input.creators.length, running: 0, done: 0, skipped: 0, failed: 0, stopped: 0 } }) })
  fake('outreachProductFacts', () => ({ 900: { stock: 5, sold28: 7137, creators30: 12, sampleCost: 30000, perOrder: 9000, breakEvenOrders: 4, currency: 'VND' } }))
  fake('outreachRewrite', ({ text }) => [`${text} 1`, `${text} 2`])
  record('outreachSaveSettings', (value) => value)
  for (const name of ['outreachPause', 'outreachResume', 'outreachStop', 'outreachRetry', 'outreachRemove']) record(name, (id) => { if (name === 'outreachRetry') throw new Error('OUTREACH_RETRY_NONE'); return g.tasks.find((item) => item.id === id) || { ok: true } })
  /* 邀约组 */
  const group = (shopId, id) => ({ id, shopId, name: `组 ${shopId === A ? 'A' : 'B'}${id}`, status: 'ongoing', startAt: now - 20 * DAY, endAt: now + 20 * DAY, updatedAt: now, creators: 10, accepted: 2, posted: 1, sampleApply: 1, sampleWait: 0, freeSample: true, products: [{ productId: '900', commission: 10, adsCommission: 3 }, { productId: '901', commission: 12, adsCommission: 3 }], ours: true, syncedAt: now })
  fake('groupsSummary', async (shopId) => { if (g.waits[shopId]) await new Promise((r) => setTimeout(r, g.waits[shopId])); return { shopId, syncedAt: now, counts: { ongoing: 2, ending: 0, ended: 0 }, stale: 1, notFull: 2, ongoingLimit: 1000, week: { invited: 0, accepted: 0 }, quota: null, syncing: false } })
  fake('groupsList', async ({ shopId }) => { if (g.waits[shopId]) await new Promise((r) => setTimeout(r, g.waits[shopId])); return { rows: [group(shopId, '1'), group(shopId, '2')], total: 2, page: 1, pageSize: 50 } })
  fake('groupsPreview', () => ({ groups: 1, creators: 10, accepted: 2, remove: 8, endGroups: 0, seconds: 20 }))
  record('groupsStart', (input) => task(input.shopId, 'groups', { op: input.op }))
  fake('fillPlan', ({ creators }) => ({ groups: [{ id: '1', name: '组', room: 40 }], room: 40, ready: creators.length, skipped: {} }))
  record('fillStart', (input) => task(input.shopId, 'invite', { fill: true }))
  fake('marketPickProgress', () => g.pick || null)
  record('marketPickStart', () => (g.pick = { status: 'done', picked: 1, target: 1, excluded: 0, pages: 1 }) && { status: 'running', picked: 0, target: 1, excluded: 0, pages: 0 })
  const person = { id: `${A}:${CREATOR}`, shopId: A, creatorId: CREATOR, handle: 'alice', nickname: 'Alice', invitedIn90d: false, collaborated: false, blocked: false, lists: ['L1'] }
  fake('marketPickResult', () => [person])
  fake('marketBrowse', () => ({ rows: [], page: 1, pageSize: 20, loaded: 0, excluded: 0, excludedByReason: {}, kept: 0, hasMore: false }))
  fake('listLists', () => [{ id: 'L1', name: '名单一', count: 1 }])
  fake('listMyCreators', () => [{ key: person.id, shopId: A, creatorId: CREATOR, creatorHandle: 'alice', creatorNickname: 'Alice', tags: [] }])
  /* 收件箱 */
  g.spark = { videoId: `${A}:111`, shopId: A, creatorId: 'c2', status: 'got', requestedAt: now - DAY, nudges: 0, code: '#fAKe/A1b2C3d4E5A1b2C3d4E5A1b2C3d4E5A1b2C3d4E5A1b2C3d4E5A1b+wxyz=', codeAt: now, expireAt: now + 30 * DAY }
  const sparkVideo = { id: `${A}:111`, shopId: A, itemId: '111', title: '#bongtai', creatorId: 'c2', creatorHandle: 'h2', creatorNickname: 'H2', postedAt: now - 15 * DAY, productIds: [], productTitles: ['耳环'], gmv: 1000, orders: 3, views: 5000, gpm: 1, commission: 10, likes: 1, comments: 1, shares: 1, followers: 141, unitsSold: 3, impressions: 9000, clicks: 100, ctr: 0.01, finishRate: 0.1, syncedAt: now }
  fake('sparkList', () => ({ records: [g.spark], worth: [], auto: g.auto || false }))
  fake('listVideosText', () => [JSON.stringify([sparkVideo])])
  record('saveSparkAuto', (on) => (g.auto = on))
  record('sparkApply', () => {
    if (!g.spark.ads) { g.spark = { ...g.spark, ads: { state: 'failed', at: now, error: 'CREATOR_HUB_SPARK_NO_ADS' } }; throw new Error('CREATOR_HUB_SPARK_NO_ADS') }
    return (g.spark = { ...g.spark, ads: { state: 'ok', at: now } })
  })
  const conv = (shopId, id) => ({ shopId, conversationId: id, creatorId: `c${id}`, handle: `h${id}`, locale: 'vi', lastText: 'xin mẫu', lastZh: '要样品', lastAt: now - 3_600_000 * 5, creatorAt: now - 3_600_000 * 5, lastFromMe: false, unread: 1, unreply: true, category: 'sample', updatedAt: now })
  g.replied = []
  const pageOf = (shopId, filter) => ({ rows: (shopId === A ? [conv(A, '1'), conv(A, '2')] : [conv(B, '3')]).filter((row) => filter !== 'unreply' || !g.replied.includes(row.conversationId)), counts: { all: 2, unread: 2, unreply: 2, archived: 0 }, categories: { sample: 2, commission: 0, yes: 0, no: 0, offsite: 0, other: 0 }, syncedAt: now })
  fake('inboxList', ({ shopId, filter }) => pageOf(shopId, filter))
  fake('inboxSummary', () => [{ shopId: A, unread: 0, unreply: 2 - g.replied.length, categories: {} }])
  fake('inboxRefresh', (shopId) => { if (g.offline) throw new Error('OUTREACH_PAGE_OFFLINE'); return pageOf(shopId) })
  const thread = (shopId, id, text) => ({ conversation: conv(shopId, id), messages: [...(id === '2' ? [{ shopId, conversationId: id, messageId: 'code', text: g.spark.code, at: now - 1000, fromMe: false, kind: 'text' }] : []), { shopId, conversationId: id, messageId: `m${id}`, text: `来自 h${id}`, at: now, fromMe: false, kind: 'text' }, ...(text ? [{ shopId, conversationId: id, messageId: 'mine', text, at: now, fromMe: true, kind: 'text' }] : [])] })
  const deal = { title: '珍珠耳环 小巧款 S925 银针', commission: 12, more: 2, at: now - 86400000 }
  fake('inboxThread', ({ shopId, conversationId, local }) => { if (g.offline && !local) throw new Error('OUTREACH_PAGE_OFFLINE'); return { ...thread(shopId, conversationId), deal } })
  fake('inboxTranslate', async ({ text }) => { await new Promise((r) => setTimeout(r, g.waits.translate || 0)); return { lang: 'vi', text: `VI:${text}` } })
  record('inboxSuggest', ({ conversationId }) => { if (!g.suggest) throw new Error('Missing 对话平台 chat model or API Key'); return { category: 'sample', zh: `中文 ${conversationId}`, text: `VI ${conversationId}`, lang: 'vi', asking: '几天能到', about: '邀约里的话', sure: conversationId !== '2' } })
  record('inboxSend', ({ shopId, conversationId, text }) => {
    const value = thread(shopId, conversationId, text)
    if (g.unsure) value.messages.at(-1).state = 'unsure'
    else { g.replied.push(conversationId); value.conversation = { ...value.conversation, unreply: false, lastFromMe: true } }
    return value
  })
  fake('inboxAutoSettings', () => ({ enabled: false, rules: { sample: { on: true, text: '好的' }, commission: { on: false, text: '佣金' }, yes: { on: true, text: '欢迎' } }, dailyMax: 33, archiveRejected: true, watch: true, usedToday: 0 }))
  record('saveInboxAutoSettings', (_shopId, value) => ({ ...value, usedToday: 0 }))
  fake('getCreatorDetail', ({ handle } = {}) => ({ samples: [], videos: [], orders: { count: handle === 'h2' ? 3 : 0 }, ...(handle === 'h2' ? { platformRate: 0.86, pool: { followers: 126000, medianViews: 48200, engagementRate: 0.062, gmv: 186000000, gmvRange: '', videoGmv: 150000000, liveGmv: 36000000, topGender: { key: 'FEMALE', share: 0.92 } } } : {}) }))
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-outreach-e2e-'))
  const shots = process.argv[2] || join(__dirname, '..', 'test-artifacts', 'creator-outreach')
  const dataDir = join(root, '.videogenerate')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  seed(join(dataDir, 'db'))
  const errors = []
  const env = { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir }
  delete env.ELECTRON_RUN_AS_NODE
  // 代理指到打不通的地方：就算漏了哪个接口没换掉，也连不上平台
  const app = await electron.launch({ args: ['--proxy-server=127.0.0.1:9', process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(12_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if ((message.type() === 'error' || /intlify|\[Vue warn\]/i.test(message.text())) && !/ERR_PROXY|Failed to load resource|ERR_INTERNET/.test(message.text())) errors.push(message.text()) })
    await page.waitForLoadState('domcontentloaded')
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    await app.evaluate(installFakes, { A, B, CREATOR })
    const id = (name) => page.locator(`[data-testid="${name}"]`)
    /** 等下一次送到主进程的内容 */
    const next = async (name) => {
      for (let i = 0; i < 40; i += 1) {
        const hit = await app.evaluate((_electron, name) => { const at = globalThis.sent.findIndex((item) => item.name === name); return at < 0 ? null : globalThis.sent.splice(at, 1)[0].args }, name)
        if (hit) return hit
        await page.waitForTimeout(150)
      }
      throw new Error(`没送到主进程：${name}；页面上写着：${(await page.locator('.vg-dialog [role=alert], .vg-notice').allInnerTexts()).join(' | ')}`)
    }
    const open = async (tab, shop, sub, source = 'library') => {
      await page.evaluate(({ tab, shop, sub, source }) => { localStorage.setItem('creatorHub.tab', tab); localStorage.setItem('creatorHub.findSource', source); localStorage.setItem('creatorHub.currentShop', shop); if (sub) localStorage.setItem('creatorHub.outreachSub', sub); localStorage.setItem('creatorHub.marketTemplates', JSON.stringify([{ name: '模板', form: { keyword: 'hoa tai', categoryIds: ['1', '2'], sort: 'gmv' } }])); window.location.hash = '#/' }, { tab, shop, sub, source })
      await page.waitForTimeout(300)
      await page.evaluate(() => { window.location.hash = '#/plugins/tiktok-creator-hub' })
      await id('creator-hub-page').waitFor({ timeout: 60_000 })
    }

    if (process.env.VG_E2E_ONLY !== 'spark') {
    /* 1. 邀约：所有可选项都打开 */
    await open('discover', A)
    const pickRow = async (name) => { const box = id('creator-hub-discover').locator('tbody tr', { hasText: name }).locator('input[type=checkbox]').first(); await box.waitFor(); if (!(await box.isChecked())) await box.click() }
    const pickAlice = () => pickRow('Alice')
    await pickAlice()
    await pickRow('Bob')
    await id('creator-outreach-invite-btn').click()
    const invite = id('creator-outreach-invite-dialog')
    // 一页就能看完：谁怎么联系、什么货、说什么
    await invite.locator('.cc-good', { hasText: '7,137' }).waitFor()
    assert.match(await invite.locator('.cc-good').first().innerText(), /12 位达人[\s\S]*卖 4 单回本/)
    assert.match(await id('creator-contact-people').innerText(), /Alice[\s\S]*发邀约[\s\S]*Bob[\s\S]*私信介绍这款/)
    assert.match(await id('creator-outreach-message').inputValue(), /7\.100 đơn.*mẫu miễn phí/)
    await id('creator-contact-why-sold').click()
    assert.doesNotMatch(await id('creator-outreach-message').inputValue(), /7\.100/)
    await id('creator-contact-why-sold').click()
    await page.screenshot({ path: join(shots, 'contact.png') })
    await id('creator-contact-swap').click()
    await invite.locator('.co-picker .vg-btn--soft').first().click()
    await id('creator-outreach-more').click()
    await id('creator-contact-review').locator('.vg-seg__btn').last().click()
    await id('creator-outreach-message').fill('Chào {shop}')
    await id('creator-contact-rewrite').click()
    await invite.locator('.co-variant').nth(1).waitFor()
    await invite.locator('.co-variant input').nth(0).click()
    await id('creator-outreach-follow').locator('.co-sect__head').click()
    await id('creator-outreach-window').locator('.vg-seg__btn').nth(1).click()
    await id('creator-outreach-window').locator('.co-chip').click()
    // 关掉也记得：不问，再打开还在
    await page.keyboard.press('Escape')
    await invite.waitFor({ state: 'detached' })
    await id('creator-outreach-invite-btn').click()
    assert.equal(await id('creator-outreach-message').inputValue(), 'Chào {shop}')
    assert.equal(await invite.locator('.cc-good').count(), 2)
    await id('creator-contact-part-old').click()
    assert.match(await id('creator-contact-preview').innerText(), /Chào Bob[\s\S]*bông tai/)
    await page.screenshot({ path: join(shots, 'invite.png') })
    // 邀约建好了、私信没成：再点只补私信，不重复发邀约
    await app.evaluate(() => { globalThis.failKind = 'message' })
    await id('creator-outreach-start').click()
    const [created] = await next('outreachCreate')
    assert.equal(created.shopId, A)
    assert.equal(created.kind, 'invite')
    assert.deepEqual(created.creators.map((item) => item.creatorId), [CREATOR])
    assert.deepEqual(created.products.map((item) => [item.productId, item.commission, item.adsCommission]), [['900', 10, 3], ['901', 10, 3]])
    assert.deepEqual(created.variants, ['Chào {shop} 2'], '只带勾着的改写')
    assert.deepEqual([created.freeSample, created.sampleAutoReview], [true, true])
    assert.deepEqual(created.follow.days, [3, 4])
    assert.equal(created.follow.variants.length, created.follow.messages.length)
    assert.deepEqual(created.window, { from: '09:00', to: '21:00', weekdays: true })

    await next('outreachCreate')
    await invite.locator('.vg-notice--danger').waitFor()
    await id('creator-outreach-start').click()
    const [again] = await next('outreachCreate')
    assert.deepEqual([again.kind, again.creators.map((item) => item.creatorId), again.products.map((item) => item.productId)], ['message', [OLD], ['900']])
    assert.match(again.texts[OLD], /bông tai/)
    assert.doesNotMatch(again.message, /\{goods\}/)
    // 留在原页接着选，勾选清掉，进度点提示去看
    await invite.waitFor({ state: 'detached' })
    assert.equal(await id('creator-hub-discover').count(), 1)
    assert.equal(await id('creator-hub-discover').locator('tbody input[type=checkbox]:checked').count(), 0)
    await page.locator('text=已排队发送 2 人').first().waitFor()
    await page.screenshot({ path: join(shots, 'sent.png') })
    await id('creator-hub-toast-go').click()
    await id('creator-hub-discover').waitFor({ state: 'detached' })
    assert.equal(await app.evaluate(() => globalThis.sent.filter((item) => item.name === 'outreachCreate').length), 0)

    /* 2. 私信：定时、不带改写 */
    await open('discover', A)
    await pickAlice()
    await id('creator-outreach-message-btn').click()
    await id('creator-outreach-message').fill('Chào {name}')
    await id('creator-outreach-start').click()
    const [dm] = await next('outreachCreate')
    assert.deepEqual([dm.kind, dm.message, dm.variants, dm.window.weekdays, dm.follow, dm.endAt], ['message', 'Chào {name}', [], true, undefined, undefined])

    /* 2a. 越南语、浅色、窄窗口 */
    await page.evaluate(() => { localStorage.setItem('contact-old', localStorage.getItem('videogenerate-app-settings') || '{}'); localStorage.setItem('videogenerate-app-settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('contact-old')), locale: 'vi-VN', theme: 'light-teal' })) })
    await page.reload()
    await page.setViewportSize({ width: 1100, height: 800 })
    await open('discover', A)
    await pickAlice()
    await pickRow('Bob')
    await id('creator-outreach-invite-btn').click()
    await invite.locator('.cc-good').first().waitFor()
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(shots, 'contact-vi-1100.png') })
    assert.equal(await invite.locator('.vg-dialog__body, .cc-body').first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, '不能左右滚')
    await page.keyboard.press('Escape')
    await page.evaluate(() => localStorage.setItem('videogenerate-app-settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('contact-old')), locale: 'zh-CN' })))
    await page.reload()
    await page.setViewportSize({ width: 1440, height: 900 })

    /* 2b. 一键挑人：选人数、排序 → 开始 → 读完自动选中 */
    await page.evaluate(() => localStorage.setItem('creatorHub.marketForm', JSON.stringify({ keyword: 'nhẫn', categoryIds: ['7', '8'], sort: 'gmv' })))
    await open('discover', A, undefined, 'market')
    await id('creator-hub-quick-pick').click()
    const quick = id('creator-hub-quick-pick-dialog')
    await quick.locator('.cf-qk .cf-chip').first().click()
    await quick.locator('.co-chips .cf-chip').nth(5).click()
    await id('creator-hub-quick-pick-start').click()
    const [quickPick] = await next('marketPickStart')
    assert.deepEqual([quickPick.query.shopId, quickPick.query.categoryIds, quickPick.query.sort, quickPick.count], [A, ['7', '8'], 'followers', 100])
    assert.equal(typeof quickPick.rules.contactedDays, 'number')
    await quick.waitFor({ state: 'detached' })
    await page.locator('.co-bar__count', { hasText: '1' }).waitFor()
    await app.evaluate(() => { globalThis.pick = null })

    /* 3. 邀约组：清理三种、续期、结束、改商品三种、补满三种来源 */
    await open('outreach', A, 'groups')
    const panel = id('creator-outreach-groups')
    const actbar = id('creator-outreach-groups-actbar')
    const pick = async () => { await panel.locator('tbody tr').first().click(); await actbar.waitFor() }
    const confirm = async () => { await page.locator('[role="alertdialog"], .ask-dialog, .vg-dialog').last().locator('button').last().click() }
    const back = async () => { await id('creator-outreach-sub-groups').click(); await panel.locator('tbody tr').first().waitFor() }
    await panel.locator('tbody tr').first().waitFor()
    for (const [index, op, strategy] of [[0, 'clean', 'cleanEnd'], [1, 'clean', 'cleanKeep'], [2, 'end', 'cleanEnd']]) {
      await pick()
      await id('creator-outreach-groups-clean-picked').click()
      await id('creator-outreach-clean-dialog').locator('.cg-opt').nth(index).click()
      await page.waitForTimeout(150)
      await id('creator-outreach-clean-start').click()
      if (op === 'end') await confirm()
      const [input] = await next('groupsStart')
      assert.deepEqual([input.shopId, input.op, input.scope, input.options.strategy], [A, op, { groupIds: ['1'] }, strategy])
      await back()
    }
    for (const [index, op] of [[2, 'renew'], [3, 'end']]) {
      await pick()
      await actbar.locator('.vg-btn').nth(index).click()
      await confirm()
      const [input] = await next('groupsStart')
      assert.deepEqual([input.op, input.scope], [op, { groupIds: ['1'] }])
      await back()
    }
    await pick()
    await actbar.locator('.vg-btn').nth(1).click()
    const edit = id('creator-outreach-products-dialog')
    await edit.locator('.co-picker .vg-btn--soft').first().click()
    await edit.locator('.vg-seg__btn').nth(1).click()
    await edit.locator('tbody .vg-btn--outline').last().click()
    await edit.locator('.vg-seg__btn').nth(2).click()
    await edit.locator('tbody input[type=number]').first().fill('15')
    await page.screenshot({ path: join(shots, 'group-products.png') })
    await id('creator-outreach-products-start').click()
    const [changed] = await next('groupsStart')
    assert.equal(changed.op, 'products')
    assert.equal(changed.options.addProducts.length, 1)
    assert.deepEqual(changed.options.removeProductIds, ['901'])
    assert.deepEqual(changed.options.commissions, { 900: 15 })
    await back()
    for (const source of [0, 1, 2]) {
      await pick()
      await actbar.locator('.vg-btn').nth(0).click()
      const fill = id('creator-outreach-fill-dialog')
      if (source) await fill.locator('.cg-opt').nth(source).click()
      else {
        await fill.locator('.vg-btn--soft').first().click()
        const [picked] = await next('marketPickStart')
        assert.deepEqual([picked.query.shopId, picked.query.keyword, picked.query.categoryIds, picked.count], [A, 'hoa tai', ['1', '2'], 48])
      }
      await page.waitForFunction(() => !document.querySelector('[data-testid="creator-outreach-fill-start"]')?.disabled)
      await id('creator-outreach-fill-start').click()
      const [input] = await next('fillStart')
      assert.deepEqual([input.shopId, input.groupIds, input.creators.map((item) => item.creatorId)], [A, ['1'], [CREATOR]])
      await back()
    }

    /* 4. 换店：慢的那个店后回来，不能盖住现在这个店；选中的要清掉 */
    await open('outreach', 'all', 'groups')
    await panel.locator('tbody tr', { hasText: '组 A1' }).waitFor()
    assert.equal(await page.locator('.co-subtools select').first().inputValue(), A, '下拉框要写着现在是哪个店')
    await panel.locator('tbody tr').first().click()
    await app.evaluate((_e, shop) => { globalThis.waits[shop] = 900 }, B)
    await page.locator('.co-subtools select').first().selectOption(B)
    assert.equal(await actbar.count(), 0, '换店要清掉选中')
    await page.locator('.co-subtools select').first().selectOption(A)
    await page.waitForTimeout(1500)
    assert.match(await panel.locator('tbody tr').first().innerText(), /组 A1/)
    await app.evaluate(() => { globalThis.waits = {} })

    }
    /* 5a. 没回的：自动打开等最久的，建议先写好，发完看下一位 */
    if (process.env.VG_E2E_ONLY !== 'spark') {
      await app.evaluate(() => { globalThis.suggest = true; globalThis.unsure = true })
      await open('outreach', A, 'unreply')
      const card = id('creator-inbox-suggestion')
      assert.match(await id('creator-inbox-deal').innerText(), /珍珠耳环[\s\S]*12%/)
      await card.getByText('VI 1').waitFor()
      assert.match(await card.innerText(), /几天能到[\s\S]*邀约里的话[\s\S]*中文 1/)
      assert.equal(await card.locator('.km-tag.warning').count(), 0)
      assert.match(await id('creator-outreach-sub-unreply').innerText(), /2/)
      assert.match(await id('creator-inbox-stat-rate').innerText(), /没读到/, '平台没给的不当 0')
      await page.screenshot({ path: join(shots, 'inbox-unreply.png') })
      // 不确定发没发出去：停在这位
      await id('creator-inbox-send-suggestion').click()
      assert.deepEqual((await next('inboxSend'))[0], { shopId: A, conversationId: '1', text: 'VI 1', zh: '中文 1' })
      await page.getByText('还不确定发出去没有').first().waitFor()
      await page.waitForTimeout(500)
      assert.equal(await page.getByText('来自 h1').count(), 1, '不确定时不跳')
      // 切走再回来：不重写一遍
      await id('creator-inbox-conv-2').click()
      await card.getByText('VI 2').waitFor()
      assert.equal(await card.locator('.km-tag.warning').count(), 1, '拿不准的标「要你看」')
      assert.match(await id('creator-inbox-stat-rate').innerText(), /86%/)
      assert.match(await id('creator-inbox-stat-women').innerText(), /92%/)
      await page.screenshot({ path: join(shots, 'inbox-full.png') })
      await id('creator-inbox-conv-1').click()
      await card.getByText('VI 1').waitFor()
      await page.waitForTimeout(900)
      const asked = await app.evaluate(() => globalThis.sent.filter((item) => item.name === 'inboxSuggest').map((item) => item.args[0].conversationId))
      assert.deepEqual(asked, ['1', '2'], '每位只写一次')
      // 发成了：自动到下一位；都回完了留在原处说一声
      await app.evaluate(() => { globalThis.unsure = false })
      await id('creator-inbox-send-suggestion').click()
      await card.getByText('VI 2').waitFor()
      await id('creator-inbox-use-suggestion').click()
      assert.equal(await id('creator-inbox-draft').inputValue(), '中文 2')
      await id('creator-inbox-prepare').click()
      await page.screenshot({ path: join(shots, 'inbox-mine.png') })
      await id('creator-inbox-send').click()
      await page.getByText('没回的都回完了').first().waitFor()
      await id('creator-inbox-conv-2').waitFor({ state: 'detached' })
      // 越南语、浅色、窄窗口
      await app.evaluate(() => { globalThis.replied = [] })
      await page.evaluate(() => { const old = JSON.parse(localStorage.getItem('videogenerate-app-settings') || '{}'); localStorage.setItem('inbox-old', JSON.stringify(old)); localStorage.setItem('videogenerate-app-settings', JSON.stringify({ ...old, locale: 'vi-VN', theme: 'light-teal' })) })
      await page.reload()
      await page.setViewportSize({ width: 1100, height: 800 })
      await open('outreach', A, 'unreply')
      await card.getByText('VI 1').waitFor()
      await id('creator-inbox-conv-2').click()
      await card.getByText('VI 2').waitFor()
      await page.waitForTimeout(3000)
      await page.screenshot({ path: join(shots, 'inbox-vi-1100.png') })
      await page.evaluate(() => localStorage.setItem('videogenerate-app-settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('inbox-old')), locale: 'zh-CN' })))
      await page.reload()
      await page.setViewportSize({ width: 1440, height: 900 })
      await app.evaluate(() => { globalThis.suggest = false; globalThis.replied = []; globalThis.sent.length = 0 })
    }
    /* 5. 收件箱：打开就有内容；翻译时换了人，话不能跟过去 */
    await open('outreach', 'all', 'inbox')
    const conv = (n) => id(`creator-inbox-conv-${n}`)
    // 达人发来的授权码：看得到存好了，一键填到广告后台；没填进去说原因、能再试
    await conv(2).click()
    await id('creator-inbox-spark').waitFor()
    await page.screenshot({ path: join(shots, 'spark-1-saved.png') })
    await id('creator-inbox-spark-apply').click()
    assert.deepEqual(await next('sparkApply'), [{ videoId: `${A}:111` }])
    await id('creator-inbox-spark').locator('.ci-err').waitFor()
    await page.screenshot({ path: join(shots, 'spark-2-failed.png') })
    await id('creator-inbox-spark-apply').click()
    await next('sparkApply')
    await id('creator-inbox-spark').locator('.km-tag.success').waitFor()
    assert.equal(await id('creator-inbox-spark-apply').count(), 0, '填好了就不再给按钮')
    await page.screenshot({ path: join(shots, 'spark-3-done.png') })
    if (process.env.VG_E2E_ONLY === 'spark') {
      await page.evaluate(() => { localStorage.setItem('creatorHub.effect', 'videos') })
      await page.locator('.vg-tabs button, [role=tab]').filter({ hasText: '达人账' }).first().click()
      await page.getByText('视频', { exact: true }).first().click().catch(() => undefined)
      await page.waitForTimeout(1500)
      await page.screenshot({ path: join(shots, 'spark-4-videos.png') })
      await id('creator-hub-spark-auto').click()
      await page.waitForTimeout(400)
      await page.screenshot({ path: join(shots, 'spark-5-auto.png') })
      assert.deepEqual(errors, [])
      return console.log('spark ui ok')
    }
    await conv(1).waitFor({ timeout: 3000 })
    await conv(1).click()
    await page.getByText('来自 h1').waitFor()
    await app.evaluate(() => { globalThis.waits.translate = 700 })
    await id('creator-inbox-draft').fill('你好')
    await id('creator-inbox-prepare').click()
    await conv(2).click()
    await page.getByText('来自 h2').waitFor()
    await page.waitForTimeout(1000)
    assert.equal(await id('creator-inbox-draft').inputValue(), '')
    assert.equal(await id('creator-inbox-send').count(), 0, 'A 的翻译不能变成 B 的待发内容')
    await conv(1).click()
    assert.equal(await id('creator-inbox-draft').inputValue(), '你好', '草稿还在')
    await id('creator-inbox-prepare').click()
    await id('creator-inbox-send').click()
    const [reply] = await next('inboxSend')
    assert.deepEqual(reply, { shopId: A, conversationId: '1', text: 'VI:你好', zh: '你好' })
    await page.getByText('来自 h2').waitFor()
    assert.equal(await id('creator-inbox-draft').inputValue(), '', '自己写的发完也到下一位')
    // AI 没设好：说人话
    await id('creator-inbox-suggest').click()
    await page.getByText('AI 暂时用不了').first().waitFor()
    // 换店：上一个店的会话和草稿都清掉
    await id('creator-inbox-draft').fill('给 A 店的话')
    await page.locator('.co-subtools select').selectOption(B)
    await conv(3).waitFor()
    assert.equal(await id('creator-inbox-draft').count(), 0)

    /* 6. 自动回复设置能存 */
    await id('creator-inbox-auto').click()
    await id('creator-inbox-auto-dialog').waitFor()
    await id('creator-inbox-auto-dialog').locator('.ci-switch').first().click()
    await id('creator-inbox-auto-dialog').locator('textarea').first().fill('收到，马上审核')
    await id('creator-inbox-auto-dialog').locator('.vg-btn--primary').last().click()
    const [autoShop, auto] = await next('saveInboxAutoSettings')
    assert.equal(autoShop, B)
    assert.deepEqual([auto.enabled, auto.rules.sample.text, auto.rules.commission.on, auto.dailyMax], [true, '收到，马上审核', false, 33])

    /* 7. 断网：说人话、能重试 */
    await app.evaluate(() => { globalThis.offline = true })
    await conv(3).click()
    await page.locator('.ci-err', { hasText: '连不上网' }).waitFor()
    await id('creator-inbox-refresh').click()
    await page.locator('.ci-live.is-err', { hasText: '连不上网' }).waitFor()
    await page.screenshot({ path: join(shots, 'offline.png') })
    await app.evaluate(() => { globalThis.offline = false })
    await id('creator-inbox-thread-retry').click()
    await page.locator('.ci-err').waitFor({ state: 'detached' })

    /* 8. 任务：按钮跟状态走，错误不露代码；节奏设置能存 */
    await app.evaluate((_e, shop) => {
      const base = { shopId: shop, shopName: 'Shop A', kind: 'message', message: 'x', createdAt: Date.now(), total: 2, counts: { queued: 1, running: 0, done: 0, skipped: 0, failed: 1, stopped: 0 } }
      globalThis.tasks = [{ ...base, id: 'run', name: '在发的', status: 'running', note: 'window', window: { from: '09:00', to: '21:00' }, nextAt: Date.UTC(2026, 11, 25, 2) }, { ...base, id: 'pause', name: '暂停的', status: 'paused', note: 'failures' }, { ...base, id: 'end', name: '停了的', status: 'stopped' }]
    }, A)
    await open('outreach', A, 'tasks')
    const row = (name) => id('creator-outreach-panel').locator('tbody tr', { hasText: name })
    await row('在发的').waitFor()
    assert.deepEqual([await row('在发的').locator('td').last().locator('button').count(), await row('暂停的').locator('td').last().locator('button').count(), await row('停了的').locator('td').last().locator('button').count()], [3, 4, 2])
    assert.match(await row('在发的').innerText(), /店铺当地 12-25 09:00/)
    await row('在发的').locator('button').first().click()
    assert.deepEqual(await next('outreachPause'), ['run'])
    await row('暂停的').locator('button').first().click()
    assert.deepEqual(await next('outreachResume'), ['pause'])
    await row('停了的').locator('button').first().click()
    await page.getByText('可能已经发出去了').first().waitFor()
    await row('暂停的').click()
    await id('creator-outreach-detail').waitFor()
    const drawer = await id('creator-outreach-detail').innerText()
    assert.match(drawer, /代码 502/)
    assert.ok(!/OUTREACH_/.test(drawer))
    await page.screenshot({ path: join(shots, 'tasks.png') })
    // 窄屏开着详情：每一行的状态和操作都不用横向滑动
    await page.setViewportSize({ width: 1100, height: 900 })
    await page.waitForTimeout(300)
    const hidden = await page.evaluate(() => {
      const box = document.querySelector('[data-testid="creator-outreach-panel"] .ch-table-scroll')
      const right = box.getBoundingClientRect().right
      return [box.scrollWidth - box.clientWidth, [...box.querySelectorAll('tbody button, tbody .vg-pill')].filter((item) => item.getBoundingClientRect().right > right).length]
    })
    assert.deepEqual(hidden, [0, 0], '窄屏操作列被挡住')
    await page.screenshot({ path: join(shots, 'tasks-1100.png') })
    await page.setViewportSize({ width: 1440, height: 900 })
    // 停止、删除：先问一句，点「取消」什么都不做，确认后才送出去
    const ask = page.locator('[data-testid="ask-dialog"]').last()
    for (const [name, at, api, taskId] of [['暂停的', 1, 'outreachStop', 'pause'], ['停了的', 1, 'outreachRemove', 'end']]) {
      await row(name).locator('td').last().locator('button').nth(at).click()
      await ask.locator('button', { hasText: '取消' }).click()
      await page.waitForTimeout(200)
      assert.equal(await app.evaluate((_e, api) => globalThis.sent.filter((item) => item.name === api).length, api), 0)
      await row(name).locator('td').last().locator('button').nth(at).click()
      await ask.locator('button').last().click()
      assert.deepEqual(await next(api), [taskId])
    }
    await id('creator-outreach-sub-tasks').click()
    await id('creator-outreach-panel').locator('.km-subrow button[aria-expanded]').click()
    await id('creator-outreach-settings').locator('input').first().fill('12')
    await id('creator-outreach-settings').locator('button').click()
    const [saved] = await next('outreachSaveSettings')
    assert.ok(Object.values(saved).includes(12))

    assert.deepEqual(errors, [])
    console.log('creator outreach e2e: ok，截图在', shots)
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
