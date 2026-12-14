<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { localMediaUrl } from '@/lib/localMedia'

/** 一键上新 · 点图片放大看：←/→ 切换，Esc 或点空白关闭，点图片切原始大小 */
const props = defineProps<{ images: string[]; index: number; title?: string }>()
const emit = defineEmits<{ close: []; 'update:index': [value: number] }>()
const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`listing.${key}`, params)

const zoomed = ref(false)
const dims = ref('')
const path = computed(() => props.images[props.index] || '')
watch(path, () => { zoomed.value = false; dims.value = '' })

function go(offset: number) {
  const length = props.images.length
  if (length < 2) return
  emit('update:index', (props.index + offset + length) % length)
}

function onLoad(event: Event) {
  const img = event.target as HTMLImageElement
  dims.value = `${img.naturalWidth} × ${img.naturalHeight}`
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
  else if (event.key === 'ArrowLeft') go(-1)
  else if (event.key === 'ArrowRight') go(1)
  else return
  event.preventDefault()
  event.stopImmediatePropagation()
}

onMounted(() => window.addEventListener('keydown', onKey, true))
onUnmounted(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <Teleport to="body">
    <div v-if="path" class="liv" role="dialog" aria-modal="true" :aria-label="title || k('viewImage')" data-testid="listing-image-viewer" @click.self="emit('close')">
      <header class="liv__bar">
        <div class="liv__title"><strong>{{ title || k('viewImage') }}</strong><span>{{ index + 1 }} / {{ images.length }}<template v-if="dims"> · {{ dims }}</template></span></div>
        <button type="button" :title="zoomed ? k('fitWindow') : k('actualSize')" @click="zoomed = !zoomed"><ZoomOut v-if="zoomed" :size="17" /><ZoomIn v-else :size="17" /></button>
        <button type="button" :title="k('close')" data-testid="listing-image-viewer-close" @click="emit('close')"><X :size="19" /></button>
      </header>
      <div class="liv__stage" :class="{ 'is-zoomed': zoomed }" @click.self="emit('close')">
        <img :key="path" :src="localMediaUrl(path)" alt="" draggable="false" @load="onLoad" @click="zoomed = !zoomed" />
      </div>
      <button v-if="images.length > 1" type="button" class="liv__nav liv__nav--prev" :aria-label="k('prevImage')" @click="go(-1)"><ChevronLeft :size="26" /></button>
      <button v-if="images.length > 1" type="button" class="liv__nav liv__nav--next" :aria-label="k('nextImage')" @click="go(1)"><ChevronRight :size="26" /></button>
    </div>
  </Teleport>
</template>

<style scoped>
.liv { position: fixed; inset: 0; z-index: 2400; display: grid; grid-template-rows: auto minmax(0, 1fr); background: color-mix(in srgb, #05080c 92%, transparent); backdrop-filter: blur(6px); color: #e8eef2; }
.liv__bar { display: flex; align-items: center; gap: 4px; padding: 12px 16px 12px 22px; background: linear-gradient(to bottom, rgba(0, 0, 0, .55), transparent); }
.liv__title { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.liv__title strong { font-size: 14px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.liv__title span { font-size: 12px; color: rgba(232, 238, 242, .62); font-variant-numeric: tabular-nums; }
.liv__bar button, .liv__nav { display: inline-flex; align-items: center; justify-content: center; border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; }
.liv__bar button { width: 34px; height: 34px; }
.liv__bar button:hover, .liv__nav:hover { background: rgba(255, 255, 255, .1); }
.liv__stage { display: flex; align-items: center; justify-content: center; min-height: 0; padding: 8px 72px 32px; overflow: hidden; }
.liv__stage img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 6px; cursor: zoom-in; box-shadow: 0 18px 60px rgba(0, 0, 0, .5); }
.liv__stage.is-zoomed { overflow: auto; align-items: flex-start; justify-content: flex-start; }
.liv__stage.is-zoomed img { max-width: none; max-height: none; margin: auto; cursor: zoom-out; }
.liv__nav { position: absolute; top: 50%; width: 46px; height: 46px; margin-top: -23px; border-radius: 50%; background: rgba(0, 0, 0, .35); }
.liv__nav--prev { left: 14px; }
.liv__nav--next { right: 14px; }
</style>
