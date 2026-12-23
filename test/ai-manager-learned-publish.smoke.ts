/** 自己发过的成绩只排先后：卖得好的歌、号在前，差的靠后；数不够的、别的品类的不影响。 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { normalizeAutoPublish } from '../src/shared/autoPublish'

const root = mkdtempSync(join(tmpdir(), 'vg-learned-publish-'))
process.env.VIDEOGENERATE_DATA_DIR = root
configureAppPathRuntime({ dataDir: root, userDataDir: root })

async function main() {
  const { autoPublish, setAutoPublishTestDependencies } = await import('../src/main/modules/ai-manager/autoPublish')
  let now = new Date(2026, 11, 24, 10).getTime()
  const learnt = (dim: string, key: string, verdict: string, kind = 'earring') => ({ dim, key, verdict, kind }) as any
  let n = 0
  const publish = async (learned: any[], uids = ['A']) => {
    const ref = `viral:${++n}`
    now += 10 * 86_400_000
    const list: any[] = []
    setAutoPublishTestDependencies({
      now: () => now, syncInbox: async () => undefined, records: async () => [{ ref, line: 'clone', decision: 'approved', firstSeenAt: now, decidedAt: now }] as any,
      kinds: async () => new Map([['p', 'earring' as const]]), learned: async () => learned,
      content: async () => ({ ref, title: ref, productId: 'p', mediaPath: 'a.mp4', mediaType: 'video' }) as any,
      viral: async () => ({ passed: true, caption: 'Xinh' }), media: async () => ({ hasAudio: false, durationSec: 12 }),
      hotMusic: async () => ['31', '32', '33'].map((musicId) => ({ musicId, title: '', plays: 1e6 })), warmMusic: async () => undefined,
      hotSong: async (id) => ({ music: { id, title: 'x', duration: '60', play_url: 'u' } as any }), searchMusic: async () => [],
      shopProduct: async () => ({ id: '17', title: 'Bông tai' }), inShowcase: async () => true, tasks: async () => structuredClone(list),
      createTask: async (_path, defaults) => { const task = { id: `t${n}`, state: 'draft', updatedAt: now, ...defaults } as any; list.push(task); return structuredClone(task) },
      submit: async () => { throw new Error('这里不该提交') },
      accounts: async () => ['A', 'B'].map((uid) => ({ uid, dailyLimit: 20, minGapMinutes: 30, activeStartHour: 0, activeEndHour: 24 })) as any, pauseAccount: async () => undefined,
    })
    await autoPublish.tick(normalizeAutoPublish({ mode: 'approved', accounts: uids.map((uid) => ({ uid })), perDay: 20, since: 1 }), 'VN')
    assert.equal(list.length, 1, '条数不变')
    return list[0]
  }
  assert.equal((await publish([])).music.id, '31')
  assert.equal((await publish([learnt('music', '31', 'bad'), learnt('music', '33', 'good')])).music.id, '33')
  assert.equal((await publish([learnt('music', '31', 'early'), learnt('music', '33', 'good', 'ring')])).music.id, '31')
  for (const [uid, verdict, want] of [['A', 'bad', 'B'], ['B', 'bad', 'A'], ['A', 'good', 'A'], ['B', 'good', 'B']]) {
    assert.equal((await publish([learnt('account', uid!, verdict!)], ['A', 'B'])).connectionUid, want, `${uid} ${verdict}`)
  }
  console.log('ai-manager-learned-publish smoke passed')
}
main().then(() => 0, (error) => { console.error(error); return 1 }).then((code) => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 占用着就留给系统 */ } process.exit(code) })
