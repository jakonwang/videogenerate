/**
 * 图生视频 → 批量混剪「首饰爆款剪法」：同一个款的多条图生视频进素材池，标「不像原款」的不进混剪，
 * 无口播、配音乐、一行字幕，一条片子只用同一组镜头，渲染出成片。
 * Needs Electron's Node ABI (better-sqlite3 is built for it):
 *   ELECTRON_RUN_AS_NODE=1 npx electron --import tsx test/mix-live-photo-jewelry.smoke.ts [clip1.mp4 clip2.mp4 ...]
 * 不传视频时用 ffmpeg 现场生成 6 段示例视频。临时数据目录成功后删除；SMOKE_KEEP=1 保留。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import ffmpegPath from 'ffmpeg-static'
import { makeSampleVideos } from './fixtures/sampleVideos'

const dataDir = mkdtempSync(join(tmpdir(), 'mixlivephoto-'))
process.env.VIDEOGENERATE_DATA_DIR = dataDir
process.env.VIDEOGENERATE_USER_DATA_DIR = join(dataDir, 'ud')

function finish(code: number): never {
  if (code !== 0 || process.env.SMOKE_KEEP === '1') {
    console.log('data dir kept:', dataDir)
    process.exit(code)
  }
  try {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 })
  } catch {
    /* Windows keeps the SQLite file locked until exit */
  }
  process.exit(0)
}

