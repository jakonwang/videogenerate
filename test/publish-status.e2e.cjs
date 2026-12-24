/**
 * 视频发布页的状态：「待发布」不含失败 / 结果未知 / 已取消；自动排好时间的草稿显示「已排期」；没勾选时批量修改动不到失败和取消的；
 * 换筛选条件后看不见的任务自动取消勾选（翻页不算）。
 * 列表、账号、排期名单都是假的，不发任何东西。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/publish-status.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

/** 每条任务该显示的状态（编号 → 文字） */
const LABELS = { auto: '已排期', manual: '草稿', blank: '草稿', remote: '已排期', failed: '发布失败', unknown: '结果未知', cancelled: '已取消', published: '已发布' }
const PENDING = ['auto', 'manual', 'blank', 'remote']

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-publish-status-'))
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'publish-status')
  await mkdir(shots, { recursive: true })
  const errors = []
  const app = await electron.launch({ args: [repo], cwd: root, env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    await app.evaluate(({ ipcMain }) => {
      const stub = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn) }
      const at = Date.now()
      const later = new Date(at + 86_400_000).toISOString()
      const full = { connectionUid: 'acc-main', connectionName: '主号 @pearl.shop', productId: '172900000000', productTitle: 'Pearl drop earrings', music: { id: 'm1', title: 'Soft piano' } }
      const tasks = [
        { id: 'auto', state: 'draft', scheduleAt: later, ...full },
        { id: 'manual', state: 'draft', scheduleAt: later, ...full },
        { id: 'blank', state: 'draft' },
        { id: 'remote', state: 'scheduled', scheduleAt: later, ...full },
        { id: 'failed', state: 'failed', scheduleAt: later, error: 'test failure', ...full },
        { id: 'unknown', state: 'result_unknown', ...full },
        { id: 'cancelled', state: 'cancelled', scheduleAt: later, ...full },
        { id: 'published', state: 'published', ...full },
      ].map((task, i) => ({ sourceVideoPath: `D:/videos/${task.id}.mp4`, videoTitle: task.id === 'blank' ? '' : `Title ${task.id}`, description: '', createdAt: at - i * 1000, updatedAt: at - i * 1000, ...task }))
      const calls = (globalThis.__publishStatusCalls = { updates: [], sent: [] })
      stub('products:list', async () => [])
      stub('plugin:tiktokPublisher:credentialStatus', async () => ({ configured: true, masked: 'test...stub' }))
      stub('plugin:tiktokPublisher:connections', async () => [{ uid: 'acc-main', name: '主号 @pearl.shop' }])
      stub('plugin:tiktokPublisher:productsPage', async () => ({ items: [{ id: '172900000000', title: 'Pearl drop earrings' }] }))
      // 名单里混进失败的和没填时间的草稿：都不该变成「已排期」
      stub('plugin:tiktokPublisher:autoQueue', async () => ['auto', 'failed', 'blank'])
      for (const name of ['listTasks', 'refresh']) stub(`plugin:tiktokPublisher:${name}`, async () => tasks)
      stub('plugin:tiktokPublisher:updateTask', async (_e, id, patch) => {
        calls.updates.push(id)
        return Object.assign(tasks.find((task) => task.id === id), patch)
      })
      for (const name of ['submit', 'submitCheck', 'submitRelease', 'removeTask', 'precheck']) stub(`plugin:tiktokPublisher:${name}`, async () => { calls.sent.push(name); throw new Error('stubbed') })
    })
    page.setDefaultTimeout(12_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/publish' })
    await page.setViewportSize({ width: 1366, height: 768 })

    const tab = (name) => page.locator('.pub-bar .vg-tabs__btn', { hasText: name })
    const row = (id) => page.locator('.pub-table__body .pub-row', { has: page.locator(`strong[title$="/${id}.mp4"]`) })
    /** 列表现在的样子：编号 → 状态文字 */
    const list = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pub-table__body .pub-row')].map((el) => [el.querySelector('.pub-video__meta strong').title.match(/([^/]+)\.mp4$/)[1], el.querySelector('.pub-state').innerText.trim()])))
    const expectList = async (ids, what) => {
      const want = Object.fromEntries(ids.map((id) => [id, LABELS[id]]))
      let got
      for (let i = 0; i < 20; i += 1) {
        got = await list()
        if (JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort())) break
        await page.waitForTimeout(150)
      }
      assert.deepEqual(got, want, what)
    }
    /** 点「应用修改」，返回这次改了哪几条 */
    const apply = async (title) => {
      await app.evaluate(() => { globalThis.__publishStatusCalls.updates.length = 0 })
      await page.locator('.pub-editor input[name="post-title"]').fill(title)
      await page.locator('.pub-editor__actions .vg-btn--primary').click()
      await page.locator('.pub-video__meta strong', { hasText: title }).first().waitFor()
      return (await app.evaluate(() => globalThis.__publishStatusCalls.updates)).sort()
    }

    await row('auto').waitFor()
    await expectList(PENDING, '打开页面默认是「待发布」')
    const tabs = Object.fromEntries((await page.locator('.pub-bar .vg-tabs__btn').evaluateAll((els) => els.map((el) => [el.firstChild.textContent.trim(), Number(el.querySelector('.vg-count').innerText)]))))
    assert.deepEqual(tabs, { 全部: 8, 需要你处理: 3, 待发布: 4, 已排期: 2, 草稿: 2, 失败: 1, 已发布: 1, 已取消: 1 })

    await tab('全部').click()
    await expectList(Object.keys(LABELS), '全部')
    // 页签和状态标签：一行放得下，不溢出
    const layout = []
    for (const [width, height] of [[1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width, height })
      await page.waitForTimeout(250)
      layout.push(...await page.evaluate((size) => {
        const lines = (el) => { const range = document.createRange(); range.selectNodeContents(el); return new Set([...range.getClientRects()].filter((r) => r.width).map((r) => Math.round((r.top + r.bottom) / 2 / 6))).size }
        const bad = []
        for (const el of document.querySelectorAll('.pub-state')) {
          const box = el.getBoundingClientRect(); const cell = el.parentElement.getBoundingClientRect()
          if (lines(el) > 1 || el.scrollWidth > el.clientWidth + 1 || box.right > cell.right + 1) bad.push(`${size} 状态「${el.innerText}」`)
        }
        const tops = new Set([...document.querySelectorAll('.pub-bar .vg-tabs__btn')].map((el) => Math.round(el.getBoundingClientRect().top)))
        if (tops.size > 1) bad.push(`${size} 页签换行`)
        for (const el of document.querySelectorAll('.pub-bar .vg-tabs__btn, .pub-bar .vg-tabs, .pub-bar, .pub-filters, .pub-main')) if (el.scrollWidth > el.clientWidth + 1) bad.push(`${size} ${el.className} 溢出`)
        const nav = document.querySelector('.pub-bar .vg-tabs').getBoundingClientRect(); const search = document.querySelector('.pub-search').getBoundingClientRect()
        if (nav.right > search.left && nav.bottom > search.top && search.bottom > nav.top) bad.push(`${size} 页签压到搜索框`)
        return bad
      }, `${width}x${height}`))
      await page.screenshot({ path: join(shots, `all-${width}.png`) })
    }
    await page.setViewportSize({ width: 1366, height: 768 })

    await tab('需要你处理').click()
    await expectList(['blank', 'failed', 'unknown'], '需要你处理')
    await tab('草稿').click()
    await expectList(['manual', 'blank'], '草稿')
    await page.screenshot({ path: join(shots, 'draft.png') })
    await tab('已发布').click()
    await expectList(['published'], '已发布')
    await tab('待发布').click()
    await expectList(PENDING, '待发布')
    await page.screenshot({ path: join(shots, 'pending.png') })

    await tab('全部').click()
    // 状态只有一套标签，原来下拉里的状态都在标签上
    assert.equal(await page.locator('.pub-filters option[value="cancelled"]').count(), 0)
    for (const [value, label, ids] of [['scheduled', '已排期', ['auto', 'remote']], ['failed', '失败', ['failed']], ['cancelled', '已取消', ['cancelled']], ['draft', '草稿', ['manual', 'blank']], ['pending', '待发布', PENDING]]) {
      await tab(label).click()
      assert.equal(await page.locator(`[data-testid="publish-tab-${value}"]`).getAttribute('aria-selected'), 'true')
      await expectList(ids, `状态标签「${label}」`)
      if (value === 'scheduled' || value === 'cancelled') await page.screenshot({ path: join(shots, `filter-${value}.png`) })
    }
    await tab('全部').click()

    // 没勾选：不能应用；全选待发布后才改，失败、结果未知、取消、已发布的都不动
    const target = page.locator('.pub-editor__head p')
    assert.equal((await target.innerText()).replace(/\s+/g, ''), '先勾选要改的视频')
    assert.equal(await page.locator('.pub-editor__actions .vg-btn--primary').isDisabled(), true)
    for (const id of PENDING) await row(id).locator('input[type=checkbox]').check()
    assert.equal(await page.locator('.pub-editor input[name="post-title"]').count(), 0, '开关默认都关着')
    await page.locator('.pub-field__toggle', { hasText: '标题' }).first().click()
    await page.locator('.pub-apply button', { hasText: '覆盖' }).click()
    assert.deepEqual(await apply('Batch title'), [...PENDING].sort())
    await expectList(Object.keys(LABELS), '批量修改后状态不变')

    // 勾选一条失败的：只改它
    for (const id of PENDING) await row(id).locator('input[type=checkbox]').uncheck()
    await row('failed').locator('input[type=checkbox]').check()
    assert.equal((await target.innerText()).replace(/\s+/g, ''), '只改勾选的1个视频，打开开关的才会改')
    await page.screenshot({ path: join(shots, 'failed-selected.png') })
    assert.deepEqual(await apply('Fixed title'), ['failed'])
    assert.equal((await row('failed').locator('.pub-video__meta strong').innerText()).trim(), 'Fixed title')
    assert.equal((await row('cancelled').locator('.pub-video__meta strong').innerText()).trim(), 'Title cancelled')

    // 换标签、搜索之后，看不见的任务自动取消勾选；还看得见的保留
    const picked = async () => Number((await page.locator('.pub-selbar__count b').count()) ? await page.locator('.pub-selbar__count b').innerText() : 0)
    for (const id of ['auto', 'manual']) await row(id).locator('input[type=checkbox]').check()
    assert.equal(await picked(), 3)
    await tab('待发布').click()
    await expectList(PENDING, '换到待发布')
    assert.equal(await picked(), 2, '失败的那条看不见了，自动取消勾选')
    await page.locator('.pub-search input').fill('/manual.mp4')
    await expectList(['manual'], '搜索 manual')
    assert.equal(await picked(), 1, '搜索后看不见的自动取消勾选')
    await page.locator('.pub-search input').fill('')
    await tab('全部').click()
    await expectList(Object.keys(LABELS), '回到全部')
    assert.equal(await picked(), 1, '取消掉的不会自己勾回来')
    assert.equal(await row('manual').locator('input[type=checkbox]').isChecked(), true)
    await row('manual').locator('input[type=checkbox]').uncheck()

    // 状态详情弹窗也说「已排期」
    await row('auto').locator('.pub-state').click()
    assert.equal((await page.locator('#publisher-status-title').innerText()).trim(), '已排期')
    await page.screenshot({ path: join(shots, 'detail-scheduled.png') })

    assert.deepEqual(await app.evaluate(() => globalThis.__publishStatusCalls.sent), [])
    assert.deepEqual(errors, [])
    assert.deepEqual(layout, [])
    console.log(`publish-status e2e passed; screenshots in ${shots}`)
  } finally {
    await app.close().catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
