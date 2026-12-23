/** 挑音乐：当地爆款正在用、又在 TikTok 音乐库里核实过的。看只读缓存；要多查几首另有一个技能，次数封顶 */
import { join } from 'node:path'
import { HOT_PLAYS } from '../../content-hub/hitMusic'
import { musicSuits } from '../../../../shared/publishMusic'
import { getAppPaths } from '../../../lib/paths'
import { readJsonFile } from '../../../lib/storeJson'
import type { CreatokMusic } from '../../tiktok-publisher/types'
import { accountOf } from './contentPublish'
import { deps, need, needOn, text, when } from './contentDeps'
import type { ClaudeSkill } from './types'

const DAY = 86_400_000
/** 和发布页「当地热门」一次查的一样多：连着查平台会不让查 */
export const MUSIC_REFRESH_TRIES = 4
export type HotSongs = { songs: Array<{ music: CreatokMusic; plays: number; videos: string[]; checkedAt: number }>; /** 热门但还没在音乐库核实、或没找到的 */ unchecked: number }

/** hit-music.json 是 content-hub/hitMusic.ts 存的；它的 list() 会联网补数据，这里只读文件 */
export async function readHotSongs(market: string): Promise<HotSongs> {
  const db = await readJsonFile<any>(join(getAppPaths().dbDir, 'hit-music.json'), {})
  const hot = new Map<string, { plays: number; videos: string[] }>()
  for (const [videoId, video] of Object.entries<any>(db?.videos || {})) {
    if (!video?.music || video.region !== market || !(video.plays >= HOT_PLAYS)) continue
    const item = hot.get(video.musicId) || { plays: 0, videos: [] }
    hot.set(video.musicId, { plays: Math.max(item.plays, video.plays), videos: [...item.videos, videoId] })
  }
  const songs = [...hot].flatMap(([id, item]) => {
    const known = db?.library?.[id]
    return known?.music ? [{ ...item, music: known.music as CreatokMusic, checkedAt: Number(known.at) || 0 }] : []
  })
  return { songs: songs.sort((a, b) => b.plays - a.plays), unchecked: hot.size - songs.length }
}

const marketOf = async () => (await deps.settings()).launchMarkets[0] || 'VN'

export const musicSkills: ClaudeSkill[] = [
  {
    do: 'music',
    group: 'read',
    about: '发布能用的音乐：当地爆款视频正在用、在 TikTok 音乐库里核实过的，带编号、名字、时长、用它的爆款最高播放量、核实时间、我们近 7 天用过几次。没用过的优先，比片子短的不能用。发布时把 musicId 原样写进 publish',
    example: { do: 'music' },
    max: 2,
    async run(_command, { now }) {
      const market = await marketOf()
      const [{ songs, unchecked }, tasks] = await Promise.all([deps.hotSongs(market), deps.tasks()])
      const detail = songs.filter(({ music }) => musicSuits(music, 0, true)).map(({ music, plays, videos, checkedAt }) => {
        const used = tasks.filter((task) => String(task.music?.id || '') === String(music.id) && !['failed', 'cancelled'].includes(task.state)).map((task) => Date.parse(task.scheduleAt || '') || task.updatedAt)
        return {
          musicId: String(music.id), title: music.title, author: music.author, seconds: Number(music.duration), topPlays: plays, from: `${videos.length} 条当地爆款视频在用`, videoIds: videos.slice(0, 3),
          checkedAt: when(checkedAt), usedIn7Days: used.filter((at) => at > now() - 7 * DAY).length, lastUsed: used.length ? when(Math.max(...used)) : undefined,
        }
      }).sort((a, b) => a.usedIn7Days - b.usedIn7Days || b.topPlays - a.topPlays)
      return { do: 'music', status: 'done', message: `${market} 有 ${detail.length} 首能用${unchecked ? `，另有 ${unchecked} 首热门的还没核实到，可用 music_refresh 再查` : ''}`, detail }
    },
  },
  {
    do: 'music_refresh',
    group: 'publish',
    about: `去音乐库多核实几首当地热门音乐，一次最多查 ${MUSIC_REFRESH_TRIES} 首，查完用 music 看。account 写用哪个发布账号去查；不会发任何东西`,
    example: { do: 'music_refresh', account: '账号名' },
    max: 1,
    check: (command) => need(text(command.account, 80), '没写用哪个号去查（account）'),
    async run(command, context) {
      const account = await accountOf(command.account)
      const market = await marketOf()
      await needOn(context)
      const { ready, later } = await deps.warmMusic(market, account.uid, MUSIC_REFRESH_TRIES)
      return { do: 'music_refresh', status: later ? 'partial' : 'done', message: `现在有 ${ready.length} 首核实过的${later ? `，${later} 首这会儿查不了，过 20 分钟再查` : ''}`, detail: ready.map((music) => ({ musicId: String(music.id), title: music.title })) }
    },
  },
]
