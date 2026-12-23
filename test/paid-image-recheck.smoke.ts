import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'

/** 平台收下以后断网、5xx、下载失败：接着查同一个任务，不重新买；fetch 全是假的 */
async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-paid-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  await mkdir(getAppPaths().dbDir, { recursive: true })
  const realTimeout = globalThis.setTimeout
  try {
    const paste = await import('../src/main/modules/live-photo/pasteReplace')
    const { createGrsImageTask, waitGrsResult } = await import('../src/main/modules/clone/grsai')
    const { queryCatalogVideoTask } = await import('../src/main/modules/clone/catalogVideo')
    const { VIDEO_MODEL_CATALOG } = await import('../src/shared/videoModels') as any
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#a87' } }).png().toBuffer()
    const credentials = { grsaiApiKey: 'fake', grsaiHost: 'http://fake.test', livePhotoReplaceImageModel: 'gpt-image-2.6' } as any
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
    const down = () => { throw new TypeError('fetch failed') }
    const done = () => json({ data: { status: 'succeeded', results: [{ url: 'http://cdn.test/a.png' }] } })
    // 每种情况一张不同的图，不然会接着查上一种情况留下的任务
    let what = 'first'
    let submits = 0
    let asked = 0
    let downloads = 0
    let answers: Array<() => Response> = []
    let files: Array<() => Response> = []
    globalThis.fetch = (async (url: any) => {
      const at = String(url)
      if (at.includes('/generate') || at.includes('/completions')) { submits += 1; return json({ data: { id: `${/first|timeout/.test(what) ? 't' : what}${submits}` } }) }
      if (at.includes('cdn.test')) return (files[downloads++] ?? (() => new Response(new Uint8Array(png))))()
      return (answers[Math.min(asked++, answers.length - 1)] ?? down)()
    }) as any
    const reset = (next: Array<() => Response>, nextFiles: Array<() => Response> = []) => { submits = asked = downloads = 0; answers = next; files = nextFiles }
    paste.setGrsTimingForTest({ timeoutMs: 400, pollMs: 5, downloadWaitsMs: [1, 1, 1] })
    const out = path.join(root, 'x.png')
    const draw = () => paste.generateWithGrs({ credentials, prompt: what, imagePaths: [], aspectRatio: '9:16', outputPath: out, uploadKeyPrefix: 't', platformOnly: true })
    const failure = async (run: () => Promise<unknown>) => await run().then(() => { throw new Error('应该失败') }, (error) => error)

    // 断网、5xx、不是 JSON、下载断两次：都接着来，只提交一次
    reset([down, () => json({}, 502), () => new Response('<html>'), done], [down, () => new Response('', { status: 503 })])
    await draw(); assert.deepEqual([submits, asked, downloads, existsSync(out)], [1, 4, 3, true])
    await rm(out)
    // 一直查不到：超时，带着任务号
    what = 'timeout'; reset([down]); let error = await failure(draw)
    assert.deepEqual([submits, error.maybePaid, error.taskId], [1, true, 't1']); assert.match(error.message, /超时/)
    // 图好了但一直下不来
    what = 'download'; reset([done], [down, down, down, down]); error = await failure(draw)
    assert.deepEqual([submits, downloads, error.maybePaid, error.taskId], [1, 4, true, 'download1']); assert.match(error.message, /出图下载失败/)
    // 平台明说没做成（含 HTTP 400 带状态）：能重做
    for (const status of ['failed', 'violation']) { what = status; reset([() => json({ status, error: 'x' }, 400)]); error = await failure(draw); assert.notEqual(error.maybePaid, true) }

    // 再出同一张：先接着查上次的任务，拿到就用；要求变了才是新的一张
    what = 'timeout'; reset([done]); await draw(); assert.deepEqual([submits, asked, existsSync(out)], [0, 1, true])
    reset([done]); await draw(); assert.equal(submits, 1, '拿到过的不再当成没拿到')
    what = 'download'; reset([down]); error = await failure(draw); assert.deepEqual([submits, error.taskId], [0, 'download1'], '还在做就接着等，不重新买')
    // 任务号在硬盘上，关了软件也在
    const { imageRequestKey, takeOpenTask, releaseTask } = await import('../src/main/modules/clone/paidResume')
    const kept = (await readdir(path.join(getAppPaths().dataDir, 'paid-images'))).length
    assert.equal(kept, 1)
    const mine = await imageRequestKey(['grs', 'download', '9:16'])
    const first = await takeOpenTask(mine); assert.equal(first?.taskId, 'download1'); assert.equal(await takeOpenTask(mine), null, '同时出两张一样的：不抢同一个任务'); releaseTask('download1')
    // 平台说没做成、已经没有了：才重新买
    reset([() => json({ status: 'failed', error: 'x' }, 400), done]); await draw(); assert.equal(submits, 1)
    what = 'gone'; reset([down]); await failure(draw); reset([() => json({ msg: 'task not found' }, 400), done]); await draw(); assert.equal(submits, 1)
    assert.deepEqual(await readdir(path.join(getAppPaths().dataDir, 'paid-images')), [])

    // 旧任务不能把人卡死。地址失效（403/404/410）：这次不自动重买，下次再点就重新出，不再抱着旧任务
    const aged = async (days: number) => {
      const dir = path.join(getAppPaths().dataDir, 'paid-images')
      for (const name of await readdir(dir)) { const file = path.join(dir, name); await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), at: Date.now() - days * 86_400_000 })) }
    }
    for (const status of [403, 404, 410]) {
      what = `dead${status}`; const dead = () => new Response('', { status })
      reset([done], [dead, dead, dead, dead]); error = await failure(draw)
      assert.deepEqual([submits, error.maybePaid, error.taskId], [1, true, undefined], '不自动重买'); assert.match(error.message, /地址已经失效/)
      reset([done]); await draw(); assert.equal(submits, 1, '再点一次就重新出')
    }
    // 上次没下完、这次发现地址已经失效：当场重新出
    what = 'late-dead'; reset([done], [down, down, down, down]); await failure(draw)
    { const dead = () => new Response('', { status: 404 }); reset([done], [dead, dead, dead, dead]); await draw(); assert.equal(submits, 1) }
    // 平台一直回「还在做」：一天内接着等，过了一天重新出
    const working = () => json({ data: { status: 'running' } })
    what = 'stuck'; reset([working]); await failure(draw); reset([working]); await failure(draw); assert.equal(submits, 0)
    await aged(2); reset([done]); await draw(); assert.equal(submits, 1)
    // 密钥不对：马上说，不空等，任务留着；密钥改好了接着用那张
    const locked = () => json({ code: -1, msg: 'apikey error' }, 401)
    what = 'key'; reset([locked]); error = await failure(draw); assert.deepEqual([submits, asked, error.maybePaid], [1, 1, true]); assert.match(error.message, /密钥不对/)
    reset([locked]); error = await failure(draw); assert.deepEqual([submits, asked], [0, 1]); assert.match(error.message, /密钥不对/)
    reset([done]); await draw(); assert.equal(submits, 0, '任务没丢')
    assert.deepEqual(await readdir(path.join(getAppPaths().dataDir, 'paid-images')), [])

    // 分镜出图那条路也一样
    {
      const { generateGptShotFrameImage } = await import('../src/main/modules/clone/gptImage')
      const frame = () => generateGptShotFrameImage({ credentials: { ...credentials, imageProviderPrimary: 'grsai' }, prompt: what, outDir: root, filePrefix: 'f', imagePaths: [] } as any)
      const dead = () => new Response('', { status: 404 })
      what = 'frame'; reset([done], [dead]); error = await failure(frame); assert.deepEqual([submits, error.taskId], [1, undefined]); assert.match(error.message, /地址已经失效/)
      reset([done]); await frame(); assert.equal(submits, 1)
      what = 'frame-key'; reset([locked]); error = await failure(frame); assert.equal(submits, 1); assert.match(error.message, /密钥不对/); assert.doesNotMatch(error.message, /remote_pending/)
      reset([locked]); error = await failure(frame); assert.deepEqual([submits, asked], [0, 1]); assert.match(error.message, /密钥不对/)
      reset([done]); await frame(); assert.equal(submits, 0)
    }

    // 回查：还在做 / 没做成 / 没有了 / 好了；不提交
    const recheck = (taskId: string) => paste.recheckGrsImage({ credentials, taskId, outputPath: out, uploadKeyPrefix: 't' })
    reset([down]); assert.equal((await recheck('r1')).status, 'running')
    reset([() => json({ data: { status: 'running' } })]); assert.equal((await recheck('r1')).status, 'running')
    reset([() => json({ data: { status: 'failed', error: 'x' } })]); assert.equal((await recheck('r1')).status, 'failed')
    reset([() => json({ msg: 'task not found' }, 400)]); assert.equal((await recheck('r1')).status, 'missing')
    reset([done]); assert.equal((await recheck('r1')).status, 'done'); await recheck('r1'); assert.deepEqual([submits, existsSync(out)], [0, true])
    reset([done], [down, down, down, down]); error = await failure(() => recheck('r2')); assert.deepEqual([error.maybePaid, error.taskId], [true, 'r2'])
    { const dead = () => new Response('', { status: 410 }); reset([done], [dead, dead, dead, dead]); const gone = await recheck('r3'); assert.deepEqual([gone.status, gone.paid], ['missing', true], '地址失效不算退点') }
    reset([down]); assert.equal((await recheck('r1')).offline, true)
    reset([locked]); assert.match((await failure(() => recheck('r1'))).message, /密钥不对/)
    // 同一个任务只记一笔（t1 前面用过几次，r1 查了两次）
    await new Promise((resolve) => realTimeout(resolve, 200))
    const dir = path.join(getAppPaths().dataDir, 'diagnostics')
    const lines = (await Promise.all((await readdir(dir)).filter((name) => name.startsWith('chat-spend')).map((name) => readFile(path.join(dir, name), 'utf8')))).join('').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    assert.equal(new Set(lines.map((line) => line.taskId)).size, lines.length)
    for (const id of ['r1', 'r2', 't1', 'download1']) assert.ok(lines.some((line) => line.taskId === id), id)

    // clone 那条老接口：查进度断网接着查；提交断线说不准的不重发
    globalThis.setTimeout = ((run: any, ms: number, ...rest: any[]) => realTimeout(run, ms >= 20_000 ? ms : Math.min(ms, 2), ...rest)) as any
    reset([down, down, down, down, () => json({}, 503), done]); assert.equal((await waitGrsResult(credentials, 'w1')).outputUrl, 'http://cdn.test/a.png')
    reset([() => json({ status: 'failed', error: 'x' })]); assert.notEqual((await failure(() => waitGrsResult(credentials, 'w2'))).maybePaid, true)
    reset([down]); error = await failure(() => waitGrsResult(credentials, 'w3', 30)); assert.deepEqual([error.maybePaid, error.taskId], [true, 'w3'])
    let posts = 0
    const lost = (code?: string | null) => { posts = 0; globalThis.fetch = (async () => { posts += 1; throw Object.assign(new TypeError('fetch failed'), code ? { cause: { code } } : {}) }) as any }
    lost('ECONNRESET'); error = await failure(() => createGrsImageTask({ credentials, prompt: 'x', urls: [] })); assert.deepEqual([posts, error.maybePaid], [1, true])
    lost('ECONNREFUSED'); error = await failure(() => createGrsImageTask({ credentials, prompt: 'x', urls: [] })); assert.deepEqual([posts, error.maybePaid], [3, undefined], '连都没连上的可以重发')
    // 每个花钱的提交口都一样：断在半路、超时、网关没回音的只交一次并标上；没连上的能重发、不标；平台明说不行的不标
    const { generateImage } = await import('../src/main/modules/clone/unifiedImage')
    const { createVideoTask, generateVideo } = await import('../src/main/modules/clone/unifiedVideo')
    const { submitCatalogVideoTask } = await import('../src/main/modules/clone/catalogVideo')
    const { postAtlasJson } = await import('../src/main/modules/clone/atlasRetry')
    const hub = { enabled: true, baseUrl: 'http://hub.test', apiKey: 'fake', imageProvider: 'openai', imageEndpointStyle: 'openai_images', imageModel: 'm', imageEditModel: 'm', videoProvider: 'gaorui', videoEndpointStyle: 'openai_video', imageToVideoModel: 'veo_3_1-fl', referenceVideoModel: 'veo_3_1-fl' }
    const hubs = { ...credentials, imageProviderPrimary: 'apifox_hub', videoProviderPrimary: 'apifox_hub', apifoxHubProfile: 'gaorui', imageApifoxHubProfile: 'gaorui', videoApifoxHubProfile: 'gaorui', gaoruiHub: hub, apifoxHub: hub } as any
    const catalog = (VIDEO_MODEL_CATALOG as any[]).find((item) => item.platform === 'grsai')
    const videoInput = { credentials: hubs, capability: 'video_image_to_video' as const, prompt: 'x', image: 'http://cdn.test/a.png' }
    const doors: Array<[string, number, () => Promise<unknown>]> = [
      ['图片编辑', 3, () => generateImage({ credentials: hubs, prompt: 'x', outDir: root, filePrefix: 'p', capability: 'image_edit', imagePaths: [out] })],
      ['出图', 1, () => generateImage({ credentials: hubs, prompt: 'x', outDir: root, filePrefix: 'p', capability: 'image_generate' })],
      ['Kling', 4, () => postAtlasJson('http://atlas.test/x', 'fake', {}, 'Kling')],
      ['贴图', 1, () => { what = `door-${Math.random()}`; return draw() }],
      ['视频一', 1, () => createVideoTask(videoInput)],
      ['视频二', 1, () => generateVideo({ ...videoInput, outDir: root })],
      ['清单视频', 1, () => submitCatalogVideoTask({ credentials, spec: catalog, params: { prompt: 'x', firstFrameUrl: 'http://cdn.test/a.png' } as any })],
    ]
    const answer = (status: number, body: string) => { posts = 0; globalThis.fetch = (async () => { posts += 1; return new Response(body, { status }) }) as any }
    for (const [name, tries, submit] of doors) {
      lost('ECONNRESET'); error = await failure(submit); assert.deepEqual([name, posts, error.maybePaid], [name, 1, true])
      posts = 0; globalThis.fetch = (async () => { posts += 1; throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') }) as any
      error = await failure(submit); assert.deepEqual([name, posts, error.maybePaid], [name, 1, true], '超时')
      answer(504, 'gateway'); error = await failure(submit); assert.deepEqual([name, posts, error.maybePaid], [name, 1, true], '504')
      lost('ECONNREFUSED'); error = await failure(submit); assert.deepEqual([name, posts, Boolean(error.maybePaid)], [name, tries, false], '没连上')
      answer(400, '{"error":{"message":"bad"}}'); error = await failure(submit); assert.deepEqual([name, posts, Boolean(error.maybePaid)], [name, 1, false], '400')
    }
    // 视频查进度断网：还在做，不是失败
    lost(); const model = (VIDEO_MODEL_CATALOG as any[]).find((item) => item.platform === 'grsai')
    assert.equal((await queryCatalogVideoTask({ credentials, modelId: model.id, taskId: 'v1' })).status, 'running')
    console.log('paid-image-recheck smoke ok')
  } finally {
    globalThis.setTimeout = realTimeout
    await rm(root, { recursive: true, force: true }).catch(() => undefined)
  }
}
main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
