/**
 * 蝉妈妈搜索货源：用仿的蝉妈妈页面（数据放的位置和真站一样）走一遍 粘贴 Cookie → 搜索 → 翻页 → 登录失效。
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/sourcing-chanmama.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const http = require('node:http')
const { mkdtemp, mkdir, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

const PAGE = (user) => `<!doctype html><meta charset="utf-8"><div id="app"><div id="list"></div>
<label class="el-radio-button">昨天</label><label class="el-radio-button">30天</label><div class="el-pagination"></div></div><script>
const info = ${JSON.stringify(user)};
const state = { user: { ajaxInit: false, info: null }, verify: { isNeedVerify: false, isNeedWechatVerify: false } };
const kw = new URLSearchParams(location.search).get('keyword') || '';
const v = { $options: { name: 'product-search' }, $store: { state }, isLoading: false, isNoListAuth: false, dataList: [], formData: {}, page: 1, dayType: 1, pageInfoShow: { totalCount: 0 },
  handleCurrentChange(p) { this.page = p; this.getData() },
  async getData() {
    // 和真站一样：先查类目，再带着当时的条件搜；搜索失败时列表留着旧数据
    this.isLoading = true;
    await new Promise((r) => setTimeout(r, 600));
    this.formData = { keyword: kw, page: this.page, day_type: this.dayType, sort: 'duration_volume' };
    try { await fetch('/v6/product/search?page=' + this.page + '&day=' + this.dayType).then((r) => r.text()) } catch { this.isLoading = false; return }
    const left = Math.max(0, Math.min(50, 120 - (this.page - 1) * 50));
    this.dataList = Array.from({ length: left }, (_, i) => { const n = (this.page - 1) * 50 + i; return { title: kw + ' ' + this.dayType + ' ' + n, shop_name: '店' + (n % 3), image: location.origin + '/img/' + n + '.jpg', dy_url: 'https://haohuo.jinritemai.com/x?id=' + (3800000000 + n) + '&origin_type=604', trade_price_text: '**', duration_volume_text: '250~500' } });
    this.pageInfoShow = { totalCount: 120 }; this.isLoading = false;
    setTimeout(() => this.dataList.forEach((r, i) => { r.day30_volume_trend = [{ volume: 200 }, { volume: 299 - i }] }), 300);
  } };
document.querySelector('#list').__vue__ = { $options: {}, $parent: v, $store: v.$store };
const radios = document.querySelectorAll('.el-radio-button');
radios[0].onclick = () => { v.dayType = 1; v.page = 1; v.getData() }; radios[1].onclick = () => { v.dayType = 30; v.page = 1; v.getData() };
document.querySelector('.el-pagination').__vue__ = { internalCurrentPage: 1, $emit(_, p) { v.handleCurrentChange(p) } };
setTimeout(() => { state.user.ajaxInit = true; setTimeout(() => { state.user.info = info; if (info) v.getData() }, 800) }, 400);
</script>`

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-chanmama-'))
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'sourcing-chanmama')
  await mkdir(shots, { recursive: true })
  await mkdir(join(root, 'data'), { recursive: true })
  const hits = []
  let valid = 'good'
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/v6/product/search') {
      const key = `${url.searchParams.get('day')}:${url.searchParams.get('page')}`
      hits.push(key)
      // 第 1 页、第 2 页的第一次都断网：要自动重搜，不能把旧数据当成新的一页
      if (hits.filter((h) => h === key).length === 1 && /:[12]$/.test(key)) return req.socket.destroy()
      return res.end('{}')
    }
    if (!url.pathname.startsWith('/promotionRank')) { res.statusCode = 404; return res.end() }
    const ok = new RegExp(`LOGIN=${valid}`).test(req.headers.cookie || '')
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(PAGE(ok ? { id: 7, group_name: '企业版', vip_overdue_time: '2027-01-10 14:32:02' } : null))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const cookie = (value) => JSON.stringify([{ name: 'LOGIN', value, domain: '127.0.0.1', hostOnly: true, path: '/', httpOnly: true, secure: false, session: true }])
  const app = await electron.launch({ args: ['.'], cwd: repo, env: { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: join(root, 'data'), KLIPMILL_CHANMAMA_BASE: base } })
  let page
  try {
    page = await app.firstWindow()
    page.setDefaultTimeout(40_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 960 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(() => Boolean(window.api?.sourcingPick))
    await page.waitForTimeout(1500)
    // 只为了能开始挑款；图片都是 404，不会真的调用 AI
    await page.evaluate((host) => window.api.clone.setModelCredentials({ chatProviderPrimary: 'grsai', grsaiApiKey: 'test-key', grsaiHost: host, grsaiAnalysisModel: 'mock-chat' }), base)
    await page.evaluate(() => { window.location.hash = '#/product-research' })
    await page.locator('[data-testid="pr-tab-sourcing"]').click()
    await page.locator('[data-testid="sp-profile"]').waitFor()
    await page.getByText('蝉妈妈搜索', { exact: true }).click()
    const status = page.locator('[data-testid="sp-chanmama-status"]')
    await status.filter({ hasText: '蝉妈妈还没登录' }).waitFor()
    await page.screenshot({ path: join(shots, '01-logged-out.png') })

    // 没登录就搜：直接说要登录，不干等
    await page.locator('[data-testid="sp-chanmama-input"]').fill('手链')
    await page.locator('[data-testid="sp-read"]').click()
    await page.locator('.sp-err', { hasText: '没登录' }).waitFor()

    // 粘贴 Cookie：乱写的、登录不上的都有提示，对的登录成功
    await page.locator('[data-testid="sp-chanmama-paste"]').click()
    const text = page.locator('[data-testid="sp-chanmama-cookie"]')
    const submit = page.locator('[data-testid="sp-chanmama-submit"]')
    const error = page.locator('[data-testid="sp-chanmama-error"]')
    await text.fill('abc')
    await submit.click()
    await error.filter({ hasText: '认不出' }).waitFor()
    await text.fill(cookie('bad'))
    await submit.click()
    await error.filter({ hasText: '登录不上' }).waitFor()
    await page.screenshot({ path: join(shots, '02-dialog.png') })
    await text.fill(cookie('good'))
    await submit.click()
    await status.filter({ hasText: '蝉妈妈已登录（企业版） · 到期 2027-01-10' }).waitFor()

    // 再粘一份坏的：原来的登录要还在
    const bad = await page.evaluate((value) => window.api.sourcingPick.importChanmamaCookies(value).then(() => '', (e) => String(e)), cookie('bad'))
    assert.match(bad, /登录不上/)
    assert.equal((await page.evaluate(() => window.api.sourcingPick.checkChanmama())).loggedIn, true, '换回原来的 Cookie')

    // 搜索：切到 30 天再读
    await page.locator('[data-testid="sp-read"]').click()
    await page.locator('.sp-ok', { hasText: '蝉妈妈搜索「手链」' }).waitFor()
    assert.deepEqual(await page.locator('.sp-mini b').allInnerTexts(), ['120', '50', '免费'])
    await page.screenshot({ path: join(shots, '03-preview.png') })

    // 挑款：3 页 120 款都读到，销量是逐日合计，没有单价也不会被单价筛掉
    const fields = { title: '名称', price: '单价', factory: '厂家', image: '图片', link: '链接', quantity: '', purchase: '' }
    const est = await page.evaluate((f) => window.api.sourcingPick.estimate({ source: { kind: 'chanmama', input: '手链', label: '', fields: f, options: { limit: 300 } }, maxPrice: 5, excludeFactories: [] }), fields)
    assert.equal(est.data.points, 0)
    const profile = await page.evaluate(() => window.api.sourcingPick.saveProfile({ name: '手链', maxPrice: 5, quantity: 100, excludeFactories: [], sampleImages: [], tags: { elements: [{ text: '珠子', on: true }], colors: [], craft: [], style: [], avoid: [] } }).catch((e) => String(e)))
    assert.ok(profile.id, String(profile))
    const run = await page.evaluate(([profileId, f]) => window.api.sourcingPick.start({ profileId, source: { kind: 'chanmama', input: '手链', label: '', fields: f, options: { limit: 300 } } }), [profile.id, fields])
    let detail
    for (let i = 0; i < 120; i += 1) {
      detail = await page.evaluate((id) => window.api.sourcingPick.getRun(id), run.id)
      if (detail.items.length >= 120 || detail.run.status === 'failed') break
      await page.waitForTimeout(500)
    }
    assert.equal(detail.items.length, 120, detail.run.error)
    assert.deepEqual(hits.filter((h) => h.startsWith('30:')), ['30:1', '30:1', '30:2', '30:2', '30:3'])
    assert.equal(hits.filter((h) => !h.startsWith('30:')).length, 0, '不白搜「昨天」')
    assert.equal(new Set(detail.items.map((item) => item.rowKey)).size, 120)
    const first = detail.items.find((item) => item.rowKey === 'douyin:3800000000')
    assert.equal(first.sales, 499)
    assert.equal(first.title, '手链 30 0')
    assert.equal(first.price, undefined)
    assert.notEqual(first.rejected, 'price')

    // 登录过期：说清楚要重新登录
    valid = 'changed'
    const expired = await page.evaluate(() => window.api.sourcingPick.previewSource({ kind: 'chanmama', input: '耳环', options: { limit: 100 } }).then(() => '', (e) => String(e)))
    assert.match(expired, /登录过期/)
    assert.deepEqual(errors, [])
    console.log('sourcing-chanmama e2e ok', shots)
  } catch (error) {
    await page?.screenshot({ path: join(shots, 'error.png') }).catch(() => undefined)
    throw error
  } finally {
    await app.close().catch(() => undefined)
    server.close()
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
