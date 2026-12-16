/**
 * 商品管理换电脑不丢：真实云端服务 + 两台电脑（两个数据目录）。
 * 覆盖：品牌资料 / 模板 / 备份 / 草稿 / 款号 / 同款判断互通；店铺后加也能补上；删除；本机数据意外变空不删云端；正在发布的不同步。
 */
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { createCloudApp } from '../services/cloud/src/app'
import { createCloudClient } from '../src/shared/cloud/client'
import { emptyStoreSync, syncStore, type StoreSyncState } from '../src/main/modules/cloud-sync/storeBridge'
import { brandTemplatesService } from '../src/main/modules/brand-templates/service'
import { listingDraftsService } from '../src/main/modules/listing-drafts/service'
import { sellerInventoryRepo } from '../src/main/modules/seller-inventory/repo'
import { setSellerInventoryDependenciesForTest } from '../src/main/modules/seller-inventory/service'
import { storeEditsRepo } from '../src/main/modules/store-edits/repo'
import { storeProductsRepo } from '../src/main/modules/store-products/repo'

const root = mkdtempSync(join(tmpdir(), 'vg-store-sync-'))
type Computer = { dir: string; shops: Array<{ id: string; name: string; region: string; loginState: string }>; state: StoreSyncState }
const computer = (name: string): Computer => ({ dir: join(root, name), shops: [], state: emptyStoreSync() })
const a = computer('a')
const b = computer('b')
let now: Computer = a

function use(pc: Computer) {
  now = pc
  sellerInventoryRepo.close()
  mkdirSync(join(pc.dir, 'db'), { recursive: true })
  configureAppPathRuntime({ dataDir: pc.dir, userDataDir: pc.dir })
  brandTemplatesService.resetCache()
  listingDraftsService.resetCache()
}
function addShop(pc: Computer, id: string, sellerId: string) {
  use(pc)
  pc.shops.push({ id, name: 'LUMÉE', region: 'VN', loginState: 'valid' })
  sellerInventoryRepo.saveShopState({ ...sellerInventoryRepo.getShopState(id), shopKey: id, sellerId } as never)
}
const put = (pc: Computer, file: string, data: unknown) => {
  use(pc)
  writeFileSync(join(pc.dir, 'db', file), JSON.stringify(data))
  use(pc)
}
const codes = () => Object.fromEntries(sellerInventoryRepo.listMappings())

