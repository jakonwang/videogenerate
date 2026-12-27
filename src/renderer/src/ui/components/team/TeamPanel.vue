<script setup lang="ts">
/**
 * 设置 → 成员与权限：成员 / 角色 / 操作记录三个标签。电脑端 SettingsView 和网页 MeView 共用。
 * 页头右边的按钮（添加成员、保存、导出）传送到 actionsTo 指的位置。
 * 从别处直接打开某个标签：地址带 ?section=team&tab=roles（members / roles / logs）。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { LogIn, RefreshCw, Users } from 'lucide-vue-next'
import type { TeamOverview } from '../../../../../shared/cloud/team'
import KmTabs from '../km/KmTabs.vue'
import UiSkeleton from '../UiSkeleton.vue'
import TeamMembers from './TeamMembers.vue'
import TeamRoles from './TeamRoles.vue'
import TeamLogs from './TeamLogs.vue'
import { errorText, teamClient } from './teamClient'
import { confirmTeamLeave } from './teamLeave'
import { tt } from '@/lib/teamText'

const props = defineProps<{ loggedIn: boolean; actionsTo: string }>()
defineEmits<{ login: [] }>()
const TABS = ['members', 'roles', 'logs'] as const
type Tab = (typeof TABS)[number]
const route = useRoute()
const router = useRouter()
const tabOf = (value: unknown): Tab => TABS.find((key) => key === String(value || '')) ?? 'members'
const tab = ref<Tab>(tabOf(route.query.tab))
const data = ref<TeamOverview | null>(null)
const error = ref('')
const loading = ref(false)

const items = computed(() => [
  { key: 'members', label: tt('tabs.members'), count: data.value?.members.length, testid: 'team-tab-members' },
  { key: 'roles', label: tt('tabs.roles'), count: data.value?.roles.length, testid: 'team-tab-roles' },
  { key: 'logs', label: tt('tabs.logs'), testid: 'team-tab-logs' },
])

async function load() {
  if (!props.loggedIn) return
  loading.value = true
  try {
    data.value = await teamClient.overview()
    error.value = ''
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    loading.value = false
  }
}
async function choose(next: string) {
  if (next === tab.value || !(await confirmTeamLeave())) return
  tab.value = tabOf(next)
  void router.replace({ query: { ...route.query, section: 'team', tab: tab.value } })
}
watch(() => [route.query.section, route.query.tab], ([section, value]) => { if (section === 'team' && value) void choose(String(value)) })
watch(() => props.loggedIn, () => void load())
onBeforeRouteLeave(() => confirmTeamLeave())
onMounted(load)
</script>

<template>
  <div class="team" data-testid="team-panel">
    <section v-if="!loggedIn" class="vg-card">
      <div class="vg-empty">
        <span class="vg-empty__icon"><Users :size="22" /></span>
        <h3>{{ tt('login.title') }}</h3>
        <p>{{ tt('login.desc') }}</p>
        <button type="button" class="vg-btn vg-btn--primary" data-testid="team-login" @click="$emit('login')"><LogIn :size="15" /> {{ tt('login.go') }}</button>
      </div>
    </section>
    <template v-else>
      <KmTabs :model-value="tab" :items="items" @update:model-value="choose" />
      <div v-if="error" class="vg-notice vg-notice--danger" data-testid="team-error">
        <span>{{ error }}</span>
        <button type="button" class="vg-btn vg-btn--sm" :disabled="loading" @click="load"><RefreshCw :size="14" :class="{ 'vg-spin': loading }" /> {{ tt('retry') }}</button>
      </div>
      <template v-if="data">
        <TeamMembers v-if="tab === 'members'" :data="data" :actions-to="actionsTo" @changed="load" />
        <TeamRoles v-else-if="tab === 'roles'" :data="data" :actions-to="actionsTo" @changed="load" />
        <TeamLogs v-else :data="data" :actions-to="actionsTo" />
      </template>
      <section v-else-if="!error" class="vg-card"><UiSkeleton variant="list" :count="5" /></section>
    </template>
  </div>
</template>

<style scoped>
.team { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
</style>
