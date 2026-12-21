import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'

/**
 * 一张场景图出一组镜头：4 个任务同组、「手碰」只画一次、各走各的换商品、提示词各一个小动作、混剪直接同组。平台请求全部用假的。
 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-live-photo-shots-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })

  const { productsRepo } = await import('../src/main/modules/products/repo')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const cloneSqliteModule = await import('../src/main/modules/clone/sqlite')
  const livePhotoSqliteModule = await import('../src/main/modules/live-photo/sqlite')
  const { livePhotoService, isFullSceneLivePhotoStill } = await import('../src/main/modules/live-photo/service')
  const paste = await import('../src/main/modules/live-photo/pasteReplace')

  async function waitFor<T>(label: string, read: () => Promise<T | null | undefined | false>, timeoutMs = 20000): Promise<T> {
    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      const value = await read()
      if (value) return value as T
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`timed out: ${label}`)
  }

  const fixtures = path.join(root, 'fixtures')
  await mkdir(fixtures, { recursive: true })
  const refImage = path.join(fixtures, 'reference.png')
  const productImage = path.join(fixtures, 'product.png')
  await sharp({ create: { width: 940, height: 1672, channels: 3, background: { r: 200, g: 150, b: 130 } } }).png().toFile(refImage)
  // 商品：白底上一个深色方块
  await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ffffff' } })
    .composite([{ input: await sharp({ create: { width: 80, height: 120, channels: 3, background: '#303540' } }).png().toBuffer(), left: 60, top: 40 }])
    .png()
    .toFile(productImage)

  const realPhoto = path.join(fixtures, 'real.jpg')
  await sharp(productImage).jpeg().toFile(realPhoto)

  // 抠图（服务器代办）：返回商品方块的蒙版
  let cutoutCalls = 0
  const fakeCutout = async (input: { image: string }) => {
    cutoutCalls += 1
    const meta = await sharp(Buffer.from(input.image, 'base64')).metadata()
    const mask = await sharp({ create: { width: meta.width!, height: meta.height!, channels: 3, background: '#000000' } })
      .composite([{ input: await sharp({ create: { width: Math.round(meta.width! * 0.4), height: Math.round(meta.height! * 0.6), channels: 3, background: '#ffffff' } }).png().toBuffer(), left: Math.round(meta.width! * 0.3), top: Math.round(meta.height! * 0.2) }])
      .png()
      .toBuffer()
    return { mask: mask.toString('base64') }
  }
  paste.setProductCutoutProvider(fakeCutout)

  livePhotoService.setTestDependencies({
    runFfmpeg: async (input: { args: string[] }) => {
      const outPath = String(input.args[input.args.length - 1] || '').trim()
      await mkdir(path.dirname(outPath), { recursive: true })
      await writeFile(outPath, `mock:${path.basename(outPath)}`, 'utf-8')
    },
  } as any)

  const generateBodies: any[] = []
  let videoPosts = 0
  /** 有值时出图接口一直不回：模拟前面的任务正在擦图、融合 */
  let imageHold: Promise<void> | null = null
  const originalFetch = globalThis.fetch
  const fakePng = await sharp({ create: { width: 1152, height: 2048, channels: 3, background: { r: 200, g: 150, b: 130 } } }).png().toBuffer()
  const chatBodies: any[] = []
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url || input || '')
    if (url.includes('/chat/completions')) {
      const body = String(init?.body || '{}')
      if (!body.includes('CANDIDATE 1')) {
        // 定位商品 / 检查参考图：给一个很小的商品框
        const box = { x: 480 / 940, y: 650 / 1672, width: 56 / 940, height: 80 / 1672, confidence: 0.95 }
        return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...box, region: box, interaction: { mode: 'worn', confidence: 0.9 }, view: 'front' }) } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      chatBodies.push(JSON.parse(body))
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"items":[{"n":1,"same":false,"confidence":0.95,"reason":"多了一排钻"},{"n":2,"same":true,"confidence":0.9,"reason":"一致"}]}' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.startsWith('https://upload.qiniup.com')) {
      return new Response(JSON.stringify({ key: `uploaded/${Date.now()}-${Math.random()}.png` }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url === 'https://grsaiapi.com/v1/api/generate') {
      const body = JSON.parse(String(init?.body || '{}'))
      generateBodies.push(body)
      await imageHold
      return new Response(JSON.stringify({ id: `task-${generateBodies.length}`, status: 'running' }), { status: 200 })
    }
    if (url.startsWith('https://grsaiapi.com/v1/api/result?id=')) {
      const id = new URL(url).searchParams.get('id')
      return new Response(JSON.stringify({ data: { id, status: 'succeeded', results: [{ url: `https://cdn.example.com/gen/${id}.png` }] } }), { status: 200 })
    }
    if (url.startsWith('https://cdn.example.com/gen/')) {
      return new Response(new Uint8Array(fakePng), { status: 200, headers: { 'Content-Type': 'image/png' } })
    }
    if (url === 'https://gaorui.cc/v1/videos') {
      videoPosts += 1
      return new Response(JSON.stringify({ url: 'https://cdn.example.com/video/out.mp4' }), { status: 200 })
    }
    if (url === 'https://cdn.example.com/video/out.mp4') return new Response('mock-video', { status: 200, headers: { 'Content-Type': 'video/mp4' } })
    throw new Error(`unexpected fetch ${url}`)
  }) as typeof fetch

  try {
    await cloneRepo.setCredentials({
      imageProviderPrimary: 'grsai',
      grsaiApiKey: 'test-grs',
      grsaiHost: 'https://grsaiapi.com',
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
    const product = await productsRepo.upsert({
      // 确认摆放、照摆放图融合这条路只有项链、手链走；耳环、戒指见 5b
      name: 'Paste Necklace',
      type: 'necklace',
      images: [{ id: 'img-1', productId: 'pending', filePath: productImage, fileName: 'product.png', fileSize: 1, createdAt: Date.now(), updatedAt: Date.now(), isCover: true }],
      coverImagePath: productImage,
      realPhotoPaths: [realPhoto],
      canonicalSourcePath: productImage,
      canonicalSourceStatus: 'done',
    } as any)

    await livePhotoService.saveSettings({ pasteStillCount: 1 })
    const { mixPoolService, __setSceneGroupForTest } = await import('../src/main/modules/mix-pool/service')
    const { mixPoolRepo } = await import('../src/main/modules/mix-pool/repo')
    const { buildLivePhotoVideoPrompts } = await import('../src/main/modules/live-photo/previews')

    const clothes = await productsRepo.upsert({ name: 'Shirt', type: 'clothes', images: product.images, coverImagePath: productImage } as any)
    await assert.rejects(livePhotoService.enqueueReferenceItems({ referenceImagePath: refImage, productId: clothes.id, shotGroup: true }), /只有耳环/)

    const created: any = await livePhotoService.createFromReference({ referenceImagePath: refImage, productId: product.id, videoModelId: 'gaorui:veo_3_1-fl', videoZoomPercent: 0, shotGroup: true } as any)
    assert.deepEqual(created.map((x: any) => x.shotGroup.key), ['main', 'touch', 'held', 'angle'])
    assert.equal(new Set(created.map((x: any) => x.shotGroup.id)).size, 1, '四个任务是同一组')
    const ready: any[] = []
    for (const one of created) {
      ready.push(await waitFor(`still ${one.shotGroup.key}`, async () => {
        const item: any = await livePhotoService.get(one.id)
        if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
        return item?.awaitingStillPick ? item : null
      }, 60000))
    }
    const shotBodies = generateBodies.filter((b) => /phone session/.test(b.prompt))
    assert.equal(shotBodies.length, 3, '四个任务只画三张场景图，「手碰」不重复画')
    assert.deepEqual(shotBodies.map((b) => b.images.length).sort(), [1, 2, 2], '后两张同时参考原图和「手碰」那张')
    assert.equal(ready[0].referenceImagePath, refImage, '第一个镜头就是场景图本身')
    assert.equal(new Set(ready.map((x) => x.referenceImagePath)).size, 4)
    assert.ok(ready.every((x) => x.shotGroup.drawn && existsSync(x.referenceImagePath)))

    // 每个镜头的视频提示词只多一句自己的小动作
    const prompts = ready.map((item) => buildLivePhotoVideoPrompts({ shot: {} as any, item }).positivePrompt)
    assert.equal(new Set(prompts).size, 4)
    assert.ok(prompts.every((p) => p.includes('In this clip the only movement is')))
    assert.ok(!buildLivePhotoVideoPrompts({ shot: {} as any, item: { ...ready[0], shotGroup: undefined } }).positivePrompt.includes('In this clip'))

    // 拿去混剪：直接算同一组，不用看图模型
    __setSceneGroupForTest(async () => { throw new Error('should not ask the vision model') })
    await mixPoolRepo.addSources(product.id, ready.map((item) => ({ id: `s-${item.id}`, productId: product.id, kind: 'live_photo', ref: item.id, filePath: item.referenceImagePath, title: item.id, durationSec: 6, status: 'ready', clipCount: 0, createdAt: 1, updatedAt: 1 })) as any)
    assert.equal(await mixPoolService.ensureSceneGroups(product.id), true)
    const grouped = (await mixPoolRepo.listByProduct(product.id)).sources
    assert.deepEqual([...new Set(grouped.map((x) => x.sceneGroup))], [`shots:${created[0].shotGroup.id}`])
    __setSceneGroupForTest(null)

    console.log('live photo shot group smoke test passed')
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

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
