import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import {
  COLLECT_SEARCHES_PER_DAY, COLLECT_TARGET, collectBlocks, collectKindOf, collectKinds, collectNeed, collectQueries, collectWhy, estimateCollect, nextSearch, normalizeCollect, queryKey, searchExtras,
  type SearchMark,
} from '../src/shared/referenceCollect'
import { collectedVideo, collectReferences, collectState, collectTick, setReferenceCollectTestDependencies, withCollected, type LocalVideo } from '../src/main/modules/ai-manager/referenceCollect'
import { parseReferenceVet, type ReferenceVet } from '../src/shared/referenceVet'
import { kindOfTitle, type ViralKind } from '../src/shared/viralKinds'
import type { ProductionReference } from '../src/main/modules/ai-manager/dailyProduction'

const DAY = 86_400_000
let now = new Date(2026, 11, 26, 9).getTime()

const vet = (sells: string, problems: string[] = []): ReferenceVet => parseReferenceVet({ sells, pose: 'worn', poses: ['worn'], distance: 'close', angle: 'front', face: 'none', problems })!
let serial = 0
const video = (kindTitle: string, more: object = {}) => ({ id: `77${String((serial += 1)).padStart(17, '0')}`, handle: 'someone', platform: 'tiktok' as const, desc: kindTitle, createdAt: now - 5 * DAY, plays: 120_000, likes: 6_000, comments: 1, shares: 1, ...more })
const ad = (id: number, kind: ViralKind = 'earring', orders = 5): ProductionReference => ({ creativeId: `76${String(id).padStart(17, '0')}`, productId: '', kind, source: 'ad', orders, roi: 3, why: '' })
const ON = { enabled: true, pickFirst: true, kinds: { earring: { enabled: true }, necklace: { enabled: true }, ring: { enabled: false } } }

