/**
 * 剧情创意的引擎：整理 AI 写的点子和分镜、时间安排、台词比对、检查、出图出视频的参数、真的合成一条片子。
 * 平台全是本机假的，不花钱。
 * 运行：npm test -- story-video-engine
 */
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { StoryCast, StoryShot, StoryTake } from '../src/shared/storyVideo'

const root = mkdtempSync(join(tmpdir(), 'story-engine-'))
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = join(root, 'data')

const row = (over: any = {}) => ({ scene: '她打开衣柜', cast: ['p1'], product: 'none', seconds: 3.5, line: { speaker: 'p1', text: 'Cái gì đây?', zh: '这是什么？' }, imagePrompt: '[p1] stands at an open wardrobe in a warm bedroom', videoPrompt: '[p1] pulls out the box. Slow push-in.', ...over })
const close = (over: any = {}) => row({ scene: '项链近景', cast: [], product: 'close', line: null, imagePrompt: 'The necklace lies in an open velvet box on a table', ...over })
const cast = [
  { key: 'p1', name: '妻子', look: '温柔', prompt: 'Vietnamese woman aged 28, long black hair, cream cardigan, bedroom background', gender: 'female' },
  { key: 'p2', name: '丈夫', look: '老实', prompt: 'Vietnamese man aged 31, short hair, blue shirt, hallway background', gender: 'male' },
]
const script = (shots: any[], over: any = {}) => ({ productLook: 'a silver swan pendant', cast, shots, ...over })

