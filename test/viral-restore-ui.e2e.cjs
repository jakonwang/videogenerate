/**
 * 打包好的桌面端：收件箱「已丢弃」点恢复回到待审核；爆款复刻没做成但旧片还在的能找回；花费页两种分法各有标题。
 * 运行：VG_LICENSE_MODE=off npx electron-vite build && node test/viral-restore-ui.e2e.cjs [截图目录]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { execFileSync } = require('node:child_process')
const { _electron: electron } = require('playwright')

async function main() {
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-restore-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(root, 'shots')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'db'), { recursive: true })
  await mkdir(join(dataDir, 'diagnostics'), { recursive: true })
  const now = Date.now()
  const base = { createdAt: now, updatedAt: now, step: 'check', referencePath: join(root, 'ref.mp4'), productId: 'x', images: {}, takes: {}, usage: { images: 1, videos: 1 }, card: { suitable: true, reason: '', summary: '', person: '', room: '', shots: [], captions: [] } }
  const jobs = []
  for (const [id, over] of [['r1', { productName: 'A-1', status: 'done' }], ['r2', { productName: 'A-105', status: 'failed', error: '没有一条视频合格' }], ['r3', { productName: 'A-3', status: 'review', problems: ['链子有点短'] }]]) {
    const dir = join(dataDir, 'viral-shoot', id)
    await mkdir(dir, { recursive: true })
    // 放不出来的片子不给恢复，所以要真视频
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=teal:s=360x640:d=1', '-pix_fmt', 'yuv420p', join(dir, 'final.mp4')])
    if (id === 'r3') await writeFile(join(dir, 'old_1.mp4'), 'old')
    jobs.push({ ...base, id, finalPath: join(dir, 'final.mp4'), ...(id === 'r3' ? { oldFinals: [{ path: join(dir, 'old_1.mp4'), at: now - 3_600_000 }] } : {}), ...over })
  }
  await writeFile(join(dataDir, 'db', 'viral-shoot.json'), JSON.stringify({ schemaVersion: 1, jobs }))
  const at = new Date(now - 60_000).toISOString()
  await writeFile(join(dataDir, 'diagnostics', `chat-spend-${at.slice(0, 7)}.jsonl`), [
    { at, model: 'gpt-6.2-sol', purpose: 'You count objects in photos.', images: 1, credits: 2000, job: 'viral:r1' },
    { at, kind: 'chat', model: 'gpt-6.2-sol', purpose: '你是一家 TikTok 小店的 AI 店长', credits: 400 },
  ].map((row) => JSON.stringify(row)).join('\n') + '\n')
  const errors = []
  let app
  try {
    app = await electron.launch({ args: ['.'], cwd: join(__dirname, '..'), env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    const decisionOf = (ref) => page.evaluate(async (id) => (((r) => r.items || r)(await window.api.contentHub.listReviews({ decision: 'all' }))).find((item) => item.ref === id)?.review.decision, ref)
    await page.evaluate(() => { window.location.hash = '#/inbox' })
    const inbox = page.locator('[data-testid="review-inbox"]')
    await inbox.locator('.inbox__row').first().waitFor({ timeout: 20000 })
    await page.evaluate(() => window.api.contentHub.decideReview({ ref: 'viral:r1', decision: 'discarded' }))
    await inbox.getByRole('button', { name: /已丢弃/ }).or(inbox.getByRole('tab', { name: /已丢弃/ })).first().click()
    const restore = inbox.locator('[data-testid="inbox-restore"]')
    await restore.waitFor()
    await page.screenshot({ path: join(shots, 'inbox-restore.png') })
    await restore.click()
    await restore.waitFor({ state: 'detached' })
    assert.equal(await decisionOf('viral:r1'), 'pending')

    await page.evaluate(() => { window.location.hash = '#/clone' })
    const look = page.locator('[data-testid="viral-shoot-look"]')
    await look.waitFor()
    await look.locator('[data-job-id="r3"] .vg-menu-wrap > button').click()
    const back = page.locator('[data-testid="viral-shoot-restore"]')
    await back.waitFor()
    assert.match(await back.innerText(), /换回 .+ 那版/)
    await page.screenshot({ path: join(shots, 'clone-restore.png') })
    await page.keyboard.press('Escape')
    await look.locator('[data-job-id="r3"] .vg-menu-wrap > button').click().catch(() => undefined)
    const failed = page.locator('[data-testid="viral-shoot-failed"]')
    if (!(await failed.locator('[data-job-id="r2"]').count())) await failed.locator('[data-testid="viral-shoot-failed-toggle"]').click()
    await failed.locator('[data-job-id="r2"] .vg-menu-wrap > button').click()
    await failed.locator('[data-testid="viral-shoot-restore"]').click()
    await look.locator('[data-job-id="r2"]').waitFor()

    await page.evaluate(() => { window.location.hash = '#/ai-manager?tab=spend' })
    const where = page.locator('[data-testid="spend-where"]')
    await where.waitFor({ timeout: 20000 })
    assert.equal(await where.locator('.spend__by').count(), 2)
    assert.match(await where.innerText(), /按花在什么上[\s\S]*同一笔钱，按哪个功能花的/)
    await page.screenshot({ path: join(shots, 'spend-where.png') })
    assert.deepEqual(errors, [])
    console.log('viral-restore-ui e2e OK')
  } finally {
    await app?.close().catch(() => undefined)
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
