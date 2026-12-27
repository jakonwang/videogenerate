<script setup lang="ts">
import { computed, ref } from 'vue'
import { Ban, CircleCheck, KeyRound, Search, UserCog, UserPlus } from 'lucide-vue-next'
import { permissionsWithin, type TeamMember, type TeamMemberStatus, type TeamOverview, type TeamRole } from '../../../../../shared/cloud/team'
import KmMenu from '../km/KmMenu.vue'
import KmStatusFilter, { type KmStatus } from '../km/KmStatusFilter.vue'
import TeamAvatar from './TeamAvatar.vue'
import TeamMemberDialog from './TeamMemberDialog.vue'
import TeamPasswordDialog from './TeamPasswordDialog.vue'
import { errorText, teamClient } from './teamClient'
import { askConfirm, notify } from '@/lib/askUser'
import { teamAccess } from '@/lib/teamAccess'
import { roleText, teamTime, tt } from '@/lib/teamText'

const props = defineProps<{ data: TeamOverview; actionsTo: string }>()
const emit = defineEmits<{ changed: [] }>()

const TAG: Record<TeamMemberStatus, string> = { active: 'success', pending: 'warning', disabled: 'neutral' }
const status = ref('all')
const keyword = ref('')
const roleId = ref('')
const dialog = ref<{ member: TeamMember | null } | null>(null)
const password = ref<{ member: TeamMember; password?: string } | null>(null)
const busy = ref('')

const count = (key: TeamMemberStatus) => props.data.members.filter((member) => member.status === key).length
const filters = computed<KmStatus[]>(() => [
  { key: 'all', label: tt('status.all'), count: props.data.members.length },
  { key: 'active', label: tt('status.active'), count: count('active'), tone: 'done' },
  { key: 'pending', label: tt('status.pending'), count: count('pending'), tone: 'pending' },
  { key: 'disabled', label: tt('status.disabled'), count: count('disabled'), tone: 'paused' },
])
const shown = computed(() => {
  const word = keyword.value.trim().toLowerCase()
  return props.data.members.filter((member) =>
    (status.value === 'all' || member.status === status.value) && (!roleId.value || member.roleId === roleId.value) && (!word || `${member.name} ${member.account}`.toLowerCase().includes(word)))
})
const full = computed(() => props.data.seats.used >= props.data.seats.total)

/** 副管理员只能给出自己有的权限，也不能再给出副管理员 */
const grantable = computed<TeamRole[]>(() => {
  const me = teamAccess.value
  return me ? props.data.roles.filter((role) => !role.manageMembers && permissionsWithin(role, me)) : props.data.roles
})
/** 副管理员：自己和别的副管理员不能动；权限、店铺、每日点数比自己多的只能停用（和云端的检查一致） */
function touch(member: TeamMember): 'all' | 'disable' | '' {
  const me = teamAccess.value
  if (!me) return 'all'
  if (member.id === me.memberId || props.data.roles.find((role) => role.id === member.roleId)?.manageMembers) return ''
  const within = grantable.value.some((role) => role.id === member.roleId)
    && (!me.shops || Boolean(member.shops?.every((shop) => me.shops!.some((own) => own.key === shop.key))))
    && (me.dailyPoints === null || (member.dailyPoints !== null && member.dailyPoints <= me.dailyPoints))
  if (within) return 'all'
  return member.status === 'disabled' ? '' : 'disable'
}
const shopsText = (member: TeamMember) => (member.shops ? member.shops.map((shop) => shop.name || shop.key).join(tt('sep')) || '—' : tt('allShops'))
const num = (value: number) => value.toLocaleString('en-US')

async function setStatus(member: TeamMember, next: 'active' | 'disabled') {
  if (next === 'disabled' && !(await askConfirm(tt('disable.text'), { title: tt('disable.title', { name: member.name }), ok: tt('actions.disable'), danger: true }))) return
  busy.value = member.id
  try {
    await teamClient.patchMember(member.id, { status: next })
    notify(tt(next === 'disabled' ? 'disable.done' : 'enable.done', { name: member.name }), 'success')
    emit('changed')
  } catch (error) {
    notify(errorText(error), 'error')
  } finally {
    busy.value = ''
  }
}
function saved(member: TeamMember, initial?: string) {
  dialog.value = null
  emit('changed')
  if (initial) password.value = { member, password: initial }
  else notify(tt('member.saved'), 'success')
}
</script>

