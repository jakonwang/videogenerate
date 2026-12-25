/**
 * 爆款拍法出图用哪个模型：一般用一个，高难度的换一个更准的。总后台能改；没设、缺字段、模型名不认识都用默认值。
 */
import { VIRAL_IMAGE_MODEL_OPTIONS } from './aiModels'
import type { ViralKind } from './viralKinds'
import { isWornAction, type ViralShotAction } from './viralShoot'

/** 哪些情况可以算高难度；顺序就是界面上的顺序 */
export const VIRAL_HARD_CASES = ['bracelet', 'necklace', 'tray', 'redraw', 'earringWorn', 'ringWorn'] as const
export type ViralHardCase = (typeof VIRAL_HARD_CASES)[number]
export const VIRAL_HARD_CASE_LABELS: Record<ViralHardCase, string> = {
  bracelet: '手链、脚链',
  necklace: '项链',
  tray: '放在盒子、托盘里',
  redraw: '上一张没合格，重画',
  earringWorn: '耳环戴着',
  ringWorn: '戒指戴着',
}

export type ViralImageModelSettings = {
  /** 一般用的（小扳手） */
  normalModel: string
  /** 高难度用的（小扳手） */
  hardModel: string
  /** 哪些算高难度；空的 = 都用一般的 */
  hardCases: ViralHardCase[]
  /** 小扳手没画成（没扣费）时退回 GRS.AI */
  fallbackToGrs: boolean
}

/** 12-25 同题盲测：便宜的耳环、戒指戴着全合格，错在手链戴着和盒子；Nano Banana 3 全合格 */
export const DEFAULT_VIRAL_IMAGE_MODELS: ViralImageModelSettings = {
  normalModel: 'gpt-image-2.6',
  hardModel: 'gemini-nano-banana-3',
  hardCases: ['bracelet', 'necklace', 'tray', 'redraw'],
  fallbackToGrs: true,
}

export function cleanViralImageModels(raw: unknown): ViralImageModelSettings {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const model = (value: unknown, fallback: string) => VIRAL_IMAGE_MODEL_OPTIONS.find((option) => option.model === String(value ?? '').trim())?.model ?? fallback
  const given = Array.isArray(from.hardCases) ? from.hardCases : undefined
  const known = given && VIRAL_HARD_CASES.filter((one) => given.includes(one))
  return {
    normalModel: model(from.normalModel, DEFAULT_VIRAL_IMAGE_MODELS.normalModel),
    hardModel: model(from.hardModel, DEFAULT_VIRAL_IMAGE_MODELS.hardModel),
    // 全部取消勾选是用户选的；写了却一个都不认识，才当没设
    hardCases: known && (known.length || !given.length) ? known : [...DEFAULT_VIRAL_IMAGE_MODELS.hardCases],
    fallbackToGrs: typeof from.fallbackToGrs === 'boolean' ? from.fallbackToGrs : DEFAULT_VIRAL_IMAGE_MODELS.fallbackToGrs,
  }
}

/** touchUp = 改大小、放大重画金属：提示词和贴回的标准都照一般的那个调过，不算高难度 */
export function pickViralImageModel(settings: unknown, input: { kind?: ViralKind; action: ViralShotAction; redraw?: boolean; touchUp?: boolean }): string {
  const { normalModel, hardModel, hardCases } = cleanViralImageModels(settings)
  if (input.touchUp) return normalModel
  const kind = input.kind ?? 'earring'
  const worn = isWornAction(input.action)
  const is: Record<ViralHardCase, boolean> = {
    bracelet: kind === 'bracelet' || kind === 'anklet',
    necklace: kind === 'necklace',
    tray: input.action === 'tray',
    redraw: Boolean(input.redraw),
    earringWorn: kind === 'earring' && worn,
    ringWorn: kind === 'ring' && worn,
  }
  return hardCases.some((one) => is[one]) ? hardModel : normalModel
}
