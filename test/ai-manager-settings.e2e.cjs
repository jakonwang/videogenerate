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
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: join(__dirname, '..'), env: { ...process.env, VG_LICENSE_MODE: 'off', VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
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
    // 全天守店：默认关，点一下就存，界面跟着变
    const alwaysOn = page.locator('[data-testid="ai-manager-always-on"]')
    await alwaysOn.waitFor({ timeout: 60_000 })
    assert.equal((await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.alwaysOn, false)
    await alwaysOn.click()
    await page.locator('[data-testid="ai-manager-always-on"].is-on').waitFor({ timeout: 10_000 })
    assert.equal((await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.alwaysOn, true)
    await page.screenshot({ path: join(shots, 'always-on.png') })
    // Claude 值班：默认关，点开就存
    const desk = page.locator('[data-testid="ai-manager-claude-desk"]')
    assert.equal((await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.claudeDesk, false)
    await desk.click()
    await page.locator('[data-testid="ai-manager-claude-desk"].is-on').waitFor({ timeout: 10_000 })
    assert.equal((await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.claudeDesk, true)
    // 直接办事：值班打开后才出现，默认关
    const direct = page.locator('[data-testid="ai-manager-claude-direct"]')
    await direct.waitFor({ timeout: 10_000 })
    assert.equal((await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.claudeDirect, false)
    await direct.click()
    await page.locator('[data-testid="ai-manager-claude-direct"].is-on').waitFor({ timeout: 10_000 })
    assert.equal((await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.claudeDirect, true)
    // 各组：默认收起、全关；打开一组只动那一组；总开关一关就全关
    const groupsBox = page.locator('[data-testid="ai-manager-claude-groups"]')
    assert.equal(await groupsBox.getAttribute('open'), null)
    await groupsBox.locator('summary').click()
    await page.locator('[data-testid="ai-manager-claude-group-make"]').click()
    await page.locator('[data-testid="ai-manager-claude-group-make"].is-on').waitFor({ timeout: 10_000 })
    const claudeGroups = async () => (await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.claudeGroups
    assert.deepEqual(Object.entries(await claudeGroups()).filter(([, on]) => on).map(([key]) => key), ['make'])
    assert.ok(!/aiManager\./.test(await groupsBox.innerText()), '有没翻译的文字')
    await groupsBox.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'claude-desk.png') })
    await direct.click()
    await groupsBox.waitFor({ state: 'detached', timeout: 10_000 })
    assert.ok(!Object.values(await claudeGroups()).some(Boolean))
    // 自动发布：默认关，没解锁的点不了；选「我通过的自动发」后提示选账号
    const publish = page.locator('[data-testid="ai-manager-auto-publish"]')
    assert.equal((await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.autoPublish.mode, 'off')
    assert.ok(await publish.locator('[data-testid="ai-manager-auto-publish-checked"]').isDisabled())
    await publish.locator('[data-testid="ai-manager-auto-publish-approved"]').click()
    const perDay = publish.locator('[data-testid="ai-manager-auto-publish-per-day"]')
    await perDay.fill('3'); await perDay.blur()
    for (let i = 0; ; i += 1) {
      const saved = (await page.evaluate(() => window.api.contentHub.aiManagerState())).settings.autoPublish
      if (saved.mode === 'approved' && saved.perDay === 3 && saved.since > 0) break
      assert.ok(i < 40, '自动发布设置没存下'); await page.waitForTimeout(250)
    }
    // 每个号一天最多几条：和账号矩阵同一份设置，改一个不碰别的
    await page.evaluate(async () => {
      await window.api.contentHub.aiManagerSaveSettings({ autoPublish: { accounts: [{ uid: 'uA', name: 'strapstudio.vn' }, { uid: 'uB', name: 'virgihreng7' }] } })
      await window.api.tiktokPublisher.matrixSaveAccounts([{ uid: 'uB', paused: true, minGapMinutes: 180 }])
    })
    await page.reload(); await publish.waitFor({ timeout: 60_000 })
    const limits = publish.locator('[data-testid="ai-manager-auto-publish-limits"]')
    await limits.waitFor({ timeout: 10_000 })
    assert.deepEqual(await limits.locator('input').evaluateAll((items) => items.map((item) => item.value)), ['3', '3'])
    await limits.locator('input').first().fill('5'); await limits.locator('input').first().blur()
    for (let i = 0; ; i += 1) {
      const rules = await page.evaluate(() => window.api.tiktokPublisher.matrixAccounts())
      const [a, b] = ['uA', 'uB'].map((uid) => rules.find((item) => item.uid === uid))
      if (a?.dailyLimit === 5) { assert.deepEqual([b.paused, b.minGapMinutes, b.dailyLimit], [true, 180, 3]); break }
      assert.ok(i < 40, '每个号的上限没存下'); await page.waitForTimeout(250)
    }
    assert.ok(!/aiManager\./.test(await limits.innerText()), '有没翻译的文字')
    await publish.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'auto-publish.png') })
    const card = page.locator('[data-testid="ai-manager-creator-settings"]')
    await card.waitFor({ timeout: 60_000 })
    await card.locator('input[type="number"]').first().fill('18')
    await card.locator('input[type="number"]').first().blur()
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

    // 决策效果：我们发的视频按做法比成绩（只换界面拿到的返回值，不碰数据库）
    const state = await page.evaluate(() => window.api.contentHub.aiManagerState())
    const line = (name, posted, measured, sold, spend, revenue, orders) => ({ line: name, posted, measured, sold, winners: 0, spend, revenue, orders })
    const video = (n, verdict, orders, spend, roi) => ({ videoId: `7700000000000000${n}`, line: 'livephoto', title: 'Bông tai nơ xinh cho nàng', productId: '1', productName: 'A-291', postedAt: Date.now(), spend, revenue: spend * roi, orders, roi, verdict })
    const own = { days: 90, posted: 98, identified: 60, measured: 45, sold: 5, lines: [line('viral', 5, 5, 3, 120000, 600000, 14), line('livephoto', 83, 34, 1, 145924, 469413, 11), line('clone', 10, 6, 1, 9660, 78400, 2)], videos: [video(101, 'winner', 11, 92227, 5.09), video(102, 'early', 2, 9660, 8.12), video(103, 'weak', 0, 41000, 0)] }
    await app.evaluate(({ ipcMain }, next) => { ipcMain.removeHandler('contentHub:aiManagerState'); ipcMain.handle('contentHub:aiManagerState', () => next) }, { ...state, insights: { ...state.insights, ownVideos: own } })
    await page.evaluate(() => { window.location.hash = '#/' })
    await page.waitForTimeout(500)
    await page.evaluate(() => { window.location.hash = '#/ai-manager?tab=outcomes' })
    const ownCard = page.locator('[data-testid="ai-manager-own-videos"]')
    await ownCard.locator('tbody tr').nth(2).waitFor({ timeout: 30_000 })
    assert.equal(await ownCard.locator('li').count(), 3)
    assert.ok(!/aiManager\./.test(await ownCard.innerText()), '有没翻译的文字')
    await page.screenshot({ path: join(shots, 'own-videos.png') })

    // 做过的事：Claude 最近办的
    const works = [{ id: 'o1:0', at: Date.now(), group: 'publish', status: 'done', message: 'A-291 排到明天 19:30 发' }, { id: 'o1:1', at: Date.now(), group: 'creators', status: 'partial', message: '3 位里 2 位发好了，1 位没看到气泡，先到平台看一眼' }]
    await app.evaluate(({ ipcMain }, next) => { ipcMain.removeHandler('contentHub:aiManagerState'); ipcMain.handle('contentHub:aiManagerState', () => next) }, { ...state, claudeWork: works })
    await page.evaluate(() => { window.location.hash = '#/' })
    await page.waitForTimeout(500)
    await page.evaluate(() => { window.location.hash = '#/ai-manager?tab=log' })
    const workCard = page.locator('[data-testid="ai-manager-claude-work"]')
    await workCard.waitFor({ timeout: 30_000 })
    assert.match(await workCard.innerText(), /A-291[\s\S]*2 位/)
    assert.ok(!/aiManager\./.test(await workCard.innerText()), '有没翻译的文字')
    await page.screenshot({ path: join(shots, 'claude-work.png') })

    // 待批准：请停更的出单达人再拍，私信看得到、能改、能去掉某人，同意时带上改过的字
    const mail = (id, handle) => ({ id, handle, them: '近 30 天视频带来 711 单、30.1M VND；16 天没发新视频', reply: `Chào ${handle}! Bạn có muốn quay thêm video không?`, replyZh: `你好 ${handle}！想不想再拍一条？`, at: Date.now() - 16 * 86400000 })
    const proposal = { id: 'cb1', runId: 'r', key: 'creators:comeback:s:1', tool: 'creator_nudge', area: 'creators', title: '请 2 位停更的出单达人再拍', reason: '她们的视频还在出单，但 14 天以上没发新视频', waitReason: 'needs_approval', undoable: false, status: 'pending', createdAt: Date.now(), expiresAt: Date.now() + 8.64e7, claude: { verdict: 'hold', why: '其中一位昨天刚在别的店发了新视频，等两天再问' }, people: [{ id: '11', handle: 'a.b' }, { id: '22', handle: 'c.d' }], chats: [mail('11', 'a.b'), mail('22', 'c.d')], evidence: { metrics: [{ label: '近 30 天成交', value: '54M VND', tone: 'good' }, { label: '最久没发', value: '26 天', tone: 'bad' }], confidence: 3, cost: '2 条私信' } }
    await app.evaluate(({ ipcMain }, next) => {
      ipcMain.removeHandler('contentHub:aiManagerState'); ipcMain.handle('contentHub:aiManagerState', () => next)
      ipcMain.removeHandler('contentHub:aiManagerApprove'); ipcMain.handle('contentHub:aiManagerApprove', (_event, ...args) => { globalThis.__approved = args; return next })
    }, { ...state, pending: [proposal] })
    await page.evaluate(() => { window.location.hash = '#/' })
    await page.waitForTimeout(500)
    await page.evaluate(() => { window.location.hash = '#/ai-manager?tab=approvals' })
    const letters = page.locator('[data-testid="ai-manager-chat"]')
    await letters.nth(1).waitFor({ timeout: 30_000 })
    // 只有一条而且 Claude 说先别做：「全部同意」点不了，但这条自己的「同意」照样能点
    assert.ok(await page.locator('[data-testid="ai-manager-approvals-all"]').isDisabled())
    assert.match(await page.locator('[data-testid="ai-manager-held-note"]').innerText(), /1/)
    await letters.nth(0).locator('textarea').fill('Xin chào đã sửa')
    await letters.nth(1).locator('.aim-row__list').click()
    await page.screenshot({ path: join(shots, 'comeback.png') })
    await page.locator('[data-testid="ai-manager-approve-creator_nudge"]').click()
    let approved
    for (let i = 0; i < 40 && !approved; i += 1) { approved = await app.evaluate(() => globalThis.__approved); await page.waitForTimeout(100) }
    assert.deepEqual(approved, ['cb1', { exclude: ['22'], texts: { 11: 'Xin chào đã sửa' } }])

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
