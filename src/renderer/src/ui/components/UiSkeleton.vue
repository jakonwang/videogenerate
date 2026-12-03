<script setup lang="ts">
/**
 * Loading placeholder shaped like the content that is coming, so a page that is still
 * fetching looks busy instead of empty. Shimmer comes from `.vg-skeleton` (ui-kit.css),
 * colours from theme tokens, so it follows every theme.
 *
 *  - kpis:   a row of stat tiles (icon + label + value + delta)
 *  - chart:  axis lines with a rising silhouette
 *  - funnel: tapering bars with a number on the right
 *  - list:   rows of title + subtitle (optionally with a thumbnail and a status pill)
 *  - lines:  bulleted text lines
 *  - grid:   square cards
 */
withDefaults(defineProps<{
  variant: 'kpis' | 'chart' | 'funnel' | 'list' | 'lines' | 'grid'
  /** Number of tiles / rows / lines / cards. */
  count?: number
  /** list: show a thumbnail on the left and a pill on the right. */
  media?: boolean
}>(), { count: 4, media: false })

// Fixed heights so the chart silhouette does not jump between renders.
const BARS = [46, 58, 52, 64, 60, 82, 72, 68, 76, 88, 80, 92]
const WIDTHS = [86, 72, 80, 64, 76, 70]
</script>

<template>
  <div class="ui-skel" :class="`ui-skel--${variant}`" role="status" aria-busy="true" aria-live="polite">
    <template v-if="variant === 'kpis'">
      <div v-for="index in count" :key="index" class="ui-skel__tile">
        <span class="vg-skeleton ui-skel__icon" />
        <span class="ui-skel__stack">
          <span class="vg-skeleton ui-skel__line" style="width: 55%" />
          <span class="vg-skeleton ui-skel__value" />
          <span class="vg-skeleton ui-skel__line" style="width: 35%" />
        </span>
      </div>
    </template>

    <template v-else-if="variant === 'chart'">
      <div class="ui-skel__axis">
        <span v-for="index in 5" :key="index" />
      </div>
      <div class="ui-skel__bars">
        <span v-for="(height, index) in BARS" :key="index" class="vg-skeleton" :style="{ height: `${height}%` }" />
      </div>
    </template>

    <template v-else-if="variant === 'funnel'">
      <div v-for="index in count" :key="index" class="ui-skel__step" :style="{ '--step': index - 1 }">
        <span class="vg-skeleton ui-skel__shape" />
        <span class="vg-skeleton ui-skel__num" />
      </div>
    </template>

    <template v-else-if="variant === 'list'">
      <div v-for="index in count" :key="index" class="ui-skel__row">
        <span v-if="media" class="vg-skeleton ui-skel__thumb" />
        <span class="ui-skel__stack">
          <span class="vg-skeleton ui-skel__line ui-skel__line--strong" :style="{ width: `${WIDTHS[index % WIDTHS.length]}%` }" />
          <span class="vg-skeleton ui-skel__line" :style="{ width: `${WIDTHS[(index + 2) % WIDTHS.length] - 20}%` }" />
        </span>
        <span v-if="media" class="vg-skeleton ui-skel__pill" />
      </div>
    </template>

    <template v-else-if="variant === 'lines'">
      <div v-for="index in count" :key="index" class="ui-skel__bullet">
        <span class="vg-skeleton ui-skel__dot" />
        <span class="vg-skeleton ui-skel__line" :style="{ width: `${WIDTHS[index % WIDTHS.length]}%` }" />
      </div>
    </template>

    <template v-else>
      <div v-for="index in count" :key="index" class="ui-skel__card">
        <span class="vg-skeleton ui-skel__cover" />
        <span class="vg-skeleton ui-skel__line" style="width: 75%" />
        <span class="vg-skeleton ui-skel__line" style="width: 45%" />
      </div>
    </template>
  </div>
</template>

<style scoped>
/* A touch stronger than the kit default so it reads on the tinted dashboard panels in every theme. */
.ui-skel .vg-skeleton { background: linear-gradient(90deg, color-mix(in srgb, var(--theme-text) 6%, transparent), color-mix(in srgb, var(--theme-text) 14%, transparent), color-mix(in srgb, var(--theme-text) 6%, transparent)); background-size: 200% 100%; }
.ui-skel { display: flex; flex-direction: column; gap: 12px; flex: 1; min-width: 0; min-height: 0; }
.ui-skel__stack { display: flex; flex-direction: column; gap: 8px; flex: 1; min-width: 0; }
.ui-skel__line { display: block; height: 10px; border-radius: 5px; }
.ui-skel__line--strong { height: 13px; }

.ui-skel--kpis { display: grid; grid-template-columns: repeat(var(--skel-cols, 5), minmax(0, 1fr)); gap: 14px; flex: none; }
.ui-skel__tile { display: flex; align-items: flex-start; gap: 14px; height: 108px; padding: 16px; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel); }
.ui-skel__icon { flex-shrink: 0; width: 44px; height: 44px; border-radius: 10px; }
.ui-skel__value { display: block; width: 70%; height: 22px; border-radius: 6px; }

.ui-skel--chart { position: relative; padding: 4px 4px 22px 44px; }
.ui-skel__axis { position: absolute; inset: 4px 4px 22px 44px; display: flex; flex-direction: column; justify-content: space-between; }
.ui-skel__axis span { border-top: 1px dashed color-mix(in srgb, var(--theme-text) 10%, transparent); }
.ui-skel__bars { position: relative; display: flex; align-items: flex-end; gap: 2.4%; flex: 1; height: 100%; padding: 0 2%; }
.ui-skel__bars span { flex: 1; border-radius: 6px 6px 0 0; opacity: .75; }

.ui-skel--funnel { justify-content: space-between; padding: 2px 0 4px; }
.ui-skel__step { display: flex; align-items: center; gap: 12px; }
.ui-skel__shape { display: block; flex: 1; height: 40px; margin: 0 calc(var(--step) * 4%) 0 calc(var(--step) * 4%); border-radius: 4px; clip-path: polygon(0 0, 100% 0, calc(100% - 10px) 100%, 10px 100%); }
.ui-skel__num { display: block; width: 76px; height: 16px; border-radius: 5px; }

.ui-skel__row { display: flex; align-items: center; gap: 14px; min-height: 52px; padding: 6px 10px; border-radius: 10px; background: color-mix(in srgb, var(--theme-text) 3%, transparent); }
.ui-skel__thumb { flex-shrink: 0; width: 44px; height: 44px; border-radius: 8px; }
.ui-skel__pill { flex-shrink: 0; width: 64px; height: 24px; border-radius: 999px; }

.ui-skel__bullet { display: flex; align-items: center; gap: 12px; height: 26px; }
.ui-skel__dot { flex-shrink: 0; width: 8px; height: 8px; border-radius: 50%; }

.ui-skel--grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--skel-card, 180px), 1fr)); gap: 14px; flex: none; }
.ui-skel__card { display: flex; flex-direction: column; gap: 10px; padding: 10px; border: 1px solid var(--theme-border); border-radius: 12px; background: var(--theme-panel); }
.ui-skel__cover { display: block; aspect-ratio: var(--skel-cover, 4 / 3); border-radius: 8px; }
</style>
