import type { PublishErrorCode, PublishErrorParams } from '../../../shared/publishErrors'
import type { PhotoMode, PhotoProduct } from '../../../shared/photoPost'

export type CreatokPublishState = 'draft' | 'prechecking' | 'ready' | 'uploading' | 'queued' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'cancelled' | 'result_unknown'

export type CreatokMusic = { id: string; title: string; author?: string; url?: string; duration?: number | string; cover_url?: string; play_url?: string }
export type CreatokConnection = { uid: string; name: string; timezone?: string; capabilities?: Record<string, unknown> }
export type CreatokProduct = { id: string; title: string; imageUrl?: string }
export type CreatokPrecheck = { ok: boolean; errors?: string[]; warnings?: string[] }

export type CreatokPublishVariant = {
  status: 'pending' | 'rendering' | 'ready' | 'failed'
  /** 0 = 原版（不改视频，只用原文案）；其余按序号决定微调幅度 */
  index: number
  /** 改视频前的原始文件 */
  originalVideoPath: string
  video: boolean
  caption: boolean
  error?: string
}

export type CreatokPublishLocalize = {
  status: 'pending' | 'rendering' | 'ready' | 'failed'
  language: 'vi' | 'th' | 'id' | 'ms' | 'en'
  voice: 'female' | 'male'
  /** 原声：压低当背景（duck）或去掉（mute） */
  originalAudio: 'duck' | 'mute'
  /** 把原片底部字幕区域模糊掉再压新字幕 */
  coverOldSubtitles: boolean
  originalVideoPath: string
  /** 原片里没有说话：只翻译了标题和描述，视频没改 */
  noSpeech?: boolean
  /** 处理到哪一步，界面显示用 */
  stage?: 'recognizing' | 'translating' | 'voicing' | 'rendering'
  error?: string
}

export type CreatokPublishTask = {
  id: string
  sourceTaskId?: string
  sourceShotId?: string
  /** 图文任务没有视频，是空字符串 */
  sourceVideoPath: string
  /** 不填 = 视频 */
  kind?: 'video' | 'photo'
  /** 图文：按顺序的图片，第一张是封面 */
  photoPaths?: string[]
  photoMode?: PhotoMode
  photoProducts?: Array<PhotoProduct | null>
  posterPath?: string
  connectionUid?: string
  connectionName?: string
  /** 日常发：故意不挂车。没有这个标记又没商品的，是忘了关联，照样拦下 */
  noCart?: true
  productId?: string
  productTitle?: string
  productLinkTitle?: string
  videoTitle?: string
  description?: string
  tags?: string[]
  music?: CreatokMusic
  /** 片子里有人说话（剧情创意）：不配音乐，平台的音乐会盖住原声，又没有调音量的地方 */
  speech?: true
  scheduleAt?: string
  timezone?: string
  precheckEnabled?: boolean
  aiGenerated?: boolean
  operationId: string
  idempotencyKey: string
  assetId?: string
  preparedVideo?: unknown
  remoteJobId?: string
  state: CreatokPublishState
  precheck?: CreatokPrecheck
  error?: { kind?: string; reason?: string; /** 原因代码和参数，界面按语言显示；旧记录没有 */ code?: PublishErrorCode; params?: PublishErrorParams; /** 平台原话 */ detail?: string; message: string; requestId?: string; stage?: string; resultUnknown?: boolean; /** 平台建了的任务编号 */ jobId?: string; /** 肯定没交出去：提交前就失败，或平台明确拒绝 */ notSent?: true }
  /** Local product (product library) this video belongs to. */
  localProductId?: string
  /** Content hub reference of the source output, e.g. `clone:<id>`. */
  sourceRef?: string
  createdBy?: 'user' | 'ai_producer'
  /** 矩阵发布：同一批分发出来的任务共用一个批次号 */
  matrixBatchId?: string
  /** 矩阵发布：这条是哪个源任务分发出来的 */
  matrixSourceId?: string
  /** 矩阵发布：每个号一个不重复的版本。pending/rendering 时不能提交。 */
  variant?: CreatokPublishVariant
  /** 多语言版：这条是某个视频的外语版本。pending/rendering 时不能提交。 */
  localize?: CreatokPublishLocalize
  /** GeeLark 发布完成后的作品链接 */
  geelarkShareLink?: string
  /** 发出去之后的 TikTok 视频编号，和 GMV MAX 素材编号是同一个 */
  tiktokVideoId?: string
  /** 到点后问平台真发出去没有（postCheck.ts）；at = 0 表示还没问成过 */
  postCheck?: { at: number; status: 'posted' | 'pending' | 'failed' | 'unknown'; reason?: string; /** 超过一天没对上，已经提醒过 */ reminded?: boolean; /** 连着几次记录太多没读到它：隔得越来越久再问 */ missed?: number }
  createdAt: number
  updatedAt: number
}
