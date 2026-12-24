<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref } from 'vue'
import { AlertTriangle, ChevronDown, Clapperboard, Film, LoaderCircle, RefreshCw, X } from 'lucide-vue-next'

/** 同款模板 returned by window.api.styleReference.analyze. */
export type StyleReference = {
  id: string
  videoPath: string
  videoName: string
  durationSec: number
  aspectRatio: '9:16' | '16:9'
  shotCount: number
  firstFramePath: string
  lastFramePath: string
  camera: string
  action: string
  lighting: string
  background: string
  style: string
  motionPrompt: string
  analysisOk: boolean
  warning?: string
}

const props = defineProps<{
  modelValue: StyleReference | null
  /** Whether the closing frame is used (tk创意室 首尾帧 mode). */
  usesLastFrame?: boolean
  /** 放在「参考图」卡片里：平时只有一行，选了参考视频才展开 */
  bare?: boolean
}>()

const emit = defineEmits<{ 'update:modelValue': [value: StyleReference | null] }>()

const analyzing = ref(false)
const errorText = ref('')
const detailsOpen = ref(false)

function previewSrc(path?: string) {
  const value = String(path || '').trim()
  return value ? `vg://file?path=${encodeURIComponent(value)}` : ''
}

/** Plain-Chinese name for the camera move, so the card reads without English. */
const cameraLabel = computed(() => {
  const value = String(props.modelValue?.camera || '').toLowerCase()
  const moves: Array<[RegExp, string]> = [
    [/orbit|arc|circl/, '环绕'],
    [/push|dolly in|zoom in|move in|approach|closer|grows larger/, '推近'],
    [/pull|dolly out|zoom out|retreat|move back/, '拉远'],
    [/pan/, '横移'],
    [/tilt/, '上下摇'],
    [/track|follow/, '跟拍'],
    [/handheld/, '手持'],
    [/static|locked|fixed|still/, '固定机位'],
  ]
  const found = moves.filter(([pattern]) => pattern.test(value)).map(([, label]) => label)
  return found.length ? Array.from(new Set(found)).slice(0, 2).join(' + ') : ut('k_849beaa99484')
})

const details = computed(() => {
  const value = props.modelValue
  if (!value) return []
  return [
    ['运镜', value.camera],
    ['动作', value.action],
    ['光线', value.lighting],
    ['背景', value.background],
    ['风格', value.style],
  ].filter(([, text]) => String(text || '').trim())
})

async function pickVideo() {
  if (analyzing.value) return
  const paths = await window.api.pickFiles({
    title: ut('k_4cd75c868c2e'),
    filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'm4v', 'webm'] }],
    multiple: false,
  })
  const videoPath = Array.isArray(paths) ? String(paths[0] || '') : ''
  if (!videoPath) return
  analyzing.value = true
  errorText.value = ''
  try {
    emit('update:modelValue', await window.api.styleReference.analyze({ videoPath }))
  } catch (error: any) {
    errorText.value = error?.message || String(error)
  } finally {
    analyzing.value = false
  }
}
</script>

<template>
  <article :class="bare ? 'sr-bare' : ['ts-card', 'ts-block', 'sr-card', { 'is-on': modelValue }]">
    <div v-if="bare && !modelValue" class="sr-line">
      <Film :size="16" />
      <span class="sr-line__text">{{ ut('k_f3ec0310a29e') }}<small>{{ analyzing ? ut('k_6229634d1827') : ut('k_lay_video_style_tip') }}</small></span>
      <button class="vg-btn vg-btn--sm" type="button" :disabled="analyzing" :title="ut('k_893d5ced382d')" @click="pickVideo"><LoaderCircle v-if="analyzing" :size="13" class="vg-spin" />{{ ut('k_lay_video_upload_video') }}</button>
    </div>
    <header v-else :class="bare ? 'sr-bare__head' : 'ts-block__head'">
      <div :class="bare ? 'sr-bare__title' : 'ts-block__title'">
        <h2>{{ ut('k_f3ec0310a29e') }}<em class="sr-optional">{{ ut('k_53e32830a538') }}</em></h2>
        <p>{{ ut('k_4bbb16fc9869') }}</p>
      </div>
      <div v-if="modelValue" class="ts-block__tools">
        <button class="vg-btn vg-btn--sm" type="button" :disabled="analyzing" @click="pickVideo"><RefreshCw :size="13" />{{ ut('k_b1a3fede2cfc') }}</button>
        <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" :disabled="analyzing" @click="emit('update:modelValue', null)"><X :size="13" />{{ ut('k_2b85c8630e35') }}</button>
      </div>
    </header>

    <div v-if="analyzing && !(bare && !modelValue)" class="sr-busy">
      <LoaderCircle :size="18" class="vg-spin" />
      <span>{{ ut('k_6229634d1827') }}</span>
    </div>

    <div v-else-if="modelValue" class="sr-body">
      <div class="sr-frames">
        <figure>
          <img :src="previewSrc(modelValue.firstFramePath)" :alt="ut('k_ee70a6f85c62')" />
          <figcaption>{{ ut('k_25829b81c44f') }}</figcaption>
        </figure>
        <figure v-if="usesLastFrame">
          <img :src="previewSrc(modelValue.lastFramePath)" :alt="ut('k_4d65f75970a0')" />
          <figcaption>{{ ut('k_a02557105948') }}</figcaption>
        </figure>
      </div>
      <div class="sr-facts">
        <strong :title="modelValue.videoName">{{ modelValue.videoName }}</strong>
        <dl>
          <div><dt>{{ ut('k_3be5bb46d065') }}</dt><dd>{{ cameraLabel }}</dd></div>
          <div><dt>{{ ut('k_29d0552d2e4c') }}</dt><dd>{{ ut('k_186d77cad7f8', [modelValue.durationSec.toFixed(1)]) }}</dd></div>
        </dl>
        <p class="sr-how">
          {{ usesLastFrame
            ? ut('k_5e4fb0cefb02')
            : ut('k_143e2af61176') }}
        </p>
        <p v-if="modelValue.warning" class="sr-warn"><AlertTriangle :size="13" />{{ modelValue.warning }}</p>
        <button v-if="details.length" type="button" class="sr-toggle" @click="detailsOpen = !detailsOpen">
          {{ ut('k_15f2ab1a9bf7') }}<ChevronDown :size="13" :class="{ 'is-open': detailsOpen }" />
        </button>
        <dl v-if="detailsOpen" class="sr-details">
          <div v-for="[label, text] in details" :key="label"><dt>{{ label }}</dt><dd>{{ text }}</dd></div>
        </dl>
      </div>
    </div>

    <button v-else-if="!bare" class="ts-dropzone sr-drop" type="button" @click="pickVideo">
      <span class="ts-dropzone__icon"><Clapperboard :size="22" /></span>
      <span class="ts-dropzone__copy">
        <strong>{{ ut('k_f743536d6df3') }}</strong>
        <small>{{ ut('k_893d5ced382d') }}</small>
      </span>
    </button>

    <p v-if="errorText" class="sr-warn sr-error"><AlertTriangle :size="13" />{{ errorText }}</p>
  </article>
