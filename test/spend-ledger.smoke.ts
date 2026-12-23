/** 花费账本：单价、倍率、按天、每条片、对账、补漏、坏行。平台都是假的，不联网 */
import assert from 'node:assert/strict'
import { renameSync, rmdirSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile, rename } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { configureAppPathRuntime } from '../src/main/lib/paths'
import { relayAllows } from '../src/shared/cloud/relay'
import { buildLedger, clipCosts, clipState, spendItems, type SpendClipMeta, type SpendRow } from '../src/shared/spendLedger'
import { chargeOf, parseBillingExpr, parsePricing, pricingInYuan } from '../src/shared/spendPrice'
import { BUILTIN_PRICES } from '../src/shared/spendPriceBuiltin'
import { parsePlatformLogs, reconcile } from '../src/shared/spendRecords'

const close = (a: number | undefined, b: number, why?: string) => assert.ok(a !== undefined && Math.abs(a - b) < 1e-6, `${why || ''} ${a} ≠ ${b}`)
const book = { list: BUILTIN_PRICES, own: {}, rates: {} as Record<string, number> }

function prices() {
  assert.deepEqual(parseBillingExpr('tier("base", u("image_count") * 0.02)'), { unit: 'image', yuan: 0.02 })
  assert.deepEqual(parseBillingExpr('tier("base", u("request_count") * 1.02)'), { unit: 'time', yuan: 1.02 })
  const omni = parseBillingExpr('u("resolution") == "720p" ? tier("720p", u("seconds") * 0.108) : tier("1080p", u("seconds") * 0.12)')
  close(chargeOf(omni, { seconds: 5, resolution: '720p' })?.yuan, 0.54)
  close(chargeOf(omni, { seconds: 5, resolution: '1080p' })?.yuan, 0.6)
  assert.equal(chargeOf(omni, {}), undefined, '没有秒数算不出，不瞎填')
  close(chargeOf(parseBillingExpr('tier("base", p * 6 + c * 25 + cr * 0.6 + cc * 8)'), { input: 1_000_000, output: 100_000, cached: 500_000 })?.yuan, 3 + 0.3 + 2.5)
  for (const bad of ['process.exit(1)', 'tier("base", u("seconds") * 0.1); alert(1)', 'tier("base", u("seconds") * -1)', 'tier("base", u("seconds") * 1e9)', '', null, { a: 1 }]) assert.equal(parseBillingExpr(bad), undefined, `认不出的算没价：${String(bad)}`)
  assert.deepEqual(Object.keys(parsePricing({ data: [{ model_name: '__proto__', billing_expr: 'tier("base", u("seconds") * 1)' }, { model_name: 'ok', billing_expr: 'tier("base", u("seconds") * 1)' }, null] })!), ['ok'])
  assert.equal(parsePricing({ data: [] }), undefined)
  assert.equal(pricingInYuan({ data: { quota_display_type: 'USD', price: 7 } }), false, '不是人民币就不更新')
}

