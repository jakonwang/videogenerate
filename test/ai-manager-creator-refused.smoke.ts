/**
 * 达人类点「不要」：等批准状态下，7 天内不再提同一个人 / 同一款，别的人照常提。
 * 运行：npx tsx test/ai-manager-creator-refused.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'vg-creator-refused-'))
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = join(root, 'user')
const DAY = 86_400_000

async function main() {
  const { aiManager, setAiManagerTestDependencies } = await import('../src/main/modules/ai-manager/service')
  const { refusalsOf, withoutRefused } = await import('../src/main/modules/ai-manager/creatorRefused')
  const { aiManagerDayKey, normalizeAiManagerSettings } = await import('../src/shared/aiManager')
  let now = new Date(2026, 11, 23, 11).getTime()
  const person = (id: string) => ({ creatorId: id, handle: `h${id}`, nickname: id, text: `hi ${id}` })
  const base = (kind: string, tool: string, payload: any, ids: string[], tail = '') => ({
    key: `creators:${kind}:s1${tail}:${aiManagerDayKey(now)}`, tool, area: 'creators', title: `请 ${ids.length} 位达人 ${kind}`, reason: 'x', undoable: false, priority: 2, forceApprove: true, payload,
    people: ids.map((id) => ({ id, handle: id, nickname: id })), chats: ids.map((id) => ({ id, handle: id, them: '', reply: `hi ${id}`, at: now })), shopName: 'S', size: ids.length, evidence: { metrics: [], confidence: 2, cost: '1' },
  }) as any
  const sellers = (kind: string, ids: string[]) => base(kind, 'creator_nudge', { type: 'creator', op: 'comeback', shopId: 's1', creators: ids.map(person) }, ids)
  const nudge = (pairs: Record<string, string>) => base('nudge', 'creator_nudge', { type: 'creator', op: 'nudge', shopId: 's1', applyIds: Object.keys(pairs), creators: pairs }, Object.keys(pairs))
  const scout = (code: string, ids: string[]) => { const item = base('scout', 'creator_invite', { type: 'creator', op: 'invite', shopId: 's1', count: ids.length, creators: ids.map(person), products: [{ productId: '1', title: 'x', commission: 10 }] }, ids, `:${code}`); return { ...item, title: `给主推款 ${code}（项链）请 ${ids.length} 位新达人` } }
  const invite = () => base('invite', 'creator_invite', { type: 'creator', op: 'invite', shopId: 's1', count: 20 }, [])
  let found: any[] = []
  setAiManagerTestDependencies({
    now: () => now, autopilotProposals: async () => [], gmv: () => ({ recommendations: [], campaigns: [] }), gmvAlerts: () => [], topFixes: async () => undefined as any,
    adTotals: () => ({ gmv: 0, cost: 0, adSource: 'campaign', dataThrough: '2026-12-22', currency: 'VND', recent: null, adIssue: null }),
    adConnection: () => 'valid', syncAds: async () => undefined, evaluateAds: async () => undefined, syncToday: async () => undefined, adSyncedAt: () => now, todaySpend: async () => 0,
    adRange: () => ({ gmv: 0, cost: 0, currency: 'VND' }), productDaily: () => [], margins: () => new Map(), profitReviewData: async () => ({ campaigns: [], creatives: [], videoIds: new Map() }),
    creatorCandidates: async () => found,
    creatorSplitContext: async (input: any) => ({ ...input, contacted: new Set(), waiting: new Set() }),
    executeCreator: async () => ({ result: 'ok', route: '/x', size: 1 }),
  } as any)
  await aiManager.saveSettings({ enabled: true, useAi: false, mode: 'suggest', syncAds: false, areas: { content: false, ads: false, creators: true, publish: false, launch: false } as any })
  const pending = async () => (await aiManager.state()).pending.filter((item) => item.area === 'creators' && item.status === 'pending')
  const peopleOf = async (kind: string) => (await pending()).filter((item) => item.key.startsWith(`creators:${kind}:`)).flatMap((item) => (item.people || []).map((p) => p.id)).sort()
  const day = async (list: () => any[], days = 1) => { now += days * DAY; found = list(); await aiManager.run('manual') }

  // 第一天全部点「不要」
  await day(() => [sellers('comeback', ['1', '2']), sellers('newstyle', ['3']), sellers('trynew', ['4']), nudge({ a1: '5' }), scout('D-12', ['6', '7']), invite()], 0)
  assert.equal((await pending()).length, 6)
  for (const item of await pending()) await aiManager.skip(item.id)

  // 第二天：同样的人不提，换了样品编号也认得；新的人照常提
  await day(() => [sellers('comeback', ['1', '2', '9']), sellers('newstyle', ['3']), sellers('trynew', ['4', '1']), nudge({ a2: '5', a3: '8' }), scout('D-12', ['20', '21']), scout('D-13', ['6', '22']), invite()])
  assert.deepEqual(await peopleOf('comeback'), ['9'])
  assert.deepEqual(await peopleOf('newstyle'), [])
  assert.deepEqual(await peopleOf('trynew'), ['1'], '按类别记：拒绝过再拍的，试新品类照常问')
  assert.deepEqual(await peopleOf('nudge'), ['a3'], '同一个人换一份样品也不催')
  assert.deepEqual(await peopleOf('scout'), ['22'], 'D-12 整款不提；D-13 照常，只去掉拒绝过的人')
  assert.equal((await pending()).some((item) => item.key.startsWith('creators:invite:')), false)
  const comeback = (await pending()).find((item) => item.key.startsWith('creators:comeback:'))!
  assert.match(comeback.title, /请 1 位/)
  assert.match((await pending()).find((item) => item.key.startsWith('creators:scout:'))!.title, /D-13（项链）请 1 位/)

  // 批准时去掉的人也记 7 天
  await day(() => [sellers('comeback', ['30', '31'])])
  await aiManager.approve((await pending()).find((item) => (item.people || []).some((p) => p.id === '30'))!.id, { exclude: ['30'] })
  await day(() => [sellers('comeback', ['30', '31'])])
  assert.equal((await peopleOf('comeback')).includes('30'), false)

  // 过了 7 天可以再提
  await day(() => [sellers('newstyle', ['3']), scout('D-12', ['6']), invite()], 6)
  assert.deepEqual([await peopleOf('newstyle'), await peopleOf('scout')], [['3'], ['6']])
  assert.equal((await pending()).some((item) => item.key.startsWith('creators:invite:')), true)

  // 店长自己做断了的（只停一天、没有人名单）不算你拒绝；别的店不受影响
  const refusals = refusalsOf({ skipped: [{ key: `creators:comeback:auto:s1:2026-12-23`, at: now }, { key: 'creators:comeback:s2:2026-12-23', at: now, people: ['1'] }], proposals: [] }, now)
  assert.equal(withoutRefused([sellers('comeback', ['1'])], refusals)[0]!.size, 1)

  // 新开关：默认关；只改它时别的数不动
  const { normalizeAiManagerCaps, mergeCreatorCaps } = await import('../src/shared/aiManagerCaps')
  assert.equal(normalizeAiManagerSettings({}).caps.creators.scoutSearch, false)
  assert.equal(normalizeAiManagerCaps({ creators: { scoutSearch: 'yes' } }).creators.scoutSearch, false)
  const saved = await aiManager.saveSettings({ caps: { creators: { messagesPerDay: 7 } } as any })
  assert.equal(saved.caps.creators.scoutSearch, false)
  assert.deepEqual([(await aiManager.saveSettings({ caps: { creators: { scoutSearch: true } } as any })).caps.creators].map((item) => [item.scoutSearch, item.messagesPerDay]), [[true, 7]])
  assert.equal(mergeCreatorCaps({ ...saved.caps.creators, scoutSearch: true }, { messagesPerDay: 3 }).scoutSearch, true)

  console.log('ai-manager creator refused smoke ok')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
