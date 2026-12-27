<script setup lang="ts">
/**
 * 「重新生成」：以前固定用任务当初存下的模型重跑；这里可以换视频模型 / 时长 / 清晰度，
 * 默认只重做视频（保留现在的图，不再花一次出图的钱），也可以选图和视频都重做。
 */
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { Film, RefreshCcw, X } from 'lucide-vue-next'
import UiModelSelect, { type UiModelSelectGroup } from '../../components/UiModelSelect.vue'
import type { LivePhotoVideoModelOption } from '../LivePhotoGeneratorView.helpers'
import type { LivePhotoItem } from './types'
import { vNeed } from '@/lib/teamNeed'

export type RegenerateVideoChoice = {
  scope: 'video' | 'all'
  videoModelId: string
  videoDurationSec?: number
  videoResolution?: string
}

const props = defineProps<{
  item: LivePhotoItem
  models: LivePhotoVideoModelOption[]
  groups: UiModelSelectGroup[]
  /** 页面上现在选的模型：任务没记模型（老任务）时用它 */
  fallbackModelId?: string
  busy?: boolean
}>()
const emit = defineEmits<{ close: []; confirm: [choice: RegenerateVideoChoice] }>()

const modelId = ref('')
const duration = ref('')
const resolution = ref('')
const scope = ref<'video' | 'all'>('video')

const model = computed(() => props.models.find((m) => m.id === modelId.value))
/** 任务上次用的模型：新任务记了清单 id；老任务只记了发给平台的模型名，按名字对上 */
const previousModel = computed(() => {
  const byId = props.models.find((m) => m.id === props.item.videoModelId)
  if (byId) return byId
  const sent = String(props.item.videoTaskModel || '').trim()
  return sent ? props.models.find((m) => m.id.endsWith(`:${sent}`)) : undefined
})
const previousLabel = computed(() => previousModel.value?.label || String(props.item.videoTaskModel || '').trim())
const durationItems = computed(() => (model.value?.durations ?? []).map((sec) => ({ value: String(sec), label: ut('k_186d77cad7f8', [sec]) })))
const resolutionItems = computed(() => (model.value?.resolutions ?? []).map((res) => ({ value: res, label: res === 'lite' ? ut('k_68e09f351144') : res })))

function fitToModel(prefDuration?: number, prefResolution?: string) {
  const m = model.value
  if (!m) return
  duration.value = String(prefDuration && m.durations.includes(prefDuration) ? prefDuration : m.defaultDuration)
  resolution.value = prefResolution && m.resolutions.includes(prefResolution) ? prefResolution : m.defaultResolution
}

watch(
  () => props.item.id,
  () => {
    const start = previousModel.value ?? props.models.find((m) => m.id === props.fallbackModelId) ?? props.models[0]
    modelId.value = start?.id ?? ''
    scope.value = 'video'
    fitToModel(props.item.videoDurationSec, props.item.videoResolution)
  },
  { immediate: true },
)

function onModelChange() {
  fitToModel(Number(duration.value) || undefined, resolution.value)
}

function confirm() {
  if (!modelId.value || props.busy) return
  emit('confirm', {
    scope: scope.value,
    videoModelId: modelId.value,
    videoDurationSec: Number(duration.value) || undefined,
    videoResolution: resolution.value || undefined,
  })
}
</script>

<template>
  <div class="vg-scope vg-backdrop rvd" data-testid="live-photo-regenerate-dialog" @click.self="!busy && emit('close')">
    <section class="vg-dialog vg-dialog--sm rvd__panel" role="dialog" aria-modal="true" aria-labelledby="rvd-title">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><RefreshCcw /></span>
          <div>
            <h2 id="rvd-title">{{ ut('k_2e19057052a3') }}</h2>
            <p>{{ previousLabel ? ut('k_f7ce6053a62f', [previousLabel]) : ut('k_3524856519f0') }}</p>
          </div>
        </div>
        <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" :disabled="busy" @click="emit('close')"><X :size="20" /></button>
      </header>
      <div class="vg-dialog__body rvd__body">
        <div class="vg-field">
          <label>{{ ut('k_5c293e15cd0c') }}</label>
          <UiModelSelect v-model="modelId" data-testid="live-photo-regenerate-model" :groups="groups" searchable :placeholder="ut('k_4ce0af19d1d9')" @change="onModelChange" />
          <span v-if="model?.note" class="vg-field__hint">{{ model.note }}</span>
        </div>
        <div v-if="model" class="rvd__row">
          <UiModelSelect v-model="duration" :items="durationItems" :caption="ut('k_29d0552d2e4c')" :disabled="durationItems.length < 2" />
          <UiModelSelect v-model="resolution" :items="resolutionItems" :caption="ut('k_5f6ab300dd48')" :disabled="resolutionItems.length < 2" />
        </div>
        <div class="vg-field">
          <label>{{ ut('k_a9bd806cffa4') }}</label>
          <div class="vg-seg" role="radiogroup">
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': scope === 'video' }" data-testid="live-photo-regenerate-video-only" @click="scope = 'video'"><Film :size="14" />{{ ut('k_70b5406221ff') }}</button>
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': scope === 'all' }" data-testid="live-photo-regenerate-all" @click="scope = 'all'"><RefreshCcw :size="14" />{{ ut('k_0bf346c2edb5') }}</button>
          </div>
          <span class="vg-field__hint">{{ scope === 'video' ? ut('k_8bd40b2be743') : ut('k_6b1bae618066') }}</span>
        </div>
      </div>
      <footer class="vg-dialog__foot">
        <span />
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :disabled="busy" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
          <button v-need="['create','spendPoints']" type="button" class="vg-btn vg-btn--primary" data-testid="live-photo-regenerate-confirm" :disabled="!modelId || busy" @click="confirm">
            <RefreshCcw :size="15" />{{ ut('k_2e19057052a3') }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.rvd { z-index: var(--km-z-modal); }
.rvd__body { display: grid; gap: 16px; overflow: visible; }
.rvd__panel { overflow: visible; }
.rvd__row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
</style>
