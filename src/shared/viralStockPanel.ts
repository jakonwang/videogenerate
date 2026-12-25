/**
 * 「先挑图再拍」：界面和后台的约定。开关是 DailyProductionSettings.pickFirst（默认关）。
 * 打开后每天出片不再现画现拍：按出片条数自动补图 → 软件挑 → 合格的进图库 → 从图库取图拍。
 */
import type { ViralKind } from './viralKinds'
import type { ViralShotAction } from './viralShoot'

/** 软件挑过、等人看一眼的图；一组是同一个人、同一个场景的 1～2 张 */
export type StockPickImage = { id: string; path: string; pose: ViralShotAction; /** 软件觉得哪里可能不一样，没有就空着 */ doubt?: string }
export type StockPickGroup = { groupId: string; productId: string; productName: string; kind: ViralKind; /** 真商品图，放旁边比 */ productImage?: string; createdAt: number; images: StockPickImage[] }

export type StockPanelRow = {
  productId: string
  name: string
  imageUrl?: string
  kind: ViralKind
  /** 今天要拍几条；图库里现在没有能用的图就是 0 */
  target: number
  /** 合格、现在就能拍的够几条 */
  ready: number
  /** 等人看的有几组 */
  waiting: number
  /** 正在画 */
  drawing: boolean
  /** 近 7 天画了几张、合格几张 */
  drawn: number
  passed: number
  /** 停了的原因（连画 20 张没有合格的） */
  stopped?: string
  /** 没停，但现在没画或没拍的原因，给人看的一句话 */
  why?: string
}

export type StockPanel = {
  enabled: boolean
  /** true：软件挑过的还要人点一下才用。考卷没达标前一直是 true，不能在界面上关 */
  needsYou: boolean
  rows: StockPanelRow[]
  /** 等你看的，旧的在前 */
  waiting: StockPickGroup[]
  /** 现在为什么没在画，给人看的一句话 */
  note?: string
}

/** 一组里每张都要有结论 */
export type StockJudgeInput = { groupId: string; images: Record<string, boolean> }

/** window.api.contentHub 上的方法，IPC 是 contentHub:同名；网页版同名 */
export type StockPanelApi = {
  aiManagerStockPanel(): Promise<StockPanel>
  aiManagerStockJudge(input: StockJudgeInput): Promise<StockPanel>
  /** 换了商品图、补了尺寸以后，重新打开停掉的款 */
  aiManagerStockRestart(productId: string): Promise<StockPanel>
}
