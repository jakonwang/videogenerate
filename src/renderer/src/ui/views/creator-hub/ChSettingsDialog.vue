<script setup lang="ts">
// 达人页的设置：店铺登录、同步多少天、履约怎么算。平时用不到，所以不占一个标签。
import { computed, reactive, watch } from 'vue'
import { ArrowUpRight, Settings2, X } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ut } from '@/lib/uiText'
import type { CreatorHubSettings, CreatorHubShop, CreatorHubSyncProgress } from '../../../../../shared/creatorHub'
import ChShopsPanel from './ChShopsPanel.vue'
import { useChDialog } from './useChDialog'

const props = defineProps<{ open: boolean; shops: CreatorHubShop[]; progress: Record<string, CreatorHubSyncProgress | null>; busy: Record<string, string>; settings: CreatorHubSettings; saving: boolean }>()
const emit = defineEmits<{
  close: []
  add: []
  sync: [shop: CreatorHubShop]
  verify: [shop: CreatorHubShop]
  openBackend: [shop: CreatorHubShop]
  updateCookie: [shop: CreatorHubShop]
  rename: [shop: CreatorHubShop]
  remove: [shop: CreatorHubShop]
  save: [settings: Partial<CreatorHubSettings>]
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
const dirty = computed(() => FIELDS.some((field) => draft[field.key] !== props.settings[field.key]))
const valid = computed(() => FIELDS.every((field) => Number.isInteger(draft[field.key]) && draft[field.key] >= field.min && draft[field.key] <= field.max))
const { dialogEl, requestClose } = useChDialog({ close: () => emit('close'), busy: () => props.saving, dirty: () => dirty.value })

function goAccounts() {
  emit('close')
  void router.push('/shops?tab=accounts')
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
          <button class="vg-icon-btn" :disabled="saving" :aria-label="t('creatorHub.actions.close')" @click="requestClose"><X :size="16" /></button>
        </div>
        <div class="vg-dialog__body">
          <ChShopsPanel
            :shops="shops"
            :progress="progress"
            :busy="busy"
            @add="emit('add')"
            @sync="(shop) => emit('sync', shop)"
            @verify="(shop) => emit('verify', shop)"
            @open="(shop) => emit('openBackend', shop)"
            @update-cookie="(shop) => emit('updateCookie', shop)"
            @rename="(shop) => emit('rename', shop)"
            @remove="(shop) => emit('remove', shop)"
          />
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
          <button type="button" class="vg-link set-link" data-testid="creator-hub-go-accounts" @click="goAccounts">{{ ut('k_lay_shops_accounts') }}<ArrowUpRight :size="14" /></button>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" :disabled="saving" @click="requestClose">{{ t('creatorHub.actions.close') }}</button>
            <button class="vg-btn vg-btn--primary" :disabled="!dirty || !valid || saving" data-testid="creator-hub-settings-save" @click="emit('save', { ...draft })">{{ t('creatorHub.actions.save') }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 卡片默认裁掉超出的部分，「更多」菜单会被切一半 */
:deep(.ch-shops) { overflow: visible; }
.set-link { display: inline-flex; align-items: center; gap: 4px; }
.set-block { display: flex; flex-direction: column; gap: 8px; }
.set-block h3 { margin: 0; font-size: 14px; font-weight: 600; }
.set-block p { margin: 0; color: var(--km-muted); font-size: 12px; line-height: 1.6; }
.set-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 200px)); gap: 12px; }
</style>
