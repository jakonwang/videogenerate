/** 爆款复刻：成片状态只读查询、「没问题，留下」的小标记。运行：npx tsx test/viral-shoot-outcomes.smoke.ts */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-outcomes-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const job = (id: string, extra = {}) => ({ id, createdAt: 1, updatedAt: 100, status: 'done', step: 'check', referencePath: 'r', productId: 'p', productName: 'A-1', images: {}, takes: {}, finalPath: `${id}.mp4`, usage: { images: 1, videos: 1 }, ...extra }) as any
  const { viralOutcomes } = await import('../src/main/modules/content-hub/viralOutcomes')
  const record = (decision: string, extra = {}) => ({ decision, decidedAt: 200, ...extra }) as any
  const jobs = ['wait', 'ok', 'back', 'redone', 'plan', 'sent', 'asset', 'failed', 'none'].map((id) => job(id, id === 'redone' ? { updatedAt: 300 } : {}))
  assert.deepEqual(viralOutcomes(jobs, {
    'viral:wait': record('pending'), 'viral:ok': record('approved'), 'viral:back': record('redo'), 'viral:redone': record('discarded'), 'viral:plan': record('approved'), 'viral:asset': record('approved', { archivedAssetId: 'x' }), 'viral:failed': record('approved'),
  }, [{ state: 'scheduled', sourceRef: 'viral:plan' }, { state: 'failed', sourceVideoPath: 'sent.mp4' }, { state: 'published', sourceVideoPath: 'sent.mp4' }, { state: 'published', sourceRef: 'asset:x' }, { state: 'failed', sourceRef: 'viral:failed' }] as any), { wait: 'pending', ok: 'approved', back: 'rejected', plan: 'scheduled', sent: 'published', asset: 'published', failed: 'approved' })

  mkdirSync(join(root, 'data', 'db'), { recursive: true })
  writeFileSync(join(root, 'data', 'db', 'viral-shoot.json'), JSON.stringify({ schemaVersion: 1, jobs: [job('a', { status: 'review', problems: ['少一个镜头'] }), job('b')] }))
  const { viralShootService } = await import('../src/main/modules/viral-shoot/service')
  const get = async (id: string) => (await viralShootService.list()).find((item) => item.id === id)!
  assert.equal((await get('a')).kept, undefined, '旧数据没有标记')
  await viralShootService.keep('a')
  await viralShootService.keep('b')
  const kept = await get('a')
  assert.deepEqual([kept.kept, kept.status, kept.updatedAt, kept.problems], [true, 'review', 100, ['少一个镜头']], '只多一个标记，状态和时间都不变')
  assert.equal((await get('b')).kept, undefined, '不是要看一眼的不用标')
  console.log('viral-shoot-outcomes smoke OK')
}
main().finally(() => rmSync(root, { recursive: true, force: true })).then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
