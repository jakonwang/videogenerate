/**
 * 图文带货：发布中心 → 发图文 → 选图、排序、挂商品 → 加入列表 → 发布（CreatOK / 选文件都是假的，不连真账号）。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/photo-post.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, writeFile, readFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const sharp = require('sharp')
const { _electron: electron } = require('playwright')

/** 每张花纹不同的图；flip / crop 用来做「改过一点的同一张」 */
async function picture(seed, file, { crop = 0 } = {}) {
  let s = seed * 7919 + 13
  const rand = () => (s = (s * 48271) % 2147483647) / 2147483647
  const dots = Array.from({ length: 26 }, () => `<circle cx="${rand() * 900}" cy="${rand() * 1600}" r="${40 + rand() * 170}" fill="hsl(${rand() * 360} 45% ${25 + rand() * 60}%)"/>`).join('')
  const full = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600"><rect width="900" height="1600" fill="#d8cfc4"/>${dots}</svg>`)).png().toBuffer()
  const image = crop ? sharp(full).extract({ left: crop, top: crop, width: 900 - 2 * crop, height: 1600 - 2 * crop }).modulate({ brightness: 1.06 }) : sharp(full)
  await image.jpeg({ quality: crop ? 70 : 92 }).toFile(file)
}

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-photo-post-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'photo-post')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  const images = []
  for (let i = 0; i < 5; i += 1) {
    const file = join(root, `look-${i + 1}.jpg`)
    await picture(i, file)
    images.push(file)
  }
  // 假的 CreatOK：用 node 当程序跑 cwd 里的 assets.js / publish.js，记下每次收到的参数
  const log = join(root, 'cli.log')
  const fake = (body) => `const fs=require('fs');const a=process.argv.slice(2);fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(a)+'\\n');${body}`
  await writeFile(join(root, 'assets.js'), fake(`const f=a[a.indexOf('--file')+1];if(!fs.existsSync(f))process.exit(1);console.log(JSON.stringify({ok:true,data:{asset:{object_key:'key-'+require('path').basename(f,'.jpg')}}}))`))
  await writeFile(join(root, 'publish.js'), fake(`const state=a[1]==='submit'?'scheduled':fs.readFileSync(${JSON.stringify(join(root, 'remote.txt'))},'utf8');console.log(JSON.stringify({ok:true,data:{job:{job_id:'job-1',state,reason:state==='failed'?'publish_photo_permission_required':undefined,fail_reason:state==='failed'?'Requires PHOTO_SHOPPABLE_PERMISSION_PRODUCT on this TikTok Shop creator account.':undefined}}}))`))
  const errors = []
  let app
  try {
    app = await electron.launch({ args: [repo], cwd: root, env: { ...process.env, CREATOK_CLI_PATH: process.execPath, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    await app.evaluate(({ ipcMain, dialog }, files) => {
      const stub = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn) }
      stub('plugin:tiktokPublisher:credentialStatus', async () => ({ configured: true, masked: 'test...stub' }))
      stub('plugin:tiktokPublisher:connections', async () => {
        if (!globalThis.accountsUp) throw new Error('网络不通')
        // CreatOK 的账号带着它自己的 platform 写法；别的平台的云手机不能出现
        return [{ uid: 'acc-main', name: '主号 @pearl.shop', platform: 'tiktok_shop' }, { uid: 'acc-2', name: '矩阵号 2' }, { uid: 'geelark:1:youtube', name: 'YouTube 手机', platform: 'youtube' }]
      })
      stub('plugin:tiktokPublisher:productsPage', async () => ({ items: ['Pearl drop earrings', 'Gold hoop earrings', 'Zircon ring'].map((title, i) => ({ id: `17290000000${i}`, title })) }))
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
    }, images)
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/publish' })

    await page.locator('[data-testid="photo-post-open"]').click()
    const dialog = page.locator('[data-testid="photo-post-dialog"]')
    await dialog.waitFor()
    // 账号没读到：说清原因，能重新读
    await dialog.locator('[data-testid="photo-post-no-accounts"]').getByText('账号没读到：网络不通', { exact: true }).waitFor()
    await page.screenshot({ path: join(shots, '00-no-accounts.png') })
    await app.evaluate(() => { globalThis.accountsUp = true })
    await dialog.locator('[data-testid="photo-post-reload-accounts"]').click()
    await dialog.locator('[data-testid="photo-post-no-accounts"]').waitFor({ state: 'detached' })
    assert.deepEqual(await dialog.locator('[data-testid="photo-post-account"] option').allInnerTexts(), ['选择账号', '主号 @pearl.shop', '矩阵号 2'])
    await page.screenshot({ path: join(shots, '01-empty.png') })
    await dialog.locator('[data-testid="photo-post-local"]').click()
    const items = dialog.locator('[data-testid="photo-post-item"]')
    await items.nth(4).waitFor()
    await dialog.locator('[data-testid="photo-post-account"]').selectOption('acc-main')

    // 第 2 张往前移 → 变成封面
    await items.nth(1).hover()
    await items.nth(1).locator('button').first().click()
    // 拖动：把最后一张拖到第 3 位
    await items.nth(4).dragTo(items.nth(2))

    await dialog.locator('[data-testid="photo-post-products"]').click()
    const picker = dialog.locator('[data-testid="photo-post-picker"]')
    await picker.getByText('Pearl drop earrings').click()
    await picker.getByText('Gold hoop earrings').click()
    await page.screenshot({ path: join(shots, '02-products.png') })
    await dialog.locator('[data-testid="photo-post-picked"]').click()
    assert.match(await dialog.locator('[data-testid="photo-post-problem"]').innerText(), /没写标题/)
    await dialog.locator('[data-testid="photo-post-title"]').fill('Five everyday looks')
    await dialog.locator('[data-testid="photo-post-ai"]').check()
    assert.equal(await dialog.locator('[data-testid="photo-post-problem"]').count(), 0)
    await page.screenshot({ path: join(shots, '03-ready.png') })
    await dialog.locator('[data-testid="photo-post-save"]').click()
    await dialog.waitFor({ state: 'detached' })

    let [task] = await page.evaluate(() => window.api.tiktokPublisher.listTasks())
    assert.equal(task.kind, 'photo')
    assert.deepEqual(task.photoPaths, [images[1], images[0], images[4], images[2], images[3]], 'order follows move and drag')
    assert.equal(task.posterPath, images[1])
    assert.equal(task.photoProducts.length, 2)
    assert.equal(task.aiGenerated, true)
    const row = page.locator('.pub-row:not(.pub-row--head)').first()
    await row.waitFor()
    assert.match(await row.innerText(), /图文 · 5 张/)
    await page.screenshot({ path: join(shots, '04-row.png') })

    // 右侧批量编辑保存不能把多个商品弄丢
    await page.evaluate((id) => window.api.tiktokPublisher.updateTask(id, { videoTitle: 'New title', productId: '172900000000', productTitle: 'Pearl drop earrings' }), task.id)
    ;[task] = await page.evaluate(() => window.api.tiktokPublisher.listTasks())
    assert.equal(task.videoTitle, 'New title')
    assert.equal(task.photoProducts.length, 2)

    // 改成一图一商品：选完一张自动跳下一张
    await row.locator('.pub-video__poster').click()
    await dialog.waitFor()
    await dialog.locator('[data-testid="photo-post-mode-each"]').click()
    await dialog.locator('[data-testid="photo-post-item-product"]').first().click()
    for (let i = 0; i < 5; i += 1) {
      if (i === 2) await page.screenshot({ path: join(shots, '05-each.png') })
      await picker.getByText(i % 2 ? 'Zircon ring' : 'Gold hoop earrings').click()
    }
    await picker.waitFor({ state: 'detached' })
    await page.screenshot({ path: join(shots, '06-each-done.png') })
    await dialog.locator('[data-testid="photo-post-save"]').click()
    await dialog.waitFor({ state: 'detached' })
    ;[task] = await page.evaluate(() => window.api.tiktokPublisher.listTasks())
    assert.equal(task.photoMode, 'each')
    assert.equal(task.photoProducts.filter(Boolean).length, 5)

    // 定时提交：图按顺序上传，状态是「已排期」；平台发出去后才变「已发布」
    await page.evaluate(async ([id, at]) => {
      await window.api.tiktokPublisher.saveCredential('test-key-not-real')
      await window.api.tiktokPublisher.updateTask(id, { scheduleAt: at })
    }, [task.id, new Date(Date.now() + 3 * 3600_000).toISOString()])
    const [sent] = await page.evaluate((id) => window.api.tiktokPublisher.submit([id]), task.id)
    assert.equal(sent.state, 'scheduled', JSON.stringify(sent.error))
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    assert.equal(calls.filter((call) => call.includes('image')).length, 5)
    const submitted = JSON.parse(calls.find((call) => call[1] === 'submit')[3])
    assert.equal(submitted.kind, 'tiktok_shop_photo')
    assert.deepEqual(submitted.media.object_keys, ['key-01', 'key-02', 'key-03', 'key-04', 'key-05'])
    assert.equal(submitted.provider_options.product_links.length, 5)
    assert.ok(submitted.schedule.at > Date.now())
    const refreshTo = async (state) => {
      await writeFile(join(root, 'remote.txt'), state)
      return (await page.evaluate(() => window.api.tiktokPublisher.refresh()))[0].state
    }
    assert.equal(await refreshTo('scheduled'), 'scheduled')
    await page.evaluate(() => { window.location.hash = '#/' })
    await page.evaluate(() => { window.location.hash = '#/publish' })
    await page.locator('.pub-state', { hasText: '已排期' }).first().waitFor()
    await page.screenshot({ path: join(shots, '07-scheduled.png') })
    // 选商品带图：发过的（哪怕裁过、调过色）默认不出现，帮我挑只挑没发过的
    const extra = []
    for (let i = 0; i < 4; i += 1) { extra.push(join(root, `own-${i}.jpg`)); await picture(20 + i, extra[i]) }
    const cropped = join(root, 'cropped.jpg')
    await picture(2, cropped, { crop: 30 })
    await page.evaluate(async (paths) => {
      const saved = await window.api.products.upsert({ name: '珍珠耳坠', type: 'earrings', code: 'A-152', tiktokProductIds: ['172900000000'], images: paths.map((filePath, i) => ({ id: `img-${i}`, productId: '', filePath, fileName: filePath.split(/[\\\\/]/).pop(), fileSize: 1, createdAt: 1, updatedAt: 1 })), coverImagePath: paths[0] })
      await window.api.products.upsert({ id: saved.id, name: saved.name, type: saved.type, tiktokProductIds: ['172900000000'] })
      // 名称就是款号、只有 1 张图的款
      await window.api.products.upsert({ name: 'A-67', type: 'earrings', code: 'A-67', images: [{ id: 'one', productId: '', filePath: paths[0], fileName: 'one.png', fileSize: 1, createdAt: 1, updatedAt: 1 }], coverImagePath: paths[0] })
    }, [...extra, cropped])
    await page.locator('[data-testid="photo-post-open"]').click()
    await dialog.waitFor()
    await dialog.locator('[data-testid="photo-post-account"]').selectOption('acc-main')
    await dialog.locator('[data-testid="photo-post-by-product"]').click()
    const byProduct = page.locator('[data-testid="product-photo-picker"]')
    const styles = byProduct.locator('[data-testid="product-photo-row"]')
    await styles.nth(1).waitFor()
    await byProduct.locator('[data-testid="product-photo-short"]').click()
    assert.equal(await styles.count(), 1)
    assert.deepEqual((await styles.first().innerText()).split('\n').map((line) => line.trim()).filter(Boolean), ['A-67', '1 张图'])
    // 多个款一起出图：勾选 → 看清张数 → 排队 → 停止 → 出完自动离开「图不够」。出图是假的
    await app.evaluate(({ ipcMain }) => {
      const stub = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn) }
      const rowsOf = ipcMain._invokeHandlers.get('plugin:tiktokPublisher:photoProducts')
      globalThis.batch = { queue: { waiting: 0, products: {} }, calls: [], finished: false }
      stub('cloud:pricing', async () => ({ ok: true, models: [], defaults: { points: { image: 2, video: 10 } } }))
      stub('plugin:tiktokPublisher:photoShotsQueue', async () => globalThis.batch.queue)
      stub('plugin:tiktokPublisher:startPhotoShotsBatch', async (_e, input) => { globalThis.batch.calls.push(input); globalThis.batch.queue = { waiting: 6, products: Object.fromEntries(input.productIds.map((id) => [id, { waiting: 6, failed: 0 }])) }; return { queued: 6, skipped: [] } })
      stub('plugin:tiktokPublisher:stopPhotoShots', async () => { globalThis.batch.stopped = true; globalThis.batch.finished = true; globalThis.batch.queue = { waiting: 0, products: {} } })
      stub('plugin:tiktokPublisher:photoProducts', async (e) => (await rowsOf(e)).map((row) => (globalThis.batch.finished ? { ...row, count: row.count + 3 } : row)))
    })
    assert.equal(await byProduct.locator('[data-testid="product-photo-batch"]').isDisabled(), true)
    await byProduct.locator('[data-testid="product-photo-choose-all"]').check()
    await page.screenshot({ path: join(shots, '17-short.png') })
    await byProduct.locator('[data-testid="product-photo-batch"]').click()
    const batchBox = page.locator('[data-testid="photo-batch-dialog"]')
    await batchBox.locator('[data-testid="photo-batch-each"]').selectOption('2')
    assert.match(await batchBox.locator('[data-testid="photo-batch-total"]').innerText(), /1 个款 × 每款 6 张\s*6 张/)
    await page.screenshot({ path: join(shots, '18-batch.png') })
    await batchBox.locator('[data-testid="photo-batch-start"]').click()
    await batchBox.waitFor({ state: 'detached' })
    const batchCall = await app.evaluate(() => globalThis.batch.calls[0])
    assert.ok(batchCall.productIds.length === 1 && batchCall.each === 2 && batchCall.kinds.length === 3)
    await byProduct.locator('[data-testid="product-photo-queue"]').getByText('还有 6 张在出').waitFor()
    assert.equal(await byProduct.locator('[data-testid="product-photo-choose"]').isDisabled(), true)
    await page.screenshot({ path: join(shots, '19-batch-running.png') })
    await byProduct.locator('[data-testid="product-photo-stop"]').click()
    await byProduct.getByText('每个款的图都够发图文').waitFor()
    await byProduct.locator('.ppp__filter button').first().click()
    await styles.filter({ hasText: '珍珠耳坠' }).click()
    const choices = byProduct.locator('[data-testid="product-photo-item"]')
    await byProduct.getByText('正在查重').waitFor({ state: 'detached' })
    await choices.nth(3).waitFor()
    assert.equal(await choices.count(), 4, 'the cropped copy of a posted photo is hidden')
    // 缺图帮我出：改出图要求走真的保存；出图是假的，不花钱
    const studio = page.locator('[data-testid="photo-shots-dialog"]')
    await byProduct.locator('[data-testid="product-photo-shots"]').click()
    await studio.getByText('还没有给这个款出过图').waitFor()
    await page.screenshot({ path: join(shots, '11-shots-empty.png') })
    await studio.locator('[data-testid="photo-shots-style"]').click()
    const look = studio.locator('[data-testid="photo-shots-style-look"]')
    assert.match(await look.inputValue(), /手机随手拍/)
    await page.screenshot({ path: join(shots, '12-shots-style.png') })
    await look.fill('复古胶片感')
    await studio.locator('[data-testid="photo-shots-style-save"]').click()
    await studio.locator('[data-testid="photo-shots-style"]').click()
    assert.equal(await look.inputValue(), '复古胶片感')
    await studio.locator('[data-testid="photo-shots-style-reset"]').click()
    await studio.locator('[data-testid="photo-shots-style-save"]').click()
    await app.evaluate(({ ipcMain }, files) => {
      const real = ipcMain._invokeHandlers.get('plugin:tiktokPublisher:photoShots')
      let list = []
      const stub = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn) }
      stub('plugin:tiktokPublisher:startPhotoShots', async (_e, input) => { list = input.kinds.map((kind, i) => ({ id: `s${i}`, productId: input.productId, kind, scene: '木桌上方，旁边放一杯冰咖啡', status: 'running', createdAt: 1 })) })
      stub('plugin:tiktokPublisher:photoShots', async (e, id) => {
        const state = await real(e, id)
        const now = list.map((shot) => ({ ...shot }))
        list = list.map((shot, i) => (i === 2 ? { ...shot, status: 'failed', note: '没通过检查：商品画得太大' } : { ...shot, status: 'done', path: files[i] }))
        return { ...state, shots: now }
      })
    }, extra)
    await studio.locator('[data-testid="photo-shots-kind-life"]').click()
    assert.match(await studio.locator('[data-testid="photo-shots-start"]').innerText(), /出 2 张/)
    await studio.locator('[data-testid="photo-shots-kind-life"]').click()
    await studio.locator('[data-testid="photo-shots-start"]').click()
    await studio.locator('[data-status="running"]').first().waitFor()
    await page.screenshot({ path: join(shots, '13-shots-running.png') })
    await studio.locator('[data-status="failed"]').waitFor()
    assert.equal(await studio.locator('[data-status="done"]').count(), 2)
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, '14-shots-done.png') })
    const zoom = page.locator('[data-testid="photo-zoom"]')
    await studio.locator('[data-testid="photo-shots-zoom"]').first().click()
    await zoom.getByText('1/2').waitFor()
    assert.equal(await zoom.locator('[data-testid="photo-zoom-pick"]').count(), 0)
    await page.keyboard.press('Escape')
    await zoom.waitFor({ state: 'detached' })
    assert.equal(await studio.count(), 1, 'Esc only closes the big photo')
    await studio.locator('[data-testid="photo-shots-close"]').click()
    await studio.waitFor({ state: 'detached' })
    await byProduct.getByText('正在查重').waitFor({ state: 'detached' })
    await choices.nth(3).waitFor()
    await byProduct.locator('[data-testid="product-photo-auto"]').click()
    await page.screenshot({ path: join(shots, '08-by-product.png') })
    await byProduct.locator('[data-testid="product-photo-all"]').click()
    assert.equal(await choices.count(), 5)
    assert.match(await choices.nth(4).innerText(), /发过/)
    // 点图放大（不会选中），左右翻看，大图里也能选
    const pressed = byProduct.locator('[data-testid="product-photo-pick"][aria-pressed="true"]')
    const before = await pressed.count()
    await choices.nth(3).locator('[data-testid="product-photo-zoom"]').click()
    await zoom.getByText('4/5').waitFor()
    assert.equal(await pressed.count(), before)
    await page.waitForFunction(() => document.querySelector('[data-testid="photo-zoom"] img')?.naturalWidth > 0)
    await page.screenshot({ path: join(shots, '15-zoom.png') })
    await page.keyboard.press('ArrowRight')
    await zoom.getByText('5/5').waitFor()
    await zoom.locator('[data-testid="photo-zoom-pick"]').click()
    assert.equal(await pressed.count(), before + 1)
    await page.keyboard.press('Escape')
    await zoom.waitFor({ state: 'detached' })
    assert.equal(await byProduct.count(), 1)
    await choices.nth(4).locator('[data-testid="product-photo-pick"]').click()
    assert.equal(await pressed.count(), before)
    await choices.nth(4).locator('[data-testid="product-photo-pick"]').click()
    await page.screenshot({ path: join(shots, '09-by-product-all.png') })
    await byProduct.locator('[data-testid="product-photo-confirm"]').click()
    await byProduct.waitFor({ state: 'detached' })
    await dialog.locator('[data-testid="photo-post-repeat"]').waitFor()
    await dialog.getByText('Pearl drop earrings').waitFor()
    await page.screenshot({ path: join(shots, '10-repeat.png') })
    await dialog.locator('[data-testid="photo-post-zoom"]').first().click()
    await zoom.locator('[data-testid="photo-zoom-close"]').click()
    await zoom.waitFor({ state: 'detached' })
    await dialog.locator('[data-testid="photo-post-repeat"] button').click()
    assert.equal(await items.count(), 4)
    await dialog.locator('[data-testid="photo-post-title"]').fill('Second set')
    await dialog.locator('[data-testid="photo-post-save"]').click()
    await dialog.waitFor({ state: 'detached' })
    const uses = JSON.parse(await readFile(join(dataDir, 'db', 'photo-uses.json'), 'utf8')).uses
    assert.equal(uses.length, 5)
    await page.evaluate(async () => { for (const item of await window.api.tiktokPublisher.listTasks()) if (item.videoTitle === 'Second set') await window.api.tiktokPublisher.removeTask(item.id) })

    assert.equal(await refreshTo('post_pending'), 'publishing')
    assert.equal(await refreshTo('succeeded'), 'published')

    // 账号没有图文权限：报错说人话，下次选账号时提前标出来
    await page.evaluate(async (paths) => {
      const post = await window.api.tiktokPublisher.savePhotoPost({ photoPaths: paths, photoMode: 'shared', photoProducts: [{ id: '172900000000', title: 'Ring' }], connectionUid: 'acc-2', connectionName: '矩阵号 2', videoTitle: 'Denied' })
      await window.api.tiktokPublisher.submit([post.id])
    }, extra.slice(0, 2))
    await writeFile(join(root, 'remote.txt'), 'failed')
    const rejected = (await page.evaluate(() => window.api.tiktokPublisher.refresh())).find((item) => item.videoTitle === 'Denied')
    assert.equal(rejected.state, 'failed')
    assert.match(rejected.error.message, /没有开通 TikTok/)
    await page.reload()
    await page.locator('[data-testid="photo-post-open"]').click()
    const accountBox = dialog.locator('[data-testid="photo-post-account"]')
    await accountBox.locator('option', { hasText: '矩阵号 2 · 可能没有图文权限' }).waitFor({ state: 'attached' })
    await accountBox.selectOption('acc-main')
    assert.equal(await dialog.locator('[data-testid="photo-post-blocked"]').count(), 0)
    await accountBox.selectOption('acc-2')
    await dialog.locator('[data-testid="photo-post-blocked"]').waitFor()
    await page.screenshot({ path: join(shots, '16-no-permission.png') })

    assert.deepEqual(errors, [])
    console.log('photo-post e2e passed; screenshots in', shots)
  } finally {
    await app?.close().catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
