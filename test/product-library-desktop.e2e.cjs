/**
 * 商品库桌面端界面回归：新建商品 → 进详情 → 在「商品档案」里上传图片、保存备注、删除图片，
 * 每一步都核对 window.api.products 里存下的数据（图片数、封面、备注）。
 *
 * 不登录云端：用关授权的构建 + 临时数据目录，商品都存本地；测试图片用 ffmpeg 现生成。
 * 用法：VG_LICENSE_MODE=off npx electron-vite build && node test/product-library-desktop.e2e.cjs [截图目录]
 */
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { _electron: electron } = require('playwright')
const ffmpeg = require('ffmpeg-static')

const ROOT = path.resolve(__dirname, '..')
const TEST_NAME = `商品库回归-${Date.now()}`
const REMARK = '桌面端商品库备注冒烟测试'

async function readProduct(page, productId) {
  return await page.evaluate(async (id) => {
    const target = (await window.api.products.list()).find((item) => item.id === id)
    return {
      name: String(target?.name || ''),
      imageCount: Array.isArray(target?.images) ? target.images.length : 0,
      firstImageId: String(target?.images?.[0]?.id || ''),
      coverImagePath: String(target?.coverImagePath || ''),
      remark: String(target?.remark || ''),
    }
  }, productId)
}

async function waitFeedback(page, text) {
  await page.waitForFunction(
    (expected) => String(document.querySelector('[data-testid="product-detail-feedback"]')?.textContent || '').includes(expected),
    text,
    { timeout: 15000 },
  )
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'videogen-product-library-'))
  const dataDir = path.join(root, '.videogenerate')
  const shots = process.argv[2] || path.join(root, 'shots')
  fs.mkdirSync(shots, { recursive: true })
  const testImage = path.join(root, 'product.png')
  execFileSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=800x800', '-frames:v', '1', testImage], { stdio: 'ignore' })

  const errors = []
  let app
  try {
    app = await electron.launch({
      args: ['.'],
      cwd: ROOT,
      env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir },
    })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/products' })
    await page.waitForSelector('[data-testid="product-library-page"]', { timeout: 30000 })
    await page.screenshot({ path: path.join(shots, '01-products-home.png') })

    // 新建商品：弹出小表单填名字 → 创建后跳到详情
    await page.click('[data-testid="product-create-open"]')
    await page.fill('[data-testid="product-create-name-input"]', TEST_NAME)
    await page.click('[data-testid="product-create-submit"]')
    await page.waitForSelector('[data-testid="product-detail-page"]', { timeout: 30000 })
    await page.waitForFunction(
      (name) => String(document.querySelector('[data-testid="product-detail-name"]')?.textContent || '').includes(name),
      TEST_NAME,
      { timeout: 15000 },
    )
    const productId = await page.evaluate(() => decodeURIComponent(String(window.location.hash.split('/products/')[1] || '').split('?')[0]))
    assert.ok(productId, 'detail route carries the product id')
    assert.equal((await readProduct(page, productId)).name, TEST_NAME, 'product saved with the typed name')
    await page.screenshot({ path: path.join(shots, '02-product-created.png') })

    // 图片和备注都在「商品档案」页签
    await page.click('[data-testid="product-tab-profile"]')
    await page.waitForSelector('[data-testid="product-images-empty"]', { timeout: 15000 })

    await page.evaluate((image) => { window.__VG_TEST_pickFiles = async () => [image] }, testImage)
    await page.click('[data-testid="product-upload-button"]')
    await page.waitForSelector('[data-testid^="product-image-card-"]', { timeout: 30000 })
    await waitFeedback(page, '已上传 1 张图片')
    const afterUpload = await readProduct(page, productId)
    assert.equal(afterUpload.imageCount, 1, '上传后图片数量应为 1')
    // 上传的图会复制进商品库自己的目录，封面指向那份副本
    assert.ok(afterUpload.coverImagePath.startsWith(path.join(dataDir, 'product-library')), `上传后第一张图自动成为封面: ${afterUpload.coverImagePath}`)
    assert.ok(fs.existsSync(afterUpload.coverImagePath), '封面图片文件存在')
    await page.screenshot({ path: path.join(shots, '03-image-uploaded.png') })

    await page.fill('[data-testid="product-remark-input"]', REMARK)
    await page.click('[data-testid="product-remark-save-button"]')
    await waitFeedback(page, '备注已保存')
    assert.equal((await readProduct(page, productId)).remark, REMARK, '备注应成功持久化')
    await page.screenshot({ path: path.join(shots, '04-remark-saved.png') })

    await page.click(`[data-testid="product-image-menu-${afterUpload.firstImageId}"]`)
    await page.click(`[data-testid="product-delete-image-${afterUpload.firstImageId}"]`)
    await page.waitForSelector('[data-testid="product-images-empty"]', { timeout: 30000 })
    const afterDelete = await readProduct(page, productId)
    assert.equal(afterDelete.imageCount, 0, '删除最后一张图片后数量应为 0')
    assert.equal(afterDelete.coverImagePath, '', '删除最后一张图片后封面应清空')
    assert.equal(afterDelete.remark, REMARK, '删图不影响备注')
    await page.screenshot({ path: path.join(shots, '05-image-deleted.png') })

    // 回到列表能看到这件商品
    await page.click('[data-testid="page-back"]')
    await page.waitForSelector(`[data-testid="product-library-item-${productId}"]`, { timeout: 15000 })

    assert.deepEqual(errors, [], `renderer errors: ${errors.join('\n')}`)
    console.log(`product library desktop e2e: ok (screenshots in ${shots})`)
  } finally {
    await app?.close().catch(() => undefined)
    if (!process.argv[2]) fs.rmSync(root, { recursive: true, force: true })
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error('[product-library-desktop] failed:', error)
  process.exit(1)
})
