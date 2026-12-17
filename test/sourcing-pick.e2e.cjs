/**
 * 按爆款挑货源：在真实桌面端里走一遍「画像 → 飞书货源 → 预筛/同图合并 → AI 评分 → 取前 N / 最爆 → 导出 / 回写飞书 / 加入选品」。
 * 飞书开放平台和 AI 模型都用本地模拟服务，不花钱也不碰真实表格。
 * Usage: npx electron-vite build && node test/sourcing-pick.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const { existsSync } = require('node:fs')
const { mkdir, mkdtemp, readFile, rm, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const sharp = require('sharp')
const XLSX = require('xlsx')
const { _electron: electron } = require('playwright')

const COLORS = ['#e11d48', '#7c3aed', '#2563eb', '#16a34a', '#f59e0b', '#db2777', '#0891b2', '#65a30d', '#9333ea', '#ea580c']

async function ring(index) {
  const color = COLORS[index % COLORS.length]
  const x = 40 + (index * 37) % 120
  const y = 40 + (index * 53) % 120
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240"><rect width="240" height="240" fill="#fff"/><circle cx="120" cy="120" r="70" fill="none" stroke="#bbb" stroke-width="10"/><circle cx="${x}" cy="${y}" r="${28 + (index % 4) * 6}" fill="${color}"/><rect x="${200 - x}" y="${y}" width="40" height="${20 + index * 3}" fill="#111"/></svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toBuffer()
}

/** 12 条货源：#9 超价，#10 排除厂家，#11 和 #0 同图但更贵 */
function records(port) {
  const factories = ['十间首饰商行', '九好首饰商行', '银晶缘珠宝']
  return Array.from({ length: 12 }, (_, i) => ({
    record_id: `rec${i}`,
    fields: {
      商品名称: [{ type: 'text', text: `戒指 ${i}` }],
      单价: i === 9 ? 7.4 : i === 11 ? 4.9 : 3 + (i % 5) * 0.4,
      厂家: i === 10 ? '喜凰银饰厂' : factories[i % 3],
      图片: [{ file_token: `img${i === 11 ? 0 : i}`, name: `${i}.jpg`, type: 'image/jpeg', url: `http://127.0.0.1:${port}/open-apis/drive/v1/medias/img${i === 11 ? 0 : i}/download` }],
      链接: { link: `https://detail.1688.com/offer/${i}.html`, text: '链接' },
      数量: i < 3 ? 5 : null,
      是否购买: i < 3 ? '是' : null,
    },
  }))
}

