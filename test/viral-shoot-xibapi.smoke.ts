/** 爆款拍法用小扳手出图：选模型、两种返回、退回 GRS、超时算一次、花费不多记不少记。fetch 全是假的，不联网不花钱 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'viral-xibapi-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  await mkdir(getAppPaths().dbDir, { recursive: true })
  const { drawViralImage } = await import('../src/main/modules/viral-shoot/drawImage')
  const { setXibapiTimingForTest } = await import('../src/main/modules/clone/xibapiImage')
  const { setGrsTimingForTest } = await import('../src/main/modules/live-photo/pasteReplace')
  const { setOwnAiRoute } = await import('../src/main/modules/clone/ownAiRoute')
  const { viralEngine } = await import('../src/main/modules/viral-shoot/engine')
  const { DEFAULT_VIRAL_IMAGE_MODELS, VIRAL_HARD_CASES, cleanViralImageModels, pickViralImageModel } = await import('../src/shared/viralImageModels')
  const { normalizeCredentials } = await import('../src/main/modules/clone/credentials')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const [CHEAP, EXACT] = ['gpt-image-2.6', 'gemini-nano-banana-3']

  // ---- 设置：没有、缺字段、不认识都用默认值；全部取消勾选算数
  for (const raw of [undefined, null, 'x', {}, [], { normalModel: 'nope', hardModel: 3, hardCases: ['nope'], fallbackToGrs: 'no' }]) assert.deepEqual(cleanViralImageModels(raw), DEFAULT_VIRAL_IMAGE_MODELS)
  assert.deepEqual(cleanViralImageModels({ normalModel: EXACT, hardCases: ['ringWorn', 'x', 'tray', 'tray'], fallbackToGrs: false }), { normalModel: EXACT, hardModel: EXACT, hardCases: ['tray', 'ringWorn'], fallbackToGrs: false })
  assert.deepEqual(cleanViralImageModels({ hardCases: [] }).hardCases, [])
  assert.equal(normalizeCredentials({}).viralImageModels, undefined)
  assert.deepEqual(normalizeCredentials({ viralImageModels: { hardCases: ['tray'], normalModel: 'nope' } }).viralImageModels, { ...DEFAULT_VIRAL_IMAGE_MODELS, hardCases: ['tray'] })
  // 每个勾只管自己那一种
  const cases = { bracelet: ['anklet', 'worn'], necklace: ['necklace', 'hold'], tray: ['earring', 'tray'], redraw: ['earring', 'hold', true], earringWorn: ['earring', 'touch'], ringWorn: ['ring', 'worn'] } as const
  for (const on of VIRAL_HARD_CASES) for (const at of VIRAL_HARD_CASES) {
    const [kind, action, redraw] = cases[at] as readonly [any, any, any?]
    assert.equal(pickViralImageModel({ hardCases: [on] }, { kind, action, redraw }), on === at ? EXACT : CHEAP, `${on} ${at}`)
  }

  // ---- 选模型：默认
  const xibapiImageModel = (input: Parameters<typeof pickViralImageModel>[1]) => pickViralImageModel(undefined, input)
  for (const kind of ['earring', 'ring'] as const) for (const action of ['worn', 'touch', 'puton', 'hold', 'pair', 'rest'] as const) assert.equal(xibapiImageModel({ kind, action }), CHEAP)
  for (const kind of ['earring', 'ring', 'phone_strap'] as const) assert.equal(xibapiImageModel({ kind, action: 'tray' }), EXACT)
  for (const kind of ['bracelet', 'necklace', 'anklet'] as const) assert.equal(xibapiImageModel({ kind, action: 'worn' }), EXACT)
  assert.equal(xibapiImageModel({ action: 'worn', redraw: true }), EXACT, '上次没合格换最准的')
  assert.equal(xibapiImageModel({ kind: 'bracelet', action: 'worn', redraw: true, touchUp: true }), CHEAP, '小修不换模型')

  // ---- 假平台
  const png = await sharp({ create: { width: 90, height: 160, channels: 3, background: '#a87' } }).png().toBuffer()
  const photo = path.join(root, 'photo.png')
  await sharp({ create: { width: 3000, height: 300, channels: 3, background: '#458' } }).png().toFile(photo)
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
  const hub = { apiKey: 'sk-secret', baseUrl: 'http://hub.test/v1' }
  const both = { grsaiApiKey: 'g', grsaiHost: 'http://grs.test', livePhotoReplaceImageModel: CHEAP, xibapiHub: hub } as any
  type Sent = { at: string; body: any; auth: string }
  let hubSent: Sent[] = []
  let grsSent = 0
  let downloads = 0
  const image = () => json({ data: [{ b64_json: png.toString('base64') }] })
  let hubAnswer: () => Response | Promise<Response> = image
  let grsAnswer: () => Response = () => json({ data: { id: `g${grsSent}-${no}`, status: 'succeeded', results: [{ url: 'http://cdn.test/g.png' }] } })
  let file: () => Response = () => new Response(new Uint8Array(png))
  globalThis.fetch = (async (url: any, init: any) => {
    const at = String(url)
    if (at.startsWith('http://hub.test')) {
      hubSent.push({ at, body: init.body, auth: init.headers.Authorization })
      return await hubAnswer()
    }
    if (at.startsWith('http://grs.test/v1/api/generate')) { grsSent += 1; return grsAnswer() }
    if (at.startsWith('http://grs.test')) throw new TypeError('fetch failed')
    if (at.startsWith('http://cdn.test')) { downloads += 1; return file() }
    throw new Error(`不该连这里 ${at}`)
  }) as any
  setGrsTimingForTest({ timeoutMs: 40, pollMs: 5, downloadWaitsMs: [1, 1, 1] })
  const out = path.join(root, 'out.png')
  let no = 0
  const reset = async (next: typeof hubAnswer) => { hubSent = []; grsSent = downloads = 0; hubAnswer = next; setXibapiTimingForTest({}); await rm(out, { force: true }) }
  // GRS 那边不带参考图，免得要传七牛；提示词每次不同，不会接着查上一张
  const draw = (xibapiModel?: string, more: object = {}) => drawViralImage({ credentials: both, prompt: `p${no += 1}`, imagePaths: [], aspectRatio: '9:16', outputPath: out, uploadKeyPrefix: 'grsai-input/viral-shoot', xibapiModel, ...more })
  const failure = async (run: () => Promise<unknown>) => await run().then(() => { throw new Error('应该失败') }, (error) => error)
  const spent = async () => {
    await new Promise((done) => setTimeout(done, 80))
    const dir = path.join(getAppPaths().dataDir, 'diagnostics')
    const names = await readdir(dir).catch(() => [] as string[])
    return (await Promise.all(names.map((name) => readFile(path.join(dir, name), 'utf8')))).join('').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  }

  // ---- GPT：直接传文件，尺寸跟着比例走；返回 b64_json 或 url
  for (const [ratio, size] of [['9:16', '1024x1792'], ['1:1', '1024x1024']] as const) {
    await reset(image)
    assert.deepEqual(await draw(CHEAP, { imagePaths: [photo, photo], aspectRatio: ratio }), { model: CHEAP })
    const [{ at, body, auth }] = hubSent as [Sent]
    assert.deepEqual([at, auth, body.get('model'), body.get('size'), body.get('n'), body.getAll('image').length], ['http://hub.test/v1/images/edits', 'Bearer sk-secret', CHEAP, size, '1', 2])
    const ref = await sharp(Buffer.from(await body.getAll('image')[0].arrayBuffer())).metadata()
    assert.deepEqual([ref.format, ref.width], ['jpeg', 2048])
    assert.equal((await sharp(out).metadata()).format, 'png')
  }
  await reset(() => json({ data: [{ url: 'http://cdn.test/a.png' }] }))
  await draw(CHEAP); assert.deepEqual([existsSync(out), downloads, grsSent], [true, 1, 0])

  // ---- Nano Banana：走对话接口；图在内容里，地址、data 都认
  const inline = `data:image/png;base64,${png.toString('base64')}`
  for (const message of [{ content: '![image](http://cdn.test/b.png)' }, { content: `![image](${inline})` }, { content: '', images: [{ type: 'image_url', image_url: { url: inline } }] }]) {
    await reset(() => json({ choices: [{ message }] }))
    assert.deepEqual(await draw(EXACT, { imagePaths: [photo], aspectRatio: '1:1' }), { model: EXACT })
    const body = JSON.parse(hubSent[0]!.body)
    assert.deepEqual([hubSent[0]!.at, body.model, body.aspect_ratio, body.messages[0].content.length], ['http://hub.test/v1/chat/completions', EXACT, '1:1', 2])
    assert.ok(existsSync(out))
  }
  let rows = await spent()
  assert.deepEqual([rows.length, rows.every((row) => row.platform === 'xibapi')], [6, true], '出成一张记一笔')
  assert.deepEqual([...new Set(rows.map((row) => `${row.model} ${row.yuan}`))].sort(), [`${EXACT} 0.12`, `${CHEAP} 0.02`])

  // ---- 没扣费的当场退回 GRS：没配、没连上、平台明说不行、200 里带错误、比例不支持
  await reset(image); await draw(CHEAP, { credentials: { ...both, xibapiHub: undefined } }); assert.deepEqual([hubSent.length, grsSent], [0, 1])
  await reset(image); await draw(undefined); assert.deepEqual([hubSent.length, grsSent], [0, 1])
  await reset(image); await draw(CHEAP, { aspectRatio: '4:5' }); assert.deepEqual([hubSent.length, grsSent], [0, 1])
  const offline = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED', syscall: 'connect' } }) }
  for (const refuse of [offline, () => json({ error: { message: 'No available channel' } }, 503), () => json({ error: { message: '维护中' } }, 500), () => json({ error: 'bad key' }, 401), () => json({ error: { message: 'model not found' } }, 200)]) {
    await reset(refuse)
    assert.deepEqual([(await draw(CHEAP)).model, hubSent.length, grsSent, existsSync(out)], [CHEAP, 1, 1, true])
  }
  rows = await spent()
  assert.deepEqual([rows.length, rows.filter((row) => row.platform === 'grsai').length], [14, 8], '小扳手没画成的不记，GRS 的照记')

  // ---- 两边都不行才算失败，按 GRS 的结果说；没有 GRS 就说小扳手的，不带出密钥
  const [okGrs, busy] = [grsAnswer, () => json({ error: { message: 'key sk-secret 维护中' } }, 503)]
  await reset(busy); grsAnswer = () => json({ error: 'no' }, 400)
  let error = await failure(() => draw(CHEAP))
  assert.deepEqual([hubSent.length, grsSent, error.maybePaid], [1, 1, undefined]); assert.match(error.message, /HTTP 400/)
  await reset(busy); error = await failure(() => draw(CHEAP, { credentials: { ...both, grsaiApiKey: '' } }))
  assert.match(error.message, /小扳手.*503.*维护中/); assert.doesNotMatch(error.message, /sk-secret/); assert.equal(error.maybePaid, undefined)
  grsAnswer = okGrs

  // ---- 设置里关了退回 GRS：没画成就是没画成，没配也不偷偷用 GRS
  const only = { ...both, viralImageModels: { fallbackToGrs: false } }
  await reset(busy); error = await failure(() => draw(CHEAP, { credentials: only })); assert.deepEqual([hubSent.length, grsSent], [1, 0]); assert.match(error.message, /503/)
  await reset(image); error = await failure(() => draw(CHEAP, { credentials: { ...only, xibapiHub: undefined } })); assert.deepEqual([hubSent.length, grsSent], [0, 0]); assert.match(error.message, /没有配置/)
  await reset(() => new Response('', { status: 524 })); await failure(() => draw(CHEAP, { credentials: only })); hubAnswer = image
  await draw(CHEAP, { credentials: only }); assert.deepEqual([hubSent.length, grsSent], [2, 0], '没别的平台可用，不歇')

  // ---- 可能扣过钱：不当场换平台，不带任务号；这个模型歇一会儿，下一张先走 GRS，别的模型不受影响
  const hang = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError') }
  for (const lost of [() => new Response('<!DOCTYPE html>', { status: 524 }), hang]) {
    await reset(lost)
    error = await failure(() => draw(EXACT))
    assert.deepEqual([error.maybePaid, error.taskId, hubSent.length, grsSent], [true, undefined, 1, 0])
    assert.match(error.message, /524|超时/)
    await draw(EXACT); assert.deepEqual([hubSent.length, grsSent], [1, 1])
    hubAnswer = image; await draw(CHEAP); assert.deepEqual([hubSent.length, grsSent], [2, 1])
  }
  // 200 却没有图：说不准扣没扣，也不当场再买
  await reset(() => json({ choices: [{ message: { content: 'sorry' } }] }))
  error = await failure(() => draw(EXACT)); assert.deepEqual([error.maybePaid, grsSent], [true, 0])
  // 图好了下不来：钱花了，记一笔，不换平台
  let before = (await spent()).length
  await reset(() => json({ data: [{ url: 'http://cdn.test/a.png' }] })); file = () => new Response('', { status: 503 })
  error = await failure(() => draw(CHEAP)); assert.deepEqual([error.maybePaid, error.taskId, downloads, grsSent], [true, undefined, 4, 0])
  assert.equal((await spent()).length, before + 1)
  file = () => new Response(new Uint8Array(png))

  // ---- 同一张还在 GRS 上：接着等那张，不去小扳手再买
  await reset(busy); grsAnswer = () => json({ data: { id: 'slow1', status: 'running' } })
  error = await failure(() => draw(CHEAP, { prompt: 'same' })); assert.deepEqual([error.maybePaid, error.taskId], [true, 'slow1'])
  await reset(image); error = await failure(() => draw(CHEAP, { prompt: 'same' }))
  assert.deepEqual([hubSent.length, grsSent, error.taskId], [0, 0, 'slow1'])
  grsAnswer = okGrs

  // ---- 自己的账号照旧最先用，只问一次
  let ownAsked = 0
  let own: Buffer | null = png
  setOwnAiRoute({ chat: async () => null, image: async () => (ownAsked += 1, own ? { source: 'chatgpt', model: 'own', data: own } : null) } as never)
  await reset(image); assert.deepEqual([await draw(CHEAP), hubSent.length], [{ model: 'own', own: true }, 0])
  own = null; ownAsked = 0
  await reset(busy); await draw(CHEAP); assert.deepEqual([ownAsked, hubSent.length, grsSent], [1, 1, 1])
  setOwnAiRoute(null)

  // ---- 预算：引擎里走一遍，占一次、没花成退一次、可能花了的不退
  cloneRepo.getCredentials = async () => ({ ...both, grsaiApiKey: '' }) as never
  const shot = { id: 's1', startSec: 0, endSec: 3, frameSec: 1, action: 'tray', setup: 1, framing: 'close', motion: '', closePct: 60, faceVisible: true }
  const make = async (retryReason?: string) => {
    let [taken, back] = [0, 0]
    const result: any = await viralEngine.makeImage({ shot: { ...shot, action: retryReason ? 'worn' : 'tray' }, card: { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: [], shots: [shot] }, kit: { images: [photo], design: 'a stud' }, referencePath: '', outPath: path.join(root, 'made.png'), kind: 'ring', retryReason, pay: { take: () => { taken += 1; return true }, back: () => { back += 1 } }, onTask: async () => assert.fail('没有任务号，不该报') } as never).catch((caught) => caught)
    return { images: result.images, paid: result.maybePaid, taskId: result.taskId, spent: taken - back }
  }
  const banana = () => json({ choices: [{ message: { content: inline } }] })
  // 看图的对话也走这个假平台，只数出图的
  const drawnBy = () => hubSent.filter((item) => item.at.endsWith('/edits') || /Output one/.test(String(item.body))).map((item) => (typeof item.body === 'string' ? JSON.parse(item.body).model : item.body.get('model')))
  await reset(banana); assert.deepEqual(await make(), { images: 1, paid: undefined, taskId: undefined, spent: 1 }); assert.deepEqual(drawnBy(), [EXACT])
  await reset(banana); assert.equal((await make('wrong stone')).images, 1); assert.deepEqual(drawnBy(), [EXACT])
  await reset(() => new Response('', { status: 524 })); assert.deepEqual(await make(), { images: 1, paid: true, taskId: undefined, spent: 1 })
  // 先落盘再交；整张画好马上报一声；上次画好的不再画
  {
    const order: string[] = []
    const input = { shot, card: { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: [], shots: [shot] }, kit: { images: [photo], design: 'a stud' }, referencePath: '', kind: 'ring', pay: { take: () => true, back: () => undefined, note: async () => void order.push('note') }, onDrawn: async () => void order.push(`drawn ${existsSync(path.join(root, 'first.png'))}`) }
    await reset(() => { if (/Output one/.test(String(hubSent.at(-1)!.body))) order.push('send'); return banana() })
    await viralEngine.makeImage({ ...input, outPath: path.join(root, 'first.png') } as never)
    assert.deepEqual(order, ['note', 'send', 'drawn true'])
    const again = await viralEngine.makeImage({ ...input, outPath: path.join(root, 'second.png'), drawn: path.join(root, 'first.png') } as never)
    assert.deepEqual([order.length, again.images, existsSync(path.join(root, 'second.png'))], [3, 0, true])
  }
  // 设置真的传到了出图那里
  cloneRepo.getCredentials = async () => ({ ...both, grsaiApiKey: '', viralImageModels: { hardCases: [] } }) as never
  await reset(image); await make('wrong stone'); assert.deepEqual(drawnBy(), [CHEAP])
  await reset(busy); assert.deepEqual(await make(), { images: 0, paid: undefined, taskId: undefined, spent: 0 })

  await rm(root, { recursive: true, force: true })
  console.log('viral-shoot-xibapi ok')
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
