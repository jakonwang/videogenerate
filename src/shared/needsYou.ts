/** 「需要你处理」：停在那里、你不动手就不会往下走的任务。列表、数字都用同一个判断。 */
import { isGeelarkAccount } from './geelark'
import { isPhotoPost, photoPostProblem, type PhotoPostFields } from './photoPost'

/** 图生视频：待挑图、待确认摆放、失败停下、没过检查停下。自动重试的、自己点暂停的、排队等下一批的不算 */
export function livePhotoNeedsYou(item: {
  packagingStatus?: string
  awaitingStillPick?: boolean
  awaitingPlacement?: boolean
  heldForNextBatch?: boolean
  waitingShot?: boolean
  error?: string
  autoFlowStatus?: { status?: string; paused?: boolean; lastError?: string }
}): boolean {
  if (item.packagingStatus === 'completed') return false
  if (item.awaitingStillPick || item.awaitingPlacement) return true
  if (item.heldForNextBatch || item.waitingShot) return false
  const auto = item.autoFlowStatus
  if (auto?.paused) {
    const reason = String(item.error || auto.lastError || '')
    return Boolean(reason) && !reason.includes('[remote_pending]')
  }
  return auto?.status === 'failed_terminal' || (item.packagingStatus === 'failed' && auto?.status !== 'failed_retryable')
}

/** tk创意室：失败、待挑图、等你决定、账号要重新登录 */
export function creativeShotNeedsYou(shot: { status?: string; remoteStatus?: string; awaitingStillPick?: boolean }): boolean {
  if (shot.status === 'completed') return false
  return shot.status === 'failed' || shot.status === 'requires_manual' || Boolean(shot.awaitingStillPick)
    || shot.remoteStatus === 'paused_auth' || shot.remoteStatus === 'paused_error'
}

type PublishFields = PhotoPostFields & {
  state?: string
  sourceVideoPath?: string
  productId?: string
  music?: { id?: string }
  speech?: boolean
  variant?: { status?: string }
  localize?: { status?: string }
}

/** 云手机发布选不了音乐，图文由平台配，有人说话的本来就不配，都不算缺 */
export function publishMissingMusic(task: PublishFields): boolean {
  return !isPhotoPost(task) && !isGeelarkAccount(task.connectionUid) && !task.speech && !task.music?.id
}

/** 视频发布：失败、结果不明、版本没生成出来，或还缺账号 / 商品 / 标题 / 音乐 */
export function publishTaskNeedsYou(task: PublishFields): boolean {
  if (task.state === 'failed' || task.state === 'result_unknown') return true
  if (['published', 'uploading', 'queued', 'scheduled', 'publishing', 'prechecking', 'cancelled'].includes(String(task.state))) return false
  const making = [task.variant?.status, task.localize?.status]
  if (making.includes('failed')) return true
  if (making.some((status) => status === 'pending' || status === 'rendering')) return false
  if (isPhotoPost(task)) return Boolean(photoPostProblem(task))
  return !task.sourceVideoPath || !task.connectionUid || !String(task.videoTitle || '').trim()
    || (!task.productId && !isGeelarkAccount(task.connectionUid)) || publishMissingMusic(task)
}
