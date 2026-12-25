/** 钱花在哪：出图、看图、对话各记一行；汇总、平摊、花费上限都从账本来。平台、任务都是假的，不联网。 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { normalizeDailyProduction } from '../src/shared/dailyProduction'
import { relayAllows } from '../src/shared/cloud/relay'

const DAY = 86_400_000

async function main() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-spend-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const realFetch = globalThis.fetch
  const dir = path.join(root, 'diagnostics')
  const lines = async () => (await Promise.all((await readdir(dir).catch(() => [] as string[])).map((name) => readFile(path.join(dir, name), 'utf8')))).join('').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  const until = async (count: number) => { for (let i = 0; i < 100 && (await lines()).length < count; i += 1) await new Promise((done) => setTimeout(done, 20)); const all = await lines(); assert.equal(all.length, count); return all }
  try {
    const { generateWithGrs } = await import('../src/main/modules/live-photo/pasteReplace')
    const { fetchChat } = await import('../src/main/modules/clone/ownChatFetch')
    const { setOwnAiRoute } = await import('../src/main/modules/clone/ownAiRoute')
    const { noteImageSpend } = await import('../src/main/modules/clone/spendLog')
    const { creditsToday, summarizeSpend } = await import('../src/main/modules/ai-manager/spend')
    const { productionHold, dailyProduction, setDailyProductionTestDependencies } = await import('../src/main/modules/ai-manager/dailyProduction')

    /* 还没有账本 */
    let sum = await summarizeSpend(Date.now(), [Date.now()])
    assert.equal(sum.since, undefined, '没有记录要看得出来，不能当成花了 0')
    assert.equal(sum.today.perClip, undefined)

    /* 真走一遍出图：成功记一笔，失败不记 */
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer()
    let status = 'succeeded'
    let jobs = 0
    globalThis.fetch = (async (url: any) => {
      if (String(url).endsWith('/v1/api/generate')) return Response.json({ id: `job${++jobs}`, status, results: status === 'succeeded' ? [{ url: 'https://img.test/a.png' }] : [] })
      if (String(url).endsWith('/v1/chat/completions')) return Response.json({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 10_000, completion_tokens: 1_000 } })
      return new Response(new Uint8Array(png))
    }) as typeof fetch
    const draw = (model: string) => generateWithGrs({ credentials: { grsaiApiKey: 'test', livePhotoReplaceImageModel: model } as any, prompt: 'p', imagePaths: [], aspectRatio: '1:1', outputPath: path.join(root, 'a.png'), uploadKeyPrefix: 'viral' })
    await draw('nano-banana-2.1')
    assert.equal((await until(1))[0].credits, 1200)
    status = 'failed'
    await assert.rejects(draw('nano-banana-2.1'))
    status = 'succeeded'
    await draw('some-new-model')
    assert.equal((await until(2)).filter((line) => line.credits === undefined).length, 1, '不知道价钱的不瞎填')

    /* 直接请求平台的对话也记；别的平台只记用量，不算进积分 */
    const body = (images: number) => JSON.stringify({ model: 'gemini-3.8-flash', messages: [{ role: 'system', content: 's' }, { role: 'user', content: [{ type: 'text', text: 'hi' }, ...Array.from({ length: images }, () => ({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }))] }] })
    const reply = await fetchChat('https://grsaiapi.com/v1/chat/completions', { headers: {}, body: body(2) })
    assert.equal((await reply.json()).choices[0].message.content, 'ok', '记账不能把返回读掉')
    await fetchChat('https://grsaiapi.com/v1/chat/completions', { headers: {}, body: body(0) })
    await fetchChat('https://other.test/v1/chat/completions', { headers: {}, body: body(0) })
    assert.deepEqual((await until(5)).find((line) => line.platform === 'other.test').input, 10_000)

    /* 自己的订阅：只记次数 */
    setOwnAiRoute({ chat: async () => ({ source: 'chatgpt' as any, model: 'own', content: 'ok' }), image: async () => null })
    await fetchChat('https://grsaiapi.com/v1/chat/completions', { headers: {}, body: body(1) })
    setOwnAiRoute(null)
    noteImageSpend('gpt-image-2', 'x', 'hub')
    await until(7)

    const now = Date.now()
    sum = await summarizeSpend(now + 1000, [now + 10, now + 20, now - DAY])
    assert.equal(sum.today.perClip, undefined, '不满 3 条不给平均')
    sum = await summarizeSpend(now + 1000, [now + 10, now + 20, now + 30, now - DAY])
    assert.deepEqual(sum.today.uses, { image: { count: 3, credits: 1200 }, vision: { count: 1, credits: 190 }, chat: { count: 1, credits: 190 } })
    assert.equal(sum.today.credits, 1580)
    assert.equal(sum.today.own, 1)
    assert.equal(sum.today.unpriced, 2)
    assert.equal(sum.today.clips, 3, '有记录以前做好的不拿来平摊')
    assert.equal(sum.today.perClip, 527)
    assert.equal(await creditsToday(now), 1580)

    /* 视频也记一笔，带上是哪条片、哪个商品；两条片同时做不串 */
    const { queryCatalogVideoTask, submitCatalogVideoTask } = await import('../src/main/modules/clone/catalogVideo')
    const { withSpendOwner } = await import('../src/main/modules/clone/spendLog')
    const { findVideoModelSpec } = await import('../src/shared/videoModels')
    const spec = findVideoModelSpec('xibapi:omni_flash')!
    const credentials = { xibapiHub: { apiKey: 'test', baseUrl: 'https://video.test' } } as any
    let videoReply: any = { id: 'v1', status: 'queued' }
    globalThis.fetch = (async () => { await new Promise((done) => setTimeout(done, 5)); return Response.json(videoReply) }) as typeof fetch
    const film = () => submitCatalogVideoTask({ credentials, spec, params: { prompt: 'p', firstFrameUrl: 'https://img.test/a.png', durationSec: 5 } })
    await Promise.all([withSpendOwner({ job: 'viral:a', product: 'p1' }, film), withSpendOwner({ job: 'viral:b' }, film)])
    const videos = async (count: number) => (await until(7 + count)).filter((line) => line.kind === 'video')
    let rows = await videos(2)
    assert.deepEqual(rows.map((line) => [line.job, line.product]).sort(), [['viral:a', 'p1'], ['viral:b', undefined]])
    assert.deepEqual([rows[0].platform, rows[0].model, rows[0].seconds, rows[0].taskId], ['xibapi', spec.model, 5, 'v1'])
    assert.ok(rows.every((line) => !('credits' in line)), '平台没说扣多少就不编')
    videoReply = { id: 'v2', status: 'queued', credits: 99999, usage: { credits_used: 12 } }
    await film()
    assert.equal((await videos(3)).find((line) => line.taskId === 'v2').credits, 12, '余额不能当成花费')
    videoReply = { id: 'v1', status: 'failed', error: 'x' }
    for (let i = 0; i < 2; i += 1) await queryCatalogVideoTask({ credentials, modelId: spec.id, taskId: 'v1' })
    videoReply = { id: 'v2', status: 'completed', url: 'https://v.test/a.mp4' }
    await queryCatalogVideoTask({ credentials, modelId: spec.id, taskId: 'v2' })
    rows = await videos(4)
    assert.deepEqual(rows.filter((line) => line.end).map((line) => [line.taskId, line.end]), [['v1', 'failed']], '没做成的补记一次，好把它扣掉')
    assert.equal(await creditsToday(now), 1580, '视频的积分不混进出图和对话')

    /* 小扳手出图按单价表的元折成积分，和 GRS 的不重复；超时、没给图的也估一笔，一个错误只记一次，明说没画成的不记 */
    const before = (await lines()).length
    const { withUsageCharge, setUsageMeter } = await import('../src/main/modules/clone/usageMeter')
    const hub = (model: string, error?: Error) => withUsageCharge({ capability: 'image', platform: 'xibapi', model }, async () => { if (error) throw error })
    noteImageSpend('gpt-image-2.6', 'viral', 'xibapi')
    noteImageSpend('gemini-nano-banana-3', 'viral', 'xibapi')
    await until(before + 2)
    assert.equal(await creditsToday(now), 1580 + 400 + 2400, '0.02 元 + 0.12 元')
    const timeout = Object.assign(new Error('小扳手出图超时'), { maybePaid: true })
    setUsageMeter({ hold: async () => 'h', settle: async () => undefined })
    await assert.rejects(withUsageCharge({ capability: 'image', platform: 'xibapi', model: 'gemini-nano-banana-3' }, () => hub('gemini-nano-banana-3', timeout)), /超时/)
    setUsageMeter(null)
    await assert.rejects(hub('gemini-nano-banana-3', new Error('HTTP 503 维护中')))
    await assert.rejects(withUsageCharge({ capability: 'image', platform: 'grsai', model: 'gpt-image-2.6' }, async () => { throw Object.assign(new Error('x'), { maybePaid: true, taskId: 't' }) }))
    noteImageSpend('gpt-image-2.6', 'viral', 'grsai', 'grs-1')
    assert.deepEqual((await until(before + 4)).filter((line) => line.unsure).map((line) => [line.platform, line.model]), [['xibapi', 'gemini-nano-banana-3']])
    assert.equal(await creditsToday(now), 1580 + 400 + 2400 + 2400 + 600)
    // 后来才知道倍率的，以前估的也跟着乘
    const { spendPrices } = await import('../src/main/modules/clone/spendPrices')
    await spendPrices.setRate('xibapi', 0.5)
    assert.equal(await creditsToday(now), 1580 + 2600 + 600)

    /* 近 7 天跨月、坏行跳过、老的行没有 kind */
    await rm(dir, { recursive: true })
    await mkdir(dir)
    const noon = new Date(2027, 0, 3, 12).getTime()
    const row = (at: number, more: object) => JSON.stringify({ at: new Date(at).toISOString(), model: 'm', ...more })
    await writeFile(path.join(dir, 'chat-spend-2026-12.jsonl'), [row(noon - 20 * DAY, { images: 0, credits: 7 }), '{坏', row(noon - 6 * DAY, { images: 3, credits: 10 }), row(noon - 7 * DAY, { images: 3, credits: 1000 })].join('\n'))
    await writeFile(path.join(dir, 'chat-spend-2027-01.jsonl'), `${row(noon, { images: 0, credits: 5 })}\n`)
    sum = await summarizeSpend(noon, [])
    assert.equal(sum.since, noon - 20 * DAY)
    assert.equal(sum.today.credits, 5)
    assert.equal(sum.week.credits, 15)
    assert.equal(sum.week.uses.vision.credits, 10)

    /* 花费上限 */
    assert.equal(normalizeDailyProduction({}).maxCredits, 0, '默认不限')
    assert.equal(normalizeDailyProduction({ maxCredits: -5 }).maxCredits, 0)
    let maxCredits = 0
    let spent: number | Error = 5000
    const context = () => ({ now: noon, settings: normalizeDailyProduction({ enabled: true, perDay: 10, parallel: 2, maxCredits }), managerOn: true, autoMode: true, contentOn: true, permitted: true, monthTasks: 0, monthCap: 900, minOrders: 3, adRows: [], margins: new Map(), publish: null })
    const hold = (value: number | null) => productionHold({ context: context(), works: [], startFailures: [], toReview: 0, freeBytes: null, spent: value })
    assert.equal(hold(999_999), undefined, '不限就不停')
    maxCredits = 5000
    assert.equal(hold(4999), undefined)
    assert.match(hold(5000)!.reason, /到花费上限，明天接着做/)
    assert.equal(hold(5000)!.resumeAt, new Date(2027, 0, 4).getTime())
    assert.equal(hold(null)!.kind, 'spend', '数不清就先停')

    const works: any[] = []
    setDailyProductionTestDependencies({
      works: async () => ({ works: structuredClone(works), inFlight: works.length }), stock: async () => new Map(), results: async () => [], toReview: async () => 0, freeBytes: async () => 1e12,
      products: async () => ['1', '2', '3'].map((id) => ({ id, name: id, kind: 'earring' as const, hasImage: true, tiktokIds: [] })),
      references: async () => [1, 2, 3].map((n) => ({ creativeId: String(7_000_000_000_000 + n), productId: '1', kind: 'earring' as const, source: 'ad' as const, orders: 9, roi: 4, why: '' })),
      download: async () => 'C:/fake.mp4', setParallel: async () => undefined, spentToday: async () => { if (spent instanceof Error) throw spent; return spent },
      start: async (input) => { works.push({ ref: `viral:${works.length}`, productId: input.productId, at: noon, status: 'running', images: 0, videos: 0 }); return { projectId: works.at(-1).ref } },
    })
    const tick = () => dailyProduction.tick(async () => context(), async () => undefined)
    assert.equal(await tick(), 0, '到上限不开新的')
    assert.equal(await dailyProduction.full(context(), '1'), true, '补素材也不能绕过去')
    assert.equal((await dailyProduction.view(context())).hold?.kind, 'spend')
    spent = new Error('EPERM')
    assert.equal(await tick(), 0)
    spent = 10
    assert.equal(await tick(), 3, '没到上限照常做')
    spent = 5000
    assert.equal((await dailyProduction.view(context())).running, 3, '已经开工的不动')
    Object.assign(works[0], { status: 'done', endedAt: noon + 5 })
    assert.deepEqual(await dailyProduction.doneTimes(noon + 10), [noon + 5])
    setDailyProductionTestDependencies(null)

    assert.ok(relayAllows('contentHub', 'aiManagerSpend'))
    console.log('ai-spend smoke passed')
  } finally {
    globalThis.fetch = realFetch
    await rm(root, { recursive: true, force: true })
  }
}
main().catch((error) => { console.error(error); process.exit(1) })
