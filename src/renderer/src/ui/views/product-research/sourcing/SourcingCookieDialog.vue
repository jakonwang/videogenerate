<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { ref, watch } from 'vue'
import { AlertTriangle, Cookie, FileUp, Loader2, ShieldCheck, X } from 'lucide-vue-next'
import type { PageLoginStatus } from '../../../../../../shared/sourcingPick'
// 和「达人管理」导入 Cookie 的弹窗同一套样式
import '../../creator-hub/creator-hub.css'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; imported: [status: PageLoginStatus] }>()

const text = ref('')
const busy = ref(false)
const error = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

watch(() => props.open, (open) => {
  if (!open) return
  text.value = ''
  error.value = ''
})

async function pickFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) text.value = await file.text()
  input.value = ''
}

async function submit() {
  if (!text.value.trim() || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const status = await window.api.sourcingPick.importChanmamaCookies(text.value)
    text.value = ''
    emit('imported', status)
  } catch (e) {
    error.value = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="!busy && emit('close')">
      <div class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" data-testid="sp-chanmama-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Cookie :size="19" /></span>
            <div>
              <h2>{{ ut('k_464c06a46a71') }}</h2>
              <p>{{ ut('k_9c8e02a96b3d') }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <ol class="ch-steps">
            <li>{{ ut('k_1980cac8173d') }}</li>
            <li>{{ ut('k_4792f8ba91c0') }}</li>
            <li>{{ ut('k_4a912b00f766') }}</li>
          </ol>
          <div class="vg-field">
            <div class="ch-field-head">
              <label for="sp-chanmama-cookie">Cookie JSON<span class="vg-req">*</span></label>
              <button class="vg-btn vg-btn--xs vg-btn--outline" type="button" :disabled="busy" @click="fileInput?.click()"><FileUp :size="12" />{{ ut('k_60afb04d6344') }}</button>
              <input ref="fileInput" type="file" accept=".json,application/json,text/plain" hidden @change="pickFile" />
            </div>
            <textarea id="sp-chanmama-cookie" v-model="text" class="vg-textarea ch-cookie-text" rows="8" spellcheck="false" autocomplete="off" :placeholder="ut('k_bba65732140b')" data-testid="sp-chanmama-cookie" />
          </div>
          <div class="vg-notice vg-notice--warning"><ShieldCheck :size="16" /><span>{{ ut('k_f198b449d244') }}</span></div>
          <div v-if="error" class="vg-notice vg-notice--danger" data-testid="sp-chanmama-error"><AlertTriangle :size="16" /><span>{{ error }}</span></div>
        </div>
        <div class="vg-dialog__foot">
          <span class="vg-muted">{{ busy ? ut('k_46070576627d') : '' }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn vg-btn--outline" :disabled="busy" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="busy || !text.trim()" data-testid="sp-chanmama-submit" @click="submit"><Loader2 v-if="busy" :size="14" class="vg-spin" />{{ ut('k_adedaaea173c') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
