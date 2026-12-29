/**
 * 一键上新 · 1688 上架：新建页（粘贴链接 / 优化方案）→ 上架编辑（预置一个采集好的草稿）→ 发布页。
 * 临时数据目录没有 JustOneAPI 令牌、没有店铺，不会真的采集或发布。
 * Usage: npx electron-vite build && node test/listing-drafts-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64')


// 按钮不能伸出所在卡片（Chromium 下 width:100% + margin 会溢出）
async function assertInside(page, selector) {
  const ok = await page.locator(selector).evaluate((el) => {
    const card = el.parentElement.getBoundingClientRect()
    const box = el.getBoundingClientRect()
    return box.left >= card.left - 0.5 && box.right <= card.right + 0.5
  })
  assert.ok(ok, `${selector} stays inside its card`)
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-listing-ui-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  const images = await Promise.all([1, 2, 3].map(async (n) => { const file = join(root, `main-0${n}.png`); await writeFile(file, PNG); return file }))
  const at = Date.now()
  const done = { status: 'done', updatedAt: at }
  await mkdir(join(dataDir, 'db'), { recursive: true })
  await writeFile(join(dataDir, 'db', 'listing-drafts.json'), JSON.stringify({ schemaVersion: 1, drafts: [{
    id: 'seed-draft', market: 'VN',
    source: { kind: '1688', url: 'https://detail.1688.com/offer/7128843306521.html', offerId: '7128843306521', title: '韩版小方包女2024新款百搭斜挎包', props: [{ name: '材质', value: 'PU' }] },
    options: { copy: true, watermarkTemplateId: '', pricing: { rate: 3500, markup: 2.6, shipping: 15000, roundTo: 1000 }, defaultStock: 100 },
    stages: { collect: done, copy: done, images: done },
    productId: 'p1', title: 'Túi đeo chéo nữ mini da PU phong cách Hàn Quốc, nhiều ngăn tiện lợi',
    titleOptions: ['Túi đeo chéo nữ mini da PU phong cách Hàn Quốc, nhiều ngăn tiện lợi', 'Túi xách nữ đeo chéo dây xích thời trang, nhỏ gọn đi chơi đi làm'],
    titleZh: { 'Túi đeo chéo nữ mini da PU phong cách Hàn Quốc, nhiều ngăn tiện lợi': '韩版女士迷你 PU 斜挎包，多隔层很方便', 'Túi xách nữ đeo chéo dây xích thời trang, nhỏ gọn đi chơi đi làm': '时尚链条女士斜挎包，小巧，出游通勤都能用' },
    description: '• Chất liệu da PU mềm, chống thấm nhẹ\n• Ngăn chính rộng', flags: [],
    images: images.map((path) => ({ path, original: path, origin: '1688' })), sourceImages: images, detailImages: [],
    skuProps: [{ id: '0', name: '颜色', nameVi: 'Màu', values: [{ id: '0', name: '黑色', nameVi: 'Đen' }, { id: '1', name: '米白', nameVi: 'Trắng kem' }] }],
    skus: [
      { id: 's1', valueIds: ['0'], costCny: 28.5, price: 275000, stock: 100, sellerSku: 'A-152-01', enabled: true },
      { id: 's2', valueIds: ['1'], costCny: 28.5, price: 275000, stock: 100, sellerSku: 'A-152-02', enabled: true },
    ],
    logistics: { weightKg: 0.45, lengthCm: 22, widthCm: 8, heightCm: 15 }, attributes: [], publishes: [], createdAt: at, updatedAt: at,
  }] }))
  const errors = []
  let app
  try {
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.setViewportSize({ width: 1480, height: 1000 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/launch?pane=new' })
    await page.locator('[data-testid="launch-1688"]').click({ timeout: 30000 })

    // 新建：粘贴链接后识别出商品
    await page.waitForSelector('[data-testid="listing-new"]', { timeout: 30000 })
    const start = page.locator('[data-testid="listing-start"]')
    assert.ok(await start.isDisabled(), 'start disabled without links')
    await page.locator('[data-testid="listing-links"]').fill('https://detail.1688.com/offer/7128843306521.html\nhttps://detail.1688.com/offer/6894410273385.html\nhttps://example.com/x')
    const form = await page.locator('[data-testid="product-launch"]').innerText()
    for (const label of ['粘贴 1688 商品链接', '已识别 2 个商品', '1 个像链接但不是 1688 商品', '优化方案', 'AI 写越南语标题和详情', '加品牌水印', '自动定价和库存', '开始采集并优化', '添加商品', '编辑资料', '发布到店铺']) assert.ok(form.includes(label), `new page shows ${label}`)
    assert.ok(!/listing\.|ai\.launch\./.test(form), 'no untranslated keys on the new page')
    assert.ok(!(await start.isDisabled()), 'start enabled with links')
    await page.screenshot({ path: join(shots, 'listing-new.png'), fullPage: true })

    // 上架编辑
    await page.locator('[data-testid="launch-step-edit"]').click()
    await page.waitForSelector('[data-testid="listing-editor"]')
    let editor = await page.locator('[data-testid="listing-editor"]').innerText()
    for (const label of ['这批商品', '待检查 · 差 1 项', '韩版小方包女2024新款百搭斜挎包', 'Túi đeo chéo nữ mini', '买家看到的样子', '发布前检查', '还没选类目']) assert.ok(editor.includes(label), `editor shows ${label}`)
    assert.ok(!/listing\./.test(editor), 'no untranslated keys in the editor')
    assert.ok(await page.locator('[data-testid="listing-go-publish"]').isDisabled(), 'publish blocked until checks pass')
    // 标题下面有中文意思
    assert.ok(editor.includes('时尚链条女士斜挎包'), 'title options show Chinese')
    assert.match(await page.locator('[data-testid="listing-final-title-zh"]').innerText(), /韩版女士迷你 PU 斜挎包/)
    await page.screenshot({ path: join(shots, 'listing-editor-title.png'), fullPage: true })
    await page.getByRole('button', { name: /规格与价格/ }).click()
    editor = await page.locator('[data-testid="listing-editor"]').innerText()
    const values = await page.locator('[data-testid="listing-editor"] input').evaluateAll((inputs) => inputs.map((input) => input.value))
    for (const label of ['Đen', 'Trắng kem', 'A-152-01', '¥28.50', '275000']) assert.ok(editor.includes(label) || values.includes(label), `sku table shows ${label}`)
    await page.screenshot({ path: join(shots, 'listing-editor-skus.png'), fullPage: true })

    // 自己上传图片：主图、详情图各传一次；去掉后还在备选图里；坏文件说得出来
    const upload = join(root, 'my-photo.png')
    const broken = join(root, 'broken.jpg')
    await writeFile(upload, PNG)
    await writeFile(broken, 'not an image')
    const choose = (files) => app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: !filePaths.length, filePaths }) }, files)
    const readDraft = () => page.evaluate(() => window.api.listingDrafts.get('seed-draft'))
    await page.locator('[data-testid="listing-editor"] button').filter({ hasText: /^主图/ }).first().click()
    await choose([upload, broken])
    await page.locator('[data-testid="listing-upload"]').click()
    await page.getByText('broken.jpg').waitFor()
    assert.equal(await page.locator('[data-testid="listing-image-tile"]').count(), 4)
    let mine = (await readDraft()).images.at(-1)
    assert.equal(mine.origin, 'upload')
    assert.notEqual(mine.path, upload, 'copied into the draft folder')
    await page.screenshot({ path: join(shots, 'listing-upload.png'), fullPage: true })
    const lastTile = page.locator('.led__img').filter({ has: page.locator('[data-testid="listing-image-tile"]') }).nth(3)
    await lastTile.hover()
    await lastTile.locator('.led__img-tools button').nth(1).click()
    await page.waitForTimeout(1200)
    assert.equal((await readDraft()).images.length, 3)
    await page.locator('.led__pool-img').first().click()
    await page.waitForTimeout(1200)
    assert.equal((await readDraft()).images.at(-1).path, mine.path, 'a removed upload can be added back')
    await lastTile.hover()
    await lastTile.locator('.led__img-tools button').nth(1).click()
    await page.waitForTimeout(1200)
    await page.locator('[data-testid="listing-editor"] button').filter({ hasText: /^详情$/ }).first().click()
    await choose([upload])
    await page.locator('[data-testid="listing-desc-upload"]').click()
    await page.waitForFunction(() => window.api.listingDrafts.get('seed-draft').then((draft) => draft.descriptionImages?.length === 1))
    await page.locator('[data-testid="listing-desc-images"] .led__img').first().hover()
    await page.locator('[data-testid="listing-desc-images"] .led__img-tools button').nth(1).click()
    await page.waitForTimeout(1200)

    // 详情：一键把主图放进详情
    await page.locator('[data-testid="listing-editor"] button').filter({ hasText: /^详情$/ }).first().click()
    await page.locator('[data-testid="listing-desc-pick"]').click()
    await page.locator('[data-testid="listing-desc-all-main"]').click()
    await page.locator('[data-testid="listing-desc-add"]').click()
    await page.waitForTimeout(1500)
    const withDesc = await page.evaluate(() => window.api.listingDrafts.get('seed-draft'))
    assert.equal(withDesc.descriptionImages.length, 3, 'all main images went into the description')
    assert.match(await page.locator('[data-testid="listing-desc-images"]').innerText(), /3\/20/)
    await page.screenshot({ path: join(shots, 'listing-desc-images.png'), fullPage: true })

    // 主图点一下放大，← → 切换，Esc 关闭
    await page.locator('[data-testid="listing-editor"] nav button, [data-testid="listing-editor"] button').filter({ hasText: /^主图$/ }).first().click()
    await page.locator('[data-testid="listing-image-tile"]').nth(1).click()
    await page.waitForSelector('[data-testid="listing-image-viewer"]')
    assert.match(await page.locator('[data-testid="listing-image-viewer"]').innerText(), /2 \/ 3/)
    await page.keyboard.press('ArrowRight')
    assert.match(await page.locator('[data-testid="listing-image-viewer"]').innerText(), /3 \/ 3/)
    await page.screenshot({ path: join(shots, 'listing-image-viewer.png') })
    await page.keyboard.press('Escape')
    await page.waitForSelector('[data-testid="listing-image-viewer"]', { state: 'detached' })

    // 改标题会自动保存
    await page.getByRole('button', { name: /标题/ }).first().click()
    await page.getByRole('button', { name: /Túi xách nữ đeo chéo dây xích/ }).click()
    await page.waitForTimeout(1500)
    const saved = await page.evaluate(() => window.api.listingDrafts.get('seed-draft'))
    assert.match(saved.title, /^Túi xách nữ đeo chéo dây xích/)
    // 手改最终标题：马上存上，不自动翻译，给一个「翻译」按钮
    const finalTitle = page.locator('[data-testid="listing-editor"] textarea').first()
    await finalTitle.fill('Túi đeo chéo nữ dây xích sửa tay ABC-1')
    await page.locator('[data-testid="listing-translate-title"]').waitFor()
    await page.waitForTimeout(1500)
    assert.equal((await page.evaluate(() => window.api.listingDrafts.get('seed-draft'))).title, 'Túi đeo chéo nữ dây xích sửa tay ABC-1')

    // 选好类目后检查通过（类目接口要登录店铺，这里直接写进去）
    await page.evaluate(() => window.api.listingDrafts.update({ id: 'seed-draft', patch: { category: { id: '605268', path: ['Phụ kiện thời trang', 'Túi đeo chéo'] } } }))
    await page.reload()
    await page.waitForSelector('[data-testid="listing-editor"]')
    await page.waitForFunction(() => !document.querySelector('[data-testid="listing-go-publish"]')?.hasAttribute('disabled'))

    await assertInside(page, '[data-testid="listing-go-publish"]')
    // 发布页：没有店铺时提示去登录
    await page.locator('[data-testid="listing-go-publish"]').click()
    await page.waitForSelector('[data-testid="listing-publish"]')
    const publish = await page.locator('[data-testid="listing-publish"]').innerText()
    for (const label of ['选店铺', '还没有店铺', '存为商家后台草稿', '直接上架', '发布进度']) assert.ok(publish.includes(label), `publish shows ${label}`)
    assert.ok(!/listing\./.test(publish), 'no untranslated keys on the publish page')
    assert.ok(await page.locator('[data-testid="listing-publish-start"]').isDisabled(), 'publish disabled without a shop')
    await assertInside(page, '[data-testid="listing-publish-start"]')
    // 直接上架可以选了，按钮文字跟着变
    await page.locator('[data-testid="listing-mode-live"]').click()
    assert.equal(await page.locator('[data-testid="listing-mode-live"]').getAttribute('aria-checked'), 'true')
    assert.match(await page.locator('[data-testid="listing-publish-start"]').innerText(), /直接上架/)
    await page.screenshot({ path: join(shots, 'listing-publish.png'), fullPage: true })

    // 上新是三步；发布结果在「进度 → 历史记录」里也能看到，发过的不再算没发布
    assert.equal(await page.locator('[data-testid="launch-step-publish"]').getAttribute('aria-current'), 'step')
    assert.match(await page.locator('[data-testid="launch-progress-tab"]').innerText(), /进度\s*1/)
    const drafts = await page.evaluate(() => window.api.listingDrafts.list())
    drafts[0].status = 'published'
    drafts[0].publishes = [{ shopKey: 's1', shopName: 'LUMÉE JEWELRY', status: 'done', mode: 'live', tiktokProductId: '1', at: Date.now() }, { shopKey: 's2', shopName: 'ARUAGEMSVN', status: 'failed', error: '登录过期', at: Date.now() - 1000 }]
    await app.evaluate(({ ipcMain }, value) => { ipcMain.removeHandler('listingDrafts:list'); ipcMain.handle('listingDrafts:list', () => value) }, drafts)
    await page.evaluate(() => { window.location.hash = '#/launch?pane=progress' })
    await page.locator('[data-testid="launch-records"]').click()
    await page.locator('[data-testid="records-launch"]').click()
    await page.locator('[data-testid="launch-history-publish"]').nth(1).waitFor()
    const history = await page.locator('[data-testid="product-launch"]').innerText()
    for (const label of ['商品修改', 'LUMÉE JEWELRY', '已提交审核', 'ARUAGEMSVN', '登录过期', '发布失败']) assert.ok(history.includes(label), `history shows ${label}`)
    await page.screenshot({ path: join(shots, 'listing-history.png'), fullPage: true })
    // 没有要发布的了，但有一家没发成，「进度」上还有 1 条；点「上新」从放照片开始
    await page.locator('[data-testid="launch-flow"]').click()
    await page.waitForSelector('[data-testid="launch-drop"]')
    assert.match(await page.locator('[data-testid="launch-progress-tab"]').innerText(), /进度\s*1/)

    assert.deepEqual(errors.filter((line) => !/favicon|DevTools|Autofill|cloud|ERR_CONNECTION|net::/i.test(line)), [], 'no page errors')
    console.log(`listing-drafts UI ok, screenshots in ${shots}`)
  } finally {
    if (app) await app.close().catch(() => undefined)
    if (!process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
