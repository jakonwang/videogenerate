/**
 * 商品管理 · 店铺商品：两万个商品下，列表 / 大图 / 按款式、搜索、筛选、选择、详情、认同款、带去换图、补资料、改价格库存、上下架、复制、操作记录。
 * 临时数据目录，店铺全是假的，不连商家后台。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/store-products-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const COUNT = Number(process.env.STORE_PRODUCTS_COUNT || 20_000)

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-store-products-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  const env = { ...process.env, VG_LICENSE_MODE: 'off', STORE_PRODUCTS_COUNT: String(COUNT), VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir }
  execFileSync(process.execPath, [join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(repo, 'test', 'store-products.seed.ts')], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'inherit', 'inherit'] })

  const errors = []
  let app
  try {
    app = await electron.launch({ args: ['.'], cwd: repo, env })
    // 等窗口出来再换，不然会和程序自己的注册撞上
    const page = await app.firstWindow()
    await app.evaluate(({ ipcMain }) => {
      const fake = (name, work) => { ipcMain.removeHandler(name); ipcMain.handle(name, work) }
      fake('storeProducts:openEditor', (_event, id) => { globalThis.__editor = id })
      fake('storeProducts:loadImages', () => { throw new Error('SELLER_LOGIN_REQUIRED') })
      fake('storeProducts:preloadImages', (_event, ids) => { (globalThis.__preload ||= []).push(ids); return [] })
      fake('storeEdits:infoChoices', () => ({ origins: [{ name: 'Trung Quốc', label: '中国' }, { name: 'Việt Nam', label: '越南' }], used: [{ values: { origin: 'Trung Quốc', company: 'YIWU', address: 'YIWU' }, count: 121 }, { values: { origin: 'Trung Quốc', company: 'YIWU', address: 'Nghĩa Ô' }, count: 17 }] }))
      fake('storeEdits:fillInfo', (_event, input) => { globalThis.__fill = input; return { batchId: 'x', count: input.ids.length } })
      fake('storeEdits:changeSkus', (_event, input) => { globalThis.__change = input; return { batchId: 'y', count: input.items.length } })
      fake('storeEdits:rewriteTitles', (_event, input) => input.ids.map((id, n) => ({ id, title: `Bông tai nơ đính đá lấp lánh phong cách Hàn Quốc ${n} A-100`, zh: '韩系蝴蝶结镶钻耳环' })))
      fake('storeEdits:changeTitles', (_event, input) => { globalThis.__titles = input; return { batchId: 't', count: input.items.length } })
      fake('storeEdits:readDetails', (_event, ids) => ids.map((id, n) => (n === 2 ? { id, html: '', text: '', images: 0, error: '这个详情的排版比较复杂，软件改不了，请到商家后台改' } : n ? { id, html: '<img src="a">', text: '', images: 1 } : { id, html: '<p>Bông tai bạc 925</p><ul><li>Nhẹ</li></ul><img src="a">', text: 'Bông tai bạc 925\n• Nhẹ', images: 4 })))
      fake('storeEdits:rewriteDetails', (_event, input) => input.ids.map((id) => ({ id, text: 'Bông tai nơ nhẹ nhàng\n• Đính đá lấp lánh\n• Hợp đi làm, đi chơi', zh: '轻盈的蝴蝶结耳环；镶钻闪亮；上班出街都合适' })))
      fake('storeEdits:changeDetails', (_event, input) => { globalThis.__details = input; return { batchId: 'd', count: input.items.length } })
      fake('storeEdits:setShelf', (_event, input) => { globalThis.__shelf = input; return { batchId: 'z', count: input.ids.length } })
      fake('storeEdits:copy', (_event, input) => { globalThis.__copy = input; return { batchId: 'c', count: input.ids.length } })
      fake('storeEdits:retry', (_event, id) => { globalThis.__retry = id; return { count: 1 } })
      fake('storeEdits:restore', (_event, input) => { globalThis.__restore = input; return { done: 1, failed: [] } })
      fake('brandTemplates:liveShops', () => [{ shopKey: 's1', name: 'LUMÉE JEWELRY', region: 'VN', loggedIn: true }])
      fake('brandTemplates:liveProducts', () => ({ total: 0, rows: [] }))
    })
    page.setDefaultTimeout(30_000)
    // 换上去的图在平台的图片服务器上：测试里不联网，给一张本地画的
    await page.route(/ibyteimg\.com/, (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#4a1528"/><circle cx="100" cy="110" r="42" fill="none" stroke="#e9d9b0" stroke-width="7"/></svg>' }))
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error' || /intlify/i.test(message.text())) errors.push(message.text()) })
    await page.setViewportSize({ width: 1480, height: 940 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    const id = (name) => page.locator(`[data-testid="${name}"]`)
    const timed = async (name, limit, work) => {
      const at = Date.now()
      await work()
      const ms = Date.now() - at
      console.log(`${name}: ${ms} ms`)
      assert.ok(ms < limit, `${name} 用了 ${ms} ms，超过 ${limit} ms`)
    }

    assert.deepEqual((await page.locator('.app-shell aside a, .app-shell aside button, .app-shell nav a, .app-shell nav button').allInnerTexts()).map((text) => text.trim().split('\n')[0]).filter((text) => ['店铺管理', '商品管理', '经营数据', '数据选品', '我的款式', '素材管理', '拆图换景', '智能出片', '批量混剪', '视频发布'].includes(text)).slice(0, 10), ['店铺管理', '商品管理', '经营数据', '数据选品', '我的款式', '素材管理', '拆图换景', '智能出片', '批量混剪', '视频发布'])

    // 侧边栏的「商品管理」就是店铺商品
    await page.evaluate(() => { window.location.hash = '#/launch' })
    await timed('第一次打开（含建索引）', 12_000, () => id('goods-row').first().waitFor())
    await id('goods-filter-live').waitFor()
    assert.match((await id('goods-filter-all').innerText()).replace(/\D/g, ''), new RegExp(String(COUNT)))
    assert.ok(await id('goods-row').count() < 40, '只画看得见的行')
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(shots, '01-list.png') })

    // 一路滚到底，画面上要有内容
    const scroll = id('goods-scroll')
    await timed('滚到最后一行', 1500, async () => {
      await scroll.evaluate((box) => { box.scrollTop = box.scrollHeight })
      await page.waitForFunction(() => {
        const box = document.querySelector('[data-testid="goods-scroll"]').getBoundingClientRect()
        const rows = [...document.querySelectorAll('[data-testid="goods-row"]')].filter((row) => { const at = row.getBoundingClientRect(); return at.bottom > box.top && at.top < box.bottom })
        return rows.length > 3 && rows.every((row) => row.textContent.trim())
      })
    })
    // 连续滚动时的帧数
    const frames = await scroll.evaluate(async (box) => {
      box.scrollTop = 0
      const gaps = []
      let last = performance.now()
      for (let i = 0; i < 120; i += 1) {
        box.scrollTop += 70
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const now = performance.now()
        gaps.push(now - last)
        last = now
      }
      gaps.sort((a, b) => a - b)
      return { middle: gaps[60], slow: gaps[114] }
    })
    console.log(`滚动每帧：一般 ${frames.middle.toFixed(1)} ms，最慢的 5% ${frames.slow.toFixed(1)} ms`)
    assert.ok(frames.slow < 60, '滚动卡顿')

    // 搜索：款号；不带声调的越南语
    await timed('搜索款号', 1500, async () => {
      await id('goods-search').fill('A-152')
      await page.waitForFunction(() => document.querySelector('[data-testid="goods-row"] b')?.textContent.trim() === 'A-152')
    })
    await id('goods-search').fill('bong tai')
    await page.waitForFunction(() => /Bông tai/.test(document.querySelector('[data-testid="goods-row"]')?.textContent || ''))
    await page.keyboard.press('Escape')
    await id('goods-search').fill('khong co san pham nay')
    await id('goods-empty').waitFor()
    await id('goods-empty').getByRole('button').click()
    await id('goods-row').first().waitFor()

    // 筛选写进地址，别的页面能直接跳过来
    await timed('切换筛选', 1500, async () => {
      await id('goods-filter-off').click()
      await page.waitForFunction(() => /已下架/.test(document.querySelector('[data-testid="goods-row"]')?.textContent || ''))
    })
    assert.match(await page.evaluate(() => location.hash), /filter=off/)
    await id('goods-filter-all').click()

    // 选店
    await id('goods-shop').click()
    await page.screenshot({ path: join(shots, '02-shops.png') })
    await page.getByRole('menuitem', { name: /LUMÉE JEWELRY/ }).click()
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="goods-row"]')].every((row) => /LUMÉE JEWELRY/.test(row.textContent)))
    await page.evaluate(() => { location.hash = '#/launch' })
    await page.waitForFunction(() => /全部店铺/.test(document.querySelector('[data-testid="goods-shop"]').textContent))

    // 键盘：↓ 移动、空格选、Esc 取消；Shift 连选；Ctrl+A 全选
    await page.waitForTimeout(300)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Space')
    await id('goods-selection').waitFor()
    await page.keyboard.press('Escape')
    await id('goods-selection').waitFor({ state: 'detached' })
    await id('goods-row').nth(0).locator('.gd__tick').click()
    await id('goods-row').nth(3).locator('.gd__tick').click({ modifiers: ['Shift'] })
    assert.match(await id('goods-selection').innerText(), /已选 4 个商品/)
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '03-selected.png') })
    await page.locator('body').click({ position: { x: 700, y: 60 } })
    await timed('全选', 2500, async () => {
      await page.keyboard.press('Control+a')
      await page.waitForFunction((count) => document.querySelector('[data-testid="goods-selection"]')?.textContent.replace(/\D/g, '').startsWith(String(count)), COUNT)
    })
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '04-all.png') })
    await id('goods-unpick').click()

    // 大图
    await timed('切到大图', 1500, async () => {
      await id('goods-view-grid').click()
      await id('goods-card').first().getByText('₫').first().waitFor()
    })
    await id('goods-card').nth(1).locator('.gd__tick').click()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '05-grid.png') })
    await id('goods-unpick').click()

    // 按款式：同款在几个店合成一行
    await timed('切到按款式', 2500, async () => {
      await id('goods-view-style').click()
      await id('goods-style').first().locator('.gd__cell').first().waitFor()
    })
    assert.equal(await id('goods-style').first().locator('.gd__cell').count(), 4)
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, '06-style.png') })
    // 看法记得住
    await page.evaluate(() => { location.hash = '#/products' })
    await page.waitForTimeout(400)
    await page.evaluate(() => { location.hash = '#/launch' })
    await id('goods-style').first().waitFor()
    await id('goods-view-list').click()
    await id('goods-row').first().waitFor()

    // 详情：↓ 换下一个，Esc 回来还在原来的位置
    await scroll.evaluate((box) => { box.scrollTop = 2000 })
    await page.waitForTimeout(300)
    const before = await scroll.evaluate((box) => box.scrollTop)
    await id('goods-row').nth(6).click()
    await id('goods-detail').locator('.sd__big img').waitFor()
    await page.waitForTimeout(800)
    await page.screenshot({ path: join(shots, '07-detail.png') })
    const place = await id('goods-detail').locator('.sd__bar > span').innerText()
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction((old) => document.querySelector('.sd__bar > span')?.textContent !== old, place)
    await page.keyboard.press('Escape')
    await id('goods-detail').waitFor({ state: 'detached' })
    await page.waitForTimeout(200)
    assert.ok(Math.abs(await scroll.evaluate((box) => box.scrollTop) - before) < 200, '从详情回来，列表还在原来的位置')

    // 认作同一款：只改本机
    await id('goods-search').fill('mẫu 1097')
    await page.waitForFunction(() => /没有款号/.test(document.querySelector('[data-testid="goods-scroll"]').textContent))
    const loose = id('goods-row').filter({ hasText: '没有款号' }).first()
    await loose.locator('.gd__tick').click()
    await id('goods-code').fill('z9')
    assert.equal(await id('goods-code-save').isEnabled(), true)
    await id('goods-code').fill('坏款号')
    await id('goods-code-save').click()
    await id('goods-selection').getByText('款号要同时有字母和数字').waitFor()
    await id('goods-code').fill('z-9')
    await id('goods-code-save').click()
    await page.getByText('1 个商品已认作 Z-9').waitFor()
    await page.waitForFunction(() => /Z-9/.test(document.querySelector('[data-testid="goods-scroll"]').textContent))
    await id('goods-unpick').click()
    await page.locator('.gd__find button').click()

    // 确认同款
    await id('goods-identity').waitFor({ timeout: 60_000 })
    await timed('打开确认同款', 4000, async () => {
      await id('goods-identity').click()
      await id('identity-item').first().waitFor()
    })
    await id('identity-conflict').click()
    await page.screenshot({ path: join(shots, '08-conflict.png') })
    const conflicts = await id('identity-item').count()
    await id('identity-item').first().getByRole('button', { name: /是 B-99/ }).click()
    await page.waitForFunction((count) => document.querySelectorAll('[data-testid="identity-item"]').length === count - 1, conflicts)
    await id('identity-undo').click()
    await page.waitForFunction((count) => document.querySelectorAll('[data-testid="identity-item"]').length === count, conflicts)
    await id('identity-duplicate').click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, '09-duplicate.png') })
    await id('identity-back').click()
    await id('goods-row').first().waitFor()

    // 带去换图：在售、资料齐的进品牌模板
    await id('goods-row').first().hover()
    await page.screenshot({ path: join(shots, '10-hover.png') })
    await id('goods-row').first().getByRole('button', { name: '换图' }).click()
    await page.locator('[data-testid="brand-templates"] .brt__picks li').waitFor()
    await page.screenshot({ path: join(shots, '11-brand.png') })

    // 缺资料：一键带上全部缺的 → 默认填店里最常用的 → 确认后才能提交
    await page.evaluate(() => { location.hash = '#/launch?shop=s1&filter=info' })
    await id('goods-fill-all').waitFor()
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, '16-info.png') })
    await timed('打开补资料', 2000, async () => {
      await id('goods-fill-all').click()
      await id('fill-list').locator('li').first().waitFor()
    })
    await page.waitForFunction(() => document.querySelector('[data-testid="fill-company"]').value === 'YIWU')
    assert.equal(await id('fill-origin').inputValue(), 'Trung Quốc')
    assert.equal(await id('fill-all').isDisabled(), true, '没确认不能提交')
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, '17-fill.png') })
    await id('fill-confirm').click()
    await id('fill-address').fill('Nghĩa Ô, Chiết Giang')
    assert.equal(await id('fill-all').isDisabled(), true, '内容改了要重新确认')
    await id('fill-confirm').click()
    await id('fill-all').click()
    await id('rec-batch').first().waitFor()
    const filled = await app.evaluate(() => globalThis.__fill)
    assert.deepEqual([filled.ids.length > 100, filled.values.address, filled.overwrite], [true, 'Nghĩa Ô, Chiết Giang', false])

    // 操作记录：进度、没改成的原因、前后对比
    assert.equal(await id('rec-batch').count(), 9)
    const records = await page.locator('[data-testid="edit-records"]').innerText()
    for (const word of [/改价格 · 3 个商品/, /改标题 · 2 个商品/, /改详情 · 1 个商品/, /下架 · 1 个商品/, /复制到别的店 · 2 个商品/, /已放草稿箱/, /没有带过去：视频/, /重新上架/, /10 个没改成/, /登录过期/, /换图后点击率明显提高|换图前后点击率差不多/, /第 4 天，共 14 天/, /同一时间，全店点击率/]) assert.match(records, word)
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '18-records.png') })
    const swapped = id('rec-batch').filter({ hasText: '换图片 · 3' })
    await swapped.locator('[data-testid="rec-more"]').click()
    assert.equal(await swapped.locator('[data-testid="rec-row"]').count(), 3)
    await page.screenshot({ path: join(shots, '19-records-open.png'), fullPage: true })
    const broken = id('rec-batch').filter({ hasText: '补资料 · 60' })
    await broken.locator('[data-testid="rec-more"]').click()
    assert.equal(await broken.locator('[data-testid="rec-row"]').count(), 40)
    await broken.locator('[data-testid="rec-retry"]').click()
    await page.waitForTimeout(200)
    assert.equal(await app.evaluate(() => globalThis.__retry), 'e1')
    page.once('dialog', (dialog) => dialog.accept())
    await id('rec-batch').filter({ hasText: 'YIWU' }).filter({ hasText: '补资料 · 1 ' }).locator('[data-testid="rec-restore"]').click()
    await page.getByText(/已提交恢复 1 个商品/).waitFor()
    assert.deepEqual(await app.evaluate(() => globalThis.__restore), { batchId: 'e2' })

    // 从选中的商品补
    await page.evaluate(() => { location.hash = '#/launch?shop=s1&filter=info' })
    await id('goods-row').first().waitFor()
    await id('goods-row').nth(0).locator('.gd__tick').click()
    await id('goods-fill').click()
    await id('fill-overwrite').click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, '20-fill-one.png') })
    await page.keyboard.press('Escape')
    await id('fill-info').waitFor({ state: 'detached' })
    await id('goods-unpick').click()

    // 改价格：规则 → 预览 → 单独改 → 活动价拦住 → 确认后才能提交
    await page.evaluate(() => { location.hash = '#/launch?shop=s1&filter=live' })
    await id('goods-row').first().waitFor()
    await page.waitForTimeout(300)
    for (let at = 0; at < 8; at += 1) await id('goods-row').nth(at).locator('.gd__tick').click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, '30-panel.png') })
    await id('goods-price').click()
    await id('change-list').locator('.cd__row').first().waitFor()
    assert.equal(await id('change-confirm').isDisabled(), true, '还没填改多少')
    await page.locator('.cd__quick button').nth(1).click()
    await id('change-round').selectOption('nine')
    await id('change-blocked').waitFor()
    await id('change-open').first().click()
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(shots, '31-price.png') })
    const firstOk = id('change-list').locator('> li').filter({ has: page.locator('.cd__change svg') }).first()
    if (!(await firstOk.locator('[data-testid="change-own"]').count())) await firstOk.locator('[data-testid="change-open"]').click()
    await id('change-confirm').click()
    assert.equal(await id('change-all').isEnabled(), true)
    await firstOk.locator('[data-testid="change-own"]').first().fill('20.000')
    assert.equal(await id('change-all').isDisabled(), true, '改过数要重新确认')
    await id('change-big').waitFor()
    await page.screenshot({ path: join(shots, '32-price-own.png') })
    await id('change-confirm').click()
    await id('change-all').click()
    await id('rec-batch').first().waitFor()
    const change = await app.evaluate(() => globalThis.__change)
    assert.equal(change.kind, 'price')
    assert.ok(change.items.length >= 5 && change.items.length < 8, '标红的不提交')
    assert.equal(change.items[0].skus[0].to, 20000)
    assert.ok(change.items.slice(1).every((item) => item.skus.every((sku) => sku.to % 1000 === 900 && sku.to < sku.from)))

    // 改库存：增加按加多少发
    const pickTwo = async () => {
      await page.evaluate(() => { location.hash = '#/launch?shop=s1&filter=live' })
      await id('goods-row').first().waitFor()
      await page.waitForTimeout(200)
      if (await id('goods-unpick').count()) await id('goods-unpick').click()
      await id('goods-row').nth(0).locator('.gd__tick').click()
      await id('goods-row').nth(1).locator('.gd__tick').click()
    }
    await pickTwo()
    await id('goods-stock').click()
    await id('change-more').click()
    await id('change-amount').fill('20')
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '33-stock.png') })
    await id('change-confirm').click()
    await id('change-first').click()
    await id('rec-batch').first().waitFor()
    const stocked = await app.evaluate(() => globalThis.__change)
    assert.deepEqual([stocked.kind, stocked.items.length, stocked.items[0].skus[0].by], ['stock', 1, 20])

    // 下架
    await pickTwo()
    await id('goods-off').click()
    await id('change-list').locator('li').first().waitFor()
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '34-off.png') })
    await id('change-confirm').click()
    await id('change-all').click()
    await id('rec-batch').first().waitFor()
    assert.deepEqual(await app.evaluate(() => [globalThis.__shelf.to, globalThis.__shelf.ids.length]), ['off', 2])

    // 复制到别的店：同款默认不选；库存没填不能提交
    await pickTwo()
    await id('goods-copy').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="copy-target"] option').length > 1)
    assert.ok(!(await id('copy-target').innerText()).includes('LUMÉE JEWELRY'), '不能复制到自己')
    await id('copy-target').selectOption({ index: 1 })
    await id('copy-list').locator('li').first().waitFor()
    await id('copy-stock').fill('10')
    await id('copy-price-more').click()
    await id('copy-percent').fill('10')
    assert.equal(await id('copy-confirm').isDisabled(), true, '两个都已经有同款')
    await id('copy-again').first().click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '35-copy.png') })
    await id('copy-confirm').click()
    await id('copy-all').click()
    await id('rec-batch').first().waitFor()
    const copied = await app.evaluate(() => globalThis.__copy)
    assert.deepEqual([copied.ids.length, copied.mode, copied.stock, copied.rule], [1, 'draft', 10, { mode: 'percent', value: 10, round: 'whole' }])

    // 改标题：删改 → 单个改 → 还原 → AI 写
    const titles = id('retitle-own')
    await pickTwo()
    await id('goods-title').click()
    await titles.first().waitFor()
    assert.equal(await id('retitle-confirm').isDisabled(), true, '还没改')
    await id('retitle-prefix').fill('Mới về')
    await page.waitForFunction(() => document.querySelector('[data-testid="retitle-own"]').value.startsWith('Mới về'))
    await titles.nth(1).fill('Ngắn')
    await id('retitle-blocked').waitFor()
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '40-title.png') })
    await id('retitle-reset').nth(1).click()
    await id('retitle-ai').click()
    await id('retitle-write').click()
    await page.waitForFunction(() => /Hàn Quốc/.test(document.querySelector('[data-testid="retitle-own"]').value))
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '41-title-ai.png') })
    await id('retitle-confirm').click()
    await titles.nth(0).fill('Bông tai nơ xinh xắn cho nữ phong cách Hàn A-100')
    assert.equal(await id('retitle-all').isDisabled(), true, '改过要重新确认')
    await id('retitle-confirm').click()
    await id('retitle-all').click()
    await id('rec-batch').first().waitFor()
    const renamed = await app.evaluate(() => globalThis.__titles)
    assert.deepEqual([renamed.items.length, renamed.items[0].to], [2, 'Bông tai nơ xinh xắn cho nữ phong cách Hàn A-100'])

    // 改详情：先读出来 → AI 写 → 看原来的 → 删改
    await pickTwo()
    await id('goods-row').nth(2).locator('.gd__tick').click()
    await page.locator('[data-testid="goods-selection"] [data-testid="goods-detail"]').click()
    await id('detail-own').nth(1).waitFor()
    await id('detail-write').click()
    await page.waitForFunction(() => /nhẹ nhàng/.test(document.querySelector('[data-testid="detail-own"]').value))
    await id('detail-old').first().click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '42-detail-ai.png') })
    await id('detail-edit').click()
    await id('detail-bottom').fill('Tránh tiếp xúc với nước')
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '43-detail-edit.png') })
    await id('detail-confirm').click()
    await id('detail-all').click()
    await id('rec-batch').first().waitFor()
    const described = await app.evaluate(() => globalThis.__details)
    assert.equal(described.items.length, 2, '没读到的不提交')
    assert.match(described.items[0].text, /^Bông tai nơ nhẹ nhàng\n.*\n.*\nTránh tiếp xúc với nước$/)

    // 详情里也能改
    await page.evaluate(() => { location.hash = '#/launch?shop=s1&filter=live' })
    await id('goods-row').first().waitFor()
    await id('goods-row').nth(1).click()
    await id('detail-price').waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(shots, '36-detail.png') })
    await id('detail-price').click()
    await id('change-own').first().waitFor()
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(shots, '37-one.png') })
    await page.keyboard.press('Escape')
    await id('change-dialog').waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')

    // 商品分析搬过来了，老地址自动跳
    await page.evaluate(() => { location.hash = '#/shops?tab=products' })
    await id('product-analysis').waitFor()
    await page.waitForTimeout(800)
    await page.screenshot({ path: join(shots, '12-analysis.png') })
    await id('launch-new').click()
    await page.getByText('粘贴 1688 商品链接').first().waitFor()
    await page.screenshot({ path: join(shots, '13-new.png') })

    // 店铺管理的卡片上能直接跳到这个店的商品
    await page.evaluate(() => { location.hash = '#/shops' })
    await id('shop-goods').first().waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(shots, '15-shops.png'), fullPage: true })
    await id('shop-goods').first().getByText(/没库存/).click()
    await page.waitForFunction(() => /filter=stock/.test(location.hash) && /shop=/.test(location.hash) && document.querySelector('[data-testid="goods-row"]'))

    // 窄窗口
    await page.evaluate(() => { location.hash = '#/launch' })
    // 有的店还没读到上下架状态：单独数出来，说清是哪个店
    await app.evaluate(({ ipcMain }) => {
      const counts = { all: 987, live: 3, review: 0, off: 0, draft: 1, other: 0, unknown: 983, nosale: 0, info: 0, stock: 0, nocode: 0 }
      ipcMain.removeHandler('storeProducts:counts'); ipcMain.handle('storeProducts:counts', () => counts)
      ipcMain.removeHandler('storeProducts:shops'); ipcMain.handle('storeProducts:shops', () => [{ shopKey: 's1', platform: 'tiktok', name: 'LUMÉE JEWELRY', region: 'VN', loginState: 'valid', products: 495, problem: 'product skus: code=10000', counts: { ...counts, unknown: 495 } }])
    })
    await page.evaluate(() => { location.hash = '#/' })
    await page.waitForTimeout(300)
    await page.evaluate(() => { location.hash = '#/launch' })
    await id('goods-first-sync').waitFor()
    assert.match(await id('goods-first-sync').innerText(), /983[\s\S]*LUMÉE JEWELRY/)
    assert.match(await id('goods-filter-unknown').innerText(), /没读到状态\s*983/)
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(shots, '22-unread.png') })

    await page.setViewportSize({ width: 1100, height: 760 })
    await id('goods-row').first().waitFor()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '14-narrow.png') })
    await page.evaluate(() => { location.hash = '#/launch?pane=records' })
    await id('rec-batch').first().waitFor()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '21-records-narrow.png') })
    assert.deepEqual(errors.filter((text) => !/SELLER_LOGIN_REQUIRED|net::|Failed to load resource/.test(text)), [])
    console.log(`store products ui ok (${COUNT} products), screenshots: ${shots}`)
  } catch (error) {
    if (errors.length) console.error('page errors:', errors.slice(0, 8))
    const page = app && (await app.firstWindow().catch(() => null))
    await page?.screenshot({ path: join(shots, 'failed.png') }).catch(() => undefined)
    throw error
  } finally {
    await app?.close().catch(() => undefined)
    if (!process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
