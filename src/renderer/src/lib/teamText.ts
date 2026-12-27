import { i18n } from '@/i18n'
import { TEAM_PRESET_ROLES, type TeamFeature, type TeamSwitch } from '../../../shared/cloud/team'
import type { PageDenied } from './teamAccess'

/** 成员与权限的界面文字（locales/team）。不依赖组件里有没有 useI18n，网页也能直接用 */
export const tt = (key: string, params: Record<string, unknown> = {}): string =>
  (i18n.global.t as (key: string, named: Record<string, unknown>) => string)(`team.${key}`, params)

export const featureText = (feature: TeamFeature) => tt(`features.${feature}`)
export const switchText = (name: TeamSwitch) => tt(`switches.${name}.name`)
/** 内置角色没改过名就跟随界面语言 */
export const roleText = (id: string, name: string) => {
  const preset = TEAM_PRESET_ROLES.find((role) => role.id === id)
  return preset && preset.name === name ? tt(`presets.${id}.name`) : name
}

export const needSwitchText = (name: TeamSwitch) => tt('need.switch', { name: switchText(name) })
export function deniedText(denied: PageDenied): string {
  if (denied.kind === 'owner') return tt('need.owner')
  if (denied.kind === 'closed') return tt('need.closed')
  if (denied.kind === 'shops') return tt('need.shops')
  if (denied.kind === 'switch') return needSwitchText(denied.name)
  return tt(denied.level === 'edit' ? 'need.edit' : 'need.switch', { name: featureText(denied.feature) })
}

/** 「今天 14:32」「昨天 21:36」「12-20 18:02」 */
export function teamTime(value: number | null | undefined): string {
  if (!value) return ''
  const at = new Date(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  const clock = `${pad(at.getHours())}:${pad(at.getMinutes())}`
  const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toDateString() }
  if (at.toDateString() === day(0)) return tt('time.today', { time: clock })
  if (at.toDateString() === day(-1)) return tt('time.yesterday', { time: clock })
  const date = `${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  return `${at.getFullYear() === new Date().getFullYear() ? '' : `${at.getFullYear()}-`}${date} ${clock}`
}

/** 明细里的时间（云端存的是标准格式）换成当地时间 */
export const detailText = (value: string) => value.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)/g, (raw) => teamTime(Date.parse(raw)) || raw)
