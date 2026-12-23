export type VideoParserPlatform = import('../../../shared/videoParserPlatforms').ParsePlatform

export type VideoParserDownloadStatus = 'processing' | 'completed' | 'failed'

export type VideoParserUsedStatus = 'unused' | 'used'

export type VideoParserDownloadItem = {
  id: string
  userId: string
  shareUrl: string
  videoId: string
  platform: VideoParserPlatform
  title?: string
  author?: string
  /** 作者账号（TikTok） */
  authorHandle?: string
  coverUrl?: string
  downloadUrl?: string
  localVideoPath?: string
  thumbnailPath?: string
  status: VideoParserDownloadStatus
  error?: string
  usedStatus: VideoParserUsedStatus
  createdAt: number
  updatedAt: number
}

export type VideoParserDownloadDb = {
  items: VideoParserDownloadItem[]
}
