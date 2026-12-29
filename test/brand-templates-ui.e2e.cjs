/**
 * 商品管理 · 图片风格和只做图：填品牌资料 → 选草稿和模板 → 到「进度」看做好的图、改字、确认颜色、换到店铺、放进上架草稿。
 * 用临时数据目录和占位图，不调用 AI，不扣费。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/brand-templates-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const sharp = require('sharp')
const { _electron: electron } = require('playwright')

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-brand-ui-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  const image = async (name, background) => {
    const file = join(root, `${name}.png`)
    await sharp({ create: { width: 1024, height: 1024, channels: 3, background } }).png().toFile(file)
    return file
  }
  const photo = await image('photo', '#f4f4f4')
  const [dark, light, worn] = [await image('dark', '#4a1528'), await image('light', '#efe6da'), await image('worn', '#d9b9a5')]
  const at = Date.now()
  const done = { status: 'done', updatedAt: at }
  await writeFile(join(dataDir, 'db', 'listing-drafts.json'), JSON.stringify({ schemaVersion: 1, drafts: [{
    id: 'seed-draft', market: 'VN', source: { kind: '1688', url: 'https://detail.1688.com/offer/7128843306521.html', offerId: '7128843306521', title: '花枝项链女锁骨链', props: [{ name: '材质', value: '铜' }] },
    options: { copy: true, watermarkTemplateId: '', pricing: { rate: 3500, markup: 2.6, shipping: 15000, roundTo: 1000 }, defaultStock: 100 },
    stages: { collect: done, copy: done, images: done }, title: 'Dây chuyền nhành hoa', titleOptions: [], description: '', flags: [],
    images: [{ path: photo, original: photo, origin: '1688' }], sourceImages: [photo], detailImages: [], logistics: { weightKg: 0.1, lengthCm: 10, widthCm: 8, heightCm: 3 }, skuProps: [], skus: [], attributes: [], publishes: [], createdAt: at, updatedAt: at,
  }] }))
  const shot = (kind, templateId, path, extra = {}) => ({ status: 'done', shot: kind, templateId, path, check: 'ok', box: { x: 0.3, y: 0.4, w: 0.4, h: 0.35 }, ...extra })
  await writeFile(join(dataDir, 'db', 'brand-templates.json'), JSON.stringify({ schemaVersion: 1, kit: {}, templates: [], items: [{
    id: 'seed-item', draftId: 'seed-draft', name: '花枝项链女锁骨链', sourceImages: [photo], refs: [photo], facts: '材质：铜', giftBox: false, category: 'necklace', subject: 'gold necklace',
    copy: { name: 'Dây chuyền nhành hoa', moodTitle: 'Dịu dàng là em', moodText: 'Hợp với áo cổ rộng.', craftTitle: 'Từng cánh hoa', craftText: 'Đá nhỏ bắt sáng.', specs: [{ label: 'Chất liệu', value: 'Đồng' }] },
    shots: {
      'cover:burgundy': shot('cover', 'burgundy', dark),
      'cover:stone': shot('cover', 'stone', light),
      wear: shot('wear', 'burgundy', worn, { ownModel: 'ChatGPT', check: 'warn', note: '少了一颗小石头' }),
      macro: { status: 'failed', shot: 'macro', templateId: 'burgundy', error: '出图平台忙，请重试' },
    },
    outputs: [], createdAt: at, updatedAt: at,
  }, {
    id: 'seed-colors', name: '四叶草手链', sourceImages: [photo, worn, light], values: [], refs: [photo], facts: '', giftBox: false, category: 'bracelet', subject: 'clover bracelet', awaiting: true, wants: { templateIds: ['luxe'], shots: ['cover', 'wear', 'hold', 'macro'] },
    lineup: { set: false, parts: [{ category: 'bracelet', subject: 'clover bracelet', photos: [photo] }], options: [
      { id: 'o1', name: '粉色', nameVi: 'Hồng', kind: 'color', look: 'pink', photos: [worn], valueIds: [] },
      { id: 'o2', name: '白色', nameVi: 'Trắng', kind: 'color', look: 'white', photos: [photo], valueIds: [] },
      { id: 'o3', name: '悬浮礼盒', nameVi: 'Hộp quà', kind: 'pack', look: '', photos: [], valueIds: [] }] },
    copy: { name: 'Lắc tay cỏ bốn lá', moodTitle: '', moodText: '', craftTitle: '', craftText: '', specs: [] },
    shots: Object.fromEntries(['cover:luxe', 'group', 'option:o1', 'option:o2', 'wear', 'hold', 'macro'].map((key) => [key, { status: 'pending', shot: key.split(':')[0], templateId: 'luxe' }])),
    outputs: [], createdAt: at - 9, updatedAt: at,
  }, ...['L1', 'L2'].map((productId, n) => ({
    id: `seed-${productId}`, live: { shopKey: 's1', shopName: 'Lumée VN', region: 'VN', productId }, name: `Vòng cổ ${productId}`, sourceImages: [photo, worn], refs: [photo], facts: '', giftBox: false, category: 'necklace', subject: 'necklace',
    copy: { name: `Vòng cổ ${productId}`, moodTitle: '', moodText: '', craftTitle: '', craftText: '', specs: [] },
    shots: { 'cover:stone': shot('cover', 'stone', light), wear: shot('wear', 'stone', worn) },
    outputs: [], createdAt: at - 1 - n, updatedAt: at,
  }))] }))

  const errors = []
  let app
  try {
    app = await electron.launch({ args: ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    // 店铺那一头换成假的，不连商家后台
    await app.evaluate(({ ipcMain }) => {
      const fake = (name, work) => { ipcMain.removeHandler(name); ipcMain.handle(name, work) }
      fake('brandTemplates:liveShops', () => [{ shopKey: 's1', name: 'Lumée VN', region: 'VN', loggedIn: true }])
      fake('brandTemplates:liveProducts', () => ({ total: 70, rows: Array.from({ length: 70 }, (_, n) => ({ productId: `p${n}`, name: n ? `Bông tai vòng ${n}` : 'Dây chuyền nhành hoa', thumb: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><circle cx="4.5" cy="4.5" r="2.5" fill="none" stroke="goldenrod"/></svg>', sku: `A-${n}`, swapped: n === 1, block: n === 2 ? 'info' : n === 3 ? 'draft' : undefined })) }))
      fake('brandTemplates:confirmLineup', (_event, input) => { globalThis.__lineup = input; return { count: 1 } })
      fake('brandTemplates:swapLive', (_event, input) => { globalThis.__swap = input; return { count: input.ids.length } })
      fake('brandTemplates:restoreLive', (_event, input) => { globalThis.__restore = input; return { ok: true } })
    })
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(`${message.text()} ${decodeURIComponent(message.location().url || '')}`) })
    page.on('dialog', (dialog) => void dialog.accept())
    await page.setViewportSize({ width: 1480, height: 1000 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/launch' })
    await page.locator('[data-testid="launch-style"]').click({ timeout: 30000 })
    await page.locator('[data-testid="style-make"]').click()
    const pane = page.locator('[data-testid="brand-templates"]')
    await pane.waitFor()

    // 没填品牌资料时不能开始
    assert.equal(await page.locator('[data-testid="brand-start"]').count(), 0, 'start is hidden until the brand kit is filled')
    await page.locator('[data-testid="brand-kit-fill"]').click()
    await page.locator('[data-testid="brand-kit-name"]').fill('LUMÉE')
    await page.screenshot({ path: join(shots, 'brand-kit.png') })
    await page.locator('[data-testid="brand-kit-save"]').click()
    await page.locator('[data-testid="brand-kit"]').waitFor({ state: 'detached' })

    // 选草稿 + 两个模板
    const start = page.locator('[data-testid="brand-start"]')
    await start.waitFor()
    assert.ok(await start.isDisabled(), 'needs a product first')
    await page.locator('.brt__draft').first().click()
    await page.locator('[data-testid="brand-template-stone"]').click()
    const form = await pane.innerText()
    for (const label of ['选商品', '选模板', '出哪些图', '生活照', '米白高级感', '真人佩戴', '酒红丝缎', '晨光石台', '每个商品 AI 出图', '开始批量出图']) assert.ok(form.includes(label), `new view shows ${label}`)
    assert.ok(!/listing\./.test(form), 'no untranslated keys')
    assert.ok(!(await start.isDisabled()), 'ready to start')
    const missing = await page.locator('.brt__cover img').evaluateAll((images) => images.filter((item) => !item.naturalWidth).length)
    assert.equal(missing, 0, 'every built-in template has a preview image')
    await page.screenshot({ path: join(shots, 'brand-new.png'), fullPage: true })

    // 选在售商品：不带声调也能搜到
    await page.locator('[data-testid="brand-source-live"]').click()
    const live = page.locator('[data-testid="brand-live"]')
    await live.locator('.blp__item').first().waitFor()
    assert.equal(await live.locator('.blp__item').count(), 60)
    assert.equal(await live.locator('.blp__pick:disabled').count(), 2, 'products TikTok would reject cannot be picked')
    await live.locator('input').fill('day chuyen')
    assert.equal(await live.locator('.blp__item').count(), 1)
    await live.locator('.blp__pick').click()
    assert.equal(await page.locator('.brt__picks li').count(), 2)
    await live.locator('input').fill('')
    await live.locator('.blp__restore').click()
    await page.locator('[data-testid="ask-dialog"] button[type="submit"]').click()
    await page.locator('.vg-notice--success').waitFor()
    assert.deepEqual(await app.evaluate(() => globalThis.__restore), { shopKey: 's1', productId: 'p1' })
    assert.ok(!/listing\./.test(await pane.innerText()), 'no untranslated keys in live products')
    await page.screenshot({ path: join(shots, 'brand-live.png'), fullPage: true })

    // 自己做模板的弹窗
    await page.locator('.brt__template--new').click()
    await page.locator('[data-testid="brand-scene"] .vg-chip').first().click()
    await page.screenshot({ path: join(shots, 'brand-scene.png') })
    await page.keyboard.press('Escape')
    await page.locator('[data-testid="brand-scene"]').waitFor({ state: 'detached' })

    // 做好的图：改字重新排版，放进草稿
    await page.evaluate(() => { window.location.hash = '#/launch?pane=progress&state=all' })
    const rowOf = (name) => page.locator('[data-testid="progress-row"]').filter({ hasText: name })
    const old = rowOf('花枝项链女锁骨链').filter({ hasText: '只做图' })
    await old.locator('[data-testid="progress-more"]').click()
    await old.locator('[data-testid="brand-edit-copy"]').click()
    const copyDialog = page.locator('[data-testid="brand-copy-dialog"]')
    await copyDialog.locator('input').first().fill('Dây chuyền hoa mới')
    await copyDialog.locator('button[type="submit"]').click()
    await copyDialog.waitFor({ state: 'detached', timeout: 30000 })
    const card = page.locator('[data-testid="progress-row"]').filter({ hasText: '出图平台忙' })
    await card.locator('[data-testid="progress-details"] img').nth(1).waitFor({ timeout: 30000 })
    const result = await card.innerText()
    for (const label of ['少了一颗小石头', '出图平台忙', 'ChatGPT', '重做这张']) assert.ok(result.includes(label), `result shows ${label}`)
    assert.ok(!/listing\./.test(result), 'no untranslated keys in results')
    await page.waitForTimeout(800)
    await page.screenshot({ path: join(shots, 'brand-done.png'), fullPage: true })

    // 好几种颜色的：先停下来给人看，能改；没确认前不出图
    const colors = rowOf('四叶草手链')
    const found = await colors.locator('[data-testid="brand-found"]').innerText()
    for (const label of ['2 种：粉色、白色', '1 种只是包装', '出 7 张图', '对，开始出图']) assert.ok(found.includes(label), `found line shows ${label}`)
    await colors.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'brand-colors.png') })
    await colors.locator('[data-testid="brand-lineup-edit"]').click()
    const lineup = page.locator('[data-testid="brand-lineup"]')
    assert.equal(await lineup.locator('[data-testid="brand-lineup-option"]').count(), 3)
    await page.waitForTimeout(600)
    await page.screenshot({ path: join(shots, 'brand-lineup.png') })
    assert.ok(!/listing\./.test(await lineup.innerText()), 'no untranslated keys in the lineup dialog')
    assert.match(await lineup.locator('[data-testid="brand-lineup-total"]').innerText(), /一共出 7 张图/)
    await lineup.locator('[data-testid="brand-lineup-add-part"]').click()
    assert.match(await lineup.locator('[data-testid="brand-lineup-total"]').innerText(), /一共出 6 张图/)
    await lineup.locator('[data-testid="brand-lineup-confirm"]').click()
    await lineup.waitFor({ state: 'detached' })
    const sent = await app.evaluate(() => globalThis.__lineup)
    assert.ok(sent.id === 'seed-colors' && sent.lineup.set && sent.lineup.parts.length === 2)

    // 换到店铺：只提交这一个，旧图留着
    await rowOf('Vòng cổ L1').locator('[data-testid="progress-approve"]').click()
    await page.locator('.vg-notice--success').waitFor()
    assert.deepEqual(await app.evaluate(() => globalThis.__swap), { ids: ['seed-L1'], keepOld: true })

    // 拦下的那张看过，可以用；再放进草稿
    await card.locator('[data-testid="progress-accept"]').first().click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="progress-held"]'))
    await card.locator('input[type="checkbox"]').check()
    await page.locator('[data-testid="brand-apply"]').click()
    await page.locator('.vg-notice--success').filter({ hasText: '草稿' }).waitFor()
    const draft = await page.evaluate(() => window.api.listingDrafts.get('seed-draft'))
    assert.equal(draft.images.length, 2, 'cover + worn photo')
    assert.ok(draft.images.every((item) => item.origin === 'template'))
    assert.ok(draft.descriptionImages.length >= 3)

    // 上架编辑里能看到，备选首图在可换的图里
    const applied = page.locator('[data-testid="progress-row"]').filter({ hasText: '已放进上架草稿' })
    await applied.locator('[data-testid="progress-more"]').click()
    await applied.getByRole('menuitem', { name: '改资料' }).click()
    await page.waitForSelector('[data-testid="listing-editor"]')
    await page.locator('[data-testid="listing-editor"] button').filter({ hasText: /^主图$/ }).first().click()
    await page.waitForTimeout(800)
    await page.screenshot({ path: join(shots, 'brand-in-draft.png'), fullPage: true })

    // 存品牌资料后会重新排版，旧文件换掉的一瞬间图会读不到，下一次刷新就好
    assert.deepEqual(errors.filter((line) => !/favicon|DevTools|Autofill|cloud|ERR_CONNECTION|net::|brand-templates.items/i.test(line)), [], 'no page errors')
    console.log(`brand-templates UI ok, screenshots in ${shots}`)
  } finally {
    if (app) await app.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
