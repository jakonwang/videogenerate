// 达人管理导入 Cookie：先在临时位置核对再替换。任何一步失败，店里原来的登录和记录都原样保留，临时分区清干净。
// 分区和「核对是哪个店」都是假的，不连平台。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { closeCreatorHubDb, creatorHubRepo, type StoredShop } from '../src/main/modules/tiktok-creator-hub/repo'
import { creatorHubService, setCookieImportDepsForTest } from '../src/main/modules/tiktok-creator-hub/service'

type Jar = Record<string, string>
const cookieJson = (session: string) => JSON.stringify([
  { name: 'sessionid', value: session, domain: '.tiktok.com', path: '/', secure: true, expirationDate: 4_102_444_800 },
  { name: 'csrf', value: 'c', domain: 'seller-vn.tiktok.com', hostOnly: true, path: '/' },
])
const OLD: Jar = { sessionid: 'old', extra: 'keep' }
const account = (shopId: string) => ({ shopId, name: `平台名 ${shopId}`, sellerName: 'seller', shopCode: 'code', region: 'VN', timezone: 'Asia/Ho_Chi_Minh' })
const shop: StoredShop = {
  id: 'shop-a', name: '我改过的名字', region: 'VN', shopId: '1001', sellerName: 'seller', backend: 'seller', loginState: 'valid',
  cookieImportedAt: 1, lastVerifiedAt: 2, createdAt: 1, updatedAt: 3, cookieEncrypted: 'secret-old',
} as StoredShop

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'vg-cookie-import-'))
  configureAppPathRuntime({ dataDir: dir })
  const jars = new Map<string, Jar>()
  /** 用过的临时分区 */
  const used = new Set<string>()
  const reset = () => {
    jars.clear()
    used.clear()
    jars.set(shop.id, { ...OLD })
    for (const item of creatorHubRepo.listShops()) if (item.id !== shop.id) creatorHubRepo.removeShop(item.id)
    creatorHubRepo.saveShop({ ...shop })
  }
  const fake = (verify: (id: string) => Promise<ReturnType<typeof account>>, breakAt?: (id: string, count: number) => 'throw' | 'reject' | undefined) => setCookieImportDepsForTest({
    encrypt: (value: string) => `enc:${value.length}`,
    apply: async (id, cookies) => {
      if (id !== shop.id) used.add(id)
      const jar: Jar = {}
      jars.set(id, jar) // 和真的一样：先清掉旧的，再一个个放
      let failed = 0
      for (const [index, cookie] of cookies.entries()) {
        const broken = breakAt?.(id, index)
        if (broken === 'throw') throw new Error('disk error')
        if (broken === 'reject') failed += 1
        else jar[cookie.name] = cookie.value
      }
      return { set: cookies.length - failed, failed }
    },
    snapshot: async (id) => ({ ...(jars.get(id) || {}) }),
    restore: async (id, before: Jar) => { jars.set(id, { ...before }) },
    clear: async (id) => { jars.delete(id) },
    account: async (id) => {
      assert.notEqual(id, shop.id, 'never verify inside the live partition')
      assert.equal(jars.get(id)?.sessionid, 'new', 'the new cookies are in the temporary partition')
      assert.deepEqual(jars.get(shop.id), OLD, 'the old login is untouched while verifying')
      return verify(id)
    },
  })
  const update = () => creatorHubService.importCookies({ cookieJson: cookieJson('new'), shopId: shop.id })
  const untouched = (label: string) => {
    assert.deepEqual(jars.get(shop.id), OLD, `${label}: old login kept`)
    assert.deepEqual([...jars.keys()], [shop.id], `${label}: temporary partition cleared`)
    const stored = creatorHubRepo.getShop(shop.id)!
    assert.deepEqual([stored.name, stored.loginState, stored.cookieEncrypted, stored.cookieImportedAt, stored.lastVerifiedAt, stored.backend], [shop.name, 'valid', 'secret-old', 1, 2, 'seller'], `${label}: shop record kept`)
    assert.equal(creatorHubRepo.listShops().length, 1, label)
  }
  const good = async () => account('1001')
  try {
    // 1. 核对失败（登录已失效）
    reset(); fake(async () => { throw new Error('CREATOR_HUB_LOGIN_EXPIRED:redirect login') })
    await assert.rejects(update(), /LOGIN_EXPIRED/); assert.equal(used.size, 1); untouched('expired')

    // 2. 贴错店
    reset(); fake(async () => account('2002'))
    await assert.rejects(update(), /COOKIE_SHOP_MISMATCH:平台名 2002/); assert.equal(used.size, 1); untouched('wrong shop')

    // 3. 中途断网
    reset(); fake(async () => { throw new Error('OUTREACH_PAGE_OFFLINE') })
    await assert.rejects(update(), /PAGE_OFFLINE/); assert.equal(used.size, 1); untouched('offline')

    // 4. 替换到一半失败：直接报错 / 有几个放不进去（登录是残的）
    reset(); fake(good, (id, index) => (id === shop.id && index === 1 ? 'throw' : undefined))
    await assert.rejects(update(), /disk error/); untouched('swap throws')
    reset(); fake(good, (id, index) => (id === shop.id && index === 0 ? 'reject' : undefined))
    await assert.rejects(update(), /COOKIE_SET_FAILED/); untouched('swap incomplete')

    // 换好登录后记录存不下：登录也要退回去
    reset(); fake(good)
    const save = creatorHubRepo.saveShop
    creatorHubRepo.saveShop = (() => { throw new Error('db locked') }) as typeof save
    try { await assert.rejects(update(), /db locked/) } finally { creatorHubRepo.saveShop = save }
    untouched('save fails')

    // 成功：替换掉旧的，自己改的店名和走哪个后台都留着
    reset(); fake(good)
    const result = await update()
    assert.deepEqual(jars.get(shop.id), { sessionid: 'new', csrf: 'c' })
    assert.deepEqual([...jars.keys()], [shop.id], 'temporary partition cleared')
    assert.deepEqual([result.shop.id, result.shop.name, result.shop.backend, result.merged], [shop.id, shop.name, 'seller', false])
    assert.ok(creatorHubRepo.getShop(shop.id)!.cookieEncrypted!.startsWith('enc:'))
    assert.ok(!('cookieEncrypted' in result.shop))

    // 平台本来就不收的 Cookie（核对时也没放进去）不算替换失败
    reset(); fake(good, (_id, index) => (index === 1 ? 'reject' : undefined))
    await update()
    assert.deepEqual(jars.get(shop.id), { sessionid: 'new' })

    // 当新店添加、其实已经有了：更新原来那个店
    reset(); fake(good)
    const merged = await creatorHubService.importCookies({ cookieJson: cookieJson('new') })
    assert.deepEqual([merged.merged, merged.shop.id, merged.shop.name], [true, shop.id, shop.name])
    assert.deepEqual([...jars.keys()], [shop.id])

    // 真的是新店：临时分区留给它用；核对失败就什么都不留
    reset(); fake(async () => account('3003'))
    const added = await creatorHubService.importCookies({ cookieJson: cookieJson('new'), name: '我改过的名字' })
    assert.equal(jars.get(added.shop.id)?.sessionid, 'new')
    assert.equal(added.shop.name, '我改过的名字 (3003)', 'same name gets the shop id suffix')
    assert.deepEqual(jars.get(shop.id), OLD)
    reset(); fake(async () => { throw new Error('OUTREACH_PAGE_OFFLINE') })
    await assert.rejects(creatorHubService.importCookies({ cookieJson: cookieJson('new') }), /OFFLINE/)
    untouched('new shop offline')

    // 内容不对：连临时分区都不建
    reset(); fake(good)
    await assert.rejects(creatorHubService.importCookies({ cookieJson: 'oops', shopId: shop.id }), /COOKIE_JSON_INVALID/)
    assert.equal(used.size, 0); untouched('bad json')
    console.log('creator-cookie-import smoke: ok')
  } finally {
    setCookieImportDepsForTest()
    closeCreatorHubDb()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().catch((error) => { console.error(error); process.exit(1) })
