/**
 * 剧情创意：把商品编进小短剧或创意短片。
 * 流程：想 3 个点子 → 用户挑一个 → 画人物和分镜 → 用户看过再拍 → 出成片 → 用户看过点通过。
 * 页面、流程、引擎三边共用这里的结构。
 */
import type { LocalizeLanguage } from './localize'

export type StoryKind = 'drama' | 'creative'
/** 人物开口说 / 旁白讲故事（短剧里关键的一句由人物说）/ 只上字幕 */
export type StoryVoice = 'speak' | 'narrate' | 'caption'

export type StoryIdea = {
  genre?: StoryGenre
  id: string
  /** 中文 */
  title: string
  /** 开头 3 秒、反转、商品怎么出现：中文，给用户看 */
  hook: string
  twist: string
  product: string
  shots: number
  seconds: number
  people: number
}

export type StoryCast = {
  id: string
  /** 中文称呼和一句话说明，给用户看 */
  name: string
  look: string
  /** 出图用的英文外貌：年龄、脸、头发、衣服 */
  prompt: string
  /** 旁白和配音选男声女声 */
  gender: 'female' | 'male'
  /** 猫狗当主角：英文叫法 cat、dog；是人就没有 */
  animal?: string
  path?: string
  problem?: string
}

export type StoryLine = {
  mode: StoryVoice
  /** mode=speak 时是哪个人物；画面里只有这个人开口 */
  speaker?: string
  /** 成片语言（默认越南语） */
  text: string
  /** 中文意思，给用户看 */
  zh: string
}

/** none 没有商品；seen 戴着、拿着，能看见；close 商品近景；morph 变成商品（首帧、尾帧各一张） */
export type StoryProductUse = 'none' | 'seen' | 'close' | 'morph'

export type StoryShot = {
  id: string
  /** 短剧分两段：前面纯剧情，后面同一个地方揭底，原因就是商品（12-28 加，旧片子没有） */
  part?: 'story' | 'reveal'
  /** 中文，这个镜头发生什么 */
  scene: string
  /** 出现的人物 */
  cast: string[]
  product: StoryProductUse
  /** 成片里用几秒 */
  seconds: number
  line?: StoryLine
  /** 英文出图词、动作词；morph 时 imagePrompt 是首帧，lastPrompt 是有真商品的尾帧 */
  imagePrompt: string
  videoPrompt: string
  lastPrompt?: string
}

export type StoryImage = {
  /** drawing 正在画；unsure 没查成，要用户自己看；bad 画了几次都不对，保留最后一张 */
  status: 'drawing' | 'ok' | 'unsure' | 'bad'
  path?: string
  /** morph 的尾帧 */
  lastPath?: string
  problem?: string
  tries: number
}

export type StoryHeard = { from: number; to: number; text: string }

export type StoryTake = {
  id: string
  status: 'submitting' | 'running' | 'ok' | 'unsure' | 'bad' | 'failed'
  modelId: string
  taskId?: string
  path?: string
  /** 平台实际给的时长 */
  sec?: number
  /** 从平台听写到的话，字幕按它对时间 */
  heard?: StoryHeard[]
  problem?: string
  /** 提交时断了，可能已经扣费：不自动重买 */
  maybePaid?: true
  at: number
}

/** story：短剧整条看不看得懂（12-27 加，旧片子没有） */
export type StoryCheck = { key: 'story' | 'product' | 'lines' | 'people' | 'aiLabel'; state: 'ok' | 'look' | 'bad'; note?: string }

export type StoryStatus =
  /** 想点子 */
  | 'thinking'
  /** 等用户挑 */
  | 'pick'
  /** 写分镜、画人物和分镜 */
  | 'drawing'
  /** 等用户看分镜 */
  | 'board'
  /** 拍视频、剪成片、检查 */
  | 'shooting'
  /** 等用户看成片 */
  | 'review'
  /** 用户点了通过 */
  | 'done'
  | 'failed' | 'stopped'

/** 剧情按谁和谁的事来分 */
export const STORY_GENRES = ['office', 'couple', 'friends', 'family', 'pets'] as const
export type StoryGenre = (typeof STORY_GENRES)[number]
export const isStoryGenre = (value: unknown): value is StoryGenre => STORY_GENRES.includes(value as StoryGenre)

export type StoryJob = {
  id: string
  kind: StoryKind
  /** 剧情类型，挑了点子才定；以前的片子没有 */
  genre?: StoryGenre
  /** 续集才有。id 是第 1 集的编号，name 是第 1 集的名字（第 1 集删了也还认得） */
  series?: { id: string; no: number; name: string }
  voice: StoryVoice
  productId: string
  productName: string
  wish?: string
  /** 成片语言，例如 vi */
  language: string
  status: StoryStatus
  /** 失败、停止前在做哪一步，「再做一次」从这里接着做 */
  resume?: 'thinking' | 'drawing' | 'shooting'
  queued?: true
  title?: string
  ideas: StoryIdea[]
  /** 之前给过的点子名字，换一批时避开 */
  oldTitles?: string[]
  ideaId?: string
  cast: StoryCast[]
  shots: StoryShot[]
  /** 按镜头编号 */
  images: Record<string, StoryImage>
  takes: Record<string, StoryTake[]>
  /** 正在做的镜头：重画、重拍时页面只转这几个 */
  working?: string[]
  finalPath?: string
  coverPath?: string
  finalSec?: number
  checks?: StoryCheck[]
  error?: string
  usage: { images: number; videos: number }
  createdAt: number
  updatedAt: number
}

