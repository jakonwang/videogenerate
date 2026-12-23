import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function main() {
  process.env.VIDEOGENERATE_DATA_DIR = mkdtempSync(join(tmpdir(), 'hit-music-'))
  const { hitMusic, readVideoPage, setHitMusicTestDependencies } = await import('../src/main/modules/content-hub/hitMusic')
  const page = (musicId: string, plays: number, region = 'VN', talk = false, own = false) => `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: { author: { nickname: 'me' }, video: { subtitleInfos: talk ? [{}] : [] }, locationCreated: region, stats: { playCount: plays }, music: { id: musicId, title: 't', authorName: own ? 'me' : 'ca sĩ' } } } } } })}</script>`
  assert.equal(readVideoPage('<html>captcha</html>'), null)
  const pages: Record<string, string> = { 1: page('70000001', 200_000), 2: page('70000002', 9e6), 3: page('70000003', 5e6, 'TH'), 4: page('70000004', 500), 5: page('70000002', 8e6) }
  let reads = 0; let now = Date.now(); let down = false; let asked: string[] = []
  setHitMusicTestDependencies({
    now: () => now,
    jobs: async () => [1, 2, 3].map((id) => ({ id: `j${id}`, sourceRef: `${id === 2 ? 'radar' : 'creative-ad'}:1000000${id}`, createdAt: id })),
    sellers: async () => ['3', '4', '5', '6', '7', '8', '9'].map((id) => `1000000${id}`),
    page: async (full) => { const id = full.slice(-1); reads += 1; if (!pages[id]) throw new Error('404'); return pages[id]! },
    resolve: async (link) => { const id = link.split('-').pop()!; asked.push(id); if (down) throw new Error('unavailable'); return id === '70000007' ? [] : [{ id, title: 't', duration: 20, play_url: id }] },

  })
  pages[7] = page('70000007', 300_000); pages[8] = page('70000008', 7e6, 'VN', true); pages[9] = page('70000009', 7e6, 'VN', false, true)
  assert.deepEqual((await hitMusic.list('VN')).map((item) => item.musicId), ['70000002', '70000007', '70000001'], '外国的、不热的、有人说话的、自己录的、读不到的不要，同一首只留一次')
  assert.deepEqual((await hitMusic.list('VN', 'viral:j1')).map((item) => item.musicId), ['70000001', '70000002', '70000007'], '自己照着拍的那条在最前')
  assert.equal(reads, 10, '读到过的几天内不再读')
  // 平台一时查不了：不当成没有，20 分钟内不再问，之后再查
  down = true; assert.deepEqual(await hitMusic.warm('VN', 'A'), { ready: [], later: 2 }); assert.equal(asked.length, 2, '一次只查两首')
  down = false; assert.deepEqual(await hitMusic.song('70000002', 'A'), { later: true }); assert.equal(asked.length, 2)
  now += 21 * 60_000; assert.equal((await hitMusic.song('70000002', 'A')).music!.id, '70000002')
  assert.deepEqual(await hitMusic.song('70000007', 'A'), { music: undefined }, '库里没有')
  assert.equal((await hitMusic.warm('VN', 'A')).ready.length, 2); asked = []; await hitMusic.warm('VN', 'A'); assert.equal(asked.length, 0, '查过的不再查')
  console.log('hit-music smoke OK')
}
void main()
