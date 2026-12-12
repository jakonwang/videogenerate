import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

// 回归：motion.mp4 下载残缺（moov atom not found）时，补封面的 ffmpeg 报错曾让整个图生视频列表打不开。
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-live-photo-corrupt-video-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })

  const { livePhotoService } = await import('../src/main/modules/live-photo/service')
  const { livePhotoRepo } = await import('../src/main/modules/live-photo/repo')
  const { livePhotoDeps } = await import('../src/main/modules/live-photo/locateCache')
  const livePhotoSqliteModule = await import('../src/main/modules/live-photo/sqlite')
  const cloneSqliteModule = await import('../src/main/modules/clone/sqlite')

  let ffmpegCalls = 0
  livePhotoDeps.runFfmpeg = (async () => {
    ffmpegCalls += 1
    throw new Error('ffmpeg 退出码: 3199971767\nmoov atom not found')
  }) as typeof livePhotoDeps.runFfmpeg

  try {
    const createdAt = Date.now()
    const seed = async (id: string, withStill: boolean) => {
      const taskRoot = path.join(root, 'plugin-live-photo', id)
      await mkdir(taskRoot, { recursive: true })
      await writeFile(path.join(taskRoot, 'motion.mp4'), 'truncated', 'utf-8')
      if (withStill) await writeFile(path.join(taskRoot, 'still.jpg'), 'still', 'utf-8')
      await livePhotoRepo.upsert({
        id,
        sourceType: 'reference_replace',
        packagingStatus: 'failed',
        motionVideoPath: path.join(taskRoot, 'motion.mp4'),
        generatedStillPath: withStill ? path.join(taskRoot, 'still.jpg') : undefined,
        createdAt,
        updatedAt: createdAt,
      } as any)
      return taskRoot
    }
    const brokenRoot = await seed('corrupt-video-only', false)
    const stillRoot = await seed('corrupt-video-with-still', true)

    const first = await livePhotoService.listSummaries({ filter: 'all' })
    assert.equal(first.total, 2)
    assert.equal(first.items.length, 2)
    assert.equal(existsSync(path.join(brokenRoot, 'poster.jpg')), false)
    // 视频读不了时退回用成品图当封面
    assert.equal(existsSync(path.join(stillRoot, 'poster.jpg')), true)
    assert.equal(ffmpegCalls, 2)

    // 同一个坏文件不再反复跑 ffmpeg
    await livePhotoService.listSummaries({ filter: 'failed' })
    assert.equal(ffmpegCalls, 2)

    // 打开单条、启动恢复也不能被坏视频拖垮
    assert.ok(await livePhotoService.get('corrupt-video-only'))
    await livePhotoService.resumePendingTasksOnStartup()

    console.log('live photo list survives corrupt video smoke test passed')
  } finally {
    livePhotoSqliteModule.closeLivePhotoSqlite?.()
    cloneSqliteModule.closeCloneSqlite?.()
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
