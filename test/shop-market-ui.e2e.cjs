/**
 * 店铺国家切换：放一家越南店、一家泰国店（假的，不联网），看上新、编辑、发布、批量做图是不是跟着国家换语言和币种。
 * Usage: npx electron-vite build && node test/shop-market-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64')
const SHOPS = [{ shopKey: 'vn1', name: 'LUMÉE VN', region: 'VN', loggedIn: true }, { shopKey: 'th1', name: 'LUMÉE TH', region: 'TH', loggedIn: true }, { shopKey: 'us1', name: 'LUMÉE US', region: 'US', loggedIn: true }]

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-market-ui-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  const images = await Promise.all([1, 2, 3].map(async (n) => { const file = join(root, `main-0${n}.png`); await writeFile(file, PNG); return file }))
  const at = Date.now()
  const done = { status: 'done', updatedAt: at }
  await mkdir(join(dataDir, 'db'), { recursive: true })
  const db = JSON.parse(JSON.stringify({ schemaVersion: 1, drafts: [{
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
  const vn = Object.assign(db.drafts[0], { category: { id: '1', path: ['Túi'] } })
  db.drafts.push({ ...JSON.parse(JSON.stringify(vn)), id: 'seed-th', market: 'TH', title: 'กระเป๋าสะพายข้างผู้หญิง มินิ สไตล์เกาหลี ใช้ได้ทุกวัน', titleOptions: [], titleZh: {}, description: '• หนัง PU นุ่ม เช็ดทำความสะอาดง่าย\n• ขนาดกะทัดรัด', skus: vn.skus.map((sku) => ({ ...sku, price: 379.5 })) })
  await writeFile(join(dataDir, 'db', 'listing-drafts.json'), JSON.stringify(db))
  const errors = []
  let app
  try {
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    await app.evaluate(({ ipcMain }, shops) => {
      const swap = (name, value) => { ipcMain.removeHandler(name); ipcMain.handle(name, async () => value) }
      swap('listingDrafts:shops', shops)
      swap('brandTemplates:liveShops', shops.slice(0, 2))
      for (const name of ['recommendCategories', 'searchCategories', 'categoryChildren']) swap(`listingDrafts:${name}`, name === 'recommendCategories' ? { recent: [], suggested: [] } : [])
    }, SHOPS)
    await page.setViewportSize({ width: 1536, height: 824 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    const go = async (hash) => { await page.evaluate((value) => { window.location.hash = value }, hash); await page.waitForTimeout(700) }
    const text = (selector) => page.locator(selector).innerText()
    const shot = (name) => page.screenshot({ path: join(shots, name) })

    // 贴链接上架：换到泰国，文案、币种、定价都换；换回来越南的还在
    await go('#/launch?pane=link')
    await page.waitForSelector('[data-testid="listing-new"]')
    assert.deepEqual(await page.locator('[data-testid="listing-market"] option').allInnerTexts(), ['越南 TikTok 店铺', '泰国 TikTok 店铺'])
    assert.ok((await text('[data-testid="listing-new"]')).includes('AI 写越南语标题和详情'))
    await page.click('[data-testid="listing-pricing"]')
    await page.selectOption('[data-testid="listing-market"]', 'TH')
    const plan = await text('[data-testid="listing-new"]')
    for (const label of ['AI 写泰语标题和详情', '查泰国违禁词', '汇率（฿/¥）', '฿20', '฿395']) assert.ok(plan.includes(label), `Thai plan shows ${label}: ${plan}`)
    assert.ok(!/越南语|₫/.test(plan))
    await shot('m1-link.png')
    await page.selectOption('[data-testid="listing-market"]', 'VN')
    assert.ok((await text('[data-testid="listing-new"]')).includes('₫288.000'))

    // 上架编辑：泰国草稿用泰铢
    await go('#/launch?pane=edit&draft=seed-th')
    await page.waitForSelector('[data-testid="listing-editor"]')
    const editor = await page.evaluate(() => document.querySelector('[data-testid="listing-editor"]').textContent)
    for (const label of ['฿379.5', '售价 ฿', '标题 · 泰语']) assert.ok(editor.includes(label), `editor shows ${label}`)
    await shot('m2-edit.png')

    // 发布：带着泰国草稿进来，自动选泰国店；没选泰国店就不让发
    await go('#/launch?pane=publish&ids=seed-th')
    await page.waitForSelector('[data-testid="listing-publish"]')
    const row = (name) => page.locator('.lpb__row', { hasText: name })
    assert.ok(await row('LUMÉE US').isDisabled())
    console.log('chosen', await page.locator('.lpb__row.is-on').allInnerTexts())
    await shot('m3-publish.png')

    // 拍照上新：右边选泰国店，国家跟着换
    await go('#/launch?pane=classic')
    await page.waitForSelector('[data-testid="launch-side"]')
    await page.selectOption('[data-testid="launch-shop"]', 'th1')
    await page.selectOption('[data-testid="launch-price-mode"]', 'fixed')
    const side = await text('[data-testid="launch-side"]')
    assert.ok(side.includes('每款卖（฿）'), side)
    await shot('m4-launch.png')

    // 批量做图：上传的图要选图上写哪国语言
    await go('#/launch?pane=brand')
    await page.waitForSelector('[data-testid="brand-templates"]')
    await page.click('[data-testid="brand-source-upload"]')
    assert.deepEqual(await page.locator('[data-testid="brand-market"] option').allInnerTexts(), ['越南 · 越南语', '泰国 · 泰语'])
    await page.selectOption('[data-testid="brand-market"]', 'TH')
    await shot('m5-brand.png')
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert.ok(wide <= 0, 'no sideways scroll')
    assert.deepEqual(errors, [])
    console.log('shop-market ui ok')
  } finally {
    await app?.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
