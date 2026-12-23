/** Claude 说一条成片没问题，要逐项看过才算；少一项就当「拿不准」，留给用户看 */
export const CLIP_CHECKS = {
  same: '款式零件和商品图一致',
  stable: '从头到尾是同一件，没变形没消失',
  size: '首饰大小正常',
  scene: '背景、衣服、发型没照搬参考视频',
  clean: '没有酒烟药、别家品牌、乱码和多余的手指',
} as const

/** 不能带货、只当日常发（不挂车）的，也要逐项看过。中途变款、多手指、闪烁的不行；和商品图对不上没关系 */
export const DAILY_CHECKS = {
  tidy: '画面干净，没有乱码、闪烁',
  stable: '从头到尾是同一件，中途没变形没消失',
  natural: '手和脸自然，没有多余的手指',
  allowed: '没有酒、烟、药，没有别家品牌和卡通形象',
} as const
export const DAILY_CHECK_KEYS = Object.keys(DAILY_CHECKS) as Array<keyof typeof DAILY_CHECKS>
export function dailyCheckGap(row: { checks?: unknown } | undefined) {
  const checks = (row?.checks && typeof row.checks === 'object' ? row.checks : {}) as Record<string, unknown>
  return DAILY_CHECK_KEYS.filter((key) => checks[key] !== true).map((key) => DAILY_CHECKS[key]).join('、')
}

export const CLIP_CHECK_KEYS = Object.keys(CLIP_CHECKS) as Array<keyof typeof CLIP_CHECKS>

/** 还缺哪几项；全看过返回空串 */
export function clipCheckGap(row: { parts?: unknown; checks?: unknown } | undefined) {
  const checks = (row?.checks && typeof row.checks === 'object' ? row.checks : {}) as Record<string, unknown>
  const missing: string[] = CLIP_CHECK_KEYS.filter((key) => checks[key] !== true).map((key) => CLIP_CHECKS[key])
  if (String(row?.parts ?? '').trim().length < 6) missing.unshift('先列出商品图上的零件（parts）')
  return missing.join('、')
}