export type StoryCreateInput = { /** 短剧想要哪类剧情；不给就让 AI 三个点子各来一类 */ genre?: StoryGenre; /** 拍续集：接着这条往下演，人物、语言、说话方式都沿用它的 */ from?: string; kind: StoryKind; voice: StoryVoice; productId: string; wish?: string; /** 成片语言；不给就用店铺市场的语言 */ language?: LocalizeLanguage }
/** 改台词：改了中文没改原文，就由 AI 重新翻译成片语言；改了原文就重新配中文 */
export type StoryLineEdit = { shotId: string; text?: string; zh?: string }

/** window.api.storyVideo；通道名是 storyVideo:方法名 */
export type StoryVideoApi = {
  list: () => Promise<StoryJob[]>
  /** 店铺市场的语言，新建时默认选它 */
  defaultLanguage: () => Promise<LocalizeLanguage>
  create: (input: StoryCreateInput) => Promise<StoryJob>
  /** 都不喜欢，换 3 个 */
  moreIdeas: (id: string) => Promise<StoryJob>
  /** 就用这个，开始画分镜 */
  choose: (id: string, ideaId: string) => Promise<StoryJob>
  /** 从分镜回去换点子 */
  backToIdeas: (id: string) => Promise<StoryJob>
  /** 看分镜、看成片时都能改；看成片时改完会重新合成字幕（不重拍） */
  saveLines: (id: string, edits: StoryLineEdit[]) => Promise<StoryJob>
  /** note：想怎么改，可以不填 */
  redrawShot: (id: string, shotId: string, note?: string) => Promise<StoryJob>
  /** 换人物：重画这个人和有他的镜头 */
  redrawCast: (id: string, castId: string, note?: string) => Promise<StoryJob>
  shoot: (id: string) => Promise<StoryJob>
  reshoot: (id: string, shotId: string) => Promise<StoryJob>
  approve: (id: string) => Promise<StoryJob>
  stop: (id: string) => Promise<StoryJob>
  retry: (id: string) => Promise<StoryJob>
  remove: (id: string) => Promise<void>
  costs: () => Promise<Record<string, { yuan: number; unpriced: number; est: boolean }> | null>
}

/** 同一部剧的编号：第 1 集就是它自己 */
export const storySeriesId = (job: Pick<StoryJob, 'id' | 'series'>) => job.series?.id ?? job.id
/** 有完整成片的短剧才能往下拍 */
export const storyCanGoOn = (job: Pick<StoryJob, 'kind' | 'status' | 'shots' | 'cast'>) => job.kind === 'drama' && (job.status === 'review' || job.status === 'done') && job.shots.length > 0 && job.cast.length > 0

export const STORY_REF = 'story:'
/** 小扳手 12-27 试拍的单价，只用来预估；真实花费看账本 */
export const STORY_IMAGE_YUAN = 0.12
export const STORY_VIDEO_YUAN_PER_SEC = 0.06

/** 拍的时候比成片多要一点，掐头去尾；平台最少 3 秒 */
export const storyTakeSeconds = (shot: Pick<StoryShot, 'seconds'>) => Math.min(15, Math.max(3, Math.ceil(shot.seconds + 0.4)))

/** 挑点子时的预估：人物各一张，镜头各一张；续集的人物沿用，不用再画 */
export function storyIdeaEstimate(idea: Pick<StoryIdea, 'shots' | 'seconds' | 'people'>, sequel = false) {
  const images = idea.shots + (sequel ? 0 : idea.people)
  return { images, videos: idea.shots, yuan: images * STORY_IMAGE_YUAN + (idea.seconds + idea.shots) * STORY_VIDEO_YUAN_PER_SEC }
}
/** 开拍前的预估：只算还没有合格片段的镜头 */
export function storyShootEstimate(job: Pick<StoryJob, 'shots' | 'takes'>) {
  const left = job.shots.filter((shot) => !storyTake(job.takes[shot.id]))
  return { videos: left.length, seconds: job.shots.reduce((sum, shot) => sum + shot.seconds, 0), yuan: left.reduce((sum, shot) => sum + storyTakeSeconds(shot) * STORY_VIDEO_YUAN_PER_SEC, 0) }
}
/** 成片用哪一条：最新一条合格的，没有就用最新一条没查成的 */
export function storyTake(takes: StoryTake[] | undefined): StoryTake | undefined {
  const newest = [...(takes ?? [])].reverse()
  return newest.find((take) => take.status === 'ok' && take.path) ?? newest.find((take) => take.status === 'unsure' && take.path)
}
export const storyBusy = (job: Pick<StoryJob, 'status' | 'working'>) => ['thinking', 'drawing', 'shooting'].includes(job.status) || Boolean(job.working?.length)
