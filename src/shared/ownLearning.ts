/**
 * 店长「越做越准」：自己发的片子留一份配方，和成绩、打回原因对上，下一条照着排先后。
 * 数不够就不下结论；不同品类分开算。
 */
import type { ProductionResult } from './dailyProduction'
import type { ViralKind } from './viralKinds'
import type { ViralShotAction } from './viralShoot'

export type RejectReason = 'pieces' | 'design' | 'size' | 'face' | 'background' | 'hands' | 'material' | 'other'
export type RecipeScene = 'outdoor' | 'cafe' | 'dressing' | 'shop' | 'desk' | 'bedroom' | 'home' | 'other'
export type RecipeLength = 'short' | 'middle' | 'long'
export type RecipeDim = ProductionResult['dim']

/** 一条成片是怎么做的 + 发出去怎么样。没记录的项留空，不猜 */
export type OwnRecipe = {
  /** viral:xxx、livephoto:xxx……；自己上传的是 publish:发布任务编号 */
  ref: string
  kind?: ViralKind
  productId?: string
  code?: string
  reference?: string
  opening?: ViralShotAction
  actions?: ViralShotAction[]
  scene?: RecipeScene
  face?: boolean
  durationSec?: number
  music?: { id: string; title: string }
  account?: { id: string; name: string }
  postedAt?: number
  videoId?: string
  /** 编号核实过（平台给的，或发布时间差几秒以内）；没核实的不拿来算成绩 */
  sure?: boolean
  views?: number
  orders?: number
  spend?: number
  revenue?: number
}

/** 至少这么多条花过投放钱的，才说这种做法好不好。参考视频就是那一条，一条也能说 */
export const LEARN_MIN_VIDEOS: Record<RecipeDim, number> = { reference: 1, opening: 3, moves: 3, scene: 3, face: 3, length: 3, music: 5, account: 5 }
/** 花的钱至少够「平均出 3 单」 */
export const LEARN_MIN_ORDERS = 3

export type AiManagerOwnLearning = {
  kinds: Array<{ kind: ViralKind; posted: number; measured: number; orders: number; good: ProductionResult[]; bad: ProductionResult[] }>
  /** 近 60 天被打回的原因，多的在前 */
  rejects: Array<{ reason: RejectReason; count: number }>
  /** 同一款同一个毛病反复出现的 */
  repeated: Array<{ productId: string; name: string; reason: RejectReason; count: number }>
  /** 连着被打回、已经不再照着拍的参考 */
  stopped: number
  /** 编号没核实、没算进来的 */
  unsure: number
}
