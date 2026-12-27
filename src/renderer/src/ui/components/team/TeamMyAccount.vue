<script setup lang="ts">
/** 电脑端设置 → 我的账号（只有成员看得到；店主的在「账号与会员」） */
import { computed, reactive, ref } from 'vue'
import { KeyRound, LoaderCircle, LogOut, UserRound } from 'lucide-vue-next'
import { errorText, teamClient } from './teamClient'
import { askConfirm, notify } from '@/lib/askUser'
import { teamAccess } from '@/lib/teamAccess'
import { featureText, roleText, switchText, tt } from '@/lib/teamText'
import { TEAM_FEATURES } from '../../../../../shared/cloud/team'

defineProps<{ account: string }>()
const emit = defineEmits<{ logout: [] }>()
const form = reactive({ old: '', next: '', again: '' })
const saving = ref(false)
const error = ref('')
const me = computed(() => teamAccess.value)
const features = computed(() => (me.value ? TEAM_FEATURES.filter((key) => me.value!.features[key] !== 'none').map((key) => `${featureText(key)}（${tt(`levels.${me.value!.features[key]}`)}）`).join(tt('sep')) : ''))
const switches = computed(() => me.value?.switches.map(switchText).join(tt('sep')) || tt('me.none'))

async function save() {
  error.value = form.next.length < 8 ? tt('first.tooShort', { count: 8 }) : form.next !== form.again ? tt('first.mismatch') : ''
  if (error.value || saving.value) return
  saving.value = true
  try {
    await teamClient.changePassword(form.old, form.next)
    form.old = form.next = form.again = ''
    notify(tt('me.changed'), 'success')
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}
async function logout() {
  if (await askConfirm(tt('me.logoutText'), { title: tt('me.logout'), ok: tt('me.logout') })) emit('logout')
}
</script>

<template>
  <section v-if="me" class="vg-card" data-testid="team-my-account">
    <div class="vg-card__head"><span class="vg-card__title"><UserRound :size="16" /> {{ tt('me.title') }}</span><button type="button" class="vg-btn vg-btn--sm" data-testid="team-logout" @click="logout"><LogOut :size="14" /> {{ tt('me.logout') }}</button></div>
    <dl class="vg-kv">
      <dt>{{ tt('dialog.name') }}</dt><dd>{{ me.name }}</dd>
      <dt>{{ tt('dialog.account') }}</dt><dd>{{ account }}</dd>
      <dt>{{ tt('member.role') }}</dt><dd>{{ roleText(me.roleId, me.roleName) }}</dd>
      <dt>{{ tt('member.shops') }}</dt><dd>{{ me.shops ? me.shops.map((shop) => shop.name).join(tt('sep')) : tt('allShops') }}</dd>
      <dt>{{ tt('dialog.points') }}</dt><dd>{{ me.dailyPoints === null ? tt('dialog.noLimit') : me.dailyPoints.toLocaleString('en-US') }}</dd>
      <dt>{{ tt('role.features') }}</dt><dd>{{ features || tt('me.none') }}</dd>
      <dt>{{ tt('role.switches') }}</dt><dd>{{ switches }}</dd>
    </dl>
  </section>
  <form v-if="me" class="vg-card tme" @submit.prevent="save">
    <div class="vg-card__head"><span class="vg-card__title"><KeyRound :size="16" /> {{ tt('me.password') }}</span></div>
    <label class="vg-field"><span class="vg-field__label">{{ tt('first.old') }}</span><input v-model="form.old" class="vg-input" type="password" autocomplete="current-password" /></label>
    <label class="vg-field"><span class="vg-field__label">{{ tt('first.next') }}</span><input v-model="form.next" class="vg-input" type="password" autocomplete="new-password" :placeholder="tt('first.placeholder', { count: 8 })" /></label>
    <label class="vg-field"><span class="vg-field__label">{{ tt('first.again') }}</span><input v-model="form.again" class="vg-input" type="password" autocomplete="new-password" /></label>
    <p v-if="error" class="vg-field__error" role="alert">{{ error }}</p>
    <div><button type="submit" class="vg-btn vg-btn--primary" :disabled="saving || !form.old || !form.next"><LoaderCircle v-if="saving" :size="15" class="vg-spin" />{{ tt('save') }}</button></div>
  </form>
</template>

<style scoped>
.tme { display: flex; flex-direction: column; gap: 14px; }
.tme .vg-field { max-width: 360px; }
</style>
