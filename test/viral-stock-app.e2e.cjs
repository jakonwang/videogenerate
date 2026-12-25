/**
 * 「先挑图再拍」在真软件里从头走到尾：真的主进程、界面、图库、挑图、剪片，数据放临时目录，只有收费平台是本机假服务。
 * 设置里打开 → 自动补图 → 第二关 → 等你看（两边的图都真的显示）→ 一样：从图库取图拍、不再画、一张只用一次、进审核；
 * 不一样：丢掉不拍 → 没图不拍并说原因 → 关掉不再开新的 → 重启不重画、不重拍。
 * 自己构建到 test-artifacts/viral-stock-app/，不碰 out/。
 * 运行：node test/viral-stock-app.e2e.cjs [截图目录]（VG_E2E_SKIP_BUILD=1：用上次构建好的）
 */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } = require('node:fs')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { _electron: electron } = require('playwright')
const sharp = require('sharp')

const repo = join(__dirname, '..')
const fixtures = join(__dirname, 'fixtures', 'viral-stock-app')
const appDir = join(repo, 'test-artifacts', 'viral-stock-app', 'app')
const shots = resolve(process.argv[2] || join(repo, 'test-artifacts', 'viral-stock-app', 'shots'))
const ROUND_MS = 3000
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const hash = (path) => createHash('sha1').update(readFileSync(path)).digest('hex')

function build() {
  const outDir = join(appDir, 'out')
  if (!process.env.VG_E2E_SKIP_BUILD) {
    execFileSync(process.execPath, [join(repo, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build', '--config', join(fixtures, 'electron.vite.config.ts')], {
      cwd: repo, env: { ...process.env, VG_LICENSE_MODE: 'off', VG_CLOUD_API_BASE: 'http://127.0.0.1:9', VG_UPDATE_BASE_URL: '', VG_E2E_OUT: outDir }, stdio: ['ignore', 'ignore', 'inherit'],
    })
    cpSync(join(repo, 'resources', 'fonts'), join(outDir, 'main', 'resources', 'fonts'), { recursive: true })
  }
  const { name, productName, version } = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'))
  writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name, productName, version, main: 'prelude.cjs' }))
  cpSync(join(fixtures, 'prelude.cjs'), join(appDir, 'prelude.cjs'))
}

/** 画一张谁都不像谁的「AI 图」：背景色块每次不同，中间一对耳环 */
async function drawing(no) {
  let state = no * 7919 + 1
  const next = () => (state = (state * 1103515245 + 12345) % 2147483648)
  const blocks = Buffer.from(Array.from({ length: 9 * 16 * 3 }, () => 60 + (next() % 160)))
  const back = await sharp(blocks, { raw: { width: 9, height: 16, channels: 3 } }).resize(720, 1280, { kernel: 'nearest' }).png().toBuffer()
  const pair = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280"><g fill="none" stroke="#c99a2e" stroke-width="14"><circle cx="280" cy="580" r="60"/><circle cx="440" cy="580" r="60"/></g><g fill="#fffdf5"><circle cx="280" cy="690" r="38"/><circle cx="440" cy="690" r="38"/></g><text x="40" y="90" font-size="60" fill="#fff" stroke="#000">AI ${no}</text></svg>`
  return sharp(back).composite([{ input: Buffer.from(pair) }]).png().toBuffer()
}

const POSES = [['worn', 'pair'], ['touch', 'tray'], ['turn', 'rest'], ['compare', 'puton']]

