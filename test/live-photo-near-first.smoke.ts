import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'

/**
 * 先拉近再换商品（完整流程）：大图里的小首饰 → 拉近裁图 → 整张清首饰 → 融合 → 比款式 → 挑图 → 视频。平台请求全部用假的。
 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-live-photo-near-'))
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

    assert.equal(product.realPhotoPaths?.length, 1)
    assert.notEqual(product.realPhotoPaths![0], realPhoto, '真实照片存进软件自己的文件夹')
    await productsRepo.upsert({ id: product.id, name: product.name, type: product.type } as any)
    assert.equal((await productsRepo.list())[0]!.realPhotoPaths?.length, 1, '改别的资料时真实照片还在')

    // 默认只出 1 张：这里要比几张的款式检查，出 3 张
    await livePhotoService.saveSettings({ pasteStillCount: 3 })
    const created: any = await livePhotoService.createFromReference({ referenceImagePath: refImage, productId: product.id, motionTemplate: 'push_in', videoModelId: 'gaorui:veo_3_1-fl', videoZoomPercent: 0} as any)
    const picking: any = await waitFor('awaiting still pick', async () => {
      const item: any = await livePhotoService.get(created.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.awaitingStillPick ? item : null
    })
    const logs = (picking.logs || []).map((l: any) => l.message ?? l).join('\n')
    assert.ok(!logs.includes('整张清理没成'), logs)
    const near = picking.workingScene
    assert.ok(near?.zoom > 2, `小首饰先拉近\n${logs}`)
    assert.equal(near.regionRevision, picking.replacementRegion.revision)
    const nearMeta = await sharp(near.path).metadata()
    for (const file of [picking.erasedScenePath, ...picking.stillCandidates.map((c: any) => c.path)]) {
      const meta = await sharp(file).metadata()
      assert.deepEqual([meta.width, meta.height], [nearMeta.width, nearMeta.height], '清理图和候选图都是拉近后的画面')
    }
    const stills: any = await livePhotoService.getStillCandidates({ id: created.id })
    assert.equal(stills.referenceImagePath, near.path)
    assert.ok(stills.region.width > picking.replacementRegion.width * 2, '商品框换算到拉近后的画面')
    assert.equal(stills.hasRealPhoto, true)
    assert.equal(stills.candidates[0].check.same, false)
    assert.equal(stills.candidates[0].check.reason, '多了一排钻')
    assert.equal(stills.candidates[1].check.same, true)
    assert.ok(chatBodies.length >= 1)
    const generated = generateBodies.length

    // 标了「可能不对」也能挑；做视频时不再裁错位置
    await livePhotoService.pickStill({ id: created.id, index: 1 })
    const done: any = await waitFor('completed', async () => {
      const item: any = await livePhotoService.get(created.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.packagingStatus === 'completed' ? item : null
    })
    assert.equal(generateBodies.length, generated, '挑图后不再重新出图')
    assert.ok(done.videoCloseUpZoom >= near.zoom, '总共拉近多少倍要算上前面那次')
    assert.equal(videoPosts, 1)

    console.log('live photo near first smoke test passed')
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
