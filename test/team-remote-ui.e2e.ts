/**
 * 开两份软件：一份登录店主（造好的测试店铺），一份登录成员。成员那份没有任何店铺数据，页面要能看到店主电脑上的。
 * 只连本机起的云端。Usage: npx electron-vite build --outDir tmp/x && VG_E2E_MAIN=tmp/x/main/index.js npx tsx test/team-remote-ui.e2e.ts [截图目录]
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { createCloudApp } from '../services/cloud/src/app'
import { createCloudClient } from '../src/shared/cloud/client'

const repo = join(__dirname, '..')
const root = mkdtempSync(join(tmpdir(), 'vg-team-remote-ui-'))
const shots = process.argv[2] || join(root, 'shots')
mkdirSync(shots, { recursive: true })
const PASSWORD = 'password-123'
const NEXT = 'password-456'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==', 'base64')

/** 一个直播账号、一场直播 */
function seedLive(dataDir: string) {
  const now = Date.now()
  const room = { id: 'r1', accountId: 'l1', title: 'Live A-152', startAt: now - 30 * 3_600_000, endAt: now - 28 * 3_600_000, gmv: 3_000_000, sales: 60, views: 2_000, impressions: 9_000, currency: 'VND', products: [], productsAt: now }
  writeFileSync(join(dataDir, 'db', 'live-accounts.json'), JSON.stringify({ accounts: [{ id: 'l1', handle: 'live.test', name: '直播测试号', region: 'VN', currency: 'VND', loginState: 'expired', createdAt: now, lastSyncAt: now }], rooms: [room] }))
}