/** 假平台：看图按提示词认是哪一问；出图、拍视频每一次都记下来 */
async function startPlatform(clip) {
  const calls = { card: 0, draw: 0, vision: {}, unknown: [], videos: [] }
  const count = (key) => { calls.vision[key] = (calls.vision[key] || 0) + 1; return calls.vision[key] }
  function see(prompt) {
    if (/contact sheet of one video/.test(prompt)) {
      count('vet')
      return { sells: 'earring', poses: ['worn'], pose: 'worn', holder: 'none', distance: 'close', angle: 'side', scene: 'home', sceneNote: '家里', face: 'part', text: 'none', watermark: false, problems: [], reason: '能照着拍' }
    }
    if (/every photo needs other clothes/.test(prompt)) {
      count('look')
      const used = (/used lately: ([^.]*)\./.exec(prompt)?.[1] || '').split(', ')
      const scenes = ['home_vanity', 'home_bed', 'home_sofa', 'home_kitchen', 'home_window', 'home_desk', 'home_room']
      const outfit = /fits the place best: ([^|]+?) \|/.exec(prompt)[1]
      const scene = scenes.find((name) => !used.includes(name)) || 'home_room'
      return { scene, outfit, person: `a young woman with long brown hair, nude nails, ${outfit}`, room: `a tidy corner at home, ${scene.replace('_', ' ')}, one cup beside her` }
    }
    if (/^Find every/.test(prompt)) { count('locate'); return { pieces: [{ box: [300, 380, 480, 580], worn: true }, { box: [520, 380, 700, 580], worn: true }] } }
    if (/Check each one with your own eyes/.test(prompt)) { count('confirm'); return { checks: [{ no: 1, see: 'same drop, turned', answer: 'view' }] } }
    if (/find where the two differ/.test(prompt)) {
      // 隔一张说一处拿不准：界面上要有提醒
      const odd = count('compare') % 2 === 1
      return { parts: [{ part: 'hoop', real: 'plain gold ring', new: 'plain gold ring', verdict: 'same' }, { part: 'pearl drop', real: 'one round pearl', new: odd ? 'one oval pearl' : 'one round pearl', verdict: odd ? 'different' : 'same' }, { part: 'post', real: 'thin post', new: 'thin post', verdict: 'same' }], extra: [] }
    }
    if (/two photos that should come from one phone video/i.test(prompt)) { count('same'); return { person: 'same', place: 'same' } }
    calls.unknown.push(prompt.slice(0, 160))
    return {}
  }
  const answer = async (req, body) => {
    if (req.url === '/v1/chat/completions') {
      const prompt = JSON.parse(body).messages.at(-1).content
      const text = typeof prompt === 'string' ? prompt : prompt.map((part) => part.text ?? '').join('\n').trim()
      return { choices: [{ message: { content: JSON.stringify(see(text)) } }] }
    }
    if (req.url === '/paid/card') {
      const poses = POSES[calls.card++ % POSES.length]
      return {
        suitable: true, reason: '', summary: '戴上给镜头看', person: 'a young woman with long brown hair, nude nails, white shirt', room: 'a wooden desk at home with a cup', light: 'window light', captions: ['Đẹp quá', 'Đeo là mê'],
        shots: poses.map((action, i) => ({ id: `s${i + 1}`, startSec: i * 4, endSec: i * 4 + 4, frameSec: i * 4 + 1, action, setup: i + 1, framing: 'close', motion: 'still', faceVisible: false })),
      }
    }
    if (req.url === '/paid/draw') return drawing(++calls.draw)
    if (req.url === '/paid/video') {
      const { imagePath } = JSON.parse(body)
      calls.videos.push({ imagePath, hash: hash(imagePath) })
      return { taskId: `v${calls.videos.length}` }
    }
    if (/^\/files\/v\d+\.mp4$/.test(req.url)) return readFileSync(clip)
    return req.url === '/v1/models' ? { data: [] } : null
  }
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
      answer(req, Buffer.concat(chunks).toString('utf8')).then((reply) => {
        if (!reply) { calls.unknown.push(req.url); res.statusCode = 404 }
        res.end(Buffer.isBuffer(reply) ? reply : JSON.stringify(reply ?? {}))
      }, (error) => { calls.unknown.push(`${req.url} ${error.message}`); res.statusCode = 500; res.end() })
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  return { calls, host: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } }
}