function sharedTests() {
  // 认品类：带声调的词、不带声调的话题、别的语言
  for (const [title, kind] of [['Dây chuyền nữ xinh #xuhuong', 'necklace'], ['Mê chưa mấy bà #khuyentai', 'earring'], ['xinh quá #vongco #xh', 'necklace'], ['#lactay bạc', 'bracelet'], ['#nhanbac đẹp', 'ring'], ['#lacchan', 'anklet'], ['สร้อยคอ', 'necklace'], ['gelang kaki', 'anklet'], ['Dây đeo điện thoại', 'phone_strap']] as const) assert.equal(collectKindOf(title), kind, title)
  // 说了几种、成套、手机壳、教程、没说清的都不要；#nhanh 是「快」不是戒指
  for (const title of ['Dây chuyền và lắc tay', 'Bộ trang sức dây chuyền', 'Ốp lưng đính nhẫn', 'Hướng dẫn làm dây chuyền', 'xinh quá #xuhuong', '#nhanh tay', '#bongtai #daychuyen']) assert.equal(collectKindOf(title), null, title)
  // 每个搜索词自己都认得是哪个品类，不然搜出来的一条也留不下
  for (const kind of ['earring', 'necklace', 'bracelet', 'ring', 'anklet', 'phone_strap'] as const) for (const query of collectQueries(kind)) assert.equal(kindOfTitle(query.keyword), kind, query.keyword)

  const good = video('Dây chuyền nữ')
  assert.equal(collectBlocks(good, 'necklace', now), '')
  assert.ok(collectBlocks(good, 'ring', now))
  assert.equal(collectBlocks({ ...good, plays: 9_000 }, 'necklace', now), '不够火')
  assert.equal(collectBlocks({ ...good, likes: 100 }, 'necklace', now), '不够火', '播放是堆出来的')
  assert.equal(collectBlocks({ ...good, seconds: 180 }, 'necklace', now), '太长或太短')
  assert.equal(collectBlocks({ ...good, isImage: true }, 'necklace', now), '是图文')
  assert.equal(collectBlocks({ ...good, createdAt: now - 300 * DAY }, 'necklace', now), '太旧')
  assert.deepEqual([...searchExtras({ search_item_list: [{ aweme_info: { aweme_id: '1', video: { duration: 12_500 } } }, { aweme_info: { aweme_id: '2', image_post_info: {} } }, {}] })], [['1', { seconds: 12.5 }], ['2', { isImage: true }]])

  // 没成交数据要照实说，不能写成卖了几单
  assert.equal(collectWhy({ plays: 123_456, likes: 8_000 }), '同类热门视频，播放 12.3 万、点赞 8000（没有成交数据）')

  // 开关：三道都开才采；没写过设置当默认开
  assert.deepEqual(collectKinds(ON), ['earring', 'necklace'])
  assert.deepEqual(collectKinds({ ...ON, enabled: false }), [])
  assert.deepEqual(collectKinds({ ...ON, pickFirst: false }), [])
  assert.deepEqual(collectKinds({ ...ON, collect: { enabled: false } }), [])
  assert.deepEqual(collectKinds({ ...ON, kinds: { other: { enabled: true } } }), [], '其他商品只照自己的')
  assert.deepEqual(normalizeCollect(undefined), { enabled: true, maxYuan: 2, perDay: 40 })
  assert.deepEqual(normalizeCollect({ maxYuan: 999, perDay: -3 }), { enabled: true, maxYuan: 50, perDay: 0 })
  assert.equal(normalizeCollect({ maxYuan: 0 }).maxYuan, 0, '0 是不花钱，不是没填')

  assert.deepEqual([collectNeed(7, 0), collectNeed(40, 0), collectNeed(40, 3), collectNeed(500, 1)], [33, 3, 0, 2])

  // 搜索顺序：没搜过的 → 有收获的往后翻 → 隔一周从头；一天有上限
  const first = nextSearch('necklace', {}, 0, now)!
  assert.equal(first.query.region, 'VN')
  assert.equal(nextSearch('necklace', {}, COLLECT_SEARCHES_PER_DAY, now), null)
  const all = (mark: Partial<SearchMark>) => Object.fromEntries(collectQueries('necklace').map((query) => [queryKey(query), { at: now, pages: 1, found: 10, kept: 0, ...mark }]))
  assert.equal(nextSearch('necklace', all({}), 0, now), null, '刚搜过又没收获，别再花钱')
  assert.deepEqual(nextSearch('necklace', all({ kept: 2, next: { offset: '20' } }), 0, now)!.next, { offset: '20' })
  assert.equal(nextSearch('necklace', all({ kept: 2, pages: 3, next: { offset: '60' } }), 0, now), null)
  assert.equal(nextSearch('necklace', all({ kept: 2, next: { offset: '20' } }), 0, now + 8 * DAY)!.next, undefined)

  assert.deepEqual([estimateCollect(40).looks, estimateCollect(40).searches, estimateCollect(40).yuan], [80, 20, 3.6])
}

type World = { searches: string[]; looks: string[]; vets: Record<string, ReferenceVet>; judge: (id: string) => ReferenceVet | string; page: () => ReturnType<typeof video>[]; fen: number; local: LocalVideo[]; ready: boolean }
function world(more: Partial<World> = {}): World {
  const w: World = { searches: [], looks: [], vets: {}, judge: () => vet('necklace'), page: () => Array.from({ length: 5 }, () => video('Dây chuyền nữ')), fen: 10, local: [], ready: true, ...more }
  setReferenceCollectTestDependencies({
    now: () => now, ready: async () => w.ready, local: async () => w.local, vets: async () => w.vets,
    search: async (query, next) => { w.searches.push(`${query.keyword}/${next?.offset || 0}`); return { videos: w.page(), fen: w.fen, next: { offset: '20' } } },
    look: async (refs) => {
      const failed = new Map<string, string>()
      for (const { creativeId } of refs) { w.looks.push(creativeId); const got = w.judge(creativeId); if (typeof got === 'string') failed.set(creativeId, got); else w.vets[creativeId] = got }
      return failed
    },
  })
  return w
}
const clean = (dir: string) => rm(path.join(dir, 'db'), { recursive: true, force: true })
const run = (more: Partial<Parameters<typeof collectReferences>[0]> = {}) => {
  const input = { settings: { enabled: true, maxYuan: 2, perDay: 40 }, kinds: ['necklace' as ViralKind], references: [], bad: {}, ...more }
  return collectReferences({ latest: async () => ({ settings: input.settings, kinds: input.kinds }), ...input })
}
const tick = (production: Parameters<typeof collectTick>[0]['production'], latest: Parameters<typeof collectTick>[0]['latest'] = async () => production) => collectTick({ production, latest, references: [], bad: {} })

