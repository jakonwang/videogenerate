<script setup lang="ts">
/** 重设密码；添加成员后再提示一次复制（带 password 进来就直接显示结果） */
import { computed, ref } from 'vue'
import { CircleCheck, Copy, KeyRound, LoaderCircle, X } from 'lucide-vue-next'
import type { TeamMember } from '../../../../../shared/cloud/team'
import { copyText, errorText, makePassword, teamClient } from './teamClient'
import { notify } from '@/lib/askUser'
import { tt } from '@/lib/teamText'

const props = defineProps<{ member: TeamMember; password?: string }>()
const emit = defineEmits<{ close: []; changed: [] }>()
const done = ref(props.password ?? '')
const saving = ref(false)
const copied = ref(false)
const error = ref('')
const added = Boolean(props.password)
const title = computed(() => tt(!done.value ? 'password.resetTitle' : added ? 'password.addedTitle' : 'password.resetDone', { name: props.member.name }))

async function reset() {
  saving.value = true
  error.value = ''
  const next = makePassword()
  try {
    await teamClient.patchMember(props.member.id, { password: next })
    done.value = next
    emit('changed')
  } catch (reason) {
    error.value = errorText(reason)
  } finally {
    saving.value = false
  }
}
async function copy() {
  const url = await teamClient.webUrl().catch(() => '')
  copied.value = await copyText(tt('password.message', { account: props.member.account, password: done.value, url }))
  notify(tt(copied.value ? 'password.copied' : 'password.copyFailed'), copied.value ? 'success' : 'warning')
}
</script>

<template>
  <Teleport to="body">
    <div class="vg-scope vg-backdrop" @keydown.esc.stop="!saving && emit('close')">
      <div class="vg-dialog vg-dialog--sm" role="dialog" aria-modal="true" aria-labelledby="team-pw-title" data-testid="team-password-dialog">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><component :is="done ? CircleCheck : KeyRound" /></span><div><h2 id="team-pw-title">{{ title }}</h2></div></div>
          <button type="button" class="vg-icon-btn" :aria-label="tt('close')" :disabled="saving" @click="emit('close')"><X :size="16" /></button>
        </header>
        <div class="vg-dialog__body">
          <p class="tp__text">{{ tt(done ? 'password.doneText' : 'password.resetText') }}</p>
          <dl v-if="done" class="vg-kv tp__kv"><dt>{{ tt('dialog.account') }}</dt><dd>{{ member.account }}</dd><dt>{{ tt('password.initial') }}</dt><dd class="tp__pw" data-testid="team-new-password">{{ done }}</dd></dl>
          <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        </div>
        <footer class="vg-dialog__foot"><div class="vg-dialog__foot-actions">
          <template v-if="done">
            <button type="button" class="vg-btn" data-testid="team-password-close" @click="emit('close')">{{ tt('done') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" data-testid="team-password-copy" @click="copy"><Copy :size="15" /> {{ tt(copied ? 'password.copiedShort' : 'password.copyBoth') }}</button>
          </template>
          <template v-else>
            <button type="button" class="vg-btn" :disabled="saving" @click="emit('close')">{{ tt('cancel') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" data-testid="team-password-reset" :disabled="saving" @click="reset"><LoaderCircle v-if="saving" :size="15" class="vg-spin" />{{ tt('actions.resetPassword') }}</button>
          </template>
        </div></footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.tp__text { margin: 0; color: var(--km-body); font-size: 13px; line-height: 20px; }
.tp__kv { margin: 0; }
.tp__pw { font-family: ui-monospace, Consolas, monospace; font-size: 15px; user-select: all; }
</style>
