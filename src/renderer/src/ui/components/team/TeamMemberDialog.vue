<script setup lang="ts">
/** 添加成员 / 改角色和店铺 */
import { computed, onMounted, reactive, ref } from 'vue'
import { Copy, LoaderCircle, RefreshCw, UserCog, UserPlus, X } from 'lucide-vue-next'
import type { TeamMember, TeamOverview, TeamRole, TeamShop } from '../../../../../shared/cloud/team'
import { copyText, errorText, listComputerShops, makePassword, teamClient } from './teamClient'
import { roleSummary } from './roleSummary'
import { notify } from '@/lib/askUser'
import { teamAccess } from '@/lib/teamAccess'
import { roleText, tt } from '@/lib/teamText'

const props = defineProps<{ member: TeamMember | null; data: TeamOverview; roles: TeamRole[] }>()
const emit = defineEmits<{ close: []; saved: [member: TeamMember, password?: string] }>()

const mine = teamAccess.value
const first = props.roles.find((role) => role.id === 'editor') ?? props.roles[0]
const form = reactive({
  name: props.member?.name ?? '',
  account: '',
  roleId: props.member?.roleId ?? first?.id ?? '',
  all: props.member ? props.member.shops === null : !mine?.shops,
  shops: new Set(props.member?.shops?.map((shop) => shop.key) ?? []),
  points: props.member?.dailyPoints == null ? '' : props.member.dailyPoints.toLocaleString('en-US'),
  password: props.member ? '' : makePassword(),
})
const computerShops = ref<TeamShop[] | null>(null)
const shopsReady = ref(Boolean(mine?.shops))
const saving = ref(false)
const tried = ref(false)
const error = ref('')

const role = computed(() => props.roles.find((item) => item.id === form.roleId))
/** 电脑上的店；读不到时用成员里出现过的店。这个成员已经有的店一直留着，副管理员只列自己能看的 */
const shopList = computed(() => {
  const known = new Map<string, TeamShop>()
  const source = mine?.shops ?? computerShops.value ?? props.data.members.flatMap((member) => member.shops ?? [])
  for (const shop of [...source, ...(props.member?.shops ?? [])]) if (!known.has(shop.key)) known.set(shop.key, shop)
  return [...known.values()]
})
const points = computed(() => (form.points.trim() ? Number(form.points.replace(/[,，\s]/g, '')) : null))
const accountOk = computed(() => /^\S+@\S+\.\S+$/.test(form.account.trim()) || /^\+?\d[\d\s-]{5,}$/.test(form.account.trim()))
const problems = computed(() => ({
  name: form.name.trim() ? '' : tt('dialog.needName'),
  account: props.member || accountOk.value ? '' : tt('dialog.needAccount'),
  role: role.value ? '' : tt('dialog.needRole'),
  shops: form.all || form.shops.size ? '' : tt('dialog.needShop'),
  points: points.value === null || (Number.isInteger(points.value) && points.value >= 0) ? '' : tt('dialog.needPoints'),
}))
const show = (key: keyof typeof problems.value) => (tried.value ? problems.value[key] : '')

