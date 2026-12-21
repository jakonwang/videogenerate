import assert from 'node:assert/strict'
import { livePhotoProgress } from '../src/renderer/src/ui/views/live-photo/progress'

// 视频失败要说清楚是哪一种：平台没给原因、平台超时、还是给了具体原因
const kind = (error: string) =>
  livePhotoProgress({
    sourceType: 'reference_replace',
    error,
    packagingStatus: 'failed',
    autoFlowStatus: { status: 'failed_terminal', failedStage: 'video', currentStage: 'video_generation', retryCount: 2 },
  } as any).failure?.kind

assert.equal(kind('[retry_limit] Video generation retry limit reached after 2 attempts. Task failed'), 'video_unexplained')
assert.equal(kind('平台返回失败'), 'video_unexplained')
assert.equal(kind('任务超过 15 分钟未完成'), 'video_timeout')
assert.equal(kind('失败了超时 请重试'), 'video_timeout')
assert.equal(kind('内容违规，平台拒绝生成'), 'video')
console.log('live photo failure label smoke ok')
