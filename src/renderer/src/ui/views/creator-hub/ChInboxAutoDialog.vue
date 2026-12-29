<script setup lang="ts">
// 自动回复设置（默认关）：按类别开关 + 中文模板（发的时候自动翻成达人的语言）；拒绝 / 拉去站外 / 其他永远不自动回。
import { reactive, ref, watch } from 'vue'
import { Bot, Info, RefreshCw, ShieldCheck, Store, X } from 'lucide-vue-next'
import { useChDialog } from './useChDialog'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { INBOX_AUTO_CATEGORIES, INBOX_AUTO_DEFAULT, type InboxAutoCategory, type InboxAutoSettings } from '../../../../../shared/creatorInbox'
import { creatorHubError } from './creatorHubFormat'

const props = defineProps<{ open: boolean; shop: CreatorHubShop; value: (InboxAutoSettings & { usedToday: number }) | null }>()
const emit = defineEmits<{ close: []; saved: [value: InboxAutoSettings & { usedToday: number }]; notify: [text: string, tone: 'info' | 'success' | 'error'] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const form = reactive({
  enabled: false,
  rules: JSON.parse(JSON.stringify(INBOX_AUTO_DEFAULT.rules)) as InboxAutoSettings['rules'],
  dailyMax: 50,
  from: '09:00',
  to: '22:00',
  useWindow: true,
  archiveRejected: true,
  watch: true,
})
const busy = ref(false)
const error = ref('')
const CAT_CLASS: Record<InboxAutoCategory, string> = { sample: 'sample', commission: 'money', yes: 'yes' }

watch(() => props.open, (open) => {
  if (!open) return
  error.value = ''
  const value = props.value || { ...INBOX_AUTO_DEFAULT, usedToday: 0 }
  form.enabled = value.enabled
  form.rules = JSON.parse(JSON.stringify(value.rules))
  form.dailyMax = value.dailyMax
  form.useWindow = Boolean(value.window)
  form.from = value.window?.from || '09:00'
  form.to = value.window?.to || '22:00'
  form.archiveRejected = value.archiveRejected
  form.watch = value.watch
})

async function save() {
  busy.value = true
  error.value = ''
  try {
    const saved = await api.saveInboxAutoSettings(props.shop.id, {
      enabled: form.enabled,
      // 响应式对象直接传会报「could not be cloned」，先转成普通数据
      rules: JSON.parse(JSON.stringify(form.rules)),
      dailyMax: form.dailyMax,
      window: form.useWindow ? { from: form.from, to: form.to } : (null as unknown as undefined),
      archiveRejected: form.archiveRejected,
      watch: form.watch,
    })
    emit('saved', saved)
  } catch (err) {
    error.value = creatorHubError(err, t)
  } finally {
    busy.value = false
  }
}

const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => busy.value, content: () => form })
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog co-dlg cg-dlg cs-dlg ci-dlg" role="dialog" aria-modal="true" data-testid="creator-inbox-auto-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Bot :size="19" /></span>
            <div>
              <h2>{{ t('creatorHub.inbox.auto.title') }}</h2>
              <span class="co-who"><Store :size="13" />{{ shop.name }}</span>
            </div>
          </div>
          <label class="ci-switch" :class="{ 'is-on': form.enabled }"><input v-model="form.enabled" type="checkbox" class="sr-only" data-testid="creator-inbox-auto-enabled" /><span />{{ form.enabled ? t('creatorHub.inbox.auto.isOn') : t('creatorHub.inbox.auto.isOff') }}</label>
          <button class="vg-icon-btn" :disabled="busy" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>

        <div class="vg-dialog__body">
          <p class="vg-muted cs-note">{{ t('creatorHub.inbox.auto.hint', { name: '{name}', commission: '{commission}', product: '{product}' }) }}</p>
          <div class="vg-notice"><Info :size="16" /><span>{{ t('creatorHub.inbox.auto.readFirst') }}</span></div>
          <div v-for="key in INBOX_AUTO_CATEGORIES" :key="key" class="ci-arow" :class="{ 'is-off': !form.rules[key].on || !form.enabled }">
            <div class="ci-arow__nm">
              <span class="ci-k" :class="CAT_CLASS[key]">{{ t(`creatorHub.inbox.cat.${key}`) }}</span>
              <small>{{ t(`creatorHub.inbox.auto.note.${key}`) }}</small>
            </div>
            <textarea v-model="form.rules[key].text" class="vg-textarea co-textarea" rows="2" maxlength="1000" />
            <label class="ci-switch ci-switch--sm"><input v-model="form.rules[key].on" type="checkbox" class="sr-only" /><span /></label>
          </div>
          <div class="ci-arow ci-arow--never">
            <div class="ci-arow__nm"><span class="ci-k other">{{ t('creatorHub.inbox.auto.neverCats') }}</span></div>
            <span class="vg-muted">{{ t('creatorHub.inbox.auto.never') }}</span>
          </div>
          <div class="ci-guard">
            <div><span><ShieldCheck :size="13" /> {{ t('creatorHub.inbox.auto.oncePre') }}</span><b>{{ t('creatorHub.inbox.auto.once') }}</b></div>
            <div><span>{{ t('creatorHub.inbox.auto.dailyPre') }}</span><b><input v-model.number="form.dailyMax" class="vg-input vg-input--sm vg-num" type="number" min="1" max="500" />{{ t('creatorHub.inbox.auto.dailyPost', { n: value?.usedToday || 0 }) }}</b></div>
            <div><label><input v-model="form.useWindow" type="checkbox" /> {{ t('creatorHub.inbox.auto.windowPre') }}</label><b><input v-model="form.from" class="vg-input vg-input--sm" type="time" :disabled="!form.useWindow" />–<input v-model="form.to" class="vg-input vg-input--sm" type="time" :disabled="!form.useWindow" /></b></div>
          </div>
          <label class="ci-check"><input v-model="form.archiveRejected" type="checkbox" /><span>{{ t('creatorHub.inbox.auto.archiveRejected') }}<small class="vg-muted ci-check__note">{{ t('creatorHub.inbox.auto.archiveNote') }}</small></span></label>
          <label class="ci-check"><input v-model="form.watch" type="checkbox" />{{ t('creatorHub.inbox.auto.watch') }}</label>
          <div v-if="error" class="vg-notice vg-notice--danger"><Info :size="16" /><span>{{ error }}</span></div>
        </div>

        <div class="vg-dialog__foot">
          <span class="co-tip"><Info :size="13" />{{ t('creatorHub.inbox.auto.foot') }}</span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn vg-btn--outline" :disabled="busy" @click="requestClose">{{ t('creatorHub.actions.cancel') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="busy" data-testid="creator-inbox-auto-save" @click="save"><RefreshCw v-if="busy" :size="14" class="vg-spin" /><Bot v-else :size="14" />{{ t('creatorHub.inbox.auto.save') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
