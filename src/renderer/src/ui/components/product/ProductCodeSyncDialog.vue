<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { FileImage, RefreshCw, X } from 'lucide-vue-next'
import type { CodeSyncCandidate } from '../../../../../shared/productCodeStats'

/** 同步店铺款：店里有款号、商品库还没有的款，挑好的一键建档 */
const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: []; done: [] }>()
const { t } = useI18n()

type Filter = 'hot' | 'sold' | 'all'
const filters: Filter[] = ['hot', 'sold', 'all']
const items = ref<CodeSyncCandidate[]>([])
const filter = ref<Filter>('hot')
const picked = ref(new Set<string>())
const loading = ref(false)
const busy = ref(false)
const done = ref(false)
const message = ref('')

const match = (item: CodeSyncCandidate, key: Filter) => key === 'all' || (key === 'hot' ? Boolean(item.suggestion) : item.units30 > 0)
const counts = computed(() => Object.fromEntries(filters.map((key) => [key, items.value.filter((item) => match(item, key)).length])) as Record<Filter, number>)
const visible = computed(() => items.value.filter((item) => match(item, filter.value)))
const selectable = computed(() => visible.value.filter((item) => !item.conflict))
const allPicked = computed(() => selectable.value.length > 0 && selectable.value.every((item) => picked.value.has(item.code)))

function pickVisible() {
  picked.value = new Set(selectable.value.map((item) => item.code))
}
function toggle(code: string) {
  const next = new Set(picked.value)
  if (next.has(code)) next.delete(code)
  else next.add(code)
  picked.value = next
}
function toggleAll() {
  if (allPicked.value) picked.value = new Set()
  else pickVisible()
}

watch(() => props.open, async (open) => {
  if (!open) return
  message.value = ''
  done.value = false
  items.value = []
  loading.value = true
  try {
    items.value = await window.api.productCodes.syncCandidates()
    // 默认看有爆款建议的；一个都没有就看有销量的
    filter.value = counts.value.hot ? 'hot' : counts.value.sold ? 'sold' : 'all'
    pickVisible()
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  } finally {
    loading.value = false
  }
})
watch(filter, () => { if (!loading.value) pickVisible() })

