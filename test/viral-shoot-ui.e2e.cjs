/**
 * 打包好的桌面端里走一遍爆款复刻新拍法的页面：新建弹窗、拍法弹窗、各种状态的任务行、旧版单独一页。
 * 不调用任何模型：任务直接写进临时资料库。
 * 运行：VG_LICENSE_MODE=off npx electron-vite build && node test/viral-shoot-ui.e2e.cjs [截图目录]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const card = {
  suitable: true, reason: '', summary: '先特写戴上耳环，再用手拿着一对慢慢转给镜头看。', person: 'p', room: 'r', captions: ['Nhỏ xinh quá', 'Đeo là mê'],
  shots: [
    { id: 's1', startSec: 0, endSec: 4, frameSec: 1, action: 'puton', setup: 1, framing: 'f', motion: 'm', faceVisible: false },
    { id: 's2', startSec: 4, endSec: 8, frameSec: 5, action: 'pair', setup: 2, framing: 'f', motion: 'm', faceVisible: false },
    { id: 's3', startSec: 8, endSec: 10, frameSec: 9, action: 'pair', setup: 2, framing: 'f', motion: 'm', faceVisible: false },
  ],
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-viral-shoot-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(join(dataDir, 'db'), { recursive: true })
  await mkdir(shots, { recursive: true })
  const base = { updatedAt: 1, referencePath: join(root, 'ref.mp4'), productId: 'x', images: {}, takes: {}, usage: { images: 0, videos: 0 }, card, step: 'card' }
  const jobs = [
    { ...base, id: 'j1', createdAt: 5, productName: 'A-36', status: 'ready', sizeMissing: true },
    { ...base, id: 'j2', createdAt: 4, productName: 'A-111', status: 'done', step: 'check', finalPath: join(root, 'final.mp4'), usage: { images: 3, videos: 6 } },
    { ...base, id: 'j3', createdAt: 3, productName: 'A-235', status: 'failed', step: 'videos', error: '没有一条视频合格：蝴蝶结变成了花', usage: { images: 2, videos: 8 } },
    { ...base, id: 'j4', createdAt: 2, productId: 'y', productName: 'A-262', status: 'review', step: 'check', finalPath: join(root, 'final.mp4'), problems: ['第 3 个镜头没做出合格的，成片里先去掉了'] },
    { ...base, id: 'j5', createdAt: 1, productName: 'A-67', status: 'stopped', step: 'images' },
  ]
  await writeFile(join(root, 'final.mp4'), '')
  await writeFile(join(dataDir, 'db', 'viral-shoot.json'), JSON.stringify({ schemaVersion: 1, jobs }))
  const errors = []
  let app
  try {
    app = await electron.launch({ args: ['.'], cwd: join(__dirname, '..'), env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => window.api.products.upsert({ name: '珍珠耳环 Pearl', type: 'earring' }))
    await page.evaluate(() => { window.location.hash = '#/clone' })
    const list = page.locator('[data-testid="viral-shoot-list"]')
    await list.waitFor({ timeout: 20000 })
    await list.locator('article').first().waitFor()
    assert.equal(await list.locator('article').count(), 3, '没做成的先收起来')
    await list.locator('[data-testid="viral-shoot-failed-toggle"]').click()
    assert.equal(await list.locator('article').count(), 5, '展开后全部列出来')
    const text = await list.innerText()
    for (const label of ['等你开始', '要你看一眼', '做好的', '没做成', '视频拍了几次都不合格', '第 3 个镜头没做出合格的', '爆款复刻', '按爆款重新拍']) assert.ok(text.includes(label), `列表里有「${label}」：${text}`)
    assert.ok(!/k_vs_|autoUi\./.test(text), '没有漏翻的文字')
    await list.getByText('视频拍了几次都不合格').click()
    assert.ok((await list.innerText()).includes('蝴蝶结变成了花'), '点开能看到完整原因')
    await page.screenshot({ path: join(shots, '1-list.png') })

    await list.locator('[data-testid="viral-shoot-done"] .vg-menu-wrap button').first().click()
    assert.ok((await list.locator('.vg-menu').innerText()).includes('图 3 · 视频 6'), '图和视频条数收在更多里')
    await page.mouse.click(5, 5)
    await list.locator('[data-testid="viral-shoot-keep"]').click()
    await list.locator('[data-testid="viral-shoot-done"] article[data-job-id="j4"]').waitFor()
    assert.equal(await list.locator('[data-testid="viral-shoot-look"] article').count(), 1, '留下的归到做好的')
    assert.equal(await page.locator('.ctl-page').count(), 0, '旧版任务不混在这一页')
    await page.locator('[data-testid="viral-shoot-filter-failed"]').click()
    assert.equal(await list.locator('article').count(), 2, '没做成的和停下来的')
    await page.locator('[data-testid="viral-shoot-filter-running"]').click()
    assert.ok((await list.innerText()).includes('没有这个状态的视频'))
    await page.locator('[data-testid="viral-shoot-filter-all"]').click()

    await page.locator('[data-testid="viral-shoot-create"]').click()
    const create = page.locator('[data-testid="viral-shoot-create-dialog"]')
    await create.waitFor()
    assert.equal(await create.locator('[data-testid="viral-shoot-analyze"]').isDisabled(), true, '没选好不能开始')
    await page.screenshot({ path: join(shots, '2-create.png') })
    await create.locator('.vg-dialog__foot-actions .vg-btn').first().click()

    await page.locator('[data-testid="viral-shoot-view"]').click()
    const plan = page.locator('[data-testid="viral-shoot-card-dialog"]')
    await plan.waitFor()
    const planText = await plan.innerText()
    assert.ok(planText.includes('预计出图 2 张、视频 2 条'), `开始前写明张数：${planText}`)
    assert.ok(planText.includes('最多 7 张、8 条'))
    assert.ok(!/k_vs_/.test(planText))
    assert.equal(await plan.locator('[data-testid="viral-shoot-size-missing"]').count(), 1)
    assert.ok(planText.includes('没填真实尺寸，会照样拍'), '只提醒')
    assert.equal(await plan.locator('[data-testid="viral-shoot-start"]').isDisabled(), false, '不拦')
    for (const node of [plan, create]) if (await node.count()) assert.ok((await node.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 1, '弹窗没有横向溢出')
    await page.screenshot({ path: join(shots, '3-plan.png') })
    await plan.locator('.vg-dialog__foot-actions .vg-btn').first().click()

    const columns = (box) => list.locator(`[data-testid="viral-shoot-${box}"] ${box === 'done' ? '.vs__grid' : '.vs__rows'}`).evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
    for (const width of [1280, 1530, 1920]) {
      await page.setViewportSize({ width, height: 900 }).catch(() => undefined)
      await page.waitForTimeout(300)
      assert.deepEqual([await columns('done'), await columns('look')], [8, 2], `${width} 宽：成片一行 8 个，要看一眼一行 2 个`)
      assert.ok((await list.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 1, `${width} 宽没有横向溢出`)
    }
    await page.setViewportSize({ width: 1100, height: 800 }).catch(() => undefined)
    assert.ok((await list.evaluate((el) => el.scrollWidth - el.clientWidth)) <= 1, '窄窗口没有横向溢出')
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    for (const theme of ['light-teal']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-app-theme', value), theme)
      await page.screenshot({ path: join(shots, `5-${theme}.png`) })
    }
    await page.locator('[data-testid="viral-shoot-search"]').fill('A-111')
    assert.equal(await list.locator('article').count(), 1, '按款号搜')
    await page.locator('[data-testid="viral-shoot-search"]').fill('')
    await page.locator('[data-testid="viral-shoot-more"]').click()
    await page.locator('[data-testid="viral-shoot-old"]').click()
    await page.locator('[data-testid="clone-create-task"]').waitFor()
    assert.equal(await page.locator('.ctl-page h1').innerText(), '旧版复刻')
    assert.equal(await page.locator('[data-testid="viral-shoot-list"]').count(), 0)
    await page.locator('[data-testid="clone-create-task-more"]').click()
    assert.ok(!(await page.locator('.ctl-create__menu').innerText()).includes('按爆款重新拍'))
    await page.screenshot({ path: join(shots, '6-old.png') })
    assert.deepEqual(errors, [])
    console.log('viral-shoot UI e2e OK', shots)
  } finally {
    await app?.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
