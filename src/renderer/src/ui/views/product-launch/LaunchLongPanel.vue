<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ExternalLink, FileText, Images, ListChecks, LoaderCircle, Ruler, Sparkles, WandSparkles } from 'lucide-vue-next'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import type { LaunchDetailCopy, LaunchItem, LaunchMarket } from '../../../../../shared/productLaunch'

/** 做好的各国详情长图：按国家切换；能改字重排、换深浅两套样式 */
const props = defineProps<{ item: LaunchItem; markets: LaunchMarket[]; busy: boolean }>()
const emit = defineEmits<{ rerender: [input: { market: LaunchMarket; detail?: LaunchDetailCopy; style?: 'paper' | 'ink' }] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)

const ready = computed(() => props.markets.filter((code) => props.item.longImages?.[code]))
const market = ref<LaunchMarket>(ready.value[0] ?? props.markets[0] ?? 'VN')
const long = computed(() => props.item.longImages?.[market.value])
const detail = computed(() => props.item.copy[market.value]?.detail)
const editing = ref(false)
const style = ref<'paper' | 'ink'>('paper')
const form = ref<LaunchDetailCopy | null>(null)

watch(ready, (list) => {
  if (!list.includes(market.value) && list[0]) market.value = list[0]
})

function edit() {
  if (!detail.value) return
  form.value = JSON.parse(JSON.stringify(detail.value))
  editing.value = true
}
function save() {
  if (!form.value) return
  emit('rerender', { market: market.value, detail: form.value, style: style.value })
  editing.value = false
}
function swapStyle() {
  style.value = style.value === 'paper' ? 'ink' : 'paper'
  emit('rerender', { market: market.value, style: style.value })
}
</script>

<template>
  <div class="llp" data-testid="launch-long">
    <div class="llp__view">
      <a v-if="long" :href="localMediaUrl(long.path)" target="_blank" rel="noreferrer" class="llp__img"><img :src="thumbnailUrl(long.path, 520)" alt="" loading="lazy" /></a>
    </div>
    <div class="llp__side">
      <div class="llp__tabs">
        <button v-for="code in markets" :key="code" type="button" class="llp__tab" :class="{ 'is-on': market === code }" :disabled="!item.longImages?.[code]" @click="market = code">{{ code }} {{ k(`lang.${code}`) }}</button>
      </div>
      <template v-if="!editing">
        <div class="llp__part"><Sparkles :size="14" /><span><b>{{ k('longHero') }}</b>{{ k('longHeroDesc') }}</span></div>
        <div class="llp__part"><ListChecks :size="14" /><span><b>{{ k('longPoints') }}</b>{{ k('longPointsDesc') }}</span></div>
        <div class="llp__part"><Images :size="14" /><span><b>{{ k('longDetails') }}</b>{{ k('longDetailsDesc') }}</span></div>
        <div class="llp__part"><Ruler :size="14" /><span><b>{{ k('longSpecs') }}</b>{{ detail?.specs.length ? detail.specs.map((spec) => `${spec.label} ${spec.value}`).join(' · ') : k('longSpecsNone') }}</span></div>
        <div class="llp__actions">
          <button type="button" class="vg-btn vg-btn--sm" :disabled="busy || !detail" @click="edit"><FileText :size="14" />{{ k('longEdit') }}</button>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="busy" v-need="'productLaunch.rerenderLong'" @click="swapStyle"><LoaderCircle v-if="busy" :size="14" class="vg-spin" /><WandSparkles v-else :size="14" />{{ k('longStyle') }}</button>
          <a v-if="long" class="vg-btn vg-btn--sm" :href="localMediaUrl(long.path)" target="_blank" rel="noreferrer"><ExternalLink :size="14" />{{ k('longOpen') }}</a>
          <small>{{ k('longSlices', { count: long?.slices.length || 0 }) }}</small>
        </div>
      </template>
      <form v-else-if="form" class="llp__form" @submit.prevent="save">
        <label class="vg-field"><span class="vg-field__label">{{ k('longHeadline') }}</span><input v-model="form.headline" class="vg-input vg-input--sm" maxlength="60" /></label>
        <label class="vg-field"><span class="vg-field__label">{{ k('longSubline') }}</span><input v-model="form.subline" class="vg-input vg-input--sm" maxlength="90" /></label>
        <div v-for="(point, index) in form.points" :key="index" class="llp__point">
          <input v-model="point.title" class="vg-input vg-input--sm" maxlength="40" :aria-label="k('longPointTitle', { n: index + 1 })" />
          <input v-model="point.text" class="vg-input vg-input--sm" maxlength="90" :aria-label="k('longPointText', { n: index + 1 })" />
        </div>
        <div v-for="(spec, index) in form.specs" :key="`s${index}`" class="llp__point">
          <input v-model="spec.label" class="vg-input vg-input--sm" maxlength="30" :aria-label="k('longSpecs')" />
          <input v-model="spec.value" class="vg-input vg-input--sm" maxlength="60" :aria-label="k('longSpecs')" />
        </div>
        <label class="vg-field"><span class="vg-field__label">{{ k('longCare') }}</span><input v-model="form.care" class="vg-input vg-input--sm" maxlength="120" /></label>
        <div class="llp__actions">
          <button type="button" class="vg-btn vg-btn--sm" @click="editing = false">{{ k('cancel') }}</button>
          <button type="submit" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="busy || !form.headline.trim()">{{ k('longRedo') }}</button>
        </div>
      </form>
    </div>
  </div>
</template>

<style scoped>
.llp { display: flex; flex-wrap: wrap; gap: 16px; padding-top: 14px; border-top: 1px solid var(--theme-divider); }
.llp__view { flex: 0 0 260px; max-height: 520px; overflow: auto; border: 1px solid var(--theme-border); border-radius: 8px; background: #fff; }
.llp__img { display: block; }
.llp__img img { display: block; width: 100%; height: auto; }
.llp__side { display: flex; flex: 1 1 320px; flex-direction: column; gap: 8px; min-width: 0; }
.llp__tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.llp__tab { height: 30px; padding: 0 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-input); color: var(--theme-text-muted); font: inherit; font-size: 13px; cursor: pointer; }
.llp__tab.is-on { border-color: color-mix(in srgb, var(--theme-accent) 55%, transparent); background: var(--theme-accent-soft); color: var(--theme-control-selected-text); }
.llp__tab:disabled { opacity: .45; cursor: default; }
.llp__part { display: flex; align-items: flex-start; gap: 8px; padding: 9px 12px; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--theme-panel); font-size: 13px; color: var(--theme-text-secondary); }
.llp__part svg { flex-shrink: 0; margin-top: 2px; color: var(--km-brand-text); }
.llp__part b { margin-right: 4px; color: var(--theme-text); }
.llp__actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 4px; }
.llp__actions small { font-size: 12px; color: var(--theme-text-muted); }
.llp__form { display: flex; flex-direction: column; gap: 8px; }
.llp__point { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr); gap: 6px; }
</style>