function ledgerMath() {
  const now = new Date(2027, 0, 2, 15).getTime()
  const at = (month: number, day: number, hour = 12) => new Date(2027, month, day, hour).getTime()
  const rows: SpendRow[] = [
    { at: at(0, 2, 0), kind: 'image', platform: 'grsai', model: 'nano', credits: 2000, job: 'viral:a', taskId: 'i1' },
    { at: at(0, 2, 1), kind: 'image', platform: 'grsai', model: 'nano', credits: 2000, job: 'viral:a', taskId: 'i1' },
    { at: at(0, 2, 1), kind: 'video', platform: 'xibapi', model: 'omni_flash', seconds: 5, resolution: '720p', job: 'viral:a', taskId: 'v1', yuan: 0.54, unitYuan: 0.108 },
    { at: at(0, 2, 2), kind: 'video', platform: 'xibapi', model: 'omni_flash', seconds: 5, resolution: '720p', job: 'viral:b', taskId: 'v2', yuan: 0.27, unitYuan: 0.054, rate: 0.5 },
    { at: at(0, 2, 3), kind: 'video', platform: 'xibapi', model: 'omni_flash', taskId: 'v2', job: 'viral:b', end: 'failed' },
    { at: at(0, 1, 23), kind: 'chat', platform: 'gaorui', model: 'x', input: 1, output: 1, purpose: 'Translate each numbered chat' },
    { at: at(0, 1, 23), kind: 'chat', own: true, model: 'own' },
    { at: new Date(2026, 11, 31, 12).getTime(), model: 'g', images: 2, credits: 20_000, purpose: 'You are a director who studies viral ads' },
  ]
  const metas = new Map<string, SpendClipMeta>([
    ['viral:a', { name: 'A-1', state: 'good', doneAt: at(0, 2, 4) }], ['viral:b', { name: 'B-1', state: 'bad' }],
    ...Array.from({ length: 219 }, (_, i) => [`livephoto:${i}`, { name: '旧片', state: 'good', doneAt: at(0, 2, 5) }] as [string, SpendClipMeta]),
  ])
  const view = (rates: Record<string, number>) => buildLedger(spendItems(rows, { rates }), { now, metas, book: { ...book, rates } })
  let ledger = view({})
  close(ledger.ranges.today.total.yuan, 0.1 + 0.54 + 0.27, '同一张图只算一次')
  ledger = view({ xibapi: 0.5 })
  close(ledger.ranges.today.total.yuan, 0.1 + 0.27 + 0.27, '不知道倍率时估的跟着倍率走，已经乘过的不再乘')
  assert.equal(ledger.ranges.today.total.est, true)
  assert.equal(ledger.ranges.today.good, 1, '没花费的旧片今天才通过，不拉低今天')
  close(ledger.ranges.today.perGood, 0.64, '没做成的花费也摊进审核通过的里')
  assert.equal(ledger.ranges.yesterday.total.unpriced, 1, '没单价要说得出有几笔')
  assert.equal(ledger.ranges.yesterday.own, 1)
  assert.equal(ledger.ranges.yesterday.features[0]!.feature, 'creators')
  assert.equal(ledger.ranges.yesterday.perGood, undefined, '花费还没记到片子上以前的不平摊')
  close(ledger.ranges.month.total.yuan, 0.64, '本月不含上个月')
  close(ledger.ranges.week.total.yuan, 1.64, '近 7 天跨年照算')
  assert.equal(ledger.days.length, 30)
  close(ledger.days.at(-3)!.look, 1)
  const none = buildLedger(spendItems(rows), { now, metas: new Map(), book }).ranges.today
  assert.deepEqual([none.good, none.perGood], [0, undefined], '一条都没审核通过就不给平均，不能是 0 或无穷')
  assert.deepEqual([clipState('made'), clipState('made', 'pending'), clipState('made', 'rejected'), clipState('made', 'approved'), clipState('made', 'scheduled'), clipState('made', 'published'), clipState('bad'), clipState('running')], ['check', 'check', 'rejected', 'good', 'good', 'good', 'bad', 'running'], '做好没审的不算通过')
  /* 分子分母同一批片 */
  const cost = (day: number, hour: number, job: string, more = {}): SpendRow => ({ at: at(0, day, hour), kind: 'image', platform: 'grsai', model: 'nano', credits: 20_000, job, taskId: `${job}-${day}-${hour}`, ...more })
  const batch = (list: SpendRow[], done: Array<[string, number?]>) => buildLedger(spendItems(list), { now, book, metas: new Map(done.map(([job, doneAt]) => [job, { name: '', state: 'good' as const, ...(doneAt ? { doneAt } : {}) }])) }).ranges
  const mixed = batch([cost(1, 9, 'viral:x'), cost(1, 23, 'viral:y'), cost(2, 9, 'viral:x'), cost(2, 10, 'livephoto:old'), cost(2, 11, 'livephoto:z')], [['viral:x', at(0, 1, 10)], ['viral:y', at(0, 2, 1)], ['livephoto:old', at(0, 1, 1)], ['livephoto:z']])
  assert.deepEqual([mixed.yesterday.good, mixed.yesterday.perGood], [2, 1], '半夜做好的跟着花钱那天')
  assert.deepEqual([mixed.today.good, mixed.today.perGood], [1, 2], '早做好的旧片又查一遍，钱和条数都不算；图生视频一起算')
  const claimed = batch([cost(1, 1, 'livephoto:v', { imported: true, real: true, yuan: 1 }), cost(2, 1, 'viral:x')], [['livephoto:v'], ['viral:x']])
  assert.deepEqual([claimed.yesterday.good, claimed.today.good], [0, 1], '只补到视频钱的旧片不拿来平摊')

  const [b, a] = ledger.clips
  assert.deepEqual([b!.job, b!.state, b!.failedVideos, a!.images, a!.videos], ['viral:b', 'bad', 1, 1, 1])
  assert.deepEqual([a!.parts[0]!.model, a!.parts[0]!.unitYuan], ['omni_flash', 0.054], '看得到用的模型和当时单价')
  assert.equal(clipCosts(spendItems(rows))[0]!.state, 'gone', '片子删了花费还在')
}

