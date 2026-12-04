import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'

/**
 * 图生视频「不换图」：参考图直接当首帧生成视频，不调图片模型、不抠图；商品没有主图也能做。
 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-live-photo-keep-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })

  const { productsRepo } = await import('../src/main/modules/products/repo')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const cloneSqliteModule = await import('../src/main/modules/clone/sqlite')
  const livePhotoSqliteModule = await import('../src/main/modules/live-photo/sqlite')
  const { livePhotoService } = await import('../src/main/modules/live-photo/service')
  const paste = await import('../src/main/modules/live-photo/pasteReplace')

  const fixtures = path.join(root, 'fixtures')
  await mkdir(fixtures, { recursive: true })
  const refImage = path.join(fixtures, 'reference.png')
  await sharp({ create: { width: 300, height: 400, channels: 3, background: { r: 200, g: 150, b: 130 } } }).png().toFile(refImage)

  let cutoutCalls = 0
  paste.setProductCutoutProvider(async () => {
    cutoutCalls += 1
    throw new Error('keep-original must not cut out the product')
  })
  livePhotoService.setTestDependencies({
    runFfmpeg: async (input: { args: string[] }) => {
      const outPath = String(input.args[input.args.length - 1] || '').trim()
      await mkdir(path.dirname(outPath), { recursive: true })
      await writeFile(outPath, `mock:${path.basename(outPath)}`, 'utf-8')
    },
    generateGptShotFrameImage: async () => {
      throw new Error('keep-original must not call image generation')
    },
  } as any)

  let imageCalls = 0
  let videoPosts = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: any) => {
    const url = String(input?.url || input || '')
    if (url.startsWith('https://upload.qiniup.com')) {
      return new Response(JSON.stringify({ key: `uploaded/${Date.now()}-${Math.random()}.png` }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.includes('grsaiapi.com')) {
      imageCalls += 1
      throw new Error('keep-original must not call the image model')
    }
    if (url === 'https://gaorui.cc/v1/videos') {
      videoPosts += 1
      return new Response(JSON.stringify({ url: 'https://cdn.example.com/video/out.mp4' }), { status: 200 })
    }
    if (url === 'https://cdn.example.com/video/out.mp4') return new Response('mock-video', { status: 200, headers: { 'Content-Type': 'video/mp4' } })
    throw new Error(`unexpected fetch ${url}`)
  }) as typeof fetch

  try {
    // 没配图片平台：换图会被拦，不换图照样能做
    await cloneRepo.setCredentials({
      videoProviderPrimary: 'apifox_hub',
      videoApifoxHubProfile: 'gaorui',
      apifoxHubProfile: 'gaorui',
      gaoruiHub: { enabled: true, baseUrl: 'https://gaorui.cc', apiKey: 'test-gaorui', videoProvider: 'gaorui', defaultPollIntervalMs: 5, defaultTimeoutMs: 50 },
      qiniuAccessKey: 'test-ak',
      qiniuSecretKey: 'test-sk',
      qiniuBucket: 'test-bucket',
      qiniuDomain: 'https://cdn.example.com',
      qiniuUploadHost: 'https://upload.qiniup.com',
    } as any)
    // 商品没有主图
    const product = await productsRepo.upsert({ name: 'Keep Earring', type: 'earrings', images: [] } as any)

    const created: any = await livePhotoService.createFromReference({
      referenceImagePath: refImage,
      productId: product.id,
      motionTemplate: 'push_in',
      videoModelId: 'gaorui:veo_3_1-fl',
      videoZoomPercent: 0,
      swapProduct: false,
    })
    assert.equal(created.replaceMode, 'none')
    assert.equal(created.productId, product.id)

    const startedAt = Date.now()
    let completed: any = null
    while (Date.now() - startedAt < 20000) {
      const item: any = await livePhotoService.get(created.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      if (item?.packagingStatus === 'completed') {
        completed = item
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.ok(completed, 'task completed')
    assert.equal(imageCalls, 0, 'no image model call')
    assert.equal(cutoutCalls, 0, 'no cutout')
    assert.equal(videoPosts, 1, 'one video submission')
    assert.ok(existsSync(completed.generatedStillPath), 'first frame saved')
    assert.notEqual(path.resolve(completed.generatedStillPath), path.resolve(refImage), 'first frame is a copy, not the user file')
    assert.deepEqual(await readFile(completed.generatedStillPath), await readFile(refImage), 'first frame is the reference image as-is')
    assert.ok(existsSync(refImage), 'user reference image kept')

    // 默认（不传 swapProduct）仍然要换图：没有图片平台、商品没主图时会被拦下
    await assert.rejects(() => livePhotoService.createFromReference({ referenceImagePath: refImage, productId: product.id }))
    console.log('live-photo keep-original smoke passed')
  } finally {
    globalThis.fetch = originalFetch
    paste.setProductCutoutProvider(null)
    await livePhotoService.resetTestDependencies()
    livePhotoSqliteModule.closeLivePhotoSqlite()
    cloneSqliteModule.closeCloneSqlite()
    delete process.env.VIDEOGENERATE_DATA_DIR
    await new Promise((resolve) => setTimeout(resolve, 100))
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error)
    process.exit(1)
  },
)
