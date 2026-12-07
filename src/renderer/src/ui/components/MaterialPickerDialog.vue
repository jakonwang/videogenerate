<script setup lang="ts">
// 通用「选图」弹窗：左侧状态筛选（全部 / 未使用 / 已使用）+ 中间图片网格 + 右侧已选列表。
// 图生视频、tk/Muse 创意室共用，保持专业剪辑软件风格的统一外观。
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, CheckCircle2, CheckSquare, ChevronLeft, ChevronRight, CircleDashed, ImagePlus, Info, Layers, X } from 'lucide-vue-next'

export interface MaterialPickerItem {
  id: string
  src: string
  name: string
  used: boolean
}

const props = withDefaults(defineProps<{
  open: boolean
  items: MaterialPickerItem[]
  selected: string[]
  title?: string
  description?: string
  confirmLabel?: string
  emptyText?: string
  busy?: boolean
  testIdPrefix?: string
}>(), { title: '', description: '', confirmLabel: '', emptyText: '', busy: false, testIdPrefix: 'material-picker' })

const emit = defineEmits<{
  'update:selected': [ids: string[]]
  close: []
  confirm: []
}>()

const { t } = useI18n()

const filter = ref<'all' | 'unused' | 'used'>('unused')
const page = ref(1)
const pageSize = ref(12)
const sizes = reactive<Record<string, string>>({})

const usedCount = computed(() => props.items.filter((item) => item.used).length)
const unusedCount = computed(() => props.items.length - usedCount.value)
const filtered = computed(() => {
  if (filter.value === 'used') return props.items.filter((item) => item.used)
  if (filter.value === 'unused') return props.items.filter((item) => !item.used)
  return props.items
})
const totalPages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize.value)))
const paged = computed(() => {
  const start = (page.value - 1) * pageSize.value
  return filtered.value.slice(start, start + pageSize.value)
})
const filterLabel = computed(() => {
  if (filter.value === 'used') return t('livePhoto.workspace.materialUsed')
  if (filter.value === 'unused') return t('livePhoto.workspace.materialUnused')
  return t('tiktokCreative.material.filterAll')
})
const selectedSet = computed(() => new Set(props.selected))
const selectedInOrder = computed(() => {
  const byId = new Map(props.items.map((item) => [item.id, item]))
  return props.selected.map((id) => byId.get(id)).filter((item): item is MaterialPickerItem => Boolean(item))
})
const titleText = computed(() => props.title || t('livePhoto.workspace.materialLibrarySelect'))
const descText = computed(() => props.description || t('livePhoto.workspace.materialPickerDesc'))
const confirmText = computed(() => props.confirmLabel || t('livePhoto.workspace.materialLibraryAddSelected'))
const emptyAllText = computed(() => props.emptyText || t('livePhoto.workspace.materialLibraryEmpty'))

watch(() => props.open, (open) => {
  if (!open) return
  page.value = 1
  filter.value = unusedCount.value ? 'unused' : 'all'
}, { immediate: true })

watch([filtered, pageSize], () => {
  if (page.value > totalPages.value) page.value = totalPages.value
})

function setFilter(next: 'all' | 'unused' | 'used') {
  filter.value = next
  page.value = 1
}

function toggle(id: string) {
  const next = props.selected.filter((item) => item !== id)
  if (next.length === props.selected.length) next.push(id)
  emit('update:selected', next)
}

function selectPage() {
  const next = new Set(props.selected)
  for (const item of paged.value) next.add(item.id)
  emit('update:selected', Array.from(next))
}

function rememberSize(id: string, event: Event) {
  const img = event.target as HTMLImageElement | null
  if (!img?.naturalWidth || sizes[id]) return
  sizes[id] = `${img.naturalWidth} × ${img.naturalHeight}`
}

