/**
 * 首帧图：该拦的拦、不影响卖货的小事不作废、几张图是同一件、只差一处就在原图上改、互不相干的检查同时问。
 * 例子是 2026-12-23 真出过的（A-34、A-36、A-277、A-285、D-16）。看图、出图都是本机假的，不花钱。
 * 运行：npx tsx test/viral-shoot-firstframe.smoke.ts
 */
import { isPair, pairDiffers } from './viral-shoot-pair-fake'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'

const root = mkdtempSync(join(tmpdir(), 'viral-first-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  /** 六项都答；没提到的算一样 */
  const builds = (...over: any[]) => ['connection', 'place', 'thickness', 'outline', 'added', 'proportion'].map((what) => over.find((item) => item.what === what) ?? { what, shape: 'same' })
  const facts = await import('../src/shared/viralFacts')
  const shared = await import('../src/shared/viralShoot')
  const { cloneRepo } = await import('../src/main/modules/clone/repo')
  const { viralEngine: engine, setViralDrawForTest } = await import('../src/main/modules/viral-shoot/engine')

  // ---- 构图小事放行，真毛病照拦
  const taste = (reason: string, fault?: string) => Boolean(shared.viralSceneTaste({ ok: false, reason, ...(fault ? { fault } : {}) }))
  for (const line of ['Raise the neckline so its edge sits closer to the pendant.', 'Reframe the shot a little lower.', 'The crop is too tight.']) assert.equal(taste(line, 'framing'), true, line)
  assert.equal(taste('Reframe the shot so the neckline is not so far below the pendant.'), true, 'D-16 真出过的那句')
  assert.equal(taste('Raise the neckline closer to the pendant.', 'bare'), true, '归错了类，理由还是小事')
  for (const [line, fault] of [
    ['The low neckline shows cleavage.', 'bare'], ['Bare shoulders are visible in the frame.', 'framing'], ['A finger covers the pendant.', 'covered'], ['There are two necklaces in the frame.', 'framing'],
    ['The hand has six fingers.', 'hand'], ['The pendant lies on the cloth.', 'on_cloth'], ['Remove the caption text at the centre.', undefined], ['The hair is another colour.', 'person'],
  ] as const) assert.equal(taste(line, fault), false, line)

  // ---- 尖角、花瓣数得准；视频里会糊，照旧放宽
  const star = [{ part: 'pointed tip of the star', count: 5, made: 'metal' as const }]
  const six = facts.parseViralLook({ parts: [{ n: 1, clear: true, count: 6, made: 'metal' }], extra: [] }, star)!
  assert.equal(facts.viralLookDiffs(six, star, undefined, 'earring', true).length, 1, 'A-36：五个角画成六个')
  assert.equal(facts.viralLookDiffs(six, star).length, 0)
  const placed = (shape: string) => facts.parseViralInventory({ facts: [{ part: 'star', count: 1, made: 'metal', shape, box: { left: 400, top: 400, right: 600, bottom: 600 } }] }, 'necklace')
  assert.doesNotMatch(JSON.stringify(facts.matchInventories(placed('five-pointed star'), placed('four-pointed star'), 'necklace').sure), /pointed/, '几个角两家说法不同：不拿它卡画面')
  assert.match(JSON.stringify(facts.matchInventories(placed('five-pointed star'), placed('5 points'), 'necklace').sure), /five-pointed/)

  // ---- 男款换成男生，别的一个字不动
  const { titleWearer, fitWearer, MAN_PERSON } = await import('../src/shared/viralWearer')
  for (const [title, want] of [
    ['耳钉男士养耳洞耳环气质酷素圈耳扣2026新款爆款潮男耳饰', 'man'], ['Khuyên tai nam bạc', 'man'], ["Men's hoop", 'man'], ['Bông tai nam nữ', 'any'], ['Women earrings', 'any'], ['男女同款', 'any'],
    ['Khuyên tai nam châm', undefined], ['Hàng Việt Nam', undefined], ['A-291', undefined], ['Bông tai ornament', undefined],
    ['Bông tai tráng men', undefined], ['Vòng phủ men xanh', undefined], ['Hang Viet Nam', undefined], ['Việt-Nam', undefined], ['Việt  Nam', undefined], ['Vietnam', undefined], ['Khuyên 2 nam 1', undefined], ['Đá Nam Hồng', undefined],
    ['项链 送男友', undefined], ['男友风耳环', undefined], ['男朋友送的项链', undefined], ['Quà nam tặng bạn gái', 'any'], ['Chain for men', 'man'], ['Men’s chain', 'man'], ['Nhẫn nam', 'man'],
  ] as const) assert.equal(titleWearer([title]), want, title)
  assert.equal(fitWearer(undefined, 'She wears it on her ear.'), 'She wears it on her ear.')
  const manShot = { id: 's1', startSec: 0, endSec: 3, frameSec: 1, action: 'turn' as const, setup: 1, framing: '', motion: '', faceVisible: false }
  for (const kind of ['earring', 'necklace', 'bracelet', 'ring'] as const) {
    const input = { shot: manShot, card: { suitable: true, reason: '', summary: '', person: MAN_PERSON, room: 'r', captions: [], shots: [] }, design: 'hoop', mm: 11, hasPose: true, hasMaster: true, productImages: 2, kind }
    for (const text of [shared.viralImagePrompt(input), shared.viralVideoPrompt({ shot: manShot, design: 'hoop', kind })]) assert.doesNotMatch(fitWearer('man', text, false), /\b(she|her|woman|girl)\b|almond|slim long|manicure/i, kind)
  }

  // ---- 位置、粗细、多出来的件都单独问
  const prompt = facts.viralShapePrompt(star, [], 'earring', [], 'fixed straight on', true)
  for (const what of ['connection', 'place', 'thickness', 'outline', 'added', 'proportion']) assert.match(prompt, new RegExp(`what "${what}"`))
  assert.match(prompt, /SIBLING/)
  const shapes = (build: object[], sibling?: object) => facts.parseViralShapes({ tiles: [], standouts: [], build: builds(...build), ...(sibling ? { sibling } : {}) }, [])!
  assert.match(facts.viralShapeFaults(Array(2).fill(shapes([{ what: 'added', real: '', shape: 'different', seen: 'a round disc behind' }])), star).join(), /no such part.*a round disc behind/)
  assert.deepEqual(facts.viralShapeFaults([shapes([{ what: 'place', real: 'on the outer face', shape: 'different', seen: 'inside' }]), shapes([{ what: 'thickness', real: 'fine wire', shape: 'different', seen: 'tube' }])], star), [], '两家说的不是同一样，不算')
  assert.equal(facts.viralShapeFaults([shapes([{ what: 'place', real: 'on the outer face', shape: 'different', seen: 'inside the hoop' }]), shapes([{ what: 'added', real: '', shape: 'different', seen: 'a metal wedge' }])], star).length, 1, 'A-34：同一处毛病归在不同的类，也算')
  assert.equal(facts.viralShapesFine(shapes([], { shape: 'different', seen: 'thicker hoop', nearer: 'new' })), true, '新的更像真的，不照旧的打回')

  // ---- 漏答不能当成没毛病
  assert.equal(facts.parseViralLook({ parts: [], extra: [] }, star), null, '清单有东西，却一样没答')
  assert.equal(facts.parseViralLook({ parts: [{ n: 1, clear: true, made: 'metal' }], extra: [] }, star), null, '看清了却没给数')
  assert.ok(facts.parseViralLook({ parts: [{ n: 1, clear: false }], extra: [] }, star), '看不清也是回答')
  assert.ok(facts.parseViralLook({ parts: [], extra: [] }, []))
  const full = { tiles: [{ n: 1, shape: 'same' }], standouts: [{ what: 'x', shape: 'same' }], build: builds(), sibling: { shape: 'same' } }
  const parsed = (over: object) => facts.parseViralShapes({ ...full, ...over }, [0], { standouts: true, sibling: true })
  assert.ok(parsed({}))
  for (const over of [{ tiles: [] }, { tiles: [{ n: 1 }] }, { standouts: [] }, { standouts: [{ what: 'x' }] }, { build: [] }, { build: builds().slice(1) }, { build: builds({ what: 'place' }) }, { sibling: undefined }]) assert.equal(parsed(over), null, JSON.stringify(over).slice(0, 80))
  assert.ok(facts.parseViralShapes({ standouts: [], build: builds() }, []), '商品图上本来就没有凸出件，空着是对的')

  // ---- 真的看图流程
  type Asked = { prompt: string; model: string; at: number; done: number }
  /** 机器忙的时候压图要几百毫秒：看「同时问」时让假平台答慢点 */
  let slow = 900
  const asked: Asked[] = []
  let answer: (prompt: string, model: string) => any = () => ({})
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk)).on('end', async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const parts: any[] = body.messages.at(-1).content
      const item = { prompt: parts.flatMap((part) => (part.text ? [part.text] : [])).join('\n'), model: String(body.model), at: Date.now(), done: 0 }
      asked.push(item)
      await wait(/^Measure this photo/.test(item.prompt) && slow > 1000 ? 4000 : slow)
      item.done = Date.now()
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(isPair(item.prompt) ? pairDiffers : answer(item.prompt, item.model)) } }] }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cloneRepo.getCredentials = async () => ({ grsaiApiKey: 'test', grsaiHost: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }) as never
  const is = { scene: /Expected in Image 1/, place: /"banned"/, design: /enlarged cut-out/, count: /^Close-up of/, shape: /STANDOUTS: on the real picture/ }
  const same = { tiles: [], standouts: [], build: builds() }
  const good = (prompt: string): any => {
    if (is.scene.test(prompt)) return { earrings: 1, ok: true, reason: 'ok', fault: 'none', box: [400, 400, 600, 520] }
    if (is.place.test(prompt)) return { place: true, light: true, clutter: true, copy: false, same: [], banned: [] }
    if (is.design.test(prompt)) return { same: true, reason: 'ok' }
    if (is.count.test(prompt)) return { parts: [{ n: 1, clear: true, count: 5, made: 'metal' }], extra: [] }
    if (is.shape.test(prompt)) return same
    if (/^Measure this photo/.test(prompt)) return { earring: [[500, 400], [560, 400]], ear: null, fingers: [[[500, 300], [500, 420]]] }
    return {}
  }
  const photo = join(root, 'photo.png')
  const still = join(root, 'still.png')
  await sharp({ create: { width: 600, height: 600, channels: 3, background: '#334455' } }).png().toFile(photo)
  await sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#c8aa9b' } }).png().toFile(still)
  const kit = { images: [photo, photo], design: 'gold star stud', facts: star }
  const shot = { id: 's1', startSec: 0, endSec: 3, frameSec: 1, action: 'worn' as const, setup: 1, framing: '', motion: '', faceVisible: true }
  const check = async (over: (prompt: string) => unknown, extra: object = {}) => {
    asked.length = 0
    answer = (prompt) => over(prompt) ?? good(prompt)
    return await engine.checkImage({ shot, kit, imagePath: still, ...extra })
  }
  const of = (rule: RegExp) => asked.filter((item) => rule.test(item.prompt))
  assert.equal((await check(() => undefined)).ok, true)
  const overlap = (a: Asked, b: Asked) => a.at < b.done && b.at < a.done
  assert.ok(overlap(of(is.scene)[0]!, of(is.place)[0]!), '人和背景同时问')
  assert.ok(overlap(of(is.count)[0]!, of(is.shape)[0]!), '数量、形状同时问')
  assert.ok(of(is.design)[0]!.at >= Math.max(of(is.count)[0]!.done, of(is.shape)[0]!.done), '整体像不像放最后')
  assert.deepEqual([is.scene, is.place, is.design, is.count, is.shape].map((rule) => of(rule).length), [1, 1, 1, 1, 1], '一项都没少')
  // 参考确认是男生戴的才照男生查；描述里有 men's shirt 不算，别的品类不算
  const asMan = async (extra: object) => { await check(() => undefined, extra); return of(is.scene).some((item) => /must be a MAN/.test(item.prompt)) }
  assert.deepEqual([await asMan({ presenter: 'man' }), await asMan({ person: "a young adult, wearing an oversized men's shirt" }), await asMan({ presenter: 'man', kind: 'necklace' })], [true, false, false])

  slow = 20
  assert.equal((await check((prompt) => (is.scene.test(prompt) ? { ...good(prompt), ok: false, reason: 'The neckline is too far from the jewelry.', fault: 'framing' } : undefined))).ok, true)
  const hand = await check((prompt) => (is.scene.test(prompt) ? { ...good(prompt), ok: false, reason: 'The hand has six fingers.', fault: 'hand' } : undefined))
  assert.deepEqual([hand.ok, hand.edit, of(is.design).length + of(is.count).length + of(is.shape).length], [false, undefined, 0], '人不对：款式不再问，也不在这张上改')

  // 笼统说少一颗，逐件数却清清楚楚：以数出来的为准。说花样不对的照样打回
  const blame = (kind: string) => (prompt: string) => (is.design.test(prompt) ? { same: false, kind, count_difference: 3, reason: `wrong ${kind}` } : undefined)
  assert.equal((await check(blame('stone_count'))).ok, true)
  assert.deepEqual([(await check(blame('motif'))).reason, (await check(blame('extra_part'))).ok], ['wrong motif', false])
  // 便宜的那个什么都说一样：先问看得准的，不能被它放过去
  asked.length = 0
  answer = (prompt, model) => (is.shape.test(prompt) && model === 'gpt-6.2-sol' ? { ...same, build: builds({ what: 'thickness', real: 'fine wire', seen: 'thick tube', shape: 'different' }) } : good(prompt))
  const strict = await engine.checkImage({ shot, kit, imagePath: still })
  assert.match(strict.reason, /thick tube/)
  assert.equal(of(is.design).length, 0, '形状已经查出毛病：整体像不像不再花钱问')
  assert.deepEqual([...of(is.shape), ...of(is.place)].map((item) => item.model), ['gpt-6.2-sol', 'gpt-6.2-sol', 'gpt-6.2-sol'])
  const both = await check((prompt) => blame('missing_part')(prompt) ?? (is.count.test(prompt) ? { parts: [{ n: 1, clear: true, count: 3, made: 'metal' }], extra: [] } : undefined))
  assert.match(both.reason, /pointed tip of the star/)
  assert.doesNotMatch(both.reason, /wrong missing_part/, '数出来的说清楚了，不再加一句打架的')
  assert.equal(of(is.design).length, 0, '数量已经查出毛病：整体像不像不再花钱问')
  assert.equal(both.edit, true, '只差一处：在这张上改')
  assert.equal((await check((prompt) => (is.shape.test(prompt) ? {} : undefined))).noAnswer, true, '有一项没答，不能当合格')

  // 同一条片子里已经定稿的那张：粗细变了要拦；作废的旧图不拿来比
  const master = join(root, 'master.png')
  for (const end of ['', '.check.jpg', '.zoom.jpg']) await sharp(still).resize(300).toFormat('jpeg').toFile(master + end)
  const thick = (prompt: string) => (is.shape.test(prompt) && /SIBLING/.test(prompt) ? { ...same, sibling: { seen: 'thick tube instead of thin wire', shape: 'different', nearer: 'approved' } } : undefined)
  assert.match((await check(thick, { masterPath: master, approved: true })).reason, /very same piece.*thick tube/)
  assert.equal((await check(thick, { masterPath: master })).ok, true)

  // ---- 量大小和检查同时做；改图用编辑的话，只给那张和商品图
  let task: any
  let draws = 0
  setViralDrawForTest(async (input: any) => {
    task = input
    draws += 1
    await input.onTask?.({ taskId: `d${draws}`, model: 'fake' })
    await sharp(still).toFile(input.outputPath)
    return { model: 'fake' }
  })
  const card = { suitable: true, reason: '', summary: '', person: 'p', room: 'r', captions: ['a'], shots: [shot] }
  const make = (name: string, extra: object = {}) => engine.makeImage({ shot, card, kit: { ...kit, mm: 12 }, referencePath: '', outPath: join(root, `${name}.png`), ...extra } as never)
  asked.length = 0
  answer = good
  slow = 1500
  const made = await make('early', { check: {} })
  assert.equal((await made.checking)!.ok, true)
  assert.ok(overlap(asked.find((item) => /^Measure this photo/.test(item.prompt))!, of(is.scene)[0]!), '量大小时已经在检查')
  assert.equal(of(is.scene).length, 1, '大小没动过，不重复查')
  slow = 20
  assert.equal((await make('plain')).checking, undefined)
  // 量出来太大，但人已经画坏了：不花钱改小
  draws = 0
  answer = (prompt) => (is.scene.test(prompt) ? { ...good(prompt), ok: false, reason: 'The hand has six fingers.', fault: 'hand' } : /^Measure this photo/.test(prompt) ? { earring: [[300, 400], [600, 400]], ear: null, fingers: [[[500, 300], [500, 420]]] } : good(prompt))
  const huge = await make('huge', { check: {} })
  assert.ok(draws <= 3 && (huge.tooBig || (await huge.checking)?.ok === false))
  // 挂绳：多出来的珠子颜色、位置说得不一样，不是同一颗
  const beads = (kind: 'phone_strap' | 'earring') => {
    let nth = 0
    return check((prompt) => (is.count.test(prompt) ? { parts: [{ n: 1, clear: true, state: 'there', count: 5, made: 'metal' }], extra: [(nth += 1) === 1 ? 'loose pink bead on the left' : 'loose green ball in the fingers'] } : /Expected in Image|from one end|whole/i.test(prompt) && !is.shape.test(prompt) && !is.design.test(prompt) ? { ...good(prompt), pieces: 1, products: 1, ok: true, seen: true } : undefined), { kind })
  }
  assert.match((await beads('earring')).reason, /bead/)
  assert.doesNotMatch((await beads('phone_strap')).reason, /bead/)
  // 不许再花钱：只画了一张，不改小；许花的话改小那张也报任务号，带着改之前那张
  const big = (prompt: string) => (/^Measure this photo/.test(prompt) ? { earring: [[300, 400], [600, 400]], ear: null, fingers: [[[500, 300], [500, 420]]] } : good(prompt))
  answer = big
  draws = 0
  let left = 1
  let bounced = 0
  await make('capped', { pay: { take: () => (left > 0 ? (left -= 1, true) : (bounced += 1, false)), back: () => undefined } })
  assert.deepEqual([draws, bounced > 0], [1, true])
  const sent: any[] = []
  await make('shrunk', { pay: { take: () => true, back: () => undefined }, onTask: async (item: any) => void sent.push(item) })
  assert.ok(sent.length > 1 && !sent[0].base && sent.slice(1).every((item) => item.base === join(root, 'shrunk.png')))
  answer = good
  await make('fix', { fixFrom: still, retryReason: 'the star must have 5 tips' })
  assert.deepEqual(task.imagePaths, [still, photo, photo])
  assert.match(task.prompt, /^Edit image 1\.[\s\S]*the star must have 5 tips/)
  await make('gone', { fixFrom: join(root, 'no.png'), retryReason: 'x' })
  assert.doesNotMatch(task.prompt, /^Edit image 1/, '那张没了就整张重画')

  // ---- 怎么连：核过的才写；没核成就不写（D-16）
  let settled: object = { build: 'the chain sides meet at the round stone' }
  const zone = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
  answer = (prompt) => {
    if (/Earlier looks wrote these notes/.test(prompt)) return settled
    if (/that a shopper can count/.test(prompt)) return { facts: [{ part: 'star', count: 1, made: 'metal', shape: 'star', box: zone(400, 400, 600, 600) }], overall: 'A fine chain.', build: 'they descend in sequence' }
    if (/tight box around/.test(prompt)) return { box: zone(300, 300, 700, 700) }
    return {}
  }
  const necklace = { id: 'n', name: 'D-16', type: 'necklace', realSizeMm: 16, coverImagePath: photo, images: [], productAnalysis: {} } as never
  // 挂绳没填尺寸：不用 AI 估的毫米数，也不去问
  asked.length = 0
  const settledAnswer = answer
  answer = () => ({ design: 'a beaded strap', mm: 40 })
  assert.equal((await engine.productKit({ ...(necklace as object), name: 'P-1', type: 'phone_strap', realSizeMm: undefined, productAnalysis: { summary: 'about 40 mm long' } } as never, join(root, 'p1'), 'phone_strap')).mm, undefined)
  assert.ok(!asked.some((item) => item.prompt === shared.viralMeasurePrompt('phone_strap')))
  answer = settledAnswer
  const known = await engine.productKit(necklace, join(root, 'n1'), 'necklace', true)
  assert.match(`${known.build} ${known.design}`, /meet at the round stone[\s\S]*meet at the round stone/)
  assert.doesNotMatch(known.design, /descend in sequence/)
  settled = {}
  assert.equal(known.wearer, undefined)
  const manKit = await engine.productKit({ ...(necklace as object), name: 'Dây chuyền nam' } as never, join(root, 'n3'), 'necklace')
  assert.equal(manKit.wearer, 'man', '同一张图，标题写了男款')
  assert.equal((await engine.productKit(necklace, join(root, 'n2'), 'necklace', true)).build, undefined)
  server.close()

  // ---- 流程：第一张不合格，一张在原图上改、一张重画；先合格的先用，总数封顶，花的都记上
  const { viralShootService: service, setViralShootTestDependencies, resetViralShootForTest } = await import('../src/main/modules/viral-shoot/service')
  const reference = join(root, 'r.mp4')
  writeFileSync(reference, 'v')
  const inputs: any[] = []
  let judged = 0
  let hold = 0
  let verdict: (input: any, nth: number) => any = () => ({ ok: true, reason: '', bottom: 0.5 })
  let captionsDone = 0
  let cardShots: any[] = [shot]
  let greedy: undefined | ((input: any, submit: () => Promise<void>) => Promise<number | void>)
  let firstDrawn = 0
  setViralShootTestDependencies({ pollMs: 1, waitUnitMs: 200, listProducts: async () => [{ id: 'e', name: 'A-1', type: 'earring' }] as never, engine: {
    readyProduct: async (product: any) => ({ product, photoSmall: false }), productFiles: async () => [], productKit: async () => ({ images: ['a', 'b'], design: 'd' }),
    checkCaptions: async (input: any) => (await wait(60), captionsDone = Date.now(), { ok: true, captions: input.captions, reason: '' }),
    readCard: async () => ({ ...card, shots: cardShots }),
    makeImage: async (input: any) => {
      inputs.push(input)
      firstDrawn ||= Date.now()
      const nth = inputs.length
      // 和真的一样：先问能不能花，平台一收下就报任务号；带着任务号来的只回查
      let images = 0
      const submit = async () => {
        if (images || input.asked) return
        if (!input.pay.take()) throw Object.assign(new Error('到顶了'), { images: 0, maybePaid: false, noPay: true })
        images = 1
        await input.onTask({ taskId: `g${nth}`, model: 'm' })
      }
      if (inputs[0] !== input && greedy) await greedy(input, submit)
      await submit()
      if (inputs[0] === input && greedy) images += (await greedy(input, submit)) || 0
      await wait(nth === 3 ? hold : 3)
      writeFileSync(input.outPath, 'i')
      return { tooBig: false, images }
    },
    checkImage: async (input: any) => verdict(input, (judged += 1)),
    videoModels: async () => ['m'], submitVideo: async () => 't', queryVideo: async () => ({ status: 'succeeded', url: 'u' }), download: async (_: string, path: string) => writeFileSync(path, 'v'),
    checkVideo: async () => (await wait(80), { same: true, confidence: 0.9, reason: '' }), compose: async (input: any) => writeFileSync(input.outPath, 'f'), checkFinal: async () => [], clipSeconds: async () => 5,
  } as never })
  const ended = async (id: string) => {
    for (let i = 0; i < 800; i += 1) {
      const job = (await service.list()).find((item) => item.id === id)!
      if (['done', 'failed', 'review'].includes(job.status)) return job
      await wait(5)
    }
    throw new Error('等太久')
  }
  const go = async (next: typeof verdict, holdMs = 3) => {
    inputs.length = judged = firstDrawn = captionsDone = 0
    hold = holdMs
    verdict = next
    return await ended((await service.create({ referencePath: reference, productId: 'e', autoStart: true })).id)
  }
  const bad = { ok: false, reason: 'the star must have 5 tips', edit: true }
  let job = await go((_input, nth) => (nth === 1 ? bad : { ok: true, reason: '', bottom: 0.5 }), 40)
  assert.deepEqual([job.status, inputs.length, judged, job.usage.images, Object.keys(job.images)], ['done', 3, 2, 3, ['1']], '没用上的那张只记账、不检查')
  assert.equal(job.images['1']!.tries, 3)
  assert.deepEqual([inputs[1].fixFrom, inputs[2].fixFrom], [inputs[0].outPath, undefined], '一张改、一张重画')
  assert.ok(firstDrawn < captionsDone, '出第一张时同时核对字幕')
  // 重画那张先合格
  job = await go((input) => (/b\.png$/.test(input.imagePath) ? { ok: true, reason: '', bottom: 0.5 } : bad))
  assert.match(job.images['1']!.path!, /b\.png$/)
  assert.deepEqual([job.status, Object.keys(job.images), job.usage.images], ['done', ['1'], 3])
  // 都不合格：正好三张
  job = await go(() => bad)
  assert.deepEqual([job.status, inputs.length, job.usage.images, Object.keys(job.images), job.images['1']!.tries], ['failed', 3, 3, ['1'], 3])
  // 两张画好、检查到一半关了软件：接着查，不重画
  let stuck = true
  inputs.length = judged = 0
  hold = 3
  verdict = (_input, nth) => (nth === 1 ? bad : stuck ? new Promise(() => undefined) : { ok: true, reason: '', bottom: 0.5 })
  const { id } = await service.create({ referencePath: reference, productId: 'e', autoStart: true })
  while (judged < 3) await wait(3)
  resetViralShootForTest()
  stuck = false
  job = await ended(id)
  assert.deepEqual([job.status, inputs.length, job.usage.images, Object.keys(job.images)], ['done', 3, 3, ['1']])
  assert.ok(readFileSync(job.images['1']!.path!, 'utf8'))
  // ---- 换过更好画的画面：只换一次、最多再画一张；花的钱不超过界面上写的上限
  const two = [{ ...shot, action: 'turn' as const }, { ...shot, id: 's2', startSec: 3, endSec: 6, setup: 2, action: 'rest' as const }]
  cardShots = two
  job = await go((input) => (input.shot.setup === 1 ? { ok: true, reason: '', bottom: 0.5 } : bad))
  const second = inputs.filter((input) => input.shot.setup === 2)
  assert.deepEqual([second.length, job.images['2']!.tries, job.images['2']!.swapped], [4, 3, true], '三张加换画面后的一张')
  assert.notEqual(second[3].shot.action, second[0].shot.action)
  assert.ok(job.usage.images <= shared.viralShootEstimate({ ...card, shots: two }).maxImages)
  cardShots = [shot]

  // ---- 背景逐件一样：只多画一张、只换物件；没更好也不判失败，标出来给发布前的人看
  const twin = { ok: true, reason: '', bottom: 0.4, alike: `${shared.COPIED_PLACE} (glass): x` }
  job = await go((_input, nth) => (nth === 1 ? twin : { ok: true, reason: '', bottom: 0.5 }))
  assert.deepEqual([job.status, inputs.length, inputs[1].fixFrom, job.nearCopy, job.images['1']!.path], ['done', 2, inputs[0].outPath, undefined, inputs[1].outPath])
  assert.match(inputs[1].retryReason, /same ones as in the reference/)
  job = await go(() => twin)
  assert.deepEqual([job.status, inputs.length, job.nearCopy!.why, typeof job.nearCopy!.at], ['done', 2, shared.NEAR_COPY, 'number'])
  job = await go((_input, nth) => (nth === 1 ? twin : bad))
  assert.deepEqual([job.status, inputs.length, job.images['1']!.path, job.bottoms!['1'], Boolean(job.nearCopy)], ['done', 2, inputs[0].outPath, 0.4, true], '改坏了：用原来那张')
  job = await go((_input, nth) => (nth === 1 ? bad : twin))
  assert.deepEqual([job.status, inputs.length, Boolean(job.nearCopy)], ['done', 3, true], '次数用完：不再画')
  // 跑偏：照普通不合格重画，三张封顶
  job = await go(() => ({ ok: false, reason: `${shared.DRIFTED_PLACE}: wrong is the light` }))
  assert.deepEqual([job.status, inputs.length, job.nearCopy], ['failed', 3, undefined])

  // ---- 出图总数封顶：改小也算
  let refused = 0
  greedy = async (input) => {
    let paid = 0
    for (let i = 0; i < 9; i += 1) {
      if (!input.pay.take()) { refused += 1; continue }
      paid += 1
      await input.onTask({ taskId: `extra${i}`, model: 'm', base: input.outPath })
    }
    return paid
  }
  job = await go(() => bad)
  greedy = undefined
  assert.deepEqual([job.usage.images, refused > 0, job.status], [6, true, 'failed'], '耳环每张可以再放大重画一次')
  assert.match(job.error!, /次数已经用到上限/)

  // ---- 一张合格以后，另一张不许再花钱
  let late: boolean | undefined
  greedy = async (input) => { if (/b\.png$/.test(input.outPath)) {
    // 等另一张合格、记下来以后再问
    for (let i = 0; i < 400 && !(await service.list())[0]?.images['1']?.path; i += 1) await wait(5)
    late = input.pay.take()
  } }
  job = await go((_input, nth) => (nth === 1 ? bad : { ok: true, reason: '', bottom: 0.5 }))
  while (late === undefined) await wait(5)
  greedy = undefined
  assert.deepEqual([job.status, late], ['done', false])

  // ---- 两张一起画、平台刚收下就关了软件：重启按任务号回查，不重画、不误报试了 3 次，花费不多不少
  const crash = async (stage: 'before' | 'after') => {
    inputs.length = judged = 0
    verdict = (_input, nth) => (nth === 1 ? bad : { ok: true, reason: '', bottom: 0.5 })
    let dead = true
    greedy = async (input, submit) => {
      if (!dead || inputs.length === 1) return
      if (stage === 'after') await submit()
      await new Promise(() => undefined)
    }
    const made = await service.create({ referencePath: reference, productId: 'e', autoStart: true })
    while (inputs.length < 3) await wait(3)
    await wait(60)
    const mid = (await service.list()).find((item) => item.id === made.id)!
    dead = false
    resetViralShootForTest()
    greedy = undefined
    return { mid, job: await ended(made.id) }
  }
  let back = await crash('after')
  assert.deepEqual([back.mid.usage.images, back.mid.images['1']!.asked?.taskId, back.mid.images['1b']!.asked?.taskId], [3, 'g2', 'g3'], '一收下就记任务号和花费')
  assert.deepEqual([back.job.status, inputs.slice(3).map((input) => input.asked?.taskId), back.job.usage.images], ['done', ['g2', 'g3'], 3])
  back = await crash('before')
  assert.deepEqual([back.mid.usage.images, back.mid.images['1']!.tries, back.mid.images['1b']!.tries], [1, 1, 0], '还没交出去的不算次数')
  assert.deepEqual([back.job.status, back.job.usage.images, back.job.images['1']!.tries <= 3], ['done', 3, true])
  console.log('viral-shoot-firstframe smoke OK')
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    try { rmSync(root, { recursive: true, force: true }) } catch { /* 留给系统清理 */ }
    process.exit()
  })
