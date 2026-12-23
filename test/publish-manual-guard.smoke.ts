/** 「视频发布」页手动提交前的检查：同一个文件拦下、该发别的号的能改号、旧片没满 30 天和像原片的要点一下、批量一次查完、查不完不卡、出错不拦死。 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configureAppPathRuntime, getAppPaths } from '../src/main/lib/paths'

const root = mkdtempSync(join(tmpdir(), 'vg-manual-guard-'))
process.env.VIDEOGENERATE_DATA_DIR = root
configureAppPathRuntime({ dataDir: root, userDataDir: root })
globalThis.fetch = async () => { throw new Error('测试里不许联网') }
const DAY = 86_400_000
const idAt = (at: number) => String((BigInt(Math.floor(at / 1000)) << 32n) + 7n)

async function main() {
  mkdirSync(getAppPaths().dbDir, { recursive: true })
  const { manualPublish, setManualPublishTestDependencies } = await import('../src/main/modules/ai-manager/manualPublish')
  const { publishReleases, setPublishGuardTestDependencies } = await import('../src/main/modules/ai-manager/publishGuard')
  const { creatokPublisherRepo: repo, resetPublisherRepoForTest } = await import('../src/main/modules/tiktok-publisher/repo')
  const { creatokPublisherService: publisher, setPublisherTestClient } = await import('../src/main/modules/tiktok-publisher/service')
  const { geelarkAccountUid } = await import('../src/shared/geelark')
  const now = Date.now()
  const accounts = [{ uid: 'A', name: '号A' }, { uid: 'B', name: '号B' }]
  const file = (name: string, body = name) => { const path = join(root, `${name}.mp4`); writeFileSync(path, body); return path }
  let jobs: any[] = []; let homes: any = {}; let rules: any[] = []; let own: any = { accounts: {}, names: [] }; let frames: Record<string, string[]> = {}; let kept: Record<string, string[]> = {}; let slowMs = 0
  const wire = (patch: any = {}) => {
    setPublishGuardTestDependencies({ jobs: async () => jobs, edges: async () => [], author: async () => ({ handle: 'someone' }), own: async () => own, downloads: async () => [], trace: async () => undefined, kept: async (path) => kept[path], frames: async (path) => { if (slowMs) await new Promise((done) => setTimeout(done, slowMs)); return frames[path] || [] } })
    setManualPublishTestDependencies({ homes: async () => homes, rules: async () => rules, ...patch })
  }
  const reset = () => { rmSync(join(getAppPaths().dbDir, 'ai-manager-publish-guard.json'), { force: true }); jobs = []; homes = {}; rules = []; own = { accounts: {}, names: [] }; frames = {}; kept = {}; slowMs = 0; wire() }
  const add = (id: string, patch: any = {}) => repo.upsert({ id, sourceVideoPath: patch.sourceVideoPath || file(id), connectionUid: 'A', productId: '17', productTitle: 'Bông tai', videoTitle: id, operationId: id, idempotencyKey: id, state: 'draft', createdAt: 1, updatedAt: now - DAY, ...patch })
  const clear = async () => { for (const task of await repo.list()) await repo.remove(task.id); reset() }
  const check = async (...ids: string[]) => (await manualPublish.check({ ids, accounts })).items
  const keys = (item: any) => item?.reasons.map((reason: any) => reason.key)
  reset()

  // 没问题的不出声；图文不管
  await add('clean'); await add('photo', { kind: 'photo', sourceVideoPath: '' }); assert.deepEqual(await check('clean', 'photo'), [])

  // 真的提交过一次：同一个文件换个名字也拦下，说得出哪天哪个号；任务和原文件都删了还认得
  setPublisherTestClient({ asset: async () => ({ data: { asset: { object_key: 'k', file_size: 1, file_name: 'v.mp4', content_type: 'video/mp4' } } }), prepareVideo: async () => ({ file_id: 'f' }), submit: async () => ({ job_id: 'j' }) } as any)
  await clear(); await add('first', { connectionName: '号A' }); await publisher.submit(['first']); assert.equal((await repo.get('first'))?.state, 'published')
  await add('again', { sourceVideoPath: file('again', 'first'), connectionUid: 'B' })
  const [again] = await check('again'); assert.deepEqual([again!.blocked?.key, again!.blocked?.name, again!.move], ['sent', '号A', undefined]); assert.ok(Math.abs(again!.blocked!.at! - Date.now()) < 60_000)
  await repo.remove('first'); rmSync(join(root, 'first.mp4')); assert.deepEqual([(await check('again'))[0]!.blocked?.key, (await check('again'))[0]!.blocked?.name], ['sent', '号A'])
  // 平台后来说没发出去的，不算发过；说不准的问一下
  await clear(); await add('void', { state: 'failed', remoteJobId: 'j' }); await add('retry', { sourceVideoPath: file('retry', 'void') }); assert.deepEqual(await check('retry'), [])
  await add('void', { state: 'result_unknown' }); assert.deepEqual(keys((await check('retry'))[0]), ['file_unsure'])
  await add('void', { state: 'published', scheduleAt: new Date(now + DAY).toISOString() }); assert.equal((await check('retry'))[0]!.blocked?.key, 'later')
  // 自己上次交过、失败了的能重交
  await clear(); await add('self'); await publisher.submit(['self']); await add('self', { state: 'failed', remoteJobId: 'j' }); assert.deepEqual(await check('self'), [])

  // 分镜跟着成片走：能改号；那个号没连着、暂停了、商品没关联的不给改
  await clear(); await add('film', { sourceRef: 'viral:j1', state: 'published', connectionUid: 'B' }); await add('shot', { sourceRef: 'viral:j1:shot-2' })
  const [shot] = await check('shot'); assert.deepEqual([keys(shot), shot!.reasons[0]!.name, shot!.move?.uid], [['kin'], '号B', 'B'])
  await repo.upsert({ ...(await repo.get('shot'))!, connectionUid: 'B' }); assert.deepEqual(await check('shot'), [], '改过去就没事了')
  rules = [{ uid: 'B', paused: true }]; assert.deepEqual(await check('shot'), [], '自己选的号暂停了也不多问')
  await add('shot', { sourceRef: 'viral:j1:shot-2' }); assert.deepEqual([keys((await check('shot'))[0]), (await check('shot'))[0]!.move], [['kin'], undefined]); rules = []
  await add('shot', { sourceRef: 'viral:j1:shot-2', connectionUid: geelarkAccountUid('9', 'tiktok'), productId: undefined }); assert.equal((await check('shot'))[0]!.move, undefined)
  // 没有来源的靠画面认
  await clear(); const scene = ['0f1e2d3c4b5a6978', 'a5c3e1f00f1e3c5a', '33cc55aa0ff0c33c']; await add('p1', { state: 'published', connectionUid: 'B', localProductId: 'x' }); await add('p2', { localProductId: 'x' }); await add('p3', { state: 'published', localProductId: 'x' })
  kept = { [join(root, 'p1.mp4')]: scene, [join(root, 'p2.mp4')]: scene }; assert.deepEqual(keys((await check('p2'))[0]), ['kin'])

  // 款式：一直在一个号发；你指定过；发过几个号的只在选了新号时问
  await clear(); await add('s1', { state: 'published', connectionUid: 'B', localProductId: 'x' }); await add('s2', { localProductId: 'x' })
  assert.deepEqual([keys((await check('s2'))[0]), (await check('s2'))[0]!.move?.uid], [['style'], 'B'])
  homes = { x: { uid: 'A' } }; assert.deepEqual(await check('s2'), []); homes = { x: { uid: 'B' } }; assert.deepEqual(keys((await check('s2'))[0]), ['home']); homes = {}
  await add('s3', { state: 'published', connectionUid: 'A', localProductId: 'x' }); assert.deepEqual(await check('s2'), [])
  await add('s2', { localProductId: 'x', connectionUid: 'C' }); assert.deepEqual(keys((await check('s2'))[0]), ['style_many'])

  // 自家旧片没满 30 天、像原片：改不了号，只能照样发；排在满 30 天以后的不问
  await clear(); own = { accounts: { A: 'shopa' }, names: ['shopa'] }
  jobs = [{ id: 'j2', productId: 'x', createdAt: 1, sourceRef: `tiktok:${idAt(now - 10 * DAY)}`, source: { videoId: idAt(now - 10 * DAY), author: 'shopa' } }, { id: 'j3', productId: 'y', createdAt: 1, source: { videoId: idAt(now - 90 * DAY), author: 'someone' }, nearCopy: { why: '同一张椅子' } }]
  setPublishGuardTestDependencies({ jobs: async () => jobs, edges: async () => [], author: async (id) => ({ handle: id === idAt(now - 10 * DAY) ? 'shopa' : 'someone' }), own: async () => own, downloads: async () => [], trace: async () => undefined, kept: async () => undefined, frames: async () => [] })
  await add('o1', { sourceRef: 'viral:j2' }); await add('o2', { sourceRef: 'viral:j3' }); await add('o3', { sourceRef: 'viral:j2', scheduleAt: new Date(now + 25 * DAY).toISOString() })
  const [old] = await check('o1'); assert.deepEqual([keys(old), old!.move], [['own_wait'], undefined]); assert.ok(Math.abs(old!.reasons[0]!.until! - (now + 20 * DAY)) < 2_000)
  assert.deepEqual((await check('o2'))[0]!.reasons, [{ key: 'copy', text: '同一张椅子' }]); assert.deepEqual(await check('o3'), [])

  // 照样发：留记录
  await check('o1', 'o2'); await manualPublish.release(['o1', 'o2']); const saved = await publishReleases()
  assert.deepEqual(saved.map((row) => [row.ref, row.codes, row.manual]), [['viral:j2', ['own'], { taskId: 'o1', uid: 'A' }], ['viral:j3', ['copy'], { taskId: 'o2', uid: 'A' }]]); assert.match(saved[1]!.reason, /很像.*椅子/)

  // 一批里自己和自己撞：同一个文件只发一条；同一条片子拆到两个号，后面的跟前面的走
  await clear(); await add('b1', { sourceRef: 'viral:j9' }); await add('b2', { sourceVideoPath: file('b2', 'b1'), connectionUid: 'B' }); await add('b3', { sourceRef: 'viral:j9:shot-1', connectionUid: 'B' }); await add('b4')
  const batch = await check('b1', 'b2', 'b3', 'b4'); assert.deepEqual(batch.map((item) => [item.id, item.blocked?.key || keys(item)[0], item.blocked?.with, item.move?.uid]), [['b2', 'batch', 'b1', undefined], ['b3', 'kin', undefined, 'A']])

  // 读画面太慢：到点就回，写明没来得及比；存着的结果照用
  await clear(); await add('l1', { state: 'published', connectionUid: 'B', localProductId: 'x' }); await add('l3', { state: 'published', localProductId: 'x' }); for (const id of ['l2', 'l4', 'l5']) await add(id, { localProductId: 'x' })
  slowMs = 1_500; wire({ readMs: 200, stopMs: 900 }); const begin = Date.now(); const late = await check('l2', 'l4', 'l5')
  assert.ok(Date.now() - begin < 1_200, `用了 ${Date.now() - begin}`); assert.deepEqual(late.map((item) => [item.late, item.reasons.length]), [[true, 0], [true, 0], [true, 0]])
  kept = { [join(root, 'l1.mp4')]: scene, [join(root, 'l3.mp4')]: ['ff00ff00ff00ff00', '00ffff0000ffff00', 'f0f0f0f00f0f0f0f'], [join(root, 'l2.mp4')]: scene }; assert.deepEqual([keys((await check('l2'))[0]), (await check('l2'))[0]!.late], [['kin'], undefined])

  // 一条查坏了只标这一条；整个查不了就报错，由界面提示一次再让发
  await clear(); await add('e1'); setPublishGuardTestDependencies({ jobs: async () => { throw new Error('坏了') } }); assert.deepEqual(keys((await check('e1'))[0]), ['failed'])
  setManualPublishTestDependencies({ homes: async () => { throw new Error('坏了') } }); await assert.rejects(() => check('e1')); await manualPublish.release(['e1'])
  setPublisherTestClient(null); resetPublisherRepoForTest()

  // 八种语言都写了
  const read = (path: string) => JSON.parse(readFileSync(join(__dirname, '../src/renderer/src/locales', path), 'utf8'))
  const reasons = ['kin', 'home', 'style', 'style_many', 'own', 'own_other', 'own_nodate', 'own_wait', 'copy', 'file_unsure', 'file_planned', 'failed', 'sent', 'later', 'batch']
  for (const lang of ['zh-CN', 'en-US', 'vi-VN', 'id-ID', 'ms-MY', 'th-TH', 'ja-JP', 'ko-KR']) assert.deepEqual(reasons.filter((key) => !read(`publish-errors/${lang}.json`)[`guard_${key}`]), [], lang)
  const dialog = readFileSync(join(__dirname, '../src/renderer/src/ui/components/publish-matrix/PublishLocalizeDialog.vue'), 'utf8')
  for (const lang of ['th-TH', 'id-ID', 'ms-MY', 'ja-JP', 'ko-KR']) { const texts = read(`auto-ui/${lang}.json`); assert.deepEqual([...dialog.matchAll(/ut\('(k_\w+)'/g)].map((hit) => hit[1]!).concat('k_f4498400fc84').filter((key) => !texts[key]), [], lang) }
  console.log('publish-manual-guard smoke OK')
}
main().then(() => 0, (error) => { console.error(error); return 1 }).then((code) => { try { rmSync(root, { recursive: true, force: true }) } catch { /* 占用着就留给系统 */ } process.exit(code) })
