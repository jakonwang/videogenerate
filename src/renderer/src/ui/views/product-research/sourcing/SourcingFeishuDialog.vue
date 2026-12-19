<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { ref, watch } from 'vue'
import { KeyRound, X } from 'lucide-vue-next'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const appId = ref('')
const appSecret = ref('')
const secretSet = ref(false)
const busy = ref(false)
const error = ref('')

watch(() => props.open, async (open) => {
  if (!open) return
  error.value = ''
  appSecret.value = ''
  const settings = await window.api.sourcingPick.getSettings()
  appId.value = settings.feishuAppId
  secretSet.value = settings.feishuAppSecretSet
})

async function save() {
  if (!appId.value.trim() || (!appSecret.value.trim() && !secretSet.value)) {
    error.value = ut('k_a32769476937')
    return
  }
  busy.value = true
  try {
    await window.api.sourcingPick.saveSettings({ feishuAppId: appId.value, feishuAppSecret: appSecret.value || undefined })
    emit('saved')
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope prd-backdrop" @click.self="!busy && emit('close')">
      <div class="prd-dialog" role="dialog" aria-modal="true" data-testid="sp-feishu-dialog">
        <div class="prd-dialog__head">
          <div class="prd-dialog__title">
            <span class="prd-dialog__title-icon"><KeyRound :size="19" /></span>
            <div>
              <h2>{{ ut('k_3695fd14c39f') }}</h2>
              <p>{{ ut('k_a82dd4095981') }}</p>
            </div>
          </div>
          <button class="prd-icon-btn" :disabled="busy" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="16" /></button>
        </div>
        <div class="prd-dialog__body" style="display: flex; flex-direction: column; gap: 12px; padding: 16px 24px">
          <ol style="margin: 0; padding-left: 18px; line-height: 1.8; color: var(--theme-text-secondary); font-size: 13px">
            <li>{{ ut('k_947f5a25a48c') }}</li>
            <li>{{ ut('k_b47cb26d9dbd') }}</li>
            <li>{{ ut('k_3e49b663325c') }}</li>
            <li>{{ ut('k_c9d19014b2dc') }}</li>
          </ol>
          <label class="prd-field">
            <span>App ID</span>
            <input v-model="appId" class="prd-input" placeholder="cli_xxxxxxxx" />
          </label>
          <label class="prd-field">
            <span>App Secret</span>
            <input v-model="appSecret" class="prd-input" type="password" :placeholder="secretSet ? ut('k_26158148f931') : ut('k_98ccd2d171aa')" />
          </label>
          <div v-if="error" style="color: var(--km-danger); font-size: 13px">{{ error }}</div>
        </div>
        <div class="prd-dialog__foot">
          <div class="prd-dialog__foot-actions">
            <button class="prd-btn prd-btn--outline" :disabled="busy" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
            <button class="prd-btn prd-btn--primary" :disabled="busy" @click="save">{{ busy ? ut('k_6644f06197a4') : ut('k_fadf24dbc5a9') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
