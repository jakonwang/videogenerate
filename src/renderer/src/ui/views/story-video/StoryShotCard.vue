<script setup lang="ts">
/** 一个镜头：图、发生什么、台词、重画；拍视频时同一张卡显示拍到哪了 */
import { computed, ref } from 'vue'
import { ImageOff, LoaderCircle, Play, RefreshCw } from 'lucide-vue-next'
import { localMediaUrl } from '@/lib/localMedia'
import { vNeed } from '@/lib/teamNeed'
import { storyTake, type StoryJob, type StoryShot } from '../../../../../shared/storyVideo'
import StoryLineEditor from './StoryLineEditor.vue'
import { productTag, seconds, sv, takeState } from './storyText'
import type { LineDrafts } from './useLineDrafts'

/** draw 正在画；edit 等你看，能改；film 正在拍；view 停下来的，只看 */
const props = defineProps<{ job: StoryJob; shot: StoryShot; index: number; mode: 'draw' | 'edit' | 'film' | 'view'; drafts: LineDrafts; busy: boolean }>()
const emit = defineEmits<{ redraw: []; zoom: [path: string, type: 'image' | 'video'] }>()
const image = computed(() => props.job.images[props.shot.id])
const working = computed(() => Boolean(props.job.working?.includes(props.shot.id)))
const drawing = computed(() => image.value?.status === 'drawing' || (working.value && props.mode !== 'film') || (props.mode === 'draw' && !image.value?.path))
const take = computed(() => storyTake(props.job.takes[props.shot.id]))
/** 拍到一半停下来的，拍过的也标出来 */
const film = computed(() => (props.mode === 'film' || (props.job.resume === 'shooting' && props.job.takes[props.shot.id]?.length) ? takeState(props.job.takes[props.shot.id]) : null))
/** 变成商品的镜头有开始、最后两张：先看最后那张，点小图换过来 */
const first = ref(false)
const pair = computed(() => (image.value?.path && image.value.lastPath ? [image.value.lastPath, image.value.path] as const : null))
const shown = computed(() => (pair.value ? pair.value[first.value ? 1 : 0] : image.value?.path))
const url = (path?: string, width = 360) => { const src = localMediaUrl(path, { width }); return src.startsWith('vg:') ? `${src}&v=${image.value?.tries ?? 0}` : src }
const broken = ref('')
const tag = computed(() => {
  if (film.value) return { text: sv(`take.${film.value.key}`), tone: film.value.tone }
  if (!drawing.value && image.value?.status === 'bad') return { text: sv('board.bad'), tone: 'warning' }
  if (!drawing.value && image.value?.status === 'unsure') return { text: sv('board.unsure'), tone: 'warning' }
  return props.shot.product === 'none' ? null : { text: productTag(props.shot), tone: 'info' }
})
const note = computed(() => (film.value ? (film.value.key === 'again' || film.value.key === 'look' ? props.job.takes[props.shot.id]?.at(-1)?.problem : '') : !drawing.value && image.value && image.value.status !== 'ok' ? image.value.problem : ''))
const zoom = () => { if (take.value?.path) emit('zoom', take.value.path, 'video'); else if (shown.value) emit('zoom', shown.value, 'image') }
</script>

<template>
  <article class="sh" :data-shot-id="shot.id" data-testid="story-shot">
    <div class="sh__pic">
      <button v-if="shown && broken !== shown" type="button" class="sh__img" :title="sv(take ? 'board.playTake' : 'board.zoom')" :aria-label="`${sv(take ? 'board.playTake' : 'board.zoom')} ${index + 1}`" @click="zoom">
        <img :src="url(shown)" alt="" @error="broken = shown" />
        <span v-if="take?.path && film" class="sh__play"><Play :size="16" /></span>
      </button>
      <span v-else-if="!drawing" class="sh__blank"><ImageOff :size="22" />{{ sv('board.noImage') }}</span>
      <button v-if="pair && !drawing" type="button" class="sh__first" :title="sv('board.swap')" :aria-label="sv('board.swap')" @click="first = !first"><img :src="url(pair[first ? 0 : 1], 60)" alt="" /><small>{{ sv(first ? 'board.last' : 'board.first') }}</small></button>
      <span v-if="drawing" class="sh__wait" :class="{ 'is-over': shown }"><LoaderCircle :size="22" class="vg-spin" />{{ sv(shown ? 'board.redrawing' : 'board.drawing') }}</span>
      <span class="sh__no">{{ index + 1 }}</span>
    </div>
    <div class="sh__body">
      <div class="sh__head"><span>{{ seconds(shot.seconds) }}</span><span v-if="tag" class="km-tag" :class="tag.tone"><LoaderCircle v-if="film?.key === 'running'" :size="12" class="vg-spin" />{{ tag.text }}</span></div>
      <p class="sh__scene">{{ shot.scene }}</p>
      <p v-if="note" class="sh__note">{{ note }}</p>
      <StoryLineEditor :job="job" :shot="shot" :drafts="drafts" :readonly="mode !== 'edit' || Boolean(job.working?.length)" />
      <button v-if="mode === 'edit'" v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--sm sh__redraw" data-testid="story-redraw" :disabled="busy || drawing" @click="emit('redraw')"><RefreshCw :size="14" />{{ sv('board.redraw') }}</button>
    </div>
  </article>
</template>

<style scoped>
.sh { display: flex; flex-direction: column; min-width: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.sh__pic { position: relative; flex: none; height: 296px; background: var(--km-raised); }
.sh__img { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: none; cursor: zoom-in; }
.sh__img:focus-visible { outline-offset: -2px; }
.sh__img img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: 50% 40%; }
.sh__play { position: absolute; right: 8px; bottom: 8px; display: grid; place-items: center; width: 30px; height: 30px; border-radius: 50%; background: color-mix(in srgb, var(--km-canvas) 72%, transparent); color: var(--km-text); }
.sh__blank, .sh__wait { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; font-size: 12px; color: var(--km-muted); }
.sh__wait svg { color: var(--km-info); }
.sh__wait.is-over { background: var(--km-overlay); color: var(--km-text); }
html:not([data-app-theme='dark-teal']) .sh__wait.is-over { background: color-mix(in srgb, var(--km-panel) 78%, transparent); }
.sh__no { position: absolute; top: 8px; left: 8px; display: grid; place-items: center; min-width: 22px; height: 22px; padding: 0 6px; border-radius: var(--km-radius-sm); background: var(--km-panel); font-size: 12px; font-weight: 600; color: var(--km-text); }
.sh__first { position: absolute; bottom: 8px; left: 8px; width: 54px; padding: 0; overflow: hidden; border: 1px solid var(--km-control); border-radius: var(--km-radius-md); background: var(--km-panel); color: var(--km-text); cursor: pointer; }
.sh__first img { display: block; width: 100%; height: 72px; object-fit: cover; }
.sh__first small { display: block; font-size: 12px; line-height: 18px; text-align: center; }
.sh__body { display: flex; flex: 1; flex-direction: column; gap: 8px; min-width: 0; padding: 10px 12px 12px; }
.sh__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 22px; font-size: 12px; font-variant-numeric: tabular-nums; color: var(--km-muted); }
.sh__scene { min-height: 40px; margin: 0; font-size: 13px; line-height: 20px; color: var(--km-body); overflow-wrap: anywhere; }
.sh__note { margin: 0; font-size: 12px; line-height: 18px; color: var(--km-warning); overflow-wrap: anywhere; }
.sh__redraw { width: 100%; margin-top: auto; }
</style>
