import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

/** 越南、泰国一起上新：手填的越南盾绝不能当成泰铢发出去；颜色名、详情图也不能拿越南语的给泰国 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogenerate-markets-'))
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { advanceLaunchPublish, setLaunchPublishTestDependencies } = await import('../src/main/modules/product-launch/publish')
    const { listingDraftsService, setListingDraftsTestDependencies } = await import('../src/main/modules/listing-drafts/service')
    setListingDraftsTestDependencies({ brand: async () => ({ name: 'LUMÉE' }), sleep: async () => undefined } as any)
    const made: any[] = []
    setLaunchPublishTestDependencies({
      chat: async ({ prompt }: any) => (/option names into short Thai/.test(prompt) ? '{"o1":"สีชมพู","o2":"สีขาว"}' : '{}'),
      listing: {
        createFromLaunch: async (input: any) => { made.push(input); return await listingDraftsService.createFromLaunch(input) },
        get: async (id: string) => await listingDraftsService.get(id),
        update: async (input: any) => await listingDraftsService.update(input),
        addImages: async () => undefined, applyImages: async () => undefined, publish: async () => undefined,
        recommendCategories: async () => ({ recent: [], suggested: [] }), categoryAttributes: async () => [],
      } as any,
    })
    const picture = path.join(root, 'a.jpg')
    await (await import('sharp')).default({ create: { width: 900, height: 900, channels: 3, background: '#eee' } }).jpeg().toFile(picture)
    const copy = (title: string) => ({ titles: [title], description: '• abc', flags: [] })
    let seq = 0
    const run = async (markets: string[], item: any, extra = {}) => {
      made.length = 0
      const job: any = { id: `j${(seq += 1)}`, markets, publishMode: 'draft', targets: {} }
      const entries = markets.map((market) => ({ market, shopKey: `s-${market}`, shopName: market, status: 'creating', at: 1 }))
      await advanceLaunchPublish(job, { id: `i${seq}`, productName: 'C-1', category: 'necklace', sourceImagePath: picture, images: [picture], videos: [], stages: {}, copy: { VN: copy('Dây chuyền'), TH: copy('สร้อยคอ') }, variants: [{ id: 'o1', name: '粉', nameVi: 'Hồng' }, { id: 'o2', name: '白', nameVi: 'Trắng' }], brandDetail: [picture], publish: { listings: entries, posts: [] }, ...item } as any, extra)
      return { made: Object.fromEntries(made.map((input) => [input.market, input])), entries, drafts: Object.fromEntries((await listingDraftsService.list()).slice(0, markets.length).map((draft) => [draft.market, draft])) }
    }
    let result = await run(['VN', 'TH'], { price: '199.000' })
    assert.deepEqual([result.made.VN.price, result.made.TH.price], [199000, 0], 'dong is never sent as baht')
    assert.deepEqual([result.drafts.VN.skus[0].price, result.drafts.TH.skus[0].price], [199000, 0])
    assert.ok(result.entries.every((entry) => entry.status === 'missing'), 'waits for the missing price and category')
    assert.deepEqual([result.made.VN.variants[0].nameVi, result.made.TH.variants[0].nameVi], ['Hồng', 'สีชมพู'])
    assert.deepEqual([result.made.VN.descriptionImages.length, result.made.TH.descriptionImages.length], [1, 0], 'Vietnamese detail pictures stay in Vietnam')

    result = await run(['VN', 'TH'], { price: '271000' }, { costCny: 28 })
    assert.equal(result.drafts.TH.skus[0].price, 370, '28 × 4.8 × 2.6 + 20 = 369.44, priced from cost')

    result = await run(['TH'], { price: '฿199.50', brandMarket: 'TH' })
    assert.equal(result.made.TH.price, 199.5)
    assert.equal(result.made.TH.variants[0].nameVi, 'Hồng', 'pictures were made for Thailand already, names are used as they are')
    assert.equal(result.made.TH.descriptionImages.length, 1)
    console.log('product-launch-markets smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