async function main() {
  const { similarity, speechSeconds, LINE_MATCH } = await import('../src/main/modules/story-video/words')
  const { normalizeIdeas, normalizeScript, fitSeconds, foreignLine } = await import('../src/main/modules/story-video/plan')
  const { planClips, planCaptions, splitCaption } = await import('../src/main/modules/story-video/timeline')
  const { parseHeard, nearSilent } = await import('../src/main/modules/story-video/hear')
  const { setStoryDepsForTest, plainError } = await import('../src/main/modules/story-video/deps')
  const { setNarrateWaitForTest, narrate } = await import('../src/main/modules/story-video/narrate')
  const { storyEngine: engine, submitError } = await import('../src/main/modules/story-video/engine')
  const { captionY, coverShot } = await import('../src/main/modules/story-video/compose')
  const { cropAt, boxOf } = await import('../src/main/modules/story-video/checks')
  const { runFfmpeg } = await import('../src/main/modules/ffmpeg/runner')
  const { probeMedia } = await import('../src/main/modules/ffmpeg/probe')

  // ---- 台词比对：声调、标点不计较，说错、漏一半要抓到
  assert.equal(similarity('Có chứ. Em tự tặng cho mình.', 'co chu em tu tang cho minh'), 1)
  assert.ok(similarity('Ôi, nhẫn đẹp quá! Chị mua ở đâu vậy?', 'Ôi nhẫn đẹp quá, chị mua đâu vậy') > 0.85)
  assert.ok(similarity('Có chứ. Em tự tặng cho mình.', 'Xin chào các bạn hôm nay') < LINE_MATCH)
  assert.ok(similarity('Có chứ. Em tự tặng cho mình.', 'Có chứ') < LINE_MATCH)
  assert.equal(similarity('', 'abc'), 0)

  // ---- 点子
  const idea = (title: string, over = {}) => ({ title, hook: '开头', twist: '反转', product: '项链', shots: 9, seconds: 60, people: 7, ...over })
  const ideas = normalizeIdeas({ ideas: [idea('首饰盒'), idea('首饰盒！'), idea('旧的'), idea('Swan'), idea('前任', { shots: null, seconds: 'x', people: 0 })] }, 'drama', ['旧的'])
  assert.deepEqual(ideas.map((one) => [one.title, one.shots, one.seconds, one.people]), [['首饰盒', 6, 25, 3], ['前任', 5, 20, 1]])
  assert.equal(normalizeIdeas(null, 'drama', []).length, 0)

  // ---- 分镜
  const brief = { kind: 'drama' as const, voice: 'speak' as const, language: 'vi' }
  const good = normalizeScript(script([row({ cast: [] }), row({ line: { speaker: 'p2', text: 'Quà cho em.', zh: '给你的' }, imagePrompt: 'P2 stands in the doorway of the bedroom' }), close({ line: { speaker: 'p1', text: 'Đẹp quá!', zh: '真美' } }), row({ product: 'seen', line: null })]), brief)
  assert.deepEqual(good.issues, [])
  const [s1, s2, s3, s4] = good.script!.shots
  const [wife, husband] = good.script!.cast
  assert.ok([wife!.id, husband!.id, s1!.id].every((id) => /^[a-z0-9]+$/i.test(id)))
  assert.equal(new Set(good.script!.shots.map((shot) => shot.id)).size, 4)
  assert.deepEqual(s1!.cast, [wife!.id], '提示词里提到的人自动算进镜头')
  assert.match(s2!.imagePrompt, new RegExp(`^\\[${husband!.id}\\] stands`))
  assert.deepEqual(s3!.line, { mode: 'caption', text: 'Đẹp quá!', zh: '真美' }, '近景没有脸，不能开口')
  assert.match(s3!.imagePrompt, /looks like this: a silver swan/)
  assert.ok(good.script!.shots.reduce((sum, shot) => sum + shot.seconds, 0) >= 15, '太短的加长')
  assert.equal(s4!.line, undefined)
  const problem = (shots: any[], over: any = {}, on: any = brief) => normalizeScript(script(shots, over), on).issues.join('\n')
  const four = [row(), row(), row(), close()]
  assert.equal(problem(four), '')
  assert.match(problem([row(), row(), row(), row()]), /"close"/)
  assert.match(problem([row(), close()]), /4-6 items/)
  assert.match(problem([row({ line: { speaker: 'p1', text: '这是什么', zh: '这是什么' } }), ...four.slice(1)]), /Vietnamese/)
  assert.match(problem([row({ line: { speaker: 'p1', text: Array(30).fill('đẹp').join(' '), zh: '长' } }), ...four.slice(1)]), /too long/)
  assert.match(problem(four, { cast: [{ ...cast[0], prompt: 'Vietnamese girl aged 15, long black hair, school yard' }] }), /adult/)
  assert.match(problem([...four.slice(0, 3), close({ product: 'morph', imagePrompt: 'Instead a glowing snowflake floats in the air' })]), /lastPrompt/)
  assert.match(problem(four.map((shot) => ({ ...shot, line: null }))), /has to speak/)
  const { youngWord } = await import('../src/main/modules/story-video/plan')
  for (const fine of ['their 5-year anniversary', "a vase of baby's breath", 'baby blue shirt', 'soft baby hairs', 'a minor smile', 'no children in the picture', 'without any kids or babies', 'woman aged 28', '31-year-old man']) assert.equal(youngWord(fine), '', fine)
  for (const [text, word] of [['a 15-year-old girl', '15-year-old'], ['girl aged 15', 'aged 15'], ['two children, no kids', 'children'], ['a teenager', 'teenager'], ['a baby in baby blue', 'baby'], ['a group of minors', 'minors']] as const) assert.equal(youngWord(text), word)
  assert.match(problem([row({ imagePrompt: '[p1] holds a toddler at an open wardrobe' }), ...four.slice(1)]), /take out "toddler"/)
  assert.match(normalizeScript('oops', brief).issues.join(), /cast/)
  const magic = normalizeScript({ cast: [], shots: [close({ product: 'morph', imagePrompt: 'A glowing snowflake floats above the finger', lastPrompt: 'A hand wears the ring in soft falling snow', line: { text: 'Nếu tuyết rơi...', zh: '如果下雪' } }), close()] }, { kind: 'creative', voice: 'speak', language: 'vi' })
  assert.deepEqual([magic.issues, magic.script!.shots[0]!.line!.mode, magic.script!.cast.length], [[], 'caption', 0])
  assert.equal(foreignLine('Anh ay da ve nha roi do', 'vi'), true)
  assert.equal(foreignLine('OK em', 'vi'), false)

  // ---- 念得完、总时长在范围里
  assert.ok(Math.abs(fitSeconds([8, 8, 8, 8], [5, 3, 3, 3], 'drama').reduce((a, b) => a + b, 0) - 25) < 0.5)
  assert.ok(fitSeconds([3, 3, 3, 3], [6, 0, 0, 0], 'drama')[0]! >= 6)
  assert.ok(fitSeconds([NaN, 0], [0, 0], 'creative').every((sec) => sec >= 2.4 && sec <= 8))
  assert.ok(speechSeconds('Có chứ. Em tự tặng cho mình.', 'vi') > 2.5 && speechSeconds('Có chứ. Em tự tặng cho mình.', 'vi') < 4)

  // ---- 时间安排
  const shot = (over: Partial<StoryShot> = {}): StoryShot => ({ id: 's1', scene: '', cast: [], product: 'none', seconds: 3, imagePrompt: '', videoPrompt: '', ...over })
  const say = { mode: 'speak' as const, speaker: 'p1', text: 'Có chứ. Em tự tặng cho mình.', zh: '有' }
  const tell = { mode: 'narrate' as const, text: 'Tôi tìm thấy hộp trang sức trong áo của chồng, nhưng không phải tặng tôi', zh: '我' }
  const items = [
    { shot: shot({ line: say }), sec: 4, heard: [{ from: 0.4, to: 0.9, text: 'Có chứ.' }, { from: 1.6, to: 3.4, text: 'Em tự tặng cho mình.' }] },
    { shot: shot({ line: tell }), sec: 4, voiceSec: 5 },
    { shot: shot({ product: 'morph', seconds: 4 }), sec: 10 },
    { shot: shot({ line: say }), sec: 10, heard: [{ from: 5, to: 7, text: say.text }] },
  ]
  const clips = planClips(items)
  assert.ok(Math.abs(clips[0]!.len - 3.75) < 0.05, '话说完才剪')
  assert.ok(clips[1]!.tempo > 1 && clips[1]!.tempo <= 1.12 && clips[1]!.len > 5 / 1.12 && clips[1]!.len > clips[1]!.use, '旁白更长：稍微加快，再定住最后一帧')
  assert.ok(clips[2]!.speed === 2 && Math.abs(clips[2]!.len - 5) < 0.05, '变身从头看到尾')
  assert.ok(clips[3]!.from === 4.5 && clips[3]!.from + clips[3]!.use >= 7.3, '晚开口的跳过前面')
  assert.ok(clips.every((clip, i) => !i || Math.abs(clip.start - clips[i - 1]!.start - clips[i - 1]!.len) < 0.001))
  const captions = planCaptions(items, clips)
  assert.deepEqual(captions.filter((one) => one.shot === 0).map((one) => one.text), ['Có chứ.', 'Em tự tặng cho mình.'])
  assert.ok(Math.abs(captions[1]!.from - 1.6) < 0.1, `第二句等停顿过了才出：${captions[1]!.from}`)
  assert.ok(captions.every((one, i) => one.to > one.from && (!i || one.from >= captions[i - 1]!.to - 0.001)), '不重叠')
  assert.ok(splitCaption(tell.text).every((line) => line.length <= 52) && splitCaption(tell.text).join(' ') === tell.text)
  assert.deepEqual(splitCaption('Chỉ 199.000 thôi. Dài 1.5 cm.'), ['Chỉ 199.000 thôi.', 'Dài 1.5 cm.'])
  assert.deepEqual(splitCaption('...và không tan'), ['...và không tan'])
  assert.ok(splitCaption('Sợi dây chuyền này dài khoảng chừng 1,5 xăng ti mét và rất là nhẹ').some((line) => line.includes('1,5')))
  assert.deepEqual(splitCaption('  '), [])
  assert.ok(splitCaption('ก'.repeat(100)).every((line) => line.length <= 52))
  assert.equal(captionY({ product: 'close', cast: [] }, []), 0.2)
  assert.equal(captionY({ product: 'close', cast: [] }, [[300, 100, 700, 300]]), 0.74, '商品在上面就放下面')
  assert.equal(captionY({ product: 'seen', cast: ['p1'] }, [[300, 650, 700, 740]]), 0.81)
  assert.equal(coverShot([shot(), shot({ product: 'seen', cast: ['a'] }), shot({ product: 'close' })]), 1)

  // ---- 听写
  assert.deepEqual(parseHeard('{"speech":false,"lines":[]}', 4), [])
  assert.deepEqual(parseHeard('{"speech":true,"lines":[{"start":1,"end":9,"text":"Có"},{"start":0,"end":1,"text":"[music]"}]}', 4), [{ from: 1, to: 4, text: 'Có' }])
  assert.deepEqual(parseHeard('{"speech":true,"lines":[{"start":"00:01","end":"0:02.5","text":"Có"},{"start":"3.1s","end":"00:00:04","text":"Em"}]}', 5), [{ from: 1, to: 2.5, text: 'Có' }, { from: 3.1, to: 4, text: 'Em' }])
  assert.equal(parseHeard('{"speech":true,"lines":[]}', 4), null)
  assert.equal(parseHeard('I cannot', 4), null)
  assert.deepEqual([nearSilent({ mean: -60, max: -42 }), nearSilent({ mean: -28, max: -6 }), nearSilent(null)], [true, false, true])

  // ---- 错误说人话，不带密钥
  const secret = plainError(new Error('HTTP 500 https://x.y Bearer sk-abc'), '分镜没画成')
  assert.equal(secret.message, '分镜没画成')
  assert.equal((plainError(Object.assign(new Error('timeout'), { maybePaid: true }), 'x') as any).maybePaid, true)
  assert.equal((submitError(new Error('小扳手 提交失败（HTTP 403）：E0006 当前服务受到访问限制')) as any).refused, true)
  assert.equal((submitError(Object.assign(new Error('fetch failed'), { maybePaid: true })) as any).unsure, true)
  const offline = submitError(new Error('connect ECONNREFUSED 1.2.3.4')) as any
  assert.deepEqual([offline.refused, offline.unsure], [undefined, undefined])

  // ---- 假平台
  const photo = join(root, 'product.jpg')
  await sharp({ create: { width: 900, height: 900, channels: 3, background: '#ddd' } }).jpeg().toFile(photo)
  const product = { id: 'x', name: 'Dây chuyền thiên nga', photos: [photo], kindLabel: '项链', sizeMm: 20 }
  const job = { jobId: 'j', ...brief, product }
  const asked: string[] = []
  const drawn: any[] = []
  const submitted: any[] = []
  let replies: any[] = []
  let sounds: string[] = []
  const base = {
    credentials: async () => ({ grsaiApiKey: 'k', xibapiHub: { apiKey: 'k', baseUrl: 'http://127.0.0.1:1' } }) as any,
    vision: async (_t: any, system: string, parts: any[]) => {
      assert.match(system, /^You (write|check) short product dramas/)
      asked.push(parts[0].text)
      const next = replies.shift()
      if (next === undefined) throw new Error('没有准备回答')
      return typeof next === 'string' ? next : JSON.stringify(next)
    },
    draw: async (task: any) => { drawn.push(task); await sharp({ create: { width: 90, height: 160, channels: 3, background: '#a88' } }).png().toFile(task.outputPath); return { model: 'x' } },
    submit: async (task: any) => { submitted.push(task); return { taskId: 't1' } as any },
    transcribe: async () => { const next = sounds.shift(); if (next === undefined) throw new Error('没有配置高瑞平台，听不了台词，请自己听一遍'); return next },
    tts: async ({ outPath }: any) => { await runFfmpeg({ args: ['-y', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=3.6', outPath] }); return {} as any },
  }
  setStoryDepsForTest(base)

  // 写坏一次会带着毛病再问一次
  replies = [script([row()]), script(four)]
  assert.equal((await engine.write({ ...job, idea: ideas[0]! })).shots.length, 4)
  assert.equal(asked.length, 2)
  replies = [{ ideas: [idea('一号'), idea('二号')] }, { ideas: [idea('二号'), idea('三号')] }]
  assert.deepEqual((await engine.think({ ...job, avoid: [] })).map((one) => one.title), ['一号', '二号', '三号'])
  replies = [{ out: '中文' }, { out: 'Chào em.' }]
  assert.deepEqual(await engine.translate({ jobId: 'j', line: { mode: 'speak', speaker: 'p1', text: 'a', zh: '你好' }, from: 'zh', language: 'vi' }), { mode: 'speak', speaker: 'p1', text: 'Chào em.', zh: '你好' })
  replies = ['x', 'x', 'x', 'x']
  await assert.rejects(engine.write({ ...job, idea: ideas[0]! }), /分镜没写成/)

  // 出图：人物在前、商品在后，写明多大；变身先尾帧后首帧
  const people: StoryCast[] = good.script!.cast.map((one) => ({ ...one, path: photo }))
  const out = join(root, 'shot.png')
  assert.deepEqual(await engine.drawShot({ ...job, shot: { ...s4!, product: 'seen' }, cast: people, note: '衣服换成红色', outPath: out }), { images: 1 })
  assert.ok(existsSync(out) && !existsSync(`${out}.part.png`))
  assert.match(drawn[0].prompt, /the woman from photo 1 .*in photo 2:.*20 mm.*衣服换成红色/s)
  assert.doesNotMatch(drawn[0].prompt, /\[p\d/)
  drawn.length = 0
  const last = join(root, 'last.png')
  const morph = shot({ product: 'morph', imagePrompt: 'Instead a snowflake floats there.', lastPrompt: 'A hand wears the necklace.', videoPrompt: 'The snowflake turns into it.' })
  assert.deepEqual(await engine.drawShot({ ...job, shot: morph, cast: [], outPath: out, lastOutPath: last }), { images: 2 })
  assert.deepEqual(drawn[1].imagePaths, [last])
  assert.match(drawn[1].prompt, /^Edit photo 1\./)

  let paints = 0
  setStoryDepsForTest({ ...base, draw: async (task: any) => { if ((paints += 1) > 1) throw Object.assign(new Error('timeout'), { maybePaid: true }); return await base.draw(task) } })
  await assert.rejects(engine.drawShot({ ...job, shot: morph, cast: [], outPath: out, lastOutPath: last }), (error: any) => error.images === 1 && error.maybePaid === true)
  setStoryDepsForTest(base)

  // 提交：说话的写明原话，不说话的写明闭嘴
  assert.equal(await engine.submitVideo({ ...job, shot: s1!, cast: people, path: out, modelId: 'xibapi:omni_flash' }), 't1')
  assert.match(submitted[0].params.prompt, /The woman speaks in Vietnamese.*"Cái gì đây\?"/)
  assert.match(submitted[0].params.firstFrameUrl, /^data:image\/jpeg/)
  assert.equal(submitted[0].params.durationSec, Math.max(3, Math.ceil(s1!.seconds + 0.4)))
  await engine.submitVideo({ ...job, shot: morph, cast: [], path: out, lastPath: last, modelId: 'xibapi:omni_flash' })
  assert.match(submitted[1].params.prompt, /No speech, nobody talks, lips closed/)
  assert.ok(submitted[1].params.lastFrameUrl)
  await assert.rejects(engine.submitVideo({ ...job, shot: s1!, cast: people, path: out, modelId: 'gaorui:omni_flash-1.2' }), (error: any) => error.refused === true && error.maybePaid === false && /七牛/.test(error.message), '图没传上去：没花钱，换个平台接着拍')
  await assert.rejects(engine.submitVideo({ ...job, shot: s1!, cast: people, path: out, modelId: 'xibapi:minimax-h3' }), (error: any) => error.refused === true)

  // 日志里不能有密钥
  const logs: string[] = []
  const warn = console.warn
  console.warn = (...all: unknown[]) => void logs.push(all.join(' '))
  const leak = async () => { throw new Error('HTTP 500 Bearer abc.def key sk-proj_12-34xyz') }
  setStoryDepsForTest({ ...base, submit: leak as any, draw: leak as any, vision: leak as any })
  await assert.rejects(engine.submitVideo({ ...job, shot: s1!, cast: people, path: out, modelId: 'xibapi:omni_flash' }))
  await assert.rejects(engine.drawCast({ ...job, cast: people[0]!, outPath: out }))
  await assert.rejects(engine.checkImage({ ...job, shot: s1!, cast: people, path: photo }))
  console.warn = warn
  setStoryDepsForTest(base)
  assert.ok(logs.length >= 3 && !/abc\.def|proj|34xyz/.test(logs.join()), logs.join())

  // ---- 看图：两遍都说不对才算；没回答是没查成，绝不当合格
  const fine = { people: 0, eyes: false, text: false, hands: false, broken: false, box: { left: 400, top: 400, right: 600, bottom: 600 }, copies: 1, mm: 21, zh: '', fix: '' }
  const same = { cutouts: [{ n: 1, clear: true, same: true }] }
  const differ = { cutouts: [{ n: 1, clear: true, same: false }], zh: '天鹅朝向反了', fix: 'Head on the left.' }
  const look = async (...next: any[]) => { replies = next; return await engine.checkImage({ ...job, shot: shot({ product: 'close' }), cast: people, path: photo }) }
  assert.deepEqual(await look(fine, same), { ok: true })
  assert.deepEqual(await look(fine, differ, differ), { ok: false, problem: '天鹅朝向反了', fix: 'Head on the left.' })
  assert.deepEqual(await look(fine, differ, same), { ok: true })
  await assert.rejects(look(fine), '平台没回答：抛错，由流程隔一会儿再问')
  await assert.rejects(look())
  for (const over of [{ people: null }, { hands: undefined }, { broken: 'no' }, { box: undefined }, { copies: undefined }]) assert.equal((await look({ ...fine, ...over }, { ...fine, ...over })).unsure, true, `没答全不算合格：${JSON.stringify(over)}`)
  assert.match((await look({ ...fine, mm: 45 }, { ...fine, mm: 44 })).problem!, /画大了/)
  const tiny = { ...fine, mm: null, box: { left: 480, top: 480, right: 580, bottom: 540 } }
  assert.match((await look(tiny, tiny)).problem!, /近景里商品太小/)
  assert.match((await look({ ...fine, box: null }, { ...fine, box: null })).problem!, /看不到商品/)
  replies = [{ ...fine, people: 2 }, { ...fine, people: 2 }]
  assert.match((await engine.checkImage({ ...job, shot: s1!, cast: people, path: photo })).problem!, /1 个人，画了 2 个/)
  assert.deepEqual([boxOf([0, 0, 1, 1]), boxOf(null), boxOf({ box: [1, 2, 300, 400] })], [null, null, [1, 2, 300, 400]])
  await cropAt(photo, [900, 900, 1000, 1000], join(root, 'crop.jpg'))

  // ---- 看片子：真的抽帧、量音量
  const video = async (name: string, sec: number, sound: string, size = '720x1280') => {
    const path = join(root, `${name}.mp4`)
    await runFfmpeg({ args: ['-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=24:d=${sec}`, ...(sound ? ['-f', 'lavfi', '-i', sound, '-shortest', '-c:a', 'aac'] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-t', String(sec), path] })
    return path
  }
  const loud = await video('loud', 4, 'sine=frequency=400:duration=4')
  const quiet = await video('quiet', 4, 'anullsrc=r=44100:cl=mono')
  const mute = await video('mute', 5, '', '540x960')
  const sames = { cutouts: [1, 2, 3, 4, 5].map((n) => ({ n, clear: true, same: true })) }
  const boxes = (one: any) => ({ boxes: [1, 2, 3, 4, 5].map((frame) => ({ frame, ...one })), text: false, broken: false, zh: '', fix: '' })
  const there = { left: 300, top: 650, right: 700, bottom: 780 }
  const take = async (target: StoryShot, path: string, looks: any[], hears: any[]) => { replies = looks; sounds = hears.map((one) => JSON.stringify(one)); return await engine.checkTake({ ...job, shot: target, path, imagePath: photo }) }
  const talk = { speech: true, lines: [{ start: 0.3, end: 1.2, text: 'Cai gi day' }] }
  assert.deepEqual(await take(s1!, loud, [boxes({ box: null })], [talk]), { ok: true, heard: [{ from: 0.3, to: 1.2, text: 'Cai gi day' }] })
  assert.match((await take(s1!, loud, [], [{ speech: true, lines: [{ start: 0, end: 1, text: 'xin chào mọi người' }] }, { speech: false, lines: [] }])).problem!, /台词没说对/)
  assert.equal((await take(s1!, loud, [boxes({ box: null })], [])).unsure, true, '听不了不能当合格')
  assert.deepEqual(await take(shot(), quiet, [boxes({ box: null })], []), { ok: true }, '安静的不用问平台')
  assert.match((await take(shot(), loud, [], [talk, talk])).problem!, /不该有人说话/)
  assert.deepEqual(await take(shot({ product: 'close' }), quiet, [boxes(there), sames], []), { ok: true })
  assert.equal((await take(shot({ product: 'close' }), quiet, [boxes(there), same, same], [])).unsure, true, '五块只答了一块')
  const some = { ...boxes(there), boxes: boxes(there).boxes.slice(0, 2) }
  assert.equal((await take(shot({ product: 'close' }), quiet, [some, some], [])).unsure, true, '有的帧没答')
  for (const text of ['你今天怎么没有来', 'สวัสดีครับทุกคน', '안녕하세요여러분']) {
    const other = { speech: true, lines: [{ start: 0, end: 2, text }] }
    assert.match((await take(shot(), loud, [], [other, other])).problem!, /不该有人说话/, text)
  }
  assert.ok(existsSync(`${quiet}.spot.json`))
  assert.match((await take(shot({ product: 'close' }), quiet, [boxes({ box: null }), boxes({ box: null })], [])).problem!, /看不到商品/)

  // ---- 旁白：限流时多试几次
  const waited: number[] = []
  setNarrateWaitForTest(async (ms) => void waited.push(ms))
  let fails = 2
  setStoryDepsForTest({ ...base, tts: async (input: any) => { if (fails-- > 0) throw new Error('Unexpected server response: 429'); return base.tts(input) } })
  assert.ok((await narrate({ text: 'a', language: 'vi', gender: 'female', outPath: join(root, 'v.mp3') })) > 3)
  assert.equal(waited.length, 2)
  setStoryDepsForTest({ ...base, tts: async () => { throw new Error('429') } })
  await assert.rejects(narrate({ text: 'a', language: 'vi', gender: 'female', outPath: join(root, 'v.mp3') }), /旁白配音没成/)
  setStoryDepsForTest(base)

  // ---- 真的合成一条：有声音的、没声音轨的、旁白比片子长的
  const taken = (path: string, sec: number, over: Partial<StoryTake> = {}): StoryTake => ({ id: 't', status: 'ok', modelId: 'm', path, sec, at: 0, ...over })
  const shots = [
    { shot: { ...s1!, id: 'a', seconds: 3 }, take: taken(loud, 4, { heard: [{ from: 0.3, to: 1.6, text: 'Cái gì đây?' }] }) },
    { shot: shot({ id: 'b', seconds: 2.5, product: 'close', line: { ...tell, text: 'Một sợi dây chuyền thiên nga' } }), take: taken(quiet, 4) },
    { shot: shot({ id: 'c', seconds: 3, line: { mode: 'caption', text: 'Của em đó, "quà" 100%: <3', zh: '你的' } }), take: taken(mute, 5) },
  ]
  const outPath = join(root, '成片 1', 'final.mp4')
  const coverPath = join(root, '成片 1', 'cover.jpg')
  const { sec } = await engine.compose({ ...job, cast: people, shots, workDir: join(root, 'work'), outPath, coverPath })
  const made = await probeMedia(outPath)
  assert.ok(Math.abs(sec - (3 + 3.6 / 1.12 + 0.25 + 3)) < 0.35, `${sec}`)
  assert.deepEqual([made.width, made.height, Math.round(made.fps!), made.videoCodec, made.audioCodec], [1080, 1920, 30, 'h264', 'aac'])
  assert.equal((await sharp(coverPath).metadata()).width, 1080)
  assert.deepEqual(readdirSync(join(root, '成片 1')).sort(), ['cover.jpg', 'final.mp4'], '不留半成品')
  assert.deepEqual(readdirSync(join(root, 'work')), [])
  if (process.env.STORY_KEEP) { mkdirSync(process.env.STORY_KEEP, { recursive: true }); copyFileSync(outPath, join(process.env.STORY_KEEP, 'smoke.mp4')) }

  // 没人说话的片子：房间声不能被抬起来
  const { loudness } = await import('../src/main/modules/story-video/hear')
  const room = await video('room', 4, 'anoisesrc=a=0.003:d=4')
  const before = (await loudness(room))!.mean
  await engine.compose({ ...job, cast: [], shots: [{ shot: shot({ line: { mode: 'caption', text: 'Đẹp', zh: '美' } }), take: taken(room, 4) }], workDir: join(root, 'work'), outPath: join(root, 'room-out.mp4'), coverPath: join(root, 'room.jpg') })
  const after = (await loudness(join(root, 'room-out.mp4')))!.mean
  assert.ok(before < -45 && Math.abs(after - before) < 6, `${before} → ${after}`)

  // ---- 总检查
  const final = await engine.checkFinal({ ...job, cast: people, shots, path: outPath })
  assert.deepEqual(final.map((one) => [one.key, one.state]), [['product', 'ok'], ['lines', 'ok'], ['people', 'look'], ['aiLabel', 'ok']])
  const doubt = await engine.checkFinal({ ...job, cast: [], shots: [{ shot: { ...shots[0]!.shot, line: { ...say, text: 'Một câu khác hẳn' } }, take: shots[0]!.take }, { shot: shots[1]!.shot, take: { ...shots[1]!.take, status: 'unsure' } }], path: outPath })
  assert.deepEqual(doubt.map((one) => one.state), ['look', 'look', 'ok', 'ok'])
  const bad = join(root, 'bad.mp4')
  writeFileSync(bad, 'x')
  assert.equal((await engine.checkFinal({ ...job, cast: [], shots, path: bad })).find((one) => one.key === 'lines')!.state, 'bad')
  await assert.rejects(engine.compose({ ...job, cast: [], shots: [{ shot: shot(), take: taken(bad, 3) }], workDir: join(root, 'work'), outPath, coverPath }), /第 1 个镜头的视频打不开/)
  assert.ok(existsSync(outPath), '没合成时原来那条还在')
  console.log('story-video-engine ok')
}

main().then(() => { rmSync(root, { recursive: true, force: true }); process.exit(0) }, (error) => { console.error(error); process.exit(1) })