async function main() {
  setSellerInventoryDependenciesForTest({ listShops: () => now.shops })
  const keyPath = join(root, 'ent.pem')
  writeFileSync(keyPath, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
  const app = createCloudApp({ dataDir: join(root, 'cloud'), dbPath: join(root, 'cloud', 'cloud.sqlite'), entitlementPrivateKeyPath: keyPath, allowRegistration: true, mockPay: true })
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve))
  let token = ''
  const client = createCloudClient({ getBaseUrl: () => `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`, getToken: () => token })
  await client.register({ account: 'store@example.com', password: 'password-123' })
  token = (await client.login({ account: 'store@example.com', password: 'password-123', client: 'desktop', machineId: 'pc' })).sessionToken
  const plans = await client.listPlans()
  await client.mockPay((await client.createOrder({ planCode: plans.plans[0].code, channel: 'mock' })).order.orderNo)

  let pushed = 0
  let offline = false
  const sync = async (pc: Computer) => {
    use(pc)
    pushed = 0
    const pulled = await syncStore({
      client: { pull: (since, collections) => client.sync.pull(since, collections), push: (changes) => { pushed += changes.length; return client.sync.push(changes) } },
      canWrite: true,
      upload: async (path) => {
        const body = readFileSync(path)
        await client.sync.uploadFile(body, 'image/png')
        return { fileId: createHash('sha256').update(body).digest('hex'), mime: 'image/png' }
      },
      download: async (ref) => {
        if (offline) throw new Error('断网')
        const target = join(pc.dir, 'files', `${ref.fileId}.png`)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, Buffer.from(await (await client.sync.downloadFile(ref.fileId)).arrayBuffer()))
        return target
      },
      productToCloud: (id) => (id === 'local-a' ? 'cloud-p' : undefined),
      productFromCloud: (id) => (id === 'cloud-p' ? 'local-b' : undefined),
    }, pc.state)
    pc.state = JSON.parse(JSON.stringify(pc.state))
    return pulled
  }

  try {
    // 旧电脑上的数据
    addShop(a, 'key-a', '7495')
    const image = async (name: string, color: string) => {
      const path = join(a.dir, name)
      await sharp({ create: { width: 8, height: 8, channels: 3, background: color } }).png().toFile(path)
      return path
    }
    const logo = await image('logo.png', '#fff')
    const scene = await image('scene.png', '#722')
    const main1 = await image('main.png', '#272')
    const t0 = Date.now() - 100_000
    put(a, 'brand-templates.json', { schemaVersion: 1, kit: { brandName: 'LUMÉE', logoPath: logo, accent: '#97745f', policy: 'p', policyVi: 'p', updatedAt: t0 }, templates: [{ id: 't1', name: '我的丝绒', builtin: false, scene: 's', mood: 'm', scenePath: scene, createdAt: t0 }], items: [] })
    put(a, 'brand-live-backups.json', { schemaVersion: 1, products: { 'key-a:99': { shopKey: 'key-a', productId: '99', name: 'Nhẫn', images: [{ uri: 'old', width: 1, height: 1 }], description: '<p>x</p>', submitted: ['new'], at: t0, raw: { big: 1 } } } })
    const done = { status: 'done', updatedAt: t0 }
    const draft = (id: string, status: string) => ({
      id, market: 'VN', source: { kind: '1688', url: '', offerId: '1', title: '', props: [] }, options: {}, stages: { collect: done, copy: done, images: done }, productId: 'local-a', title: id, titleOptions: [], description: '', flags: [],
      images: [{ path: main1, original: main1, origin: '1688' }, { path: join(a.dir, 'gone.png'), original: main1, origin: '1688' }], sourceImages: [main1, join(a.dir, 'gone.png')], detailImages: [], skuProps: [], skus: [], logistics: {}, attributes: [],
      publishes: [{ shopKey: 'key-a', shopName: 'LUMÉE', status, tiktokProductId: '99', at: t0 }], createdAt: t0, updatedAt: t0,
    })
    put(a, 'listing-drafts.json', { schemaVersion: 1, drafts: [draft('d1', 'done'), draft('d2', 'queued')] })
    sellerInventoryRepo.setMappings([{ skuKey: 'key-a:s1', code: 'A-1' }, { skuKey: 'key-a:s2', code: 'B-2' }])
    storeProductsRepo.saveDecisions([{ key: 'not:tiktok:99:A-1', decision: 'not', updatedAt: t0 }])

    const edit = (id: string, status: string) => ({ id, batchId: `b-${id}`, platform: 'tiktok', shopKey: 'key-a', productId: '99', title: 'x', thumb: '', status, overwrite: false, values: { origin: 'o', company: 'c', address: 'a' }, createdAt: t0, updatedAt: t0 }) as any
    storeEditsRepo.save([edit('e1', 'done'), edit('e2', 'queued'), { ...edit('e3', 'done'), values: undefined, kind: 'price', skus: [{ skuId: 's1', name: '', from: 2, to: 1 }] }, { ...edit('e4', 'done'), values: undefined, kind: 'copy', source: { shopKey: 'key-a', productId: '98' }, codes: [], mode: 'draft', stock: 1 }])

    await sync(a)
    assert.ok(pushed >= 6, String(pushed))
    await sync(a)
    assert.equal(pushed, 0, '没变化不重复上传')
    const cloud = (await client.sync.pull(0)).changes
    assert.ok(!cloud.some((item) => item.id === 'd2'), '正在排队发布的草稿不上传，免得两台电脑一起发')
    assert.deepEqual(cloud.filter((item) => item.collection === 'store-edits').map((item) => item.id), ['b-e1', 'b-e3', 'b-e4'], '还在改的一批不上传')
    assert.deepEqual(cloud.filter((item) => item.collection === 'store-edits').map((item) => ((item.data as any).rows.length)), [1, 0, 0], '旧版只认识补资料，别的另放')
    assert.ok(!JSON.stringify(cloud).includes('key-a'), '云端不存本机店铺编号')
    assert.ok(!JSON.stringify(cloud).includes('raw'), '原始资料不上传')

    // 新电脑：还没加店铺，下图时断网
    offline = true
    await sync(b)
    assert.equal((await brandTemplatesService.syncExport()).templates.length, 0)
    assert.equal(pushed, 0, '没拿全的不会反过来盖掉云端')
    offline = false
    await sync(b)
    let brand = await brandTemplatesService.syncExport()
    assert.equal(brand.kit.brandName, 'LUMÉE')
    assert.ok(brand.kit.logoPath!.startsWith(b.dir) && existsSync(brand.kit.logoPath!))
    assert.equal(brand.templates[0].name, '我的丝绒')
    assert.ok(existsSync(brand.templates[0].scenePath!))
    assert.equal(brand.backups.length, 0, '店铺还没加，备份先留着')
    assert.deepEqual(codes(), {})
    let drafts = (await listingDraftsService.syncExport()).drafts
    assert.deepEqual(drafts.map((item) => item.id), ['d1'])
    assert.equal(drafts[0].productId, 'local-b')
    assert.deepEqual([drafts[0].images.length, drafts[0].sourceImages.length], [1, 1], '文件没了的图去掉')
    assert.ok(existsSync(drafts[0].images[0].path))
    assert.equal(drafts[0].publishes[0].shopKey, '@tiktok:7495')
    assert.equal(storeProductsRepo.decisions().get('not:tiktok:99:A-1')?.decision, 'not')

    // 加了同一个店：款号、备份、发布记录自动对上
    addShop(b, 'key-b', '7495')
    await sync(b)
    assert.deepEqual(codes(), { 'key-b:s1': 'A-1', 'key-b:s2': 'B-2' })
    assert.deepEqual(storeEditsRepo.batch('b-e1').map((row) => [row.shopKey, row.status]), [['key-b', 'done']])
    assert.deepEqual(storeEditsRepo.batch('b-e3').map((row: any) => [row.shopKey, row.skus[0].to]), [['key-b', 1]])
    assert.deepEqual(storeEditsRepo.batch('b-e4').map((row: any) => row.source.shopKey), ['key-b'])
    brand = await brandTemplatesService.syncExport()
    assert.deepEqual([brand.backups[0].shopKey, brand.backups[0].images[0].uri], ['key-b', 'old'])
    drafts = (await listingDraftsService.syncExport()).drafts
    assert.equal(drafts[0].publishes[0].shopKey, 'key-b')
    await sync(b)
    assert.equal(pushed, 0, '拉下来的不再传回去')

    // 两台各改各的款号，合在一起；取消绑定也传过去
    await new Promise((resolve) => setTimeout(resolve, 5))
    use(b)
    sellerInventoryRepo.setMappings([{ skuKey: 'key-b:s1', code: 'A-9' }, { skuKey: 'key-b:s3', code: 'C-3' }])
    use(a)
    sellerInventoryRepo.setMappings([{ skuKey: 'key-a:s2', code: '' }, { skuKey: 'key-a:s4', code: 'D-4' }])
    await sync(b); await sync(a); await sync(b); await sync(a)
    assert.deepEqual(codes(), { 'key-a:s1': 'A-9', 'key-a:s3': 'C-3', 'key-a:s4': 'D-4' })
    use(b)
    assert.deepEqual(codes(), { 'key-b:s1': 'A-9', 'key-b:s3': 'C-3', 'key-b:s4': 'D-4' })

    // 在新电脑改品牌资料，旧电脑跟上
    await brandTemplatesService.saveKit({ brandName: 'LUMÉE 2' })
    await sync(b); await sync(a)
    assert.equal((await brandTemplatesService.syncExport()).kit.brandName, 'LUMÉE 2')

    // 本机数据意外变空：从云端取回，云端不受影响
    put(b, 'brand-templates.json', {})
    put(b, 'listing-drafts.json', {})
    await sync(b)
    brand = await brandTemplatesService.syncExport()
    assert.deepEqual([brand.templates.length, brand.kit.brandName, (await listingDraftsService.syncExport()).drafts.length], [1, 'LUMÉE 2', 1])
    await sync(a)
    assert.equal((await brandTemplatesService.syncExport()).templates.length, 1)

    // 明确点了删除：两边都没有
    use(b)
    await brandTemplatesService.removeTemplate('t1')
    await listingDraftsService.remove('d1')
    await sync(b); await sync(a)
    assert.equal((await brandTemplatesService.syncExport()).templates.length, 0)
    assert.deepEqual((await listingDraftsService.syncExport()).drafts.map((item) => item.id), ['d2'])
    await sync(b)
    assert.equal((await brandTemplatesService.syncExport()).templates.length, 0)
    console.log('store-sync smoke: ok')
  } finally {
    setSellerInventoryDependenciesForTest({})
    sellerInventoryRepo.close()
    app.server.close()
    app.db.close()
    try { rmSync(root, { recursive: true, force: true }) } catch { /* Windows 会稍后清理 */ }
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
