/**
 * 成片库：收录（混剪 / 旧版模板）、发布状态、移除、款式对得上。不联网、不出片。
 *   ELECTRON_RUN_AS_NODE=1 npx electron --import tsx test/mix-library.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { makeSampleVideos } from './fixtures/sampleVideos'

process.env.VIDEOGENERATE_DATA_DIR = mkdtempSync(join(tmpdir(), 'mixlibrary-'))
const req = createRequire(__filename)

async function main() {
  const videos = makeSampleVideos(join(process.env.VIDEOGENERATE_DATA_DIR!, 'samples'), 3)
  const { mixLedger } = req('../src/main/modules/mix-studio/insights') as typeof import('../src/main/modules/mix-studio/insights')
  const { productsRepo } = req('../src/main/modules/products/repo') as typeof import('../src/main/modules/products/repo')
  const { mixPoolService } = req('../src/main/modules/mix-pool/service') as typeof import('../src/main/modules/mix-pool/service')
  const { mixStudioService } = req('../src/main/modules/mix-studio/service') as typeof import('../src/main/modules/mix-studio/service')
  const { creatokPublisherRepo } = req('../src/main/modules/tiktok-publisher/repo') as typeof import('../src/main/modules/tiktok-publisher/repo')

  const asset = (i: number) => ({ id: `a${i}`, filePath: videos[i]!, fileName: `v${i}.mp4`, fileSize: 1, durationSec: 0, createdAt: Date.now() })
  const a = await productsRepo.upsert({ name: '款式 A', type: 'earring', assets: { hook: [asset(0)] } } as any)
  const b = await productsRepo.upsert({ name: '款式 B', type: 'earring', assets: { hook: [asset(1)] } } as any)
  for (const p of [a, b]) await mixPoolService.syncLinked(p.id)
  mixPoolService.process('')
  for (let i = 0; i < 200 && mixPoolService.isRunning(''); i++) await new Promise((r) => setTimeout(r, 200))
  const pool = await mixPoolService.overview('')
  const clipA = pool.clips.find((c) => c.productId === a.id)!
  const clipB = pool.clips.find((c) => c.productId === b.id)!
  assert.ok(clipA && clipB, '全部商品模式把两个商品都切好了')
  assert.ok((await mixPoolService.overview(a.id)).clips.every((c) => c.productId === a.id), '按商品取镜头不串款')

  const task = (id: string, productId: string, outPath: string, clipId?: string) => ({
    id, productId, outPath, status: 'done', plan: { totalDurationSec: 12, segments: [] },
    mix: clipId ? { mode: 'auto', formulaId: 'builtin:result_first', formulaName: '效果先行', hookClipId: clipId, clipIds: [clipId], title: `标题 ${id}`, voiceover: '', language: 'vi-VN' } : undefined,
  }) as any
  await mixLedger.recordRender(task('m1', a.id, videos[0]!, clipA.id))
  await mixLedger.recordRender(task('m2', b.id, videos[1]!, clipB.id))
  await mixLedger.recordRender(task('old', a.id, videos[2]!))
  await mixLedger.recordRender(task('gone', a.id, join(tmpdir(), 'no-such.mp4')))
  await mixLedger.recordRender({ ...task('failed', a.id, videos[0]!), status: 'error' })

  let lib = await mixStudioService.library()
  assert.deepEqual(lib.map((e) => e.id).sort(), ['m1', 'm2', 'old'])
  const get = (id: string) => lib.find((e) => e.id === id)!
  assert.ok(lib.every((e) => e.posterPath && e.publishState === 'none'))
  assert.equal(get('m1').shots.length, 1)
  assert.equal(get('old').legacy, true)
  assert.equal((await mixStudioService.insights()).totals.rendered, 2, '旧版模板不进剪法打分')
  assert.equal((await mixStudioService.ledger()).length, 2)

  // 送去发布：带上对应款式和标题
  await mixStudioService.sendToPublish(['m1', 'm2'])
  const drafts = await creatokPublisherRepo.list()
  assert.equal(drafts.find((d) => d.sourceRef === 'mix:m1')!.localProductId, a.id)
  assert.equal(drafts.find((d) => d.sourceRef === 'mix:m2')!.localProductId, b.id)
  assert.equal(drafts.find((d) => d.sourceRef === 'mix:m1')!.videoTitle, '标题 m1')
  await creatokPublisherRepo.upsert({ ...drafts.find((d) => d.sourceRef === 'mix:m2')!, state: 'published' })
  lib = await mixStudioService.library()
  assert.equal(get('m1').publishState, 'sent')
  assert.equal(get('m2').publishState, 'published')

  // 还等着发的，不能连文件删
  assert.deepEqual(await mixStudioService.removeFromLibrary(['m1'], true), { removed: 0, kept: 1 })
  assert.deepEqual(await mixStudioService.removeFromLibrary(['m1'], false), { removed: 1, kept: 0 })
  lib = await mixStudioService.library()
  assert.ok(!get('m1'))
  assert.equal((await mixStudioService.ledger()).length, 2, '移除后效果复盘的数据还在')

  // 别的款式的镜头不让剪进来
  const draft = { id: 'd', formulaId: 'builtin:result_first', shots: [{ clipId: clipB.id, filePath: videos[1] }, { clipId: clipA.id, filePath: videos[0] }] } as any
  const input = { productId: a.id, mode: 'auto', formulaIds: [], count: 1, language: 'vi-VN', voice: '', outDir: join(process.env.VIDEOGENERATE_DATA_DIR!, 'out'), keepOriginalAudio: false, allowAiClips: true, hookLines: [], bodyLines: [], ctaLines: [] } as any
  await assert.rejects(mixStudioService.enqueue(input, [draft]), /不是这个商品/)
  console.log('OK')
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
