import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-live-photo-retry-limit-manual-retry-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })

  const { productsRepo } = await import('../src/main/modules/products/repo')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const cloneSqliteModule = await import('../src/main/modules/clone/sqlite')
  const livePhotoSqliteModule = await import('../src/main/modules/live-photo/sqlite')
  const { livePhotoRepo } = await import('../src/main/modules/live-photo/repo')
  const { livePhotoService } = await import('../src/main/modules/live-photo/service')

  const pendingTimers = new Set<ReturnType<typeof setTimeout>>()

  function delay(ms: number) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        pendingTimers.delete(timer)
        resolve()
      }, ms)
      pendingTimers.add(timer)
    })
  }

  async function waitForItemCompleted(id: string, timeoutMs = 15000) {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      const current = await livePhotoService.get(id)
      if (current?.packagingStatus === 'completed') return current
      if (current?.packagingStatus === 'failed' && current?.autoFlowStatus?.status === 'failed_terminal') {
        throw new Error(String(current.error || `Live photo item ${id} failed`))
      }
      await delay(100)
    }
    throw new Error(`Timed out waiting for live photo item ${id}`)
  }

  let generatedStillCalls = 0
  const submittedVideoTaskIds: string[] = []

  livePhotoService.setTestDependencies({
    runFfmpeg: async (input: { args: string[] }) => {
      const outPath = String(input.args[input.args.length - 1] || '').trim()
      await mkdir(path.dirname(outPath), { recursive: true })
      await writeFile(outPath, `mock:${path.basename(outPath)}`, 'utf-8')
    },
    generateGptShotFrameImage: async (input: { outDir: string; filePrefix?: string }) => {
      generatedStillCalls += 1
      const outputFilePath = path.join(input.outDir, `${input.filePrefix || 'reference_replace'}.png`)
      await mkdir(path.dirname(outputFilePath), { recursive: true })
      await writeFile(outputFilePath, 'mock-generated-still', 'utf-8')
      return outputFilePath
    },
  })

  try {
    await cloneRepo.setCredentials({
      imageProviderPrimary: 'openai',
      openaiApiKey: 'test-openai-key',
      openaiImageModel: 'gpt-image-1',
      videoProviderPrimary: 'apifox_hub',
      videoApifoxHubProfile: 'gaorui',
      apifoxHubProfile: 'gaorui',
      gaoruiHub: {
        enabled: true,
        baseUrl: 'https://gaorui.cc',
        apiKey: 'test-gaorui-key',
        videoProvider: 'gaorui',
        videoEndpointStyle: 'openai_video',
        imageToVideoModel: 'veo_3_1-fl',
        referenceVideoModel: 'veo_3_1-components',
        defaultPollIntervalMs: 5,
        defaultTimeoutMs: 50,
      },
      qiniuAccessKey: 'test-ak',
      qiniuSecretKey: 'test-sk',
      qiniuBucket: 'test-bucket',
      qiniuDomain: 'https://cdn.example.com',
      qiniuUploadHost: 'https://upload.qiniup.com',
    } as any)

    const assetsDir = path.join(root, 'fixtures')
    await mkdir(assetsDir, { recursive: true })
    const productImage = path.join(assetsDir, 'product.jpg')
    const productBoardImage = path.join(assetsDir, 'product-board.jpg')
    const refImage = path.join(assetsDir, 'reference.jpg')
    await writeFile(productImage, 'product-image', 'utf-8')
    await writeFile(productBoardImage, 'product-board-image', 'utf-8')
    await writeFile(refImage, 'reference-image', 'utf-8')

    const product = await productsRepo.upsert({
      name: 'Retry Limit Product',
      type: 'earrings',
      images: [
        {
          id: 'img-1',
          productId: 'pending',
          filePath: productImage,
          fileName: 'product.jpg',
          fileSize: 12,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          isCover: true,
        },
      ],
      coverImagePath: productImage,
      analysisBoardPath: productBoardImage,
      analysisBoardStatus: 'done',
      canonicalSourcePath: productImage,
      canonicalSourceStatus: 'done',
    } as any)

    const originalFetch = globalThis.fetch
    let latestSubmittedTaskId = ''
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input || '')
      if (url.startsWith('https://upload.qiniup.com')) {
        return new Response(JSON.stringify({ key: `uploaded/${Date.now()}.png` }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === 'https://gaorui.cc/v1/videos') {
        const nextTaskId = `gaorui-live-photo-task-${submittedVideoTaskIds.length + 1}`
        latestSubmittedTaskId = nextTaskId
        submittedVideoTaskIds.push(nextTaskId)
        return new Response(
          JSON.stringify({
            id: nextTaskId,
            status: 'queued',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === `https://gaorui.cc/v1/videos/${latestSubmittedTaskId}`) {
        return new Response(
          JSON.stringify({
            id: latestSubmittedTaskId,
            status: 'succeeded',
            output_url: 'https://cdn.example.com/live-photo-retried.mp4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url === 'https://gaorui.cc/v1/videos/old-failed-task-id') {
        return new Response(JSON.stringify({ id: 'old-failed-task-id', status: 'failed', error: { message: 'x' } }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url === 'https://gaorui.cc/v1/videos/late-task-id') {
        return new Response(JSON.stringify({ id: 'late-task-id', status: 'succeeded', output_url: 'https://cdn.example.com/live-photo-retried.mp4' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url === 'https://gaorui.cc/v1/videos/dead-link-id') {
        return new Response(JSON.stringify({ id: 'dead-link-id', status: 'succeeded', output_url: 'https://cdn.example.com/dead.mp4' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url === 'https://cdn.example.com/dead.mp4') return new Response('', { status: 410 })
      if (url === 'https://gaorui.cc/v1/videos/wrong-key-id') return new Response('{"error":"bad key"}', { status: 401 })
      if (url === 'https://cdn.example.com/live-photo-retried.mp4') {
        return new Response(Buffer.from('remote-retried-video'), {
          status: 200,
          headers: { 'Content-Type': 'video/mp4' },
        })
      }
      return await originalFetch(input, init)
    }) as typeof fetch

    const created = await livePhotoService.createFromReference({
      referenceImagePath: refImage,
      productId: product.id,
      motionTemplate: 'push_in',
    })
    const completed = await waitForItemCompleted(created.id, 15000)
    assert.equal(completed.packagingStatus, 'completed')
    assert.ok(generatedStillCalls >= 1)
    assert.equal(submittedVideoTaskIds.length, 1)
    assert.ok(existsSync(String(completed.generatedStillPath || '')))

    await rm(path.join(root, 'plugin-live-photo', created.id), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })

    const failedTerminal = await livePhotoRepo.upsert({
      ...completed,
      motionVideoPath: undefined,
      livePhotoImagePath: undefined,
      livePhotoVideoPath: undefined,
      previewVideoPath: undefined,
      posterPath: undefined,
      packagingManifestPath: undefined,
      exportBundlePath: undefined,
      packagingAssetIdentifier: undefined,
      packagingMetadataBridgePath: undefined,
      videoMetadataMode: undefined,
      imageMetadataMode: undefined,
      packagingStatus: 'failed',
      error: '[retry_limit] Live Photo auto retry reached 2 times. Please check the source material and retry manually.',
      videoTaskId: 'old-failed-task-id',
      videoTaskProvider: 'gaorui',
      videoTaskModel: 'veo_3_1-fl',
      videoTaskBaseUrl: 'https://gaorui.cc',
      videoTaskEndpointStyle: 'openai_video',
      workflow: {
        currentStep: 'video_generation',
        updatedAt: Date.now(),
        stepStatus: {
          queued: { status: 'done', updatedAt: Date.now() },
          image_generation: { status: 'done', updatedAt: Date.now() },
          video_generation: { status: 'failed', updatedAt: Date.now(), error: 'video failed twice' },
          live_photo_packaging: { status: 'idle', updatedAt: Date.now() },
          completed: { status: 'idle', updatedAt: Date.now() },
        },
      },
      autoFlowStatus: {
        enabled: true,
        status: 'failed_terminal',
        paused: false,
        retryLimit: 2,
        retryCount: 2,
        currentStage: 'video_generation',
        lastError: 'video failed twice',
      },
      updatedAt: Date.now(),
    } as any)

    const retried = await livePhotoService.retry({
      id: failedTerminal.id,
      motionTemplate: 'push_out',
    })
    assert.equal(retried.autoFlowStatus?.retryCount, 0)
    assert.ok(['idle', 'running'].includes(String(retried.autoFlowStatus?.status || '')))
    assert.ok(['queued', 'video_generation'].includes(String(retried.workflow?.currentStep || '')))
    assert.equal(String(retried.videoTaskId || '').trim(), '')

    const retriedCompleted = await waitForItemCompleted(retried.id, 15000)
    assert.equal(retriedCompleted.packagingStatus, 'completed')
    assert.equal(generatedStillCalls, 2)
    assert.equal(submittedVideoTaskIds.length, 2)
    assert.equal(submittedVideoTaskIds[0], 'gaorui-live-photo-task-1')
    assert.equal(submittedVideoTaskIds[1], 'gaorui-live-photo-task-2')
    assert.ok(
      Array.isArray(retriedCompleted.logs) &&
        retriedCompleted.logs.some((log: any) =>
          String(log?.message || '').includes('manual retry preserved generated still and restarted from video_generation stage'),
        ),
    )
    assert.doesNotMatch(String(retriedCompleted.error || ''), /\[retry_limit\]/)

    // 上次那条其实在平台上做好了：手动重试直接拿来用，不再交一条
    const late = await livePhotoRepo.upsert({ ...failedTerminal, videoTaskId: 'late-task-id', updatedAt: Date.now() } as any)
    const kept = await livePhotoService.retry({ id: late.id, motionTemplate: 'push_out' })
    assert.equal(kept.videoTaskId, 'late-task-id')
    assert.equal((await waitForItemCompleted(late.id, 15000)).packagingStatus, 'completed')
    assert.equal(submittedVideoTaskIds.length, 2)

    // 做好了但地址失效、提示词变了、模型变了、超过一天：重新交，不拿旧的
    const sent = completed.videoPromptSent!
    assert.ok(sent?.prompt && sent.sentAt)
    let expected = 2
    for (const [name, change] of [
      ['地址失效', { videoTaskId: 'dead-link-id' }],
      ['提示词变了', { videoPromptSent: { ...sent, prompt: `${sent.prompt} old`, sentAt: Date.now() + 1000 } }],
      ['模型变了', { videoPromptSent: { ...sent, model: 'old-model', sentAt: Date.now() + 1000 } }],
      ['超过一天', { videoPromptSent: { ...sent, sentAt: Date.now() - 2 * 86_400_000 } }],
    ] as Array<[string, Record<string, unknown>]>) {
      const { videoPromptSent: _old, ...rest } = failedTerminal as any
      const stale = await livePhotoRepo.upsert({ ...rest, id: `stale-${expected}`, videoPromptSent: sent, videoTaskId: 'late-task-id', ...change, updatedAt: Date.now() } as any)
      const redone = await livePhotoService.retry({ id: stale.id, motionTemplate: 'push_out' })
      assert.equal(String(redone.videoTaskId || ''), '', name)
      await waitForItemCompleted(stale.id, 15000)
      expected += 1
      assert.equal(submittedVideoTaskIds.length, expected, name)
    }
    // 都没变：接着用
    const same = await livePhotoRepo.upsert({ ...failedTerminal, id: 'same', videoTaskId: 'late-task-id', updatedAt: Date.now() } as any)
    assert.equal((await livePhotoService.retry({ id: same.id })).videoTaskId, 'late-task-id')
    await waitForItemCompleted(same.id, 15000)
    assert.equal(submittedVideoTaskIds.length, expected)
    // 密钥不对：直接报错，任务号留着
    const locked = await livePhotoRepo.upsert({ ...failedTerminal, id: 'locked', videoTaskId: 'wrong-key-id', updatedAt: Date.now() } as any)
    await assert.rejects(livePhotoService.retry({ id: locked.id }), /密钥不对/)
    assert.equal((await livePhotoRepo.get(locked.id))!.videoTaskId, 'wrong-key-id')
    assert.equal(submittedVideoTaskIds.length, expected)

    globalThis.fetch = originalFetch
    console.log('live photo retry-limit manual retry resubmits video smoke test passed')
  } finally {
    await livePhotoService.resetTestDependencies()
    livePhotoSqliteModule.closeLivePhotoSqlite()
    cloneSqliteModule.closeCloneSqlite()
    delete process.env.VIDEOGENERATE_DATA_DIR
    await Promise.all(
      [...pendingTimers].map(
        (timer) =>
          new Promise<void>((resolve) => {
            clearTimeout(timer)
            resolve()
          }),
      ),
    )
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
