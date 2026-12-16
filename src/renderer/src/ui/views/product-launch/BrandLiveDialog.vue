<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowRight, Store, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import type { BrandItemView } from '../../../../../shared/brandTemplates'

/** 换到店铺前的最后确认：原图和新图放一起看；第一次用建议先换 1 个 */
const props = defineProps<{ items: BrandItemView[]; tried: boolean }>()
const emit = defineEmits<{ close: []; confirm: [input: { ids: string[]; keepOld: boolean }] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.brand.live.${key}`, params)

const keepOld = ref(true)
const dialog = ref<HTMLElement | null>(null)
const tryFirst = computed(() => !props.tried && props.items.length > 1)
const warned = computed(() => props.items.filter((item) => Object.values(item.shots).some((shot) => shot.check === 'warn')).length)
const spare = (item: BrandItemView) => item.outputs.filter((output) => output.key.startsWith('cover:')).slice(1)
const mainOf = (item: BrandItemView) => item.outputs.filter((output) => output.kind === 'main' && !spare(item).includes(output))
const detailOf = (item: BrandItemView) => item.outputs.filter((output) => output.kind === 'detail')
const go = (items: BrandItemView[]) => emit('confirm', { ids: items.map((item) => item.id), keepOld: keepOld.value })
onMounted(() => dialog.value?.focus())
</script>

<template>
  <div class="vg-scope vg-backdrop" @click.self="emit('close')" @keydown.esc="emit('close')">
    <section ref="dialog" class="vg-dialog vg-dialog--wide bld" role="dialog" aria-modal="true" aria-labelledby="brand-live-title" tabindex="-1" data-testid="brand-live-dialog">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title"><span class="vg-dialog__title-icon"><Store :size="26" /></span><div><h2 id="brand-live-title">{{ k('title', { count: items.length }) }}</h2><p>{{ k('hint') }}</p></div></div>
        <button type="button" class="vg-icon-btn" :aria-label="t('listing.brand.close')" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body">
        <div v-if="warned" class="vg-notice vg-notice--warning"><AlertTriangle :size="14" /><span>{{ k('warned', { count: warned }) }}</span></div>
        <ul class="bld__list">
          <li v-for="item in items" :key="item.id">
            <p><b>{{ item.name }}</b><small>{{ item.live?.shopName }}</small></p>
            <div class="bld__row">
              <span class="bld__set"><small>{{ k('before') }}</small><span><img v-for="path in item.sourceImages.slice(0, 3)" :key="path" :src="thumbnailUrl(path, 120)" alt="" /></span></span>
              <ArrowRight :size="16" />
              <span class="bld__set"><small>{{ k('after', { main: mainOf(item).length, detail: detailOf(item).length }) }}</small><span><img v-for="output in mainOf(item)" :key="output.key" :src="thumbnailUrl(output.path, 120)" alt="" /><img v-for="output in detailOf(item)" :key="output.key" class="is-long" :src="thumbnailUrl(output.path, 120)" alt="" /></span></span>
            </div>
          </li>
        </ul>
        <div class="bld__keep">
          <button type="button" class="vg-switch" :class="{ 'is-on': keepOld }" role="switch" :aria-checked="keepOld" :aria-label="k('keepOld')" @click="keepOld = !keepOld"><span class="vg-switch__track"></span></button>
          <span><b>{{ k('keepOld') }}</b><small>{{ k(keepOld ? 'keepOldOn' : 'keepOldOff') }}</small></span>
        </div>
      </div>
      <footer class="vg-dialog__foot">
        <small class="bld__note">{{ k('review') }}</small>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ t('listing.brand.cancel') }}</button>
          <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !tryFirst }" data-testid="brand-live-all" @click="go(items)">{{ items.length > 1 ? k('all', { count: items.length }) : k('one') }}</button>
          <button v-if="tryFirst" type="button" class="vg-btn vg-btn--primary" data-testid="brand-live-first" @click="go(items.slice(0, 1))">{{ k('first') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.bld { outline: none; }
.bld__list { display: flex; flex-direction: column; gap: 12px; max-height: 46vh; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
.bld__list li { padding: 12px 14px; border: 1px solid var(--theme-border); border-radius: 10px; background: var(--theme-panel-soft); }
.bld__list p { display: flex; align-items: baseline; gap: 10px; margin: 0 0 8px; font-size: 13px; color: var(--theme-text); }
.bld__list p b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bld__list p small { flex-shrink: 0; color: var(--theme-text-muted); }
.bld__row { display: flex; align-items: center; gap: 14px; color: var(--theme-text-muted); }
.bld__row > svg { flex-shrink: 0; }
.bld__set { display: flex; flex-direction: column; gap: 5px; min-width: 0; font-size: 12px; }
.bld__set > span { display: flex; gap: 6px; overflow-x: auto; }
.bld__set img { width: 60px; height: 60px; flex-shrink: 0; border-radius: 6px; object-fit: cover; background: #fff; }
.bld__set img.is-long { width: 36px; }
.bld__keep { display: flex; align-items: center; gap: 12px; }
.bld__keep span { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: var(--theme-text); }
.bld__keep small, .bld__note { font-size: 12px; line-height: 1.5; color: var(--theme-text-muted); }
</style>