<template>
  <Teleport defer :to="actionsTo">
    <button type="button" class="vg-btn vg-btn--primary" data-testid="team-add" :disabled="full" :title="full ? tt('seatsFull') : undefined" @click="dialog = { member: null }"><UserPlus :size="15" /> {{ tt('member.add') }}</button>
  </Teleport>

  <div class="tm">
    <KmStatusFilter v-model="status" :items="filters">
      <label class="vg-search"><Search :size="15" /><input v-model="keyword" class="vg-input" data-testid="team-search" :placeholder="tt('member.search')" /></label>
      <select v-model="roleId" class="vg-select tm__role" data-testid="team-role-filter" :aria-label="tt('member.role')">
        <option value="">{{ tt('member.allRoles') }}</option>
        <option v-for="role in data.roles" :key="role.id" :value="role.id">{{ roleText(role.id, role.name) }}</option>
      </select>
      <span class="tm__seats vg-num" data-testid="team-seats">{{ tt('seats', { used: data.seats.used, total: data.seats.total }) }}</span>
    </KmStatusFilter>

    <div v-if="shown.length" class="tm__table">
      <table class="vg-table">
        <thead>
          <tr>
            <th>{{ tt('member.member') }}</th><th>{{ tt('member.role') }}</th><th>{{ tt('member.shops') }}</th><th>{{ tt('member.lastLogin') }}</th>
            <th class="num">{{ tt('member.pointsToday') }}</th><th class="tm__status">{{ tt('member.status') }}</th><th class="tm__more"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(member, index) in shown" :key="member.id" :class="{ 'is-off': member.status === 'disabled' }" :data-testid="`team-member-${member.id}`">
            <td><div class="tm__who"><TeamAvatar :name="member.name" /><div><b>{{ member.name }}</b><small>{{ member.account }}</small></div></div></td>
            <td>{{ roleText(member.roleId, member.roleName) }}</td>
            <td><span class="tm__shops" :title="shopsText(member)">{{ shopsText(member) }}</span></td>
            <td class="tm__time">{{ teamTime(member.lastLoginAt) || tt('neverLogin') }}</td>
            <td class="num">{{ num(member.pointsToday) }}<span v-if="member.dailyPoints !== null" class="tm__cap"> / {{ num(member.dailyPoints) }}</span></td>
            <td class="tm__status"><span class="km-tag" :class="TAG[member.status]">{{ tt(`status.${member.status}`) }}</span></td>
            <td class="tm__more">
              <KmMenu v-if="touch(member)" sm :up="index > 2 && index >= shown.length - 2" :testid="`team-more-${member.id}`">
                <button v-if="touch(member) === 'all'" type="button" :disabled="busy === member.id" @click="dialog = { member }"><UserCog :size="16" />{{ tt('actions.edit') }}</button>
                <button v-if="touch(member) === 'all'" type="button" :disabled="busy === member.id" @click="password = { member }"><KeyRound :size="16" />{{ tt('actions.resetPassword') }}</button>
                <button v-if="member.status === 'disabled'" type="button" :disabled="busy === member.id" @click="setStatus(member, 'active')"><CircleCheck :size="16" />{{ tt('actions.enable') }}</button>
                <button v-else type="button" class="danger" :disabled="busy === member.id" @click="setStatus(member, 'disabled')"><Ban :size="16" />{{ tt('actions.disable') }}</button>
              </KmMenu>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <section v-else class="vg-card">
      <div class="vg-empty">
        <span class="vg-empty__icon"><UserPlus :size="22" /></span>
        <h3>{{ tt(data.members.length ? 'member.noMatch' : 'member.empty') }}</h3>
        <p v-if="!data.members.length">{{ tt('member.emptyHint') }}</p>
      </div>
    </section>
    <p class="tm__note">{{ tt('pointsNote') }}</p>
  </div>

  <TeamMemberDialog v-if="dialog" :member="dialog.member" :data="data" :roles="grantable" @close="dialog = null" @saved="saved" />
  <TeamPasswordDialog v-if="password" :member="password.member" :password="password.password" @close="password = null" @changed="emit('changed')" />
</template>

<style scoped>
.tm { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.tm :deep(.km-filterrow__right) { flex: 1; justify-content: flex-start; gap: 10px 16px; margin-left: 0; }
.tm__role { width: 130px; }
.tm__seats { margin-left: auto; white-space: nowrap; }
.tm__table { border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.tm__table th { position: static; white-space: nowrap; }
.tm__table th:first-child { border-top-left-radius: var(--km-radius-lg); padding-left: 16px; }
.tm__table th:last-child { border-top-right-radius: var(--km-radius-lg); }
.tm__table td:first-child { padding-left: 16px; }
.tm__who { display: flex; align-items: center; gap: 12px; min-width: 0; }
.tm__who > div { min-width: 0; }
.tm__who b { display: block; color: var(--km-text); font-size: 14px; font-weight: 600; line-height: 20px; }
.tm__who small { display: block; color: var(--km-muted); font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.tm__shops { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.tm__time { white-space: nowrap; font-variant-numeric: tabular-nums; }
.tm__table .num { white-space: nowrap; }
.tm__cap { color: var(--km-muted); }
.tm__table .tm__status { padding-left: 32px; white-space: nowrap; }
.tm__table .tm__more { width: 96px; padding-right: 16px; text-align: right; }
.tm__more :deep(.vg-menu) { min-width: 152px; text-align: left; }
.tm__more :deep(.vg-menu-wrap > .vg-btn) { border-color: transparent; background: transparent; color: var(--km-body); }
.tm__more :deep(.vg-menu-wrap > .vg-btn:hover) { background: var(--km-hover); }
.tm__more :deep(.vg-menu-wrap > .vg-btn[aria-expanded='true']) { background: var(--km-selected); color: var(--km-brand-text); }
.is-off td, .is-off .tm__who b { color: var(--km-muted); }
.tm__note { margin: 0; color: var(--km-muted); font-size: 13px; }
</style>
