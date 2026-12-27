<script setup lang="ts">
import { vNeed } from '@/lib/teamNeed'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, GalleryVertical, LoaderCircle } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { defaultLaunchPick, launchPickPool, type LaunchItem } from '../../../../../shared/productLaunch'

/** 出完商品图停下来等挑：点图按顺序编号 = 拿去做第几条视频；右下角「长图」= 放进详情长图 */
const props = defineProps<{ item: LaunchItem; videoCount: number; withLong: boolean; busy: boolean }>()
const emit = defineEmits<{ pick: [pick: { video?: string[]; long?: string[] }] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.launch.${key}`, params)

const pool = computed(() => launchPickPool(props.item))
const fallback = computed(() => defaultLaunchPick(props.item, props.videoCount))
const video = ref<string[]>([...fallback.value.video])
const long = ref<string[]>([...fallback.value.long])
const hoursLeft = computed(() => Math.max(1, Math.ceil(((props.item.pickUntil || Date.now()) - Date.now()) / 3_600_000)))

function toggleVideo(path: string) {
  video.value = video.value.includes(path) ? video.value.filter((entry) => entry !== path) : [...video.value, path]
}
function toggleLong(path: string) {
  long.value = long.value.includes(path) ? long.value.filter((entry) => entry !== path) : [...long.value, path]
}
</script>

<template>
  <div class="lpk" data-testid="launch-pick">
    <div class="lpk__grid">
      <div v-for="path in pool" :key="path" class="lpk__img" :class="{ 'is-on': video.includes(path), 'is-source': path === item.sourceImagePath }">
        <button type="button" class="lpk__hit" :aria-pressed="video.includes(path)" :aria-label="k('pickVideoAria')" @click="toggleVideo(path)"><img :src="thumbnailUrl(path, 200)" alt="" loading="lazy" /></button>
        <span v-if="video.includes(path)" class="lpk__no">{{ video.indexOf(path) + 1 }}</span>
        <span v-if="path === item.sourceImagePath" class="lpk__src">{{ k('pickSource') }}</span>
        <button v-if="withLong" type="button" class="lpk__long" :class="{ 'is-on': long.includes(path) }" :aria-pressed="long.includes(path)" @click="toggleLong(path)"><GalleryVertical :size="11" />{{ k('pickLongTag') }}</button>
      </div>
    </div>
    <div class="lpk__legend">
      <span><i class="lpk__dot" />{{ k('pickLegend', { need: videoCount, count: video.length }) }}</span>
      <span v-if="withLong"><i class="lpk__dot lpk__dot--violet" />{{ k('pickLegendLong') }}</span>
      <span class="lpk__actions">
        <button type="button" class="vg-btn vg-btn--sm" :disabled="busy" v-need="'productLaunch.pick'" @click="emit('pick', {})">{{ k('pickDefault') }}</button>
        <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="busy || !video.length" data-testid="launch-pick-ok" v-need="'productLaunch.pick'" @click="emit('pick', { video: [...video], long: withLong ? [...long] : undefined })"><LoaderCircle v-if="busy" :size="14" class="vg-spin" /><Check v-else :size="14" />{{ k('pickConfirm') }}</button>
      </span>
    </div>
    <small class="lpk__auto">{{ k('pickAuto', { hours: hoursLeft, count: videoCount }) }}</small>
  </div>
</template>

<style scoped>
.lpk { display: flex; flex-direction: column; gap: 10px; padding: 12px 0 2px; border-top: 1px solid var(--theme-divider); }
.lpk__grid { display: flex; flex-wrap: wrap; gap: 10px; }
.lpk__img { position: relative; width: 104px; height: 104px; border: 2px solid var(--theme-border); border-radius: 8px; overflow: hidden; background: #fff; }
.lpk__img.is-on { border-color: var(--theme-accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-accent) 25%, transparent); }
.lpk__img:not(.is-on) img { opacity: .55; }
.lpk__hit { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
.lpk__hit img { width: 100%; height: 100%; object-fit: cover; }
.lpk__no { position: absolute; top: 6px; left: 6px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--theme-accent); color: var(--theme-on-accent); font-size: 12px; font-weight: 700; pointer-events: none; }
.lpk__src { position: absolute; top: 6px; right: 6px; padding: 1px 6px; border-radius: 6px; background: rgba(0, 0, 0, .55); color: #fff; font-size: 12px; pointer-events: none; }
.lpk__long { position: absolute; left: 6px; bottom: 6px; display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 6px; border: 1px solid rgba(255, 255, 255, .35); border-radius: 6px; background: rgba(0, 0, 0, .45); color: rgba(255, 255, 255, .75); font: inherit; font-size: 12px; cursor: pointer; }
.lpk__long.is-on { border-color: transparent; background: var(--km-ai); color: #fff; }
.lpk__legend { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--theme-text-muted); }
.lpk__legend > span { display: inline-flex; align-items: center; gap: 6px; }
.lpk__dot { width: 8px; height: 8px; border-radius: 50%; background: var(--theme-accent); }
.lpk__dot--violet { background: var(--km-ai); }
.lpk__actions { margin-left: auto; gap: 8px !important; }
.lpk__auto { font-size: 12px; color: var(--theme-text-muted); }
</style>
