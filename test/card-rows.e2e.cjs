/**
 * 卡片翻页：爆款复刻、拆图换景、视频下载页的卡片，除最后一页外每页都排满整行；窗口变宽窄时页码不乱跳。
 * 用法：VG_LICENSE_MODE=off npx electron-vite build && node test/card-rows.e2e.cjs [截图目录]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'vg-card-rows-'))
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'card-rows')
  await mkdir(shots, { recursive: true })
  const app = await electron.launch({ args: ['.'], cwd: repo, env: { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: join(root, 'data') } })
  const errors = []
  let page
  try {
    page = await app.firstWindow()
    page.setDefaultTimeout(20_000)
    page.on('pageerror', (error) => errors.push(String(error.stack || error).slice(0, 600)))
    page.on('console', (message) => { if (message.type() === 'error' && /duplicate key|Vue warn/i.test(message.text())) errors.push(message.text()) })
    await page.waitForLoadState('domcontentloaded')
    await app.evaluate(({ ipcMain }) => {
      const many = (make) => Array.from({ length: 203 }, (_, n) => make(n))
      const stub = (channel, value) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, () => value) }
      const at = 1797000000000
      stub('clone:listProjectSummaries', many((n) => ({ id: `c${n}`, title: `A-${n}`, status: 'completed', runMode: 'auto', createdAt: at - n, updatedAt: at - n, currentStep: '', progressPercent: 100, referenceVideoName: '', referenceVideoPath: '', coverAssetPath: '', previewOutputPath: '', previewReportPath: '', outputDir: '', finalOutputPath: '', selectedModelIdentityName: '', productReferenceImageCount: 0, shotCount: 0, generatedImageCount: 0, generatedVideoCount: 0, lastError: '' })))
      stub('plugin:productImageMaterials:listMaterials', [...many((n) => n), ...many((n) => n + 1000)].map((n) => ({ id: `m${n}`, category: 'general', sourceVideoName: 'v.mp4', sourceVideoPath: '', segmentIndex: 0, frameTimeSec: n, localImagePath: '', qiniuUrl: '', materialOrigin: n < 1000 ? 'original' : 'derived', usageStatus: 'unused', createdAt: at - n })))
      stub('plugin:videoParserDownload:listItems', many((n) => ({ id: `v${n}`, shareUrl: '', videoId: `v${n}`, title: `V-${n}`, author: 'a', localVideoPath: `C:/none/${n}.mp4`, status: 'completed', usedStatus: 'unused', updatedAt: at - n })))
      stub('clone:getModelCredentials', { tikhubApiKey: 'test' })
    })

    const resize = async (width) => {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 1000), width)
      await page.setViewportSize({ width, height: 1000 }).catch(() => undefined)
    }
    const measure = (selector) => page.evaluate((css) => {
      const grid = document.querySelector(css)
      return { columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length, cards: grid.children.length, first: grid.children[0]?.textContent.trim().slice(0, 20) }
    }, selector)
    /** 每一种宽度：第 2 页排满整行，并且还在第 2 页 */
    const check = async (name, selector, base, next) => {
      await page.locator(selector).waitFor({ state: 'visible' })
      await next()
      const start = await measure(selector)
      let uneven = 0
      for (const width of [1920, 1700, 1480, 1366, 1280]) {
        await resize(width)
        let now
        for (let i = 0; i < 30; i += 1) {
          await page.waitForTimeout(120)
          now = await measure(selector)
          if (now.cards === Math.ceil(base / now.columns) * now.columns) break
        }
        assert.equal(now.cards, Math.ceil(base / now.columns) * now.columns, `${name} ${width}: ${JSON.stringify(now)}`)
        assert.match(now.first, new RegExp(String.raw`\D(${now.cards}|${1000 + now.cards})(\D|$)`), `${name} ${width} stays on page 2: ${JSON.stringify(now)}`)
        if (base % now.columns) uneven += 1
        console.log(name, width, JSON.stringify(now))
      }
      // 滚动条出没、列数变化不能让列表自己来回刷
      for (let width = 1500; width > 1440; width -= 6) {
        await resize(width)
        await page.waitForTimeout(150)
        const changes = await page.locator(selector).evaluate((grid) => new Promise((resolve) => {
          let count = 0
          const observer = new MutationObserver((list) => { count += list.length })
          observer.observe(grid, { childList: true })
          setTimeout(() => { observer.disconnect(); resolve(count) }, 350)
        }))
        assert.equal(changes, 0, `${name} ${width}: the list keeps changing by itself`)
      }
      assert.ok(uneven, `${name}: no width where ${base} does not fill the rows (${JSON.stringify(start)})`)
      await page.locator(selector).evaluate((grid) => grid.lastElementChild.scrollIntoView({ block: 'end' }))
      await page.screenshot({ path: join(shots, `${name}.png`), timeout: 8000 }).catch(() => console.log(name, 'screenshot skipped'))
    }
    const go = (hash) => page.evaluate((to) => { window.location.hash = to }, hash)
    const pmNext = () => page.locator('.pm-pager .vg-pg').last().click()

    await resize(1480)
    await go('#/clone')
    await page.locator('[data-view="grid"]').click()
    await check('clone', '.ctl-cards', 10, () => page.locator('.ctl-pagebtn', { hasText: /^2$/ }).click())
    // 换条数回到第 1 页
    await page.locator('.ctl-pagesize > button').click()
    await page.locator('.ctl-menu button').nth(1).click()
    await page.waitForTimeout(300)
    const bigger = await measure('.ctl-cards')
    assert.equal(bigger.cards, Math.ceil(20 / bigger.columns) * bigger.columns)
    assert.equal(await page.locator('.ctl-pagebtn.is-active').innerText(), '1')

    await resize(1480)
    await go('#/plugins/video-parser-download')
    await check('video-download', '.vpd-grid', 24, pmNext)

    await resize(1480)
    await go('#/plugins/product-image-materials')
    await page.locator('.pm-source__opt').nth(1).click()
    await check('materials-videos', '.pm-videos', 12, pmNext)
    await resize(1480)
    await page.locator('[data-tab="library"]').click()
    await check('materials-library', '.pm-gallery', 24, pmNext)

    assert.deepEqual([...new Set(errors)], [])
    console.log('card rows e2e passed:', shots)
  } catch (error) {
    if (page) await page.screenshot({ path: join(shots, 'failure.png') }).catch(() => undefined)
    throw error
  } finally {
    await app.close().catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
