/**
 * Smoke for the mix performance loop (no network, no render):
 *   ELECTRON_RUN_AS_NODE=1 npx electron --import tsx test/mix-insights.smoke.ts <video1.mp4> [video2.mp4 ...]
 * 不传视频时用 ffmpeg 现场生成 3 段示例视频。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { makeSampleVideos } from './fixtures/sampleVideos'

process.env.VIDEOGENERATE_DATA_DIR = mkdtempSync(join(tmpdir(), 'mixinsights-'))
const req = createRequire(__filename)

async function main() {
  const passed = process.argv.slice(2).filter((p) => p.endsWith('.mp4'))
  const videos = passed.length ? passed : makeSampleVideos(join(process.env.VIDEOGENERATE_DATA_DIR!, 'samples'), 3)
  const ins = req('../src/main/modules/mix-studio/insights') as typeof import('../src/main/modules/mix-studio/insights')
  const { productsRepo } = req('../src/main/modules/products/repo') as typeof import('../src/main/modules/products/repo')
  const { mixPoolService } = req('../src/main/modules/mix-pool/service') as typeof import('../src/main/modules/mix-pool/service')
  const { mixStudioService } = req('../src/main/modules/mix-studio/service') as typeof import('../src/main/modules/mix-studio/service')

  // ---- pure: caption similarity ----
  assert.ok(ins.captionSimilarity('Ai cũng hỏi mình mua khuyên tai ở đâu #fyp', 'ai cũng hỏi mình mua khuyên tai ở đâu') > 0.95)
  assert.ok(ins.captionSimilarity('别再乱买耳环了，先看这个！', '别再乱买耳环了 先看这个') > 0.95)
  assert.ok(ins.captionSimilarity('Everyone keeps asking where I got this', 'Totally different caption about shoes') < 0.4)

  // ---- seed: product + clip pool ----
  const assets: Record<string, any[]> = { hook: [], show: [], detail: [] }
  videos.forEach((v, i) => assets[['hook', 'show', 'detail'][i % 3]!]!.push({ id: `a${i}`, filePath: v, fileName: `v${i}.mp4`, fileSize: 1, durationSec: 0, createdAt: Date.now() }))
  const product = await productsRepo.upsert({ name: 'Insight Ring', type: 'ring', assets } as any)
  await mixPoolService.syncLinked(product.id)
  mixPoolService.process(product.id)
  for (let i = 0; i < 300 && mixPoolService.isRunning(product.id); i++) await new Promise((r) => setTimeout(r, 300))
  const pool = await mixPoolService.overview(product.id)
  const hookClip = pool.clips.find((c) => c.tags?.role === 'hook') ?? pool.clips[0]!

  // ---- ledger: 4 rendered videos (fake files are fine: recordRender checks the path, so point at a real one) ----
  const mk = (id: string, formulaId: string, formulaName: string, title: string, dur: number, hookStyle: string) => ({
    id,
    productId: product.id,
    outPath: videos[0]!,
    status: 'done',
    plan: { totalDurationSec: dur, segments: [] },
    mix: { mode: 'ai', formulaId, formulaName, hookClipId: hookClip.id, clipIds: [hookClip.id], title, voiceover: `${title}. Body. Tap the cart!`, hookStyle, language: 'en-US' },
  })
  const tasks = [
    mk('t1', 'builtin:result_first', '效果先行', 'Everyone keeps asking where I got this ring', 15, 'social proof'),
    mk('t2', 'builtin:result_first', '效果先行', 'This ring looks so expensive but it is not', 14, 'social proof'),
    mk('t3', 'builtin:problem_solution', '痛点 → 解决', 'Tired of rings that turn your finger green?', 16, 'problem question'),
    mk('t4', 'builtin:problem_solution', '痛点 → 解决', 'Stop buying cheap rings', 15, 'myth bust'),
  ]
  for (const t of tasks) await ins.mixLedger.recordRender(t as any)
  assert.equal((await ins.mixLedger.list()).length, 4)

  // t1 was published with a different caption than its on-screen title; t4's creative has a wrong duration.
  const publishTasks = [{ id: 'p1', sourceRef: 'mix:t1', videoTitle: 'where did I get this ring?? everyone asks #ring' }]
  const perf = (g: 'S' | 'A' | 'B' | 'C', roi: string, ctr: string, cvr: string) => ({ available: true, spend: '100', gmv: String(Number(roi) * 100), roi, orders: '5', ctr, cvr })
  const creatives = [
    { creativeId: 'c1', campaignId: 'k', name: 'where did I get this ring?? everyone asks', grade: 'S' as const, durationSeconds: 15.2, performance: perf('S', '4.2', '0.031', '0.045') },
    { creativeId: 'c2', campaignId: 'k', name: 'This ring looks so expensive but it is not', grade: 'A' as const, durationSeconds: 14, performance: perf('A', '3.1', '0.024', '0.03') },
    { creativeId: 'c3', campaignId: 'k', name: 'Tired of rings that turn your finger green?', grade: 'C' as const, durationSeconds: 16, performance: perf('C', '0.8', '0.006', '0.008') },
    { creativeId: 'c4', campaignId: 'k', name: 'Stop buying cheap rings', grade: 'B' as const, durationSeconds: 30, performance: perf('B', '1.5', '0.01', '0.01') },
    { creativeId: 'c5', campaignId: 'k', name: 'Unrelated shoe video', grade: 'S' as const, durationSeconds: 15, performance: perf('S', '5', '0.04', '0.05') },
  ]
  const applied = await ins.mixLedger.applyCreatives(creatives, publishTasks)
  const byId = new Map((await ins.mixLedger.list()).map((e) => [e.id, e]))
  console.log('applied', applied, [...byId.values()].map((e) => `${e.id}->${e.link?.creativeId ?? '-'}(${e.link?.confidence ?? ''})`).join(' '))
  assert.equal(byId.get('t1')!.link?.creativeId, 'c1', 'publish caption match')
  assert.equal(byId.get('t2')!.link?.creativeId, 'c2', 'on-screen title match')
  assert.equal(byId.get('t3')!.link?.creativeId, 'c3')
  assert.equal(byId.get('t4')!.link, undefined, 'duration mismatch must not link')
  assert.equal(applied.newlyLinked, 3)

  // Manual link + idempotent refresh.
  await ins.mixLedger.setLink('t4', { ...creatives[3]!, durationSeconds: 15 })
  const again = await ins.mixLedger.applyCreatives(creatives, publishTasks)
  assert.equal(again.newlyLinked, 0)
  assert.equal((await ins.mixLedger.get('t4'))!.link?.method, 'manual')

  // ---- scoring ----
  const insight = await ins.mixLedger.insights(product.id)
  console.log('formulas', insight.formulas.map((r) => `${r.label}: score=${r.score} weight=${r.weight} S/A=${r.sCount}/${r.aCount}`))
  const rf = insight.formulas.find((r) => r.key === 'builtin:result_first')!
  const ps = insight.formulas.find((r) => r.key === 'builtin:problem_solution')!
  assert.ok(rf.weight > 1.1 && ps.weight < 1, 'winner formula up, loser down')
  assert.ok(rf.weight < 1.6, 'two results must not max out the weight (smoothing)')
  assert.equal(insight.totals.winners, 2)

  // ---- feedback into planning ----
  const input = {
    productId: product.id,
    mode: 'auto' as const,
    formulaIds: ['builtin:result_first', 'builtin:problem_solution'],
    count: 6,
    language: 'en-US' as const,
    voice: 'en-US-JennyNeural',
    outDir: join(process.env.VIDEOGENERATE_DATA_DIR!, 'out'),
    keepOriginalAudio: false,
    allowAiClips: true,
    hookLines: ['Hook {product}'],
    bodyLines: ['Body line.'],
    ctaLines: ['Tap the cart!'],
  }
  const learnedPreview = await mixStudioService.preview(input)
  console.log('learned', learnedPreview.learned)
  const shares = new Map(learnedPreview.learned!.formulaShares.map((f) => [f.formulaId, f.count]))
  assert.ok(shares.get('builtin:result_first')! > shares.get('builtin:problem_solution')!, 'winner formula gets more videos')
  assert.ok(shares.get('builtin:problem_solution')! >= 1, 'loser keeps at least one exploration slot')

  const neutral = await mixStudioService.preview({ ...input, useInsights: false })
  assert.equal(neutral.learned, undefined)

  // Winner remake: same formula and pinned opener.
  const remake = await mixStudioService.preview({ ...input, count: 3, winnerOf: 't1' })
  assert.ok(remake.drafts.every((d) => d.formulaId === 'builtin:result_first'))
  assert.ok(remake.drafts.every((d) => d.shots[0]!.clipId === hookClip.id), 'winner opener pinned')
  // ---- 按 TikTok 视频编号对成绩 ----
  const pm = req('../src/main/modules/mix-studio/postMatch') as typeof import('../src/main/modules/mix-studio/postMatch')
  const { makingVerdict } = req('../src/shared/mixInsights') as typeof import('../src/shared/mixInsights')
  const { getFfmpegExecutable } = req('../src/main/lib/binariesPath') as typeof import('../src/main/lib/binariesPath')
  const idAt = (ms: number, n = 1) => String((BigInt(Math.floor(ms / 1000)) << 32n) + BigInt(n))
  const at = Date.now() + 3_600_000
  assert.ok(Math.abs(pm.postedAtOf(idAt(at))! - at) < 1000)
  assert.equal(pm.videoIdFromLink('https://www.tiktok.com/@a/video/7720994458564709650?x=1'), '7720994458564709650')
  assert.equal(pm.videoIdFromLink('https://vm.tiktok.com/abc'), undefined)
  const shopVideo = (itemId: string, coverFile?: string, views = 100) => ({ itemId, title: 'xinh', creatorHandle: 'shop', productIds: ['P'], views, orders: 2, gmv: 1, syncedAt: 1, coverFile })
  const pub = (id: string, ms: number, extra = {}) => ({ id, state: 'published', productId: 'P', scheduleAt: new Date(ms).toISOString(), ...extra })
  assert.deepEqual(pm.fillPublishVideoIds([pub('a', at)], [shopVideo(idAt(at + 60_000))]), [{ id: 'a', tiktokVideoId: idAt(at + 60_000) }])
  assert.equal(pm.fillPublishVideoIds([pub('a', at)], [shopVideo(idAt(at + 60_000)), shopVideo(idAt(at + 90_000))]).length, 0, '两条都像就不写')
  assert.equal(pm.fillPublishVideoIds([pub('a', at), pub('b', at)], [shopVideo(idAt(at))]).length, 0, '两条记录抢一个视频就不写')
  const ad = (ms: number, n = 7n) => ({ itemId: String((BigInt(Math.floor(ms / 1000)) << 32n) + n), productId: String(pub('a', at).productId) })
  assert.deepEqual(pm.fillPublishVideoIds([pub('a', at)], [], [ad(at + 4_000), ad(at + 240_000)]), [{ id: 'a', tiktokVideoId: ad(at + 4_000).itemId }], '投放里有、差几秒的认；旁边 4 分钟那条是别的号发的')
  assert.equal(pm.fillPublishVideoIds([pub('a', at)], [], [ad(at + 120_000)]).length, 0, '只在投放里、差两分钟的不认')
  assert.equal(pm.fillPublishVideoIds([pub('a', at)], [], [ad(at + 22_000)]).length, 0, '差 20 多秒的是别人刚好发了同款')
  assert.equal(pm.fillPublishVideoIds([pub('a', at)], [], [ad(at + 4_000), ad(at + 9_000)]).length, 0, '两条都像就不写')
  assert.equal(pm.fillPublishVideoIds([pub('a', at)], [shopVideo(idAt(at + 60_000))], [ad(at + 120_000)]).length, 0, '旁边还有一条说不清是谁的，也不写')
  assert.equal(pm.fillPublishVideoIds([pub('a', at, { productId: 'Q' })], [shopVideo(idAt(at))]).length, 0, '商品不同不写')
  // 两条都像时：先看是哪个号发的，再看文案；还分不清就不写
  const by = (n: number, creatorHandle: string, title = 'xinh') => ({ ...shopVideo(idAt(at + 2_000, n)), creatorHandle, title })
  assert.deepEqual(pm.fillPublishVideoIds([pub('a', at, { connectionName: 'mine' }), pub('b', at, { connectionName: 'other' })], [by(1, 'mine'), by(2, 'other')]).map((r) => [r.id, r.tiktokVideoId]), [['a', idAt(at + 2_000, 1)], ['b', idAt(at + 2_000, 2)]])
  assert.equal(pm.fillPublishVideoIds([pub('a', at, { connectionName: 'mine' })], [by(1, 'other'), { ...by(2, 'mine'), productIds: ['Z'] }]).length, 0, '别的号发的不认')
  assert.equal(pm.fillPublishVideoIds([pub('a', at, { videoTitle: 'hoa' })], [by(1, 'mine', 'hoa'), by(2, 'mine', 'nơ')])[0]?.tiktokVideoId, idAt(at + 2_000, 1))
  assert.equal(pm.fillPublishVideoIds([pub('a', at, { videoTitle: 'hoa' })], [by(1, 'mine', 'hoa'), by(2, 'mine', 'hoa')]).length, 0)

  // 手动传的（文案只有 xinh）：封面是第二条成片第 1 秒的画面
  const cover = join(process.env.VIDEOGENERATE_DATA_DIR!, 'cover.png')
  // 彩条边缘太硬，缩小后和真实画面不是一回事；用颜色自然过渡的画面
  const soft = ['0x203040:c1=0xe0a070', '0xf0e0d0:c1=0x305020'].map((colors, i) => {
    const file = join(process.env.VIDEOGENERATE_DATA_DIR!, `soft${i}.mp4`)
    const made = spawnSync(getFfmpegExecutable(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=720x1280:r=30:d=3:n=2:c0=${colors}:x0=0:y0=${i * 1279}:x1=719:y1=${1279 - i * 1279}:speed=0.00001`, '-pix_fmt', 'yuv420p', file])
    assert.equal(made.status, 0, String(made.stderr))
    return file
  })
  const shot = spawnSync(getFfmpegExecutable(), ['-v', 'error', '-y', '-ss', '1', '-i', soft[1]!, '-frames:v', '1', '-vf', 'crop=iw:iw*4/3,scale=120:160', cover])
  assert.equal(shot.status, 0, String(shot.stderr))
  const base = { ...(await ins.mixLedger.get('t4'))!, link: undefined, performance: undefined, linkLocked: undefined }
  const e1 = { ...base, id: 'e1', outPath: soft[0]! }
  const e2 = { ...base, id: 'e2', outPath: soft[1]! }
  const byCover = await pm.matchPosts([e1, e2], [], [shopVideo(idAt(at), cover)])
  assert.deepEqual(byCover.rows.map((r) => [r.entryId, r.post.matchedBy, r.post.views]), [['e2', 'cover', 100]])
  const tooEarly = await pm.matchPosts([e2], [], [shopVideo(idAt(base.renderedAt - 86_400_000), cover)])
  assert.equal(tooEarly.rows.length, 0, '出片前就发了的不是它')
  const twins = await pm.matchPosts([e2, { ...e2, id: 'e3' }], [], [shopVideo(idAt(at), cover)])
  assert.deepEqual([twins.rows.length, twins.ambiguous], [0, 1], '两条成片画面一样就不猜')
  const byRecord = await pm.matchPosts([e1], [{ id: 'x', sourceRef: 'mix:e1', tiktokVideoId: idAt(at, 9) }], [])
  assert.deepEqual(byRecord.rows.map((r) => [r.entryId, r.post.itemId, r.post.matchedBy]), [['e1', idAt(at, 9), 'record']])

  // 有编号就按编号连，不看文案；知道编号但还没进 GMV MAX 的，不拿文案乱配
  const c9 = { ...creatives[1]!, creativeId: idAt(at, 9), name: 'xinh' }
  const linked = ins.proposeLinks([{ ...e1, title: '', posts: byRecord.rows.map((r) => r.post) }], [c9], [])
  assert.deepEqual(linked.map((l) => [l.entryId, l.byId]), [['e1', true]])
  assert.equal(ins.proposeLinks([{ ...e1, title: creatives[4]!.name, posts: byRecord.rows.map((r) => r.post) }], [creatives[4]!], []).length, 0)

  // ---- 做法比较：数据不够不下结论 ----
  const made = (n: number, cut: 'one_take' | 'multi_scene', grade: 'A' | 'C') =>
    Array.from({ length: n }, (_, i) => ({ ...base, id: `${cut}${i}`, making: { cut, sceneGroups: ['g'], videoModels: ['m'], moves: ['touch' as const] }, performance: { grade, orders: 1, syncedAt: 1 } }))
  const few = ins.buildInsights([...made(3, 'one_take', 'A'), ...made(6, 'multi_scene', 'C')])
  assert.equal(makingVerdict(few.makings.cut), null)
  const many = ins.buildInsights([...made(6, 'one_take', 'A'), ...made(6, 'multi_scene', 'C')])
  assert.equal(makingVerdict(many.makings.cut)?.best.key, 'one_take')
  assert.equal(many.makings.move[0]!.orders, 12)
  console.log('OK')
  process.exit(0)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