async function main() {
  const keys = generateKeyPairSync('ed25519')
  writeFileSync(join(root, 'ent.pem'), keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const cloud = createCloudApp({ dataDir: join(root, 'cloud'), dbPath: join(root, 'cloud', 'cloud.sqlite'), entitlementPrivateKeyPath: join(root, 'ent.pem'), allowRegistration: true, mockPay: true }, { genLogThumbnailer: null })
  await new Promise<void>((resolve) => cloud.server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(cloud.server.address() as AddressInfo).port}`
  let token = ''
  const owner = createCloudClient({ getBaseUrl: () => base, getToken: () => token })
  token = (await owner.register({ account: 'boss@example.com', password: PASSWORD })).sessionToken
  await owner.mockPay((await owner.createOrder({ planCode: (await owner.listPlans()).plans[0]!.code, channel: 'mock' })).order.orderNo)
  await owner.team.addMember({ name: '小南', account: 'nan@example.com', password: PASSWORD, roleId: 'operator', shops: null, dailyPoints: null })

  const envOf = (name: string) => {
    const env = { ...process.env, VG_CLOUD_API_BASE: base, VG_ENTITLEMENT_PUBLIC_KEY_PEM: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(), VIDEOGENERATE_USER_DATA_DIR: join(root, name), VIDEOGENERATE_DATA_DIR: join(root, name, 'data') } as Record<string, string>
    delete env.ELECTRON_RUN_AS_NODE
    mkdirSync(join(root, name, 'data', 'db'), { recursive: true })
    return env
  }
  const apps: ElectronApplication[] = []
  const open = async (name: string): Promise<Page> => {
    const app = await electron.launch({ args: ['--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1', process.env.VG_E2E_MAIN || '.'], cwd: repo, env: envOf(name) })
    apps.push(app)
    const page = await app.firstWindow()
    page.setDefaultTimeout(30_000)
    await page.waitForLoadState('domcontentloaded')
    await page.setViewportSize({ width: 1440, height: 900 }).catch(() => undefined)
    return page
  }
  const login = (page: Page, account: string, password: string) => page.evaluate(([account, password]) => (window as any).api.cloud.login({ account, password }), [account, password])
  const go = (page: Page, path: string) => page.evaluate((path) => { window.location.hash = `#${path}` }, path)
  try {
    execFileSync(process.execPath, [join(repo, 'node_modules/tsx/dist/cli.mjs'), join(repo, 'test/seller-inventory.seed.ts')], { cwd: repo, env: envOf('owner'), stdio: 'ignore' })
    seedLive(join(root, 'owner', 'data'))
    const picture = join(root, 'owner', 'data', 'only-here.png')
    writeFileSync(picture, PNG)

    /* 成员先登录，店主的电脑还没开 */
    const staff = await open('staff')
    assert.equal((await login(staff, 'nan@example.com', PASSWORD)).ok, true)
    const changed = await staff.evaluate(([a, b]) => (window as any).api.cloud.changePassword(a, b), [PASSWORD, NEXT])
    assert.equal(changed.ok, true, JSON.stringify(changed))
    await staff.reload()
    await go(staff, '/shops')
    await staff.getByText('店主的电脑不在线').first().waitFor()
    await staff.screenshot({ path: join(shots, '1-owner-offline.png') })
    console.log('  ✓ 店主电脑没开：页面说明原因')

    /* 店主打开软件 */
    const boss = await open('owner')
    assert.equal((await login(boss, 'boss@example.com', PASSWORD)).ok, true)
    for (let i = 0; i < 80 && !(await owner.relay.status()).online; i += 1) await new Promise((resolve) => setTimeout(resolve, 500))
    assert.equal((await owner.relay.status()).online, true, '店主电脑接上云端')

    await staff.reload()
    await go(staff, '/shops')
    await staff.locator('[data-testid="shops-totals"]').waitFor()
    await staff.getByText('ARUA Store 2').first().waitFor()
    await staff.screenshot({ path: join(shots, '2-shops.png') })
    console.log('  ✓ 店铺页看到店主的两家店')

    const shown = await staff.evaluate((path) => new Promise((resolve) => {
      const image = new Image()
      image.onload = () => resolve(image.naturalWidth)
      image.onerror = () => resolve('failed')
      image.src = `vg://file?path=${encodeURIComponent(path)}`
    }), picture)
    assert.equal(shown, 1, '店主电脑上的图能显示')

    await go(staff, '/launch')
    await staff.locator('[data-testid="store-products"]').waitFor()
    await staff.getByText('A-152').first().waitFor()
    await staff.screenshot({ path: join(shots, '3-products.png') })
    console.log('  ✓ 商品管理看到店主的商品')

    await go(staff, '/plugins/tiktok-creator-hub')
    await staff.locator('[data-testid="creator-hub-page"]').waitFor()
    await staff.locator('option', { hasText: 'ARUA VN' }).first().waitFor({ state: 'attached' })
    await staff.screenshot({ path: join(shots, '4-creators.png') })
    console.log('  ✓ 达人页看到店主的店')

    /* 直播：旧地址 /shops?tab=live 跳到「经营数据 → 直播」的「自己的直播号」 */
    await go(staff, '/shops?tab=live')
    await staff.locator('[data-testid="live-board"]').waitFor()
    await staff.locator('[data-testid="live-sessions"]').waitFor()
    await staff.waitForTimeout(1_500)
    assert.equal(await staff.getByText('店主的电脑不在线').count(), 0)
    const lives = await staff.evaluate(() => (window as any).api.liveAccounts.overview({ since: 0 }))
    assert.equal(lives.accounts[0]?.name, '直播测试号')
    await staff.screenshot({ path: join(shots, '6-live.png') })
    console.log('  ✓ 直播读到店主的直播账号')

    /* 视频发布：成员电脑上的视频，草稿建在店主电脑 */
    const video = join(root, 'staff', 'my-video.mp4')
    writeFileSync(video, 'not a real video')
    const [made] = await staff.evaluate((path) => (window as any).api.tiktokPublisher.createDraftsFromPaths({ paths: [path], defaults: { videoTitle: '小南的视频' } }), video)
    assert.equal(made.sourceVideoPath, video)
    const kept = (await boss.evaluate(() => (window as any).api.tiktokPublisher.listTasks())).find((task: any) => task.id === made.id)
    assert.ok(kept.sourceVideoPath.startsWith(join(root, 'owner')), kept.sourceVideoPath)
    await go(staff, '/publish')
    await staff.getByText('小南的视频').first().waitFor()
    await staff.screenshot({ path: join(shots, '7-publish.png') })
    console.log('  ✓ 视频发布：成员建的草稿在店主电脑上，页面能看到')

    /* 经营数据：开了「看成本和利润」才有 */
    const operator = (await owner.team.overview()).roles.find((role: any) => role.id === 'operator')!
    await owner.team.saveRole('operator', { features: { ...operator.features, ads: 'view' }, switches: [...operator.switches, 'seeProfit'] } as never)
    await staff.evaluate(() => (window as any).api.cloud.refresh())
    const status = await staff.evaluate(() => (window as any).api.cloud.getStatus())
    assert.ok(JSON.stringify(status.team).includes('seeProfit'), JSON.stringify(status.team))
    await staff.reload()
    await staff.getByText('经营数据').first().waitFor()
    await staff.waitForTimeout(1_000)
    await go(staff, '/insights')
    await staff.locator('[data-testid="overview-kpis"]').waitFor()
    assert.equal(await staff.locator('[data-testid="insights-error"]').count(), 0)
    await staff.screenshot({ path: join(shots, '8-insights.png') })
    console.log('  ✓ 经营数据读到店主的')

    await go(staff, '/plugins/tiktok-gmv-max-optimizer')
    await staff.waitForTimeout(4_000)
    await staff.screenshot({ path: join(shots, '5-gmv.png') })
    console.log('team-remote ui ok', shots)
  } catch (error) {
    for (const [at, app] of apps.entries()) await app.windows()[0]?.screenshot({ path: join(shots, `failed-${at}.png`) }).catch(() => undefined)
    throw error
  } finally {
    await Promise.all(apps.map((app) => app.close().catch(() => undefined)))
    cloud.server.closeAllConnections?.()
    cloud.server.close()
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