async function apply() {
  if (busy.value || !picked.value.size) return
  busy.value = true
  message.value = t('productLibrary.sync.running', { count: picked.value.size })
  try {
    const result = await window.api.productCodes.syncApply([...picked.value])
    const lines = [t('productLibrary.sync.result', { created: result.created })]
    if (result.withoutImage.length) lines.push(t('productLibrary.sync.noImage', { codes: result.withoutImage.join('、') }))
    if (result.failed.length) lines.push(t('productLibrary.sync.failed', { codes: result.failed.map((item) => item.code).join('、') }))
    message.value = lines.join(' ')
    done.value = true
    emit('done')
  } catch (error) {
    message.value = error instanceof Error ? error.message : String(error)
  } finally {
    busy.value = false
  }
}
function close() {
  if (!busy.value) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop" data-testid="product-sync-dialog" @click.self="close">
      <section class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" :aria-label="t('productLibrary.sync.title')">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><RefreshCw :size="19" /></span>
            <div>
              <h2>{{ t('productLibrary.sync.title') }}</h2>
              <p>{{ loading ? t('productLibrary.sync.loading') : t('productLibrary.sync.summary', { count: items.length }) }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="t('productLibrary.promptSettings.close')" @click="close"><X :size="18" /></button>
        </header>
        <div class="vg-dialog__body psd-body">
          <div class="psd-tabs" role="tablist">
            <button v-for="key in filters" :key="key" type="button" role="tab" :aria-selected="filter === key" class="vg-btn vg-btn--sm" :class="{ 'vg-btn--soft': filter === key }" :disabled="busy" @click="filter = key">
              {{ t(`productLibrary.sync.filters.${key}`) }} <b class="vg-num">{{ counts[key] }}</b>
            </button>
          </div>
          <p class="psd-tip">{{ t('productLibrary.sync.tip') }}</p>
          <p v-if="message" class="psd-message" role="status">{{ message }}</p>
          <div v-if="visible.length" class="psd-list">
            <label class="psd-row psd-row--head">
              <input type="checkbox" :checked="allPicked" :disabled="busy || done" @change="toggleAll" />
              <span class="psd-main">{{ t('productLibrary.sync.picked', { count: picked.size }) }}</span>
              <span class="psd-num">{{ t('productLibrary.style.units7') }}</span>
              <span class="psd-num">{{ t('productLibrary.style.units30') }}</span>
              <span class="psd-num">{{ t('productLibrary.style.stock') }}</span>
              <span class="psd-hot">{{ t('productLibrary.hot.label') }}</span>
            </label>
            <label v-for="item in visible" :key="item.code" class="psd-row" :class="{ 'is-off': item.conflict }" :data-testid="`product-sync-row-${item.code}`">
              <input type="checkbox" :checked="picked.has(item.code)" :disabled="busy || done || item.conflict" @change="toggle(item.code)" />
              <img v-if="item.image" :src="item.image" alt="" loading="lazy" />
              <span v-else class="psd-noimg"><FileImage :size="16" /></span>
              <span class="psd-main">
                <b>{{ item.code }}</b>
                <span :title="item.title">{{ item.title }}</span>
                <small>{{ item.conflict ? t('productLibrary.sync.conflict') : item.shops.join('、') }}</small>
              </span>
              <span class="psd-num vg-num">{{ item.units7 }}</span>
              <span class="psd-num vg-num">{{ item.units30 }}</span>
              <span class="psd-num vg-num">{{ item.stock ?? '—' }}</span>
              <span class="psd-hot"><em v-if="item.suggestion" :title="item.reason">{{ item.suggestion }}</em></span>
            </label>
          </div>
          <p v-else-if="!loading" class="psd-empty">{{ t('productLibrary.sync.empty') }}</p>
        </div>
        <footer class="vg-dialog__foot">
          <span></span>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="busy" @click="close">{{ t('productLibrary.promptSettings.close') }}</button>
            <button v-if="!done" class="vg-btn vg-btn--primary" type="button" data-testid="product-sync-apply" :disabled="busy || loading || !picked.size" @click="apply">
              {{ busy ? t('productLibrary.sync.applying') : t('productLibrary.sync.apply', { count: picked.size }) }}
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.psd-body { display: flex; flex-direction: column; gap: 10px; }
.psd-tabs { display: flex; flex-wrap: wrap; gap: 8px; }
.psd-tip, .psd-message { margin: 0; font-size: 12px; line-height: 1.6; color: var(--theme-text-muted); }
.psd-message { color: var(--km-brand-text); }
.psd-list { display: flex; flex-direction: column; max-height: 50vh; overflow: auto; border: 1px solid var(--theme-border); border-radius: 8px; }
.psd-row { display: flex; align-items: center; gap: 12px; min-height: 72px; padding: 10px 12px; border-bottom: 1px solid var(--theme-divider); font-size: 13px; color: var(--theme-text); cursor: pointer; }
.psd-row:last-child { border-bottom: 0; }
.psd-row:hover { background: var(--theme-panel-soft); }
.psd-row.is-off { cursor: default; opacity: .6; }
.psd-row--head { position: sticky; top: 0; z-index: 1; min-height: 36px; background: var(--theme-panel); font-size: 12px; color: var(--theme-text-muted); }
.psd-row input { flex: none; accent-color: var(--vg-accent); }
.psd-row img, .psd-noimg { width: 40px; height: 40px; flex: none; border-radius: 6px; object-fit: cover; }
.psd-noimg { display: inline-flex; align-items: center; justify-content: center; background: var(--theme-panel-soft); color: var(--theme-text-muted); }
.psd-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; line-height: 1.35; }
.psd-main b { color: var(--km-brand-text); }
.psd-main span, .psd-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.psd-main small { font-size: 12px; color: var(--theme-text-muted); }
.psd-row.is-off small { color: var(--theme-tone-amber); }
.psd-num { flex: none; width: 56px; text-align: right; }
.psd-hot { flex: none; width: 64px; text-align: right; }
.psd-hot em { font-style: normal; font-size: 12px; color: var(--theme-tone-amber); }
.psd-empty { margin: 0; padding: 28px; text-align: center; font-size: 13px; color: var(--theme-text-muted); }
</style>
