<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import PageQueue from '../../components/PageQueue.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, LoaderCircle, RefreshCcw, Search, Trash2, X } from 'lucide-vue-next'
import { REMOVE_MAX, type RemovedRow } from '../../../../../shared/storeEdits'
import type { StoreShop } from '../../../../../shared/storeProducts'
import { countText, hideBroken, messageOf, priceText } from './goods'

/** 店里已经删除的商品：直接问平台，在商家后台删的也在；勾上就能恢复 */
const props = defineProps<{ shops: StoreShop[]; shopKey: string }>()
const emit = defineEmits<{ close: []; started: [count: number] }>()
const { t, locale } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.goods.removed.${key}`, params)

const dialog = ref<HTMLElement | null>(null)
const shop = ref(props.shopKey || (props.shops.length === 1 ? props.shops[0].shopKey : ''))
const rows = ref<RemovedRow[] | null>(null)
const picked = ref(new Set<string>())
const keyword = ref('')
const loading = ref(false)
const busy = ref(false)
const error = ref('')
let opener: HTMLElement | null = null
let token = 0

async function load() {
  const current = ++token
  rows.value = null
  picked.value = new Set()
  error.value = ''
  if (!shop.value) return
  loading.value = true
  try {
    const found = await window.api.storeEdits.removed({ shopKey: shop.value })
    if (current === token) rows.value = found
  } catch (cause) { if (current === token) error.value = messageOf(cause) } finally { if (current === token) loading.value = false }
}
watch(shop, load)
onMounted(() => {
  opener = document.activeElement as HTMLElement | null
  dialog.value?.focus()
  void load()
})
onBeforeUnmount(() => { token += 1; opener?.focus?.() })

const shown = computed(() => {
  const words = keyword.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return (rows.value || []).filter((row) => words.every((word) => `${row.title} ${row.productId}`.toLowerCase().includes(word)))
})
const day = (at: number) => new Date(at).toLocaleDateString(locale.value)
function toggle(row: RemovedRow) {
  if (row.busy) return
  const next = new Set(picked.value)
  if (!next.delete(row.productId) && next.size < REMOVE_MAX) next.add(row.productId)
  picked.value = next
}
async function go() {
  if (busy.value || !picked.value.size) return
  busy.value = true
  error.value = ''
  try {
    const items = (rows.value || []).filter((row) => picked.value.has(row.productId)).map(({ productId, title, thumb }) => ({ productId, title, thumb }))
    emit('started', (await window.api.storeEdits.bringBack({ shopKey: shop.value, items })).count)
  } catch (cause) { error.value = messageOf(cause) } finally { busy.value = false }
}
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section ref="dialog" class="vg-dialog cd rm" role="dialog" aria-modal="true" aria-labelledby="removed-title" tabindex="-1" data-testid="removed-dialog">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Trash2 :size="26" /></span><div><h2 id="removed-title">{{ k('title') }}</h2><p>{{ k('hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.goods.cancel')" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="vg-dialog__body">
        <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span>{{ error }}</span></div>
        <div class="rm__bar">
          <select v-if="shops.length > 1" v-model="shop" class="vg-select" :aria-label="k('pickShop')" data-testid="removed-shop"><option value="" disabled>{{ k('pickShop') }}</option><option v-for="item in shops" :key="item.shopKey" :value="item.shopKey">{{ item.name }}</option></select>
          <label v-if="rows && rows.length > 8" class="rm__find"><Search :size="15" /><input v-model="keyword" type="text" :placeholder="k('search')" :aria-label="k('search')" data-testid="removed-search" /></label>
          <button type="button" class="vg-icon-btn" :disabled="!shop || loading" :title="k('reload')" :aria-label="k('reload')" @click="load"><RefreshCcw :size="15" :class="{ 'vg-spin': loading }" /></button>
        </div>
        <div class="cd__goods">
          <ul v-if="shown.length" data-testid="removed-list">
            <li v-for="row in shown" :key="row.productId">
              <button type="button" class="cd__row rm__row" role="checkbox" :aria-checked="picked.has(row.productId)" :disabled="row.busy" data-testid="removed-row" @click="toggle(row)">
                <i :class="{ 'is-on': picked.has(row.productId) }"><Check :size="13" /></i>
                <img v-if="row.thumb" :src="row.thumb" alt="" loading="lazy" @error="hideBroken" />
                <span class="cd__name"><b :title="row.title">{{ row.title }}</b><small>{{ row.busy ? k('working') : [row.at ? k('at', { day: day(row.at) }) : '', row.price ? priceText(row.price, row.currency) : ''].filter(Boolean).join(' · ') }}</small></span>
              </button>
            </li>
          </ul>
          <p v-else class="rm__empty"><template v-if="loading"><LoaderCircle :size="16" class="vg-spin" /><PageQueue name="store-read" /></template><template v-else-if="!shop">{{ k('pickShop') }}</template><template v-else-if="rows">{{ rows.length ? t('listing.goods.noMatch') : k('none') }}</template></p>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <small>{{ k('note') }}</small>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ t('listing.goods.cancel') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="!picked.size || busy" v-need="['products','editShopProducts']" data-testid="removed-go" @click="go">{{ picked.size ? k('go', { count: countText(picked.size, locale) }) : k('goNone') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped src="./change-dialog.css"></style>
<style scoped>
.cd.rm { max-width: 680px; }
.rm__bar { display: flex; gap: 10px; align-items: center; margin-bottom: 12px; }
.rm__bar .vg-select { max-width: 240px; }
.rm__bar .vg-icon-btn { margin-left: auto; }
.rm__find { display: flex; flex: 1; gap: 8px; align-items: center; height: 38px; padding: 0 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); color: var(--theme-text-muted); }
.rm__find input { flex: 1; min-width: 0; border: 0; outline: none; background: none; color: var(--theme-text); font: inherit; font-size: 13px; }
.rm__row { width: 100%; padding: 0; border: 0; background: none; color: var(--theme-text); font: inherit; text-align: left; cursor: pointer; }
.rm__row:disabled { opacity: .5; cursor: default; }
.rm__row i { display: grid; flex: none; place-items: center; width: 20px; height: 20px; border: 1.5px solid var(--theme-border-control); border-radius: 6px; color: transparent; }
.rm__row i.is-on { border-color: var(--theme-accent); background: var(--theme-accent); color: var(--theme-on-accent); }
.rm__empty { display: grid; place-items: center; height: 220px; margin: 0; border: 1px solid var(--theme-divider); border-radius: 8px; color: var(--theme-text-muted); font-size: 13px; }
.rm .vg-dialog__foot small { flex: 1; min-width: 0; }
</style>
