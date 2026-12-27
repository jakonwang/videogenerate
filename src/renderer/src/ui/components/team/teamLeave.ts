import { ref } from 'vue'
import { askConfirm } from '@/lib/askUser'
import { tt } from '@/lib/teamText'

/** 角色有没保存的修改：切角色、切标签、换设置栏目、离开页面前都要问一句 */
export const teamDirty = ref(false)
export async function confirmTeamLeave(): Promise<boolean> {
  if (!teamDirty.value) return true
  if (!(await askConfirm(tt('role.leaveText'), { title: tt('role.leaveTitle'), ok: tt('role.leaveOk'), danger: true }))) return false
  teamDirty.value = false
  return true
}
