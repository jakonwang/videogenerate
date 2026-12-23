/** ffmpeg 名额、图片上传总量、逐帧读取：真跑几个很短的 ffmpeg */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getFfmpegExecutable, getFfprobeExecutable } from '../src/main/lib/binariesPath'
import { createByteBudget } from '../src/main/lib/byteBudget'
import { leanArgs, mediaLimit, mediaStats, memoryLow, setMediaMachineForTest, spawnMedia } from '../src/main/modules/ffmpeg/pool'
import { runFfmpeg, runFfmpegFrames } from '../src/main/modules/ffmpeg/runner'

const GB = 1024 ** 3
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  assert.deepEqual([mediaLimit(8 * GB, 12), mediaLimit(8 * GB, 4), mediaLimit(1.5 * GB, 12), mediaLimit(0.5 * GB, 12)], [4, 2, 2, 1])
  const encode = leanArgs(['-y', '-i', 'a', '-i', 'b', '-c:v', 'libx264', 'out.mp4'], 12)
  assert.equal(encode.filter((arg) => arg === '-threads').length, 3)
  assert.deepEqual(encode.slice(-3), ['-threads', '6', 'out.mp4'])
  const own = leanArgs(['-i', 'a', '-c:v', 'libx264', '-threads', '4', 'out.mp4'], 12)
  assert.equal(own.filter((arg) => arg === '-threads').length, 1, '自己写了线程数的不改')
  assert.deepEqual(leanArgs(['-hide_banner', '-encoders']), ['-hide_banner', '-encoders'])

  const dir = mkdtempSync(join(tmpdir(), 'klip-pool-'))
  const ffmpeg = getFfmpegExecutable()
  // -re 按真实速度读：每个大约跑 1 秒
  const slow = (seconds = 1) => ['-v', 'error', '-re', '-f', 'lavfi', '-i', `testsrc2=s=64x64:r=10:d=${seconds}`, '-f', 'null', '-']
  try {
    let free = 8 * GB
    setMediaMachineForTest({ freemem: () => free })
    let most = 0
    const watch = setInterval(() => { const { heavy, quick } = mediaStats(); most = Math.max(most, heavy + quick) }, 10)
    const limit = mediaLimit(free)
    const jobs = Array.from({ length: 8 }, () => runFfmpeg({ args: slow() }))
    await sleep(300)
    assert.equal(mediaStats().heavy, Math.max(1, limit - 1), '长活给抽图留一个位置')
    // 长活占满时，抽一张图不用等
    const started = Date.now()
    await runFfmpeg({ args: ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=64x64', '-frames:v', '1', join(dir, 'a.jpg')] })
    assert.ok(mediaStats().heavy > 0, `抽图先做完（${Date.now() - started}ms）`)
    await Promise.all(jobs)
    assert.ok(most <= limit, `最多 ${limit} 个，实际 ${most}`)

    // 内存紧张：一个一个来，排队的可以取消，取消的不启动
    free = 0.5 * GB
    assert.equal(memoryLow(), true)
    const first = runFfmpeg({ args: slow() })
    const stop = new AbortController()
    const queued = runFfmpeg({ args: slow(), signal: stop.signal })
    const last = runFfmpeg({ args: slow() })
    await sleep(200)
    assert.deepEqual([mediaStats().heavy, mediaStats().waiting], [1, 2])
    stop.abort()
    await assert.rejects(queued, /中止/)
    assert.equal(mediaStats().waiting, 1, '取消的已经退出排队')
    await Promise.all([first, last])
    const gone = new AbortController()
    gone.abort()
    await assert.rejects(runFfmpeg({ args: slow(), signal: gone.signal }), /中止/)

    // 限时从启动算：前面排了 1 秒多，限时 1.5 秒的照样做得完
    const ahead = runFfmpeg({ args: slow(1.5) })
    await runFfmpegFrames({ args: ['-v', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=16x16:r=10:d=0.5', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], frameBytes: 256, timeoutMs: 1500, onFrame: () => undefined })
    await ahead
    await assert.rejects(runFfmpegFrames({ args: ['-v', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=s=16x16:r=10:d=9', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], frameBytes: 256, timeoutMs: 400, onFrame: () => undefined }), /超时/)

    // 逐帧：一帧不多一帧不少，内容对得上
    const seen: number[] = []
    await runFfmpegFrames({ args: ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=320x240:r=10:d=2,format=gray', '-f', 'rawvideo', '-'], frameBytes: 320 * 240, onFrame: (frame) => seen.push(frame[0]! + frame[320 * 240 - 1]!) })
    assert.equal(seen.length, 20)
    assert.ok(seen.every((value) => value === seen[0] && value > 400))
    await assert.rejects(runFfmpegFrames({ args: ['-v', 'error', '-i', join(dir, 'none.mp4'), '-f', 'rawvideo', '-'], frameBytes: 1, onFrame: () => undefined }), /none\.mp4/)
    await assert.rejects(runFfmpegFrames({ args: slow(5).slice(0, -3).concat('-pix_fmt', 'gray', '-f', 'rawvideo', '-'), frameBytes: 64 * 64, onFrame: () => { throw new Error('回调出错') } }), /回调出错/)

    // 程序都没有：报错，名额要还
    await assert.rejects(new Promise((resolve, reject) => { const child = spawnMedia(join(dir, 'nope.exe'), ['-i', 'x']); child.on('error', reject); child.on('close', resolve) }))
    await new Promise((resolve) => spawnMedia(getFfprobeExecutable(), ['-version']).on('close', resolve))
    const { heavy, quick, probe, waiting, pids } = mediaStats()
    assert.deepEqual([heavy, quick, probe, waiting, pids.length], [0, 0, 0, 0, 0])
    assert.ok(ffmpeg)
    clearInterval(watch)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  // 图片总量封顶；单个超大的也能过；出错要还
  const budget = createByteBudget(100)
  let busy = 0
  let peak = 0
  const send = (bytes: number, fail = false) => budget.run(bytes, async () => { busy += bytes; peak = Math.max(peak, busy); await sleep(20); busy -= bytes; if (fail) throw new Error('x') })
  const results = await Promise.allSettled([send(60), send(60, true), send(40), send(500), send(10), send(0)])
  assert.deepEqual(results.map((item) => item.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'])
  assert.ok(peak === 500)
  assert.deepEqual(budget.stats(), { used: 0, waiting: 0 })
  console.log('media-pool smoke ok')
}
main().catch((error) => { console.error(error); process.exit(1) })