async function main() {
  const passed = process.argv.slice(2).filter((p) => p.endsWith('.mp4'))
  const videos = passed.length ? passed : makeSampleVideos(join(dataDir, 'samples'), 6)
  assert.ok(videos.length >= 5, 'need >= 5 clips')
  const music = join(dataDir, 'music.mp3')
  execFileSync(String(ffmpegPath), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', music])
  const stills = join(dataDir, 'stills')
  mkdirSync(stills, { recursive: true })

  const { productsRepo } = await import('../src/main/modules/products/repo')
  const { livePhotoRepo } = await import('../src/main/modules/live-photo/repo')
  const { mixPoolService } = await import('../src/main/modules/mix-pool/service')
  const { mixStudioService } = await import('../src/main/modules/mix-studio/service')
  const { taskQueue } = createRequire(__filename)('../src/main/modules/tasks/queue') as typeof import('../src/main/modules/tasks/queue')
  const { probeMedia } = await import('../src/main/modules/ffmpeg/probe')

  const product = await productsRepo.upsert({ name: 'Bow Earring', type: 'earring' } as any)
  const ids: string[] = []
  for (let i = 0; i < videos.length; i++) {
    const still = join(stills, `s${i}.jpg`)
    execFileSync(String(ffmpegPath), ['-y', '-v', 'error', '-ss', '0.5', '-i', videos[i]!, '-frames:v', '1', still])
    const id = `lp-smoke-${i}`
    ids.push(id)
    await livePhotoRepo.upsert({
      id,
      sourceType: 'reference_replace',
      productId: product.id,
      packagingStatus: 'completed',
      motionVideoPath: videos[i],
      generatedStillPath: still,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as any)
  }

  // 自动比对：假模型说第 2 条变了款（把握 0.9），第 3 条拿不准（0.5，不停用），其余一致
  const { __setLivePhotoCompareForTest, __setSceneGroupForTest } = await import('../src/main/modules/mix-pool/service')
  let compared = 0
  __setLivePhotoCompareForTest(async (source, clips) => {
    compared += 1
    assert.ok(source.refImagePath && clips.length, 'compares video frames against the still')
    if (source.ref === ids[1]) return { same: false, confidence: 0.9, reason: '扣圈变成满钻' }
    if (source.ref === ids[2]) return { same: false, confidence: 0.5, reason: '看不清' }
    return { same: true, confidence: 0.9, reason: '一致' }
  })
  // 假分组：后三条是同一个人同一个地方，其余各一组
  let grouped = 0
  __setSceneGroupForTest(async (sources) => {
    grouped += 1
    return new Map(sources.map((s) => [s.id, ids.indexOf(s.ref!) >= videos.length - 3 ? 'together' : s.id]))
  })
  const sync = await mixPoolService.syncLinked(product.id)
  assert.equal(sync.scan.live_photo, videos.length, 'every Live Photo video goes into the pool')
  mixPoolService.process(product.id)
  for (let i = 0; i < 600 && mixPoolService.isRunning(product.id); i++) await new Promise((r) => setTimeout(r, 500))

  assert.equal(compared, videos.length, 'every Live Photo video compared once')
  assert.equal((await livePhotoRepo.get(ids[1]!))?.mixExcluded, true, 'clear change → auto 不像原款')
  assert.equal((await livePhotoRepo.get(ids[2]!))?.mixExcluded, undefined, 'unsure → left for a person')
  assert.equal((await mixPoolService.overview(product.id)).sources.find((s) => s.ref === ids[1])!.mismatchReason, '扣圈变成满钻')
  // 一条视频不再切成两段
  const ov0 = await mixPoolService.overview(product.id)
  const { clips: allClips } = await (await import('../src/main/modules/mix-pool/repo')).mixPoolRepo.listByProduct(product.id)
  for (const s of ov0.sources) assert.equal(allClips.filter((c) => c.sourceId === s.id).length, 1, 'a Live Photo video stays one shot')
  // 用户手动恢复后，再处理素材池也不会被自动停用、也不重复比对
  await mixPoolService.setLivePhotoMismatch(ids[1]!, false)
  mixPoolService.process(product.id)
  for (let i = 0; i < 600 && mixPoolService.isRunning(product.id); i++) await new Promise((r) => setTimeout(r, 500))
  assert.equal(compared, videos.length, 'compared only once')
  assert.equal((await livePhotoRepo.get(ids[1]!))?.mixExcluded, false)
  __setLivePhotoCompareForTest(null)

  // 「不像原款」：记在图生视频上，素材池读出来，镜头不进混剪
  const bad = await mixPoolService.setLivePhotoMismatch(ids[0]!, true)
  assert.equal(bad.mixExcluded, true)
  assert.equal((await livePhotoRepo.get(ids[0]!))?.mixExcluded, true)
  const ov = await mixPoolService.overview(product.id)
  const badSource = ov.sources.find((s) => s.ref === ids[0])!
  assert.equal(badSource.mismatch, true)
  assert.ok(badSource.refImagePath && existsSync(badSource.refImagePath), 'still attached for comparison')
  assert.deepEqual(ov.stats.livePhoto, { sources: videos.length, mismatched: 1 })
  const badClipIds = new Set(ov.clips.filter((c) => c.sourceId === badSource.id).map((c) => c.id))
  assert.ok(badClipIds.size > 0)
  console.log('pool', ov.stats.clipCount, 'usable clips; byRole', ov.stats.byRole.filter((r) => r.count).map((r) => `${r.role}:${r.count}`).join(' '))

  const formulas = await mixStudioService.listFormulas()
  const jewelry = formulas.find((f) => f.id === 'builtin:jewelry_cuts')!
  assert.ok(jewelry?.silent)

  const outDir = join(dataDir, 'out')
  const input = {
    productId: product.id,
    mode: 'ai' as const, // 无口播的套路不需要对话模型
    formulaIds: [jewelry.id],
    count: 3,
    language: 'vi-VN' as const,
    voice: 'vi-VN-HoaiMyNeural',
    outDir,
    keepOriginalAudio: false,
    allowAiClips: false, // 图生视频都是 AI 镜头，首饰剪法照样能用
    musicPaths: [music],
    caption: '₫89.000',
  }
  const preview = await mixStudioService.preview(input)
  assert.equal(preview.drafts.length, 3)
  assert.equal(grouped, 1, '分组只做一次')
  assert.ok(preview.drafts[0]!.shots.length >= 2, '同组镜头够，先出多镜头的')
  assert.ok(preview.drafts.some((d) => d.shots.length === 1), '单独一条的出一镜到底')
  for (const d of preview.drafts) {
    console.log(`draft: ${d.shots.map((s) => `${s.role}(${s.durationSec}s)`).join(' > ')} total=${d.totalDurationSec}s`)
    assert.equal(d.voiceover, '')
    assert.equal(d.title, '₫89.000')
    const groups = new Set(d.shots.map((x) => ov.sources.find((y) => y.id === ov.clips.find((c) => c.id === x.clipId)!.sourceId)!.sceneGroup))
    assert.equal(groups.size, 1, '一条片子只用同一组')
    assert.ok(!d.shots.some((s) => badClipIds.has(s.clipId)), '「不像原款」的镜头不进混剪')
    assert.ok(!d.warnings.some((w) => w.includes('配音')), d.warnings.join('；'))
  }
  assert.notDeepEqual(preview.drafts[0]!.shots.map((s) => s.clipId), preview.drafts[1]!.shots.map((s) => s.clipId))

  // 恢复后又能用
  await mixPoolService.setLivePhotoMismatch(ids[0]!, false)
  assert.equal((await mixPoolService.overview(product.id)).sources.find((s) => s.ref === ids[0])!.mismatch, false)

  const res = await mixStudioService.enqueue(input, [preview.drafts[0]!, preview.drafts.find((d) => d.shots.length === 1)!])
  assert.equal(res.enqueued, 2, '一镜到底也能出片')

  // 「一镜到底」剪法：只出勾选的那几条，每条一次；小白字、不推近；不用看图分组
  const picked = [ids[ids.length - 1]!, ids[ids.length - 2]!]
  const takeInput = { ...input, formulaIds: ['builtin:one_take'], count: 6, caption: 'Nhìn góc nào cũng xinh\nĐeo lên xinh xỉu luôn', sourceRefs: picked }
  const takes = await mixStudioService.preview(takeInput)
  assert.equal(takes.drafts.length, 2)
  assert.deepEqual(new Set(takes.drafts.map((d) => ov.sources.find((s) => s.id === ov.clips.find((c) => c.id === d.shots[0]!.clipId)!.sourceId)!.ref)), new Set(picked))
  assert.deepEqual(takes.drafts.map((d) => [d.shots.length, d.title]), [[1, 'Nhìn góc nào cũng xinh'], [1, 'Đeo lên xinh xỉu luôn']])
  assert.equal(takes.warnings.filter((w) => w.includes('一镜到底')).length, 1, '出完只提醒一次')
  assert.equal((await mixStudioService.enqueue(takeInput, [takes.drafts[0]!])).enqueued, 1)
  const takeTask = (taskQueue.list() as any[]).find((t) => t.mix?.formulaId === 'builtin:one_take')!
  assert.deepEqual(takeTask.plan.segments[0].fx, { zoom: 1, moveX: 0, moveY: 0 })
  assert.equal(takeTask.plan.assStyle.preset, 'plain_white')
  const deadline = Date.now() + 6 * 60_000
  let tasks = taskQueue.list() as any[]
  while (Date.now() < deadline) {
    tasks = taskQueue.list() as any[]
    if (tasks.every((t) => ['done', 'error', 'cancelled'].includes(t.status))) break
    await new Promise((r) => setTimeout(r, 1000))
  }
  for (const t of tasks) {
    assert.equal(t.status, 'done', t.error)
    const src = await probeMedia(t.plan.segments[0].filePath)
    assert.equal(Math.round((await probeMedia(t.outPath)).fps ?? 0), Math.round(src.fps ?? 0) === 24 ? 24 : 30, '24 帧的镜头按 24 帧出片')
  }
  const task = tasks[0]
  assert.equal(task.status, 'done', task.error)
  assert.equal(task.plan.bgm?.filePath, music)
  assert.equal(task.plan.tts, null)
  const meta = await probeMedia(task.outPath)
  console.log('output', task.outPath, meta.durationSec?.toFixed(2), 's', meta.width, 'x', meta.height, 'audio', meta.hasAudio)
  assert.ok(meta.hasAudio, 'music track')
  console.log('mix live photo jewelry smoke ok')
  finish(0)
}

main().catch((e) => {
  console.error(e)
  finish(1)
})
