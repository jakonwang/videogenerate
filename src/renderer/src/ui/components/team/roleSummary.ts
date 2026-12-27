import { TEAM_FEATURES, type TeamRole } from '../../../../../shared/cloud/team'
import { featureText, switchText, tt } from '@/lib/teamText'

/** 选角色时下面的一句话：没改过的内置角色用写好的，其余按权限拼 */
export function roleSummary(role: TeamRole): string {
  if (role.builtin && !role.changed) return tt(`presets.${role.id}.desc`)
  const list = (level: 'edit' | 'view') => TEAM_FEATURES.filter((feature) => role.features[feature] === level).map(featureText).join(tt('sep'))
  const parts = [
    list('edit') && tt('summary.edit', { list: list('edit') }),
    list('view') && tt('summary.view', { list: list('view') }),
    role.switches.length && tt('summary.can', { list: role.switches.map(switchText).join(tt('sep')) }),
  ].filter(Boolean)
  return parts.length ? parts.join(' ') : tt('summary.nothing')
}
