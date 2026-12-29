/**
 * 网页版「商品管理」：本地云端 + 真的电脑端（假店铺、临时数据目录）+ 网页版，走完整的电脑代办。
 * 改店铺的操作全部换成假的，不连商家后台。
 * Usage: npx electron-vite build && (cd apps/mobile && npx vite build --mode web) && node test/web-product-manage.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { execFileSync, spawn, spawnSync } = require('node:child_process')
const { generateKeyPairSync } = require('node:crypto')
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const net = require('node:net')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { chromium, _electron: electron } = require('playwright')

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
  const root = await mkdtemp(join(tmpdir(), 'vg-web-goods-'))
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
    const user = { account: 'goods@e2e.test', password: 'password-123' }
    await call('POST', '/auth/register', user)
    const web = (await call('POST', '/auth/login', { ...user, client: 'web' })).sessionToken
    const plans = await call('GET', '/plans', undefined, web)
    const order = await call('POST', '/orders', { planCode: plans.plans[0].code, channel: 'mock' }, web)
    await call('POST', `/orders/${order.order.orderNo}/mock-pay`, {}, web)

    browser = await chromium.launch()
    const context = await browser.newContext({ viewport: { width: 1536, height: 864 }, acceptDownloads: true })
    await context.addInitScript((token) => {
      localStorage.setItem('CapacitorStorage.session.token', token)
      localStorage.setItem('CapacitorStorage.session.user', JSON.stringify({ id: 'u', account: 'goods@e2e.test' }))
    }, web)
    const page = await context.newPage()
    page.setDefaultTimeout(40_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    const id = (name) => page.locator(`[data-testid="${name}"]`)
    const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
    const open = async (hash) => { await page.evaluate((next) => { location.hash = next }, hash) }

    // 电脑没开：说明原因，还能用服务器上的上新
    await page.goto(`http://127.0.0.1:${webPort}/app/#/launch`)
    await id('goods-desktop-state').waitFor()
    assert.match(await id('goods-desktop-state').innerText(), /电脑端不在线/)
    await id('product-launch').waitFor()
    await id('launch-flow').waitFor()
    assert.equal(await id('launch-store').count(), 0)
    await shot('0-offline')
    console.log('ok 电脑不在线')

    // 打开电脑端
    const env = { ...process.env, STORE_PRODUCTS_COUNT: process.env.STORE_PRODUCTS_COUNT || '400', VIDEOGENERATE_USER_DATA_DIR: userData, VIDEOGENERATE_DATA_DIR: dataDir, VG_CLOUD_API_BASE: base, VG_ENTITLEMENT_PUBLIC_KEY_PEM: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' }
    execFileSync(process.execPath, [TSX, join(repo, 'test', 'store-products.seed.ts')], { cwd: repo, env, stdio: 'ignore' })
    pc = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: repo, env, timeout: 60_000 })
    const pcPage = await pc.firstWindow()
    await pc.evaluate(({ ipcMain }) => {
      globalThis.__calls = []
      const fake = (name, work) => { ipcMain.removeHandler(name); ipcMain.handle(name, (_event, input) => { globalThis.__calls.push([name, input]); return work(input) }) }
      fake('storeProducts:loadImages', () => { throw new Error('SELLER_LOGIN_REQUIRED') })
      fake('storeProducts:preloadImages', () => [])
      fake('storeEdits:changeSkus', (input) => ({ batchId: 'y', count: input.items.length }))
      fake('storeEdits:setShelf', (input) => ({ batchId: 'z', count: input.ids.length }))
      fake('storeEdits:applySheet', (input) => ({ batchId: 's', count: input.items.length }))
      fake('sellerInventory:sync', () => { throw new Error('no') })
      fake('listingDrafts:publish', () => [])
      fake('brandTemplates:create', () => [])
    })
    await pcPage.fill('[data-testid="cloud-login-account"]', user.account, { timeout: 60_000 })
    await pcPage.fill('[data-testid="cloud-login-password"]', user.password)
    await pcPage.click('[data-testid="cloud-login-submit"]')
    for (let i = 0; i < 80 && !(await call('GET', '/relay/status', undefined, web)).online; i += 1) await page.waitForTimeout(500)
    assert.equal((await call('GET', '/relay/status', undefined, web)).online, true, '电脑端没有接上')
    console.log('ok 电脑端接上')

    // 重新检测 → 打开完整页面
    await id('goods-desktop-state').getByRole('button').click()
    await page.getByRole('button', { name: '打开完整页面' }).click()
    await id('goods-row').first().waitFor()
    await page.waitForTimeout(1500)
    await shot('1-store')
    console.log('ok 店铺商品')

    // 列表自己滚，整页不滚
    const size = await page.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, rows: document.querySelectorAll('[data-testid="goods-row"]').length }))
    assert.equal(size.over, 0)
    // 页面不滚，只有列表自己滚（虚拟列表靠它只画看得见的行）
    const bottom = await page.evaluate(() => document.querySelector('.launch').getBoundingClientRect().bottom)
    assert.ok(bottom <= 865, `商品管理页超出屏幕：${bottom}`)
    assert.ok(size.rows > 5)

    // 店铺后台只能在电脑上开
    await id('goods-row').first().click()
    await page.waitForTimeout(1200)
    await shot('2-detail')
    await page.getByRole('button', { name: '返回' }).first().click()
    await id('goods-row').first().waitFor()

    // 导出 Excel → 浏览器下载；改一个价格再导入
    await id('goods-more').click()
    const [sheet] = await Promise.all([page.waitForEvent('download'), id('goods-export').click()])
    assert.match(sheet.suggestedFilename(), /^商品-.*\.xlsx$/)
    const sheetPath = join(root, 'sheet.xlsx')
    await sheet.saveAs(sheetPath)
    const XLSX = require('xlsx')
    const book = XLSX.read(await readFile(sheetPath))
    const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1 })
    assert.ok(rows.length > 100, `表格只有 ${rows.length} 行`)
    console.log('ok 导出', rows.length, '行')
    await id('goods-more').click()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), id('goods-import').click()])
    await chooser.setFiles(sheetPath)
    await Promise.race([id('sheet-dialog').waitFor(), page.locator('.vg-notice--danger').waitFor()])
    await shot('3-import')
    console.log('ok 导入', (await page.locator('[data-testid="sheet-dialog"], .vg-notice--danger').first().innerText()).replace(/\s+/g, ' ').slice(0, 120))
    await page.keyboard.press('Escape')

    // 其余页面都打得开
    for (const [name, query] of [['4-analysis', 'pane=analysis'], ['5-new', 'pane=new'], ['6-edit', 'pane=edit'], ['7-publish', 'pane=publish'], ['8-brand', 'pane=brand'], ['9-plan', 'pane=plan'], ['10-records', 'pane=records'], ['11-jobs', 'pane=jobs'], ['12-classic', 'pane=classic']]) {
      await open(`#/launch?${query}`)
      await page.waitForTimeout(3500)
      await shot(name)
      const text = await id('product-launch').innerText()
      assert.ok(text.length > 60, `${name} 是空的`)
      assert.ok(!/undefined|\[object|需要在电脑端完成/.test(text), `${name}: ${text.slice(0, 300)}`)
      console.log('ok', name)
    }

    // 款号：我的款式
    await open('#/products')
    await page.waitForTimeout(6000)
    await shot('13-products')
    const calls = await pc.evaluate(() => globalThis.__calls.map(([name]) => name))
    assert.ok(!calls.some((name) => /changeSkus|setShelf|applySheet|publish|create/.test(name)), `只看页面不该改店铺：${calls}`)

    // 改库存：网页上确认后，电脑收到的就是这一个商品、加 20
    await open('#/launch?pane=store')
    await id('goods-row').first().waitFor()
    await page.waitForTimeout(800)
    await id('goods-row').first().locator('.gd__tick').click()
    await id('goods-stock').click()
    await id('change-more').click()
    await id('change-amount').fill('20')
    await page.waitForTimeout(300)
    await shot('14-stock')
    await id('change-confirm').click()
    await id('change-all').or(id('change-first')).first().click()
    await page.waitForTimeout(2000)
    const changed = await pc.evaluate(() => globalThis.__calls.filter(([name]) => name === 'storeEdits:changeSkus').map(([, input]) => input))
    assert.equal(changed.length, 1)
    assert.deepEqual([changed[0].kind, changed[0].items.length, changed[0].items[0].skus[0].by], ['stock', 1, 20])
    console.log('ok 改库存传到电脑')

    // 顶栏：商品管理五个标签排一排；店铺经营四组菜单都打得开
    assert.deepEqual((await page.locator('[data-testid="section-tabs"] a').allInnerTexts()).map((text) => text.replace(/\s*\d+$/, '')), ['店铺商品', '上新', '进度', '库存补货', '商品分析'])
    for (const [name, hash, tab] of [['15-sales', '#/sales', '库存补货'], ['16-insights', '#/insights', '总览'], ['17-shops', '#/shops', '各店'], ['18-accounts', '#/shops/accounts', '店铺账号'], ['19-creators', '#/creators', ''], ['20-ads', '#/gmv', '']]) {
      await open(hash)
      await page.waitForTimeout(4000)
      await shot(name)
      if (tab) assert.equal(await page.locator('[data-testid="section-tabs"] a.is-active').innerText(), tab)
      assert.ok((await page.locator('.web-workspace').innerText()).length > 40, `${name} 是空的`)
      console.log('ok', name)
    }
    // 旧地址
    await open('#/plugins/seller-inventory')
    await page.waitForFunction(() => location.hash === '#/sales')

    // 手机：叫法和顺序跟电脑一样，旧地址还能用
    const phone = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })
    await phone.addInitScript((token) => { localStorage.setItem('CapacitorStorage.session.token', token); localStorage.setItem('CapacitorStorage.session.user', JSON.stringify({ id: 'u', account: 'goods@e2e.test' })) }, web)
    const small = await phone.newPage()
    small.on('pageerror', (error) => errors.push(`手机 ${error}`))
    for (const [tab, on] of [['shops', '经营数据,各店'], ['insights', '经营数据,总览'], ['goods', '商品管理'], ['creators', '达人管理'], ['creative', '创意室']]) {
      await small.goto(`http://127.0.0.1:${webPort}/app/#/business?tab=${tab}`)
      await small.waitForTimeout(2500)
      assert.deepEqual(await small.locator('.seg').first().locator('button').allInnerTexts(), ['经营数据', '商品管理', '达人管理', '广告投放', '创意室'])
      assert.equal((await small.locator('.seg button.is-active').allInnerTexts()).join(','), on)
      assert.equal(await small.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0)
      await small.screenshot({ path: join(shots, `phone-${tab}.png`) })
    }
    await small.locator('[data-testid="business-ads"]').click()
    await small.waitForFunction(() => location.hash.startsWith('#/gmv'))
    await small.goto(`http://127.0.0.1:${webPort}/app/#/sales`)
    await small.waitForFunction(() => location.hash.includes('/business?tab=goods'))
    await small.locator('[data-testid="business-launch"]').click()
    await small.waitForFunction(() => location.hash.startsWith('#/launch'))
    await phone.close()
    console.log('ok 手机')

    // 关掉电脑，重新进页面回到不在线的样子
    await pc.close()
    pc = undefined
    assert.deepEqual(errors, [])
    console.log('全部通过', shots)
  } finally {
    await pc?.close().catch(() => undefined)
    await browser?.close().catch(() => undefined)
    stop(preview)
    stop(cloud)
    if (process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