async function main() {
  sharedTests()
  const dir = await mkdtemp(path.join(os.tmpdir(), 'reference-collect-'))
  configureAppPathRuntime({ dataDir: dir, userDataDir: dir })
  try {
    // 开关关着：搜索、下载、看图都不动
    let w = world()
    assert.equal(await tick({ ...ON, collect: { enabled: false } }), null)
    assert.equal(await tick({ ...ON, pickFirst: false }), null)
    assert.deepEqual([w.searches, w.looks], [[], []])

    // 采一轮：搜到的体检过了才进库，超不过一天的花费上限和搜索次数
    let out = await run()
    assert.equal(w.searches.length, COLLECT_SEARCHES_PER_DAY)
    assert.equal(out.added, 20)
    assert.equal(out.stopped, 'nothing')
    assert.ok(Math.abs(out.yuan - 0.8) < 1e-6, `搜 4 次 0.4 + 看 20 条 0.4，实际 ${out.yuan}`)
    const refs = await withCollected([ad(1)])
    assert.equal(refs.length, 21)
    assert.equal(refs[0]!.source, 'ad', '有成交的在前')
    assert.ok(refs.slice(1).every((item) => item.source === 'radar' && item.orders === 0 && item.why.includes('没有成交数据')))
    assert.deepEqual(await collectedVideo(refs[1]!.creativeId), { handle: 'someone' })
    assert.equal(await collectedVideo('7000000000000000000'), null)

    // 重启（丢掉内存、重读文件）当天再跑：不重复搜、不重复看
    const vets = w.vets
    w = world({ vets })
    out = await run()
    assert.deepEqual([w.searches.length, w.looks.length, out.yuan], [0, 0, 0])
    // 第二天接着补，看过的不再看
    now += DAY
    out = await run()
    assert.ok(w.searches.length > 0 && w.looks.every((id) => !refs.some((item) => item.creativeId === id)))

    // 花费上限：到了就停
    await clean(dir); w = world()
    out = await run({ settings: { enabled: true, maxYuan: 0.15, perDay: 40 } })
    assert.equal(out.stopped, 'limit')
    assert.ok(out.yuan <= 0.15 + 1e-9 && w.searches.length === 1 && w.looks.length === 2)
    // 条数上限
    await clean(dir); w = world()
    out = await run({ settings: { enabled: true, maxYuan: 2, perDay: 3 } })
    assert.deepEqual([w.looks.length, out.stopped], [3, 'limit'])
    // 上限 0 元：一次请求都没有
    await clean(dir); w = world()
    await run({ settings: { enabled: true, maxYuan: 0, perDay: 40 } })
    assert.deepEqual([w.searches, w.looks], [[], []])
    // 用了缓存不算钱
    await clean(dir); w = world({ fen: 0, page: () => [] })
    assert.equal((await run()).yuan, 0)

    // 不合格的记着，以后再搜到也不看
    await clean(dir)
    const same = Array.from({ length: 4 }, () => video('Dây chuyền nữ'))
    w = world({ page: () => same, judge: () => vet('necklace', ['many_designs']) })
    out = await run()
    assert.deepEqual([w.looks.length, out.added], [4, 0])
    assert.equal((await withCollected([])).length, 0)

    // 下不了的隔天再试，三次就算了
    await clean(dir)
    const one = video('Dây chuyền nữ')
    w = world({ page: () => [one], judge: () => '参考视频没下载下来' })
    for (let i = 0; i < 5; i += 1) { await run(); now += DAY }
    assert.equal(w.looks.length, 3)
    assert.equal((await collectState()).kinds.necklace!.no, 1)

    // 搜索报错：歇着，歇完那个词还能搜；额度不退
    await clean(dir); w = world()
    let down = true
    setReferenceCollectTestDependencies({ now: () => now, ready: async () => true, local: async () => [], vets: async () => w.vets, look: async () => new Map(), search: async (query) => { w.searches.push(query.keyword); if (down) throw new Error('HTTP 502'); return { videos: [], fen: 10 } } })
    assert.equal((await tick(ON))!.stopped, 'error')
    assert.equal((await collectState()).today.yuan, 0.1)
    assert.equal(await tick(ON), null, '歇着的时候不请求')
    assert.equal(w.searches.length, 1)
    down = false
    now += 31 * 60_000
    await tick(ON)
    assert.equal(w.searches[1], w.searches[0])

    // 跑到一半改设置：下一次搜、下一批看之前就停
    const NECK = { ...ON, kinds: { necklace: { enabled: true } } }
    const stops: Array<[string, Parameters<typeof collectTick>[0]['production'] | null]> = [['店长关了、刹车、到花费上限', null], ['关了自动找参考', { ...NECK, collect: { enabled: false } }], ['关了每天出片', { ...NECK, enabled: false }], ['这个品类关了', { ...NECK, kinds: {} }]]
    for (const [name, changed] of stops) {
      // 搜完一次就改：不看；看完第一批再改：不搜也不看
      for (const after of ['search', 'look'] as const) {
        await clean(dir); w = world()
        const got = (await tick(NECK, async () => (w[after === 'search' ? 'searches' : 'looks'].length ? changed : NECK)))!
        assert.deepEqual([got.stopped, w.searches.length, w.looks.length], ['off', 1, after === 'search' ? 0 : 4], `${name} ${after}`)
      }
    }
    // 一开始就不许：一次都不请求；读不到设置也停
    await clean(dir); w = world()
    assert.equal((await tick(NECK, async () => null))!.stopped, 'off')
    now += DAY
    assert.equal((await tick(NECK, async () => { throw new Error('读不到') }))!.stopped, 'off')
    assert.deepEqual([w.searches, w.looks], [[], []])
    // 中途把每天元数调低：按新的算
    await clean(dir); w = world()
    out = (await tick(NECK, async () => ({ ...NECK, collect: { enabled: true, maxYuan: w.looks.length ? 0.1 : 2, perDay: 40 } })))!
    assert.deepEqual([out.stopped, w.searches.length, w.looks.length], ['limit', 1, 4])

    // 本机下载过的：不花钱就能补上，开关不管；够的品类不补；看的时候只花看图的钱；没登录也能看
    await clean(dir)
    w = world({ ready: false, local: [{ id: '7000000000000000027', title: 'Dây chuyền nữ cỏ bốn lá', handle: 'someone', at: now - 3 * DAY }, { id: '7000000000000000028', title: 'Bông tai nữ', handle: 'x', at: now }] })
    const earrings = Array.from({ length: COLLECT_TARGET }, (_, index) => ad(index + 1))
    const mixed = await withCollected(earrings)
    assert.deepEqual(mixed.slice(COLLECT_TARGET).map((item) => [item.creativeId, item.kind]), [['7000000000000000027', 'necklace']])
    out = await run({ references: mixed })
    assert.deepEqual([w.searches.length, w.looks.length, out.added, out.yuan, out.stopped], [0, 1, 1, 0.01, 'offline'])
    assert.equal((await withCollected(earrings)).length, COLLECT_TARGET + 1, '不重复')

    // 够了：几天里只换几条新的；新的够了就不搜
    await clean(dir)
    w = world({ judge: () => vet('earring'), page: () => Array.from({ length: 8 }, () => video('Bông tai nữ')) })
    out = await run({ kinds: ['earring'], references: earrings })
    assert.deepEqual([out.added, out.stopped, w.searches.length], [3, 'enough', 1])
    now += DAY
    assert.equal((await run({ kinds: ['earring'], references: earrings })).added, 0)
    now += 3 * DAY
    assert.equal((await run({ kinds: ['earring'], references: earrings })).added, 3)
    // 过时的换掉，不会换到不够数
    now += 130 * DAY
    await run({ kinds: ['earring'], references: earrings })
    const text = JSON.parse(await readFile(path.join(dir, 'db', 'ai-manager-reference-collect.json'), 'utf8')) as { items: Record<string, { status: string }> }
    assert.equal(Object.values(text.items).filter((item) => item.status === 'old').length, 6)
    await run({ kinds: ['earring'], references: [], settings: { enabled: true, maxYuan: 0, perDay: 0 } })
    assert.ok((await collectState()).kinds.earring!.ok >= 3)
    console.log('reference-collect smoke ok')
  } finally {
    setReferenceCollectTestDependencies(null)
    await rm(dir, { recursive: true, force: true })
  }
}
void main().catch((error) => { console.error(error); process.exit(1) })
