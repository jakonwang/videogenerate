import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'

/**
 * 贴真实商品：擦除 → 抠图 → 摆放（可停下来等确认）→ 融合 → 视频。平台请求全部用假的。
 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-live-photo-paste-'))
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
  await sharp({ create: { width: 300, height: 400, channels: 3, background: { r: 200, g: 150, b: 130 } } }).png().toFile(refImage)
  // 商品：白底上一个深色方块
  await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ffffff' } })
    .composite([{ input: await sharp({ create: { width: 80, height: 120, channels: 3, background: '#303540' } }).png().toBuffer(), left: 60, top: 40 }])
    .png()
    .toFile(productImage)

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
    // 贴真实商品不走这里；换掉它只是为了让定位商品用默认框（不去请求对话模型）
    generateGptShotFrameImage: async () => {
      throw new Error('paste replace must not call the legacy image generation')
    },
  } as any)

  const generateBodies: any[] = []
  let videoPosts = 0
  /** 平台收下了，但进度一直查不到 */
  let lostAfterSubmit = false
  /** 有值时出图接口一直不回：模拟前面的任务正在擦图、融合 */
  let imageHold: Promise<void> | null = null
  const originalFetch = globalThis.fetch
  const fakePng = await sharp({ create: { width: 600, height: 800, channels: 3, background: { r: 190, g: 140, b: 120 } } }).png().toBuffer()
  const fakeSquare = await sharp({ create: { width: 512, height: 512, channels: 3, background: { r: 190, g: 140, b: 120 } } }).png().toBuffer()
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url || input || '')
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
      if (lostAfterSubmit) throw new TypeError('fetch failed')
      const id = new URL(url).searchParams.get('id')
      return new Response(JSON.stringify({ data: { id, status: 'succeeded', results: [{ url: `https://cdn.example.com/gen/${id}.png` }] } }), { status: 200 })
    }
    if (url.startsWith('https://cdn.example.com/gen/')) {
      const square = /task-1\b/.test(url) // 第一次是擦除（方图）
      return new Response(new Uint8Array(square ? fakeSquare : fakePng), { status: 200, headers: { 'Content-Type': 'image/png' } })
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
      canonicalSourcePath: productImage,
      canonicalSourceStatus: 'done',
    } as any)

    // 0) 平台收下以后断网：可能已经扣过点，不自动再买，停下来让人看
    lostAfterSubmit = true
    paste.setGrsTimingForTest({ timeoutMs: 300, pollMs: 20 })
    const paid: any = await livePhotoService.createFromReference({ referenceImagePath: refImage, productId: product.id, motionTemplate: 'push_in', videoModelId: 'gaorui:veo_3_1-fl', videoZoomPercent: 0, placementMode: 'confirm' } as any)
    const stopped: any = await waitFor('paid still stops', async () => {
      const item: any = await livePhotoService.get(paid.id)
      return item?.autoFlowStatus?.status === 'failed_terminal' ? item : null
    })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    assert.equal(generateBodies.length, 1, '只买一次：' + stopped.error)
    lostAfterSubmit = false
    // 手动重试：那张其实做好了，直接拿来用，不再买
    await livePhotoService.retry({ id: paid.id, motionTemplate: 'push_in' })
    await waitFor('retry uses the paid image', async () => {
      const item: any = await livePhotoService.get(paid.id)
      return item?.awaitingPlacement && existsSync(item.erasedScenePath) ? item : null
    })
    assert.equal(generateBodies.length, 1, '重试没有重新买')
    generateBodies.length = 0
    // 同一个商品抠过一次就复用，下面不会再抠
    paste.setGrsTimingForTest({ timeoutMs: 6 * 60 * 1000, pollMs: 4000 })

    // 1) 生成前让我确认：擦完、抠完停下来
    assert.equal((await livePhotoService.getSettings()).pasteStillCount, 1, 'one still by default')
    await livePhotoService.saveSettings({ pasteStillCount: 3 })
    const created: any = await livePhotoService.createFromReference({
      referenceImagePath: refImage,
      productId: product.id,
      motionTemplate: 'push_in',
      videoModelId: 'gaorui:veo_3_1-fl',
      videoZoomPercent: 0,
      placementMode: 'confirm',
    } as any)
    assert.equal(created.replaceMode, 'paste')
    assert.equal(created.placementMode, 'confirm')
    const waiting: any = await waitFor('awaiting placement', async () => {
      const item: any = await livePhotoService.get(created.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.awaitingPlacement ? item : null
    })
    assert.ok(existsSync(waiting.erasedScenePath), 'erased scene saved')
    assert.ok(existsSync(waiting.productCutoutPath), 'cutout saved')
    assert.equal(waiting.autoFlowStatus.paused, true)
    assert.equal(generateBodies.length, 1, 'only the erase call before confirmation')
    assert.equal(generateBodies[0].images.length, 1)
    assert.equal(generateBodies[0].model, 'nano-banana-2.1')
    assert.equal(cutoutCalls, 1)
    const eraseOut = await sharp(waiting.erasedScenePath).metadata()
    assert.equal(eraseOut.width, 300)
    assert.equal(eraseOut.height, 400)

    // 2) 调整摆放的数据：默认大小 = 原商品框
    const placement: any = await livePhotoService.getPlacement({ id: created.id })
    assert.equal(placement.ready, true)
    assert.ok(Math.abs(placement.defaultPlacement.cx - 0.5) < 1e-6)
    const cutoutMeta = await sharp(placement.cutoutPath).metadata()
    assert.ok(cutoutMeta.hasAlpha, 'cutout has alpha')

    // 3) 确认（放大到 150%、转 10 度）：融合一次出 3 张，停在「待挑图」
    await livePhotoService.confirmPlacement({ id: created.id, placement: { ...placement.defaultPlacement, width: placement.defaultPlacement.width * 1.5, rotation: 10 } })
    const picking: any = await waitFor('awaiting still pick', async () => {
      const item: any = await livePhotoService.get(created.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.awaitingStillPick ? item : null
    })
    assert.equal(generateBodies.length, 4, 'erase reused, three integrate calls')
    assert.ok(generateBodies[1].images.length >= 3, 'integrate sends the placed guide + original + product photos')
    assert.match(generateBodies[1].prompt, /do not enlarge or shrink/)
    assert.equal(picking.stillCandidates.length, 3)
    assert.equal(videoPosts, 0, 'no video before a still is picked')
    const stills: any = await livePhotoService.getStillCandidates({ id: created.id })
    assert.equal(stills.candidates.length, 3)
    for (const candidate of stills.candidates) {
      const meta = await sharp(candidate.path).metadata()
      assert.equal(meta.width, 300, 'candidate keeps the reference size')
      // 挑中的整张图不能再被当成局部图贴回商品框（5.0.181 出现过图中图）
      assert.ok(isFullSceneLivePhotoStill(candidate.path), `candidate is treated as a full scene: ${candidate.path}`)
    }

    // 4) 挑第 2 张：不再生成，直接做视频
    await livePhotoService.pickStill({ id: created.id, index: 1 })
    const completed: any = await waitFor('completed', async () => {
      const item: any = await livePhotoService.get(created.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.packagingStatus === 'completed' ? item : null
    })
    assert.equal(generateBodies.length, 4, 'picking does not generate again')
    assert.equal(cutoutCalls, 1, 'cutout cached')
    assert.ok(completed.placement.confirmedAt)
    assert.equal(completed.pickedStillIndex, 1)
    assert.ok(existsSync(completed.generatedStillPath), 'final still saved')
    const still = await sharp(completed.generatedStillPath).metadata()
    assert.equal(still.width, 300, 'still keeps the reference size')
    assert.equal(videoPosts, 1)
    assert.ok(!completed.awaitingPlacement && !completed.awaitingStillPick)

    // 4b) 做完视频后换一张图重做：不再融合，用新挑的图重做视频
    const repicked: any = await livePhotoService.pickStill({ id: created.id, index: 2 })
    assert.equal(repicked.packagingStatus, 'processing', 'repick on a finished task restarts it')
    const redone: any = await waitFor('repick completed', async () => {
      const item: any = await livePhotoService.get(created.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.packagingStatus === 'completed' && item.pickedStillIndex === 2 ? item : null
    })
    assert.equal(generateBodies.length, 4, 'repick does not generate stills again')
    assert.equal(videoPosts, 2, 'repick makes a new video')
    assert.ok(existsSync(redone.generatedStillPath))

    // 5) 自动摆放：不等摆放，但仍等挑图；「都不行」重新出 3 张，挑完做视频，抠图走缓存
    const auto: any = await livePhotoService.createFromReference({ referenceImagePath: refImage, productId: product.id, motionTemplate: 'push_in', videoModelId: 'gaorui:veo_3_1-fl', videoZoomPercent: 0 } as any)
    assert.equal(auto.placementMode, 'auto')
    const autoPicking: any = await waitFor('auto awaiting pick', async () => {
      const item: any = await livePhotoService.get(auto.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.awaitingStillPick ? item : null
    })
    assert.equal(generateBodies.length, 8)
    await livePhotoService.regenerateStills({ id: auto.id })
    await waitFor('auto regenerated', async () => {
      const item: any = await livePhotoService.get(auto.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.awaitingStillPick && item.stillCandidates?.length === autoPicking.stillCandidates.length + 1 && item.stillCandidates[0].path === autoPicking.stillCandidates[0].path && !item.moreStills ? item : null
    })
    assert.equal(generateBodies.length, 9, 'one more: adds a single still, erase reused')
    await livePhotoService.pickStill({ id: auto.id, index: 0 })
    await waitFor('auto completed', async () => {
      const item: any = await livePhotoService.get(auto.id)
      if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
      return item?.packagingStatus === 'completed' ? item : null
    })
    assert.equal(cutoutCalls, 1, 'same product image is cut out only once')
    assert.equal(generateBodies.length, 9)

    // 5b) 耳环：选了「生成前让我确认」也不等摆放，融合按原商品姿态重画、不给贴好的图
    {
      const earring = await productsRepo.upsert({
        name: 'Paste Earring',
        type: 'earrings',
        images: [{ id: 'img-e', productId: 'pending', filePath: productImage, fileName: 'product.png', fileSize: 1, createdAt: Date.now(), updatedAt: Date.now(), isCover: true }],
        coverImagePath: productImage,
        canonicalSourcePath: productImage,
        canonicalSourceStatus: 'done',
      } as any)
      const callsBefore = generateBodies.length
      const ear: any = await livePhotoService.createFromReference({ referenceImagePath: refImage, productId: earring.id, motionTemplate: 'push_in', videoModelId: 'gaorui:veo_3_1-fl', videoZoomPercent: 0, placementMode: 'confirm' } as any)
      const earPicking: any = await waitFor('earring awaiting pick', async () => {
        const item: any = await livePhotoService.get(ear.id)
        if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
        if (item?.awaitingPlacement) throw new Error('earring must not wait for placement')
        return item?.awaitingStillPick ? item : null
      })
      assert.equal(earPicking.stillCandidates.length, 3)
      const integrateBodies = generateBodies.slice(callsBefore).filter((body: any) => /SAME POSE/.test(String(body.prompt)))
      assert.equal(integrateBodies.length, 3, 'earring integrate redraws in the old item pose')
      assert.doesNotMatch(String(integrateBodies[0].prompt), /rough flat paste/, 'no placed guide is sent for earrings')
      assert.equal(paste.shouldReposeSmallProduct('ring'), true)
      assert.equal(paste.shouldReposeSmallProduct('necklace'), false)
      assert.equal(paste.shouldReposeSmallProduct('bracelet'), false)
    }

    // 5c) 排队：别的任务正在融合、后面还排着，挑好图的也马上去做视频
    {
      const { setLivePhotoAutoFlowConcurrency } = await import('../src/main/modules/live-photo/autoFlowQueue')
      setLivePhotoAutoFlowConcurrency(1)
      const make = async () => (await livePhotoService.createFromReference({ referenceImagePath: refImage, productId: product.id, motionTemplate: 'push_in', videoModelId: 'gaorui:veo_3_1-fl', videoZoomPercent: 0 } as any)) as any
      const awaitPick = (id: string, label: string) => waitFor(label, async () => {
        const item: any = await livePhotoService.get(id)
        if (item?.packagingStatus === 'failed') throw new Error(`failed: ${item.error}`)
        return item?.awaitingStillPick ? item : null
      })
      const ready = await make()
      await awaitPick(ready.id, 'queue: first still')
      let release = () => undefined as void
      imageHold = new Promise((resolve) => { release = resolve })
      const callsBefore = generateBodies.length
      const busy = await make()
      await waitFor('queue: fusion busy', async () => (generateBodies.length > callsBefore ? true : null))
      const behind = await make()
      // 停下等挑图的任务不能自己又排回队尾（以前 1 秒后会），不然挑完图也插不了队
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const videosBefore = videoPosts
      await livePhotoService.pickStill({ id: ready.id, index: 0 })
      await waitFor('queue: video does not wait for the fusions', async () => ((await livePhotoService.get(ready.id)) as any)?.packagingStatus === 'completed' ? true : null)
      assert.equal(videoPosts, videosBefore + 1, 'one video for one pick')
      assert.equal(generateBodies.length, callsBefore + 1, 'the other tasks are still on their first image')
      release()
      imageHold = null
      await awaitPick(busy.id, 'queue: busy one goes on')
      await awaitPick(behind.id, 'queue: the one behind goes on')
      setLivePhotoAutoFlowConcurrency(4)
    }

    // 6) 没登录（不能抠图）：新任务回到原来的方式
    paste.setProductCutoutProvider(null)
    const legacy: any = await livePhotoService.enqueueReferenceItems({ referenceImagePath: refImage, productId: product.id } as any)
    assert.equal(legacy.replaceMode, undefined)

    // 6) 默认摆放的计算：按长边塞进原商品的框
    const def = paste.defaultProductPlacement({ region: { x: 0.4, y: 0.4, width: 0.2, height: 0.1 }, sceneWidth: 1000, sceneHeight: 1000, cutoutWidth: 50, cutoutHeight: 100 })
    assert.ok(Math.abs(def.width - 0.05) < 1e-9, 'facing the camera: fits inside the box (100px tall box → 50px wide)')
    // 平躺（框被压扁）：按没被压扁的长边对齐是 200px，最多放大到塞进框的 1.6 倍 → 80px
    const flatDef = paste.defaultProductPlacement({ region: { x: 0.4, y: 0.4, width: 0.2, height: 0.1 }, sceneWidth: 1000, sceneHeight: 1000, cutoutWidth: 50, cutoutHeight: 100, foreshortened: true })
    assert.ok(Math.abs(flatDef.width - 0.08) < 1e-9, 'foreshortened box: match the long side, capped at 1.6× fit-inside')
    const same = paste.defaultProductPlacement({ region: { x: 0.4, y: 0.4, width: 0.2, height: 0.1 }, sceneWidth: 1000, sceneHeight: 1000, cutoutWidth: 100, cutoutHeight: 50 })
    assert.ok(Math.abs(same.width - 0.2) < 1e-9, 'same aspect: fills the box exactly')
    {
      // 一对里一只被抠成半透明：补成不透明，另一只和边缘不动
      const W2 = 40
      const H2 = 10
      const rgba = Buffer.alloc(W2 * H2 * 4)
      for (let y = 2; y < 8; y += 1) {
        for (let x = 2; x < 12; x += 1) rgba[(y * W2 + x) * 4 + 3] = 255
        for (let x = 22; x < 32; x += 1) rgba[(y * W2 + x) * 4 + 3] = 140
      }
      assert.equal(paste.strengthenWeakPieces(rgba, W2, H2), 1)
      assert.equal(rgba[(5 * W2 + 25) * 4 + 3], 255, 'weak piece becomes opaque')
      assert.equal(rgba[(5 * W2 + 5) * 4 + 3], 255, 'solid piece untouched')
      assert.equal(rgba[(0 * W2 + 0) * 4 + 3], 0, 'background stays transparent')
    }
    assert.ok(Math.abs(def.cx - 0.5) < 1e-9 && Math.abs(def.cy - 0.45) < 1e-9)

    // 8) 摆放的侧倾 / 翻面：保存下来，压窄后外接框变窄
    const tilted = paste.normalizeProductPlacement({ cx: 0.5, cy: 0.5, width: 0.2, rotation: 0, squash: 0.5, flip: true })!
    assert.equal(tilted.squash, 0.5)
    assert.equal(tilted.flip, true)
    assert.equal(paste.normalizeProductPlacement({ cx: 0.5, cy: 0.5, width: 0.2, rotation: 0, squash: 1 })!.squash, undefined, 'no squash stored when not tilted')
    const guideDir = path.join(root, 'guide-check')
    await mkdir(guideDir, { recursive: true })
    const flat = await paste.renderPlacementGuide({ erasedScenePath: refImage, cutoutPath: placement.cutoutPath, placement: { cx: 0.5, cy: 0.5, width: 0.3, rotation: 0 }, outputPath: path.join(guideDir, 'flat.png') })
    const squeezed = await paste.renderPlacementGuide({ erasedScenePath: refImage, cutoutPath: placement.cutoutPath, placement: tilted, outputPath: path.join(guideDir, 'tilted.png') })
    assert.ok(squeezed.bounds.width < flat.bounds.width * 0.4, 'squash narrows the pasted product')

    // 7) 商品图是一对：只留一只；单只的不动
    const W = 300
    const H = 200
    const pair = Buffer.alloc(W * H * 4, 0)
    const fill = (buf: Buffer, x0: number, y0: number, x1: number, y1: number) => { for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) buf[(y * W + x) * 4 + 3] = 255 }
    fill(pair, 20, 40, 110, 160)
    fill(pair, 170, 50, 250, 150)
    assert.equal(paste.keepSinglePiece(pair, W, H), true)
    const kept = await sharp(pair, { raw: { width: W, height: H, channels: 4 } }).png().trim({ threshold: 1 }).toBuffer({ resolveWithObject: true })
    assert.deepEqual([kept.info.width, kept.info.height], [90, 120], 'keeps the larger one of the pair')
    const single = Buffer.alloc(W * H * 4, 0)
    fill(single, 20, 40, 110, 160)
    fill(single, 280, 10, 284, 14)
    assert.equal(paste.keepSinglePiece(single, W, H), false, 'a single product with a speck is left alone')

    // 9) tk创意室 / Muse创意室共用的出图函数：也贴真实商品，出几张按设置（这里 2 张），挑完再用；不进图生视频任务库
    {
      const { prepareReferenceImageForExternalWorkflow, listExternalReferenceStills, pickExternalReferenceStill, resetExternalReferenceStills } = await import('../src/main/modules/live-photo/service')
      paste.setProductCutoutProvider(fakeCutout)
      const saved = await livePhotoService.saveSettings({ pasteStillCount: 2 })
      assert.equal(saved.pasteStillCount, 2)
      const before = (await livePhotoService.list()).length
      const externalRoot = path.join(root, 'external-shot')
      const callsBefore = generateBodies.length
      const run = (state?: any, autoPickStill?: boolean) => prepareReferenceImageForExternalWorkflow({
        workflowId: 'tk-task-shot-1',
        referenceImagePath: refImage,
        productId: product.id,
        outputRoot: externalRoot,
        state,
        qualityCheckerEnabled: false,
        autoPickStill,
      })
      const first = await run()
      assert.equal(first.awaitingStillPick, true, 'external workflow stops for a pick')
      assert.equal(first.state.replaceMode, 'paste')
      assert.equal(listExternalReferenceStills(first.state).length, 2, 'candidate count follows the setting')
      assert.ok(listExternalReferenceStills(first.state).every((c) => c.path.startsWith(externalRoot)), 'files stay in the workflow folder')
      assert.equal(generateBodies.length - callsBefore, 3, 'one erase + two integrations')
      assert.equal((await livePhotoService.list()).length, before, 'no 图生视频 task is created')
      const again = await run(first.state)
      assert.equal(again.awaitingStillPick, true, 'still waiting, nothing paid again')
      assert.equal(generateBodies.length - callsBefore, 3)
      const picked = await run(pickExternalReferenceStill(first.state, 1))
      assert.equal(picked.awaitingStillPick, undefined)
      assert.equal(picked.preparedImagePath, first.state.stillCandidates![1].path, 'uses the picked still as is (full scene)')
      const regenerated = await run(resetExternalReferenceStills(picked.state))
      assert.equal(regenerated.awaitingStillPick, true)
      assert.equal(generateBodies.length - callsBefore, 4, 'one more: no new erase, a single new integration')
      assert.equal(listExternalReferenceStills(regenerated.state).length, 3, 'earlier stills are kept')
      const closing = await run(undefined, true)
      assert.ok(closing.preparedImagePath && existsSync(closing.preparedImagePath), 'closing frame: takes the first one without waiting')
      assert.equal(listExternalReferenceStills(closing.state).length, 1, 'closing frame only makes one')
    }

    // 10) 条数多先做一批：后面的先放着、不出图，点「再做下一批」才开始
    {
      const { livePhotoBatchEnd, estimateLivePhotoImages } = await import('../src/shared/livePhotoBatch')
      assert.equal(livePhotoBatchEnd(Array.from({ length: 30 }, (_, i) => i), () => undefined), 30)
      assert.equal(livePhotoBatchEnd(Array.from({ length: 80 }, (_, i) => i), (i) => String(Math.floor(i / 4))), 32, 'a shot group is never split')
      assert.equal(estimateLivePhotoImages({ tasks: 229, stillCount: 1, swapProduct: true }), 458)
      assert.equal(estimateLivePhotoImages({ tasks: 8, stillCount: 1, swapProduct: true, shotsPerGroup: 4 }), 22)
      assert.equal(estimateLivePhotoImages({ tasks: 8, stillCount: 3, swapProduct: false }), 0)
      const { copyFileSync } = await import('node:fs')
      const refs = Array.from({ length: 32 }, (_, i) => {
        const file = path.join(root, `batch-${i}.png`)
        copyFileSync(refImage, file)
        return file
      })
      const callsBefore = generateBodies.length
      const created: any = await livePhotoService.enqueueReferenceItems({ referenceImagePaths: refs, productId: product.id, holdRest: true } as any)
      assert.equal(created.length, 32)
      assert.deepEqual(created.map((item: any) => Boolean(item.heldForNextBatch)), refs.map((_, i) => i >= 30))
      const held = created.slice(30)
      await livePhotoService.startReferenceItems({ ids: held.map((item: any) => item.id) })
      assert.equal(((await livePhotoService.listSummaries({})) as any).stats.held, 2)
      assert.equal(generateBodies.length, callsBefore, 'held tasks do not cost anything')
      assert.equal((await livePhotoService.startReferenceItems({ nextBatch: true })).queued, 2)
      for (const item of held) await waitFor('held task runs', async () => ((await livePhotoService.get(item.id)) as any)?.awaitingStillPick || null)
      assert.equal(((await livePhotoService.listSummaries({})) as any).stats.held, 0)
    }

    console.log('live photo paste replace smoke test passed')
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