async function startMock() {
  const images = await Promise.all(Array.from({ length: 11 }, (_, i) => ring(i)))
  const calls = { chat: 0, score: 0, profile: 0, updates: [], downloads: 0, justone: {} }
  let rows = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      const url = new URL(req.url, 'http://x')
      const json = (data) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)) }
      const ok = (data) => json({ code: 0, msg: 'success', data })
      const p = url.pathname
      if (p.endsWith('/v1/chat/completions')) {
        calls.chat += 1
        let content
        if (body.includes('爆款画像')) {
          calls.score += 1
          const ks = [...body.matchAll(/候选 #(\d+)：戒指 (\d+)/g)].map((m) => ({ k: Number(m[1]), n: Number(m[2]) }))
          content = JSON.stringify({ items: ks.map(({ k, n }) => ({ k, element: 40 - n * 3, finesse: 24 - n, tags: n % 2 ? ['蝴蝶结', '粉'] : ['蝴蝶', '锆石'], category: n % 2 ? '蝴蝶结' : '蝴蝶', reason: `戒指 ${n} 像样图` })) })
        } else {
          calls.profile += 1
          content = JSON.stringify({ elements: ['蝴蝶', '蝴蝶结', '四叶草'], colors: ['粉', '紫'], craft: ['锆石微镶', '开口可调'], style: ['精致小巧'], avoid: ['素圈'] })
        }
        return json({ choices: [{ message: { role: 'assistant', content } }] })
      }
      // ---- 模拟 JustOneAPI（1688 / 抖音电商）
      if (p.startsWith('/api/')) {
        calls.justone[p] = (calls.justone[p] || 0) + 1
        assert.equal(url.searchParams.get('token'), 'jo-test')
        const base = `http://127.0.0.1:${server.address().port}`
        if (p === '/api/taobao/search-item-list/v1') {
          assert.equal(url.searchParams.get('sort'), '_sale')
          return json({ code: 0, data: { code: 'SUCCESS', model: { page: { pageNo: 1, totalPages: 3 }, itemList: Array.from({ length: 10 }, (_, i) => ({
            itemId: 9100 + i, itemName: `淘宝戒指 ${i}`, priceZKYuanDouble: 9.9 + i, picUrlFull: `${base}/img/${i}.jpg`, orderPayUV: ['1000+', '2万+', '300+', '50'][i % 4], shopName: `淘宝店 ${i}`,
          })) } } })
        }
        if (p === '/api/douyin-ec/search-item-list/v1') {
          return json({ code: 0, data: { has_more: true, total: 300, extra: { search_id: 's1' }, summary_promotions: Array.from({ length: 8 }, (_, i) => ({
            product_id: `dy${i}`,
            base_model: {
              product_info: { name: `抖音爆款戒指 ${i}`, main_img: { url_list: [`${base}/img/${i}.jpg`] }, month_sale: { origin: [1200, 56000, 800, 23000, 4100, 990, 15000, 300][i] } },
              marketing_info: { price_desc: { price: { origin: 1990 + i * 100 } } },
              shop_info: { shop_name: `抖音小店 ${i}` },
            },
          })) } })
        }
        if (p === '/api/douyin-ec/get-shop-item-list/v1') {
          const shopId = url.searchParams.get('shopId')
          const pageNo = Number(url.searchParams.get('page') || 1)
          const count = pageNo === 1 ? 20 : 10
          return json({ code: 0, data: { shop_id: shopId, page: pageNo, total: 30, total_pages: 2, products: Array.from({ length: count }, (_, i) => {
            const n = (pageNo - 1) * 20 + i
            return { product_id: `dy${shopId}-${n}`, title: `抖店戒指 ${shopId}-${n}`, price: 19.9 + n, cover: `${base}/img/${n % 11}.jpg`, month_sales: 5000 - n * 10 }
          }) } })
        }
        if (p === '/api/taobao/get-item-detail/v7') {
          // 线上 v7 不稳：第一次模拟采集失败（不收费），要自动换 v6
          return json({ code: 301, message: 'collect failed', data: null })
        }
        if (p === '/api/taobao/get-item-detail/v6') {
          assert.equal(url.searchParams.get('itemId'), '712345678901')
          return json({ code: 0, data: { item: { itemId: '712345678901', title: '某款', images: ['https://img.alicdn.com/imgextra/i3/555555/O1CN01abc.jpg'] }, seller: { shopId: '66', shopName: '某某淘宝店', sellerId: '' } } })
        }
        if (p === '/api/taobao/get-shop-item-list/v3') {
          assert.equal(url.searchParams.get('userId'), '555555', '卖家 ID 从图片地址里取')
          assert.equal(url.searchParams.get('shopId'), '66')
          assert.equal(url.searchParams.get('sort'), 'sales')
          return json({ code: 0, data: { hasNextPage: 'false', items: Array.from({ length: 12 }, (_, i) => ({
            itemId: String(8800 + i), title: `淘店耳环 ${i}`, price: (12 + i).toFixed(2), picUrl: null, imgUrl: `//g.search1.alicdn.com/img/bao/uploaded/i4/${i}.jpg`, totalSold: '1000+',
          })) } })
        }
        if (p === '/api/1688/search-item-list/v2') {
          const pageNo = Number(url.searchParams.get('page') || 1)
          assert.equal(url.searchParams.get('pageSize'), '20', '1688 每页最多 20')
          // calls.cutAt：从这一页起点数不足（不是临时失败，重试也没用）
          if (calls.cutAt && url.searchParams.get('keyword') === '项链' && pageNo >= calls.cutAt) return json({ code: 999, message: '点数不足', data: null })
          // calls.slow：模拟店里货很多、每页要读一会儿，用来测补读中途能停
          const reply = () => json({ code: 0, data: { page: pageNo, total_count: calls.slow ? 5000 : 150, has_next_page: calls.slow || pageNo < 8, items: Array.from({ length: 20 }, (_, i) => {
            const n = (pageNo - 1) * 20 + i
            return { item_id: 7000 + n, title: `戒指 ${n}`, price: (2 + (n % 30) / 10).toFixed(2), img: `${base}/img/${n % 11}.jpg`, product_url: `https://detail.1688.com/offer/${7000 + n}.html`, sale_info: { sale_quantity_int: 1000 - n }, shop_info: { company_name: `义乌饰品厂 ${n % 4}` } }
          }) } })
          if (calls.slow) return void setTimeout(reply, 300)
          return reply()
        }
        return json({ code: 300, message: 'not mocked', data: null })
      }
      const img = /^\/img\/(\d+)\.jpg$/.exec(p)
      if (img) {
        res.setHeader('Content-Type', 'image/jpeg')
        return res.end(images[Number(img[1]) % images.length])
      }
      if (p === '/open-apis/auth/v3/tenant_access_token/internal') return json({ code: 0, tenant_access_token: 't-mock', expire: 7200 })
      if (p.endsWith('/tables')) return ok({ items: [{ table_id: 'tblRing', name: '越南戒指' }], has_more: false })
      if (p.endsWith('/views')) return ok({ items: [{ view_id: 'vewCu', view_name: '铜' }], has_more: false })
      if (p.endsWith('/fields')) {
        return ok({ items: [
          { field_id: 'f1', field_name: '商品名称', type: 1 }, { field_id: 'f2', field_name: '单价', type: 2 }, { field_id: 'f3', field_name: '厂家', type: 1 },
          { field_id: 'f4', field_name: '图片', type: 17 }, { field_id: 'f5', field_name: '链接', type: 15 }, { field_id: 'f6', field_name: '数量', type: 2 },
          { field_id: 'f7', field_name: '是否购买', type: 3, property: { options: [{ name: '是' }, { name: '否' }] } },
        ], has_more: false })
      }
      if (p.endsWith('/records/batch_update')) {
        calls.updates.push(...JSON.parse(body).records)
        return ok({ records: [] })
      }
      if (p.endsWith('/records')) return ok({ items: rows, has_more: false, total: rows.length })
      const media = /\/medias\/img(\d+)\/download$/.exec(p)
      if (media) {
        assert.equal(req.headers.authorization, 'Bearer t-mock')
        calls.downloads += 1
        res.setHeader('Content-Type', 'image/jpeg')
        return res.end(images[Number(media[1])])
      }
      res.statusCode = 404
      res.end('{}')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  rows = records(port)
  return { server, calls, port }
}

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-sourcing-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'sourcing-pick')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  const samples = []
  for (const i of [0, 1, 2]) {
    const file = join(root, `sample${i}.jpg`)
    await writeFile(file, await ring(i))
    samples.push(file)
  }
  const mock = await startMock()
  const errors = []
  let app
  try {
    app = await electron.launch({
      args: [process.env.VG_E2E_MAIN || '.'],
      cwd: repo,
      env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir, KLIPMILL_FEISHU_API: `http://127.0.0.1:${mock.port}/open-apis`, KLIPMILL_JUSTONE_TOKEN: 'jo-test', KLIPMILL_JUSTONE_API: `http://127.0.0.1:${mock.port}` },
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 960 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await app.evaluate(({ ipcMain }, files) => {
      ipcMain.removeHandler('fs:pickFiles')
      ipcMain.handle('fs:pickFiles', async () => files)
    }, samples)
    await page.evaluate(async ({ port }) => {
      await window.api.clone.setModelCredentials({ chatProviderPrimary: 'grsai', grsaiApiKey: 'test-key', grsaiHost: `http://127.0.0.1:${port}`, grsaiAnalysisModel: 'mock-chat' })
    }, { port: mock.port })

    // 1. 选品 → 按爆款挑货源（没有记录时直接进新建）
    await page.evaluate(() => { window.location.hash = '#/product-research' })
    await page.locator('[data-testid="pr-tab-sourcing"]').click()
    await page.locator('[data-testid="sp-profile"]').waitFor()

    // 2. 画像：加样图 → AI 提炼 → 取消一个标签 → 硬条件
    await page.locator('[data-testid="sp-stepper"]').waitFor()
    await page.screenshot({ path: join(shots, '00-empty.png') })
    await page.locator('[data-testid="sp-add-sample"]').click()
    await page.locator('.sp-sample').nth(2).waitFor()
    await page.locator('[data-testid="sp-extract"]').click()
    await page.locator('.sp-tag', { hasText: '四叶草' }).waitFor()
    assert.equal(mock.calls.profile, 1)
    await page.locator('.sp-tag', { hasText: '四叶草' }).click()
    assert.equal(await page.locator('.sp-tag.is-on', { hasText: '四叶草' }).count(), 0)
    await page.getByPlaceholder('画像名称，如：越南戒指爆款').fill('越南戒指爆款')
    const conds = page.locator('.sp-field input')
    await conds.nth(0).fill('5')
    await conds.nth(1).fill('喜凰银饰厂')

    // 3. 飞书货源：没设应用时弹设置 → 填好后自动读取
    await page.locator('[data-testid="sp-feishu-url"]').fill('https://abc.feishu.cn/base/AppRing?table=tblRing&view=vewCu')
    await page.getByRole('button', { name: '读取' }).click()
    const dialog = page.locator('[data-testid="sp-feishu-dialog"]')
    await dialog.waitFor()
    await page.screenshot({ path: join(shots, '00-feishu-dialog.png') })
    await dialog.getByPlaceholder('cli_xxxxxxxx').fill('cli_test')
    await dialog.locator('input[type="password"]').fill('secret')
    await dialog.getByRole('button', { name: '保存' }).click()
    await page.locator('.sp-ok', { hasText: '越南戒指 › 铜' }).waitFor()
    assert.deepEqual(await page.locator('.sp-mini b').allInnerTexts(), ['12', '4', '12'])
    await page.locator('[data-testid="sp-estimate"]', { hasText: '剩 10 款' }).waitFor()
    await page.screenshot({ path: join(shots, '01-new.png'), fullPage: true })

    // 4. 开始挑款 → 结果页，等评完
    await page.locator('[data-testid="sp-start"]').click()
    await page.locator('[data-testid="sp-result"]').waitFor()
    await page.waitForFunction(() => !document.querySelector('[data-testid="sp-progress"] .prd-spin'), null, { timeout: 120_000 })
    const runs = await page.evaluate(() => window.api.sourcingPick.listRuns())
    const run = runs[0]
    assert.equal(run.status, 'done', run.error)
    assert.equal(run.total, 12)
    assert.equal(run.groups, 1)
    assert.equal(run.toScore, 9, '12 - over price - excluded factory - same image')
    assert.equal(run.scored, 9)
    assert.equal(mock.calls.score, 2, '9 items → 2 batches of 8')
    assert.equal(mock.calls.downloads, 10, 'over-price and excluded rows are not downloaded')
    const detail = await page.evaluate((id) => window.api.sourcingPick.getRun(id), run.id)
    const byRow = Object.fromEntries(detail.items.map((item) => [item.rowKey, item]))
    assert.equal(byRow.rec9.rejected, 'price')
    assert.equal(byRow.rec10.rejected, 'factory')
    assert.equal(byRow.rec11.rejected, 'duplicate')
    assert.equal(byRow.rec0.groupSize, 2, 'cheaper copy leads the group')
    assert.ok(byRow.rec0.score > byRow.rec8.score)
    assert.equal(await page.locator('[data-testid="sp-item"]').count(), 11, 'duplicates hidden under 全部')

    // 5. 取前 5 款 + 最爆 TOP 2
    await page.locator('.sp-wallbar input.sp-num').first().fill('5')
    await page.locator('[data-testid="sp-pick-top"]').click()
    await page.locator('.sp-selbar', { hasText: '已入选 5 款' }).waitFor()
    await page.locator('.sp-wallbar input.sp-num').nth(1).fill('2')
    await page.getByRole('button', { name: '标出最爆 TOP' }).click()
    await page.locator('.sp-rank', { hasText: 'TOP2' }).waitFor()
    await page.locator('.sp-chip', { hasText: '全部' }).click()
    await page.locator('[data-testid="sp-item"] .sp-item__img').first().hover()
    await page.locator('.sp-pop').waitFor()
    await page.screenshot({ path: join(shots, '02-result.png'), fullPage: true })

    // 6. 导出带图 Excel
    const file = await page.evaluate((id) => window.api.sourcingPick.exportExcel(id), run.id)
    const book = XLSX.read(await readFile(file.path))
    const sheet = book.Sheets[book.SheetNames[0]]
    const table = XLSX.utils.sheet_to_json(sheet, { header: 1 })
    assert.equal(table.length, 6)
    assert.equal(table[1][2], 'TOP1')
    assert.equal(table[1][7], 5)
    assert.ok(book.SheetNames[0] === '入选款')

    // 7. 回写飞书（取消其他「是」）
    await page.getByRole('button', { name: '回写飞书' }).click()
    await page.locator('.prd-dialog input[type="checkbox"]').check()
    await page.locator('.prd-dialog').getByRole('button', { name: '回写', exact: true }).click()
    await page.locator('.prd-toast', { hasText: '已回写飞书' }).waitFor()
    const picked = detail.items.length && (await page.evaluate((id) => window.api.sourcingPick.getRun(id), run.id)).items.filter((item) => item.picked).map((item) => item.rowKey)
    const set = mock.calls.updates.filter((u) => u.fields['是否购买'] === '是')
    assert.deepEqual(set.map((u) => u.record_id).sort(), [...picked].sort())
    assert.ok(set.every((u) => u.fields['数量'] === 5))
    const cleared = mock.calls.updates.filter((u) => u.fields['是否购买'] === null)
    assert.deepEqual(cleared.map((u) => u.record_id).sort(), ['rec0', 'rec1', 'rec2'].filter((id) => !picked.includes(id)).sort())

    // 8. 加入选品 → 跳到方案
    await page.getByRole('button', { name: '入选款加入选品' }).click()
    await page.waitForFunction(() => /#\/product-research\/[^/]+$/.test(window.location.hash))
    const schemes = await page.evaluate(() => window.api.productResearch.listSchemes())
    const scheme = schemes.find((item) => item.name.startsWith('挑款：'))
    assert.ok(scheme)
    assert.equal(scheme.candidateCount, 5)
    const state = await page.evaluate((id) => window.api.productResearch.getSchemeState(id), scheme.id)
    assert.equal(state.productEdits.filter((edit) => edit.kept).length, 5)
    const snapshot = await page.evaluate((id) => window.api.productResearch.snapshot(id), scheme.id)
    assert.ok(snapshot.results.filter((r) => r.schemeId === scheme.id).every((r) => r.imagePath && r.shopName))
    await page.screenshot({ path: join(shots, '03-research-scheme.png') })

    // 9. 记录列表
    await page.evaluate(() => { window.location.hash = '#/product-research' })
    await page.locator('[data-testid="pr-tab-sourcing"]').click()
    await page.locator('[data-testid="sp-run"]').first().waitFor()
    const row = page.locator('[data-testid="sp-run"]').first()
    assert.match(await row.innerText(), /已选 5 款，已进选品方案/)
    assert.equal(await row.locator('.spr-thumbs img').count(), 4)
    await page.screenshot({ path: join(shots, '04-runs.png') })
    // 费用收成一个小按钮，点开看明细
    await page.locator('[data-testid="sp-costbar"]').click()
    await page.locator('[data-testid="sp-cost-today"]').waitFor()
    await page.screenshot({ path: join(shots, '04-cost.png') })
    await page.locator('.sp-fee__mask').click()
    // 「看已选」直接到入选的款
    await page.locator('[data-testid="sp-run-picked"]').click()
    await page.locator('[data-testid="sp-item"]').nth(4).waitFor()
    assert.equal(await page.locator('[data-testid="sp-item"]').count(), 5)
    await page.getByRole('button', { name: '挑款记录', exact: true }).click()
    // 照这次再挑一次：画像和货源都带过来，不自动读
    const more = async (name) => {
      await page.locator('[data-testid="sp-run-more"]').first().click()
      await page.locator(`[data-testid="${name}"]`).click()
    }
    await more('sp-run-again')
    await page.waitForFunction(() => /AppRing/.test(document.querySelector('[data-testid="sp-feishu-url"]')?.value || ''))
    assert.equal(await page.getByPlaceholder('画像名称，如：越南戒指爆款').inputValue(), '越南戒指爆款')
    await page.getByRole('button', { name: '← 挑款记录' }).click()
    // 改名、搜索
    await more('sp-run-rename')
    await page.locator('.prd-dialog input').fill('秋季小戒指')
    await page.locator('.prd-dialog').getByRole('button', { name: '保存' }).click()
    await page.locator('[data-testid="sp-run"]', { hasText: '秋季小戒指' }).waitFor()
    await page.locator('[data-testid="sp-run-search"]').fill('没有这个')
    await page.getByText('没有符合条件的记录').waitFor()
    await page.getByRole('button', { name: '看全部' }).click()
    assert.equal(await page.locator('[data-testid="sp-run"]').count(), 1)
    assert.ok(existsSync(file.path))

    // 10. 爆款参考：从抖音电商按销量挑样图（按次计费，显示花费）
    await page.locator('[data-testid="sp-new"]').click()
    await page.locator('[data-testid="sp-trend-open"]').click()
    const trend = page.locator('[data-testid="sp-trend-dialog"]')
    await trend.waitFor()
    // 二期：淘宝按付款人数排，“2万+”排第一；没有站点选择
    await page.locator('[data-testid="sp-trend-taobao"]').click()
    assert.equal(await page.locator('[data-testid="sp-trend-region"]').count(), 0)
    await page.locator('[data-testid="sp-trend-keyword"]').fill('戒指')
    await page.locator('[data-testid="sp-trend-search"]').click()
    await page.locator('[data-testid="sp-trend-item"]').nth(9).waitFor()
    assert.match(await page.locator('[data-testid="sp-trend-item"]').first().innerText(), /付款 2\.0万/)
    await page.locator('[data-testid="sp-trend-spent"]', { hasText: '¥0.20' }).waitFor()
    await page.locator('[data-testid="sp-trend-amazon"]').click()
    assert.equal(await page.locator('[data-testid="sp-trend-region"]').inputValue(), 'US')
    await page.locator('[data-testid="sp-trend-douyin-ec"]').click()
    await page.locator('[data-testid="sp-trend-keyword"]').fill('戒指')
    await page.locator('[data-testid="sp-trend-search"]').click()
    await page.locator('[data-testid="sp-trend-item"]').nth(7).waitFor()
    assert.match(await page.locator('[data-testid="sp-trend-item"]').first().innerText(), /5\.6万/, '销量最高的排第一')
    assert.match(await page.locator('[data-testid="sp-trend-spent"]').innerText(), /¥0\.45/)
    await trend.getByRole('button', { name: '选销量前 6' }).click()
    await page.screenshot({ path: join(shots, '05-trend.png') })
    const before = await page.locator('.sp-sample').count()
    await page.locator('[data-testid="sp-trend-add"]').click()
    await trend.waitFor({ state: 'detached' })
    assert.equal(await page.locator('.sp-sample').count(), before + 6)

    // 11. 1688 关键词货源：读第 1 页（¥0.10）→ 选读 100 款 → 预估还要 4 页 → 开始
    await page.locator('.sp-src', { hasText: '1688 搜索' }).click()
    await page.locator('[data-testid="sp-1688-input"]').fill('戒指')
    await page.locator('[data-testid="sp-read"]').click()
    await page.locator('[data-testid="sp-preview-cost"]', { hasText: '¥0.10' }).waitFor()
    await page.locator('[data-testid="sp-limit-100"]').click()
    await page.locator('[data-testid="sp-estimate-data"]', { hasText: '¥0.50' }).waitFor()
    await page.locator('[data-testid="sp-costbar"]', { hasText: '¥0.55' }).waitFor()
    await page.screenshot({ path: join(shots, '06-1688-new.png'), fullPage: true })
    await page.locator('[data-testid="sp-start"]').click()
    await page.locator('[data-testid="sp-result"]').waitFor()
    await page.waitForFunction(() => !document.querySelector('[data-testid="sp-progress"] .prd-spin'), null, { timeout: 180_000 })
    const run1688 = (await page.evaluate(() => window.api.sourcingPick.listRuns()))[0]
    assert.equal(run1688.status, 'done', run1688.error)
    assert.equal(run1688.total, 100)
    assert.equal(run1688.dataCost.fen, 50, '预览 1 页 + 再读 4 页')
    assert.equal(mock.calls.justone['/api/1688/search-item-list/v2'], 5, '第 1 页不重复读')
    const detail1688 = await page.evaluate((id) => window.api.sourcingPick.getRun(id), run1688.id)
    assert.ok(detail1688.items.every((item) => item.sales !== undefined && item.url && item.factory.startsWith('义乌饰品厂')))
    await page.locator('[data-testid="sp-run-datacost"]', { hasText: '¥0.50' }).waitFor()
    await page.locator('.sp-sales').first().waitFor()
    await page.screenshot({ path: join(shots, '07-1688-result.png'), fullPage: true })
    const usage = await page.evaluate(() => window.api.sourcingPick.dataUsage())
    assert.equal(usage.local.today.fen, 95)

    // ===== 三期补：淘宝当货源（关键词，按销量；店铺名当厂家） =====
    const tb = await page.evaluate(() => window.api.sourcingPick.previewSource({ kind: 'taobao', input: '戒指', options: { limit: 40 } }))
    assert.equal(tb.label, '淘宝搜索「戒指」')
    assert.equal(tb.total, 10)
    assert.ok(tb.api && tb.api.hasMore && tb.api.pageSize === 20)

    // ===== 多店铺：抖音店铺一次填两家 + 一行认不出的，认不出的单独标红，其余照常 =====
    await page.getByText('挑款记录', { exact: true }).first().click()
    await page.locator('[data-testid="sp-new"]').click()
    await page.locator('.sp-src', { hasText: '抖音店铺' }).click()
    await page.locator('[data-testid="sp-shop-input"]').fill('https://haohuo.jinritemai.com/views/shop/index?id=111\n9 【小店】 https://haohuo.jinritemai.com/views/shop/index?id=222 复制打开\nhttps://example.com/not-a-shop')
    await page.locator('[data-testid="sp-read"]').click()
    await page.locator('[data-testid="sp-entries"]').waitFor()
    assert.equal(await page.locator('[data-testid="sp-entries"] li').count(), 3)
    assert.equal(await page.locator('[data-testid="sp-entries"] li.is-bad').count(), 1)
    await page.locator('[data-testid="sp-limit-100"]').click()
    await page.locator('[data-testid="sp-estimate"]', { hasText: '剩' }).waitFor()
    await page.screenshot({ path: join(shots, '08-douyin-multi-shop.png'), fullPage: true })
    const dyEstimate = await page.evaluate(() => window.api.sourcingPick.estimate({ source: { kind: 'douyinshop', input: 'https://haohuo.jinritemai.com/views/shop/index?id=111\n9 【小店】 https://haohuo.jinritemai.com/views/shop/index?id=222 复制打开\nhttps://example.com/not-a-shop', label: '', fields: { title: '名称', price: '单价', factory: '厂家', image: '图片', link: '链接', quantity: '', purchase: '' }, options: { limit: 40 } }, excludeFactories: [] }))
    assert.equal(dyEstimate.total, 60, '两家店各 30 款，认不出的那行不算')
    assert.equal(dyEstimate.data.calls, 2, '每家再读 1 页')

    // ===== 淘宝店铺：粘商品链接 → 查一次详情找到卖家 → 按销量读店铺 =====
    const tbShop = await page.evaluate(() => window.api.sourcingPick.previewSource({ kind: 'taobaoshop', input: '【淘宝】https://item.taobao.com/item.htm?spm=a&id=712345678901 某款', options: { limit: 40 } }))
    assert.equal(tbShop.label, '淘宝店铺 · 某某淘宝店')
    assert.equal(tbShop.total, 12)
    assert.equal(mock.calls.justone['/api/taobao/get-item-detail/v6'], 1)
    assert.equal(tbShop.api.spent.calls, 2, 'v7 失败不收费，只算 v6 详情 + v3 列表')

    // ===== 补读货源：1688 那次读了 100 款，补读改成 300 → 只加没有的款，读过的页不再请求，已评分的不动 =====
    const scoredBefore = detail1688.items.filter((item) => item.scores).map((item) => item.id)
    await page.getByRole('button', { name: '← 挑款记录' }).click()
    await page.locator('[data-testid="sp-run"]', { hasText: '1688 搜索「戒指」' }).first().click()
    await page.locator('[data-testid="sp-refill"]').click()
    await page.locator('[data-testid="sp-refill-limit-300"]').click()
    await page.screenshot({ path: join(shots, '09-refill-dialog.png') })
    await page.locator('[data-testid="sp-refill-go"]').click()
    await page.locator('[data-testid="sp-refill-dialog"]').waitFor({ state: 'detached' })
    for (let i = 0; i < 360; i += 1) {
      const status = await page.evaluate(async (id) => (await window.api.sourcingPick.listRuns()).find((item) => item.id === id)?.status, run1688.id)
      if (!['reading', 'filtering', 'scoring'].includes(status)) break
      await page.waitForTimeout(500)
    }
    const refilled = await page.evaluate((id) => window.api.sourcingPick.getRun(id), run1688.id)
    assert.equal(refilled.run.status, 'done', refilled.run.error)
    assert.equal(refilled.run.total, 160, '共 8 页 160 款，原来有 100 款')
    assert.match(refilled.run.stageText, /补读到 60 款新货/)
    assert.equal(mock.calls.justone['/api/1688/search-item-list/v2'], 8, '只多读第 6–8 页')
    assert.equal(new Set(refilled.items.map((item) => item.rowKey)).size, 160, '没有重复的款')
    for (const id of scoredBefore) assert.ok(refilled.items.find((item) => item.id === id)?.scores, '原来评过的款还在')
    assert.equal(refilled.run.source.options.limit, 300)

    // ===== 读货源时能看到读了多少款，点停止马上停（以前要等所有页读完才停） =====
    mock.calls.slow = true
    const slowRun = await page.evaluate((profileId) => window.api.sourcingPick.start({ profileId, source: { kind: '1688search', input: '耳环', label: '', fields: { title: '名称', price: '单价', factory: '厂家', image: '图片', link: '链接', quantity: '', purchase: '' }, options: { limit: 2000 } } }), refilled.run.profileId)
    let readingText = ''
    for (let i = 0; i < 60 && !/已读 [1-9]\d* 款/.test(readingText); i += 1) {
      await page.waitForTimeout(250)
      readingText = (await page.evaluate((id) => window.api.sourcingPick.getRun(id), slowRun.id)).run.stageText
    }
    assert.match(readingText, /正在读取货源 · 已读 \d+ 款/, '读货源时显示读了多少款')
    await page.evaluate((id) => window.api.sourcingPick.cancel(id), slowRun.id)
    let stoppedRun
    for (let i = 0; i < 20; i += 1) {
      await page.waitForTimeout(250)
      stoppedRun = (await page.evaluate((id) => window.api.sourcingPick.getRun(id), slowRun.id)).run
      if (stoppedRun.status !== 'reading') break
    }
    assert.equal(stoppedRun.status, 'cancelled', '点停止 5 秒内要停下')
    const pagesAtStop = mock.calls.justone['/api/1688/search-item-list/v2']
    await page.waitForTimeout(1000)
    assert.equal(mock.calls.justone['/api/1688/search-item-list/v2'], pagesAtStop, '停下后不再请求')
    mock.calls.slow = false

    // ===== 读到一半点数不足：已经读到的款留下，照常预筛、评分，结果页提示没读全 =====
    mock.calls.cutAt = 3
    const cutRun = await page.evaluate((profileId) => window.api.sourcingPick.start({ profileId, source: { kind: '1688search', input: '项链', label: '', fields: { title: '名称', price: '单价', factory: '厂家', image: '图片', link: '链接', quantity: '', purchase: '' }, options: { limit: 300 } } }), refilled.run.profileId)
    for (let i = 0; i < 360; i += 1) {
      const status = await page.evaluate(async (id) => (await window.api.sourcingPick.listRuns()).find((item) => item.id === id)?.status, cutRun.id)
      if (!['reading', 'filtering', 'scoring'].includes(status)) break
      await page.waitForTimeout(500)
    }
    const cut = (await page.evaluate((id) => window.api.sourcingPick.getRun(id), cutRun.id)).run
    assert.notEqual(cut.status, 'failed', cut.error)
    assert.equal(cut.total, 40, '前 2 页 40 款留下')
    assert.match(cut.readGaps?.entries?.[0] || '', /读到 40 款后停了，点数不足/)
    mock.calls.cutAt = 0

    // ===== 记录列表：没跑完的单独一类；批量删除 =====
    await page.evaluate(() => { window.location.hash = '#/' })
    await page.evaluate(() => { window.location.hash = '#/product-research' })
    await page.locator('[data-testid="pr-tab-sourcing"]').click()
    await page.locator('[data-testid="sp-stage-stopped"]').click()
    const stoppedRow = page.locator('[data-testid="sp-run"]').first()
    await stoppedRow.locator('[data-testid="sp-run-resume"]').waitFor()
    await page.locator('[data-testid="sp-run-select"]').click()
    await page.getByText('全选', { exact: true }).click()
    const gone = await page.locator('[data-testid="sp-run"]').count()
    const total = (await page.evaluate(() => window.api.sourcingPick.listRuns())).length
    await page.locator('[data-testid="sp-run-remove-many"]').click()
    await page.locator('.prd-dialog').getByRole('button', { name: '删除', exact: true }).click()
    await page.locator('.prd-dialog').waitFor({ state: 'detached' })
    assert.equal((await page.evaluate(() => window.api.sourcingPick.listRuns())).length, total - gone)
    assert.deepEqual(errors, [])
    console.log('sourcing-pick e2e ok', shots)
  } catch (error) {
    const page = app && (await app.firstWindow().catch(() => null))
    if (page) {
      await page.screenshot({ path: join(shots, 'failure.png') }).catch(() => undefined)
      console.error('toast:', await page.locator('.prd-toast').allInnerTexts().catch(() => []))
    }
    console.error('mock calls:', JSON.stringify({ ...mock.calls, updates: mock.calls.updates.length }), errors)
    throw error
  } finally {
    await app?.close().catch(() => undefined)
    mock.server.close()
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
