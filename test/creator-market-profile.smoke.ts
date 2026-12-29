/**
 * 达人资料不丢、拉黑和排队马上生效：详情带真实资料；广场读到的人改了资料后按新的来；正在邀约队列里的不再选。
 * 后台页是假的，不连平台。运行：npx tsx test/creator-market-profile.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'vg-market-profile-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')

async function main() {
  const { creatorHubRepo: repo } = await import('../src/main/modules/tiktok-creator-hub/repo')
  const { creatorHubService: service, setMarketPageForTest } = await import('../src/main/modules/tiktok-creator-hub/service')
  const { outreachRepo } = await import('../src/main/modules/creator-outreach/repo')
  const now = Date.now()
  repo.saveShop({ id: 's1', name: 'S', region: 'VN', shopId: '1', loginState: 'valid', createdAt: now, updatedAt: now } as any)

  // 达人库、往来记录里都没有的人：资料也要读得到（按编号、按账号都行）
  service.saveProfile({ shopId: 's1', creatorId: '900', tags: ['vip'], note: '老朋友', blocked: true })
  service.saveProfile({ shopId: 's1', creatorId: 'Only.Handle', tags: ['h'] })
  const lone = await service.getCreatorDetail({ shopId: 's1', creatorId: '900' })
  assert.deepEqual([lone.pool, lone.crm, lone.profile?.tags, lone.profile?.note, lone.profile?.blocked], [undefined, undefined, ['vip'], '老朋友', true])
  assert.deepEqual((await service.getCreatorDetail({ shopId: 's1', creatorId: 'Only.Handle' })).profile?.tags, ['h'])
  assert.deepEqual((await service.getCreatorDetail({ shopId: 's1', creatorId: '901', handle: 'only.handle' })).profile?.tags, ['h'])
  assert.equal((await service.getCreatorDetail({ shopId: 's1', creatorId: '902' })).profile, null, '没存过要说清楚，不是读不到')

  // 达人广场：一次读完 4 个人
  let reads = 0
  const wrap = (value: unknown) => ({ value, is_authorized: true, status: 0 })
  const people = ['1', '2', '3', '4'].map((id) => ({ creator_oecuid: wrap(id), handle: wrap(`h${id}`), nickname: wrap(`N${id}`), follower_cnt: wrap('1000') }))
  const contents = { mainFrame: { executeJavaScript: async () => { reads += 1; return { status: 200, text: JSON.stringify({ code: 0, next_pagination: { has_more: false }, creator_profile_list: people }) } } } }
  setMarketPageForTest((_target, task) => task(contents as any))
  const browse = (rules = {}) => service.marketBrowse({ query: { shopId: 's1' }, rules, page: 1 })
  const ids = (page: { rows: Array<{ creatorId: string }> }) => page.rows.map((row) => row.creatorId)
  assert.deepEqual(ids(await browse()), ['1', '2', '3', '4'])

  // 拉黑后马上排除，不用重新读平台；关掉「拉黑」规则时按新资料显示；取消拉黑又回来
  service.saveProfile({ shopId: 's1', creatorId: '2', tags: ['差'], blocked: true })
  const after = await browse()
  assert.deepEqual([ids(after), after.excludedByReason.blocked], [['1', '3', '4'], 1])
  const shown = (await browse({ blocked: false })).rows.find((row) => row.creatorId === '2')!
  assert.deepEqual([shown.blocked, shown.tags], [true, ['差']])
  service.saveProfile({ shopId: 's1', creatorId: '2', blocked: false })
  assert.deepEqual(ids(await browse()), ['1', '2', '3', '4'])

  // 正在邀约队列里的：广场和快速选人都默认排除，原因单独算；「联系过的也显示」时放出来
  const asked: string[] = []
  outreachRepo.busyCreators = (shopId, kind) => { asked.push(`${shopId}:${kind}`); return new Set(['3']) }
  const queued = await browse()
  assert.deepEqual([ids(queued), queued.excludedByReason.queued, queued.excludedByReason.contacted, queued.excluded], [['1', '2', '4'], 1, 0, 1])
  assert.deepEqual(ids(await browse({ contactedDays: 0 })), ['1', '2', '3', '4'])
  service.marketPickStart({ query: { shopId: 's1' }, count: 10 })
  for (let i = 0; service.marketPickProgress('s1')?.status === 'running' && i < 200; i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.deepEqual(ids({ rows: service.marketPickResult('s1') }), ['1', '2', '4'])
  assert.deepEqual([...new Set(asked)], ['s1:invite'])
  assert.equal(reads, 1, '改资料不用重新读平台')

  // 导入名单去邀约用的就是达人库的行：拉黑是真的
  service.saveProfile({ shopId: 's1', creatorId: '4', blocked: true })
  service.saveToLibrary({ shopId: 's1', ids: ['s1:1', 's1:4'], source: 'market' })
  assert.deepEqual((await service.poolRows('s1')).map((row) => [row.creatorId, row.blocked]).sort(), [['1', false], ['4', true]])
  setMarketPageForTest()
  console.log('creator market profile smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