</template>

<style scoped>
.sr-card.is-on { border-color: var(--vg-accent-line, var(--theme-accent)); }
.sr-bare { display: grid; gap: 10px; }
.sr-line { display: flex; align-items: center; gap: 10px; min-height: 32px; color: var(--km-text); font-size: 13px; }
.sr-line > svg { flex-shrink: 0; color: var(--km-muted); }
.sr-line__text { flex: 1; min-width: 0; }
.sr-line__text small { margin-left: 8px; color: var(--km-muted); font-size: 13px; }
.sr-bare__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.sr-bare__head .ts-block__tools { display: flex; gap: 6px; }
.sr-bare__title h2 { margin: 0; font-size: 13px; font-weight: 600; color: var(--theme-text); }
.sr-bare__title p { margin: 4px 0 0; color: var(--theme-text-muted); font-size: 12px; }
.sr-optional { font-style: normal; margin-left: 8px; padding: 1px 7px; border-radius: 999px; background: var(--theme-panel-soft); color: var(--theme-text-muted); font-size: 12px; font-weight: 500; }
.sr-drop { min-height: 96px; }
.sr-busy { display: flex; align-items: center; gap: 10px; min-height: 96px; padding: 0 18px; border-radius: 12px; background: var(--vg-accent-soft, var(--theme-accent-soft)); color: var(--theme-text); font-size: 13px; }
.sr-body { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 16px; align-items: start; }
.sr-frames { display: flex; gap: 8px; }
.sr-frames figure { margin: 0; display: grid; gap: 4px; }
.sr-frames img { width: 92px; aspect-ratio: 9 / 16; object-fit: cover; border-radius: 8px; border: 1px solid var(--theme-border); background: var(--theme-panel-soft); }
.sr-frames figcaption { text-align: center; color: var(--theme-text-muted); font-size: 12px; }
.sr-facts { min-width: 0; display: grid; gap: 8px; }
.sr-facts > strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--theme-text); }
.sr-facts dl { margin: 0; display: flex; flex-wrap: wrap; gap: 6px 18px; }
.sr-facts dl div { display: flex; gap: 6px; font-size: 12px; }
.sr-facts dt { color: var(--theme-text-muted); }
.sr-facts dd { margin: 0; color: var(--theme-text); font-weight: 600; }
.sr-how { margin: 0; color: var(--theme-text-secondary, var(--theme-text-muted)); font-size: 12px; line-height: 1.5; }
.sr-warn { margin: 0; display: flex; align-items: flex-start; gap: 6px; color: var(--color-warning, #b7791f); font-size: 12px; line-height: 1.5; }
.sr-warn svg { flex-shrink: 0; margin-top: 2px; }
.sr-error { margin-top: 10px; color: var(--color-danger, #c53030); }
.sr-toggle { justify-self: start; display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: var(--vg-accent, var(--theme-accent)); font-size: 12px; cursor: pointer; }
.sr-toggle svg { transition: transform .15s; }
.sr-toggle svg.is-open { transform: rotate(180deg); }
.sr-facts .sr-details { display: grid; gap: 6px; padding: 10px 12px; border-radius: 8px; background: var(--theme-panel-soft); }
.sr-details div { display: grid !important; grid-template-columns: 36px minmax(0, 1fr); }
.sr-details dd { font-weight: 400 !important; color: var(--theme-text-secondary, var(--theme-text)) !important; line-height: 1.5; }
@media (max-width: 640px) { .sr-body { grid-template-columns: 1fr; } }
</style>
