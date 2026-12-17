import type { SourcingRun, SourcingSourceKind } from '../../../../../../shared/sourcingPick'

/** 各货源的小标识：颜色和一两个字 */
export const SOURCE_STYLE: Record<SourcingSourceKind, { color: string; mark: string }> = {
  feishu: { color: '#3370ff', mark: '飞' },
  excel: { color: '#1d6f42', mark: 'X' },
  '1688shop': { color: '#ff6a00', mark: '16' },
  '1688search': { color: '#ff6a00', mark: '搜' },
  douyinshop: { color: '#fe2c55', mark: '抖' },
  feigua: { color: '#16b364', mark: '瓜' },
  chanmama: { color: '#ff7750', mark: '蝉' },
  taobaoshop: { color: '#ff5000', mark: '店' },
  taobao: { color: '#ff5000', mark: '淘' },
  aliexpress: { color: '#e62e04', mark: 'Ali' },
}

/** 默认名是「画像 × 货源」，货源在旁边已经写了就只显示画像；改过名的原样显示 */
export const runTitle = (run: SourcingRun) => (run.name.startsWith(`${run.profile.name} × `) ? run.profile.name : run.name)
