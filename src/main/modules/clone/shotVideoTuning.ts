/**
 * 复刻「出视频」的几项新行为的开关（默认全部开启，不加界面）。
 *
 * 放在项目 policy.shotVideoTuning 里（policy 原样持久化，多出的字段会保留）：
 *   {
 *     closingFrame: true,      // 尾帧：支持尾帧的模型把首帧放大当尾帧做可控推近；关掉 = 旧逻辑（首帧当尾帧）
 *     qualityCheck: true,      // 视频质检：抽首/中/尾帧和首帧比，看商品有没有漂移 / 变形
 *     maxQualityRetries: 1,    // 质检不合格自动重新生成的次数上限（0 = 只标记不重生成）
 *   }
 * 关掉某一项只要把对应字段设成 false（或 maxQualityRetries 设 0）。
 */
import type { CloneProject } from './types'

export type CloneShotVideoTuning = {
  closingFrame: boolean
  qualityCheck: boolean
  maxQualityRetries: number
}

export const DEFAULT_CLONE_SHOT_VIDEO_TUNING: CloneShotVideoTuning = {
  closingFrame: true,
  qualityCheck: true,
  maxQualityRetries: 1,
}

export function resolveCloneShotVideoTuning(project?: Pick<CloneProject, 'policy'> | null): CloneShotVideoTuning {
  const raw = project?.policy?.shotVideoTuning ?? {}
  const retries = Number(raw.maxQualityRetries)
  return {
    closingFrame: raw.closingFrame !== false,
    qualityCheck: raw.qualityCheck !== false,
    maxQualityRetries: Number.isFinite(retries) ? Math.max(0, Math.min(3, Math.floor(retries))) : DEFAULT_CLONE_SHOT_VIDEO_TUNING.maxQualityRetries,
  }
}
