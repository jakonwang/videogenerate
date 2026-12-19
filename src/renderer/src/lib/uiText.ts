import { i18n } from '@/i18n'

/**
 * 界面文字：从语言包的 autoUi 分组取，跟随当前语言。
 * 模板和脚本都能用，不依赖组件里有没有 useI18n；`{p0}`、`{p1}` 按顺序填 args。
 */
export function ut(key: string, args: unknown[] = []): string {
  const named = Object.fromEntries(args.map((value, index) => [`p${index}`, value ?? '']))
  return (i18n.global.t as (key: string, named: Record<string, unknown>) => string)(`autoUi.${key}`, named)
}
