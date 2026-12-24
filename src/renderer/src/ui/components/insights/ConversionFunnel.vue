<script setup lang="ts">
import { BadgeCheck, Image, Send, ShoppingBag } from 'lucide-vue-next'

/** 内容转化：出了多少 → 通过 → 发布 → 出单，占比都跟第一步比 */
export type FunnelRow = { key: string; label: string; value: number; share: number | null; route?: string }

defineProps<{ rows: FunnelRow[]; locale: string }>()
const emit = defineEmits<{ open: [route: string] }>()

const ICONS: Record<string, unknown> = { produced: Image, approved: BadgeCheck, published: Send, orders: ShoppingBag }

function shareText(share: number | null, locale: string) {
  if (share === null) return '—'
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: share >= 10 ? 0 : 1 }).format(share)}%`
}
</script>

<template>
  <div class="funnel">
    <button
      v-for="row in rows"
      :key="row.key"
      type="button"
      class="funnel__row"
      :disabled="!row.route"
      @click="row.route && emit('open', row.route)"
    >
      <component :is="ICONS[row.key] || Image" :size="16" />
      <span class="funnel__label">{{ row.label }}</span>
      <strong class="funnel__value vg-num">{{ new Intl.NumberFormat(locale).format(row.value) }}</strong>
      <span class="funnel__share vg-num">{{ shareText(row.share, locale) }}</span>
    </button>
  </div>
</template>

<style scoped>
.funnel { display: flex; flex: 1; flex-direction: column; }
.funnel__row { display: grid; flex: 1; grid-template-columns: 16px minmax(0, 1fr) auto 52px; gap: 12px; align-items: center; min-height: 44px; padding: 0 16px; border: 0; border-top: 1px solid var(--km-line); background: none; color: var(--km-text); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.funnel__row:hover:not(:disabled) { background: var(--km-hover); }
.funnel__row:disabled { cursor: default; }
.funnel__row > svg { color: var(--km-brand-text); }
.funnel__label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.funnel__value { font-weight: 600; }
.funnel__share { color: var(--km-muted); text-align: right; }
</style>
