<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { CalendarRange, ChevronDown } from 'lucide-vue-next'

/**
 * One date-range control for every GMV MAX data page: quick presets ending yesterday (the last complete day),
 * a custom range, and a "compare with the previous period" switch. Shown as one button; the choices open below it.
 */
const props = defineProps<{ startDate: string; endDate: string; compare: boolean }>()
const emit = defineEmits<{ change: [range: { startDate: string; endDate: string }]; compare: [enabled: boolean] }>()
const { t } = useI18n()

const DAY = 86_400_000
const iso = (value: number) => new Date(value).toISOString().slice(0, 10)
const yesterday = () => iso(Date.now() - DAY)
const PRESETS = [1, 7, 14, 30] as const
const presetRange = (days: number) => ({ startDate: iso(Date.now() - days * DAY), endDate: yesterday() })

const activePreset = computed(() => {
  if (props.endDate !== yesterday()) return null
  return PRESETS.find((days) => presetRange(days).startDate === props.startDate) ?? null
})
const customOpen = ref(false)
watch(activePreset, (value) => {
  if (value === null) customOpen.value = true
}, { immediate: true })

const draftStart = ref(props.startDate)
const draftEnd = ref(props.endDate)
watch(() => [props.startDate, props.endDate], ([start, end]) => {
  draftStart.value = start
  draftEnd.value = end
})

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const outside = (event: Event) => { if (!root.value?.contains(event.target as Node)) open.value = false }
const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.stopPropagation(); open.value = false } }
const off = () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onKey, true) }
watch(open, (on) => {
  off()
  if (on) { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', onKey, true) }
})
onBeforeUnmount(off)

const presetLabel = (days: number) => (days === 1 ? t('gmvV2.range.yesterday') : t('gmvV2.range.lastDays', { days }))
const slash = (date: string) => date.slice(5).replace('-', '/')
const rangeLabel = computed(() => (activePreset.value ? presetLabel(activePreset.value) : `${slash(props.startDate)}–${slash(props.endDate)}`))

function pick(days: number) {
  customOpen.value = false
  open.value = false
  emit('change', presetRange(days))
}
function applyCustom() {
  if (!draftStart.value || !draftEnd.value) return
  const [startDate, endDate] = draftStart.value <= draftEnd.value ? [draftStart.value, draftEnd.value] : [draftEnd.value, draftStart.value]
  emit('change', { startDate, endDate })
}

const previousLabel = computed(() => {
  const start = Date.parse(`${props.startDate}T00:00:00Z`)
  const end = Date.parse(`${props.endDate}T00:00:00Z`)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return ''
  const length = Math.round((end - start) / DAY) + 1
  const short = (value: number) => iso(value).slice(5).replace('-', '/')
  return length === 1 ? short(start - DAY) : `${short(start - length * DAY)}–${short(start - DAY)}`
})
</script>

<template>
  <div ref="root" class="gmv-range" data-testid="gmv-date-range">
    <button type="button" class="vg-btn gmv-range__trigger" aria-haspopup="dialog" :aria-expanded="open" :title="`${startDate} – ${endDate}`" data-testid="gmv-range-open" @click="open = !open">
      <CalendarRange :size="15" />{{ rangeLabel }}<template v-if="compare"> · {{ t('gmvV2.range.compare') }}</template><ChevronDown :size="14" />
    </button>
    <div v-if="open" class="gmv-range__panel" role="dialog" :aria-label="t('gmvV2.range.label')">
      <div class="gmv-range__presets" role="group" :aria-label="t('gmvV2.range.label')">
        <button v-for="days in PRESETS" :key="days" type="button" class="vg-btn vg-btn--sm" :class="{ 'is-active': activePreset === days && !customOpen }" :data-testid="`gmv-range-${days}`" @click="pick(days)">{{ presetLabel(days) }}</button>
        <button type="button" class="vg-btn vg-btn--sm" :class="{ 'is-active': customOpen }" data-testid="gmv-range-custom" @click="customOpen = !customOpen">{{ t('gmvV2.range.custom') }}</button>
      </div>
      <div v-if="customOpen" class="gmv-range__custom">
        <input v-model="draftStart" class="vg-input vg-input--sm" type="date" :max="draftEnd" :aria-label="t('gmvV2.range.start')" @change="applyCustom" />
        <span>–</span>
        <input v-model="draftEnd" class="vg-input vg-input--sm" type="date" :min="draftStart" :aria-label="t('gmvV2.range.end')" @change="applyCustom" />
      </div>
      <label class="gmv-range__compare">
        <input type="checkbox" :checked="compare" data-testid="gmv-range-compare" @change="emit('compare', ($event.target as HTMLInputElement).checked)" />
        <span>{{ t('gmvV2.range.compare') }}</span>
        <small v-if="previousLabel">{{ previousLabel }}</small>
      </label>
    </div>
  </div>
</template>

<style scoped>
.gmv-range { position: relative; display: inline-flex; }
.gmv-range__trigger { padding: 0 10px; font-size: 13px; font-variant-numeric: tabular-nums; }
.gmv-range__panel { position: absolute; right: 0; top: calc(100% + 6px); z-index: var(--km-z-dropdown); display: flex; flex-direction: column; gap: 12px; width: max-content; padding: 14px; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); box-shadow: var(--km-shadow); }
.gmv-range__presets { display: flex; gap: 6px; }
.gmv-range__custom { display: flex; align-items: center; gap: 8px; color: var(--km-muted); }
.gmv-range__custom .vg-input { flex: 1; min-width: 0; }
.gmv-range__compare { display: inline-flex; align-items: center; gap: 8px; color: var(--km-body); font-size: 13px; cursor: pointer; }
.gmv-range__compare input { width: 15px; height: 15px; accent-color: var(--km-brand); }
.gmv-range__compare small { color: var(--km-muted); font-size: 12px; }
</style>
