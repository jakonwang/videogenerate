<script setup lang="ts">
// 达人页的设置：店铺清单（账号在「店铺账号」里管）、每天自动同步、同步多少天、发视频比例怎么算。平时用不到，所以不占一个标签。
import { computed, reactive, ref, watch } from 'vue'
import { Settings2, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { can } from '@/lib/teamAccess'
import { ut } from '@/lib/uiText'
import type { CreatorHubAutoSync, CreatorHubSettings, CreatorHubShop, CreatorHubSyncProgress } from '../../../../../shared/creatorHub'
import ChShopsPanel from './ChShopsPanel.vue'
import { creatorHubError } from './creatorHubFormat'
import { useChDialog } from './useChDialog'

const props = defineProps<{ open: boolean; shops: CreatorHubShop[]; progress: Record<string, CreatorHubSyncProgress | null>; busy: Record<string, string>; settings: CreatorHubSettings; saving: boolean }>()
const emit = defineEmits<{
  close: []
  sync: [shop: CreatorHubShop]
  save: [settings: Partial<CreatorHubSettings>]
  notify: [text: string, tone: 'success' | 'error']
}>()
const { t } = useI18n()
const router = useRouter()

const FIELDS = [
  { key: 'analyticsWindowDays', min: 1, max: 90 },
  { key: 'orderWindowDays', min: 1, max: 90 },
  { key: 'fulfillmentWindowDays', min: 1, max: 365 },
  { key: 'logisticsBufferDays', min: 0, max: 60 },
] as const
const draft = reactive({ analyticsWindowDays: 28, orderWindowDays: 30, fulfillmentWindowDays: 30, logisticsBufferDays: 7 })
function reset() { for (const field of FIELDS) draft[field.key] = props.settings[field.key] }
watch([() => props.settings, () => props.open], reset, { immediate: true })
const rangeDirty = computed(() => FIELDS.some((field) => draft[field.key] !== props.settings[field.key]))

/* 每天自动同步：和 AI 店长里是同一个开关。旧版电脑没有这个接口，读不到就说一声，别的照常用 */
const canAuto = can('tiktokCreatorHub.saveAutoSync')
const auto = ref<CreatorHubAutoSync | null>(null)
const autoDraft = reactive<CreatorHubAutoSync>({ on: false, hour: 8 })
const autoState = ref<'loading' | 'ready' | 'none'>('loading')
const savingAuto = ref(false)
let autoSeq = 0
function showAuto(value: CreatorHubAutoSync) {
  auto.value = { on: value.on, hour: value.hour }
  Object.assign(autoDraft, auto.value)
  autoState.value = 'ready'
}
async function loadAuto() {
  const mine = ++autoSeq
  auto.value = null
  autoState.value = 'loading'
  try {
    const value = await window.api.tiktokCreatorHub.getAutoSync()
    if (mine === autoSeq) showAuto(value)
  } catch { if (mine === autoSeq) autoState.value = 'none' }
}
watch(() => props.open, (open) => { if (open && canAuto) void loadAuto() }, { immediate: true })
const autoDirty = computed(() => Boolean(auto.value) && (autoDraft.on !== auto.value!.on || autoDraft.hour !== auto.value!.hour))
const dirty = computed(() => rangeDirty.value || autoDirty.value)
const working = computed(() => props.saving || savingAuto.value)
async function save() {
  if (autoDirty.value) {
    savingAuto.value = true
    try {
      showAuto(await window.api.tiktokCreatorHub.saveAutoSync({ on: autoDraft.on, hour: autoDraft.hour }))
      if (!rangeDirty.value) emit('notify', t('creatorHub.messages.settingsSaved'), 'success')
    } catch (error) { emit('notify', creatorHubError(error, t), 'error'); return } finally { savingAuto.value = false }
  }
  if (rangeDirty.value) emit('save', { ...draft })
}
const valid = computed(() => FIELDS.every((field) => Number.isInteger(draft[field.key]) && draft[field.key] >= field.min && draft[field.key] <= field.max))
const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => working.value, dirty: () => dirty.value })

