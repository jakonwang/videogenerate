/**
 * 剧情创意页面：真实的界面代码 + 假的 window.api，在软件自带的内核里走一遍，每种状态截图。
 * 不调用任何模型，不碰资料库，也不用先 npm run build：界面单独编译到临时文件夹。
 * 运行：node test/story-video-ui.e2e.cjs [截图目录]（目录里已有编译好的界面、又设了 STORY_UI_REUSE=1 就直接用）
 */
const assert = require('node:assert/strict')
const { existsSync } = require('node:fs')
const { mkdtemp, mkdir, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const root = join(__dirname, '..')
const MOCK = join(root, 'docs/mockups/story-creative-video')
/** 效果图里的照片；没有时用软件图标顶着，只影响截图好不好看 */
const img = (name) => { const path = join(MOCK, 'ui/img', `${name}.jpg`); return existsSync(path) ? path : join(root, 'resources/icon.png') }

/* ---------- 假数据 ---------- */
const ideas = [
  { id: 'i1', title: '前任的嘲笑', hook: '一个人吃饭，前任带着新女友走过来：「还是一个人啊？」', twist: '她说戒指是送给自己的，新女友反而问在哪买。', product: '第 7 秒抬手露出来，第 10 秒给近景', shots: 5, seconds: 18, people: 3 },
  { id: 'i2', title: '面试官的手', hook: '面试的女孩很紧张，面试官突然盯着她的手看。', twist: '面试官也伸出手，两个人戴着同一款。', product: '第 5 秒两只手摆在一起', shots: 5, seconds: 17, people: 2 },
  { id: 'i3', title: '妈妈的快递', hook: '女儿拆开一个没写名字的快递，愣住了。', twist: '是妈妈攒钱买给她的毕业礼物。', product: '第 4 秒开盒，第 14 秒戴上', shots: 6, seconds: 20, people: 2 },
]
const cast = [
  { id: 'c1', name: '女主', look: '黑裙，沉着自信', prompt: '', gender: 'female', path: img('R') },
  { id: 'c2', name: '前任', look: '米色西装，得意', prompt: '', gender: 'male', path: img('X') },
  { id: 'c3', name: '新女友', look: '红衬衫，活泼', prompt: '', gender: 'female', path: img('Y') },
]
const shot = (id, scene, seconds, product, who, line) => ({ id, scene, seconds, product, cast: who, ...(line ? { line } : {}), imagePrompt: '', videoPrompt: '' })
const say = (mode, text, zh, speaker) => ({ mode, text, zh, ...(speaker ? { speaker } : {}) })
const shots = [
  shot('s1', '前任带新女友走到桌边，女主一个人坐着', 2.5, 'none', ['c1', 'c2', 'c3'], say('caption', 'Đi ăn một mình, gặp ngay người yêu cũ...', '一个人吃饭，偏偏遇到前任')),
  shot('s2', '前任低头看她，带着嘲笑', 4.5, 'none', ['c2'], say('speak', 'Vẫn một mình à? Chưa ai tặng nhẫn cho em sao?', '还是一个人？没人送你戒指吗？', 'c2')),
  shot('s3', '女主抬起手，戒指露出来', 3.4, 'seen', ['c1'], say('speak', 'Có chứ. Em tự tặng cho mình.', '有啊，我送给自己的', 'c1')),
  shot('s4', '戒指近景，看清款式', 2.8, 'close', ['c1'], say('caption', 'Đâu cần đợi ai tặng', '不用等别人送')),
  shot('s5', '新女友眼睛一亮，前任尴尬', 4.9, 'none', ['c2', 'c3'], say('speak', 'Ôi, nhẫn đẹp quá! Chị mua ở đâu vậy?', '哇，戒指好美！在哪买的？', 'c3')),
]
const pics = ['d2a', 'tX', 'd2c', 'd2d2', 'd2e']
const images = Object.fromEntries(shots.map((item, i) => [item.id, { status: 'ok', path: img(pics[i]), tries: 1 }]))
const video = join(MOCK, '短剧2-前任的嘲笑.mp4')
const ok = (id) => [{ id: `t-${id}`, status: 'ok', modelId: 'm', path: video, sec: 5, at: 1 }]
const takes = Object.fromEntries(shots.map((item) => [item.id, ok(item.id)]))
const some = (...ids) => Object.fromEntries(ids.map((id) => [id, ok(id)]))
const checks = [{ key: 'story', state: 'ok' }, { key: 'product', state: 'ok', note: '戒指近景和商品图一致' }, { key: 'lines', state: 'ok', note: '3 句都听过，和台词一样' }, { key: 'people', state: 'look' }, { key: 'aiLabel', state: 'ok' }]
let clock = 100
const job = (id, patch) => ({ id, kind: 'drama', voice: 'speak', productId: 'p1', productName: '雪花戒指 E-33', language: 'vi', status: 'board', ideas, ideaId: 'i1', title: '前任的嘲笑', cast, shots, images, takes: {}, usage: { images: 8, videos: 5 }, createdAt: clock--, updatedAt: 1, ...patch })
const swan = { productId: 'p2', productName: '天鹅项链 D-22' }
const morph = [
  shot('m1', '咖啡拉花里的天鹅动了一下', 3, 'none', [], say('caption', 'Khoan... con thiên nga vừa cử động?', '等等……天鹅刚刚动了？')),
  shot('m2', '天鹅飞起来，变成项链', 5, 'morph', [], say('caption', 'Bay lên và hoá thành chiếc dây chuyền của em', '飞起来，变成你的项链')),
  shot('m3', '项链停在杯子上方', 3, 'close', []),
]
const morphImages = { m1: { status: 'ok', path: img('c1a'), tries: 1 }, m2: { status: 'ok', path: img('fly'), lastPath: img('lift2'), tries: 1 }, m3: { status: 'ok', path: img('lift2'), tries: 1 } }
const long = 'Trời ơi, chị ơi cho em hỏi chiếc nhẫn bông tuyết lấp lánh này chị mua ở đâu mà đẹp quá vậy, em tìm khắp nơi suốt cả tháng nay mà không thấy cửa hàng nào có bán hết luôn á!'
/** 猫店长拍了 3 集，第 3 集还在等你看；办公室一条 */
const DONE_MORE = { 0: { genre: 'couple' }, 2: { genre: 'pets', title: '三十条鱼干' }, 4: { genre: 'office' }, 6: { genre: 'pets', title: '谁动了收银台', series: { id: 'd3', no: 2, name: '三十条鱼干' } } }
const done = [['d2e', '前任的嘲笑', 0, 18], ['fly', '咖啡里的天鹅', 1, 11], ['d1d2', '丈夫外套里的首饰盒', 1, 24], ['frost', '雪花变戒指', 0, 9], ['d2a', '餐厅里的重逢', 0, 21], ['lift2', '杯子上的礼物', 1, 10], ['d1e', '她忘了的纪念日', 1, 22], ['ringworn', '下雪那天', 0, 8]]
  .map(([cover, title, isSwan, finalSec], i) => job(`d${i + 1}`, { title, status: 'done', kind: finalSec > 12 ? 'drama' : 'creative', coverPath: img(cover), finalPath: video, finalSec, checks, takes, ...(isSwan ? swan : {}), ...(DONE_MORE[i] ?? {}) }))
const badTake = [{ id: 'x', status: 'bad', modelId: 'm', problem: '戒指少了一圈小钻', at: 1 }]
const JOBS = [
  job('pick', { title: undefined, ideaId: undefined, status: 'pick', shots: [], cast: [], images: {} }),
  job('creative', { ...swan, kind: 'creative', voice: 'caption', title: '镜子里的天鹅', cast: [], shots: morph, images: morphImages }),
  job('board', {}),
  job('review', { title: '等你看成片', genre: 'pets', series: { id: 'd3', no: 3, name: '三十条鱼干' }, status: 'review', coverPath: img('d2c'), finalPath: video, finalSec: 18, checks, takes }),
  job('film', { ...swan, title: '老板送的礼物', status: 'shooting', takes: { ...some('s1', 's2'), s3: badTake, s4: [{ id: 'y', status: 'running', modelId: 'm', at: 1 }] } }),
  job('draw', { title: '冰块里的戒指', status: 'drawing', images: { s1: images.s1, s2: { ...images.s2, status: 'drawing' } } }),
  job('write', { title: '妈妈的快递', ideaId: 'i3', status: 'drawing', shots: [], cast: [], images: {} }),
  job('think', { title: undefined, status: 'thinking', queued: true, shots: [], cast: [], images: {} }),
  ...done,
  job('failed', { title: '红毯上的戒指', status: 'failed', resume: 'shooting', error: '第 3 个镜头拍了 2 次都不对：戒指少了一圈小钻。重画这个镜头，或点「再做一次」。', takes: { ...some('s1', 's2'), s3: badTake } }),
  job('stopped', { title: undefined, status: 'stopped', resume: 'thinking', shots: [], cast: [], images: {}, ideas: [] }),
  // 列表里不放、单独打开看的几种
  job('doubt', { title: '有几张要看', error: '第 1 个镜头没重画成，还用原来那张。', images: { ...images, s2: { status: 'unsure', path: img('tX'), tries: 2, problem: '看图没有回答，请你自己看一眼脸和衣服对不对' }, s4: { status: 'bad', path: img('d2d2'), tries: 3, problem: '戒指中间的花少了一片花瓣' }, s5: { status: 'bad', tries: 3, problem: '没画出来' } } }),
  job('six', { title: '六个镜头、很长的越南语', shots: [...shots, { ...shots[4], id: 's6' }].map((item) => (item.line ? { ...item, line: { ...item.line, text: long } } : item)), images: { ...images, s6: images.s5 } }),
  job('two', { ...swan, kind: 'creative', voice: 'caption', title: '两个镜头', cast: [], shots: morph.slice(0, 2), images: morphImages }),
  job('redraw', { title: '正在重画', working: ['s2'], images: { ...images, s2: { ...images.s2, status: 'drawing' } } }),
  job('reshoot', { title: '正在重拍', status: 'shooting', working: ['s2'], coverPath: img('d2c'), finalPath: video, finalSec: 18, checks, takes: { ...takes, s2: [{ ...ok('s2')[0], status: 'bad', problem: '你点了重拍' }] } }),
  job('reshootFailed', { title: '重拍没成', status: 'review', error: '第 2 个镜头重拍了 2 次都不对，还用原来那段。', coverPath: img('d2c'), finalPath: video, finalSec: 18, checks, takes }),
]

/** 在页面里跑：没写到的接口都返回空 */
function fakeApi(data) {
  const calls = (window.__calls = [])
  const state = (window.__story = { jobs: data.jobs.filter((item) => data.listed.includes(item.id)), all: data.jobs, fail: '', delay: 0 })
  const copy = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
  const patch = (id, change) => { const item = state.jobs.find((one) => one.id === id); Object.assign(item, change); return copy(item) }
  const act = (name, work) => async (...args) => {
    calls.push([name, ...copy(args)])
    await new Promise((resolve) => setTimeout(resolve, state.delay))
    if (state.fail) throw new Error(`Error invoking remote method 'storyVideo:${name}': Error: ${state.fail}`)
    return work(...args)
  }
  const known = {
    cloud: { getStatus: async () => ({ mode: 'off', licensed: true, loggedIn: false, features: ['*'], disabledFeatures: [] }) },
    products: { list: async () => data.products },
    viralShoot: { list: async () => [], outcomes: async () => ({ d1: 'approved', d2: 'scheduled', d3: 'published', d4: 'published', d5: 'published', d6: 'published', d7: 'published', d8: 'published' }) },
    shell: { showItemInFolder: act('folder', () => undefined) },
    storyVideo: {
      defaultLanguage: async () => 'vi',
      list: async () => { if (state.listFail) throw new Error('读不到'); return copy(state.jobs) },
      costs: async () => ({ 'story:review': { yuan: 2.3, unpriced: 0, est: false } }),
      create: act('create', (input) => { const item = { ...copy(state.all[0]), ...input, id: 'new', productName: '雪花戒指 E-33', status: 'thinking', ideas: [], createdAt: 999 }; state.jobs.unshift(item); return copy(item) }),
      moreIdeas: act('moreIdeas', (id) => patch(id, { status: 'thinking' })),
      choose: act('choose', (id, ideaId) => patch(id, { status: 'drawing', ideaId, title: '前任的嘲笑' })),
      backToIdeas: act('backToIdeas', (id) => patch(id, { status: 'pick' })),
      saveLines: act('saveLines', (id, edits) => { const item = state.jobs.find((one) => one.id === id); for (const edit of edits) { const line = item.shots.find((one) => one.id === edit.shotId).line; if (edit.text) line.text = edit.text; else line.text = `[vi] ${edit.zh}`; if (edit.zh) line.zh = edit.zh } return copy(item) }),
      redrawShot: act('redrawShot', (id, shotId) => patch(id, { status: 'board', working: [shotId] })),
      redrawCast: act('redrawCast', (id) => patch(id, { status: 'board', working: ['s1'] })),
      shoot: act('shoot', (id) => patch(id, { status: 'shooting' })),
      reshoot: act('reshoot', (id, shotId) => patch(id, { status: 'shooting', working: [shotId] })),
      approve: act('approve', (id) => patch(id, { status: 'done' })),
      stop: act('stop', (id) => patch(id, { status: 'stopped', resume: 'drawing' })),
      retry: act('retry', (id) => patch(id, { status: 'drawing', resume: undefined, error: undefined })),
      remove: act('remove', (id) => { state.jobs = state.jobs.filter((one) => one.id !== id) }),
    },
  }
  // 别的模块的接口：监听返回「取消监听」，列表返回空数组，其余返回空
  const stub = (name) => (/^(on|subscribe)[A-Z]/.test(name) ? () => () => undefined : async () => (/^(list|recent)/.test(name) ? [] : /Count$/.test(name) ? 0 : undefined))
  const space = (own = {}) => new Proxy(own, { get: (target, name) => (name in target || typeof name === 'symbol' ? target[name] : stub(name)) })
  window.api = new Proxy({}, {
    get: (_target, name) => (typeof name === 'symbol' ? undefined : known[name] ? space(known[name]) : /^(on|get|pick|open|is)[A-Z]/.test(name) ? stub(name) : space()),
  })
}

const HOST = `
const { app, BrowserWindow, protocol, net } = require('electron')
const { pathToFileURL } = require('node:url')
const { join } = require('node:path')
protocol.registerSchemesAsPrivileged([{ scheme: 'vg', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
app.whenReady().then(() => {
  protocol.handle('vg', (request) => net.fetch(pathToFileURL(new URL(request.url).searchParams.get('path') || 'none').href, { headers: request.headers }))
  const win = new BrowserWindow({ width: 1536, height: 824, useContentSize: true, show: false, x: -9000, y: 0, skipTaskbar: true, frame: false, webPreferences: { contextIsolation: false, nodeIntegration: false, sandbox: false, preload: join(__dirname, 'preload.cjs'), backgroundThrottling: false } })
  // 不显示的窗口不画画面，截不了图：放到屏幕外面
  win.showInactive()
  win.loadFile(join(__dirname, 'renderer/index.html'))
})
app.on('window-all-closed', () => app.quit())
`

async function buildRenderer(outDir) {
  if (process.env.STORY_UI_REUSE && existsSync(join(outDir, 'index.html'))) return
  const { build } = await import('vite')
  const vue = (await import('@vitejs/plugin-vue')).default
  await build({
    configFile: false, logLevel: 'error', root: join(root, 'src/renderer'), base: './',
    define: { __VG_LICENSE_MODE__: JSON.stringify('off') },
    resolve: { alias: { '@': join(root, 'src/renderer/src') } }, plugins: [vue()],
    build: { outDir, emptyOutDir: true, minify: false, reportCompressedSize: false, rollupOptions: { input: join(root, 'src/renderer/index.html') } },
  })
}

async function main() {
  const temp = await mkdtemp(join(tmpdir(), 'videogenerate-story-ui-'))
  const out = process.argv[2] || join(temp, 'shots')
  const host = process.argv[2] ? join(out, 'host') : join(temp, 'host')
  await mkdir(host, { recursive: true })
  await mkdir(out, { recursive: true })
  const errors = []
  let app
  try {
    await buildRenderer(join(host, 'renderer'))
    await writeFile(join(host, 'package.json'), JSON.stringify({ name: 'story-ui', main: 'main.cjs' }))
    await writeFile(join(host, 'main.cjs'), HOST)
    const listed = JOBS.slice(0, JOBS.findIndex((item) => item.id === 'doubt')).map((item) => item.id)
    const products = [{ id: 'p1', name: '雪花戒指 E-33', type: 'ring', coverImagePath: img('ring'), images: [1] }, { id: 'p2', name: '天鹅项链 D-22', type: 'necklace', coverImagePath: img('swan'), images: [1, 2, 3] }]
    await writeFile(join(host, 'preload.cjs'), `(${fakeApi})(${JSON.stringify({ jobs: JOBS, listed, products })})`)
    app = await electron.launch({ args: [host, `--user-data-dir=${join(temp, 'user')}`], cwd: host })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => { if (/\[intlify\]|\[Vue warn\]|renderer-error|unhandledrejection/.test(message.text())) errors.push(message.text()) })
    const size = async (width, height) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(150) }
    const theme = (name) => page.evaluate((value) => document.documentElement.setAttribute('data-app-theme', value), name)
    const go = async (path) => { await page.evaluate((hash) => { window.location.hash = hash }, `#${path}`); await page.waitForTimeout(700) }
    const by = (id) => page.locator(`[data-testid="${id}"]`)
    const calls = (name) => page.evaluate((key) => window.__calls.filter((item) => item[0] === key), name)
    const setJobs = (...ids) => page.evaluate((list) => { window.__story.jobs = list.map((id) => JSON.parse(JSON.stringify(window.__story.all.find((item) => item.id === id)))) }, ids)
    /** 换成这一条，重新打开它的页面 */
    const reopen = async (id) => { await setJobs(id); await go('/story'); await go(`/story/${id}`) }
    /** 没有横向溢出、没有露出文案的键、按钮标题没被切掉、只有一个主按钮 */
    const tidy = async (name) => {
      const found = await page.evaluate(() => {
        const box = document.querySelector('.vg-dialog') || document.querySelector('.vg-page')
        const edge = box.getBoundingClientRect()
        const over = [...box.querySelectorAll('*')].filter((el) => { const r = el.getBoundingClientRect(); return r.width && getComputedStyle(el).position !== 'absolute' && (r.right > edge.right + 1 || r.left < edge.left - 1) }).map((el) => String(el.className?.baseVal ?? el.className) || el.tagName)
        const cut = [...box.querySelectorAll('button:not(.sl__why), .km-tag, h2, h3')].filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim())
        return { over: over.slice(0, 5), cut, raw: /storyVideo\.|autoUi\.|k_vs_|undefined|NaN/.exec(box.innerText)?.[0] ?? '', wide: Math.max(0, box.scrollWidth - box.clientWidth - 1), main: box.querySelectorAll('.vg-btn--primary').length > 1 }
      })
      assert.deepEqual(found, { over: [], cut: [], raw: '', wide: 0, main: false }, name)
    }
    const SIZES = [['', 1536, 824, 'dark-teal'], ['-1920', 1920, 1030, 'dark-teal'], ['-1100', 1100, 800, 'dark-teal'], ['-light', 1536, 824, 'light-teal'], ['-1100-light', 1100, 800, 'light-teal']]
    const snap = async (name, sizes = SIZES) => {
      for (const [suffix, width, height, look] of sizes) {
        await theme(look)
        await size(width, height)
        await page.screenshot({ path: join(out, `${name}${suffix}.png`) })
        await tidy(name + suffix)
      }
      await theme('dark-teal')
      await size(1536, 824)
    }

    /* ---------- 列表 ---------- */
    await page.waitForLoadState('domcontentloaded')
    await size(1536, 824)
    await go('/story')
    await by('story-look').waitFor({ timeout: 20000 })
    assert.equal(await by('story-look').locator('article').count(), 4)
    assert.equal(await by('story-running').locator('article').count(), 4)
    assert.equal(await by('story-done').locator('article').count(), 8)
    assert.equal(await by('story-failed').locator('article').count(), 0, '没做成的先收起')
    assert.ok((await by('story-running').innerText()).includes('拍视频 2/5'))
    assert.equal(await by('story-outcome').count(), 8)
    // 同一部剧排在一起，从第 1 集往后
    const order = await by('story-done').locator('article').evaluateAll((all) => all.map((el) => el.dataset.jobId))
    assert.equal(order.indexOf('d7'), order.indexOf('d3') + 1, order.join())
    assert.ok((await page.locator('[data-job-id="d3"] [data-testid="story-kind-line"]').innerText()).startsWith('第 1 集 · 短剧 · 猫狗'))
    await snap('1-list')
    await by('story-group').selectOption('g:office')
    assert.equal(await page.locator('.vg-page article').count(), 1, '按剧情类型看')
    await by('story-group').selectOption('s:d3')
    assert.equal(await page.locator('.vg-page article').count(), 3, '只看这部剧')
    await page.screenshot({ path: join(out, '1d-list-series.png') })
    await by('story-group').selectOption('')
    await by('story-failed-toggle').click()
    assert.equal(await by('story-failed').locator('article').count(), 2)
    await by('story-failed').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(out, '1b-list-failed.png') })
    await by('story-search').fill('d-22')
    assert.equal(await page.locator('.vg-page article').count(), 6, '按款号搜')
    await by('story-search').fill('没有这条')
    assert.ok((await by('story-empty').innerText()).includes('没有找到'))
    await by('story-search').fill('')
    await by('story-filter-look').click()
    assert.equal(await by('story-done').count(), 0)
    await by('story-filter-all').click()
    await by('story-done-more').first().click()
    await page.screenshot({ path: join(out, '1c-list-menu.png') })
    assert.ok((await page.locator('.vg-menu').boundingBox()).x >= 200, '最左一列的菜单没被切掉')
    await page.locator('.vg-menu .danger').click()
    await page.locator('[data-testid="ask-dialog"] .vg-btn--danger').click()
    await page.waitForTimeout(200)
    assert.deepEqual(await calls('remove'), [['remove', 'd1']])
    assert.equal(await by('story-done').locator('article').count(), 7)

    /* ---------- 拍下一集 ---------- */
    await page.locator('[data-job-id="d3"] [data-testid="story-done-more"]').click()
    await by('story-next').click()
    const next = by('story-create-dialog')
    await next.waitFor()
    assert.ok((await next.innerText()).includes('拍第 4 集'), '接最后一集，不是点的那一集')
    assert.equal(await by('story-genre').count() + await by('story-language').count(), 0, '沿用的不用再选')
    await by('story-product').click()
    await page.locator('.product-dialog__panel').getByText('雪花戒指 E-33').first().click()
    await snap('2b-next')
    await by('story-think').click()
    await next.waitFor({ state: 'detached' })
    assert.deepEqual((await calls('create')).at(-1), ['create', { from: 'review', kind: 'drama', voice: 'speak', productId: 'p1' }])
    await page.evaluate(() => { window.__story.jobs = window.__story.jobs.filter((job) => job.id !== 'new'); window.__story.calls = [] })

    /* ---------- 新建 ---------- */
    await by('story-create').click()
    const create = by('story-create-dialog')
    await create.waitFor()
    assert.ok(await by('story-think').isDisabled(), '没选商品不能开始')
    await by('story-product').click()
    await page.locator('.product-dialog__panel').getByText('雪花戒指 E-33').first().click()
    await create.getByText('戒指 · 1 张商品图').waitFor()
    assert.equal(await by('story-voice-speak').getAttribute('aria-pressed'), 'true', '短剧默认人物开口说')
    await snap('2-create')
    await create.locator('input[type=radio]').first().focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await by('story-voice-caption').getAttribute('aria-pressed'), 'true', '创意默认只上字幕')
    await page.keyboard.press('ArrowLeft')
    await by('story-wish').fill('被前任嘲笑')
    await page.evaluate(() => { window.__story.delay = 300 })
    assert.equal(await by('story-language').inputValue(), 'vi', '默认店铺市场的语言')
    await by('story-language').selectOption('th')
    await by('story-genre').selectOption('office')
    await by('story-think').dblclick()
    await create.waitFor({ state: 'detached' })
    assert.deepEqual((await calls('create')).slice(1), [['create', { kind: 'drama', voice: 'speak', language: 'th', genre: 'office', productId: 'p1', wish: '被前任嘲笑' }]], '连点只建一条')
    assert.equal(await by('story-running').locator('[data-job-id="new"]').count(), 1)

    /* ---------- 挑点子 ---------- */
    await by('story-look').locator('[data-job-id="pick"] [data-testid="story-open"]').click()
    const dialog = by('story-ideas-dialog')
    await dialog.waitFor()
    assert.ok((await dialog.innerText()).includes('约 8 张图、5 段视频 · 约 ¥2.3'), await dialog.innerText())
    await snap('3-ideas')
    await dialog.locator('input').first().focus()
    await page.keyboard.press('ArrowRight')
    assert.ok(await dialog.locator('input').nth(1).isChecked())
    await by('story-choose').click()
    await by('story-project').waitFor()
    assert.deepEqual(await calls('choose'), [['choose', 'pick', 'i2']])

    /* ---------- 看分镜 ---------- */
    await page.evaluate(() => { window.__story.delay = 0 })
    await reopen('board')
    await by('story-shot').first().waitFor()
    await snap('4-board')
    const line = by('story-line-zh').first()
    await line.fill('一个人吃饭，真倒霉')
    assert.ok(await by('story-shoot').isDisabled(), '没存好不能拍')
    await page.screenshot({ path: join(out, '4b-board-typing.png') })
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.waitForTimeout(500)
    assert.equal(await line.inputValue(), '一个人吃饭，真倒霉', '定时刷新不冲掉正在打的字')
    await page.evaluate(() => { window.__story.fail = '翻译没有回答' })
    await by('story-line-save').click()
    await page.getByText('没存上，再存一次').waitFor()
    assert.equal(await line.inputValue(), '一个人吃饭，真倒霉', '没存上字还在')
    await page.evaluate(() => { window.__story.fail = '' })
    await by('story-line-save').click()
    await page.waitForFunction(() => document.querySelector('[data-testid="story-line-text"]').value.startsWith('[vi]'))
    assert.deepEqual((await calls('saveLines')).at(-1), ['saveLines', 'board', [{ shotId: 's1', zh: '一个人吃饭，真倒霉' }]], '只交改过的那一句')
    assert.equal(await page.getByText('没存上，再存一次').count(), 0, '存上了就不再提示没存上')
    await by('story-line-text').nth(1).fill('Xin chào')
    await page.locator('h1').click()
    await page.waitForTimeout(200)
    assert.deepEqual((await calls('saveLines')).at(-1), ['saveLines', 'board', [{ shotId: 's2', text: 'Xin chào' }]], '离开就存')
    await by('story-line-text').nth(2).fill('')
    await page.locator('h1').click()
    await page.getByText('台词不能空着').waitFor()
    await by('story-line-text').nth(2).fill('Có chứ. Em tự tặng cho mình.')
    await page.locator('h1').click()
    await by('story-cast-change').click()
    await by('story-cast-option').nth(1).click()
    await by('story-cast-note').fill('短头发')
    assert.ok((await by('story-cast-warn').innerText()).includes('3 个镜头，约 ¥0.5'), await by('story-cast-warn').innerText())
    await snap('4c-cast', [SIZES[0], SIZES[3]])
    await by('story-cast-go').click()
    await by('story-cast-dialog').waitFor({ state: 'detached' })
    assert.deepEqual(await calls('redrawCast'), [['redrawCast', 'board', 'c2', '短头发']])
    assert.ok((await by('story-summary').innerText()).includes('正在重画'))
    assert.ok(await by('story-shoot').isDisabled())
    await reopen('board')
    await by('story-redraw').nth(3).click()
    await page.locator('[data-testid="ask-dialog"] input').fill('手再近一点')
    await page.locator('[data-testid="ask-dialog"] .vg-btn--primary').click()
    await page.waitForTimeout(200)
    assert.deepEqual(await calls('redrawShot'), [['redrawShot', 'board', 's4', '手再近一点']])
    await reopen('board')
    await by('story-shoot').dblclick()
    await page.waitForTimeout(200)
    assert.equal((await calls('shoot')).length, 1)
    await reopen('board')
    await by('story-back-ideas').click()
    await page.locator('[data-testid="ask-dialog"] .vg-btn--danger').click()
    await dialog.waitFor()
    assert.deepEqual(await calls('backToIdeas'), [['backToIdeas', 'board']])
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })

    /* ---------- 各种状态 ---------- */
    for (const [name, id] of [['5-creative', 'creative'], ['5b-two', 'two'], ['6-doubt', 'doubt'], ['7-six', 'six'], ['8-draw', 'draw'], ['8b-write', 'write'], ['9-film', 'film'], ['9b-redraw', 'redraw'], ['10-failed', 'failed']]) {
      await reopen(id)
      await snap(name, [SIZES[0], SIZES[2], SIZES[3]])
      if (id === 'doubt') assert.ok((await by('story-error').innerText()).includes('没重画成'))
    }
    // 拍到一半没成：还能改台词、重画、换人物、换点子
    assert.equal(await by('story-shoot').count(), 0, '这时开拍用「再做一次」')
    for (const id of ['story-redraw', 'story-cast-change', 'story-back-ideas', 'story-retry']) assert.ok(await by(id).first().isEnabled(), id)
    await by('story-line-text').first().fill('Mới')
    await page.locator('h1').click()
    await page.waitForTimeout(200)
    assert.deepEqual((await calls('saveLines')).at(-1), ['saveLines', 'failed', [{ shotId: 's1', text: 'Mới' }]])

    /* ---------- 看成片 ---------- */
    await reopen('review')
    await by('story-video').waitFor()
    assert.ok((await page.locator('.vg-page-head').innerText()).includes('18 秒 · 花了'))
    await snap('11-final')
    await by('story-lines').click()
    const lines = by('story-lines-dialog')
    await lines.waitFor()
    assert.ok(await by('story-lines-save').isDisabled())
    await by('story-lines-zh').nth(1).fill('怎么还是一个人？')
    await snap('12-lines', [SIZES[0], SIZES[2], SIZES[3]])
    await by('story-lines-save').click()
    await lines.waitFor({ state: 'detached' })
    assert.deepEqual((await calls('saveLines')).at(-1), ['saveLines', 'review', [{ shotId: 's2', zh: '怎么还是一个人？' }]])
    await by('story-approve').dblclick()
    await by('story-approved').waitFor()
    assert.equal((await calls('approve')).length, 1)
    assert.equal(await by('story-publish').count(), 1)
    await page.waitForTimeout(4300)
    await snap('13-approved', [SIZES[0], SIZES[2]])
    await by('story-reshoot').nth(1).click()
    await page.screenshot({ path: join(out, '14-reshoot-ask.png') })
    await page.locator('[data-testid="ask-dialog"] .vg-btn--primary').click()
    await page.waitForTimeout(300)
    assert.deepEqual(await calls('reshoot'), [['reshoot', 'review', 's2']])
    await reopen('reshoot')
    await snap('15-reshooting', [SIZES[0], SIZES[2]])
    await reopen('reshootFailed')
    assert.ok((await by('story-error').innerText()).includes('还用原来那段'))
    await snap('15b-reshoot-failed', [SIZES[0]])

    /* ---------- 空、读不出来、别的语言 ---------- */
    await setJobs()
    await go('/story')
    await by('story-empty-create').waitFor()
    await snap('16-empty', [SIZES[0], SIZES[3]])
    await go('/story/none')
    assert.ok((await page.locator('.vg-empty').innerText()).includes('这条已经不在了'))
    await page.evaluate(() => { window.__story.listFail = true })
    await go('/story')
    await page.getByText('没读出来').waitFor()
    await page.evaluate(() => { window.__story.listFail = false })
    await page.locator('.locale-select__control').selectOption('vi-VN')
    await page.waitForTimeout(500)
    await reopen('board')
    await snap('17-vi-board', [SIZES[0], SIZES[2]])
    await reopen('review')
    await snap('17-vi-final', [SIZES[0], SIZES[2]])
    await setJobs('pick', 'film', 'draw', 'd1', 'd2', 'failed')
    await go('/story')
    await snap('17-vi-list', [SIZES[0], SIZES[2]])
    assert.deepEqual(errors, [])
    console.log('story-video UI e2e OK', out)
  } finally {
    await app?.close().catch(() => undefined)
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
