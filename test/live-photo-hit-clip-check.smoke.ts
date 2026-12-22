import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { checkHitClip } from '../src/main/modules/live-photo/hitClipCheck'
import { runFfmpeg } from '../src/main/modules/ffmpeg/runner'

/** 放大看耳环：真的抽帧裁图，看图模型是假的。同时问两次，不一致再问第三次；临时图不留 */
async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'hit-clip-'))
  const videoPath = join(dir, 'v.mp4')
  const stillPath = join(dir, 's.png')
  await runFfmpeg({ args: ['-y', '-f', 'lavfi', '-i', 'testsrc=s=180x320:r=24:d=3', '-pix_fmt', 'yuv420p', videoPath] })
  await sharp({ create: { width: 180, height: 320, channels: 3, background: '#e0c0b0' } }).png().toFile(stillPath)
  const realFetch = globalThis.fetch
  let calls = 0
  let answers: boolean[] = []
  globalThis.fetch = (async (_url: any, init: any) => {
    const body = String(init?.body || '')
    const count = Number(/The next (\d+) images/.exec(body)?.[1])
    assert.ok(count >= 5 && count <= 8, `3 秒应该抽 6 张左右，实际 ${count}`)
    const bad = answers[calls]
    calls += 1
    const content = JSON.stringify({ reference: { span: [400, 600] }, reason: bad ? '多了一颗星星' : '一致', frames: Array.from({ length: count }, (_, i) => ({ covered: false, parts: '', span: [400, 600], ok: !(bad && i >= 3) })) })
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const run = async (next: boolean[]) => {
    calls = 0
    answers = next
    return await checkHitClip({ target: { baseUrl: 'https://vision.test/v1', apiKey: 'k', model: 'm' } as any, videoPath, stillPath, region: { x: 0.4, y: 0.4, width: 0.08, height: 0.06 }, design: 'hoop', workDir: dir })
  }
  try {
    assert.deepEqual([(await run([false, false]))!.same, calls], [true, 2])
    assert.deepEqual([await run([true, true]), calls], [{ same: false, confidence: 0.95, reason: '多了一颗星星', goodUntilSec: 1 }, 2])
    assert.deepEqual([(await run([true, false, true]))!.same, calls], [false, 3], '两次不一样再问一次')
    assert.deepEqual([(await run([true, false, false]))!.same, calls], [true, 3])
    assert.deepEqual((await readdir(dir)).sort(), ['s.png', 'v.mp4'])
  } finally {
    globalThis.fetch = realFetch
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
  console.log('live photo hit clip check smoke test passed')
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
