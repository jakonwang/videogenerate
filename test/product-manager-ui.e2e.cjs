/**
 * 商品管理四个标签走一遍：店铺商品（图片该换、点击率、选中换图）→ 上新（拖照片分款）→ 进度（看图、拦下、提交）→ 商品分析。
 * 临时数据目录，店铺、AI 全是假的，不扣费。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/product-manager-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { existsSync } = require('node:fs')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const sharp = require('sharp')
const { _electron: electron } = require('playwright')

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-product-manager-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  // 有样图就用样图（截图好看），没有就画色块
  const samples = join(repo, 'test-artifacts', 'product-manager-1230', 'mock', 'img')
  const picture = async (code, part, hue) => {
    if (existsSync(join(samples, `${code}-${part}.jpg`))) return join(samples, `${code}-${part}.jpg`)
    const file = join(root, `${code}-${part}.png`)
    await sharp({ create: { width: 600, height: 600, channels: 3, background: `hsl(${hue}, 30%, 70%)` } }).png().toFile(file)
    return file
  }
  const PARTS = ['cover', 'wear', 'hold', 'macro', 'real']
  const sets = await Promise.all(['C31', 'C36', 'C40'].map(async (code, at) => Object.fromEntries(await Promise.all(PARTS.map(async (part, n) => [part, await picture(code, part, at * 90 + n * 12)])))))
  const others = await Promise.all(Array.from({ length: 6 }, async (_, n) => [await picture(`p${n}`, 'cover', n * 50), await picture(`p${n}`, 'hold', n * 50 + 20)]))

  const at = Date.now()
  const done = { status: 'done', updatedAt: at }
  const off = { status: 'skipped', updatedAt: at }
  const wait = { status: 'pending', updatedAt: at }
  const shot = (kind, path, extra = {}) => ({ status: 'done', shot: kind, templateId: 'life', path, check: 'ok', ...(kind === 'cover' ? { look: 'window' } : {}), ...extra })
  const brandItem = (id, name, set, extra) => ({ id, name, sourceImages: [set.real], refs: [set.real], realPhotos: [set.real], facts: '', giftBox: false, category: 'bracelet', subject: 'bracelet', copy: { name, moodTitle: '', moodText: '', craftTitle: '', craftText: '', specs: [] }, outputs: [], createdAt: at, updatedAt: at, ...extra })
  const good = (set) => ({ 'cover:life': shot('cover', set.cover), wear: shot('wear', set.wear), hold: shot('hold', set.hold), macro: shot('macro', set.macro) })
  await writeFile(join(dataDir, 'db', 'brand-templates.json'), JSON.stringify({ schemaVersion: 1, kit: { brandName: 'LUMÉE', updatedAt: at }, templates: [], items: [
    brandItem('b1', 'C-31 四叶草手链', sets[0], { launchItemId: 'i1', shots: good(sets[0]) }),
    brandItem('b2', 'C-36 满钻手链', sets[1], { live: { shopKey: 's1', shopName: 'LUMÉE JEWELRY', region: 'VN', productId: '1000000000000' }, createdAt: at - 10, shots: { ...good(sets[1]), hold: shot('hold', sets[1].hold, { check: 'bad', note: '链节数对不上' }) } }),
    brandItem('b3', 'C-40 珍珠手链', sets[2], { live: { shopKey: 's1', shopName: 'LUMÉE JEWELRY', region: 'VN', productId: '1000000000001' }, createdAt: at - 20, shots: { ...good(sets[2]), 'cover:life': shot('cover', sets[2].cover, { check: 'bad', note: '吊坠形状不对' }) } }),
  ] }))
  const stages = (images, extra = {}) => ({ product: done, images, pick: off, copy: wait, detail: wait, videos: off, review: off, publish: wait, ...extra })
  const item = (id, name, set, extra) => ({ id, source: 'upload', productId: `p-${id}`, productName: name, category: 'bracelet', sourceImagePath: set.real, images: [], copy: {}, videos: [], ...extra })
  await writeFile(join(dataDir, 'db', 'product-launch.json'), JSON.stringify({ schemaVersion: 1, jobs: [{
    id: 'j1', title: 'C-31', markets: ['VN'], options: { images: true, copy: true, videos: false, videoCount: 1, titleCount: 2, detail: true }, publishMode: 'afterReview', targets: { VN: { shopKey: 's1', shopName: 'LUMÉE JEWELRY', accounts: [] } }, createdAt: at, updatedAt: at, paused: false,
    items: [
      item('i1', 'C-31 四叶草手链', sets[0], { brandItemId: 'b1', stages: stages({ status: 'waiting', updatedAt: at }) }),
      item('i2', 'C-32 蝴蝶手链', sets[1], { images: [sets[1].cover], stages: stages(done, { copy: { status: 'failed', error: '写文案的服务暂时连不上', updatedAt: at } }) }),
      item('i3', 'C-33 水波纹手链', sets[2], { images: [sets[2].cover], copy: { VN: { titles: ['Lắc tay'], description: '' } }, stages: stages(done, { copy: done, detail: done, publish: done }), publish: { listings: [{ market: 'VN', shopKey: 's1', shopName: 'LUMÉE JEWELRY', status: 'review', at }], posts: [] } }),
    ],
  }] }))
  const env = { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir, PM_IMAGES: JSON.stringify([...sets.map((set) => [set.cover, set.wear, set.hold, set.macro]), ...others]) }
  execFileSync(process.execPath, [join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(repo, 'test', 'product-manager.seed.ts')], { cwd: repo, env, stdio: 'inherit' })

  const errors = []
  let app
  try {
    app = await electron.launch({ args: ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', process.env.VG_E2E_MAIN || '.'], cwd: repo, env })
    const page = await app.firstWindow()
    await app.evaluate(({ ipcMain }, photos) => {
      const fake = (name, work) => { ipcMain.removeHandler(name); ipcMain.handle(name, work) }
      const row = (n, advice, ctr, day) => [`s1:1${String(n).padStart(12, '0')}`, { viewers: 5000, ctr, peerCtr: 0.041, days: 28, advice, day }]
      fake('imageResults:advice', () => ({ updatedAt: Date.now(), products: Object.fromEntries([row(0, 'swap', 0.018), row(1, 'better', 0.056), row(2, 'restore', 0.021), row(3, 'watch', 0.038, 5), row(4, 'watch', 0.03), row(5, 'low', 0.2), ...Array.from({ length: 24 }, (_, n) => row(n + 6, 'ok', 0.03 + (n % 5) / 100))]) }))
      fake('imageResults:looks', () => [{ category: 'bracelet', look: 'window', products: 8, viewers: 20000, clicks: 900, ctr: 0.045, enough: true }])
      fake('brandTemplates:liveShops', () => [{ shopKey: 's1', name: 'LUMÉE JEWELRY', region: 'VN', loggedIn: true }, { shopKey: 's2', name: 'ARUA VN', region: 'VN', loggedIn: true }])
      fake('listingDrafts:shops', () => [{ shopKey: 's1', name: 'LUMÉE JEWELRY', region: 'VN', loggedIn: true }])
      fake('brandTemplates:create', (_event, input) => { globalThis.__create = input; return [] })
      fake('brandTemplates:swapLive', (_event, input) => { globalThis.__swap = input; return { count: input.ids.length } })
      fake('productLaunch:approveImages', (_event, input) => { globalThis.__approve = input; return null })
      fake('productLaunch:create', (_event, input) => { globalThis.__launch = input; return { id: 'j1' } })
      fake('productLaunch:groupPhotos', () => ({ groups: [
        { paths: photos.slice(0, 2), name: '四叶草手链', category: 'bracelet', note: '金色，中间一片四叶草', quality: 'ok' },
        { paths: photos.slice(2, 3), name: '满钻手链', category: 'bracelet', note: '银色，一圈小钻', quality: 'dark' },
        { paths: photos.slice(3), name: '珍珠手链', category: 'bracelet', note: '白色珍珠', quality: 'ok', sameProduct: { shopKey: 's1', productId: '1000000000002', title: 'Lắc tay C-12' } },
      ] }))
      fake('fs:pickFiles', () => photos)
      fake('cloud:pricing', () => ({ ok: true, models: [], defaults: { points: { image: 10, video: 50 } } }))
      fake('cloud:credits', () => ({ ok: true, balance: 5000, unlimited: false }))
    }, [sets[0].real, sets[0].wear, sets[1].real, sets[2].real])
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error' || /Not found .* key|\[Vue warn\]/i.test(message.text())) errors.push(message.text()) })
    await page.waitForLoadState('domcontentloaded')
    const id = (name) => page.locator(`[data-testid="${name}"]`)
    const go = (hash) => page.evaluate((next) => { window.location.hash = next }, hash)
    const query = () => page.evaluate(() => window.location.hash)
    const SIZES = [['1536', 1536, 900], ['1440', 1440, 900], ['1180', 1180, 800]]
    const size = (width, height) => app.evaluate(({ BrowserWindow }, box) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(400, 400); win.setContentSize(...box) }, [width, height]).then(() => page.setViewportSize({ width, height }).catch(() => undefined)).then(() => page.waitForFunction((want) => Math.abs(window.innerWidth - want) <= 2, width, { timeout: 15000 }))
    const snap = async (name) => {
      for (const [label, width, height] of SIZES) {
        await size(width, height)
        await page.waitForTimeout(700)
        const wide = await page.locator('[data-testid="product-launch"]').evaluate((el) => el.scrollWidth - el.clientWidth)
        await page.screenshot({ path: join(shots, `${name}-${label}.png`) })
        // 列表最右边的按钮不能被挡住
        const cutOff = await page.evaluate(() => { const row = document.querySelector('[data-testid="goods-row"]'); const acts = row?.querySelector('.gd__acts'); return row && acts && getComputedStyle(row).display !== 'none' ? acts.getBoundingClientRect().right - row.getBoundingClientRect().right : 0 })
        assert.ok(cutOff <= 1, `${name}: row actions are cut off at ${label}`)
        assert.ok(wide <= 1, `${name} does not overflow at ${label}`)
        assert.ok(!/(?:listing|ai\.launch)\.[a-zA-Z]+/.test(await page.locator('[data-testid="product-launch"]').innerText()), `${name}: no untranslated keys`)
      }
      await size(1536, 900)
    }
    await size(1536, 900)

    /* 店铺商品 */
    await go('#/launch')
    await id('goods-row').first().waitFor({ timeout: 40000 })
    assert.equal(await page.locator('[data-testid="section-tabs"] a').count(), 5, 'five tabs in the title bar')
    await id('goods-advice').first().waitFor()
    await snap('1-store')
    const list = await page.locator('[data-testid="product-launch"]').innerText()
    for (const label of ['图片该换', '点击率', '建议换图', '建议换回旧图', '新图更好', '新图第 5 天', '低于同类', '看的人太少']) assert.ok(list.includes(label), `store shows ${label}`)
    await id('goods-filter-images').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="goods-row"]').length === 2)
    await id('goods-row').nth(0).locator('.gd__tick').click()
    await id('goods-row').nth(1).locator('.gd__tick').click()
    await id('look-picker').waitFor()
    assert.match(await query(), /pick=/)
    await snap('2-store-swap')
    await page.reload()
    await id('look-picker').waitFor({ timeout: 40000 })
    await id('look-picker').getByRole('button', { name: '手链' }).click()
    await id('look-window').click()
    await id('goods-swap').click()
    await id('launch-progress').waitFor()
    const made = await app.evaluate(() => globalThis.__create)
    assert.deepEqual([made.items.length, made.items[0].live.shopKey, made.templateIds], [2, 's1', ['life']])
    assert.deepEqual(made.looks, ['grey', 'cafe'], 'unticked looks are left out')

    /* 上新 */
    await go('#/launch?pane=new')
    await id('launch-drop').waitFor()
    await snap('3-new-empty')
    await id('launch-pick-photos').click()
    await id('launch-draft').nth(2).waitFor()
    await snap('4-new')
    await id('launch-cost').first().fill('12')
    await id('launch-start').click()
    await id('launch-progress').waitFor({ timeout: 10000 })
    const launched = await app.evaluate(() => globalThis.__launch)
    assert.deepEqual([launched.items.length, launched.items[0].imagePaths.length, launched.items[0].costCny, launched.pricing], [3, 2, 12, { mode: 'cost' }])

    /* 进度 */
    await go('#/launch?pane=progress')
    await id('progress-row').first().waitFor()
    await snap('5-progress')
    await id('progress-state-look').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="progress-row"]').length === 3)
    assert.equal(await id('progress-held').count(), 2, 'held images are marked')
    await snap('6-progress-look')
    // 「…」菜单不能被卡片裁掉：只剩一条、窗口很矮时也要每一项都点得到
    const menuShown = async (name, more) => {
      await more.scrollIntoViewIfNeeded()
      await more.click()
      await page.waitForTimeout(200)
      const hidden = await page.evaluate(() => {
        const items = [...document.querySelectorAll('.vg-menu button')].filter((item) => !item.disabled)
        if (!items.length) return ['no menu']
        return items.filter((item) => { const box = item.getBoundingClientRect(); const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2); return !item.contains(hit) }).map((item) => item.innerText)
      })
      await page.screenshot({ path: join(shots, `${name}.png`) })
      assert.deepEqual(hidden, [], `${name}: every menu item is visible`)
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.vg-menu'))
    }
    for (const state of ['review', 'failed']) {
      await id(`progress-state-${state}`).click()
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="progress-row"]').length === 1)
      await menuShown(`11-menu-${state}`, id('progress-more').first())
    }
    await size(1180, 420)
    await menuShown('11-menu-short-window', id('progress-more').first())
    await size(1536, 900)
    await id('progress-state-look').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="progress-row"]').length === 3)
    await id('progress-approve-all').click()
    await page.locator('[data-testid="ask-dialog"]').waitFor()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '7-approve-all.png') })
    await page.locator('[data-testid="ask-dialog"] button[type="submit"]').click()
    await page.waitForTimeout(800)
    const [approved, swapped] = await app.evaluate(() => [globalThis.__approve, globalThis.__swap])
    assert.deepEqual(approved, { jobId: 'j1', itemId: 'i1' })
    assert.deepEqual(swapped.ids, ['b2'], 'a held main image is not sent')
    // 首图被拦下：点「我看过，可以用」才能提交
    const third = id('progress-row').filter({ hasText: 'C-40' })
    await third.locator('[data-testid="progress-accept"]').click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="progress-held"]').length === 1)

    /* 旧地址 */
    for (const [hash, target] of [['pane=brand&view=done', 'launch-progress'], ['pane=classic', 'launch-drop'], ['pane=brand', 'brand-templates'], ['pane=records', 'records-launch'], ['pane=plan', 'launch-back'], ['job=j1', 'product-launch']]) {
      await go(`#/launch?${hash}`)
      await page.waitForTimeout(500)
      if (await id(target).count() === 0) errors.push(`old link ${hash} did not reach ${target}`)
    }

    /* 图片风格、商品分析 */
    await go('#/launch')
    await id('launch-style').click()
    await id('image-style').waitFor()
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(shots, '8-image-style.png') })
    await page.keyboard.press('Escape')
    await go('#/launch?pane=analysis')
    await page.waitForTimeout(2500)
    await snap('9-analysis')
    await id('product-view-links').click()
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(shots, '10-analysis-links.png') })
    await page.locator('.pc-row').first().waitFor()
    await page.locator('.pc-row').first().click()
    await id('card-swap').waitFor()
    await snap('10-analysis-links')
    await id('card-price').click()
    await page.locator('[data-testid="goods-row"]').first().waitFor()
    await page.locator('.vg-dialog').first().waitFor()
    assert.match(await query(), /pick=/)
    assert.doesNotMatch(await query(), /do=price/, 'price opens once, a reload does not reopen it')

    assert.deepEqual(errors.filter((line) => !/favicon|DevTools|Autofill|cloud|ERR_|net::/i.test(line)), [], 'no page errors')
    console.log(`product-manager UI ok, screenshots in ${shots}`)
  } finally {
    if (app) await app.close().catch(() => undefined)
    if (!process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
