/**
 * 剧情创意和别处怎么接：内容库、审核、自动发布、音乐、发布草稿、花费、子账号、搬家。全是本机假数据，不联网、不花钱、不真发。
 * 运行：npx tsx test/story-video-links.smoke.ts
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'story-links-'))
const data = join(root, 'data')
process.env.VIDEOGENERATE_USER_DATA_DIR = root
process.env.VIDEOGENERATE_DATA_DIR = data
globalThis.fetch = async () => { throw new Error('测试里不许联网') }

const id = (n: number) => `${n}${'0'.repeat(7)}-0000-4000-8000-000000000000`
const TALK = id(1), CAPTION = id(2), BOARD = id(3), GONE = id(4)
const clipOf = (name: string) => join(data, 'story-video', name, 'final_a.mp4')

function saveJob(name: string, extra: object) {
  const job = {
    id: name, kind: 'drama', voice: 'speak', productId: 'p1', productName: 'A-1', language: 'vi', status: 'review', title: '婆婆的礼物', ideas: [], cast: [], images: {}, usage: { images: 0, videos: 0 }, createdAt: Date.now(), updatedAt: Date.now(),
    shots: [{ id: 's1', line: { mode: 'speak', text: 'Mẹ ơi!', zh: '妈！' } }, { id: 's2', line: { mode: 'speak', text: 'Con tặng mẹ đôi bông tai này nhé', zh: '送您这对耳环' } }],
    takes: { s1: [{ id: 't1', status: 'ok', modelId: 'm', taskId: `platform:task-${name[0]}`, at: 1 }] }, finalPath: clipOf(name), coverPath: join(data, 'story-video', name, 'cover_a.jpg'), ...extra,
  }
  writeFileSync(join(data, 'db', 'story-video-jobs', `${name}.json`), JSON.stringify(job))
  mkdirSync(join(data, 'story-video', name), { recursive: true })
}

async function main() {
  mkdirSync(join(data, 'db', 'story-video-jobs'), { recursive: true })
  saveJob(TALK, {})
  saveJob(CAPTION, { voice: 'caption', status: 'done', shots: [{ id: 's1', line: { mode: 'caption', text: 'Lấp lánh theo từng bước chân', zh: '步步闪耀' } }] })
  saveJob(BOARD, { status: 'board', finalPath: undefined })
  saveJob(GONE, { title: undefined })
  for (const name of [TALK, CAPTION]) for (const file of ['final_a.mp4', 'cover_a.jpg']) writeFileSync(join(data, 'story-video', name, file), 'x')

  // ---- 内容库
  const { contentIndex } = await import('../src/main/modules/content-hub/contentIndex')
  const items = new Map((await contentIndex.listAll()).filter((item) => item.ref.startsWith('story:')).map((item) => [item.ref.slice(6), item]))
  const talk = items.get(TALK)!
  assert.deepEqual([talk.line, talk.status, talk.title, talk.route, talk.mediaPath, talk.productId], ['creative', 'ready', '婆婆的礼物 · 剧情创意', `/story/${TALK}`, clipOf(TALK), 'p1'])
  assert.match(talk.previewPath!, /cover_a\.jpg$/)
  assert.deepEqual([items.get(CAPTION)!.status, items.get(BOARD)!.status, items.get(BOARD)!.mediaPath], ['ready', 'draft', undefined])
  assert.deepEqual([items.get(GONE)!.status, items.get(GONE)!.mediaPath], ['failed', undefined], '成片文件没了不算做好')

  // ---- 审核：只有用户能点通过
  const { reviewInbox } = await import('../src/main/modules/content-hub/reviewInbox')
  await reviewInbox.sync()
  const ref = `story:${TALK}`
  const recordOf = async () => (await reviewInbox.records()).find((item) => item.ref === ref)!
  assert.equal((await recordOf()).decision, 'pending')
  await assert.rejects(() => reviewInbox.decide({ ref, decision: 'approved', by: 'auto', learn: false }), /你自己看过/)
  await assert.rejects(() => reviewInbox.decide({ ref, decision: 'daily', by: 'auto', learn: false }), /你自己看过/)
  const { contentSkills } = await import('../src/main/modules/ai-manager/claudeSkills/content')
  const review = contentSkills.find((item) => item.do === 'review')!
  for (const decision of ['pass', 'daily']) assert.throws(() => review.check!({ do: 'review', ref, decision, stamp: '1', why: '看过了' } as never), /只能由用户自己/)
  assert.equal((await recordOf()).decision, 'pending', '都没通过')
  await reviewInbox.decide({ ref, decision: 'approved' })
  assert.equal((await recordOf()).decision, 'approved')

  const { readViralOutcomes } = await import('../src/main/modules/content-hub/viralOutcomes')
  assert.equal((await readViralOutcomes())[TALK], 'approved', '卡片按任务编号查')

  // ---- 文案和有没有人说话
  const { storyCaption, storySpeaks, withStory } = await import('../src/main/modules/content-hub/storyLinks')
  const line = (text: string) => ({ line: { mode: 'speak', text, zh: '' } }) as never
  assert.equal(storyCaption({ language: 'vi', shots: [line('Mẹ ơi!'), line('Con tặng mẹ đôi bông tai này nhé')] }), 'Mẹ ơi! Con tặng mẹ đôi bông tai này nhé')
  assert.equal(storyCaption({ language: 'vi', shots: [line('妈，送给您')] }), '', '中文不能当文案')
  assert.ok(storyCaption({ language: 'vi', shots: [line('dài lắm '.repeat(60))] }).length <= 150)
  assert.equal(storySpeaks({ voice: 'caption', shots: [line('x')] }), true, '只上字幕的里面有一句开口的也算')

  // ---- 手动发：只给文件，商品、AI 标记、文案都补上；有人说话的配不上音乐
  const { creatokPublisherService: publisher } = await import('../src/main/modules/tiktok-publisher/service')
  const music = { id: 'm1', title: 'Song' } as never
  const [draft] = await publisher.createDraftsFromPaths({ paths: [clipOf(TALK)], defaults: { music } })
  assert.deepEqual([draft!.sourceRef, draft!.localProductId, draft!.aiGenerated, draft!.speech, draft!.music, draft!.videoTitle], [ref, 'p1', true, true, undefined, 'Mẹ ơi! Con tặng mẹ đôi bông tai này nhé'])
  await publisher.updateTask(draft!.id, { music, videoTitle: 'Khác' })
  const { creatokPublisherRepo } = await import('../src/main/modules/tiktok-publisher/repo')
  const saved = (await creatokPublisherRepo.get(draft!.id))!
  assert.deepEqual([saved.music, saved.videoTitle], [undefined, 'Khác'], '后来批量配音乐也配不上')
  const { publishMissingMusic } = await import('../src/shared/needsYou')
  assert.equal(publishMissingMusic({ ...saved, scheduleAt: undefined } as never), false, '不提醒缺音乐')
  const [quiet] = await publisher.createDraftsFromPaths({ paths: [clipOf(CAPTION)], defaults: { music, videoTitle: 'Của tôi' } })
  assert.deepEqual([quiet!.speech, quiet!.music, quiet!.videoTitle, quiet!.aiGenerated], [undefined, music, 'Của tôi', true], '只上字幕的照样配音乐')
  assert.deepEqual(await withStory('D:/别的/a.mp4', { music }), { music }, '别的片子不受影响')
  assert.deepEqual(await withStory('x.mp4', { sourceRef: 'story:none', music }), { sourceRef: 'story:none', music: undefined, aiGenerated: true, speech: true }, '任务读不到按有人说话算')
  const archived = (await recordOf()).archivedAssetId
  assert.equal((await withStory('x.mp4', { sourceRef: `asset:${archived}` })).speech, true, '素材库里存的那份也认得')

  // ---- 重做：旧成片的草稿先不能发，重新点通过才换成新的
  {
    const { storyVideoService } = await import('../src/main/modules/story-video/service')
    const { storyJobStore } = await import('../src/main/modules/story-video/jobStore')
    const { setPublisherTestClient } = await import('../src/main/modules/tiktok-publisher/service')
    const uploads: string[] = []
    setPublisherTestClient({ asset: async (path: string) => { uploads.push(path); return { data: { asset: { object_key: 'k', file_size: 1, file_name: 'v.mp4', content_type: 'video/mp4' } } } }, prepareVideo: async () => ({ file_id: 'f' }), submit: async () => ({ job_id: 'j1' }) } as any)
    const put = async (key: string, extra: object) => { await creatokPublisherRepo.upsert({ ...saved, id: key, connectionUid: 'u1', productId: '1', productTitle: 'Bông tai', scheduleAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), ...extra } as any) }
    const old = clipOf(TALK)
    await put('d-draft', {}); await put('d-ready', { state: 'ready' }); await put('d-old', { state: 'failed' })
    await put('d-sent', { state: 'scheduled' }); await put('d-out', { state: 'published' })
    await put('d-many', { variant: { status: 'ready', index: 0, originalVideoPath: old, video: false, caption: false } })
    await put('d-lang', { sourceVideoPath: 'localized.mp4', localize: { status: 'ready', language: 'th', voice: 'female', originalAudio: 'duck', coverOldSubtitles: false, originalVideoPath: old } })
    const at = async (key: string) => { const task = (await creatokPublisherRepo.get(key))!; return [task.sourceVideoPath, task.state] }

    await storyVideoService.stop(TALK)
    const raw = (await storyJobStore.read()).get(TALK)!
    raw.status = 'shooting'
    await storyVideoService.stop(TALK)
    await publisher.submit(['d-draft'])
    assert.deepEqual([uploads, (await at('d-draft'))[1]], [[], 'failed'], '重做没完不能发')
    assert.match((await creatokPublisherRepo.get('d-draft'))!.error!.message, /旧成片/)

    const fresh = join(data, 'story-video', TALK, 'final_b.mp4'), cover = join(data, 'story-video', TALK, 'cover_b.jpg')
    writeFileSync(fresh, 'new film'); writeFileSync(cover, 'x')
    Object.assign(raw, { status: 'shooting', finalPath: fresh, coverPath: cover })
    await storyVideoService.stop(TALK)
    raw.status = 'review'
    await publisher.precheck(['d-ready'])
    assert.equal((await at('d-ready'))[1], 'failed', '新成片还没点通过，旧的也不能发')

    await storyVideoService.approve(TALK)
    assert.equal((await recordOf()).decision, 'approved')
    for (const key of ['d-draft', 'd-ready']) assert.deepEqual(await at(key), [fresh, 'draft'], key)
    assert.equal((await creatokPublisherRepo.get('d-draft'))!.posterPath, cover)
    assert.deepEqual([await at('d-old'), await at('d-sent'), await at('d-out')], [[fresh, 'failed'], [old, 'scheduled'], [old, 'published']], '交出去的不动')
    assert.deepEqual([await at('d-many'), (await creatokPublisherRepo.get('d-many'))!.variant!.originalVideoPath], [[fresh, 'draft'], fresh])
    await publisher.submit(['d-draft', 'd-lang'])
    assert.deepEqual([uploads, (await at('d-draft'))[1], await at('d-lang')], [[fresh], 'published', ['localized.mp4', 'failed']], '发的是新成片；外语版要重新做')
    await put('d-late', {}); await storyVideoService.approve(TALK)
    assert.equal((await at('d-late'))[0], fresh, '再点一次通过会补换')
    setPublisherTestClient(null)
  }

  // ---- 自动发布
  const { autoPublish, autoPublishTakes, setAutoPublishTestDependencies } = await import('../src/main/modules/ai-manager/autoPublish')
  const { normalizeAutoPublish } = await import('../src/shared/autoPublish')
  const now = new Date(2026, 11, 24, 10).getTime()
  const old = Array.from({ length: 30 }, (_, i) => ({ ref: `viral:r${i}`, line: 'clone', decision: 'approved', firstSeenAt: 1, decidedAt: 1 }))
  const row = (name: string, decision: string, extra = {}) => ({ ref: name, line: 'creative', decision, firstSeenAt: now, decidedAt: decision === 'pending' ? undefined : now, ...extra })
  const reviews: any[] = [...old, row('story:wait', 'pending'), row('story:talk', 'approved'), row('story:quiet', 'approved'), row('story:auto', 'approved', { by: 'auto' }), row('story:mute', 'approved'), row('story:lost', 'approved'), row('story:thai', 'approved'), row('creative:x', 'approved')]
  const tasks: any[] = []
  const touched: string[] = []
  setAutoPublishTestDependencies({
    now: () => now, kinds: async () => new Map(), syncInbox: async () => undefined, records: async () => structuredClone(reviews),
    content: async (key) => ({ ref: key, title: '婆婆的礼物 · 剧情创意', productName: 'A-1', productId: key, mediaPath: `${key}.mp4`, mediaType: 'video' }) as any,
    viral: async (key) => (key.startsWith('viral:') ? { passed: true } : { passed: true }), story: async (key) => (key === 'story:lost' ? null : { caption: 'Lấp lánh', speech: key !== 'story:quiet', language: key === 'story:thai' ? 'th' : 'vi' }),
    autoApprove: async (key) => { touched.push(key) }, spotCheck: async (key) => { touched.push(key) },
    media: async (path) => ({ hasAudio: !String(path).includes('mute'), durationSec: 20 }), hotMusic: async () => [], warmMusic: async () => undefined, hotSong: async () => ({ later: true }),
    searchMusic: async () => [{ id: 'm2', title: 'Little Things', duration: '60', play_url: 'u' }] as any,
    shopProduct: async () => ({ id: '17', title: 'Bông tai' }), tasks: async () => structuredClone(tasks), inShowcase: async () => undefined,
    createTask: async (path, defaults) => { const task = { id: `t${tasks.length}`, state: 'draft', updatedAt: now, sourceVideoPath: path, ...defaults } as any; tasks.push(task); return structuredClone(task) },
    updateTask: async (key, patch) => Object.assign(tasks.find((item) => item.id === key), patch), removeTask: async () => undefined, submit: async () => undefined,
    accounts: async () => [{ uid: 'A', dailyLimit: 20, minGapMinutes: 30, activeStartHour: 0, activeEndHour: 24 }] as any, pauseAccount: async () => undefined,
  })
  const settings = normalizeAutoPublish({ mode: 'checked', accounts: [{ uid: 'A', name: 'A' }], perDay: 20, since: now })
  await autoPublish.tick(settings, 'VN')
  assert.deepEqual(touched, [], '合格率够了也不替用户通过、不抽看')
  const sent = (key: string) => tasks.find((item) => item.sourceRef === key)
  assert.deepEqual(tasks.map((item) => item.sourceRef).sort(), ['story:quiet', 'story:talk'], '没审的、自动通过的、没声音的、读不到的、别的创意都不排')
  assert.deepEqual([sent('story:talk').music, sent('story:talk').speech, sent('story:talk').aiGenerated, sent('story:talk').videoTitle], [undefined, true, true, 'Lấp lánh'])
  assert.deepEqual([sent('story:quiet').music.id, sent('story:quiet').speech], ['m2', undefined], '只上字幕的有环境声也配音乐')
  assert.equal(autoPublishTakes(settings, { ref: 'story:talk', line: 'creative', decidedAt: now }), true)
  assert.equal(autoPublishTakes(settings, { ref: 'creative:x', line: 'creative', decidedAt: now }), false)
  // 接手的空草稿也换成现在这个成片
  tasks.push({ id: 'empty', state: 'draft', sourceRef: 'story:adopt', sourceVideoPath: 'old.mp4', createdAt: now, updatedAt: now, createdBy: 'ai_producer' })
  reviews.push(row('story:adopt', 'approved'))
  await autoPublish.tick(settings, 'VN')
  assert.deepEqual([tasks.filter((item) => item.sourceRef === 'story:adopt').length, sent('story:adopt').id, sent('story:adopt').sourceVideoPath, Boolean(sent('story:adopt').scheduleAt)], [1, 'empty', 'story:adopt.mp4', true])
  assert.deepEqual(await autoPublish.stock(settings), { pending: 0, waiting: 0, stuck: 0 }, '不算店长的存货')
  setAutoPublishTestDependencies()

  // ---- 不教爆款复刻，也算不上照着谁拍的
  const { refOfPost } = await import('../src/main/modules/ai-manager/ownLearning')
  assert.equal(refOfPost({ id: 't', sourceVideoPath: clipOf(TALK) } as never), ref)
  const { mergeRecipes } = await import('../src/main/modules/ai-manager/recipeBook')
  const post = (key: string) => ({ id: key, sourceRef: key, sourceVideoPath: 'x.mp4', state: 'published', tiktokVideoId: `v-${key}`, createdAt: 1, updatedAt: 1 })
  const book = mergeRecipes({}, { jobs: [], posts: [post('story:a'), post('livephoto:b')] as any, products: [], hub: [], creatives: [], now: 2 })
  assert.deepEqual(Object.values(book).map((item) => item.ref), ['livephoto:b'])

  // ---- 花费
  const { spendItems } = await import('../src/shared/spendLedger')
  const { clipTasks } = await import('../src/main/modules/clone/spendRecords')
  const { spendOwnerOf } = await import('../src/main/modules/clone/spendTag')
  assert.deepEqual(spendOwnerOf('storyVideo:create', {}), { feature: 'story' })
  const features = spendItems(['You write short product dramas and creative clips for TikTok.', 'You check short product dramas: you look', 'You transcribe short drama audio. Transcribe'].map((purpose, i) => ({ at: 1, type: 'chat', phase: 'result', platform: 'grsai', model: 'm', status: 'ok', id: String(i), purpose: purpose.slice(0, 60) })) as any).map((item) => item.feature)
  assert.deepEqual(features, ['story', 'story', 'story'])
  assert.equal((await clipTasks()).get('task-1'), ref, '视频任务号认得出是哪条片子')

  // ---- 子账号
  const { ipcRule } = await import('../src/shared/cloud/teamRules')
  const rule = (name: string) => ipcRule(`storyVideo:${name}`, []) as any
  for (const name of ['create', 'moreIdeas', 'choose', 'redrawShot', 'redrawCast', 'shoot', 'reshoot', 'retry', 'saveLines']) assert.ok(rule(name)?.switches?.includes('spendPoints'), name)
  for (const name of ['list', 'costs', 'backToIdeas', 'stop']) assert.ok(rule(name) && !rule(name).switches?.includes('spendPoints'), name)
  assert.ok(rule('approve').switches.includes('publishOut')); assert.ok(rule('remove').switches.includes('exportDelete'))

  // ---- 搬家：任务和成片都带走
  const { isExcludedFile } = await import('../src/main/modules/moving/packageFiles')
  for (const rel of [`story-video/${TALK}/final_a.mp4`, `db/story-video-jobs/${TALK}.json`]) assert.equal(isExcludedFile(rel), false, rel)
  // ---- 看门进程：正在提交视频时不硬重开
  const { WATCHDOG_SCRIPT } = await import('../src/main/lib/alwaysOn')
  assert.match(WATCHDOG_SCRIPT, /story-video-jobs/); assert.match(WATCHDOG_SCRIPT, /'submitting'/)
  console.log('story-video-links smoke OK')
}
main().finally(() => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 数据库还开着，删不掉就留给系统清 */ } }).then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
