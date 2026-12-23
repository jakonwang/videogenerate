/**
 * AI 店长「按利润复盘每类动作」：主进程算、界面显示，共用这一份类型。
 * 前后对比只能当参考，不等于就是这件事带来的。
 */
import type { AiManagerToolKey } from './aiManager'

/** 满这么多次能核对的，才下结论 */
export const PROFIT_REVIEW_MIN_SAMPLES = 5

/** more 多做；keep 照旧；less 少做；unknown 还看不出来 */
export type AiManagerProfitVerdict = 'more' | 'keep' | 'less' | 'unknown'

/**
 * 没法核对的原因：
 * waiting 还没到 7 天（或投放数据还没到）；video 不知道做出来的是哪条 TikTok 视频；cost 商品没填成本；
 * mixed 前后 7 天里同一个计划 / 商品还做了别的事，分不清；repeat 7 天内对同一个目标重复做，合成一次算；
 * data 那几天的投放数据不全；target 这类事不直接对应某个计划或商品
 */
export type AiManagerProfitSkip = 'waiting' | 'video' | 'cost' | 'mixed' | 'repeat' | 'data' | 'target'
export const AI_MANAGER_PROFIT_SKIPS: AiManagerProfitSkip[] = ['waiting', 'video', 'cost', 'mixed', 'repeat', 'data', 'target']

export type AiManagerProfitReviewRow = {
  tool: AiManagerToolKey
  /** 自动做的和你批准的分开看 */
  by: 'auto' | 'approved'
  /** 做成了几次 */
  count: number
  /** 其中几次能按利润核对；变化不到 5% 的算「差不多」，不进 better / worse */
  measured: number
  better: number
  worse: number
  /** 核对过的合计：扣掉全店涨跌后，7 天多赚（负数 = 少赚）多少；一次都没核对就是 null */
  profitDelta: number | null
  verdict: AiManagerProfitVerdict
  /** 一句中文大白话，给店长和 Claude 看；界面按数字自己翻译 */
  why: string
  /** 没核对的各是什么原因 */
  skipped: Partial<Record<AiManagerProfitSkip, number>>
}

export type AiManagerProfitReview = {
  at: number
  /** 看的是最近多少天做的事 */
  days: number
  /** 投放数据完整到哪一天 */
  dataThrough: string
  currency: string
  rows: AiManagerProfitReviewRow[]
}