function goAccounts(to: { shop?: string; add?: boolean }) {
  emit('close')
  void router.push({ path: '/shops/accounts', query: { ...(to.shop ? { shop: to.shop } : {}), ...(to.add ? { add: '1' } : {}) } })
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" @click.self="requestClose">
      <div ref="dialogEl" tabindex="-1" class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" :aria-label="ut('k_lay_shops_hub_settings')" data-testid="creator-hub-settings-dialog">
        <div class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Settings2 :size="18" /></span>
            <div><h2>{{ ut('k_lay_shops_hub_settings') }}</h2></div>
          </div>
          <button class="vg-icon-btn" :disabled="working" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <ChShopsPanel
            :shops="shops"
            :progress="progress"
            :busy="busy"
            @sync="(shop) => emit('sync', shop)"
            @accounts="goAccounts"
          />
          <section v-if="canAuto && shops.length" class="set-block" data-testid="creator-hub-auto-sync">
            <div class="set-row">
              <button type="button" class="vg-switch" role="switch" :class="{ 'is-on': autoDraft.on }" :aria-checked="autoDraft.on" :aria-label="t('creatorHub.sync.autoTitle')" :disabled="autoState !== 'ready' || working" data-testid="creator-hub-auto-sync-switch" @click="autoDraft.on = !autoDraft.on"><span class="vg-switch__track"></span></button>
              <h3>{{ t('creatorHub.sync.autoTitle') }}</h3>
              <label v-if="autoDraft.on" class="set-row set-row--end">{{ t('creatorHub.sync.autoHour') }}
                <select v-model.number="autoDraft.hour" class="vg-select vg-select--sm set-hour" :disabled="working" data-testid="creator-hub-auto-sync-hour">
                  <option v-for="h in 24" :key="h" :value="h - 1">{{ String(h - 1).padStart(2, '0') }}:00</option>
                </select>
              </label>
            </div>
            <p>{{ t(autoState === 'none' ? 'creatorHub.sync.autoNone' : 'creatorHub.sync.autoHint') }}</p>
          </section>
          <section class="set-block">
            <h3>{{ t('creatorHub.sync.rangeTitle') }}</h3>
            <p>{{ t('creatorHub.sync.rangeHint') }}</p>
            <div class="set-fields">
              <label class="vg-field"><span class="vg-field__label">{{ t('creatorHub.sync.analyticsDays') }}</span><input v-model.number="draft.analyticsWindowDays" class="vg-input" type="number" min="1" max="90" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ t('creatorHub.sync.orderDays') }}</span><input v-model.number="draft.orderWindowDays" class="vg-input" type="number" min="1" max="90" /></label>
            </div>
          </section>
          <section class="set-block">
            <h3>{{ ut('k_lay_shops_hub_rules') }}</h3>
            <p>{{ t('creatorHub.fulfillment.rule', { window: settings.fulfillmentWindowDays, buffer: settings.logisticsBufferDays }) }}</p>
            <div class="set-fields">
              <label class="vg-field"><span class="vg-field__label">{{ t('creatorHub.fulfillment.windowDays') }}</span><input v-model.number="draft.fulfillmentWindowDays" class="vg-input" type="number" min="1" max="365" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ t('creatorHub.fulfillment.bufferDays') }}</span><input v-model.number="draft.logisticsBufferDays" class="vg-input" type="number" min="0" max="60" /></label>
            </div>
          </section>
        </div>
        <div class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" :disabled="working" @click="requestClose">{{ t('creatorHub.actions.close') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="!dirty || !valid || working" data-testid="creator-hub-settings-save" @click="save">{{ t('creatorHub.actions.save') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.set-block { display: flex; flex-direction: column; gap: 8px; }
.set-block h3 { margin: 0; font-size: 14px; font-weight: 600; }
.set-block p { margin: 0; color: var(--km-muted); font-size: 12px; line-height: 1.6; }
.set-row { display: flex; align-items: center; gap: 10px; }
.set-row--end { margin-left: auto; color: var(--km-body); font-size: 13px; }
.set-hour { width: 100px; }
.set-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 200px)); gap: 12px; }
</style>
