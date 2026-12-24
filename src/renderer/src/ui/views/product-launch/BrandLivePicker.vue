<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, LoaderCircle, RefreshCw, Search, Undo2 } from 'lucide-vue-next'
import type { BrandLiveRow } from '../../../../../shared/brandTemplates'

/** 品牌模板 · 选在售商品：一次读完整家店，搜索在本机做 */
defineProps<{ picked: string[]; busy: boolean }>()
const emit = defineEmits<{ toggle: [entry: { shopKey: string; row: BrandLiveRow }]; restore: [entry: { shopKey: string; row: BrandLiveRow }] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.live.${key}`, params)

const SHOW = 60
const shops = ref<Array<{ shopKey: string; name: string; loggedIn: boolean }>>([])
const shopKey = ref('')
const rows = ref<BrandLiveRow[]>([])
const total = ref(0)
const keyword = ref('')
const limit = ref(SHOW)
const loading = ref(true)
const error = ref('')
const loaded = ref(false)

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase()
const found = computed(() => {
  const words = fold(keyword.value).split(/\s+/).filter(Boolean)
  return words.length ? rows.value.filter((row) => words.every((word) => fold(`${row.name} ${row.sku} ${row.productId}`).includes(word))) : rows.value
})
const blocked = computed(() => rows.value.filter((row) => row.block === 'info').length)
watch(keyword, () => { limit.value = SHOW })

async function load() {
  if (!shopKey.value) return
  const key = shopKey.value
  loading.value = true
  error.value = ''
  try {
    const result = await window.api.brandTemplates.liveProducts(key)
    if (key !== shopKey.value) return
    rows.value = result.rows
    total.value = result.total
    loaded.value = true
  } catch (cause) {
    if (key === shopKey.value) error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  } finally {
    if (key === shopKey.value) loading.value = false
  }
}
watch(shopKey, () => {
  rows.value = []
  loaded.value = false
  void load()
})
onMounted(async () => {
  shops.value = await window.api.brandTemplates.liveShops().catch(() => [])
  shopKey.value = (shops.value.find((shop) => shop.loggedIn) || shops.value[0])?.shopKey || ''
  if (!shopKey.value) loading.value = false
})
defineExpose({ reload: load })
</script>

<template>
  <div class="blp" data-testid="brand-live">
    <div v-if="shops.length" class="blp__bar">
      <select v-model="shopKey" class="vg-select vg-select--sm" :aria-label="k('shop')"><option v-for="shop in shops" :key="shop.shopKey" :value="shop.shopKey">{{ shop.name }}</option></select>
      <label class="blp__search"><Search :size="14" /><input v-model="keyword" class="vg-input vg-input--sm" :placeholder="k('search')" :aria-label="k('search')" /></label>
      <small v-if="loaded">{{ k('count', { count: found.length }) }}</small>
      <button type="button" class="vg-btn vg-btn--sm" :disabled="loading" @click="load"><RefreshCw :size="13" :class="{ 'vg-spin': loading }" />{{ k('reload') }}</button>
    </div>
    <p v-if="!shops.length && !loading" class="blp__note">{{ k('noShop') }}</p>
    <div v-else-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
    <p v-else-if="loading && !rows.length" class="blp__note"><LoaderCircle :size="15" class="vg-spin" />{{ k('loading') }}</p>
    <p v-else-if="!found.length" class="blp__note">{{ k('empty') }}</p>
    <template v-else>
      <div class="blp__grid">
        <div v-for="row in found.slice(0, limit)" :key="row.productId" class="blp__item" :class="{ 'is-on': picked.includes(row.productId), 'is-blocked': row.block }">
          <button type="button" class="blp__pick" :title="row.block ? k(`block.${row.block}Hint`) : row.name" :disabled="Boolean(row.block)" :aria-pressed="picked.includes(row.productId)" @click="emit('toggle', { shopKey, row })">
            <img v-if="row.thumb" :src="row.thumb" alt="" loading="lazy" /><span>{{ row.name }}</span><b v-if="row.block">{{ k(`block.${row.block}`) }}</b><em><Check :size="11" /></em>
          </button>
          <button v-if="row.swapped" type="button" class="blp__restore" :disabled="busy" @click="emit('restore', { shopKey, row })"><Undo2 :size="11" />{{ k('restore') }}</button>
        </div>
      </div>
      <button v-if="found.length > limit" type="button" class="vg-btn vg-btn--ghost vg-btn--sm blp__more" @click="limit += SHOW">{{ k('more', { count: found.length - limit }) }}</button>
      <p v-if="blocked" class="blp__note">{{ k('block.note', { count: blocked }) }}</p>
      <p v-if="total > rows.length" class="blp__note">{{ k('partial', { count: rows.length, total }) }}</p>
    </template>
  </div>
</template>

<style scoped>
.blp { display: flex; flex-direction: column; gap: 12px; }
.blp__bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.blp__bar .vg-select { width: auto; max-width: 220px; }
.blp__bar small { font-size: 12px; color: var(--theme-text-muted); }
.blp__bar > .vg-btn { margin-left: auto; }
.blp__search { position: relative; display: flex; flex: 0 1 280px; align-items: center; }
.blp__search svg { position: absolute; left: 10px; color: var(--theme-text-muted); pointer-events: none; }
.blp__search input { width: 100%; padding-left: 30px; }
.blp__note { display: flex; align-items: center; gap: 8px; margin: 0; padding: 14px 2px; font-size: 13px; color: var(--theme-text-muted); }
.blp__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; max-height: 340px; overflow-y: auto; }
.blp__item { display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel-soft); }
.blp__item.is-on { border-color: var(--theme-accent); }
.blp__pick { position: relative; display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 6px; border: 0; background: none; color: var(--theme-text-secondary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.blp__pick img { width: 100%; aspect-ratio: 1; border-radius: 6px; object-fit: cover; background: var(--km-raised); }
.blp__pick span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.blp__pick em { position: absolute; top: 11px; right: 11px; display: none; place-items: center; width: 18px; height: 18px; border-radius: 50%; background: var(--theme-accent); color: var(--theme-on-accent); }
.blp__pick b { position: absolute; top: 11px; left: 11px; padding: 2px 6px; border-radius: 6px; background: var(--km-panel); color: var(--km-text); font-size: 12px; font-weight: 500; }
.blp__pick:disabled { cursor: not-allowed; }
.blp__item.is-blocked .blp__pick img { opacity: .5; }
.blp__item.is-on em { display: grid; }
.blp__restore { display: flex; align-items: center; justify-content: center; gap: 4px; margin: 0 6px 6px; padding: 4px 0; border: 0; border-radius: 6px; background: var(--theme-control); color: var(--theme-text-secondary); font: inherit; font-size: 12px; cursor: pointer; }
.blp__restore:disabled { opacity: .5; cursor: default; }
.blp__more { align-self: center; }
</style>