const log = (seconds: number, more: object) => ({ created_at: seconds, type: 2, model_name: 'omni_flash', quota: 135_000, other: JSON.stringify({ group_ratio: 0.5 }), ...more })
function records() {
  const now = Date.UTC(2027, 0, 2, 12)
  const sec = Math.floor(now / 1000)
  const rows: SpendRow[] = [
    { at: now - 3600_000, kind: 'video', platform: 'xibapi', model: 'omni_flash', seconds: 5, taskId: 'task_aaaaaaa1', job: 'viral:a', yuan: 0.54 },
    { at: now - 3500_000, kind: 'video', platform: 'xibapi', model: 'omni_flash', seconds: 5, taskId: 'task_aaaaaaa2', job: 'viral:b', yuan: 0.54 },
    { at: now - 3400_000, kind: 'video', platform: 'xibapi', model: 'omni_flash', seconds: 7, taskId: 'x9', job: 'viral:b', yuan: 0.756 },
  ]
  const raw = { success: true, data: [
    log(sec - 3600, { other: JSON.stringify({ group_ratio: 0.5, task_id: 'task_aaaaaaa1' }) }),
    log(sec - 3500, { other: JSON.stringify({ group_ratio: 0.5, task_id: 'task_aaaaaaa2' }) }),
    log(sec - 3300, { type: 6, content: '异步任务退款 task_aaaaaaa2', other: '' }),
    log(sec - 3398, { quota: 189_000, other: JSON.stringify({ group_ratio: 0.5, seconds: 7 }) }),
    log(sec - 90_000, { task_id: 'task_old00001', other: JSON.stringify({ group_ratio: 0.5 }) }),
    log(sec - 80_000, { task_id: 'task_old00002' }), log(sec - 79_000, { type: 6, task_id: 'task_old00002' }),
    log(sec - 5, { task_id: 'task_fresh001' }),
    { type: 1, created_at: sec, quota: 9_999_999 }, null, { type: 2, created_at: 'x' },
  ] }
  const logs = parsePlatformLogs(raw)!
  assert.equal(logs.length, 8, '充值、坏行不算')
  assert.equal(parsePlatformLogs({ success: false, message: 'no' }), undefined)
  const first = reconcile('xibapi', spendItems(rows), logs, new Map(), now)
  assert.equal(first.rate, 0.5)
  const reals = new Map(first.reals.map((real) => [real.key, real]))
  assert.deepEqual(first.added.map((row) => [row.taskId, row.yuan, Boolean(row.failed)]).sort(), [['task_old00001', 0.27, false], ['task_old00002', 0, true]], '漏记的补进来，刚发生的先等等')
  const all = [...rows, ...first.added]
  const items = spendItems(all, { reals })
  assert.deepEqual(items.map((item) => [item.yuan, item.real]), [[0.27, true], [0, true], [0.378, true], [0.27, true], [0, true]], '真实扣费换掉估算，退款冲抵')
  assert.equal(items[1]!.refund, 0.27)
  close(items[0]!.unitYuan, 0.054)
  assert.equal(items[3]!.feature, 'other')
  const again = reconcile('xibapi', items, logs, reals, now)
  assert.deepEqual([again.reals.length, again.added.length], [0, 0], '再对一次不重复')
  const later = reconcile('xibapi', items, parsePlatformLogs({ data: [log(sec, { type: 6, task_id: 'task_aaaaaaa1' })] })!, reals, now)
  assert.equal(later.reals[0]!.yuan, 0, '扣费那条已经看不到了，退款照样冲抵')

  /* 先扣一笔、做完补差价：先扣的那半笔滑出记录后不能变小，真退款照减 */
  const id = 'task_split001'
  const half = (at: number, quota: number, more = {}) => log(at, { quota, task_id: id, ...more })
  const see = (list: object[], from: Map<string, any>) => { const { reals } = reconcile('xibapi', spendItems(own, { reals: from }), parsePlatformLogs({ data: list })!, from, now); return { reals, next: new Map([...from, ...reals.map((real) => [real.key, real] as const)]) } }
  const own: SpendRow[] = [{ at: now - 3600_000, kind: 'video', platform: 'xibapi', model: 'omni_flash', seconds: 5, taskId: id }]
  const whole = see([half(sec - 3600, 100_000), half(sec - 3500, 35_000)], new Map())
  close(whole.reals[0]!.yuan, 0.27)
  assert.equal(see([half(sec - 3500, 35_000)], whole.next).reals.length, 0, '只看到后半笔，不改小')
  const back = see([half(sec - 3500, 35_000), half(sec - 60, 50_000, { type: 6 })], whole.next)
  close(back.reals[0]!.yuan, 0.17, '真退款照减')
  assert.equal(see([half(sec - 3500, 35_000)], back.next).reals.length, 0, '退款记录滑出后也不变回去')
  const missed = reconcile('xibapi', [], parsePlatformLogs({ data: [half(sec - 3600, 100_000), half(sec - 3500, 35_000)] })!, new Map(), now).added
  assert.equal(reconcile('xibapi', spendItems(missed), parsePlatformLogs({ data: [half(sec - 3500, 35_000)] })!, new Map(), now).reals.length, 0, '补进来的也一样')

  /* 模型名多了日期、没有任务号 */
  const say = (at: number, model = 'gpt-x', output = 50): SpendRow => ({ at: at * 1000, kind: 'chat', platform: 'xibapi', model, input: 1000, output, yuan: 0.01 })
  const used = (at: number, model = 'gpt-x-2026-01-01') => log(at, { model_name: model, quota: 5000, prompt_tokens: 1000, completion_tokens: 50 })
  const talk = (mine: SpendRow[], list: object[]) => { const { reals, added } = reconcile('xibapi', spendItems(mine), parsePlatformLogs({ data: list })!, new Map(), now); return [reals.length, added.length, added.filter((row) => row.unsure).length] }
  const t = sec - 3600
  assert.deepEqual(talk([say(t)], [used(t + 4)]), [1, 0, 0], '名字只差日期、用量一样：同一笔')
  assert.deepEqual(talk([say(t, 'gpt-x-2026-01-01')], [used(t + 4, 'gpt-x')]), [1, 0, 0], '反过来也一样')
  assert.deepEqual(talk([say(t)], [used(t), used(t + 20)]), [0, 2, 2], '两笔都像：不并，标拿不准')
  assert.deepEqual(talk([say(t)], [used(t, 'gpt-x-mini')]), [0, 1, 1], '后面不是日期：不并，标拿不准')
  assert.deepEqual(talk([say(t)], [used(t, 'gpt-x.5')]), [0, 1, 0], '别的模型')
  assert.deepEqual(talk([say(t, 'gpt-x', 51)], [used(t)]), [0, 1, 0], '用量不同是两笔')
  assert.deepEqual(talk([say(t)], [used(t + 600)]), [0, 1, 0], '隔太久是两笔')
  assert.deepEqual(talk([say(sec - 60)], [used(sec - 60)]), [0, 0, 0], '刚发生的先等等')
  const twice = reconcile('xibapi', spendItems([say(t)]), parsePlatformLogs({ data: [used(t), used(t + 20)] })!, new Map(), now)
  const kept = spendItems([say(t), ...twice.added])
  assert.equal(kept.filter((item) => item.unsure).length, 2)
  const same = reconcile('xibapi', kept, parsePlatformLogs({ data: [used(t), used(t + 20)] })!, new Map(), now)
  assert.deepEqual([same.reals.length, same.added.length], [0, 0], '拿不准的再对一次不会又记一遍')
}

