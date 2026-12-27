/**
 * 换电脑：设置页的打包 / 恢复，和搬家小窗口的每一屏。
 * moving:* 和登录接口全是假的：不拷文件、不重启、不连云端；数据放临时目录。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/moving-ui.e2e.cjs [screenshotDir]
 * 不想动 out/：electron-vite build --outDir tmp/x，再设 VG_TEST_OUT=tmp/x
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { _electron: electron } = require('playwright')

const GB = 1024 ** 3
const DEST = 'E:\\KLIPMILL搬家-2026-12-24'
const PASSWORD = 'test-pass-only'

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-moving-ui-'))
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'moving-ui')
  await mkdir(shots, { recursive: true })
  const errors = []
  const logs = []
  const out = resolve(repo, process.env.VG_TEST_OUT || 'out')
  const app = await electron.launch({ args: [process.env.VG_TEST_OUT ? join(out, 'main', 'bootstrap.js') : repo], cwd: root, env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: join(root, 'data') } })
  try {
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    await app.evaluate(({ ipcMain }, { GB, DEST }) => {
      const stub = (channel, fn) => { ipcMain.removeHandler(channel); ipcMain.handle(channel, fn) }
      const s = (globalThis.__moving = { calls: [], prefs: [], roomy: true, view: { screen: 'checking', loggedIn: true }, login: null, results: {} })
      const manifest = { version: 1, lineage: 'l', appVersion: '5.0.282', platform: 'win32', fromName: '办公室旧电脑', dataDir: 'D:\\data', createdAt: new Date(2026, 11, 24, 10, 30).getTime(), files: 18234, bytes: 86.4 * GB }
      const info = (target) => ({ source: DEST, manifest, target, freeBytes: s.roomy ? 300 * GB : 50 * GB, enough: s.roomy, missingBytes: s.roomy ? 0 : 38.4 * GB, hasData: true })
      const replies = {
        pickPackDest: () => (s.cancelled ? null : { ok: true, plan: { bytes: 86.4 * GB, files: 18234, freeBytes: s.roomy ? 512 * GB : 60 * GB, enough: s.roomy, missingBytes: s.roomy ? 0 : 28.4 * GB, dest: DEST } }),
        startPack: () => ({ ok: true }),
        pickPackage: () => ({ ok: true, info: info('C:\\Users\\shop\\KLIPMILL') }),
        pickTarget: () => ({ ok: true, info: info('F:\\KLIPMILL数据') }),
        startRestore: () => ({ ok: false, error: '有视频正在发布，等它发完再恢复' }),
        getView: () => s.view,
        quit: () => undefined,
        sendUiPrefs: (input) => { s.prefs.push(input) },
      }
      for (const name of ['pickPackDest', 'startPack', 'pickPackage', 'pickTarget', 'startRestore', 'getView', 'retryJob', 'cancelJob', 'takeOver', 'cancelTakeOver', 'openAnyway', 'openFolder', 'quit', 'sendUiPrefs']) {
        stub(`moving:${name}`, async (_event, input) => { s.calls.push([name, input]); return s.results[name] ?? (replies[name] ? replies[name](input) : { ok: true }) })
      }
      stub('cloud:login', async (_event, input) => { s.calls.push(['login', input.account]); return s.login })
      stub('cloud:unbindDevice', async (_event, id) => { s.calls.push(['unbind', id]); return { ok: true, devices: [], activation: { ok: true }, status: { licensed: true, loggedIn: true, reason: 'ok' } } })
      stub('window:minimize', async () => { s.calls.push(['minimize']); return { ok: true } })
    }, { GB, DEST })
    const set = (patch) => app.evaluate((_electron, value) => { Object.assign(globalThis.__moving, value) }, patch)
    const calls = async (name) => (await app.evaluate(() => globalThis.__moving.calls)).filter((call) => call[0] === name)

    /* ---------- 设置 → 换电脑 ---------- */
    page.setDefaultTimeout(15_000)
    await page.waitForLoadState('domcontentloaded')
    await page.evaluate(() => { window.location.hash = '#/settings' })
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.locator('[data-settings-section="moving"]').click()
    await page.getByTestId('moving-panel').waitFor()
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, 'settings-panel.png') })
    assert.equal(await page.locator('[data-testid="moving-panel"] .vg-btn--primary').count(), 1)
    // 两个页面的样式一旦被拆成共用的一份，会抢先载入，主界面的按钮和弹窗就没了边距
    assert.equal(await page.locator('head link[rel="stylesheet"][href*="km-components"]').count(), 0)
    assert.equal(await page.locator('[data-testid="moving-pack"] button').evaluate((el) => getComputedStyle(el).paddingLeft), '14px')

    const dialog = page.getByTestId('moving-dialog')
    const start = page.getByTestId('moving-start')
    const packButton = page.locator('[data-testid="moving-pack"] button')
    const shotDialog = async (name) => { await page.waitForTimeout(200); await page.screenshot({ path: join(shots, `${name}.png`) }) }
    // 没选文件夹：什么都不发生
    await set({ cancelled: true })
    await packButton.click()
    await page.waitForTimeout(200)
    assert.equal(await dialog.count(), 0)
    await set({ cancelled: false, roomy: false })
    await packButton.click()
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /空间不够，还差约 28\.4 GB/)
    assert.equal(await start.isDisabled(), true)
    await shotDialog('pack-not-enough')
    await set({ roomy: true })
    await dialog.getByText('换个文件夹').click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="moving-start"]').disabled)
    for (const text of ['86.4 GB', '18,234 个文件', '512.0 GB', DEST, '这台停手', '重启', '重新登录', '收好']) assert.ok((await dialog.innerText()).includes(text), text)
    await shotDialog('pack-confirm')
    await start.click()
    await page.getByText('正在重启…').waitFor()
    assert.deepEqual((await calls('startPack'))[0][1], { dest: DEST })
    await page.reload()
    await page.locator('[data-settings-section="moving"]').click()
    await page.locator('[data-testid="moving-restore"] button').click()
    await dialog.waitFor()
    for (const text of ['办公室旧电脑', '2026', '86.4 GB', 'C:\\Users\\shop\\KLIPMILL', '不会删', '飞书']) assert.ok((await dialog.innerText()).includes(text), text)
    await shotDialog('restore-confirm')
    await dialog.getByText('换个位置').click()
    await dialog.getByText('F:\\KLIPMILL数据').waitFor()
    assert.deepEqual((await calls('pickTarget'))[0][1], { source: DEST })
    await start.click()
    await dialog.getByText('有视频正在发布，等它发完再恢复').waitFor()
    assert.deepEqual((await calls('startRestore'))[0][1], { source: DEST, target: 'F:\\KLIPMILL数据' })
    await shotDialog('restore-refused')
    await page.keyboard.press('Escape')
    assert.equal(await dialog.count(), 0)
    // 换成英文：没有漏出文案编号
    await page.evaluate(() => { localStorage.setItem('videogenerate-app-settings', JSON.stringify({ locale: 'en-US' })) })
    await page.reload()
    await page.locator('[data-settings-section="moving"]').click()
    await page.locator('[data-testid="moving-restore"] button').click()
    await dialog.waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /settings\.moving|settings\.sections/)
    await shotDialog('restore-confirm-en')

    /* ---------- 搬家小窗口 ---------- */
    const opened = app.waitForEvent('window')
    await app.evaluate(({ BrowserWindow }, { preload, html }) => {
      const win = new BrowserWindow({ width: 560, height: 460, resizable: false, frame: false, webPreferences: { preload, contextIsolation: true, nodeIntegration: false } })
      globalThis.__movingWindow = win
      void win.loadFile(html)
    }, { preload: join(out, 'preload', 'index.js'), html: join(out, 'renderer', 'moving.html') })
    const small = await opened
    small.setDefaultTimeout(15_000)
    small.on('pageerror', (error) => errors.push(String(error)))
    small.on('console', (message) => logs.push(message.text()))
    await small.locator('.mv[data-screen]').waitFor()
    const send = (channel, value) => app.evaluate((_electron, input) => { globalThis.__movingWindow.webContents.send(input.channel, input.value) }, { channel, value })
    const overflow = []
    const shoot = async (name) => {
      await small.waitForTimeout(250)
      await small.screenshot({ path: join(shots, `window-${name}.png`) })
      overflow.push(...await small.evaluate((label) => {
        const bad = []
        for (const el of document.querySelectorAll('.mv__main, .mv__foot, .mv-bar, .mv-window')) {
          if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) bad.push(`${label} ${el.className} 放不下`)
        }
        if (document.querySelectorAll('.vg-btn--primary').length > 1) bad.push(`${label} 主按钮多于一个`)
        return bad
      }, name))
    }
    const screen = async (name, view, text) => {
      await send('moving:view', view)
      await small.getByText(text, { exact: false }).first().waitFor()
      await shoot(name)
    }
    const button = (text) => small.locator('button', { hasText: text })
    const progress = (phase, part) => ({ phase, doneFiles: Math.round(18234 * part), totalFiles: 18234, doneBytes: 86.4 * GB * part, totalBytes: 86.4 * GB })

    await screen('checking', { screen: 'checking', loggedIn: true, message: '连不上云端，确认不了另一台有没有接手' }, '连不上云端')
    await button('那台没开，照常打开').click()
    await screen('checking-logged-out', { screen: 'checking', loggedIn: false }, '登录账号后才能确认')

    await screen('packing-scan', { screen: 'packing', dest: DEST, progress: null }, '正在清点文件')
    await send('moving:view', { screen: 'packing', dest: DEST, progress: progress('copy', 0.3) })
    await small.getByText('30%').waitFor()
    assert.equal(await small.getByText('还要').count(), 0, '数据不够先不猜时间')
    await small.waitForTimeout(8_500)
    await screen('packing-copy', { screen: 'packing', dest: DEST, progress: progress('copy', 0.31) }, '大约')
    assert.match(await small.locator('.mv__numbers').innerText(), /大约 \d+ 分钟/)
    await button('取消').click()
    await shoot('packing-cancel')
    await button('继续打包').click()
    assert.equal((await calls('cancelJob')).length, 0)
    await button('取消').click()
    await button('确定取消').click()
    assert.equal((await calls('cancelJob')).length, 1)
    await screen('restoring', { screen: 'restoring', source: DEST, progress: progress('copy', 0.62) }, '62%')
    await screen('restoring-rewrite', { screen: 'restoring', source: DEST, progress: progress('rewrite', 1) }, '整理文件位置')
    await screen('job-failed', { screen: 'job-failed', kind: 'pack', message: '移动硬盘写不进去了，检查有没有插好' }, '打包没做完')
    await button('重试').click()
    assert.equal((await calls('retryJob')).length, 1)

    const packed = { screen: 'standby', reason: 'packed', packedTo: DEST, loggedIn: true, account: 'shop@example.com' }
    await screen('standby-packed', packed, '已打包好，这台先停手')
    await set({ results: { openFolder: { ok: false, error: '找不到这个文件夹，移动硬盘是不是拔掉了' } } })
    await button('打开文件夹').click()
    await small.getByText('移动硬盘是不是拔掉了').waitFor()
    assert.deepEqual((await calls('openFolder'))[0][1], { which: 'package' })
    await shoot('standby-packed-error')
    await set({ results: {} })
    await button('不搬了，这台继续用').click()
    await small.waitForTimeout(100)
    assert.equal((await calls('takeOver')).length, 1)

    const restored = { screen: 'standby', reason: 'restored', keptOld: 'C:\\Users\\shop\\KLIPMILL\\data-旧-2026-12-24', loggedIn: false }
    await send('moving:view', { screen: 'checking', loggedIn: false })
    await screen('standby-restored', restored, '数据搬好了')
    // 没登录：先登录再接手；填到一半主进程又推了同一屏，不能清掉
    await button('让这台接手').click()
    const account = small.locator('#moving-account')
    const password = small.locator('#moving-password')
    await account.fill('shop@example.com')
    await password.fill(PASSWORD)
    await send('moving:view', restored)
    await small.waitForTimeout(200)
    assert.equal(await password.inputValue(), PASSWORD)
    await shoot('login')
    const tryLogin = async (login) => { await set({ login }); await password.fill(PASSWORD); await button('登录并接手').click() }
    await tryLogin({ ok: false, error: '账号或密码不对', code: 'INVALID_CREDENTIALS' })
    await small.getByText('账号或密码不对').waitFor()
    await shoot('login-error')
    await tryLogin({ ok: false, error: '无法连接云端服务：fetch failed', code: 'NETWORK' })
    await small.getByText('连不上网').waitFor()
    await tryLogin({ ok: true, status: { licensed: false, loggedIn: true, reason: 'no_entitlement' }, activation: { ok: false, reason: 'no_entitlement', message: 'x' } })
    await small.getByText('还没有有效会员').waitFor()
    await tryLogin({ ok: true, status: { licensed: false, loggedIn: true, reason: 'device_limit' }, activation: { ok: false, reason: 'device_limit', message: 'x', devices: [{ id: 'd1', name: '办公室旧电脑', platform: 'win32', lastSeenAt: 1_800_000_000_000 }] } })
    await small.getByTestId('moving-devices').waitFor()
    await shoot('login-device-limit')
    const takes = (await calls('takeOver')).length
    await button('解绑').click()
    assert.equal((await calls('unbind')).length, 0)
    await button('确定解绑').click()
    await small.locator('.mv[data-screen="standby"]').waitFor()
    await small.waitForTimeout(100)
    assert.equal((await calls('unbind')).length, 1)
    assert.equal((await calls('takeOver')).length, takes + 1, '登录好自动接着接手')

    await screen('standby-taken', { screen: 'standby', reason: 'taken', holderName: '家里新电脑', loggedIn: true }, '「家里新电脑」已经接手，这台停着')
    // 登录的是成员：接不了手，说清楚；换成店主的账号登录就能接着办
    await set({ results: { takeOver: { ok: false, error: '这个操作没有对成员开放，请找店主' } }, login: { ok: true, status: { licensed: true, loggedIn: true, reason: 'ok' }, activation: { ok: true } } })
    await button('换回这台').click()
    await small.getByText('没有对成员开放').waitFor()
    await shoot('standby-member')
    await small.getByTestId('moving-switch').click()
    assert.equal(await account.inputValue(), '', '换账号不带出原来的账号')
    await account.fill('owner@example.com')
    await password.fill(PASSWORD)
    await shoot('login-switch')
    const before = (await calls('takeOver')).length
    await button('登录').click()
    await small.locator('.mv[data-screen="standby"]').waitFor()
    assert.equal((await calls('login')).at(-1)[1], 'owner@example.com')
    assert.equal(await small.getByText('没有对成员开放').count(), 0)
    assert.equal((await calls('takeOver')).length, before, '换了账号不自动接手，自己点')
    await set({ results: {} })
    await screen('taking', { screen: 'taking', holderName: '办公室旧电脑', waitedMs: 12_000, canForce: false }, '等「办公室旧电脑」停下…')
    assert.equal(await button('继续接手').count(), 0)
    await screen('taking-force', { screen: 'taking', holderName: '办公室旧电脑', waitedMs: 95_000, canForce: true }, '它没回应')
    await button('确认那台已经关了，继续接手').click()
    await small.waitForTimeout(100)
    assert.deepEqual((await calls('takeOver')).at(-1)[1], { force: true })
    await button('取消').click()
    await small.waitForTimeout(100)
    assert.equal((await calls('cancelTakeOver')).length, 1)

    /* ---------- 界面偏好：写回去、读出来，密钥不带 ---------- */
    await send('moving:uiPrefs', { id: 1, write: { 'videogenerate-app-settings': JSON.stringify({ locale: 'zh-CN', theme: 'light-blue', apiKey: 'x', nested: { accessToken: 'x', keep: 1 } }), 'videogenerate.access.key': 'x', 'my.token': 'x', 'list.view': 'grid' } })
    await small.waitForFunction(() => document.documentElement.dataset.appAccent === 'blue')
    await screen('light-theme', restored, '数据搬好了')
    await send('moving:uiPrefs', { id: 2 })
    await small.waitForTimeout(300)
    const answers = await app.evaluate(() => globalThis.__moving.prefs)
    assert.deepEqual(answers.map((item) => item.id), [1, 2])
    const prefs = answers[1].prefs
    assert.equal(prefs['list.view'], 'grid')
    assert.deepEqual(JSON.parse(prefs['videogenerate-app-settings']), { locale: 'zh-CN', theme: 'light-blue', nested: { keep: 1 } })
    assert.deepEqual(Object.keys(prefs).filter((key) => /token|access/i.test(key)), [])

    await small.getByTitle('最小化').click()
    await small.getByTitle('退出').click()
    await small.waitForTimeout(100)
    assert.equal((await calls('minimize')).length, 1)
    assert.equal((await calls('quit')).length, 1)

    assert.ok(!logs.join('\n').includes(PASSWORD), '密码不能打印出来')
    assert.deepEqual(errors, [])
    assert.deepEqual(overflow, [])
    console.log(`moving-ui e2e passed; screenshots in ${shots}`)
  } finally {
    await app.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
