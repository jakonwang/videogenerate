/**
 * 竞店分析：在真实桌面端里走一遍「继续分析 → AI 分三章写单店报告再写总结 → 对比 → 看报告」。
 * 不连 FastMoss：两家店读到的数据提前放进数据目录，AI 模型用本地模拟服务。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/shop-battle.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const RUN_ID = 'run-e2e'
const SHOPS = [
  { sellerId: '7494530469060904972', name: 'De Coco', sold: 1103328, amount: 313310288972 },
  { sellerId: '7496267597483510729', name: 'Thanh Phương Jewelry', sold: 424625, amount: 45046786581 },
]

const PRODUCT_ID = '1738717140866860044'

function capturesFor(shop) {
  const trend = Array.from({ length: 120 }, (_, index) => ({ dt: new Date(Date.UTC(2026, 7, 15 + index)).toISOString().slice(0, 10), inc_sold_count: 100 + index, inc_sale_amount: (100 + index) * 300000, inc_live_count: 3, inc_aweme_count: 5, inc_author_count: 1 }))
  const product = { id: PRODUCT_ID, title: `${shop.name} DREAM HOTEL 爆款套装`, img: 'https://example.invalid/a.webp', price: '335,000 ₫', ori_price: '670,000 ₫', ctime: '2026-11-25 20:16:31', crate: '-', off_shelves: 0, total_author_count: 41, relate_video_count: 158, relate_live_count: 59, sold_count: 9225, sale_amount: 3090375000, category_name_l3: ['首饰套装'] }
  return [
    { name: 'baseInfo', params: {}, data: { shop_name: shop.name, ctime: '2022-08-17', mtime: '2026-12-13 19:38:19', shop_category_name: '时尚配件', currency: 'VND' } },
    { name: 'base', params: {}, data: { sold_count: shop.sold, sale_amount: shop.amount, product_count: 303, total_product_count: 1384, author_count: 3993, live_count: 7796, video_count: 14578, currency: 'VND', shop_rate: { shop_rating: 4.9, delivery_rate: '100%', response_rate: '100%', positive_feedback_rate: '98%' } } },
    { name: 'recentData', params: { start_date: '2022-08-17', end_date: '2026-12-12' }, data: { list: { trend } } },
    { name: 'goods', params: { d_type: '28', date_type: '-1', page: '1' }, data: { product_list: [product] } },
    { name: 'goods', params: { d_type: '-1', date_type: '-1', page: '1' }, data: { product_list: [{ ...product, sold_count: 11786, sale_amount: 3961048794 }] } },
    { name: 'product.base', params: { product_id: PRODUCT_ID }, data: { product: { sold_count: 11786, sale_amount: 3961048794, author_count: 41, aweme_count: 158, live_count: 59 } } },
    { name: 'product.overview', params: { product_id: PRODUCT_ID, d_type: '28' }, data: { overview: { sold_count: 9225 }, channel_distribution: { units_sold: { list: [{ source: 'common.goods.product_card', propotion: '84.2%' }, { source: 'common.goods.shop_account', propotion: '13.59%' }, { source: 'common.goods.affiliate', propotion: '2.21%' }] } } } },
    { name: 'saleAnalysis', params: { d_type: '28' }, data: { channel: [{ name: '直播', rate: '58.1%' }] } },
  ]
}

function startMock() {
  // busyOnce：模拟 AI 服务一时忙不过来（应当自动重试）；rejectContent：模拟某一章一直写不出来（应当只重写这一章）
  const calls = { chapters: 0, summary: 0, compare: 0, directions: 0, prompts: [], busy: 0, rejected: 0, rejectContent: true }
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      if (!req.url.endsWith('/v1/chat/completions')) { res.statusCode = 404; return res.end('{}') }
      const name = body.includes('Thanh Phương') ? 'Thanh Phương Jewelry' : 'De Coco'
      const isChapter = body.includes('要拆解的店铺') && !body.includes('已经写好的各章拆解')
      if (isChapter && body.includes('逐月合计') && name === 'De Coco' && !calls.busy) {
        calls.busy += 1
        res.statusCode = 503
        return res.end('busy')
      }
      if (isChapter && body.includes('直播打法') && name !== 'De Coco' && calls.rejectContent) {
        calls.rejected += 1
        res.statusCode = 400
        return res.end('{"error":"bad request"}')
      }
      calls.prompts.push(body)
      let content
      if (body.includes('可以切进去的方向')) {
        calls.directions += 1
        const direction = (title, low, high, confidence) => ({
          title, why: `De Coco 占住四叶草礼盒，${title}没人做透`, priceLow: low, priceHigh: high, evidence: ['差异礼盒', '商品卡 84%'], confidence,
          tags: { elements: ['礼盒套装', '贝母'], colors: ['玫瑰金'], craft: [], style: ['精致送礼'], avoid: ['四叶草（De Coco 已占住）'] },
          keyword: '饰品礼盒套装 项链手链', sampleIds: [PRODUCT_ID, '999'],
        })
        content = JSON.stringify({ directions: [direction('非四叶草礼盒', 220000, 300000, '高'), direction('中段银饰', 16, 20, '中'), direction('常青礼赠', 150000, 220000, '待验证')] })
      } else if (body.includes('已经写好的各章拆解')) {
        calls.summary += 1
        content = JSON.stringify({
          headline: `${name} 靠送礼场景和每天直播做起来`,
          keyPoints: ['体量：累计销量超过 40 万件', '常态靠直播：直播占销量 58.1%'],
          loop: [{ title: '只做送礼', detail: '每款都有一个送礼理由' }, { title: '节点上新', detail: '节前两到三周上架' }, { title: '直播承接', detail: '每天自营直播' }],
          weaknesses: ['爆款寿命短：只有 3 到 6 个月，节后可以抢它的位置'],
          limits: ['销量是估算值'],
          card: { priceBand: name === 'De Coco' ? '29–35 万盾' : '15 万盾', mainChannel: '直播 58%', commission: name === 'De Coco' ? '5%' : '11–12.5%', holds: '节日礼盒', gap: '20 万盾以下没有套装' },
        })
      } else if (body.includes('要拆解的店铺')) {
        calls.chapters += 1
        if (body.includes('爆款逐个资料')) {
          content = JSON.stringify({
            sections: [{ title: '选品方向', lead: '只做能直接送人的款', points: ['爆款套装近 28 天 9225 件'], table: { head: ['商品', '近 28 天销量'], rows: [['爆款套装', '9225']] } }],
            teardowns: [{ productId: PRODUCT_ID, name: 'DREAM HOTEL 七件套', tag: '圣诞倒数礼盒', points: ['款式：酒店造型礼盒', '打法：商品卡占销量 84.2%'] }],
          })
        } else if (body.includes('逐月合计')) {
          content = JSON.stringify({ sections: [{ title: '发展阶段', lead: '四个月连涨', points: ['起量（2026-08 到 2026-12）：月销量从 2000 件涨到 6000 件'] }] })
        } else {
          content = JSON.stringify({ sections: [{ title: '成交渠道', lead: '常态靠直播', points: ['直播占销量 58.1%'] }] })
        }
      } else {
        calls.compare += 1
        content = JSON.stringify({ summary: '两家店各占一个价位', matrix: { head: ['对比的方面', 'De Coco', 'Thanh Phương Jewelry'], rows: [['价位', '29–35 万盾', '15 万盾'], ['达人与佣金', '佣金 5%', '佣金 11–12.5%'], ['最大的破绽', '20 万盾以下没有套装', '没有礼盒']] }, insights: ['佣金：De Coco 佣金 5%，Thanh Phương 给到 12.5%'], openSlots: ['16–20 万盾带礼盒的套装没人做透'] })
      }
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }))
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, calls, close: () => new Promise((done) => server.close(done)) })))
}

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'klipmill-shop-battle-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(repo, 'test', 'artifacts', 'shop-battle')
  await mkdir(shots, { recursive: true })
  await mkdir(join(dataDir, 'shop-battle', 'captures', RUN_ID), { recursive: true })
  const now = Date.now()
  await writeFile(join(dataDir, 'shop-battle', 'runs.json'), JSON.stringify([{
    id: RUN_ID, title: SHOPS.map((shop) => shop.name).join('、'), region: 'VN', status: 'running', stageText: '正在读数据',
    shops: SHOPS.map((shop) => ({ sellerId: shop.sellerId, name: shop.name, region: 'VN', status: 'capturing', stageText: '正在打开店铺页', missing: ['达人榜'] })),
    createdAt: now, updatedAt: now,
  }]))
  for (const shop of SHOPS) await writeFile(join(dataDir, 'shop-battle', 'captures', RUN_ID, `${shop.sellerId}.json`), JSON.stringify(capturesFor(shop)))

  const mock = await startMock()
  const errors = []
  let app
  try {
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: repo, env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir } })
    const page = await app.firstWindow()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 960 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    // 测试里不连 FastMoss：登录状态固定成未登录
    await app.evaluate(({ ipcMain }) => {
      for (const channel of ['shopBattle:status', 'shopBattle:checkLogin']) {
        ipcMain.removeHandler(channel)
        ipcMain.handle(channel, async () => ({ loggedIn: false, checkedAt: Date.now() }))
      }
    })
    await page.evaluate(async ({ port }) => {
      await window.api.clone.setModelCredentials({ chatProviderPrimary: 'grsai', grsaiApiKey: 'test-key', grsaiHost: `http://127.0.0.1:${port}`, grsaiAnalysisModel: 'mock-chat' })
    }, { port: mock.port })

    // 1. 选品中心 → 竞店拆解：首页是拆解记录
    await page.evaluate(() => { window.location.hash = '#/product-research' })
    await page.locator('[data-testid="pr-tab-battle"]').click()
    await page.locator('[data-testid="sb-panel"]').waitFor()
    // 先看到拆解记录，点「新建拆解」才填店铺
    await page.locator('[data-testid="sb-run"]').waitFor()
    await page.screenshot({ path: join(shots, '0-records.png') })
    await page.locator('[data-testid="sb-new"]').click()
    await page.locator('[data-testid="sb-login"]').filter({ hasText: '登录 FastMoss' }).waitFor()
    assert.equal(await page.locator('[data-testid="sb-start"]').isDisabled(), true, '没加店铺时不能开始')
    await page.screenshot({ path: join(shots, '1-home.png') })

    // 2. 贴 FastMoss 店铺链接直接添加，不用搜索
    await page.locator('[data-testid="sb-input"]').fill('https://www.fastmoss.com/zh/shop-marketing/detail/7494530469060904972')
    await page.locator('[data-testid="sb-find"]').click()
    await page.locator('.sb-picked__item').waitFor()
    assert.equal(await page.locator('[data-testid="sb-start"]').isDisabled(), false)

    // 3. 上次没跑完的记录：软件重启后标成「未跑完」，点继续接着跑
    await page.getByRole('button', { name: '拆解记录', exact: true }).click()
    const row = page.locator('[data-testid="sb-run"]')
    await row.filter({ hasText: '未跑完' }).waitFor()
    await row.click()
    await page.locator('[data-testid="sb-resume"]').click()
    // 第一遍：De Coco 有一章先碰上「服务忙」，自动重试后写完；Thanh Phương 的「流量与内容」一章一直被拒，这家店失败
    const failedRow = page.locator('[data-testid="sb-shops"] tr').filter({ hasText: 'Thanh Phương' })
    await failedRow.getByText('HTTP 400').waitFor({ timeout: 90_000 })
    await page.locator('[data-testid="sb-resume"]').waitFor()
    assert.equal(mock.calls.busy, 1, '服务忙的那一次要自动重试')
    assert.equal(mock.calls.rejected, 1, '请求被拒不是临时故障，不重试')
    assert.equal(mock.calls.chapters, 5, '第一遍：De Coco 三章 + Thanh Phương 写成两章')
    assert.equal(mock.calls.summary, 1)
    assert.equal(await page.locator('[data-testid="sb-compare"]').count(), 0, '只有一家成功时不对比')
    // 第二遍点「继续」：写好的两章不重写，只补那一章，再写总结和对比
    mock.calls.rejectContent = false
    await page.locator('[data-testid="sb-resume"]').click()
    await page.locator('[data-testid="sb-compare"]').waitFor({ timeout: 60_000 })
    await page.locator('[data-testid="sb-compare"]').getByText('16–20 万盾带礼盒的套装没人做透').waitFor()
    assert.equal(mock.calls.chapters, 6, '每家店分三章写；第二遍只补了一章')
    assert.equal(mock.calls.summary, 2, '每家店写一次总结')
    assert.equal(mock.calls.compare, 1)
    assert.ok(mock.calls.prompts[0].includes('没有读到'), '缺的板块要告诉 AI')
    assert.ok(mock.calls.prompts.every((prompt) => !prompt.includes('example.invalid')), '图片地址不发给 AI')
    assert.ok(mock.calls.prompts.some((prompt) => prompt.includes('2026-08,17,')), '逐月合计由程序算好再给 AI')
    const compareText = await page.locator('[data-testid="sb-compare"]').innerText()
    for (const text of ['29–35 万盾', '15 万盾', '11–12.5%', '20 万盾以下没有套装']) assert.ok(compareText.includes(text), `对比表缺 ${text}`)
    const shopsText = await page.locator('[data-testid="sb-shops"]').innerText()
    assert.ok(shopsText.includes('110.33 万') && shopsText.includes('3133.10 亿盾'), '累计销量和销售额直接来自店铺概况')
    const numbersText = await page.locator('[data-testid="sb-numbers"]').innerText()
    for (const text of ['累计销售额', '3133.10 亿盾', '450.47 亿盾', '历史最高月', '2026-11', '最近一个整月']) assert.ok(numbersText.includes(text), `数字对比缺 ${text}`)
    assert.equal(await page.locator('[data-testid="sb-matrix"] tbody tr').count(), 3, '打法对比一个方面一行')
    assert.ok(mock.calls.prompts.some((prompt) => prompt.includes('它是怎么做起来的：只做送礼')), '对比时把每家店的增长路径给 AI')
    assert.ok(shopsText.includes('没读到'), '没读到的板块要标出来')
    await page.screenshot({ path: join(shots, '2-compare.png'), fullPage: true })

    // 3b. 定方向 → 挑货源：报告和对比写完自动整理出 3 个方向；第二遍有新报告，方向按新内容重写
    assert.equal(mock.calls.directions, 2, '每一遍写出新报告后都整理一次方向')
    const direction = page.locator('[data-testid="sb-direction"]')
    await direction.locator('[data-testid="sb-direction-card"]').nth(2).waitFor()
    assert.equal(await direction.locator('[data-testid="sb-direction-card"]').count(), 3)
    const cardsText = await direction.innerText()
    for (const text of ['推荐 · 方向 A', '非四叶草礼盒', '22–30 万盾', '16–20 万盾', '待验证']) assert.ok(cardsText.includes(text), `方向卡片缺 ${text}`)
    assert.ok(mock.calls.prompts.some((prompt) => prompt.includes('可以切进去的方向') && prompt.includes('16–20 万盾带礼盒的套装没人做透') && prompt.includes(PRODUCT_ID)), '整理方向时要给 AI 对比的空位和热销商品')
    await direction.locator('[data-testid="sb-direction-card"]').nth(1).click()
    await direction.locator('[data-testid="sb-direction-edit"]').getByText('方向 B · 中段银饰').waitFor()
    assert.equal(await direction.locator('[data-testid="sb-direction-sample"].is-on').count(), 1, '不认识的商品 ID 不当参考图')
    const cap = await direction.locator('[data-testid="sb-direction-cap"]').innerText()
    assert.match(cap, /^\d+(\.\d)? 元$/, `进价上限由程序算：${cap}`)
    await direction.locator('[data-testid="sb-direction-keyword"]').fill('银手链 中段 简约')
    await page.screenshot({ path: join(shots, '2b-direction.png'), fullPage: true })
    await direction.locator('[data-testid="sb-direction-go"]').click()
    const origin = page.locator('[data-testid="sp-origin"]')
    await origin.waitFor()
    assert.ok((await origin.innerText()).includes('方向 B 中段银饰'), '挑货源页标出来源')
    const profiles = await page.evaluate(() => window.api.sourcingPick.listProfiles())
    const profile = profiles.find((item) => item.name === '竞店 · 中段银饰')
    assert.ok(profile, '选中的方向存成了选品画像')
    assert.ok(profile.maxPrice > 0, '画像带上进价上限')
    assert.deepEqual(profile.tags.avoid.map((tag) => tag.label), ['四叶草（De Coco 已占住）'])
    assert.equal(await page.locator('[data-testid="sp-1688-input"]').inputValue(), '银手链 中段 简约', '1688 搜索词已填好')
    await page.locator('[data-testid="sp-origin-back"]').click()
    await direction.waitFor()
    await direction.locator('[data-testid="sb-direction-card"]').nth(1).getByText('已选').waitFor()
    const afterBack = JSON.parse(await readFile(join(dataDir, 'shop-battle', 'runs.json'), 'utf8'))
    assert.equal(afterBack[0].direction.chosen.directionId, 'B')
    assert.equal(afterBack[0].direction.chosen.keyword, '银手链 中段 简约')

    // 4. 看单店报告
    await page.locator('[data-testid="sb-open-report"]').first().click()
    const report = page.locator('[data-testid="sb-report"]')
    await report.getByText('靠送礼场景和每天直播做起来').waitFor()
    // 报告是 6 个标签页的看板：逐页点开检查
    const tabText = async (label) => {
      await report.locator('.sbr-tabs button', { hasText: label }).click()
      await page.waitForTimeout(150)
      return report.innerText()
    }
    const expectIn = (text, words, where) => { for (const word of words) assert.ok(text.includes(word), `${where}缺 ${word}`) }
    expectIn(await tabText('店铺概览'), ['核心洞察', '靠送礼场景和每天直播做起来', '累计销售额', '它是怎么做起来的', '节点上新', '核心结论'], '店铺概览')
    expectIn(await tabText('销售趋势'), ['月度销售额', '年度表现', 'AI 解读', '发展阶段'], '销售趋势')
    assert.equal(await report.locator('[data-testid="sb-chart"] .sbt__col').count(), 5, '每个月一根柱子')
    expectIn(await tabText('选品与定价'), ['商品价格对比', '热销款成交均价'], '选品与定价')
    expectIn(await tabText('爆款拆解'), ['DREAM HOTEL 七件套', '圣诞倒数礼盒', '商品卡占销量 84.2%', '爆款要素'], '爆款拆解')
    assert.equal(await report.locator('[data-testid="sb-teardown"]').count(), 1)
    expectIn(await tabText('流量与达人'), ['AI 解读：流量从哪来'], '流量与达人')
    await report.locator('.sbr-tabs button', { hasText: '机会分析' }).click()
    await report.locator('.sbr-limits summary').click()
    expectIn(await report.innerText(), ['优先建议', '竞争机会', '爆款寿命短', '数据来源与局限', '没有读到'], '机会分析')
    // 导出 PDF：替换保存对话框，检查生成的文件是多页 PDF
    const pdfPath = join(root, 'report.pdf')
    await app.evaluate(({ dialog, shell }, file) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: file }); shell.showItemInFolder = () => undefined }, pdfPath)
    await report.locator('[data-testid="sb-report-export"]').click()
    await report.locator('.sbr-export-msg', { hasText: '已导出' }).waitFor({ timeout: 60_000 })
    const pdf = await readFile(pdfPath)
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-', '导出的是 PDF')
    assert.ok((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length >= 4, '6 个标签页依次排开，至少 4 页')
    await report.locator('[data-testid="sb-report-back"]').click()
    await page.locator('[data-testid="sb-compare"]').waitFor()
    await page.locator('[data-testid="sb-open-report"]').first().click()
    await report.waitFor()
    await page.screenshot({ path: join(shots, '3-report.png'), fullPage: true })

    const saved = JSON.parse(await readFile(join(dataDir, 'shop-battle', 'runs.json'), 'utf8'))
    assert.equal(saved[0].status, 'done')
    assert.equal(saved[0].shops.every((shop) => shop.status === 'done' && shop.report), true)
    assert.deepEqual(errors, [])
    console.log('shop-battle e2e ok, screenshots:', shots)
  } finally {
    await app?.close().catch(() => undefined)
    await mock.close()
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
