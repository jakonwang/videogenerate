<script setup lang="ts">
/** 首次登录、被重设密码后：先改密码再进。电脑端、网页、手机共用 */
import { computed, reactive, ref } from 'vue'
import { KeyRound, LoaderCircle, LogOut } from 'lucide-vue-next'
import { errorText, teamClient } from './teamClient'
import { tt } from '@/lib/teamText'

defineProps<{ account?: string }>()
const emit = defineEmits<{ done: []; logout: [] }>()
const MIN = 8
const form = reactive({ old: '', next: '', again: '' })
const saving = ref(false)
const tried = ref(false)
const error = ref('')
const problem = computed(() =>
  !form.old ? tt('first.needOld') : form.next.length < MIN ? tt('first.tooShort', { count: MIN }) : form.next === form.old ? tt('first.sameAsOld') : form.next !== form.again ? tt('first.mismatch') : '')

async function save() {
  tried.value = true
  error.value = ''
  if (problem.value || saving.value) return
  saving.value = true
  try {
    await teamClient.changePassword(form.old, form.next)
    emit('done')
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <main class="vg-scope tf" data-testid="team-first-password">
    <form class="vg-card tf__card" @submit.prevent="save">
      <header class="tf__head">
        <span class="tf__icon"><KeyRound :size="22" /></span>
        <div><h1>{{ tt('first.title') }}</h1><p>{{ account ? tt('first.descFor', { account }) : tt('first.desc') }}</p></div>
      </header>
      <label class="vg-field"><span class="vg-field__label">{{ tt('first.old') }}</span><input v-model="form.old" class="vg-input" type="password" autocomplete="current-password" data-testid="first-old" /></label>
      <label class="vg-field"><span class="vg-field__label">{{ tt('first.next') }}</span><input v-model="form.next" class="vg-input" type="password" autocomplete="new-password" data-testid="first-next" :placeholder="tt('first.placeholder', { count: MIN })" /></label>
      <label class="vg-field"><span class="vg-field__label">{{ tt('first.again') }}</span><input v-model="form.again" class="vg-input" type="password" autocomplete="new-password" data-testid="first-again" /></label>
      <p v-if="error || (tried && problem)" class="vg-field__error" role="alert">{{ error || problem }}</p>
      <button type="submit" class="vg-btn vg-btn--primary vg-btn--block" data-testid="first-save" :disabled="saving"><LoaderCircle v-if="saving" :size="15" class="vg-spin" />{{ tt('first.save') }}</button>
      <button type="button" class="vg-btn vg-btn--ghost vg-btn--block" :disabled="saving" @click="emit('logout')"><LogOut :size="15" /> {{ tt('me.logout') }}</button>
    </form>
  </main>
</template>

<style scoped>
.tf { display: grid; place-items: center; flex: 1; min-height: min(100vh, 640px); padding: 24px 16px; box-sizing: border-box; background: var(--km-canvas); }
.tf__card { display: flex; flex-direction: column; gap: 14px; width: min(420px, 100%); padding: 24px; box-sizing: border-box; }
.tf__head { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 4px; }
.tf__icon { display: inline-flex; margin-top: 2px; color: var(--km-brand-text); }
.tf__head h1 { margin: 0; color: var(--km-text); font-size: 18px; line-height: 26px; font-weight: 600; }
.tf__head p { margin: 2px 0 0; color: var(--km-muted); font-size: 13px; line-height: 20px; }
</style>
