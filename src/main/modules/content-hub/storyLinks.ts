/** 剧情创意的成片和别处怎么接：编号、配什么声音、发布文案。审核、自动发布、手动发布都用这里 */
import { existsSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import { STORY_REF, type StoryJob } from '../../../shared/storyVideo'
import { LOCALIZE_LANGUAGES, isLocalizeLanguage } from '../../../shared/localize'
import { launchMarketOf, type LaunchMarket } from '../../../shared/productLaunch'
import type { CreatokPublishTask } from '../tiktok-publisher/types'

export const isStoryRef = (ref: unknown): ref is string => typeof ref === 'string' && ref.startsWith(STORY_REF)

/** 新建时能自己选语言：和店铺市场对不上的不自动发，违禁词、音乐、文案都是按店铺市场配的 */
export function wrongLanguage(language: string | undefined, market: LaunchMarket): string | undefined {
  const wanted = launchMarketOf(market)?.language.split('-')[0]
  if (!language || !wanted || language === wanted) return undefined
  return `这条是${isLocalizeLanguage(language) ? LOCALIZE_LANGUAGES[language].label : '别的语言'}的，店铺不是这个语言，不自动发。要发请自己选号发`
}

/** 有人说话或有旁白；只上字幕的不算 */
export const storySpeaks = (job: Pick<StoryJob, 'voice' | 'shots'>) => job.voice !== 'caption' || job.shots.some((shot) => shot.line && shot.line.mode !== 'caption')

const CAPTION_MAX = 150
const HAN = /\p{Script=Han}/u
/** 发布文案用台词开头：是成片语言，又是整条的钩子。标题是中文给用户看的，不能发出去 */
export function storyCaption(job: Pick<StoryJob, 'language' | 'shots'>): string {
  const lines = job.shots.map((shot) => shot.line?.text.replace(/\s+/g, ' ').trim() || '').filter((text) => text && (/^(zh|ja)/i.test(job.language) || !HAN.test(text)))
  let caption = lines.shift() || ''
  // 第一句太短（「Anh ơi!」）看不出讲什么，接上后面的
  while (caption && caption.length < 20 && lines.length) caption = `${caption} ${lines.shift()}`
  if (caption.length <= CAPTION_MAX) return caption
  const cut = caption.slice(0, CAPTION_MAX)
  return cut.slice(0, cut.lastIndexOf(' ') > 60 ? cut.lastIndexOf(' ') : CAPTION_MAX).trim()
}

const slashed = (path?: string) => String(path || '').replace(/\\/g, '/').toLowerCase()
/** 按编号找；没有编号的看是不是成片那个文件 */
export async function findStory(from: { ref?: string; path?: string }): Promise<StoryJob | undefined> {
  // 通过后存进素材库的那份，从素材库里发也认得出来
  if (from.ref?.startsWith('asset:')) {
    const { reviewStore } = await import('./stores')
    const record = Object.values((await reviewStore.read()).records).find((item) => isStoryRef(item.ref) && `asset:${item.archivedAssetId}` === from.ref)
    return record ? await findStory({ ref: record.ref }) : undefined
  }
  const path = slashed(from.path)
  // 编号是别的功能的，或文件不在剧情创意的文件夹里：不用读任务
  if (from.ref ? !isStoryRef(from.ref) : !path.includes('/story-video/')) return undefined
  const { storyVideoService } = await import('../story-video/service')
  const jobs = await storyVideoService.list()
  return from.ref ? jobs.find((job) => `${STORY_REF}${job.id}` === from.ref) : jobs.find((job) => slashed(job.finalPath) === path || job.id.toLowerCase() === basename(dirname(path)))
}

/** 有人说话的不配音乐：平台的音乐会盖住原声，又没有调音量的地方 */
export const keepSpeech = <T extends Partial<CreatokPublishTask>>(task: T): T => (task.speech && task.music ? { ...task, music: undefined } : task)

/** 建发布草稿时补上：哪款商品、AI 做的、有没有人说话、当地语言的文案。从哪个页面建的都一样 */
export async function withStory(path: string, defaults: Partial<CreatokPublishTask> = {}): Promise<Partial<CreatokPublishTask>> {
  const job = await findStory({ ref: defaults.sourceRef, path }).catch((error) => { console.warn('[story] 没读到剧情创意任务', (error as Error)?.message || error); return undefined })
  // 任务读不到就不知道有没有人说话：按有人说话算，宁可没音乐也不盖住原声
  if (!job) return isStoryRef(defaults.sourceRef) ? keepSpeech({ ...defaults, aiGenerated: true, speech: true }) : defaults
  return keepSpeech({
    ...defaults,
    sourceRef: `${STORY_REF}${job.id}`,
    localProductId: defaults.localProductId || job.productId,
    videoTitle: defaults.videoTitle?.trim() || storyCaption(job) || undefined,
    posterPath: defaults.posterPath || job.coverPath,
    aiGenerated: true,
    // 素材库里那份以后跟不上重做：直接用成片
    ...(defaults.sourceRef?.startsWith('asset:') && job.finalPath && existsSync(job.finalPath) ? { sourceVideoPath: job.finalPath } : {}),
    ...(storySpeaks(job) ? { speech: true as const } : {}),
  })
}

/** 这条草稿是用哪个成片做的：每个号一个版本、外语版另外生成过文件，要看原片 */
const filmOf = (task: Partial<CreatokPublishTask>) => task.localize?.originalVideoPath || task.variant?.originalVideoPath || task.sourceVideoPath
const usesFilm = (task: Partial<CreatokPublishTask>) => isStoryRef(task.sourceRef) && slashed(filmOf(task)).includes('/story-video/')
export const STORY_OLD_FILM = '剧情创意重做过或正在重做，这条草稿还是旧成片。做好后到剧情创意里重新点通过，会自动换成新的；外语版要重新做'

/** 交给平台前：成片在重做、或草稿还是旧成片的不能发。任务已经删掉的照旧能发 */
export async function assertStoryFilm(task: Partial<CreatokPublishTask>) {
  if (!usesFilm(task)) return
  const job = await findStory({ ref: task.sourceRef })
  if (job && ((job.status !== 'review' && job.status !== 'done') || slashed(job.finalPath) !== slashed(filmOf(task)))) throw new Error(STORY_OLD_FILM)
}

/** 你重新点了通过：还没交出去的草稿换成新成片和新封面。已经交给平台的不动 */
export async function repointStory(ref: string) {
  const job = isStoryRef(ref) ? await findStory({ ref }) : undefined
  if (!job?.finalPath || !existsSync(job.finalPath)) return
  const { creatokPublisherRepo } = await import('../tiktok-publisher/repo')
  const film = job.finalPath
  const remake: string[] = []
  for (const { id, sourceRef } of await creatokPublisherRepo.list()) {
    if (sourceRef !== ref) continue
    // 换之前再读一次：这期间可能刚交出去
    const task = await creatokPublisherRepo.get(id)
    if (!task || !['draft', 'ready', 'failed'].includes(task.state) || !usesFilm(task) || slashed(filmOf(task)) === slashed(film)) continue
    // 外语版的配音是照旧成片花钱做的：不自动重做，留着不让发
    if (task.localize && !task.localize.noSpeech) continue
    const ours = task.error?.message === STORY_OLD_FILM
    await creatokPublisherRepo.upsert({
      ...task, sourceVideoPath: film, posterPath: job.coverPath, assetId: undefined, preparedVideo: undefined, precheck: undefined, updatedAt: Date.now(),
      ...(task.state === 'ready' || ours ? { state: 'draft' as const, error: undefined } : {}),
      ...(task.localize ? { localize: { ...task.localize, originalVideoPath: film } } : {}),
      // 每个号的画面版本照新成片再做一遍；文案已经改写过，不用再改
      ...(task.variant ? { variant: { ...task.variant, originalVideoPath: film, ...(task.variant.video ? { status: 'failed' as const, caption: false } : {}) } } : {}),
    })
    if (task.variant?.video) remake.push(id)
  }
  if (remake.length) await (await import('../tiktok-publisher/matrix')).publishMatrixService.retryVariants(remake)
}