async function files() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'videogen-ledger-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  configureAppPathRuntime({ dataDir: root, userDataDir: root })
  const realFetch = globalThis.fetch
  const warn = console.warn
  const warned: string[] = []
  try {
    const { noteVideoSpend, noteVideoEnd, readSpendRows, readSpendReals, saveSpendFills, readSpendFills, withSpendOwner } = await import('../src/main/modules/clone/spendLog')
    const { spendPrices } = await import('../src/main/modules/clone/spendPrices')
    const { checkSpend } = await import('../src/main/modules/clone/spendRecords')
    const { ownCloneSpend, spendOwnerOf, tagSpend } = await import('../src/main/modules/clone/spendTag')
    const dir = path.join(root, 'diagnostics')
    const now = new Date()
    const file = path.join(dir, `chat-spend-${now.toISOString().slice(0, 7)}.jsonl`)
    await mkdir(dir, { recursive: true })
    await writeFile(file, '{"at":"坏行"}\n{"at":"2026-12-23T09:00:00.000Z","mod')

    const note = (taskId: string, model = 'omni_flash') => noteVideoSpend({ platform: 'xibapi', model, seconds: 5, resolution: '720p', taskId })
    withSpendOwner({ job: 'viral:a' }, () => note('t1'))
    let rows = await readSpendRows()
    assert.equal(rows.length, 1, '断电留下的半行不连累后面的')
    assert.deepEqual([rows[0]!.yuan, rows[0]!.unitYuan, rows[0]!.rate, rows[0]!.job], [0.54, 0.108, undefined, 'viral:a'])
    await spendPrices.setRate('xibapi', 0.5)
    note('t2')
    await spendPrices.save({ platform: 'xibapi', model: 'my-model', unit: 'second', yuan: 0.06 })
    note('t3', 'my-model')
    note('t4', 'unknown-model')
    rows = await readSpendRows()
    assert.deepEqual(rows.map((row) => row.yuan), [0.54, 0.27, 0.3, undefined], '自己填的价不乘倍率；没价留空')
    await spendPrices.save({ platform: 'xibapi', model: 'my-model', unit: 'second', yuan: 9 })
    assert.equal((await readSpendRows())[2]!.yuan, 0.3, '改价不动旧账')
    await assert.rejects(spendPrices.save({ platform: 'xibapi', model: 'm', unit: 'second', yuan: -1 }))
    await assert.rejects(spendPrices.setRate('xibapi', 0))
    await appendFile(file, '不是 json\n')
    noteVideoEnd({ platform: 'xibapi', model: 'omni_flash', taskId: 't2', failed: true })
    assert.equal((await readSpendRows()).length, 5)
    await saveSpendFills([{ key: 'k', yuan: 1 }, { key: 'k', yuan: 2 }])
    assert.equal((await readSpendFills()).get('k')!.yuan, 1, '补算过的不再变')

    /* 写不进去：再试一次，还不行就在日志里说一声，不带内容 */
    const saved = `${file}.saved`
    await rename(file, saved)
    await mkdir(file)
    console.warn = (...args) => { warned.push(args.join(' ')) }
    note('lost-task')
    await readSpendReals()
    assert.ok(warned.length === 1 && warned[0]!.includes('没记进账本') && !warned[0]!.includes('lost-task'))
    note('t-retry')
    setTimeout(() => { rmdirSync(file); renameSync(saved, file) }, 100)
    await readSpendReals()
    assert.equal(warned.length, 1, '第二次写进去了就不吭声')
    assert.equal((await readSpendRows()).at(-1)!.taskId, 't-retry')
    console.warn = warn

    /* 功能标签 */
    assert.deepEqual(spendOwnerOf('clone:renderPreview', { cloneProjectId: 'project-1' }), { feature: 'clone', job: 'clone:project-1' })
    assert.equal(spendOwnerOf('fs:read', {}), undefined)
    await tagSpend('plugin:tiktokPublisher:x', async () => note('t5'))({})
    await ownCloneSpend({ async run(_input: { cloneProjectId: string }) { note('t6') } }).run({ cloneProjectId: 'project-1' })
    rows = await readSpendRows()
    assert.deepEqual([rows.at(-2)!.feature, rows.at(-1)!.job], ['publish', 'clone:project-1'])

    /* 价目：不带密钥，失败用上次的 */
    const asked: Array<{ url: string; headers: string }> = []
    let reply = (_url: string): Response => { throw new Error('断网') }
    globalThis.fetch = (async (url: any, init: any) => { asked.push({ url: String(url), headers: JSON.stringify(init?.headers || {}) }); return reply(String(url)) }) as typeof fetch
    console.warn = (...args) => { warned.push(args.join(' ')) }
    const later = Date.now() + 10 * 86_400_000
    assert.equal(await spendPrices.refresh(later), false)
    assert.ok(asked.every((one) => !/authorization/i.test(one.headers)))
    assert.equal(await spendPrices.refresh(later + 1000), false)
    assert.equal(asked.length, 2, '没成功也不一直试')
    reply = (url) => Response.json(url.endsWith('/status') ? { data: { quota_display_type: 'CNY', price: 1 } } : { data: [{ model_name: 'omni_flash', billing_expr: 'tier("base", u("seconds") * 0.2)' }] })
    assert.equal(await spendPrices.refresh(later + 3 * 3600_000), true)
    assert.deepEqual((await spendPrices.book()).list.models.omni_flash, { unit: 'second', yuan: 0.2 })

    /* 对账：密钥只在请求头里，读不到就安静用估算 */
    const source = { platform: 'xibapi' as const, baseUrl: 'https://hub.test', apiKey: 'sk-secret' }
    reply = () => new Response('sk-secret bad', { status: 401 })
    assert.equal(await checkSpend({ sources: [source] }), false)
    const sec = Math.floor(Date.now() / 1000)
    reply = () => Response.json({ success: true, data: [log(sec, { task_id: 't1' }), log(sec - 7200, { task_id: 'missed-1' })] })
    asked.length = 0
    assert.equal(await checkSpend({ sources: [source], tasks: async () => new Map([['missed-1', 'livephoto:p1']]) }), true)
    assert.ok(!asked[0]!.url.includes('sk-') && asked[0]!.headers.includes('Bearer sk-secret'))
    assert.ok(!warned.join('\n').includes('sk-secret'), '密钥不进日志')
    const { reals, added } = await readSpendReals()
    assert.equal(reals.get('video|t1')!.yuan, 0.27)
    assert.equal(added[0]!.taskId, 'missed-1')
    await checkSpend({ sources: [source] })
    assert.equal((await readFile(path.join(dir, 'chat-spend-real.jsonl'), 'utf8')).trim().split('\n').length, 3, '对过的不重复写')
    const claimed = await readSpendReals()
    const missed = spendItems(claimed.added, { reals: claimed.reals })[0]!
    assert.deepEqual([missed.job, missed.feature, missed.yuan], ['livephoto:p1', 'livephoto', 0.27], '补进来的按任务号认回是哪条片')

    /* 导出 */
    const { writeSpendSheet } = await import('../src/main/modules/ai-manager/spendSheet')
    const items = spendItems([...(await readSpendRows()), ...added], { reals })
    const sheet = XLSX.read(writeSpendSheet(buildLedger(items, { now: Date.now(), metas: new Map([['viral:a', { name: '=1+1', state: 'good' as const }]]), book }), items, 'zh'))
    assert.ok(XLSX.utils.sheet_to_csv(sheet.Sheets['每条片']!).includes('审核通过'))
    assert.deepEqual(sheet.SheetNames, ['每天', '每条片', '明细'])
    assert.equal(sheet.Sheets['明细']!['!ref']!.split(':')[1], `O${items.length + 1}`)
  } finally {
    globalThis.fetch = realFetch
    console.warn = warn
    await rm(root, { recursive: true, force: true })
  }
}

async function main() {
  prices()
  ledgerMath()
  records()
  await files()
  assert.ok(relayAllows('contentHub', 'aiManagerSpendLedger'))
  for (const only of ['aiManagerSpendPrice', 'aiManagerSpendRate', 'aiManagerSpendFill', 'aiManagerSpendCheck', 'aiManagerSpendExport']) assert.equal(relayAllows('contentHub', only), false, '网页、手机只能看')
  console.log('spend-ledger smoke passed')
}
main().catch((error) => { console.error(error); process.exit(1) })