function close() {
  if (!props.busy) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="vg-scope vg-backdrop mpd-backdrop" @click.self="close" @keydown.esc="close">
      <section class="vg-dialog mpd" :data-testid="`${testIdPrefix}-material-picker-dialog`" role="dialog" aria-modal="true" aria-labelledby="mpd-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><ImagePlus /></span>
            <div>
              <h2 id="mpd-title">{{ titleText }}</h2>
              <p>{{ descText }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" :data-testid="`${testIdPrefix}-close-material-picker`" type="button" :aria-label="t('common.close')" @click="close"><X :size="20" /></button>
        </header>

        <div class="mpd__body">
          <nav class="mpd__rail" :aria-label="t('tiktokCreative.material.filterLabel')">
            <button type="button" :class="{ 'is-on': filter === 'all' }" :aria-pressed="filter === 'all'" :data-testid="`${testIdPrefix}-material-filter-all`" @click="setFilter('all')">
              <Layers :size="18" /><span>{{ t('tiktokCreative.material.filterAll') }}</span><em>{{ items.length }}</em>
            </button>
            <button type="button" :class="{ 'is-on': filter === 'unused' }" :aria-pressed="filter === 'unused'" :data-testid="`${testIdPrefix}-material-filter-unused`" @click="setFilter('unused')">
              <CircleDashed :size="18" /><span>{{ t('livePhoto.workspace.materialUnused') }}</span><em>{{ unusedCount }}</em>
            </button>
            <button type="button" :class="{ 'is-on': filter === 'used' }" :aria-pressed="filter === 'used'" :data-testid="`${testIdPrefix}-material-filter-used`" @click="setFilter('used')">
              <CheckCircle2 :size="18" /><span>{{ t('livePhoto.workspace.materialUsed') }}</span><em>{{ usedCount }}</em>
            </button>
          </nav>

          <div class="mpd__main">
            <div class="mpd__toolbar">
              <strong>{{ filterLabel }}</strong>
              <span>{{ t('livePhoto.workspace.materialPickerPageCount', { total: filtered.length, page: paged.length }) }}</span>
              <button class="vg-btn mpd__select-page" type="button" :disabled="!paged.length" @click="selectPage"><CheckSquare :size="16" />{{ t('livePhoto.workspace.materialPickerSelectPage') }}</button>
            </div>
            <div v-if="filtered.length" class="mpd__grid">
              <button
                v-for="item in paged"
                :key="item.id"
                type="button"
                class="mpd__card"
                :class="{ 'is-on': selectedSet.has(item.id) }"
                :aria-pressed="selectedSet.has(item.id)"
                @click="toggle(item.id)"
              >
                <span class="mpd__thumb">
                  <img :src="item.src" :alt="item.name" loading="lazy" decoding="async" @load="rememberSize(item.id, $event)" />
                  <span class="mpd__check"><Check v-if="selectedSet.has(item.id)" :size="14" :stroke-width="3" /></span>
                  <span v-if="sizes[item.id]" class="mpd__res">{{ sizes[item.id] }}</span>
                </span>
                <strong>{{ item.name }}</strong>
                <small>{{ t('livePhoto.workspace.materialDerived') }}</small>
              </button>
            </div>
            <div v-else class="mpd__empty">{{ items.length ? t('livePhoto.workspace.materialFilterEmpty') : emptyAllText }}</div>
          </div>

          <aside class="mpd__picked" :aria-label="t('livePhoto.workspace.materialPickerSelected')">
            <div class="mpd__picked-head">
              <strong>{{ t('livePhoto.workspace.materialPickerSelected') }} <em>{{ selected.length }}</em></strong>
              <button type="button" :disabled="!selected.length" @click="emit('update:selected', [])">{{ t('livePhoto.workspace.clear') }}</button>
            </div>
            <div class="mpd__picked-list">
              <div v-for="(item, index) in selectedInOrder" :key="item.id" class="mpd__picked-row">
                <span class="mpd__picked-thumb"><img :src="item.src" alt="" loading="lazy" decoding="async" /><em>{{ index + 1 }}</em></span>
                <span class="mpd__picked-copy">
                  <strong>{{ item.name }}</strong>
                  <small>{{ sizes[item.id] || t('livePhoto.workspace.materialDerived') }}</small>
                </span>
                <button type="button" :aria-label="t('livePhoto.workspace.materialPickerRemove')" @click="toggle(item.id)"><X :size="16" /></button>
              </div>
              <p v-if="!selected.length" class="mpd__picked-empty">{{ t('livePhoto.workspace.materialPickerEmptySelection') }}</p>
            </div>
          </aside>
        </div>

        <footer class="vg-dialog__foot mpd__foot">
          <span class="mpd__hint"><Info :size="16" />{{ t('livePhoto.workspace.materialPickerUsedHint') }}</span>
          <div class="mpd__pager">
            <button class="vg-btn" type="button" :aria-label="t('livePhoto.workspace.previousPage')" :disabled="page <= 1" @click="page -= 1"><ChevronLeft :size="16" /></button>
            <span>{{ page }} / {{ totalPages }}</span>
            <button class="vg-btn" type="button" :aria-label="t('livePhoto.workspace.nextPage')" :disabled="page >= totalPages" @click="page += 1"><ChevronRight :size="16" /></button>
            <select v-model.number="pageSize" class="vg-select" :aria-label="t('livePhoto.workspace.perPage')">
              <option :value="8">8 / {{ t('livePhoto.workspace.perPage') }}</option>
              <option :value="12">12 / {{ t('livePhoto.workspace.perPage') }}</option>
              <option :value="16">16 / {{ t('livePhoto.workspace.perPage') }}</option>
            </select>
          </div>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="busy" @click="close">{{ t('common.cancel') }}</button>
            <button
              class="vg-btn vg-btn--primary"
              :data-testid="`${testIdPrefix}-confirm-material-picker`"
              type="button"
              :disabled="busy || !selected.length"
              @click="emit('confirm')"
            >
              {{ confirmText }} ({{ selected.length }})
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
/* 从换景图选图：三栏选图弹窗（左状态筛选 / 中图片网格 / 右已选列表） */
.mpd { max-width: 1240px; width: min(1240px, 100%); height: min(764px, 92vh); }
.mpd__body { flex: 1; min-height: 0; display: flex; }
.mpd__rail { width: 196px; flex: none; padding: 20px 12px; border-right: 1px solid var(--theme-divider); display: flex; flex-direction: column; gap: 6px; }
.mpd__rail button { height: 46px; padding: 0 14px; border: 0; border-radius: 9px; display: flex; align-items: center; gap: 12px; background: transparent; color: var(--theme-text-secondary); font-size: 15px; cursor: pointer; }
.mpd__rail button span { flex: 1; text-align: left; }
.mpd__rail button em { font-style: normal; font-size: 14px; font-variant-numeric: tabular-nums; }
.mpd__rail button:hover { background: var(--theme-control-hover); color: var(--theme-text); }
.mpd__rail button.is-on { background: color-mix(in srgb, var(--theme-accent) 38%, var(--theme-panel)); color: var(--theme-text); font-weight: 600; }
.mpd__main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mpd__toolbar { height: 64px; flex: none; display: flex; align-items: center; gap: 10px; padding: 0 20px; }
.mpd__toolbar strong { font-size: 16px; font-weight: 600; color: var(--theme-text); }
.mpd__toolbar > span { flex: 1; font-size: 14px; color: var(--theme-text-muted); }
.mpd__select-page { height: 38px; padding: 0 16px; border-radius: 9px; font-size: 14px; gap: 8px; }
.mpd__grid { flex: 1; min-height: 0; overflow-y: auto; padding: 0 20px 16px; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px 14px; align-content: start; }
.mpd__card { display: block; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--theme-text); text-align: left; cursor: pointer; }
.mpd__thumb { position: relative; display: block; aspect-ratio: 3 / 4; box-sizing: border-box; border: 2px solid transparent; border-radius: 10px; overflow: hidden; background: var(--theme-panel-soft); transition: border-color .15s, box-shadow .15s; }
.mpd__thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.mpd__card:hover .mpd__thumb { border-color: var(--theme-border-control); }
.mpd__card.is-on .mpd__thumb { border-color: var(--theme-accent); box-shadow: 0 0 0 1px color-mix(in srgb, var(--theme-accent) 35%, transparent), 0 0 18px color-mix(in srgb, var(--theme-accent) 30%, transparent); }
.mpd__check { position: absolute; top: 8px; right: 8px; width: 22px; height: 22px; box-sizing: border-box; border-radius: 5px; display: inline-flex; align-items: center; justify-content: center; background: rgba(2, 8, 10, 0.3); border: 1.5px solid rgba(255, 255, 255, 0.9); color: var(--theme-on-accent-strong, var(--theme-on-accent)); }
.mpd__card.is-on .mpd__check { background: var(--theme-accent); border-color: var(--theme-accent); }
.mpd__res { position: absolute; right: 8px; bottom: 8px; padding: 2px 7px; border-radius: 6px; background: rgba(2, 8, 10, 0.66); color: #f5faf9; font-size: 12px; font-variant-numeric: tabular-nums; }
.mpd__card strong { display: block; padding: 8px 4px 0; font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mpd__card small { display: block; padding: 3px 4px 0; font-size: 12px; color: var(--theme-text-muted); }
.mpd__empty { margin: 0 20px 20px; padding: 48px 20px; border: 1px dashed var(--theme-border-control); border-radius: 12px; text-align: center; color: var(--theme-text-muted); font-size: 14px; }
.mpd__picked { width: 290px; flex: none; border-left: 1px solid var(--theme-divider); display: flex; flex-direction: column; }
.mpd__picked-head { height: 64px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; border-bottom: 1px solid var(--theme-divider); }
.mpd__picked-head strong { font-size: 18px; font-weight: 700; color: var(--theme-text); }
.mpd__picked-head strong em { font-style: normal; color: var(--theme-accent); }
.mpd__picked-head button { border: 0; background: transparent; color: var(--theme-text-secondary); font-size: 14px; cursor: pointer; }
.mpd__picked-head button:disabled { opacity: .45; cursor: default; }
.mpd__picked-list { flex: 1; min-height: 0; overflow-y: auto; padding: 0 20px; }
.mpd__picked-row { display: flex; align-items: center; gap: 14px; padding: 14px 0; border-bottom: 1px solid var(--theme-divider); }
.mpd__picked-thumb { position: relative; flex: none; width: 64px; height: 84px; border-radius: 8px; overflow: hidden; background: var(--theme-panel-soft); }
.mpd__picked-thumb img { width: 100%; height: 100%; object-fit: cover; }
.mpd__picked-thumb em { position: absolute; top: 6px; left: 6px; width: 20px; height: 20px; border-radius: 5px; display: inline-flex; align-items: center; justify-content: center; background: var(--theme-accent); color: var(--theme-on-accent-strong, var(--theme-on-accent)); font-style: normal; font-size: 12px; font-weight: 700; }
.mpd__picked-copy { flex: 1; min-width: 0; }
.mpd__picked-copy strong { display: block; font-size: 14px; font-weight: 500; color: var(--theme-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mpd__picked-copy small { display: block; margin-top: 6px; font-size: 13px; color: var(--theme-text-muted); }
.mpd__picked-row button { width: 28px; height: 28px; flex: none; border: 0; border-radius: 6px; background: transparent; color: var(--theme-text-secondary); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; }
.mpd__picked-row button:hover { background: var(--theme-control-hover); color: var(--theme-text); }
.mpd__picked-empty { margin: 40px 0 0; text-align: center; font-size: 13px; color: var(--theme-text-muted); }
.mpd__hint { flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 8px; font-size: 14px; color: var(--theme-text-muted); }
.mpd__pager { display: inline-flex; align-items: center; gap: 12px; }
.mpd__pager .vg-btn { width: 36px; height: 34px; padding: 0; }
.mpd__pager span { min-width: 56px; text-align: center; font-size: 15px; color: var(--theme-text); font-variant-numeric: tabular-nums; }
.mpd__pager .vg-select { height: 34px; margin-left: 10px; }
.mpd__foot .vg-dialog__foot-actions { flex: 1; justify-content: flex-end; }
</style>
