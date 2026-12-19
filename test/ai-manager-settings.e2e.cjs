/**
 * AI 店长 · 设置 · 达人：每改一项都真的存下来并提示「已保存」（以前会报 An object could not be cloned，却看不到报错）；
 * 顺带看一眼标题字幕页的 TikTok 字体预览。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/ai-manager-settings.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-manager-settings-'))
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
    const settled = async (name, check) => {
      for (let i = 0; i < 60; i += 1) {
        const creators = (await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.creators
        if (check(creators)) return console.log('ok', name)
        await page.waitForTimeout(250)
      }
      throw new Error(`没有保存：${name}`)
    }
    await page.evaluate(() => {
      localStorage.setItem('creatorHub.marketTemplates', JSON.stringify([{ name: '小达人', form: { keyword: 'bông tai', followers: [1000, 5000] } }]))
      localStorage.setItem('bsx.settings.v1', JSON.stringify({ preset: 'tiktok-native', titleText: 'Xinh cỡ này mà\nchưa đến 4 chụt ✨', captionStyle: { fontName: 'Noto Sans SC', fontSize: 52, fontWeight: 600, strokeWidth: 0, shadowBlur: 10, offsetYRatio: 0.3 } }))
      window.location.hash = '#/ai-manager?tab=settings'
    })
    const card = page.locator('[data-testid="ai-manager-creator-settings"]')
    await card.waitFor({ timeout: 60_000 })
    await card.locator('input[type="number"]').fill('18')
    await card.locator('input[type="number"]').blur()
    await page.locator('[data-testid="ai-manager-saved"].vg-toast--success').waitFor({ timeout: 10_000 })
    await card.locator('textarea').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'saved.png') })
    await settled('佣金', (c) => c.commission === 18)
    await card.locator('textarea').fill('Xin chào')
    await card.locator('textarea').blur()
    await settled('话术', (c) => c.message === 'Xin chào')
    const template = page.locator('[data-testid="ai-manager-creator-template"]')
    await template.selectOption('小达人')
    await settled('模板', (c) => c.template?.query?.keyword === 'bông tai')
    await card.locator('.aim-set__row .vg-switch').last().click()
    await settled('日报，且别的没丢', (c) => c.feishuDaily && c.template?.name === '小达人' && c.commission === 18 && c.message === 'Xin chào')
    await template.selectOption('')
    await settled('不选模板', (c) => !c.template)

    await page.evaluate(() => { window.location.hash = '#/plugins/video-batch-subtitle' })
    await page.waitForFunction(() => [...document.fonts].some((face) => /TikTok Sans/.test(face.family) && face.status === 'loaded'), null, { timeout: 60_000 })
    await page.waitForTimeout(1500)
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('bsx.settings.v1')).captionStyle)
    assert.equal(saved.offsetYRatio, 0.3, '摆好的位置保留')
    await page.screenshot({ path: join(shots, 'subtitle.png') })
    assert.deepEqual(errors, [])
    console.log('ai-manager settings e2e passed', shots)
  } finally {
    await app?.close().catch(() => undefined)
    if (process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
