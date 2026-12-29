import { reactive } from 'vue'

/**
 * 商品管理（/launch）的四个标签在顶栏里，内容在 ProductLaunchView：?pane= 属于哪个标签的规则只写在这里，
 * 标签上的数字由页面写进来。
 */
export type GoodsSection = 'store' | 'new' | 'progress' | 'analysis'

const NEW = ['new', 'link', 'classic']
const PROGRESS = ['progress', 'jobs', 'edit', 'publish', 'plan', 'records', 'launches']

export const goodsTabs = reactive({
  /** 能不能管店铺商品：网页版电脑不在线时不能；null = 页面还没打开过，先当能 */
  store: null as boolean | null,
  storeTotal: undefined as number | undefined,
  /** 还没做完的上新和换图 */
  progress: undefined as number | undefined,
})

/** 地址参数 → 标签；二级页（贴链接、改资料、发布……）算在它上一级里 */
export function goodsSection(query: Record<string, unknown> = {}): GoodsSection {
  const pane = String(query.pane || '')
  if (query.job || PROGRESS.includes(pane) || (pane === 'brand' && query.view === 'done')) return 'progress'
  if (NEW.includes(pane) || pane === 'brand' || goodsTabs.store === false) return 'new'
  return pane === 'analysis' ? 'analysis' : 'store'
}
