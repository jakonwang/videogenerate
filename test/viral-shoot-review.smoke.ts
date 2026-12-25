/**
 * 2026-12-23 独立审查挑出来的毛病，一条一个例子：剪掉坏段后太短、第一张作废又重启、参考图的手碰吊坠、看不清停工、
 * 背景对不上先重画图、半句话、平台收下了查不到结果。全是本机假的，不联网、不花钱。
 * 运行：npx tsx test/viral-shoot-review.smoke.ts
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'viral-review-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

async function main() {
  const shared = await import('../src/shared/viralShoot')
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const { KIT_REV } = await import('../src/main/modules/viral-shoot/engine')
  const { neededFiles } = await import('../src/main/modules/viral-shoot/cleanup')
  const { placePairs } = await import('../src/main/modules/viral-shoot/continuity')

  /* ---------------- 提示词 */
  const shot = (action: string, framing = '', over = {}) => ({ id: 's1', startSec: 0, endSec: 3, frameSec: 1, action, setup: 1, framing, motion: '', faceVisible: false, ...over }) as never
  const card = { suitable: true, reason: '', summary: '', person: 'p', room: 'r', shots: [], captions: [] }
  const image = (action: string, framing: string, kind: 'necklace' | 'bracelet' | 'ring' | 'earring' = 'necklace', parts = 3) => shared.viralImagePrompt({ shot: shot(action, framing), card, design: 'd', mm: 16, hasPose: true, hasMaster: false, productImages: 1, kind, parts })
  // 4 手指挨着吊坠的构图不写，别的留着（D-15、D-12 的原话）；参考图只学远近和光线
  const d15 = 'Extreme phone close-up, nearly straight onto the pendant. The loose chain hangs in a V over the two upper fingers, and the pendant hangs against the lower fingers just below center, beside the pink bow nail. No neck is in frame.'
  const held = image('hold', d15)
  assert.match(held, /nearly straight onto the pendant\. The loose chain hangs in a V over the two upper fingers\. No neck is in frame\./)
  assert.doesNotMatch(held, /against the lower fingers|pink bow nail|same hand pose/)
  assert.match(held, /Do NOT copy its hand pose/)
  for (const bad of ['Fingers enter from below to support and handle the pendant.', 'Two finger pads come from the left, one across the top and one behind the pendant.']) assert.doesNotMatch(image('hold', bad), /handle the pendant|behind the pendant/)
  for (const kind of ['necklace', 'bracelet', 'ring'] as const) for (const action of ['hold', 'rest', 'touch', 'tray']) assert.doesNotMatch(image(action, 'x', kind), /same hand pose/, kind + action)
  assert.match(image('pair', d15, 'earring'), /same hand pose[\s\S]*against the lower fingers/, '耳环一个字不动')
  // 9 小件多的项链：摸的改成只戴着，画面和视频都没有手
  const many = image('touch', 'Start with the lips at the top. One hand enters from the left.', 'necklace', 5)
  assert.match(many, /No hand near the pendant/)
  assert.doesNotMatch(many, /lips at the top|One hand enters|fingertips of one hand|Hands of a/)
  const film = (parts: number) => shared.viralVideoPrompt({ shot: shot('touch'), design: 'd', kind: 'necklace', parts })
  assert.doesNotMatch(film(5), /brushes the hair back|hand gesture/)
  assert.match(film(3), /brushes the hair back/)
  assert.match(image('touch', 'x'), /fingertips of one hand/, '小件少的照旧')
  // 7 截到最后一个完整的句子；旧卡存下的半句也去掉
  const long = `${'The hand lifts the piece at 5.4 seconds. '.repeat(9)}Then a decorated fin${'x'.repeat(60)}`
  const whole = shared.normalizeViralCard({ shots: [{ startSec: 0, endSec: 3, action: 'pair', setup: 1, motion: 'm m', framing: long }] }, 3)!.shots[0]!.framing
  assert.ok(whole.length <= 400 && whole.endsWith('5.4 seconds.'), whole.slice(-60))
  assert.equal(shared.wholeSentences('one two three four', 10), 'one two')
  assert.equal(shared.wholeSentences('短句。', 10), '短句。')
  const old = `${'A soft window light comes from the left side. '.repeat(8)}there is no obvious flash`.slice(0, 400).padEnd(400, 'x')
  assert.doesNotMatch(shared.viralVideoPrompt({ shot: shot('pair'), design: 'd', light: old }), /no obvious/)
  // 耳环：构图里的项链去掉，别的留着
  const ears = (framing: string) => image('touch', framing, 'earring')
  assert.match(ears('The framing widens to include the face, shoulders and necklace midway.'), /include the face, shoulders midway\./)
  assert.match(ears('A hoop sits below the lobe, and a necklace crosses the black shirt. One hand enters.'), /below the lobe\. One hand enters\./)
  assert.match(ears('The pendants point to the wrist.'), /The pendants point/, '耳环的坠子不是项链')

  // 6 哪个镜头的首帧图不对：镜头之间比出来的才算，镜头里面中途变的不算
  const edge = (sec: number, n: number) => ({ sec, cells: Array.from({ length: 10 }, () => ({ rgb: [n, n, n] as [number, number, number], skin: false })) })
  const pairs = placePairs([edge(0.5, 0), edge(1, 0), edge(2.5, 200), edge(3, 200)], [{ id: 'a', from: 0, to: 2 }, { id: 'b', from: 2, to: 4 }])
  assert.deepEqual(pairs.map(({ shotId, cross }) => [shotId, cross]), [['b', true]])

  /* ---------------- 流程 */
  const video = join(root, 'r.mp4')
  const photo = join(root, 'p.jpg')
  writeFileSync(video, 'x')
  writeFileSync(photo, 'x')
  const log = { draws: [] as any[], subs: [] as any[], clips: [] as number[][], order: [] as string[] }
  type Over = Record<string, any>
  const setup = (over: Over) => {
    for (const list of Object.values(log)) list.length = 0
    setViralShootTestDependencies({ listProducts: async () => [{ id: 'p', name: 'A-1', type: over.type ?? 'earring', images: [] }] as never, engine: {
      readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => [photo], checkCaptions: async (input: any) => ({ ok: true, captions: input.captions, reason: '' }), rewriteCaptions: async () => ['a'],
      readCard: async () => ({ suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: over.shots ?? [shot('touch', 'f'), shot('pair', 'f', { id: 's2', setup: 2, startSec: 3, endSec: 6 })] }),
      productKit: async () => ({ images: [photo], design: 'd', mm: 10, ...over.kit }),
      makeImage: async (input: any) => {
        log.draws.push(input)
        log.order.push(`image ${input.shot.id}`)
        await over.draw?.(input, log.draws.length)
        await new Promise((resolve) => setTimeout(resolve, 3))
        writeFileSync(input.outPath, 'i')
        return { tooBig: false, images: input.asked ? 0 : 1 }
      },
      checkImage: async (input: any) => over.image?.(input) ?? { ok: true, reason: '', bottom: 0.5 },
      videoModels: async () => ['m'], submitVideo: async (input: any) => (log.subs.push(input), log.order.push(`video ${input.shot.id}`), `t${log.subs.length}`), queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_: string, path: string) => writeFileSync(path, 'v'),
      checkVideo: async (input: any) => over.video?.(input) ?? { same: true, confidence: 0.9, reason: '' },
      compose: async (input: any) => { log.clips.push(input.clips.map((clip: any) => Math.round((clip.to - clip.from) * 100) / 100)); await over.compose?.(); writeFileSync(input.outPath, 'f') },
      checkFinal: async (input: any) => over.final?.(input) ?? [], clipSeconds: async () => 5,
      ...over.engine,
    } as never })
  }
  const ended = async (id: string) => {
    for (let i = 0; i < 1500; i += 1) {
      const job = (await service.list()).find((item) => item.id === id)!
      if (!['analyzing', 'running'].includes(job.status)) return job
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error('等太久')
  }
  const start = (over: Over) => (setup(over), service.create({ referencePath: video, productId: 'p', autoStart: true }))
  const go = async (over: Over) => ended((await start(over)).id)

  // 2 坏段几乎盖住整个镜头：换一条，不出 0.03 秒的「成片」
  const one = { shots: [shot('touch', 'f', { endSec: 1 })] }
  const cut = { same: true, confidence: 0.9, reason: '', cuts: [{ from: 0.3, to: 1.27 }] }
  let looked = 0
  let job = await go({ ...one, video: () => ((looked += 1) === 1 ? cut : null) })
  assert.deepEqual([job.status, log.subs.length, log.clips], ['done', 2, [[1]]], job.error)
  job = await go({ ...one, video: () => cut })
  assert.deepEqual([job.status, log.subs.length, log.clips.length, job.finalPath], ['failed', shared.MAX_TAKES_PER_SHOT, 0, undefined])
  assert.match(job.error!, /剪掉以后太短/)
  job = await go({ shots: [shot('touch', 'f')], video: () => ({ same: true, confidence: 0.9, reason: '', cuts: [{ from: 0.4, to: 0.5 }, { from: 1.4, to: 1.5 }] }) })
  assert.deepEqual([job.status, log.subs.length, log.clips], ['done', 1, [[0.9, 1.8]]], '剪掉一点点照用，0.1 秒的碎段丢掉')

  // 3 第一张作废、重画没成：别的好视频照用；合成时关了软件再打开也一样
  for (const restart of [false, true]) {
    let first = ''
    let held = restart
    const over: Over = {
      image: (input: any) => (input.shot.id !== 's1' ? undefined : first ? { ok: false, reason: 'bad' } : void (first = input.imagePath)),
      video: (input: any) => (input.imagePath === first ? { same: false, confidence: 0.9, reason: '款式错', goodUntilSec: 0, wrongDesign: true } : undefined),
      compose: async () => { if (held) { held = false; await new Promise(() => undefined) } },
    }
    const { id } = await start(over)
    if (restart) {
      while (held) await new Promise((resolve) => setTimeout(resolve, 5))
      resetViralShootForTest()
    }
    job = await ended(id)
    assert.deepEqual([job.status, log.subs.filter((item) => item.shot.id === 's2').length, log.clips.at(-1)], ['failed', 1, [3]], String(restart))
    assert.match(job.error!, /成片不完整.*第 1 个镜头/)
    assert.ok(existsSync(job.finalPath!), '剪出来的留着能找回')
    const saved = (await service.list()).find((item) => item.id === id)!
    assert.equal(saved.images['1']!.path, undefined)
    assert.equal(saved.images['1']!.voided, first, '旧图留着当人物参考')
    assert.ok(existsSync(first) && [...neededFiles(saved, root)].some((path) => path.toLowerCase() === first.toLowerCase()), '清理时不删')
    assert.equal(log.draws.filter((item) => item.shot.id === 's1').length, shared.MAX_IMAGE_TRIES)
    assert.equal(log.draws.at(-1).masterPath, first)
  }

  // 5 太小才停；只是描述里有拿不准的，照做、提醒换图
  job = await go({ kit: { unclear: true, tooSmall: true } })
  assert.deepEqual([job.status, log.draws.length, shared.isFirstImageFailure(job.error)], ['failed', 0, true])
  job = await go({ kit: { unclear: true } })
  assert.deepEqual([job.status, job.photoSmall], ['done', true])

  // 6 背景和别的镜头对不上：先照第一张重画那张图，再出视频；重画不成就留给人看，不再花钱
  let finals = 0
  const place = [{ shotId: 's2', kind: 'place', text: '背景中途变了样' }]
  job = await go({ final: () => ((finals += 1) === 1 ? place : []) })
  assert.deepEqual([job.status, log.order.slice(-2), log.draws.length, log.subs.length], ['done', ['image s2', 'video s2'], 4, 3], '重画时两张一起画，只拿一张去出视频')
  assert.match(log.draws[2].retryReason, /not the same place/)
  assert.equal(log.draws[2].masterPath, job.images['1']!.path)
  assert.notEqual(log.subs[2].imagePath, log.subs.find((item) => item.shot.id === 's2').imagePath)
  let pictures = 0
  job = await go({ final: () => place, image: (input: any) => (input.shot.id === 's2' && (pictures += 1) > 1 ? { ok: false, reason: 'bad' } : undefined) })
  assert.deepEqual([job.status, log.subs.length, log.clips.length, job.problems], ['review', 2, 1, ['背景中途变了样']])
  assert.equal(log.draws.filter((item) => item.shot.id === 's2').length, shared.MAX_IMAGE_TRIES)
  finals = 0
  job = await go({ final: () => ((finals += 1) === 1 ? [{ ...place[0], frame: false }] : []) })
  assert.deepEqual([log.draws.length, log.subs.length], [2, 3], '只是视频中途变的：图没错，只重出视频')

  // 9 小件多的项链：流程里也不再当「摸」来检查
  job = await go({ type: 'necklace', shots: [shot('touch', 'f')], kit: { facts: [1, 2, 3, 4, 5].map((n) => ({ part: `p${n}`, count: 1, made: 'metal' })) } })
  assert.deepEqual([job.status, log.draws[0].shot.action, log.subs[0].shot.action], ['done', 'worn', 'worn'], job.error)

  // 旧认法存下的清单（漏过小件）：耳环以外重新认一次；画好的图、出好的视频照新清单再查，合格就不重做
  const checks = { kit: 0, image: 0, video: 0 }
  const again = (kit: object): Over => ({ type: 'necklace', shots: [shot('hold', 'f')], kit, image: () => void (checks.image += 1), video: () => void (checks.video += 1) })
  const dated = await go(again({ rev: 1 }))
  assert.equal(dated.status, 'done', dated.error)
  const made = [log.draws.length, log.subs.length]
  setup(again({ rev: KIT_REV, design: 'new' }))
  Object.assign(checks, { image: 0, video: 0 })
  await service.retry(dated.id)
  const renewed = await ended(dated.id)
  assert.deepEqual([renewed.status, renewed.kit!.design, checks.image, checks.video, log.draws.length, log.subs.length, made], ['done', 'new', 1, 1, 0, 0, [1, 1]], renewed.error)
  Object.assign(checks, { image: 0, video: 0 })
  await service.retry(dated.id)
  assert.deepEqual([(await ended(dated.id)).status, checks.image, checks.video], ['done', 0, 0], '新版本的不再重认')
  const ear = await go({ ...one })
  setup({ ...one, kit: { design: 'new' } })
  await service.retry(ear.id)
  assert.equal((await ended(ear.id)).kit!.design, 'd', '耳环不变')

  // 1 平台收下了查不到：按任务号回查同一张，不换模型、不重买
  const paid = (message: string, maybePaid = true, images = 0) => Object.assign(new Error(message), { maybePaid, ...(maybePaid ? { taskId: 'g1' } : {}), images, model: 'm1' })
  job = await go({ ...one, draw: (_: unknown, n: number) => { if (n <= 4) throw paid('fetch failed', true, n === 1 ? 1 : 0) } })
  assert.deepEqual([job.status, job.usage.images, log.draws.map((item) => item.asked?.taskId)], ['done', 1, [undefined, 'g1', 'g1', 'g1', 'g1']])
  assert.deepEqual([...new Set(log.draws.map((item) => item.platformRetry))], [0])
  assert.equal(log.draws[1].asked.model, 'm1')
  // 回查说没做成（会退点）：那张不记，才重新出
  job = await go({ ...one, draw: (_: unknown, n: number) => { if (n === 1) throw paid('出图超时', true, 1); if (n === 2) throw paid('出图失败：内容', false) } })
  assert.deepEqual([job.status, job.usage.images, log.draws.map((item) => item.asked?.taskId), job.images['1']!.tries], ['done', 1, [undefined, 'g1', undefined], 2])
  // 同步出图（小扳手）没有任务号：算花了一张、占一次次数，直接重画；一直这样也只画到上限，不会等一个查不到的任务
  const noTask = () => Object.assign(new Error('小扳手出图失败 HTTP 524: '), { maybePaid: true, images: 1, model: 'm1' })
  job = await go({ ...one, draw: (_: unknown, n: number) => { if (n === 1) throw noTask() } })
  assert.deepEqual([job.status, job.usage.images, log.draws.map((item) => item.asked), job.images['1']!.tries, job.images['1']!.asked], ['done', 2, [undefined, undefined], 2, undefined])
  job = await go({ ...one, draw: () => { throw noTask() } })
  assert.deepEqual([job.status, job.usage.images === log.draws.length, log.draws.length <= shared.viralMaxImages(1)], ['failed', true, true], JSON.stringify([job.usage.images, log.draws.length]))
  // 一直查不到：停下，任务号留着，「再做一次」接着查，不买新的
  let lost = true
  const { id } = await start({ ...one, draw: (input: any) => { if (lost) throw paid('fetch failed', true, input.asked ? 0 : 1) } })
  job = await ended(id)
  assert.deepEqual([job.status, job.usage.images, log.draws.filter((item) => !item.asked).length], ['failed', 1, 1])
  lost = false
  await service.retry(id)
  job = await ended(id)
  assert.deepEqual([job.status, job.usage.images, log.draws.filter((item) => !item.asked).length], ['done', 1, 1], job.error)
  // 平台一直回「还在做」：点「再做一次」只再查一回，没有就重画，不再白等
  let stuck = true
  const stuckJob = await start({ ...one, draw: (input: any) => { if (stuck || input.asked) throw paid('上一张图还在平台上', true, input.asked ? 0 : 1) } })
  assert.equal((await ended(stuckJob.id)).status, 'failed')
  log.draws.length = 0
  stuck = false
  const { keepOpenTask, releaseTask, takeOpenTask } = await import('../src/main/modules/clone/paidResume')
  await keepOpenTask('same-image', { taskId: 'g1', model: 'm1' })
  releaseTask('g1')
  await service.retry(stuckJob.id)
  job = await ended(stuckJob.id)
  assert.deepEqual([job.status, log.draws.map((item) => item.asked?.taskId), job.images['1']!.asked], ['done', ['g1', undefined], undefined], job.error)
  assert.equal(await takeOpenTask('same-image'), null, '旧任务关掉了，重画不会又接着等它')
  // 断网时没查到不算：任务号留着，马上停下
  stuck = true
  const offline = await start({ ...one, draw: (input: any) => { if (stuck) throw Object.assign(paid('暂时没查到', true, input.asked ? 0 : 1), { offline: true }) } })
  await ended(offline.id)
  log.draws.length = 0
  await service.retry(offline.id)
  job = await ended(offline.id)
  assert.deepEqual([job.status, log.draws.length, job.images['1']!.asked?.taskId], ['failed', 1, 'g1'])
  // 密钥不对：一次就停，任务号留着；改好了接着用
  let locked = true
  const keyJob = await start({ ...one, draw: (input: any) => { if (locked) throw paid('HTTP 401 apikey error', true, input.asked ? 0 : 1) } })
  job = await ended(keyJob.id)
  assert.deepEqual([job.status, log.draws.length, job.images['1']!.asked?.taskId], ['failed', 1, 'g1'])
  locked = false
  log.draws.length = 0
  await service.retry(keyJob.id)
  assert.deepEqual([(await ended(keyJob.id)).status, log.draws.map((item) => item.asked?.taskId)], ['done', ['g1']])
  // 做好了但地址失效：不再抱着旧任务，直接重画
  job = await go({ ...one, draw: (input: any, n: number) => { if (n === 1) throw paid('出图下载失败', true, 1); if (input.asked) throw Object.assign(new Error('图做好了，但平台给的下载地址已经失效'), { maybePaid: true, images: 0 }) } })
  assert.deepEqual([job.status, job.usage.images, log.draws.map((item) => item.asked?.taskId)], ['done', 2, [undefined, 'g1', undefined]])

  // 视频同理：地址失效不自动再买，「再做一次」重新出；密钥不对马上停，任务留着
  const takes = async (engine: Record<string, any>) => (await go({ ...one, engine }))
  const dead = async () => { throw new Error('视频下载失败 HTTP 404') }
  job = await takes({ download: dead })
  assert.deepEqual([job.status, log.subs.length], ['failed', shared.TAKES_PER_SHOT])
  setup({ ...one })
  await service.retry(job.id)
  job = await ended(job.id)
  assert.deepEqual([job.status, log.subs.length], ['done', shared.TAKES_PER_SHOT], job.error)
  job = await takes({ queryVideo: async () => { throw new Error('HTTP 401') } })
  assert.deepEqual([job.status, log.subs.length], ['failed', shared.TAKES_PER_SHOT])
  setup({ ...one })
  await service.retry(job.id)
  assert.deepEqual([(await ended(job.id)).status, log.subs.length], ['done', 0])
  // 说不准收没收到、又没有任务号：占次数，最多 3 张
  job = await go({ ...one, draw: () => { throw new Error('出图超时') } })
  assert.deepEqual([job.status, log.draws.length, job.usage.images], ['failed', shared.MAX_IMAGE_TRIES, shared.MAX_IMAGE_TRIES])
  console.log('viral-shoot-review smoke OK')
}

main().finally(() => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 库文件还占着，留给系统清理 */ } }).then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
