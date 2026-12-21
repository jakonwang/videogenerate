/**
 * Competitor radar tab (选品 → 竞品雷达) in the built Electron app. TikHub is simulated by replacing
 * fetch in the main process for api.tikhub.io only.
 * Usage: VG_LICENSE_MODE=off npx electron-vite build && node test/competitor-radar.e2e.cjs [screenshotDir]
 */
const assert = require('node:assert/strict')
const { mkdtemp, mkdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { _electron: electron } = require('playwright')

async function main() {
  const repo = join(__dirname, '..')
  const root = await mkdtemp(join(tmpdir(), 'videogenerate-radar-'))
  const dataDir = join(root, 'data')
  const shots = process.argv[2] || join(repo, 'test-artifacts', 'competitor-radar')
  await mkdir(shots, { recursive: true })
  await mkdir(dataDir, { recursive: true })
  // 三期：抖音 / 小红书账号、搜爆款视频、热门话题走 JustOneAPI，本机直连一个假地址，由下面替换的 fetch 接住
  const env = { ...process.env, VIDEOGENERATE_USER_DATA_DIR: root, VIDEOGENERATE_DATA_DIR: dataDir, KLIPMILL_JUSTONE_TOKEN: 'jo-test', KLIPMILL_JUSTONE_API: 'http://jo.mock' }
  const errors = []
  let app
  try {
    app = await electron.launch({ args: [process.env.VG_E2E_MAIN || '.'], cwd: repo, env })
    const page = await app.firstWindow()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setViewportSize({ width: 1480, height: 920 }).catch(() => undefined)
    await page.waitForLoadState('domcontentloaded')
    await app.evaluate(() => {
      const realFetch = globalThis.fetch
      const now = Date.now()
      const posts = (handle, plays) => ({
        code: 200,
        data: { aweme_list: plays.map((play, i) => ({
          aweme_id: `7${String(handle.length)}${String(i).padStart(17, '0')}`,
          desc: i === 3 ? '这对珍珠耳环戴上显脸小 #earrings #pearl' : `日常款 ${i}`,
          create_time: Math.floor((now - (i + 1) * 20 * 3600_000) / 1000),
          statistics: { play_count: play, digg_count: Math.round(play / 15), comment_count: 12, share_count: 4 },
          video: { cover: { url_list: [] } },
          author: { unique_id: handle },
        })) },
      })
      globalThis.__radarCalls = []
      globalThis.__joCalls = []
      const aweme = (id, desc, ageH, plays, likes, author) => ({
        aweme_id: id, desc, create_time: Math.floor((now - ageH * 3600_000) / 1000),
        statistics: { play_count: plays, digg_count: likes, comment_count: 3, share_count: 1 },
        video: { cover: { url_list: [] } }, author,
      })
      const jo = (path, params) => {
        if (path === '/api/douyin/get-user-video-list/v1') {
          const author = { sec_uid: params.get('secUid'), nickname: '小饰界', follower_count: 860000 }
          return { aweme_list: [800, 700, 900, 24000, 650, 720].map((likes, i) => aweme(`76${String(i).padStart(17, '0')}`, i === 3 ? '9.9 的珍珠耳环戴出 99 的感觉' : `日常 ${i}`, (i + 1) * 20, 0, likes, author)) }
        }
        if (path === '/api/tiktok/search-post/v1') {
          return { has_more: 1, cursor: 20, search_item_list: [120000, 3120000, 860000, 45000].map((plays, i) => ({ aweme_info: aweme(`75${String(i).padStart(17, '0')}`, `Bông tai ngọc trai ${i}`, 30 + i, plays, Math.round(plays / 20), { unique_id: i === 1 ? 'ngoctrai.house' : `shop${i}`, nickname: `Shop ${i}` }) })) }
        }
        if (path === '/api/douyin/search-video/v4') {
          return { business_config: { has_more: 0 }, business_data: [5200, 88000].map((likes, i) => ({ type: 1, data: { aweme_info: aweme(`74${String(i).padStart(17, '0')}`, `抖音珍珠耳环 ${i}`, 10, 0, likes, { sec_uid: `MS4wLjABAAAAdy${i}xxxxxxxxxxxxxxxxxxxx`, nickname: `抖音店 ${i}` }) } })) }
        }
        if (path === '/api/tiktok/get-trending-hashtags/v1') {
          return { items: [['bongtaixinh', 42000, [20, 30, 40, 60, 80, 90, 100]], ['phukiennu', 38000, [50, 55, 60, 58, 62, 61, 60]]].map(([name, cnt, curve], i) => ({ hashtagName: name, rankIndex: i + 1, publishCnt: cnt, vv: cnt * 300, popularityCurve: curve.map((value) => ({ value })) })) }
        }
        if (path === '/api/douyin/hot-list/v1') return { word_list: [{ rank: 1, word: '珍珠耳环怎么搭', hot_value: 9800000 }, { rank: 2, word: '冬季穿搭', hot_value: 7600000 }] }
        return null
      }
      globalThis.fetch = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.href || input.url)
        if (url.hostname === 'jo.mock') {
          globalThis.__joCalls.push(url.pathname)
          const data = jo(url.pathname, url.searchParams)
          return new Response(JSON.stringify(data ? { code: 0, data } : { code: 404, message: 'not mocked' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
        }
        if (url.hostname !== 'api.tikhub.io') return realFetch(input, init)
        globalThis.__radarCalls.push({ path: url.pathname, auth: init?.headers?.Authorization })
        const body = url.pathname.endsWith('fetch_user_profile')
          ? { code: 200, data: { userInfo: { user: { secUid: `SEC-${url.searchParams.get('uniqueId')}` }, stats: { followerCount: 48000 } } } }
          : posts(url.searchParams.get('sec_user_id').slice(4), [6200, 5100, 4800, 186000, 5600, 7000])
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
    })
    await page.evaluate(async () => { await window.api.clone.setModelCredentials({ tikhubApiKey: 'test-tikhub-key' }) })

    await page.evaluate(() => window.api.products.upsert({ name: '测试珍珠款', type: 'earring' }))
    await page.evaluate(() => { window.location.hash = '#/product-research' })
    await page.locator('[data-testid="pr-tab-radar"]').click()
    const panel = page.locator('[data-testid="competitor-radar"]')
    await panel.waitFor()
    await panel.locator('[data-testid="radar-handle"]').fill('https://www.tiktok.com/@pearl.studio?lang=en')
    await panel.locator('[data-testid="radar-add"]').click()
    await panel.locator('[data-testid="radar-competitor-pearl.studio"]').waitFor()
    await panel.locator('[data-testid="radar-handle"]').fill('@gold_rings')
    await panel.locator('[data-testid="radar-add"]').click()
    await panel.locator('[data-testid="radar-competitor-gold_rings"]').waitFor()
    await panel.locator('[data-testid="radar-refresh"]').click()
    const card = panel.locator('[data-testid^="radar-breakout-"]').first()
    await card.waitFor()
    const text = await card.innerText()
    assert.match(text, /186K/)
    assert.match(text, /显脸小/)
    assert.equal(await panel.locator('[data-testid^="radar-breakout-"]').count(), 2, 'one breakout per competitor')
    const calls = await app.evaluate(() => globalThis.__radarCalls)
    assert.ok(calls.every((call) => call.auth === 'Bearer test-tikhub-key'))
    assert.deepEqual([...new Set(calls.map((call) => call.path))].sort(), ['/api/v1/tiktok/app/v3/fetch_user_post_videos', '/api/v1/tiktok/web/fetch_user_profile'])
    assert.match(await panel.locator('[data-testid="radar-competitor-pearl.studio"]').innerText(), /48K 粉/)
    await page.screenshot({ path: join(shots, '01-radar.png') })

    // 选对应商品：弹窗选，选完显示商品名，也能改回不选
    const pick = async (scope) => {
      await scope.locator('.ppf button').click()
      await page.locator('.product-dialog__panel input').fill('测试珍珠')
      await page.locator('.product-dialog__card', { hasText: '测试珍珠款' }).click()
      assert.match(await scope.locator('.ppf').innerText(), /测试珍珠款/)
      await scope.locator('.ppf button').click()
      await page.locator('[data-testid="product-dialog-all"]').click()
      assert.doesNotMatch(await scope.locator('.ppf').innerText(), /测试珍珠款/)
    }
    await pick(card)

    await card.getByRole('button', { name: '忽略' }).click()
    await page.waitForFunction(() => document.querySelectorAll('[data-testid^="radar-breakout-"]').length === 1)

    // ===== 三期：抖音账号（主页链接）→ 刷新 → 按点赞发现爆款 =====
    await panel.locator('[data-testid="radar-platform-douyin"]').click()
    await panel.locator('[data-testid="radar-handle"]').fill('https://www.douyin.com/user/MS4wLjABAAAAxiaoshijie123456789012345?from=tab')
    await panel.locator('[data-testid="radar-add"]').click()
    await panel.locator('[data-testid="radar-competitor-dy:MS4wLjABAAAAxiaoshijie123456789012345"]').waitFor()
    await panel.locator('[data-testid="radar-refresh"]').click()
    const dyCard = panel.locator('[data-testid^="radar-breakout-"]', { hasText: '珍珠耳环戴出' })
    await dyCard.waitFor()
    assert.match(await dyCard.innerText(), /小饰界[\s\S]*点赞 24K/)
    assert.match(await panel.locator('[data-testid="radar-competitor-dy:MS4wLjABAAAAxiaoshijie123456789012345"]').innerText(), /小饰界[\s\S]*860K 粉/)
    await page.screenshot({ path: join(shots, '02-radar-douyin.png') })

    // ===== 搜爆款视频：TikTok 按播放排，第一名 312 万；「盯这个号」加进雷达 =====
    await panel.locator('[data-testid="radar-view-search"]').click()
    await panel.locator('[data-testid="radar-search-keyword"]').fill('bông tai ngọc trai')
    await panel.locator('[data-testid="radar-search-go"]').click()
    await panel.locator('[data-testid="radar-search-item"]').nth(3).waitFor()
    const first = panel.locator('[data-testid="radar-search-item"]').first()
    assert.match(await first.innerText(), /@ngoctrai\.house[\s\S]*播放 3\.1M/)
    await panel.locator('[data-testid="radar-search-spent"]', { hasText: '¥0.10' }).waitFor()
    await pick(first)
    await first.getByRole('button', { name: '盯这个号' }).click()
    await first.getByRole('button', { name: '已在雷达' }).waitFor()
    await page.screenshot({ path: join(shots, '03-radar-search.png') })
    // 再读一页：翻页标记要以普通对象传给主进程（曾因传了响应式对象报 An object could not be cloned）
    await panel.getByRole('button', { name: /再读一页/ }).click()
    await page.waitForFunction(() => globalThis.__dummy === undefined && ![...document.querySelectorAll('button')].some((b) => /再读一页/.test(b.textContent || '') && b.disabled))
    await page.waitForTimeout(300)
    assert.equal(await panel.locator('[data-testid="radar-search-error"]').count(), 0, await panel.locator('[data-testid="radar-search-error"]').allInnerTexts().then(String))
    await panel.locator('[data-testid="radar-search-douyin"]').click()
    await panel.locator('[data-testid="radar-search-keyword"]').fill('珍珠耳环')
    await panel.locator('[data-testid="radar-search-go"]').click()
    await panel.locator('[data-testid="radar-search-item"]').nth(1).waitFor()
    assert.match(await panel.locator('[data-testid="radar-search-item"]').first().innerText(), /抖音店 1[\s\S]*点赞 88K/)

    // ===== 看趋势：TikTok 话题（带涨幅）+ 抖音热榜；搜视频跳回搜索；找货源跳到挑货源并填好 1688 关键词 =====
    await panel.locator('[data-testid="radar-view-trends"]').click()
    await panel.locator('[data-testid="radar-topic"]').nth(1).waitFor()
    assert.match(await panel.locator('[data-testid="radar-topic"]').first().innerText(), /#bongtaixinh[\s\S]*↑/)
    await panel.locator('[data-testid="radar-hot"]').first().waitFor()
    await page.screenshot({ path: join(shots, '04-radar-trends.png') })
    await panel.locator('[data-testid="radar-topic"]').first().getByRole('button', { name: '搜视频' }).click()
    await panel.locator('[data-testid="radar-search-keyword"]').waitFor()
    await page.waitForFunction(() => document.querySelector('[data-testid="radar-search-keyword"]')?.value === 'bongtaixinh')
    await panel.locator('[data-testid="radar-search-item"]').first().waitFor()
    await panel.locator('[data-testid="radar-view-trends"]').click()
    await panel.locator('[data-testid="radar-topic"]').first().getByRole('button', { name: '找货源' }).click()
    await page.locator('[data-testid="sp-1688-input"]').waitFor()
    await page.waitForFunction(() => document.querySelector('[data-testid="sp-1688-input"]')?.value === 'bongtaixinh')

    const joCalls = await app.evaluate(() => globalThis.__joCalls)
    assert.equal(joCalls.filter((p) => p === '/api/tiktok/search-post/v1').length, 3, '搜一次 + 再读一页 + 从趋势跳过来再搜一次')
    assert.deepEqual(errors, [])
    console.log('competitor-radar e2e passed; screenshots in', shots)
  } finally {
    await app?.close().catch(() => undefined)
  }
}

main().catch((error) => { console.error(error); process.exit(1) })
