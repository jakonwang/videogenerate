/** 参考视频是谁发的：建任务只查本机、后台隔一会儿看一个网页、没查到隔天再试、自家号名单只增不减。 */
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'ref-author-'))
  process.env.VIDEOGENERATE_DATA_DIR = root
  const { authorOf, handleInUrl, ownAccounts, ownDownloads, setReferenceAuthorTestDependencies, sourceOfReference, warmAuthors } = await import('../src/main/modules/content-hub/referenceAuthor')
  const { videoPageAuthor } = await import('../src/main/modules/content-hub/videoPage')
  const { normalizeParsedVideo } = await import('../src/shared/videoParserPlatforms')
  const [chu, strap, other, lost] = ['7706443069649947924', '7717666102515387656', '7700000000000000001', '7700000000000000002'] as const
  const page = (id: string, uniqueId: string) => `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: { id, author: { uniqueId, nickname: 'N' } } } } } })}</script>`
  assert.equal(videoPageAuthor(page(chu, 'chunyvizrpa'), strap), null, '页面说的不是这条'); assert.equal(videoPageAuthor('<html>captcha</html>', chu), null)
  assert.deepEqual(['x', '_', 'tiktok', ''].map((name) => handleInUrl(`https://www.tiktok.com/@${name}/video/${chu}`)), [undefined, undefined, undefined, undefined]); assert.equal(handleInUrl(`https://www.tiktok.com/@Strapstudio.vn/video/${strap}?x=1`), 'strapstudio.vn')
  assert.equal(normalizeParsedVideo('tiktok', { data: { aweme_detail: { aweme_id: chu, author: { nickname: 'Blingg', unique_id: 'chunyvizrpa' } } } }).authorHandle, 'chunyvizrpa')

  const files = ['a', 'copy', 'dy', 'none'].map((name) => join(root, `${name}.mp4`)) as [string, string, string, string]
  writeFileSync(files[0], 'same'); writeFileSync(files[1], 'same'); writeFileSync(files[2], 'douyin'); writeFileSync(files[3], 'else')
  let now = Date.now(); let read: string[] = []; let waits = 0; let connections = [{ uid: 'u1', name: 'chunyvizrpa' }]
  const pages: Record<string, string> = { [chu]: page(chu, 'chunyvizrpa'), [other]: page(other, 'someone') }
  setReferenceAuthorTestDependencies({
    now: () => now, wait: async () => { waits += 1 }, connections: async () => connections,
    items: async () => [{ videoId: chu, platform: 'tiktok', shareUrl: `https://www.tiktok.com/@/video/${chu}`, author: 'Blingg Blingg', localVideoPath: files[0] }, { videoId: '7111111111111111111', platform: 'douyin', shareUrl: 'https://v.douyin.com/x', localVideoPath: files[2] }],
    local: async (ids) => ({ own: ['StrapStudio.vn'], videos: ids.includes(strap) ? [{ id: strap, handle: 'strapstudio.vn', own: true }] : [] }),
    page: async (id) => { read.push(id); if (!pages[id]) throw new Error('404'); return pages[id]! },
  })
  assert.deepEqual(await sourceOfReference({ path: files[1] }), { videoId: chu, nickname: 'Blingg Blingg' }, '另存的一份也认得出是哪条'); assert.equal(await sourceOfReference({ path: files[2] }), undefined, '抖音的编号不当成 TikTok 的'); assert.equal(await sourceOfReference({ path: files[3] }), undefined)
  assert.deepEqual(await sourceOfReference({ sourceRef: `radar:${other}` }), { videoId: other }); assert.equal(read.length, 0, '建任务不联网')

  assert.equal(await warmAuthors([chu, strap, other, lost]), 2)
  assert.deepEqual(read, [chu, other, lost], '本机认得出的不去看网页'); assert.equal(waits, 2, '两个网页之间要歇')
  assert.deepEqual(await sourceOfReference({ path: files[0] }), { videoId: chu, author: 'chunyvizrpa', nickname: 'N' })
  assert.equal((await authorOf(strap)).own, true); assert.deepEqual(await authorOf(lost), { tried: true })
  read = []; await warmAuthors([chu, strap, other, lost]); assert.deepEqual(read, [], '没查到的当天不再查')
  now += 25 * 3_600_000; connections = [{ uid: 'u2', name: 'strapstudio.vn' }]; await warmAuthors([lost]); assert.deepEqual(read, [lost], '隔天再试')
  assert.deepEqual((await ownAccounts()).accounts, { u1: 'chunyvizrpa', u2: 'strapstudio.vn' }, '断开的号也留着')
  assert.deepEqual((await ownDownloads()).map((item) => [item.name, item.videoId]), [['chunyvizrpa', chu]])
  console.log('reference-author smoke OK')
}
void main().catch((error) => { console.error(error); process.exit(1) })
