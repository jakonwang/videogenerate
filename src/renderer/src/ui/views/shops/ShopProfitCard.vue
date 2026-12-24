<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { regionCurrency } from '../../../../../shared/displayCurrency'
import type { ShopAdSetting } from '../../../../../shared/shopProfit'
import RealProfitPanel from './RealProfitPanel.vue'

/** 单店的真实盈利（和「店铺」页合计同一份账），下面可以改广告费算哪个广告户 */
const props = defineProps<{ shopKey: string; days: number; region?: string; stamp?: number }>()
const { t } = useI18n()
const api = window.api.sellerInventory

const setting = ref<ShopAdSetting | null>(null)
const storeDraft = ref('')
const rateDraft = ref<number | string | null>('')
const saving = ref(false)
const errorText = ref('')
const bump = ref(0)

const draftStore = computed(() => setting.value?.adStores.find((store) => store.storeId === storeDraft.value))
const currency = computed(() => (props.region ? regionCurrency(props.region) : ''))
const needsRate = computed(() => Boolean(currency.value && draftStore.value?.currency && draftStore.value.currency !== currency.value))
const linkGone = computed(() => Boolean(setting.value?.adLink && !setting.value.adStores.some((store) => store.storeId === setting.value?.adLink?.storeId)))
/** 没填过汇率（1 是占位）就留空：自动用在线汇率 */
const savedRate = computed(() => (setting.value?.adLink && setting.value.adLink.rate !== 1 ? setting.value.adLink.rate : ''))
const dirty = computed(() => storeDraft.value !== (setting.value?.adLink?.storeId || '') || (needsRate.value && String(rateDraft.value ?? '') !== String(savedRate.value)))

const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

async function loadLink() {
  const shopKey = props.shopKey
  try {
    const value = await api.getAdLink({ shopKey })
    if (shopKey !== props.shopKey) return
    setting.value = value
    storeDraft.value = value.adLink?.storeId || ''
    rateDraft.value = savedRate.value
    errorText.value = ''
  } catch (error) {
    if (shopKey === props.shopKey) errorText.value = messageOf(error)
  }
}

async function saveLink() {
  if (saving.value) return
  saving.value = true
  try {
    await api.setAdLink({ shopKey: props.shopKey, storeId: storeDraft.value || undefined, rate: needsRate.value ? Number(rateDraft.value) || 1 : 1 })
    bump.value += 1
    await loadLink()
  } catch (error) {
    errorText.value = messageOf(error)
  } finally {
    saving.value = false
  }
}

watch(() => props.shopKey, () => { setting.value = null; void loadLink() }, { immediate: true })
</script>

<template>
  <RealProfitPanel :shop-key="shopKey" :days="days" :stamp="(stamp || 0) + bump" data-testid="shop-profit">
    <div v-if="setting || errorText" class="ad-link">
      <span class="ad-link__label">{{ t('shops.profit.adTitle') }}</span>
      <p v-if="setting && !setting.adStores.length" class="ad-link__text">{{ t('shops.profit.noGmvMax') }}</p>
      <div v-else-if="setting" class="ad-link__row">
        <select v-model="storeDraft" class="vg-select vg-select--sm" data-testid="profit-ad-store">
          <!-- 有推荐的店会自动对上，不给「不关联」 -->
          <option v-if="!setting.adStores.some((store) => store.suggested)" value="">{{ t('shops.profit.noLink') }}</option>
          <option v-for="store in setting.adStores" :key="store.storeId" :value="store.storeId">{{ store.storeName }} · {{ store.advertiserName }}{{ store.currency ? ` (${store.currency})` : '' }}{{ store.suggested ? ` · ${t('shops.profit.suggested')}` : '' }}</option>
        </select>
        <label v-if="needsRate" class="ad-link__rate">{{ t('shops.profit.rate', { from: draftStore?.currency, to: currency }) }}<input v-model="rateDraft" class="vg-input vg-input--sm" type="number" min="0" step="any" :placeholder="t('shops.profit.rateAuto')" /></label>
        <button type="button" class="vg-btn vg-btn--sm" :disabled="saving || !dirty" data-testid="profit-ad-save" @click="saveLink">{{ t('shops.profit.saveLink') }}</button>
      </div>
      <small v-if="linkGone" class="ad-link__warn">{{ t('shops.profit.linkMissing') }}</small>
      <small v-if="errorText" class="ad-link__warn">{{ errorText }}</small>
    </div>
  </RealProfitPanel>
</template>

<style scoped>
.ad-link { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px; border-top: 1px solid var(--km-line); }
.ad-link__label { font-size: 12px; font-weight: 600; color: var(--km-muted); }
.ad-link__text { margin: 0; font-size: 13px; color: var(--km-body); }
.ad-link__row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ad-link__row select { flex: 0 1 420px; min-width: 0; }
.ad-link__rate { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.ad-link__rate input { width: 120px; }
.ad-link__warn { font-size: 12px; color: var(--km-warning); }
</style>
