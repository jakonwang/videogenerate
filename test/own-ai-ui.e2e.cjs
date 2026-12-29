/**
 * 设置 · 自己的 AI 账号：开关、额度、改走平台的提示、Claude 安装步骤。
 * 用临时数据目录，账号状态换成假的：不登录、不下载、不花额度。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/own-ai-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-own-ai-ui-'))
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  const errors = []
  let app
  try {
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: join(root, 'data') } })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
    await page.setViewportSize({ width: 1480, height: 1000 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')

    // 先确认内部版真的注册了接口（不是假的）
    const real = await page.evaluate(() => window.api.ownAi.status())
    assert.equal(real.chatgpt.enabled, false, '默认关闭')
    assert.equal(real.claude.enabled, false, '默认关闭')

    await app.evaluate(({ ipcMain, clipboard }) => {
      const hour = 3600_000
      const s = {
        chatgpt: { enabled: false, supported: true, phase: 'idle', percent: 0, loginUrl: '', loggedIn: false, plan: '', primary: null, weekly: null, state: { usable: true }, today: { chat: 0, image: 0 }, error: '' },
        claude: { available: true, enabled: false, installed: false, loggedIn: false, plan: '', model: 'claude-opus-5-5', dailyLimit: 200, state: { usable: true }, today: { chat: 0, image: 0 } },
        recent: [],
      }
      globalThis.__own = s
      globalThis.__clip = clipboard.readText()
      const fake = (name, work) => { ipcMain.removeHandler(name); ipcMain.handle(name, (_event, input) => { work(input); return s }) }
      fake('ownAi:status', () => undefined)
      fake('ownAi:setChatgpt', (on) => { s.chatgpt.phase = on ? 'downloading' : 'idle'; s.chatgpt.percent = 42; if (!on) s.chatgpt.enabled = false })
      fake('ownAi:logoutChatgpt', () => { s.chatgpt.enabled = false; s.chatgpt.loggedIn = false })
      fake('ownAi:setClaude', (patch) => { if (s.claude.loggedIn) Object.assign(s.claude, patch) })
      globalThis.__ready = () => Object.assign(s.chatgpt, { enabled: true, phase: 'idle', loggedIn: true, plan: 'plus', primary: { usedPercent: 9, resetsAt: Date.now() + 3 * hour }, weekly: { usedPercent: 17, resetsAt: Date.now() + 90 * hour }, today: { chat: 12, image: 36 } })
      globalThis.__full = () => {
        s.chatgpt.primary.usedPercent = 100
        s.chatgpt.state = { usable: false, reason: 'quota', until: Date.now() + 3 * hour }
        s.recent = [{ at: Date.now(), capability: 'image', source: 'chatgpt', reason: 'quota', until: Date.now() + 3 * hour }]
        Object.assign(s.claude, { installed: true, loggedIn: true, plan: 'max' })
      }
    })
    const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
    await page.evaluate(() => { window.location.hash = '#/settings?section=own-ai' })
    const chatgpt = page.getByTestId('own-ai-chatgpt')
    const claude = page.getByTestId('own-ai-claude')
    await chatgpt.waitFor({ timeout: 30_000 })
    await page.waitForTimeout(600)
    await shot('1-off')

    const text = await page.getByTestId('settings-own-ai').innerText()
    assert.doesNotMatch(text, /cloud\.ownAi|common\./, '没有漏翻译的文字')

    await chatgpt.getByRole('switch').click()
    await chatgpt.getByText('42%').waitFor()
    assert.doesNotMatch(await chatgpt.innerText(), /common\./)
    await shot('2-downloading')

    // 等登录：可以复制链接到别的浏览器
    await app.evaluate(() => Object.assign(globalThis.__own.chatgpt, { phase: 'login', loginUrl: 'https://auth.openai.com/oauth?x=1' }))
    await chatgpt.locator('.vg-btn--primary').click()
    await page.waitForTimeout(200)
    assert.equal(await app.evaluate(({ clipboard }) => { const text = clipboard.readText(); clipboard.writeText(globalThis.__clip || ''); return text }), 'https://auth.openai.com/oauth?x=1')
    await shot('2b-login')
    await app.evaluate(() => { globalThis.__own.chatgpt.loginUrl = '' })

    await app.evaluate(() => globalThis.__ready())
    await chatgpt.getByText('9%').waitFor()
    assert.equal(await chatgpt.getByRole('switch').getAttribute('aria-checked'), 'true')
    await claude.getByRole('switch').click()
    await page.getByTestId('own-ai-claude-setup').waitFor()
    assert.equal(await claude.getByRole('switch').getAttribute('aria-checked'), 'false', '没装就不会假装打开')
    await shot('3-on-claude-missing')

    // 一键上新：说明先用订阅，图片文案不再提示余额不够
    await app.evaluate(({ ipcMain }) => {
      const fake = (name, value) => { ipcMain.removeHandler(name); ipcMain.handle(name, () => value) }
      fake('fs:pickFiles', ['D:/none/a.png'])
      fake('productLaunch:groupPhotos', { groups: [{ paths: ['D:/none/a.png'], name: 'a', category: 'bracelet', note: '', quality: 'ok' }] })
      fake('cloud:pricing', { ok: true, models: [], defaults: { points: { image: 10, video: 50 } } })
      fake('cloud:credits', { ok: true, balance: 1, unlimited: false })
    })
    await page.evaluate(() => { window.location.hash = '#/launch?pane=new' })
    await page.getByTestId('launch-pick-photos').click()
    const estimate = page.getByTestId('launch-estimate')
    await page.getByTestId('launch-own-first').waitFor()
    assert.match(await estimate.innerText(), /ChatGPT 订阅/)
    assert.doesNotMatch(await estimate.innerText(), /余额可能不够/)
    await shot('6-launch-own-first')
    await page.evaluate(() => { window.location.hash = '#/settings?section=own-ai' })
    await chatgpt.waitFor()

    await app.evaluate(() => globalThis.__full())
    await page.getByTestId('settings-own-ai').locator('.own__recent-head button').click()
    await claude.getByRole('switch').click()
    await claude.locator('select').selectOption('claude-haiku-5-5')
    await claude.locator('input[type=number]').fill('50')
    await claude.locator('input[type=number]').press('Tab')
    await page.waitForTimeout(300)
    const saved = await app.evaluate(() => globalThis.__own.claude)
    assert.equal(saved.model, 'claude-haiku-5-5')
    assert.equal(saved.dailyLimit, 50)
    await shot('4-quota-used-up')

    await page.setViewportSize({ width: 1000, height: 900 })
    const overflow = await page.getByTestId('settings-own-ai').evaluate((el) => el.scrollWidth - el.clientWidth)
    assert.ok(overflow <= 1, '窄窗口不横向溢出')
    await shot('5-narrow')
    assert.deepEqual(errors.filter((item) => !/ERR_|Failed to load resource|net::/.test(item)), [])
    console.log('own-ai settings ui e2e passed', shots)
  } finally {
    await app?.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
  }
}

void main().catch((error) => {
  console.error(error)
  process.exit(1)
})
