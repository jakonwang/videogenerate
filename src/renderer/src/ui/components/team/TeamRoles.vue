<script setup lang="ts">
/** 左边选角色，右边改功能三档和敏感操作。只有店主能改；副管理员只读 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { CircleAlert, Copy, LoaderCircle, Lock, Plus, RotateCcw, Save, Trash2 } from 'lucide-vue-next'
import { TEAM_FEATURES, TEAM_SWITCHES, type TeamFeature, type TeamLevel, type TeamOverview, type TeamRole, type TeamSwitch } from '../../../../../shared/cloud/team'
import { errorText, teamClient } from './teamClient'
import { confirmTeamLeave, teamDirty } from './teamLeave'
import { askConfirm, askText, notify } from '@/lib/askUser'
import { featureText, roleText, switchText, tt } from '@/lib/teamText'

const props = defineProps<{ data: TeamOverview; actionsTo: string }>()
const emit = defineEmits<{ changed: [] }>()
const LEVELS: TeamLevel[] = ['none', 'view', 'edit']

const currentId = ref(props.data.roles[0]?.id ?? '')
const current = computed(() => props.data.roles.find((role) => role.id === currentId.value) ?? props.data.roles[0])
const draft = reactive({ name: '', features: {} as Record<TeamFeature, TeamLevel>, switches: new Set<TeamSwitch>() })
const busy = ref('')
const readonly = computed(() => !props.data.canEditRoles)

const same = (role: TeamRole) =>
  draft.name.trim() === role.name && TEAM_FEATURES.every((feature) => draft.features[feature] === role.features[feature]) && TEAM_SWITCHES.every((name) => draft.switches.has(name) === role.switches.includes(name))
const dirty = computed(() => Boolean(current.value && !readonly.value && !same(current.value)))
watch(dirty, (value) => { teamDirty.value = value })
onBeforeUnmount(() => { teamDirty.value = false })

function reset(role: TeamRole | undefined) {
  if (!role) return
  draft.name = role.name
  draft.features = { ...role.features }
  draft.switches = new Set(role.switches)
}
watch(current, (role, before) => { if (role?.id !== before?.id || !teamDirty.value) reset(role) }, { immediate: true })

async function choose(id: string) {
  if (id === currentId.value || !(await confirmTeamLeave())) return
  currentId.value = id
}
function toggle(name: TeamSwitch) {
  if (!draft.switches.delete(name)) draft.switches.add(name)
}
const permissions = () => ({ features: { ...draft.features }, switches: TEAM_SWITCHES.filter((name) => draft.switches.has(name)) })

async function run(key: string, work: () => Promise<TeamRole | void>, done: string) {
  if (busy.value) return
  busy.value = key
  try {
    const role = await work()
    teamDirty.value = false
    if (role) currentId.value = role.id
    notify(done, 'success')
    emit('changed')
  } catch (error) {
    notify(errorText(error), 'error')
  } finally {
    busy.value = ''
  }
}
async function save() {
  const role = current.value
  if (!role) return
  const name = draft.name.trim()
  if (!name) return notify(tt('role.needName'))
  if (role.members && !(await askConfirm(tt('role.saveText', { count: role.members }), { title: tt('role.saveTitle', { name: roleText(role.id, role.name) }), ok: tt('save') }))) return
  // 存好后等新数据回来再比对，不会闪一下「未保存」
  await run('save', async () => { const saved = await teamClient.saveRole(role.id, { ...permissions(), ...(role.builtin ? {} : { name }) }); draft.name = saved.name; draft.features = { ...saved.features }; draft.switches = new Set(saved.switches) }, tt('role.saved'))
}
async function add(copyOf?: TeamRole) {
  if (!(await confirmTeamLeave())) return
  if (copyOf) reset(copyOf)
  const name = (await askText(tt('role.nameAsk'), copyOf ? tt('role.copyName', { name: roleText(copyOf.id, copyOf.name) }) : '', { title: tt(copyOf ? 'role.copyTitle' : 'role.add'), ok: tt(copyOf ? 'role.copy' : 'role.create') }))?.trim()
  if (!name) return
  const empty = { features: Object.fromEntries(TEAM_FEATURES.map((feature) => [feature, 'none'])) as Record<TeamFeature, TeamLevel>, switches: [] as TeamSwitch[] }
  await run('add', () => teamClient.addRole({ name, ...(copyOf ? { features: { ...copyOf.features }, switches: [...copyOf.switches] } : empty) }), tt('role.added', { name }))
}
async function remove() {
  const role = current.value
  if (!role) return
  const name = roleText(role.id, role.name)
  const kind = role.builtin ? 'restore' : 'remove'
  if (!(await askConfirm(tt(`role.${kind}Text`), { title: tt(`role.${kind}Title`, { name }), ok: tt(`role.${kind}`), danger: !role.builtin }))) return
  await run('remove', async () => { await teamClient.removeRole(role.id); if (!role.builtin) currentId.value = props.data.roles[0]?.id ?? '' }, tt(`role.${kind}Done`))
}
</script>

<template>
  <Teleport defer :to="actionsTo">
    <template v-if="!readonly">
      <span v-if="dirty" class="tr__dirty" data-testid="team-dirty"><CircleAlert :size="15" />{{ tt('role.dirty') }}</span>
      <button type="button" class="vg-btn vg-btn--primary" data-testid="team-save-role" :disabled="!dirty || Boolean(busy)" @click="save"><LoaderCircle v-if="busy === 'save'" :size="15" class="vg-spin" /><Save v-else :size="15" /> {{ tt('save') }}</button>
    </template>
  </Teleport>

  <div class="tr">
    <aside class="vg-card tr__list">
      <div class="tr__items">
        <button v-for="role in data.roles" :key="role.id" type="button" class="tr__item" :class="{ 'is-on': role.id === current?.id }" :aria-pressed="role.id === current?.id" :data-testid="`team-role-${role.id}`" @click="choose(role.id)">
          <span>{{ roleText(role.id, role.name) }}</span><small>{{ tt('role.people', { count: role.members }) }}</small>
        </button>
      </div>
      <button v-if="!readonly" type="button" class="vg-btn vg-btn--block" data-testid="team-new-role" :disabled="Boolean(busy)" @click="add()"><Plus :size="15" /> {{ tt('role.add') }}</button>
    </aside>

    <section v-if="current" class="vg-card vg-card--flush tr__detail">
      <div class="tr__head">
        <input v-if="!current.builtin && !readonly" v-model="draft.name" class="vg-input tr__name" maxlength="20" :aria-label="tt('role.name')" data-testid="team-role-name" />
        <b v-else>{{ roleText(current.id, current.name) }}</b>
        <span v-if="current.builtin" class="km-tag neutral">{{ tt(current.changed ? 'role.builtinChanged' : 'role.builtin') }}</span>
        <span class="tr__muted">{{ tt('role.using', { count: current.members }) }}</span>
        <span class="tr__space" />
        <template v-if="!readonly">
          <button v-if="current.builtin && current.changed" type="button" class="vg-btn vg-btn--sm" data-testid="team-restore-role" :disabled="Boolean(busy)" @click="remove"><RotateCcw :size="14" /> {{ tt('role.restore') }}</button>
          <button v-if="!current.builtin" type="button" class="vg-btn vg-btn--sm" data-testid="team-remove-role" :disabled="Boolean(busy) || current.members > 0" :title="current.members ? tt('role.inUse') : undefined" @click="remove"><Trash2 :size="14" /> {{ tt('role.remove') }}</button>
          <button type="button" class="vg-btn vg-btn--sm" data-testid="team-copy-role" :disabled="Boolean(busy)" @click="add(current)"><Copy :size="14" /> {{ tt('role.copy') }}</button>
        </template>
      </div>
      <div class="tr__body">
        <div class="tr__col">
          <div class="tr__title"><b>{{ tt('role.features') }}</b><small>{{ tt('role.featuresHint') }}</small></div>
          <div v-for="feature in TEAM_FEATURES" :key="feature" class="tr__row">
            <b>{{ featureText(feature) }}</b>
            <div class="vg-seg vg-seg--sm" role="group" :aria-label="featureText(feature)">
              <button v-for="level in LEVELS" :key="level" type="button" class="vg-seg__btn" :class="{ 'is-active': draft.features[feature] === level }" :aria-pressed="draft.features[feature] === level" :disabled="readonly" :data-testid="`team-${feature}-${level}`" @click="draft.features[feature] = level">{{ tt(`levels.${level}`) }}</button>
            </div>
          </div>
        </div>
        <div class="tr__col">
          <div class="tr__title"><b>{{ tt('role.switches') }}</b><small>{{ tt('role.switchesHint') }}</small></div>
          <div v-for="name in TEAM_SWITCHES" :key="name" class="tr__row">
            <div class="tr__two"><b>{{ switchText(name) }}</b><small>{{ tt(`switches.${name}.desc`) }}</small></div>
            <button type="button" class="vg-switch" :class="{ 'is-on': draft.switches.has(name) }" role="switch" :aria-checked="draft.switches.has(name)" :aria-label="switchText(name)" :disabled="readonly" :data-testid="`team-switch-${name}`" @click="toggle(name)"><span class="vg-switch__track" /></button>
          </div>
        </div>
      </div>
      <div class="tr__foot"><Lock :size="14" />{{ tt(readonly ? 'role.readonly' : current.manageMembers ? 'role.deputyNote' : 'role.ownerOnly') }}</div>
    </section>
  </div>
</template>

<style scoped>
.tr { display: grid; grid-template-columns: 176px minmax(0, 1fr); gap: 14px; min-height: 596px; }
.tr__list { display: flex; flex-direction: column; gap: 12px; padding: 12px 8px; }
.tr__items { flex: 1; display: flex; flex-direction: column; gap: 2px; }
.tr__item { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 40px; padding: 4px 12px; border: 0; border-radius: var(--km-radius-md); background: none; color: var(--km-body); font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.tr__item span { min-width: 0; overflow-wrap: anywhere; }
.tr__item small { flex: none; color: var(--km-muted); font-size: 12px; font-weight: 400; }
.tr__item:hover { background: var(--km-hover); }
.tr__item.is-on { background: var(--km-selected); color: var(--km-brand-text); font-weight: 600; }
.tr__detail { display: flex; flex-direction: column; min-width: 0; }
.tr__head { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-height: 52px; padding: 8px 20px; box-sizing: border-box; border-bottom: 1px solid var(--km-line); }
.tr__head > b { color: var(--km-text); font-size: 16px; }
.tr__name { width: 180px; height: var(--km-control-sm); }
.tr__muted { color: var(--km-muted); font-size: 13px; }
.tr__space { flex: 1; }
.tr__body { flex: 1; display: grid; grid-template-columns: 1fr 1fr; }
.tr__col { display: flex; flex-direction: column; min-width: 0; padding: 0 20px; }
.tr__col + .tr__col { border-left: 1px solid var(--km-line); }
.tr__title { display: flex; align-items: baseline; flex-wrap: wrap; gap: 0 8px; min-height: 42px; box-sizing: border-box; padding: 12px 0 8px; }
.tr__title b { color: var(--km-text); font-size: 14px; }
.tr__title small { color: var(--km-muted); font-size: 12px; }
.tr__row { flex: 1; display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 52px; padding: 6px 0; box-sizing: border-box; border-top: 1px solid var(--km-line); }
.tr__row b { color: var(--km-text); font-size: 13px; font-weight: 500; }
.tr__row .vg-seg { flex: none; flex-wrap: nowrap; gap: 4px; }
.tr__row .vg-seg__btn { padding: 0 9px; }
.tr__two { display: flex; flex-direction: column; min-width: 0; }
.tr__two small { color: var(--km-muted); font-size: 12px; line-height: 18px; }
.tr__foot { display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 8px 20px; box-sizing: border-box; border-top: 1px solid var(--km-line); color: var(--km-muted); font-size: 12px; }
.tr__foot svg { flex: none; }
.tr__dirty { display: inline-flex; align-items: center; gap: 6px; margin-right: 4px; color: var(--km-warning); font-size: 13px; }
@media (max-width: 1280px) { .tr__body { grid-template-columns: 1fr; } .tr__col + .tr__col { border-left: 0; border-top: 1px solid var(--km-line); } }
@media (max-width: 900px) { .tr { grid-template-columns: minmax(0, 1fr); } }
</style>
