/**
 * Claude 值班的界面：审核收件箱里「Claude 看过」的意见（没问题 / 有问题 / 需要你看一眼）、今日简报「Claude 排的」、
 * 待批准和总览卡片里的意见标签、「全部同意」只数真正会批的（先别做的要单独点）。
 * 深色、浅色各截一遍，再用越南语看长文字会不会溢出或把按钮挤歪。
 * 全部用临时数据目录 + 替换掉的 IPC 返回值，不碰用户的数据和账号。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/claude-desk-ui.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const NOW = Date.now()
const WHY_BAD = '第 3 秒耳环突然变成两只，形状也和商品图不一样；手指挡住了一半，建议重做这条'
const WHY_LOOK = '看不清耳环背面有没有变，拿不准，你看一眼再定'
const WHY_HOLD = '其中一位昨天刚在别的店发了新视频，等两天再问'
const WHY_VI = 'Một trong hai nhà sáng tạo vừa đăng video mới cho cửa hàng khác hôm qua, nên đợi thêm hai ngày rồi hãy hỏi để họ không thấy bị làm phiền'

const review = (n, claude) => ({ ref: `clone:t${n}`, line: 'clone', title: `小熊耳环 A-29${n} 上耳特写`, productId: 'p1', productName: 'A-291 小熊耳环', mediaPath: '', previewPath: '', route: '/production-tasks', updatedAt: NOW - n * 3600_000, review: { decision: 'pending', ...(claude ? { claude } : {}) } })
const proposal = (id, tool, area, title, reason, claude, extra) => ({ id, runId: 'r', key: `${tool}:${id}`, tool, area, title, reason, waitReason: 'needs_approval', undoable: true, status: 'pending', createdAt: NOW, expiresAt: NOW + 8.64e7, ...(claude ? { claude } : {}), evidence: { metrics: [{ label: 'ROI', value: '1.1', tone: 'bad' }], confidence: 3 }, ...extra })
const pendingWith = (why) => [
  proposal('c1', 'ads_stop_loss', 'ads', '降低日预算「A-291」', '近 3 天平均 ROI 1.1，低于保本 1.6', { verdict: 'do', why }, { change: { label: '日预算', from: '80', to: '68' } }),
  proposal('c2', 'variants', 'content', '给「A-291」补几条投放素材', '近 3 天在投素材只有 1 条', { verdict: 'hold', why }, { waitReason: 'over_limit' }),
  proposal('c3', 'publish_drafts', 'publish', '把 5 条成片送进「视频发布」', '已经审核通过但还没发布'),
]

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'vg-claude-desk-ui-'))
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
    const picture = join(root, 'frame.png')
    await page.screenshot({ path: picture })
    const items = [review(1, { ok: false, why: WHY_BAD, at: NOW }), review(2, { ok: true, why: '款式、大小都和商品图一致', at: NOW }), review(3), review(4, { ok: false, look: true, why: WHY_LOOK, at: NOW })].map((item) => ({ ...item, mediaPath: picture, previewPath: picture }))
    const run = { id: 'r', day: '2026-12-23', trigger: 'daily', startedAt: NOW - 60_000, finishedAt: NOW, status: 'done', usedAi: true, counts: { done: 1, pending: 3, blocked: 0 }, brief: { by: 'claude', summary: 'A-291 连续 3 天亏钱，先降预算；爆款拍法有 14 单，今天照它再出两条。', highlights: [{ tag: 'loss', text: 'A-291 近 3 天 ROI 1.1' }, { tag: 'winner', text: '爆款拍法 14 单' }] } }
    const feed = async (why, by, pending = pendingWith(why)) => app.evaluate(({ ipcMain }, next) => {
      const put = (name, value) => { ipcMain.removeHandler(name); ipcMain.handle(name, () => value) }
      put('contentHub:aiManagerState', next.state)
      put('contentHub:listReviews', next.items)
      ipcMain.removeHandler('contentHub:aiManagerApproveAll'); ipcMain.handle('contentHub:aiManagerApproveAll', () => { globalThis.__allCalls = (globalThis.__allCalls || 0) + 1; return { ok: 0, failed: 0 } })
      put('contentHub:reviewCounts', { pending: next.items.length, approved: 0, redo: 0, discarded: 0 })
    }, { items, state: { ...base, pending, latestRun: { ...run, brief: { ...run.brief, by } } } })

    /** 换主题 / 语言：写进本机设置再刷新，和用户在设置里改是同一份 */
    const look = async (theme, locale) => {
      await page.evaluate((next) => {
        const key = 'videogenerate-app-settings'
        localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) || '{}'), ...next }))
      }, { theme, locale })
      await page.reload()
      await page.waitForFunction((want) => document.documentElement.dataset.appTheme === want, theme, { timeout: 60_000 })
    }
    const open = async (hash, testid) => {
      await page.evaluate(() => { window.location.hash = '#/settings' })
      await page.waitForTimeout(400)
      await page.evaluate((next) => { window.location.hash = next }, hash)
      await page.locator(`[data-testid="${testid}"]`).first().waitFor({ timeout: 60_000 })
      await page.waitForTimeout(500)
    }
    /** 文字不能超出自己的格子，也不能露出没翻译的 key */
    const fits = async (locator) => {
      assert.ok(!/aiManager\.|ai\.inbox\./.test(await locator.innerText()), '有没翻译的文字')
      const over = await locator.evaluate((node) => Math.max(node.scrollWidth - node.clientWidth, ...[...node.children].map((child) => child.getBoundingClientRect().right - node.getBoundingClientRect().right)))
      assert.ok(over <= 1, `文字溢出 ${over}px`)
    }
    /** 标签底色要真的是状态色：旧的浅色主题样式会把 .warning 盖成灰的 */
    const tint = async (locator, tone) => {
      const [got, want] = await locator.evaluate((node, name) => {
        const probe = document.createElement('i')
        probe.style.background = `var(--km-${name}-bg)`
        node.append(probe)
        const pair = [getComputedStyle(node).backgroundColor, getComputedStyle(probe).backgroundColor]
        probe.remove()
        return pair
      }, tone)
      assert.equal(got, want, `标签底色不是 ${tone}`)
    }
    /** 「全部同意」：数量、能不能点、旁边那句「先别做的 N 条要单独点」 */
    const approveAllShows = async (testid, count, held) => {
      const button = page.locator(`[data-testid="${testid}"]`)
      assert.equal((await button.innerText()).match(/\d+/)?.[0], String(count), await button.innerText())
      assert.equal(await button.isDisabled(), count === 0)
      const hint = page.locator('[data-testid="ai-manager-held-note"]')
      assert.equal(await hint.count(), held ? 1 : 0)
      if (!held) return
      assert.equal((await hint.innerText()).match(/\d+/)?.[0], String(held))
      await fits(hint)
    }
    /** 每行的按钮都在行内、右边对齐、没有换行 */
    const buttonsLineUp = async () => {
      const rows = await page.locator('.aim-row').evaluateAll((nodes) => nodes.map((row) => {
        const box = row.getBoundingClientRect()
        const what = row.querySelector('.aim-row__what').getBoundingClientRect()
        const ev = row.querySelector('.aim-row__ev').getBoundingClientRect()
        const buttons = [...row.querySelectorAll('.aim-row__btns .vg-btn')].map((node) => node.getBoundingClientRect())
        return { inside: buttons.every((b) => b.right <= box.right && b.left >= ev.right - 1), oneLine: new Set(buttons.map((b) => Math.round(b.top))).size === 1, right: Math.round(buttons.at(-1).right), clear: what.right <= ev.left }
      }))
      assert.equal(rows.length, 3)
      assert.ok(rows.every((row) => row.inside && row.oneLine && row.clear && row.right === rows[0].right), `按钮挤歪：${JSON.stringify(rows)}`)
    }

    const approvals = async (name) => {
      await open('#/ai-manager?tab=approvals', 'ai-manager-claude-note')
      const notes = page.locator('[data-testid="ai-manager-claude-note"]')
      assert.equal(await notes.count(), 2, '没有意见的那条不显示')
      for (const i of [0, 1]) await fits(notes.nth(i))
      assert.equal(await page.locator('.aim-row__claude .vg-pill--amber').count(), 1)
      assert.equal(await page.locator('.aim-row__claude .vg-pill--violet').count(), 1)
      await tint(page.locator('.aim-row__claude .vg-pill--amber'), 'warning')
      await approveAllShows('ai-manager-approvals-all', 2, 1)
      await buttonsLineUp()
      await page.screenshot({ path: join(shots, `approvals-${name}.png`) })
      console.log('ok 待批准', name)
    }
    const inbox = async (name) => {
      await open('#/inbox', 'review-claude')
      const note = page.locator('[data-testid="review-claude"]')
      assert.ok((await note.innerText()).includes(WHY_BAD))
      assert.equal(await note.locator('.vg-pill--red').count(), 1, '有问题用红色')
      await tint(note.locator('.vg-pill--red'), 'danger')
      await fits(note)
      const badText = (await note.locator('.vg-pill').innerText()).trim()
      await page.screenshot({ path: join(shots, `inbox-bad-${name}.png`) })
      await page.locator('.inbox__open').nth(1).click()
      await note.locator('.vg-pill--green').waitFor({ timeout: 5000 })
      await fits(note)
      await page.screenshot({ path: join(shots, `inbox-ok-${name}.png`) })
      await page.locator('.inbox__open').nth(3).click()
      await note.locator('.vg-pill--amber').waitFor({ timeout: 5000 })
      assert.ok((await note.innerText()).includes(WHY_LOOK))
      assert.notEqual((await note.locator('.vg-pill').innerText()).trim(), badText, '「需要你看一眼」和「有问题」要分得开')
      await tint(note.locator('.vg-pill--amber'), 'warning')
      await fits(note)
      await page.screenshot({ path: join(shots, `inbox-look-${name}.png`) })
      await page.locator('.inbox__open').nth(2).click()
      await page.waitForTimeout(200)
      assert.equal(await note.count(), 0, 'Claude 没看过的不显示')
      console.log('ok 审核收件箱', name)
    }
    /** 总览「等你批准」：意见在按钮左边、不压住按钮，最多两行，悬停看全文 */
    const overview = async (name, why) => {
      const cards = page.locator('.aim__waiting .aim-prop')
      assert.equal(await cards.count(), 3)
      const notes = cards.locator('[data-testid="ai-manager-claude-note"]')
      assert.equal(await notes.count(), 2, '没有意见的那条不显示')
      for (const i of [0, 1]) {
        assert.equal(await notes.nth(i).getAttribute('title'), why)
        const box = await notes.nth(i).evaluate((node) => {
          const pill = node.querySelector('.vg-pill').getBoundingClientRect()
          const text = document.createRange(); text.selectNodeContents(node.lastChild)
          const own = node.getBoundingClientRect()
          return { lines: Math.round(own.height / parseFloat(getComputedStyle(node).lineHeight)), pillWidth: pill.width, sameLine: text.getClientRects()[0].top < pill.bottom, beside: own.right <= node.closest('.aim-prop').querySelector('.aim-prop__ft').getBoundingClientRect().left, wide: node.scrollWidth - node.clientWidth }
        })
        assert.ok(box.lines <= 2 && box.pillWidth < 200 && box.sameLine && box.beside && box.wide <= 1, JSON.stringify(box))
        assert.ok(!/aiManager\./.test(await notes.nth(i).innerText()))
      }
      await tint(notes.locator('.vg-pill--violet'), 'ai')
      await tint(notes.locator('.vg-pill--amber'), 'warning')
      await approveAllShows('ai-manager-overview-all', 2, 1)
      await page.locator('.aim__waiting').scrollIntoViewIfNeeded()
      await page.locator('.aim__waiting').screenshot({ path: join(shots, `overview-waiting-${name}.png`) })
      console.log('ok 总览等你批准', name)
    }
    const brief = async (name, label) => {
      await open('#/ai-manager', 'ai-manager-brief')
      const head = page.locator('[data-testid="ai-manager-brief"] .aim-card__right')
      assert.ok((await head.innerText()).includes(label), await head.innerText())
      await fits(page.locator('[data-testid="ai-manager-brief"] .aim-card__hd'))
      await page.screenshot({ path: join(shots, `brief-${name}.png`) })
      console.log('ok 今日简报', name)
    }

    const LONG = `${WHY_HOLD}；${WHY_BAD}；${WHY_LOOK}；${WHY_HOLD}`
    await feed(LONG, 'claude')
    for (const [theme, name] of [['dark-teal', 'dark'], ['light-teal', 'light']]) {
      await look(theme, 'zh-CN')
      await brief(name, 'Claude 排的')
      await overview(name, LONG)
      await approvals(name)
      await inbox(name)
      await open('#/ai-manager?tab=settings', 'ai-manager-claude-desk')
      await page.screenshot({ path: join(shots, `settings-${name}.png`) })
    }
    await feed(WHY_VI, 'claude')
    await look('dark-teal', 'vi-VN')
    await approvals('vi')
    await brief('vi', 'Claude sắp xếp')
    await overview('vi', WHY_VI)
    await inbox('vi')
    await open('#/ai-manager?tab=settings', 'ai-manager-claude-desk')
    await page.screenshot({ path: join(shots, 'settings-vi.png') })

    // 不是 Claude 排的，就不能写成 Claude
    await feed(WHY_HOLD)
    await look('dark-teal', 'zh-CN')
    await open('#/ai-manager', 'ai-manager-brief')
    await page.waitForFunction(() => /AI/.test(document.querySelector('[data-testid="ai-manager-brief"] .aim-card__right')?.textContent || '') && !/Claude/.test(document.querySelector('[data-testid="ai-manager-brief"] .aim-card__right').textContent), null, { timeout: 10_000 })

    // 提醒也算在「全部同意」里（和后台一致）；没有「先别做」就不出那句话；全是「先别做」就点不了
    const [go, hold, plain] = pendingWith(WHY_HOLD)
    const remind = proposal('c4', 'reminder', 'ads', '「A-300」没填成本', '近 7 天花了 120', undefined, { route: '/gmv-max' })
    const both = async (name, pending, count, held) => {
      await feed(WHY_HOLD, 'claude', pending)
      await open('#/ai-manager', 'ai-manager-overview-all')
      await approveAllShows('ai-manager-overview-all', count, held)
      await page.screenshot({ path: join(shots, `all-${name}-overview.png`) })
      await open('#/ai-manager?tab=approvals', 'ai-manager-approvals-all')
      await approveAllShows('ai-manager-approvals-all', count, held)
      await page.screenshot({ path: join(shots, `all-${name}-approvals.png`) })
      console.log('ok 全部同意', name)
    }
    await both('only-hold', [hold], 0, 1)
    await both('no-hold', [go, plain, remind], 3, 0)
    await both('mixed', [go, hold, plain, remind], 3, 1)
    await page.locator('[data-testid="ai-manager-approvals-all"]').click()
    await page.locator('[data-testid="ai-manager-bulk-ok"]').click()
    for (let i = 0; (await app.evaluate(() => globalThis.__allCalls)) !== 1; i += 1) { assert.ok(i < 40, '「全部同意」没点动'); await page.waitForTimeout(100) }
    assert.deepEqual(errors, [])
    console.log('claude desk ui e2e passed', shots)
  } finally {
    await app?.close().catch(() => undefined)
    if (process.argv[2]) await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