function toggleShop(key: string) {
  if (!form.shops.delete(key)) form.shops.add(key)
}
function tidyPoints() {
  if (points.value !== null && Number.isFinite(points.value)) form.points = points.value.toLocaleString('en-US')
}
async function copy() {
  if (await copyText(form.password)) notify(tt('password.copied'), 'success')
  else notify(tt('password.copyFailed'), 'warning')
}
async function save() {
  tried.value = true
  error.value = ''
  if (saving.value || Object.values(problems.value).some(Boolean)) return
  saving.value = true
  const shops = form.all ? null : shopList.value.filter((shop) => form.shops.has(shop.key))
  const common = { name: form.name.trim(), roleId: form.roleId, shops, dailyPoints: points.value }
  try {
    if (props.member) emit('saved', await teamClient.patchMember(props.member.id, common))
    else emit('saved', await teamClient.addMember({ ...common, account: form.account.trim(), password: form.password }), form.password)
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}
const box = ref<HTMLElement | null>(null)
onMounted(async () => {
  box.value?.querySelector<HTMLElement>('input')?.focus()
  if (mine?.shops) return
  computerShops.value = await listComputerShops()
  shopsReady.value = true
})
</script>

<template>
  <Teleport to="body">
    <div class="vg-scope vg-backdrop" @keydown.esc.stop="!saving && emit('close')">
      <form ref="box" class="vg-dialog" role="dialog" aria-modal="true" aria-labelledby="team-dialog-title" data-testid="team-member-dialog" novalidate @submit.prevent="save">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><component :is="member ? UserCog : UserPlus" /></span>
            <div><h2 id="team-dialog-title">{{ member ? tt('dialog.editTitle', { name: member.name }) : tt('member.add') }}</h2></div>
          </div>
          <button type="button" class="vg-icon-btn" :aria-label="tt('close')" :disabled="saving" @click="emit('close')"><X :size="16" /></button>
        </header>
        <div class="vg-dialog__body">
          <div class="vg-form-grid">
            <label class="vg-field"><span class="vg-field__label">{{ tt('dialog.name') }}</span><input v-model="form.name" class="vg-input" maxlength="40" data-testid="team-name" :placeholder="tt('dialog.namePlaceholder')" /><span v-if="show('name')" class="vg-field__error">{{ show('name') }}</span></label>
            <label class="vg-field"><span class="vg-field__label">{{ tt('dialog.account') }}</span><input v-if="member" class="vg-input" :value="member.account" disabled /><input v-else v-model="form.account" class="vg-input" autocomplete="off" data-testid="team-account" :placeholder="tt('dialog.accountPlaceholder')" /><span v-if="show('account')" class="vg-field__error">{{ show('account') }}</span></label>
          </div>
          <label class="vg-field">
            <span class="vg-field__label">{{ tt('member.role') }}</span>
            <select v-model="form.roleId" class="vg-select" data-testid="team-role"><option v-for="item in roles" :key="item.id" :value="item.id">{{ roleText(item.id, item.name) }}</option></select>
            <span v-if="show('role')" class="vg-field__error">{{ show('role') }}</span>
            <span v-if="role" class="vg-field__hint">{{ roleSummary(role) }}</span>
          </label>
          <div class="vg-field">
            <span class="vg-field__label">{{ tt('member.shops') }}</span>
            <div class="td__opts">
              <label :class="{ 'is-off': mine?.shops }"><input v-model="form.all" type="radio" name="team-shops" :value="true" :disabled="Boolean(mine?.shops)" />{{ tt('allShops') }}</label>
              <label><input v-model="form.all" type="radio" name="team-shops" :value="false" data-testid="team-some-shops" />{{ tt('dialog.someShops') }}</label>
            </div>
            <template v-if="!form.all">
              <div v-if="shopList.length" class="td__shops">
                <label v-for="shop in shopList" :key="shop.key"><input type="checkbox" :checked="form.shops.has(shop.key)" @change="toggleShop(shop.key)" />{{ shop.name || shop.key }}</label>
              </div>
              <span v-if="!shopsReady" class="vg-field__hint"><LoaderCircle :size="12" class="vg-spin" /> {{ tt('dialog.shopsLoading') }}</span>
              <span v-else-if="!mine?.shops && !computerShops" class="vg-field__hint">{{ tt(shopList.length ? 'dialog.shopsOffline' : 'dialog.shopsNone') }}</span>
              <span class="vg-field__hint">{{ tt('dialog.shopsNote') }}</span>
              <span v-if="show('shops')" class="vg-field__error">{{ show('shops') }}</span>
            </template>
          </div>
          <label class="vg-field">
            <span class="vg-field__label">{{ tt('dialog.points') }}</span>
            <span class="td__unit"><input v-model="form.points" class="vg-input" inputmode="numeric" data-testid="team-points" :placeholder="tt('dialog.noLimit')" @blur="tidyPoints" /><em>{{ tt('dialog.pointUnit') }}</em></span>
            <span v-if="show('points')" class="vg-field__error">{{ show('points') }}</span>
            <span class="vg-field__hint">{{ tt('dialog.pointsHint') }}</span>
          </label>
          <div v-if="!member" class="vg-field">
            <span class="vg-field__label">{{ tt('password.initial') }}</span>
            <div class="td__pw">
              <input class="vg-input" type="password" :value="form.password" readonly autocomplete="new-password" :aria-label="tt('password.initial')" data-testid="team-password" />
              <button type="button" class="vg-btn" @click="form.password = makePassword()"><RefreshCw :size="15" /> {{ tt('password.again') }}</button>
              <button type="button" class="vg-btn" @click="copy"><Copy :size="15" /> {{ tt('password.copy') }}</button>
            </div>
            <span class="vg-field__hint">{{ tt('password.hint') }}</span>
          </div>
          <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        </div>
        <footer class="vg-dialog__foot"><div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :disabled="saving" @click="emit('close')">{{ tt('cancel') }}</button>
          <button type="submit" class="vg-btn vg-btn--primary" data-testid="team-save-member" :disabled="saving"><LoaderCircle v-if="saving" :size="15" class="vg-spin" />{{ member ? tt('save') : tt('dialog.addOk') }}</button>
        </div></footer>
      </form>
    </div>
  </Teleport>
</template>

<style scoped>
.td__opts, .td__shops { display: flex; flex-wrap: wrap; gap: 8px 28px; font-size: 13px; }
.td__opts { min-height: 28px; align-items: center; }
.td__opts label, .td__shops label { display: inline-flex; align-items: center; gap: 8px; color: var(--km-text); cursor: pointer; }
.td__opts label.is-off { opacity: .45; cursor: not-allowed; }
.td__shops { max-height: 168px; overflow-y: auto; padding: 12px 14px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); }
.td__opts input, .td__shops input { width: 16px; height: 16px; margin: 0; flex: none; accent-color: var(--km-brand); }
.td__unit { position: relative; display: block; width: 200px; }
.td__unit .vg-input { width: 100%; padding-right: 36px; font-variant-numeric: tabular-nums; }
.td__unit em { position: absolute; right: 12px; top: 0; line-height: var(--km-control-md); color: var(--km-muted); font-size: 13px; font-style: normal; pointer-events: none; }
.td__pw { display: flex; gap: 8px; }
.td__pw .vg-input { flex: 1; min-width: 0; }
.td__pw .vg-btn { flex: none; }
@media (max-width: 560px) { .td__pw { flex-wrap: wrap; } .td__pw .vg-input { flex-basis: 100%; } }
</style>
