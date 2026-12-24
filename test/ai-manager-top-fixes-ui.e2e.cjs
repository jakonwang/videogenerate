/**
 * 店长总览「今天最该改的」：深色、浅色、越南语（长文字）和窄窗口各截一张；没有问题时整块不显示；按钮跳到对应页面。
 * 用临时数据目录 + 替换掉的 IPC 返回值，不碰用户的数据和账号。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/ai-manager-top-fixes-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const LONG = '(99k)Bông Tai Nữ Đính Đá Cao Cấp Sang Trọng Thanh Lịch Phong Cách Hàn Quốc, Khuyên Tai Nữ Dễ Phối Đồ Đi Chơi Đi Làm Dự Tiệc, Quà Tặng Bạn Gái'
const TWO = ['LUMÉE JEWELRY', 'ARUAGEMSVN']
const fix = (kind, text, subject, amount, amountKind, params, route, shops = TWO) => ({ id: `${kind}:${subject}`, kind, text, subject, shops, params, amount, amountKind, route })
const SETS = {
  a: [
    fix('stock_low', 'low', 'A-264', 7040361, 'sold', { count: 1, units: 179, stock: 83, days: 3 }, '/plugins/seller-inventory?q=A-264'),
    fix('stock_out', 'outSome', LONG, 2768366, 'sold', { count: 6, units: 71, stock: 0, days: 1 }, '/plugins/seller-inventory?q=x'),
    fix('low_ctr', 'ctr', LONG, 946879, 'lost', { viewers: 26277, rate: 1.5, average: 3.4 }, '/launch?q=1739056401939858776', ['LUMÉE JEWELRY']),
  ],
  b: [
    fix('missing_cost', 'cost', 'D-22', 12401000, 'sold', { units: 1204 }, '/plugins/tiktok-gmv-max-optimizer?tab=profit&productId=1'),
    fix('slow_dispatch', 'late', 'ARUAGEMSVN', 7815083, 'orders', { count: 170, days: 7, rate: 12.5, target: 4 }, '/shops/x', []),
    fix('bad_reviews', 'reviews', 'LUMÉE JEWELRY', 815083, 'orders', { count: 18 }, '/shops/y', []),
  ],
}

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-top-fixes-ui-'))
  const shots = process.argv[2] || join(root, 'shots')
  const dataDir = join(root, 'data')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  const errors = []
  let app
  try {
    app = await electron.launch({ args: ['.'], cwd: join(__dirname, '..'), env: { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    assert.equal(await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData')), root, '必须用临时数据目录')
    const base = await page.evaluate(() => window.api.contentHub.aiManagerState())
    assert.equal(base.topFixes, undefined, '没有店铺数据时不给这一块')
    const frame = `data:image/png;base64,${(await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 80 } })).toString('base64')}`

    const feed = (items) => app.evaluate(({ ipcMain }, state) => { ipcMain.removeHandler('contentHub:aiManagerState'); ipcMain.handle('contentHub:aiManagerState', () => state) },
      { ...base, topFixes: items && { currency: 'VND', items: items.map((item, index) => ({ ...item, imageUrl: index === 0 && item.shops.length ? frame : undefined })) } })
    const look = async (theme, locale) => {
      await page.evaluate((next) => {
        const key = 'videogenerate-app-settings'
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), ...next }))
      }, { theme, locale })
      await page.reload()
      await page.waitForFunction((want) => document.documentElement.dataset.appTheme === want, theme, { timeout: 60_000 })
    }
    const open = async (hasFixes = true) => {
      await page.evaluate(() => { window.location.hash = '#/settings' })
      await page.waitForTimeout(400)
      await page.evaluate(() => { window.location.hash = '#/ai-manager' })
      await page.locator('[data-testid="ai-manager-brief"]').waitFor({ timeout: 60_000 })
      await page.waitForTimeout(500)
      const toggle = page.locator('[data-testid="ai-manager-fixes-toggle"]')
      // 默认收起；没有问题时整块（连收起条）都不出现
      if (hasFixes) await toggle.click()
      else assert.equal(await toggle.count(), 0)
    }
    const block = page.locator('[data-testid="ai-manager-top-fixes"]')
    const check = async (name) => {
      await open()
      assert.equal(await block.locator('li').count(), 3)
      assert.ok(!/aiManager\.|\{\w+\}/.test(await block.innerText()), '有没翻译的文字')
      const rows = await block.locator('li').evaluateAll((nodes) => nodes.map((row) => {
        const box = row.getBoundingClientRect()
        const rect = (selector) => row.querySelector(selector).getBoundingClientRect()
        const text = row.querySelector('p')
        const button = row.querySelector('.vg-btn')
        return { inside: rect('.vg-btn').right <= box.right + 1, clear: rect('.fixes__what').right <= rect('.fixes__money').left || rect('.fixes__what').bottom <= rect('.fixes__money').top, tag: rect('.vg-pill').right <= rect('.fixes__what').right + 1, text: text.scrollWidth <= text.clientWidth, button: button.scrollWidth <= button.clientWidth && button.getBoundingClientRect().height <= 36, left: Math.round(rect('.vg-btn').left), right: Math.round(rect('.fixes__money').right) }
      }))
      assert.ok(rows.every((row) => row.inside && row.clear && row.tag && row.text && row.button && row.left === rows[0].left), `${name} 排版：${JSON.stringify(rows)}`)
      // 浅色主题的旧样式会把状态标签盖成灰的
      for (const [pill, tone] of [['.vg-pill--amber', 'warning'], ...(await block.locator('.vg-pill--red').count() ? [['.vg-pill--red', 'danger']] : [])]) {
        const [got, want] = await block.locator(pill).first().evaluate((node, key) => {
          const probe = document.createElement('i')
          probe.style.background = `var(--km-${key}-bg)`
          node.append(probe)
          const pair = [getComputedStyle(node).backgroundColor, getComputedStyle(probe).backgroundColor]
          probe.remove()
          return pair
        }, tone)
        assert.equal(got, want, `标签底色不是 ${tone}`)
      }
      assert.equal(await block.locator('.vg-btn--primary').count(), 0, '不抢主按钮')
      await block.scrollIntoViewIfNeeded()
      await page.screenshot({ path: join(shots, `${name}.png`) })
      await block.screenshot({ path: join(shots, `${name}-block.png`) })
      console.log('ok', name)
    }
    for (const [theme, locale, name] of [['dark-teal', 'zh-CN', 'dark'], ['light-teal', 'zh-CN', 'light'], ['dark-teal', 'vi-VN', 'vi']]) {
      await look(theme, locale)
      for (const set of ['a', 'b']) { await feed(SETS[set]); await check(`${name}-${set}`) }
    }
    await page.setViewportSize({ width: 700, height: 900 })
    await check('vi-narrow')
    await page.setViewportSize({ width: 1480, height: 920 })

    // 按钮跳到能处理的页面，并带上款号
    await look('dark-teal', 'zh-CN')
    await feed(SETS.a)
    await open()
    await block.locator('.vg-btn').first().click()
    await page.waitForFunction(() => window.location.hash.includes('/plugins/seller-inventory?q=A-264'), null, { timeout: 10_000 })
    // 没有问题、或老版本电脑没有这个字段：整块不显示
    await feed(undefined)
    await open(false)
    assert.equal(await block.count(), 0)
    assert.deepEqual(errors, [])
    console.log('top fixes ui e2e passed', shots)
  } finally {
    await app?.close().catch(() => undefined)
    if (process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
