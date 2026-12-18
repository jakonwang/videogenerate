<script setup lang="ts">
import { reactive, ref } from 'vue'
import { Save } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { OUTREACH_SETTING_LIMITS, type OutreachSettings } from '../../../../../shared/creatorOutreach'
import { creatorHubError } from './creatorHubFormat'

/** 邀约 / 私信的节奏和每天上限（高级设置，默认收起） */
const props = defineProps<{ settings: OutreachSettings }>()
const emit = defineEmits<{ saved: [settings: OutreachSettings] }>()
const { t } = useI18n()
const form = reactive<OutreachSettings>({ ...props.settings })
const busy = ref(false)
const error = ref('')
const KEYS = Object.keys(OUTREACH_SETTING_LIMITS) as Array<keyof OutreachSettings>

async function save() {
  busy.value = true
  error.value = ''
  try {
    emit('saved', await window.api.tiktokCreatorHub.outreachSaveSettings({ ...form }))
  } catch (err) { error.value = creatorHubError(err, t) } finally { busy.value = false }
}
</script>

<template>
  <div class="co-settings" data-testid="creator-outreach-settings">
    <label v-for="key in KEYS" :key="key" class="vg-field">
      <span class="vg-field__label">{{ t(`creatorHub.outreach.settings.${key}`) }}</span>
      <input v-model.number="form[key]" class="vg-input vg-input--sm" type="number" :min="OUTREACH_SETTING_LIMITS[key][0]" :max="OUTREACH_SETTING_LIMITS[key][1]" />
    </label>
    <div class="co-settings__foot">
      <span class="co-tip">{{ error || t('creatorHub.outreach.settings.hint') }}</span>
      <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="busy" @click="save"><Save :size="13" />{{ t('creatorHub.outreach.settings.save') }}</button>
    </div>
  </div>
</template>
