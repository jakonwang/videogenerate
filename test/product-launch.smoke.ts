import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { buildLaunchCopyPrompt, findBannedWords, launchCostEstimate, launchSummary, nextStage, normalizeLaunchJob, normalizeLaunchOptions, parseLaunchCopy, videoReferenceImages } from '../src/shared/productLaunch'

async function main() {
  // ---- 纯函数
  assert.deepEqual(normalizeLaunchOptions({ videoCount: 99, titleCount: 0 }), { images: true, copy: true, videos: true, videoCount: 5, titleCount: 1, videoEngine: 'creative', detail: true, pickRefs: false, autoApprove: false })
  assert.deepEqual(launchSummary({ itemCount: 2, markets: 2, options: normalizeLaunchOptions({ titleCount: 2, videoCount: 3 }) }), { products: 2, images: 12, details: 4, titles: 8, videos: 6, longImages: 4 })
  assert.deepEqual(parseLaunchCopy('```json\n{"titles":["A  b","C","D"],"description":"• x"}\n```', 2), { titles: ['A b', 'C'], description: '• x' })
  assert.throws(() => parseLaunchCopy('sorry', 2), /格式/)
  assert.match(buildLaunchCopyPrompt({ market: 'TH', productName: '包', category: 'bag', titleCount: 2 }), /Thai \(th-TH\)/)
  assert.deepEqual(videoReferenceImages({ images: ['a', 'b', 'a', 'c'], sourceImagePath: 's' }, 2), ['a', 'b'])
  assert.deepEqual(videoReferenceImages({ images: ['a', 'b'], sourceImagePath: 's' }, 5), ['a', 'b', 'a', 'b', 'a'])
  assert.deepEqual(videoReferenceImages({ images: [], sourceImagePath: 's' }, 3), ['s', 's', 's'])
  assert.deepEqual(videoReferenceImages({ images: [], sourceImagePath: '' }, 3), [])
  assert.deepEqual(findBannedWords('Túi xách TỐT NHẤT, cam kết 100% chính hãng', 'VN'), ['100%', 'tốt nhất', 'cam kết 100%'])
  assert.deepEqual(findBannedWords('bestow a bestseller', 'US'), [])
  assert.deepEqual(findBannedWords('กระเป๋าดีที่สุด', 'TH'), ['ดีที่สุด'])
  assert.deepEqual(launchCostEstimate({ products: 2, options: normalizeLaunchOptions({ videoCount: 3 }), imagePoints: [2, 4] }), { imageCalls: 18, maxImageCalls: 42, videoCalls: 0, min: 36, max: 168 })
  assert.deepEqual(launchCostEstimate({ products: 2, classic: true, options: normalizeLaunchOptions({ videoCount: 3 }), imagePoints: [2, 4] }), { imageCalls: 18, maxImageCalls: 18, videoCalls: 0, min: 36, max: 72 })
  assert.deepEqual(launchCostEstimate({ products: 1, options: normalizeLaunchOptions({ images: false, videos: false }), imagePoints: [] }), { imageCalls: 0, maxImageCalls: 0, videoCalls: 0, min: null, max: null })

  // ---- 流水线
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-product-launch-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  try {
    const { configureProductLaunch, productLaunchService, setProductLaunchTestDependencies } = await import('../src/main/modules/product-launch/service')
    // 这里测旧的做图（服务器上还在用）；新的做图在 product-launch-images.smoke.ts
    configureProductLaunch({ brandImages: false })
    const white = path.join(root, '托特包.png')
    await writeFile(white, Buffer.from('89504e470d0a1a0a', 'hex'))

    const products: any[] = []
    const chats: string[] = []
    let chatFails = true
    let shotStatus = 'running'
    let inboxSyncs = 0
    const videoRequests: string[][] = []
    const videoSuffixes: string[][] = []
    const chatReplies: string[] = []
    const livePhotoCalls: any[] = []
    const livePhotoState: Record<string, any> = {}
    const base: any = {
      credentials: async () => ({}),
      chat: (async (input: any) => {
        chats.push(input.prompt)
        if (chatFails) throw new Error('AI 服务繁忙')
        return { content: chatReplies.shift() ?? '{"titles":["T1","T2"],"description":"• d"}' }
      }) as any,
      products: {
        list: async () => products,
        upsert: async (payload: any) => {
          const saved = { ...payload, id: payload.id || `p${products.length + 1}` }
          products.push(saved)
          return saved
        },
      } as any,
      listing: {
        createOrUpdate: async (payload: any) => ({ ...payload, id: 'listing-1' }),
        generate: async () => ({ generationStatus: 'done', listingImages: [1, 2, 3, 4, 5].map((n) => ({ filePath: path.join(root, `l${n}.png`) })) }),
      } as any,
      creative: {
        listAccounts: async () => ({ encryptionAvailable: true, accounts: [{ enabled: true, state: 'ready' }] }),
        createFromReference: async (input: any) => (videoRequests.push(input.referenceImagePaths), videoSuffixes.push(input.shotPromptSuffixes), { id: 'task-1', shots: input.referenceImagePaths.map((_: string, i: number) => ({ shotId: `s${i}` })) }),
        getTask: async () => ({ id: 'task-1', shots: [0, 1].map((i) => ({ shotId: `s${i}`, status: i === 0 ? 'completed' : shotStatus, resultVideoPath: `v${i}.mp4`, lastError: 'boom' })) }),
      } as any,
      livePhoto: {
        createFromReference: async (input: any) => {
          const id = `lp${livePhotoCalls.length + 1}`
          livePhotoCalls.push({ id, ...input })
          return { id }
        },
        get: async (id: string) => livePhotoState[id] ?? null,
      } as any,
      syncInbox: async () => {
        inboxSyncs += 1
      },
    }
    setProductLaunchTestDependencies(base)

    await assert.rejects(productLaunchService.create({ markets: [], options: {}, items: [{ source: 'upload', imagePath: white }] }), /国家/)

    const job = await productLaunchService.create({ markets: ['VN', 'TH'], options: { videoCount: 2, titleCount: 2, detail: false }, items: [{ source: 'upload', imagePath: white, price: '199000' }] })
    assert.equal(job.items[0].productName, '托特包')
    await productLaunchService.idle()

    // 文案失败：停在 copy，前面两步已完成，视频没开始
    let current = (await productLaunchService.get(job.id))!
    let item = current.items[0]
    assert.equal(item.stages.product.status, 'done')
    assert.equal(item.productId, 'p1')
    assert.equal(item.stages.images.status, 'done')
    assert.equal(item.images.length, 5)
    assert.equal(item.stages.copy.status, 'failed')
    assert.match(item.stages.copy.error || '', /繁忙/)
    assert.equal(item.stages.videos.status, 'pending')
    assert.equal(current.status, 'failed')
    assert.equal(nextStage(item), null)

    // 只重跑文案：图不重出，两个国家各写一份，然后进视频
    chatFails = false
    chats.length = 0
    await productLaunchService.retry({ jobId: job.id, itemId: item.id, stage: 'copy' })
    await productLaunchService.idle()
    current = (await productLaunchService.get(job.id))!
    item = current.items[0]
    assert.equal(chats.length, 2)
    assert.match(chats[0], /Vietnamese/)
    assert.deepEqual(item.copy.TH, { titles: ['T1', 'T2'], description: '• d', flags: [] })
    assert.equal(item.videos[0].style, 'hero')
    assert.equal(item.videos[1].style, 'detail')
    assert.match(videoSuffixes[0][1], /close-up/)
    assert.equal(item.stages.videos.status, 'running')
    assert.equal(item.creativeTaskId, 'task-1')
    assert.equal(item.videos.length, 2)

    // 视频一条出了一条还在做：继续等
    await productLaunchService.pollNow()
    item = (await productLaunchService.get(job.id))!.items[0]
    assert.equal(item.stages.videos.status, 'running')
    assert.equal(item.stages.videos.done, 1)

    // 第二条失败：有一条成功就算完成，进审核收件箱
    shotStatus = 'failed'
    await productLaunchService.pollNow()
    await productLaunchService.idle()
    current = (await productLaunchService.get(job.id))!
    item = current.items[0]
    assert.equal(item.stages.videos.status, 'done')
    assert.equal(item.videos[0].path, 'v0.mp4')
    assert.equal(item.videos[1].status, 'failed')
    assert.equal(item.stages.review.status, 'done')
    assert.equal(inboxSyncs, 1)
    assert.equal(current.status, 'review')

    // 商品库来源 + 只要文案：跳过出图和视频
    const second = await productLaunchService.create({ markets: ['US'], options: { images: false, videos: false, detail: false }, items: [{ source: 'library', productId: 'p1' }] })
    await productLaunchService.idle()
    const secondItem = (await productLaunchService.get(second.id))!.items[0]
    assert.equal(secondItem.stages.images.status, 'skipped')
    assert.equal(secondItem.stages.videos.status, 'skipped')
    assert.equal(secondItem.stages.copy.status, 'done')
    assert.deepEqual(Object.keys(secondItem.copy), ['US'])

    // 不出图只出视频：原图复制成 3 个不同文件，出 3 条（以前只会出 1 条）
    videoRequests.length = 0
    const third = await productLaunchService.create({ markets: [], options: { images: false, copy: false, videoCount: 3 }, items: [{ source: 'upload', imagePath: white }] })
    await productLaunchService.idle()
    const thirdItem = (await productLaunchService.get(third.id))!.items[0]
    assert.equal(thirdItem.stages.videos.status, 'running')
    assert.equal(videoRequests.length, 1)
    const refs = videoRequests[0]
    assert.equal(refs.length, 3)
    assert.equal(new Set(refs).size, 3)
    assert.equal(refs[0], white)
    for (const ref of refs) assert.ok(existsSync(ref), `reference ${ref} exists`)
    assert.equal(thirdItem.videos.length, 3)

    // 违禁词：第一次命中就带着词重写；重写还命中就标出来
    chats.length = 0
    chatReplies.push('{"titles":["Túi tốt nhất số 1"],"description":"• rẻ nhất"}', '{"titles":["Túi vải canvas"],"description":"• bền"}')
    const fourth = await productLaunchService.create({ markets: ['VN'], options: { images: false, videos: false, titleCount: 1, detail: false }, items: [{ source: 'upload', imagePath: white }] })
    await productLaunchService.idle()
    let vn = (await productLaunchService.get(fourth.id))!.items[0].copy.VN!
    assert.equal(chats.length, 2)
    assert.match(chats[1], /previous draft.*tốt nhất/)
    assert.deepEqual(vn, { titles: ['Túi vải canvas'], description: '• bền', flags: [] })
    chats.length = 0
    chatReplies.push('{"titles":["Best bag"],"description":"• x"}', '{"titles":["Best tote"],"description":"• x"}')
    const fifth = await productLaunchService.create({ markets: ['US'], options: { images: false, videos: false, titleCount: 1, detail: false }, items: [{ source: 'upload', imagePath: white }] })
    await productLaunchService.idle()
    vn = (await productLaunchService.get(fifth.id))!.items[0].copy.US!
    assert.equal(chats.length, 2)
    assert.deepEqual(vn.flags, ['best'])

    // 图生视频：一张图一条，运镜轮流；一条完成一条失败 → 完成，进审核
    const sixth = await productLaunchService.create({ markets: [], options: { images: false, copy: false, videoCount: 2, videoEngine: 'livePhoto' }, items: [{ source: 'upload', imagePath: white }] })
    await productLaunchService.idle()
    let lp = (await productLaunchService.get(sixth.id))!.items[0]
    assert.equal(livePhotoCalls.length, 2)
    assert.deepEqual(livePhotoCalls.map((call) => call.motionTemplate), ['push_in', 'push_out'])
    assert.notEqual(livePhotoCalls[0].referenceImagePaths[0], livePhotoCalls[1].referenceImagePaths[0])
    assert.deepEqual(lp.livePhotoIds, ['lp1', 'lp2'])
    assert.equal(lp.stages.videos.status, 'running')
    livePhotoState.lp1 = { id: 'lp1', packagingStatus: 'completed', motionVideoPath: white }
    livePhotoState.lp2 = { id: 'lp2', packagingStatus: 'processing' }
    await productLaunchService.pollNow()
    lp = (await productLaunchService.get(sixth.id))!.items[0]
    assert.equal(lp.stages.videos.status, 'running')
    livePhotoState.lp2 = { id: 'lp2', packagingStatus: 'failed', error: '视频模型超时' }
    const syncsBefore = inboxSyncs
    await productLaunchService.pollNow()
    await productLaunchService.idle()
    lp = (await productLaunchService.get(sixth.id))!.items[0]
    assert.equal(lp.stages.videos.status, 'done')
    assert.equal(lp.videos[0].path, white)
    assert.equal(lp.videos[0].style, 'push_in')
    assert.equal(lp.videos[1].error, '视频模型超时')
    assert.equal(lp.stages.review.status, 'done')
    assert.ok(inboxSyncs > syncsBefore)
    assert.deepEqual(launchCostEstimate({ products: 1, options: normalizeLaunchOptions({ videoCount: 2, videoEngine: 'livePhoto' }), imagePoints: [2], videoPoints: [10] }), { imageCalls: 8, maxImageCalls: 20, videoCalls: 2, min: 36, max: 60 })

    assert.equal((await productLaunchService.list()).length, 6)

    await launchPublishFlow({ productLaunchService, setProductLaunchTestDependencies, base, livePhotoState, livePhotoCalls, root })
    setProductLaunchTestDependencies(base)

    // 服务器引擎：只开放图生视频；成片「进审核」换成引擎同步
    assert.deepEqual((await productLaunchService.info()).videoEngines, ['creative', 'livePhoto'])
    let engineSyncs = 0
    configureProductLaunch({ videoEngines: ['livePhoto'], syncInbox: async () => { engineSyncs += 1 }, publish: false })
    assert.equal((await productLaunchService.publishSettings()).supported, false)
    await assert.rejects(productLaunchService.create({ markets: ['VN'], options: { videoEngine: 'livePhoto' }, publishMode: 'afterReview', targets: { VN: { accounts: [{ uid: 'u1', name: '@a' }] } }, items: [{ source: 'upload', imagePath: white }] }), /网页版只能先存草稿/)
    assert.deepEqual((await productLaunchService.info()).videoEngines, ['livePhoto'])
    await assert.rejects(productLaunchService.create({ markets: [], options: { images: false, copy: false }, items: [{ source: 'upload', imagePath: white }] }), /tk创意室/)
    const nextId = `lp${livePhotoCalls.length + 1}`
    livePhotoState[nextId] = { id: nextId, packagingStatus: 'completed', motionVideoPath: white }
    const onServer = await productLaunchService.create({ markets: [], options: { images: false, copy: false, videoCount: 1, videoEngine: 'livePhoto' }, items: [{ source: 'upload', imagePath: white }] })
    await productLaunchService.idle()
    await productLaunchService.pollNow()
    await productLaunchService.idle()
    assert.equal((await productLaunchService.get(onServer.id))!.status, 'review')
    assert.equal(engineSyncs, 1)
    assert.equal(await productLaunchService.busy(), false)

    // 网页的一键上新调用总是交给服务器引擎
    const { routesToCloneEngine } = await import('../services/cloud/src/cloneEngine')
    const fakeEngine = { ownsPath: () => false } as any
    assert.equal(routesToCloneEngine(fakeEngine, 'u1', { ns: 'productLaunch', method: 'create', args: [] }), true)
    assert.equal(routesToCloneEngine(fakeEngine, 'u1', { ns: 'tiktokCreative', method: 'list', args: [] }), false)
    assert.equal(routesToCloneEngine(fakeEngine, 'u1', { ns: 'productLaunch', method: 'pick', args: [] }), true)
    assert.equal(routesToCloneEngine(fakeEngine, 'u1', { ns: 'productLaunch', method: 'publishPlan', args: [] }), false)
    console.log('product-launch smoke ok')
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 挑图 → 详情长图 → 审核后自动发（商品和视频平台全是假的，不碰真账号） */
async function launchPublishFlow(ctx: any) {
  const { productLaunchService, setProductLaunchTestDependencies, base, livePhotoState, livePhotoCalls } = ctx
  const { setLaunchPublishTestDependencies, resetLaunchPublishTestState, planLaunchPublish } = await import('../src/main/modules/product-launch/publish')
  const jpg = (name: string) => path.resolve('docs/mockups/product-launch-v3/img', `${name}.jpg`)
  const pool = ['p12', 'p5', 'p7', 'p14', 'p17'].map(jpg)
  const detail = { headline: 'Lắc tay cỏ bốn lá đỏ', subline: 'Mạ vàng 18K · Không gỉ', points: [{ title: 'Không đen', text: 'Thép titan' }, { title: 'Dây điều chỉnh', text: '15–20 cm' }], specs: [{ label: 'Chất liệu', value: 'Thép titan 316L' }], care: 'Tránh nước hoa' }
  const prompts: string[] = []
  setProductLaunchTestDependencies({
    ...base,
    chat: async (input: any) => {
      prompts.push(input.prompt)
      return { content: JSON.stringify({ titles: ['Lắc tay cỏ bốn lá đỏ mạ vàng 18K thép titan không gỉ cho nữ'], description: '• Thép titan 316L mạ vàng 18K, không đen không gỉ', detail }) }
    },
    listing: { createOrUpdate: async (payload: any) => ({ ...payload, id: 'listing-2' }), generate: async () => ({ generationStatus: 'done', listingImages: pool.map((filePath) => ({ filePath })) }) },
  })

  // 假的店铺和发布平台
  let fakeNow = new Date(2026, 11, 18, 10, 0, 0).getTime()
  const drafts = new Map<string, any>()
  const tasks = new Map<string, any>()
  const decisions: Record<string, string> = {}
  let productStatus = 'review'
  let submitResult = 'published'
  const accounts: any[] = [{ uid: 'u1', dailyLimit: 3, minGapMinutes: 120, activeStartHour: 9, activeEndHour: 23 }, { uid: 'u2', dailyLimit: 3, minGapMinutes: 120, activeStartHour: 9, activeEndHour: 23 }]
  const submitted: string[] = []
  const checksOf = (draft: any) => [{ key: 'title', ok: Boolean(draft.title), blocking: true }, { key: 'category', ok: Boolean(draft.category), blocking: true }, { key: 'attributes', ok: draft.attributes.every((attr: any) => !attr.required || attr.value), blocking: true }]
  setLaunchPublishTestDependencies({
    now: () => fakeNow,
    chat: async ({ prompt }: any) => (/Categories:/.test(prompt) ? '{"pick": 1}' : '{"a1": "o1"}'),
    listing: {
      createFromLaunch: async (input: any) => {
        const draft = { id: `d${drafts.size + 1}`, ...input, attributes: [], publishes: [] }
        drafts.set(draft.id, draft)
        return { ...draft, checks: checksOf(draft) }
      },
      get: async (id: string) => (drafts.has(id) ? { ...drafts.get(id), checks: checksOf(drafts.get(id)) } : null),
      update: async ({ id, patch }: any) => Object.assign(drafts.get(id), patch),
      addImages: async ({ id, paths }: any) => drafts.get(id).descriptionImages.push(...paths),
      publish: async ({ ids, shopKeys, mode }: any) => {
        for (const id of ids) drafts.get(id).publishes = shopKeys.map((shopKey: string) => ({ shopKey, status: 'done', mode, tiktokProductId: 'tp1' }))
      },
      recommendCategories: async () => ({ recent: [{ id: 'c1', path: ['Trang sức', 'Lắc tay'] }], suggested: [{ id: 'c2', path: ['Trang sức', 'Dây chuyền'] }] }),
      categoryAttributes: async () => [{ id: 'a1', name: 'Chất liệu', required: true, value: '', options: [{ id: 'o1', name: 'Thép không gỉ' }] }, { id: 'a2', name: 'Phong cách', required: false, value: '' }],
    },
    productStatus: async () => productStatus,
    syncProducts: async () => undefined,
    reviewDecision: async (ref: string) => decisions[ref] || 'pending',
    tasks: async () => [...tasks.values()],
    task: async (id: string) => tasks.get(id) || null,
    createTask: async ({ path: video, defaults }: any) => {
      const task = { id: `t${tasks.size + 1}`, sourceVideoPath: video, state: 'draft', ...defaults }
      tasks.set(task.id, task)
      return task
    },
    updateTask: async (id: string, patch: any) => Object.assign(tasks.get(id), patch),
    submit: async (ids: string[]) => ids.map((id) => {
      submitted.push(id)
      const task = tasks.get(id)
      Object.assign(task, submitResult === 'published' ? { state: 'published', remoteJobId: 'r1' } : { state: 'failed', remoteJobId: 'r1', error: { message: '账号登录失效' } })
      return task
    }),
    accounts: async () => accounts,
    pauseAccount: async (uid: string) => Object.assign(accounts.find((entry) => entry.uid === uid), { paused: true }),
    libraryProductIds: async () => [],
  })

  // 全自动没确认风险不让建；配了美国店铺不让建（还不能自动上架）
  await assert.rejects(productLaunchService.create({ markets: ['VN'], options: {}, publishMode: 'auto', targets: { VN: { accounts: [{ uid: 'u1', name: '@a' }] } }, items: [{ source: 'upload', imagePath: pool[0] }] }), /风险/)
  await assert.rejects(productLaunchService.create({ markets: ['US'], options: {}, publishMode: 'afterReview', targets: { US: { shopKey: 'shop-us', accounts: [] } }, items: [{ source: 'upload', imagePath: pool[0] }] }), /越南/)

  const job = await productLaunchService.create({
    markets: ['VN'],
    options: { videoCount: 2, videoEngine: 'livePhoto', pickRefs: true },
    publishMode: 'afterReview',
    targets: { VN: { shopKey: 'shop-vn', shopName: 'LUMÉE JEWELRY', accounts: [{ uid: 'u1', name: '@a' }, { uid: 'u2', name: '@b' }] } },
    items: [{ source: 'upload', imagePath: pool[0], name: '红色四叶草手链', price: '199.000', sellingPoints: '316L 钢，镀 18K 金' }],
  })
  await productLaunchService.idle()
  let current = (await productLaunchService.get(job.id))!
  let item = current.items[0]
  // 出完图停下来等挑：不算忙（服务器引擎可以先退出），后面的步骤没开始
  assert.equal(item.stages.pick.status, 'waiting')
  assert.equal(current.status, 'waiting')
  assert.equal(item.stages.copy.status, 'pending')
  assert.equal(await productLaunchService.busy(), false)
  assert.equal((await productLaunchService.publishSettings()).targets.VN.shopKey, 'shop-vn')

  // 挑两张做视频（顺序就是第几条），一张放长图；挑了池子外的图不算
  await productLaunchService.pick({ jobId: job.id, itemId: item.id, video: [pool[3], pool[1], '/not/mine.jpg'], long: [pool[2]] })
  await assert.rejects(productLaunchService.pick({ jobId: job.id, itemId: item.id }), /不在等挑图/)
  await productLaunchService.idle()
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.deepEqual(item.pickedVideo, [pool[3], pool[1]])
  assert.match(prompts[0], /long product detail image/)
  assert.match(prompts[0], /316L/)
  assert.deepEqual(item.copy.VN.detail.specs, detail.specs)
  assert.equal(item.stages.detail.status, 'done')
  const long = item.longImages.VN
  assert.ok(existsSync(long.path) && long.slices.length >= 2, 'long image rendered and sliced')
  const calls = livePhotoCalls.slice(-2)
  assert.deepEqual(calls.map((call: any) => call.referenceImagePaths[0]), [pool[3], pool[1]])

  // 改字重排、换深色
  await productLaunchService.rerenderLong({ jobId: job.id, itemId: item.id, market: 'VN', detail: { ...detail, headline: 'Lắc tay đỏ' }, style: 'ink' })
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.equal(item.copy.VN.detail.headline, 'Lắc tay đỏ')
  assert.notEqual(item.longImages.VN.path, long.path)

  // 视频出好 → 审核收件箱 → 发布这一步开始：一个商品、两条视频轮流分给两个号
  for (const call of calls) livePhotoState[call.id] = { id: call.id, packagingStatus: 'completed', motionVideoPath: pool[0] }
  await productLaunchService.pollNow()
  await productLaunchService.idle()
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.equal(item.stages.publish.status, 'running')
  assert.deepEqual(item.publish.posts.map((post: any) => [post.uid, post.status]), [['u1', 'approval'], ['u2', 'approval']])
  assert.equal(item.publish.posts[0].ref, `livephoto:${calls[0].id}`)

  // 全部暂停时：草稿建好留在软件里，不发到店铺
  await productLaunchService.setPublishPaused({ paused: true })
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.equal(item.publish.listings[0].status, 'creating')
  assert.match(item.publish.listings[0].error, /暂停/)
  assert.equal(drafts.get('d1').publishes.length, 0)
  await productLaunchService.setPublishPaused({ paused: false })

  // 第一轮：AI 补类目和必填属性、提交审核
  await productLaunchService.publishRound()
  const draft = drafts.get('d1')
  assert.equal(draft.category.id, 'c1')
  assert.equal(draft.attributes[0].value, 'Thép không gỉ')
  assert.equal(draft.price, 199000)
  assert.equal(draft.descriptionImages.length, item.longImages.VN.slices.length)
  assert.equal(draft.publishes[0].mode, 'live')
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.equal(item.publish.listings[0].status, 'queued')

  // 通过一条、退回一条；商品还在审核：通过的那条等着
  decisions[`livephoto:${calls[0].id}`] = 'approved'
  decisions[`livephoto:${calls[1].id}`] = 'discarded'
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.equal(item.publish.listings[0].status, 'review')
  assert.equal(item.publish.posts[0].status, 'product')
  assert.match(item.publish.posts[0].error, /商品审核/)
  assert.equal(item.publish.posts[1].status, 'skipped')

  // 商品过审：排进 u1 的时间表（至少 25 分钟后、在 9-23 点里），还没提交
  productStatus = 'live'
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  let post = item.publish.posts[0]
  assert.equal(item.publish.listings[0].status, 'live')
  assert.equal(post.status, 'scheduled')
  const at = Date.parse(post.scheduleAt)
  assert.ok(at >= fakeNow + 25 * 60_000, 'scheduled with lead time')
  assert.equal(tasks.get(post.taskId).productId, 'tp1')
  assert.equal(submitted.length, 0)
  const plan = await productLaunchService.publishPlan()
  assert.equal(plan.accounts.find((entry: any) => entry.uid === 'u1').days[0], 1)

  // 全部暂停：到点也不提交，时间过了恢复后重排
  await productLaunchService.setPublishPaused({ paused: true })
  fakeNow = at - 10 * 60_000
  await productLaunchService.publishRound()
  assert.equal(submitted.length, 0)
  fakeNow = at + 60_000
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.match(item.publish.posts[0].error, /暂停/)
  await productLaunchService.setPublishPaused({ paused: false })
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  post = item.publish.posts[0]
  assert.equal(post.status, 'scheduled')
  assert.ok(Date.parse(post.scheduleAt) > fakeNow, 'rescheduled after pause')

  // 提交失败两次 → 这个号自动暂停
  submitResult = 'failed'
  fakeNow = Date.parse(post.scheduleAt) - 10 * 60_000
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.equal(item.publish.posts[0].status, 'failed')
  assert.equal(accounts[0].paused, undefined)
  assert.equal(item.stages.publish.status, 'done')
  await productLaunchService.retry({ jobId: job.id, itemId: item.id, stage: 'publish' })
  await productLaunchService.idle()
  tasks.clear()
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  // 重跑发布：商品沿用之前的（不重复上架），失败的那条重新排
  assert.equal(drafts.size, 1)
  post = item.publish.posts[0]
  assert.equal(post.status, 'scheduled')
  fakeNow = Date.parse(post.scheduleAt) - 10 * 60_000
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(job.id))!.items[0]
  assert.match(item.publish.posts[0].error, /已经暂停/)
  assert.equal(accounts[0].paused, true)

  // 标题详情出错后跳过：照样建草稿（标题空着，等人补），长图不能打勾；补写以后填进同一个草稿
  setProductLaunchTestDependencies({
    ...base,
    chat: async (input: any) => {
      if (copyBroken) throw new Error('fetch failed')
      copyImages.push(...input.images)
      return { content: JSON.stringify({ titles: ['Lắc tay nữ mặt dâu tây và hoa cúc xinh xắn'], description: '• Dây mảnh, dễ phối đồ hằng ngày', detail }) }
    },
    listing: { createOrUpdate: async (payload: any) => ({ ...payload, id: 'listing-3' }), generate: async () => ({ generationStatus: 'done', listingImages: pool.map((filePath) => ({ filePath })) }) },
  })
  let copyBroken = true
  const copyImages: any[] = []
  productStatus = 'live'
  const before = drafts.size
  const skipped = await productLaunchService.create({ markets: ['VN'], options: { videos: false }, publishMode: 'afterReview', targets: { VN: { shopKey: 'shop-vn', shopName: 'LUMÉE JEWELRY', accounts: [] } }, items: [{ source: 'upload', imagePath: pool[0], name: 'C-31' }] })
  await productLaunchService.idle()
  item = (await productLaunchService.get(skipped.id))!.items[0]
  assert.equal(item.stages.copy.status, 'failed')
  await productLaunchService.skip({ jobId: skipped.id, itemId: item.id, stage: 'copy' })
  await productLaunchService.idle()
  await productLaunchService.publishRound()
  current = (await productLaunchService.get(skipped.id))!
  item = current.items[0]
  assert.equal(item.stages.detail.status, 'skipped')
  assert.equal(drafts.size, before + 1)
  const blank = [...drafts.values()].at(-1)
  assert.equal(blank.title, '')
  assert.equal(blank.sourceTitle, 'C-31')
  assert.equal(item.publish.listings[0].status, 'missing')
  assert.match(item.publish.listings[0].error, /缺标题/)
  assert.notEqual(current.status, 'done')
  assert.equal(blank.publishes.length, 0)
  copyBroken = false
  await productLaunchService.retry({ jobId: skipped.id, itemId: item.id, stage: 'copy' })
  await productLaunchService.idle()
  await productLaunchService.publishRound()
  await productLaunchService.publishRound()
  item = (await productLaunchService.get(skipped.id))!.items[0]
  assert.equal(drafts.size, before + 1)
  assert.match(blank.title, /dâu tây/)
  assert.equal(item.stages.detail.status, 'done')
  assert.ok(blank.descriptionImages.length >= 2, 'long image slices added to the same draft')
  // 发给 AI 的图先缩小，不发原图
  for (const image of copyImages) {
    const meta = await (await import('sharp')).default(Buffer.from(image.base64, 'base64')).metadata()
    assert.ok(Math.max(meta.width!, meta.height!) <= 1024)
  }

  // 提交被平台退回后重跑：用原来那份草稿，不另建
  const good = blank.publishes
  blank.publishes = []
  await productLaunchService.retry({ jobId: skipped.id, itemId: item.id, stage: 'publish' })
  await productLaunchService.idle()
  assert.equal(drafts.size, before + 1)
  const plan2 = planLaunchPublish(current, { ...item, publish: { listings: [{ ...item.publish.listings[0], status: 'failed', error: '比例不正确' }], posts: [] } })
  assert.equal(plan2.listings[0].draftId, blank.id)
  assert.equal(plan2.listings[0].status, 'creating')
  assert.equal(plan2.listings[0].error, undefined)
  blank.publishes = good
  await productLaunchService.remove(skipped.id)

  // 店铺没上成：不能写「已完成」；以前存成完成的旧记录打开后也改回出错
  const brokenItem = { ...item, publish: { listings: [{ market: 'VN', shopKey: 's', shopName: 's', status: 'failed', error: '没上成', at: 1 }], posts: [] }, stages: { ...item.stages, publish: { status: 'done', updatedAt: 1 } } }
  const old = normalizeLaunchJob({ ...current, items: [brokenItem] } as any)
  assert.equal(old.items[0].stages.publish.status, 'failed')
  assert.equal(old.items[0].stages.publish.error, '没上成')
  assert.equal(normalizeLaunchJob({ ...current, items: [{ ...brokenItem, publish: item.publish }] } as any).items[0].stages.publish.status, 'done')

  // 恢复账号后能接着发，成功一次清零
  submitResult = 'published'
  resetLaunchPublishTestState()
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error)
  process.exit(1)
})