async function main() {
  build()
  // 跨零点名额会重算，又会接着补画：离零点不到 10 分钟就等过了再跑
  const left = new Date().setHours(24, 0, 0, 0) - Date.now()
  if (left < 10 * 60_000) { console.log('快到零点了，等过了再跑'); await wait(left + 5000) }
  mkdirSync(shots, { recursive: true })
  const root = mkdtempSync(join(tmpdir(), 'videogenerate-stock-app-'))
  const dataDir = join(root, 'data')
  const temp = join(root, 'tmp')
  for (const dir of [dataDir, temp]) mkdirSync(dir, { recursive: true })
  // 临时文件也放自己的目录：编译缓存、启动日志不和正在用的软件混
  const own = { ...process.env, TEMP: temp, TMP: temp, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir }
  delete own.ELECTRON_RUN_AS_NODE
  const seeded = execFileSync(process.execPath, [join(repo, 'node_modules', 'tsx', 'dist', 'cli.mjs'), join(fixtures, 'seed.ts')], { cwd: repo, env: own, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  const { products: [a, b], reference } = JSON.parse(seeded.split(/\r?\n/).find((line) => line.startsWith('SEED_RESULT ')).slice('SEED_RESULT '.length))
  const platform = await startPlatform(reference)
  const { calls } = platform
  const log = []
  const errors = []
  let app
  let page

  async function open() {
    app = await electron.launch({ args: [appDir], cwd: repo, env: { ...own, VG_E2E_HOST: platform.host, VG_E2E_ROUND_MS: String(ROUND_MS) } })
    for (const stream of [app.process().stdout, app.process().stderr]) stream.on('data', (data) => log.push(String(data)))
    page = await app.firstWindow()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 1000 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(() => Boolean(window.api?.contentHub))
  }
  async function quit() {
    const child = app.process()
    await Promise.race([app.close().catch(() => undefined), wait(20_000)])
    if (child.exitCode === null && child.signalCode === null) child.kill()
    app = undefined
  }

  const db = (name) => { const path = join(dataDir, 'db', name); return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null }
  const images = () => db('viral-image-stock.json')?.images || []
  const jobs = () => { const dir = join(dataDir, 'db', 'viral-shoot-jobs'); return existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => JSON.parse(readFileSync(join(dir, name), 'utf8'))).map((item) => item.job ?? item) : [] }
  const drawJobs = () => jobs().filter((job) => job.imagesOnly)
  const films = () => jobs().filter((job) => !job.imagesOnly)
  const panel = () => page.evaluate(() => window.api.contentHub.aiManagerStockPanel())
  const production = (patch) => page.evaluate((value) => window.api.contentHub.aiManagerSaveSettings({ production: value }), patch)
  async function until(name, check, ms = 90_000) {
    for (const end = Date.now() + ms; ;) {
      // 正好写到一半的文件读不全：下一次再读
      const got = await Promise.resolve().then(check).catch(() => null)
      if (got) return got
      if (Date.now() > end) throw new Error(`等不到：${name}\n${JSON.stringify({ panel: await panel().catch(String), calls: { ...calls, videos: calls.videos.length }, jobs: jobs().map(({ id, imagesOnly, status, step, error }) => ({ id, imagesOnly, status, step, error })), images: images().map(({ id, status, dropped, verdict }) => ({ id, status, dropped, verdict })) }, null, 1)}`)
      await wait(400)
    }
  }
  /** 连着几轮什么都没变 */
  async function calm(name) {
    const now = async () => JSON.stringify([calls.draw, calls.card, calls.videos.length, jobs().map((job) => [job.id, job.status]).sort(), images().map((image) => [image.id, image.status, Boolean(image.picked)]).sort()])
    let before = ''
    let same = 0
    await until(name, async () => { const next = await now(); same = next === before ? same + 1 : 0; before = next; return same >= (ROUND_MS * 4) / 400 }, 180_000)
    return before
  }
  const shot = (name) => page.screenshot({ path: join(shots, `${name}.png`) })
  const go = (query) => page.evaluate((to) => { window.location.hash = `#/ai-manager?${to}` }, query)
  const card = () => page.locator('[data-testid="ai-manager-stock-review"]')
  /** 两边的图都真的解出来了，且就是该显示的那张 */
  async function bothShown(group, index, where = 'pic') {
    for (const [side, path] of [['real', group.productImage], ['ai', group.images[index].path]]) {
      const img = page.locator(`[data-testid="ai-manager-stock-${where}-${side}"] img`)
      await img.waitFor()
      const got = await until(`${side} 显示的就是 ${path}`, () => img.evaluate((el, want) => (el.complete && el.naturalWidth > 0 && new URL(el.currentSrc).searchParams.get('path') === want ? { width: el.naturalWidth, height: el.naturalHeight } : null), path), 20_000)
      assert.ok(got.width >= 200 && got.height >= 200, JSON.stringify(got))
    }
  }
  /** 屏幕上现在是哪一组 */
  async function current() {
    // 刚点完一组，换到下一组要一小会儿
    return until('界面换到还没看的一组', async () => {
      const path = await page.locator('[data-testid="ai-manager-stock-pic-ai"] img').evaluate((el) => new URL(el.src).searchParams.get('path'))
      return (await panel()).waiting.find((group) => group.images.some((image) => image.path === path))
    }, 20_000)
  }
  /** 照人的点法点完一组 */
  async function judge(group, same) {
    for (let i = 0; i < group.images.length; i += 1) {
      await bothShown(group, i)
      await page.locator(`[data-testid="ai-manager-stock-${same ? 'yes' : 'no'}"]`).click()
    }
    await until('这组交上去了', async () => !(await panel()).waiting.some((item) => item.groupId === group.groupId))
  }

  try {
    await open()
    await page.evaluate(async (host) => {
      await window.api.clone.setModelCredentials({ grsaiApiKey: 'e2e-test-key', grsaiHost: host, chatProviderPrimary: 'grsai' })
      await window.api.contentHub.saveAutomationSettings({ desktopNotifications: false, dailyBrief: { enabled: false }, weeklyReview: { enabled: false } })
      await window.api.contentHub.aiManagerSaveSettings({ enabled: true, mode: 'auto', useAi: false, alwaysOn: false, alertDesktop: false, production: { enabled: false, perDay: 4, parallel: 3 } })
    }, platform.host)

    /* ---------- 1. 设置里打开并确认 */
    await go('tab=settings')
    // 重启后窗口换了，每次现找
    const toggle = () => page.locator('[data-testid="ai-manager-production-pick-first-toggle"]')
    await toggle().scrollIntoViewIfNeeded()
    assert.equal(await toggle().getAttribute('aria-checked'), 'false', '默认关')
    await toggle().click()
    const confirm = page.locator('[data-testid="ai-manager-production-confirm"]')
    assert.match(await confirm.innerText(), /先挑图再拍[\s\S]*要花点数/)
    await shot('01-打开前确认')
    await page.locator('[data-testid="ai-manager-production-ok"]').click()
    await until('开关存上了', async () => (await panel()).enabled)
    await wait(ROUND_MS * 2)
    assert.equal(calls.draw, 0, '「每天出片」没开，不画')
    const main = () => page.locator('[data-testid="ai-manager-production-toggle"]')
    await main().click()
    await page.locator('[data-testid="ai-manager-production-ok"]').click()

    /* ---------- 没图先不拍，说原因 */
    await go('tab=overview')
    const note = page.locator('[data-testid="ai-manager-stock-note"]')
    await note.getByText(/图库里没有能用的图，先不拍/).waitFor({ timeout: 70_000 })
    assert.equal(films().length, 0, '没图不拍')
    await shot('02-没图先不拍')

    /* ---------- 自动补图 → 第二关 → 等你看 */
    await until('两款都有图等着看', async () => { const { waiting } = await panel(); return [a, b].every(({ id }) => waiting.some((group) => group.productId === id)) }, 180_000)
    // 界面自己一分钟读一次，不替它刷新
    await card().waitFor({ timeout: 70_000 })
    await calm('补够了就停')
    let now = await panel()
    assert.deepEqual([films().length, calls.videos.length], [0, 0], '你没点之前一条不拍')
    assert.ok(calls.vision.vet > 0 && calls.vision.compare >= calls.draw && calls.vision.same > 0, `体检、第二关、同一个人都真的问过：${JSON.stringify(calls.vision)}`)
    // 换完摆法和拍过的重了，那张就不画，一组可能只有 1 张
    assert.ok(now.waiting.every((group) => group.images.length >= 1 && group.productImage && existsSync(group.productImage) && group.images.every((image) => existsSync(image.path))))
    for (const { id } of [a, b]) {
      const looks = now.waiting.filter((group) => group.productId === id).map((group) => images().filter((image) => image.groupId === group.groupId).map((image) => `${image.pose}|${image.scene}`))
      assert.ok(looks.every((group, i) => !group.some((look) => looks.slice(0, i).flat().includes(look))), `备的几组摆法加场景都不重：${JSON.stringify(looks)}`)
    }
    assert.ok(now.waiting.some((group) => group.images.some((image) => image.doubt)), '拿不准的有提醒')
    await page.reload()
    await card().waitFor()
    let group = await current()
    await card().scrollIntoViewIfNeeded()
    await bothShown(group, 0)
    await shot('03-等你看的图')
    await page.locator('[data-testid="ai-manager-stock-pic-ai"]').click()
    await bothShown(group, 0, 'zoom')
    await shot('04-放大比')
    await page.keyboard.press('Escape')

    /* ---------- 2 和 3. A 点一样，B 点不一样 */
    const passed = []
    const refused = []
    const groups = now.waiting.length
    assert.ok(groups >= 4, `每款备了 2 组以上：${groups}`)
    for (let i = 0; i < groups && (passed.length < 2 || refused.length < 2); i += 1) {
      group = await current()
      const same = group.productId === a.id
      await judge(group, same)
      ;(same ? passed : refused).push(...[group])
    }
    assert.ok(passed.length >= 1 && refused.length >= 1)
    const passedIds = passed.flatMap((item) => item.images.map((image) => image.id))
    const refusedIds = refused.flatMap((item) => item.images.map((image) => image.id))
    const goal = Math.min(2, passed.length)
    await until(`A 拍完 ${goal} 条`, () => films().filter((job) => job.status === 'done').length >= goal, 240_000)
    await calm('都停下来了')

    const made = films()
    assert.ok(made.every((job) => job.status === 'done' && job.productId === a.id && existsSync(job.finalPath)), JSON.stringify(made.map(({ productName, status, error }) => ({ productName, status, error }))))
    const usedIds = made.flatMap((job) => job.stock.imageIds)
    assert.equal(new Set(usedIds).size, usedIds.length, '一张图只用在一条片子里')
    assert.ok(usedIds.every((id) => passedIds.includes(id)), '用的都是你点过「一样」的')
    const stock = new Map(images().map((image) => [image.id, image]))
    for (const job of made) for (const id of job.stock.imageIds) assert.deepEqual([stock.get(id).status, stock.get(id).jobId], ['used', job.id])
    // 交去拍的每一张，就是图库里那张；拍的任务一张都没画
    const stockHashes = new Map(usedIds.map((id) => [hash(stock.get(id).path), id]))
    assert.ok(calls.videos.every((video) => stockHashes.has(video.hash)), '交去拍的就是图库里的图')
    assert.equal(new Set(calls.videos.map((video) => video.hash)).size, calls.videos.length, '没有哪张图拍了两次')
    assert.equal(calls.videos.length, usedIds.length)
    assert.ok(made.every((job) => job.usage.images === 0), '出片任务没有再画图')
    assert.equal(calls.draw, drawJobs().reduce((sum, job) => sum + job.usage.images, 0), '平台收到的每一次画图都是补图任务的')

    for (const id of refusedIds) assert.deepEqual([stock.get(id).status, stock.get(id).verdict.ok, stock.get(id).verdict.by], ['discarded', false, 'you'])
    assert.ok(!made.some((job) => job.productId === b.id), 'B 一条没拍')

    const reviews = await until('片子进审核', async () => { const list = await page.evaluate(() => window.api.contentHub.listReviews({ decision: 'pending' })); const items = list.items ?? list; return made.every((job) => items.some((item) => (item.ref ?? item.item?.ref) === `viral:${job.id}`)) && items })
    assert.equal(reviews.length, made.length, '只有拍好的片子进审核，画图任务不进')
    await page.evaluate(() => { window.location.hash = '#/inbox' })
    await page.locator('[data-testid="review-inbox"]').getByText('E2E-A').first().waitFor()
    await wait(1500)
    await shot('05-片子进审核')

    /* ---------- 4. B 没有点过的图：不拍，说原因 */
    await go('tab=overview')
    await note.getByText(/「E2E-B[^」]*」.*图库里没有能用的图，先不拍/).waitFor({ timeout: 70_000 })
    await page.locator('[data-testid="ai-manager-production-today"] summary b').click()
    await shot('06-B没图不拍')

    /* ---------- 重启：东西都在，不重画、不重拍 */
    now = await panel()
    const settled = await calm('重启前停稳')
    const spent = [calls.draw, calls.card, calls.videos.length, calls.vision.compare]
    await quit()
    await open()
    await go('tab=overview')
    await until('重启后读到图库', async () => (await panel()).enabled)
    await wait(20_000 + ROUND_MS * 4)
    assert.equal(await calm('重启后停稳'), settled, '重启后任务和图一张没变')
    assert.deepEqual([calls.draw, calls.card, calls.videos.length, calls.vision.compare], spent, '重启后没有重画、重问、重拍')
    const again = await panel()
    assert.deepEqual([again.waiting.map((item) => item.groupId), again.rows.map((row) => [row.productId, row.ready, row.waiting])], [now.waiting.map((item) => item.groupId), now.rows.map((row) => [row.productId, row.ready, row.waiting])])
    await card().waitFor({ timeout: 70_000 })
    group = await current()
    await card().scrollIntoViewIfNeeded()
    await bothShown(group, 0)
    await shot('07-重启后还在')

    /* ---------- 关掉：再缺图也不开新的 */
    await go('tab=settings')
    await toggle().scrollIntoViewIfNeeded()
    assert.equal(await toggle().getAttribute('aria-checked'), 'true')
    // 先关「每天出片」，再关「先挑图再拍」：只关后一个会回到现画现拍，那是原来的做法
    await main().click()
    await until('每天出片关上了', async () => /没打开/.test((await panel()).note || ''))
    // 今天的画图名额快用完了：调高，不然开着也不会画，测不出关没关住
    await production({ perDay: 12 })
    const [stopAt] = (await panel()).waiting
    await page.evaluate((input) => window.api.contentHub.aiManagerStockJudge(input), { groupId: stopAt.groupId, images: Object.fromEntries(stopAt.images.map((image) => [image.id, false])) })
    await wait(ROUND_MS * 5)
    assert.deepEqual([calls.draw, calls.card, calls.videos.length], spent.slice(0, 3), '关着的时候缺图也不画、不拍')
    await toggle().click()
    await until('先挑图再拍关上了', async () => !(await panel()).enabled)
    await wait(ROUND_MS * 3)
    assert.deepEqual([calls.draw, calls.card, calls.videos.length], spent.slice(0, 3))
    await shot('08-关掉')
    await go('tab=overview')
    await wait(1500)
    assert.equal(await card().count(), 0, '关掉后不再叫你看图')

    /* ---------- 再打开：马上补画，不用等下一轮 */
    await production({ enabled: true, pickFirst: true })
    await until('缺的又补上了', () => calls.draw > spent[0])

    assert.deepEqual(calls.unknown, [], '假服务每一问都认得')
    assert.deepEqual(errors, [])
    console.log('viral-stock-app e2e OK', JSON.stringify({ 画图: calls.draw, 看图: calls.vision, 拍视频: calls.videos.length, 成片: films().length, 截图: shots }))
  } catch (error) {
    await shot('99-出错时').catch(() => undefined)
    writeFileSync(join(shots, 'main.log'), log.join(''))
    console.error('假服务没认出的：', calls.unknown.slice(0, 5), '页面报错：', errors.slice(0, 5), '主进程日志：', join(shots, 'main.log'))
    throw error
  } finally {
    if (app) await quit()
    platform.close()
    if (process.env.VG_E2E_KEEP) console.log('数据留在', root)
    else rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1 })
