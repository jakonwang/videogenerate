<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { askConfirm } from '@/lib/askUser'
import { Check, Images, Maximize, ImagePlus, X, ZoomIn } from 'lucide-vue-next'

/**
 * 「挑图」：贴真实商品融合一次出几张图（主进程 integratePlacedProduct），用户挑一张再做视频。
 * 看图模型分不清这几张的好坏（2026-11-28 实测和人的判断只对上 1/12），所以交给人挑。
 * 默认放大看商品附近：商品在整张图里往往只有几十个像素。
 */
type Region = { x: number; y: number; width: number; height: number }
type Candidate = { index: number; path: string; /** 和真实照片 / 商品图比款式的结果，只提醒不拦 */ check?: { same: boolean; reason: string }; /** 爆款拍法：每张图里耳环的位置都不一样 */ region?: Region }
type StillData = {
  referenceImagePath: string
  region: { x: number; y: number; width: number; height: number } | null
  candidates: Candidate[]
  pickedIndex: number | null
  /** 只有图生视频会给：false = 这个款没传真实照片 */
  hasRealPhoto?: boolean
  /** 爆款拍法：没有参考图，左边放的是商品图；检查的是款式和大小 */
  hit?: boolean
}

/** 不传就是图生视频的任务；tk创意室 / Muse创意室传自己的接口 */
export type StillPickSource = {
  load: () => Promise<StillData>
  pick: (index: number) => Promise<unknown>
  regenerate: () => Promise<unknown>
}

const props = defineProps<{ itemId: string; title?: string; previewSrc: (path?: string) => string; source?: StillPickSource }>()
const api = () => props.source ?? {
  load: () => (window as any).api.livePhoto.getStillCandidates({ id: props.itemId }) as Promise<StillData>,
  pick: (index: number) => (window as any).api.livePhoto.pickStill({ id: props.itemId, index }),
  regenerate: () => (window as any).api.livePhoto.regenerateStills({ id: props.itemId }),
}
const emit = defineEmits<{ close: []; picked: [item: unknown]; regenerated: [item: unknown] }>()

const data = ref<StillData | null>(null)
const loadError = ref('')
const busy = ref(false)
const selected = ref<number | null>(null)
const zoomed = ref(true)
/** 参考图的宽高（按它算放大范围；融合图和它同比例） */
const natural = ref<{ w: number; h: number } | null>(null)

async function load() {
  data.value = null
  loadError.value = ''
  try {
    const result = await api().load()
    if (!result?.candidates?.length) {
      loadError.value = ut('k_still_gone')
      data.value = result
      return
    }
    data.value = result
    // 只有一张时直接选中，点一下就能做视频
    selected.value = result.pickedIndex ?? (result.candidates.length === 1 ? result.candidates[0].index : null)
  } catch (error: any) {
    loadError.value = error?.message ?? String(error)
  }
}
watch(() => props.itemId, () => void load(), { immediate: true })

function onReferenceLoad(event: Event) {
  const img = event.target as HTMLImageElement
  if (img.naturalWidth && img.naturalHeight) natural.value = { w: img.naturalWidth, h: img.naturalHeight }
}

/** 每格的显示方式：放大时只显示商品附近的一块正方形；看全图时整张缩进去 */
const WHOLE = { position: 'absolute', inset: '0', width: '100%', height: '100%', objectFit: 'contain' } as Record<string, string>
const imageStyle = computed(() => styleFor(natural.value, data.value?.region))
/** 爆款拍法的图都是 9:16 */
const candidateStyle = (candidate: Candidate) => (data.value?.hit ? styleFor({ w: 9, h: 16 }, candidate.region) : imageStyle.value)
function styleFor(n: { w: number; h: number } | null, r?: Region | null) {
  if (!zoomed.value || !n || !r) return WHOLE
  const short = Math.min(n.w, n.h)
  const side = Math.min(short, Math.max(Math.max(r.width * n.w, r.height * n.h) * 3, short * 0.3))
  const vx = Math.min(n.w - side, Math.max(0, (r.x + r.width / 2) * n.w - side / 2))
  const vy = Math.min(n.h - side, Math.max(0, (r.y + r.height / 2) * n.h - side / 2))
  return {
    position: 'absolute',
    maxWidth: 'none',
    width: `${(n.w / side) * 100}%`,
    height: `${(n.h / side) * 100}%`,
    left: `${(-vx / side) * 100}%`,
    top: `${(-vy / side) * 100}%`,
    objectFit: 'fill',
  } as Record<string, string>
}

const checked = computed(() => Boolean(data.value?.candidates.some((c) => c.check)))

async function confirm() {
  if (selected.value === null || busy.value) return
  const check = data.value?.candidates.find((c) => c.index === selected.value)?.check
  if (check && !check.same && !(await askConfirm(ut('k_still_check_text', [check.reason]), { title: data.value?.hit ? ut('k_hit_check_title') : ut('k_still_check_title'), ok: ut('k_still_check_ok') }))) return
  busy.value = true
  try {
    const item = await api().pick(selected.value)
    emit('picked', item)
  } catch (error: any) {
    loadError.value = error?.message ?? String(error)
  } finally {
    busy.value = false
  }
}

async function regenerate() {
  if (busy.value) return
  busy.value = true
  try {
    const item = await api().regenerate()
    emit('regenerated', item)
  } catch (error: any) {
    loadError.value = error?.message ?? String(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="vg-scope vg-backdrop spd" data-testid="live-photo-still-pick-dialog" @click.self="!busy && emit('close')">
    <section class="vg-dialog vg-dialog--xl spd__panel" role="dialog" aria-modal="true" aria-labelledby="spd-title">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Images /></span>
          <div>
            <h2 id="spd-title">{{ ut('k_89f62f0f28e5') }}</h2>
            <p>{{ title || ut('k_a4ad0213cb27') }}</p>
          </div>
        </div>
        <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" :disabled="busy" @click="emit('close')"><X :size="20" /></button>
      </header>

      <div class="spd__bar">
        <p class="spd__tip"><Images :size="14" />{{ data?.candidates.length === 1 ? ut('k_still_single_tip') : ut('k_a644d22c042d') }}</p>
        <div class="vg-seg vg-seg--sm" role="group" :aria-label="ut('k_c209d0fdf4d9')">
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': zoomed }" @click="zoomed = true"><ZoomIn :size="13" />{{ ut('k_880e28f9e3a9') }}</button>
          <button type="button" class="vg-seg__btn" :class="{ 'is-active': !zoomed }" @click="zoomed = false"><Maximize :size="13" />{{ ut('k_6920d9f80750') }}</button>
        </div>
      </div>

      <div class="vg-dialog__body">

      <p v-if="checked && data?.hasRealPhoto === false" class="spd__note" data-testid="still-no-real-photo">{{ ut('k_still_no_real') }}</p>
      <p v-if="loadError" class="spd__error">{{ loadError }}</p>
      <div v-if="!data && !loadError" class="spd__loading">{{ ut('k_fcabadb2a772') }}</div>

      <div v-if="data" class="spd__grid">
        <figure class="spd__cell spd__cell--ref">
          <div class="spd__frame">
            <img :src="previewSrc(data.referenceImagePath)" :style="imageStyle" alt="" draggable="false" @load="onReferenceLoad" />
          </div>
          <figcaption>{{ data.hit ? ut('k_hit_product_image') : ut('k_cd0f3ad8ddd8') }}</figcaption>
        </figure>
        <button
          v-for="(candidate, order) in data.candidates"
          :key="candidate.index"
          type="button"
          class="spd__cell spd__pick"
          :class="{ 'is-on': selected === candidate.index }"
          :data-testid="`live-photo-still-candidate-${order + 1}`"
          :disabled="busy"
          @click="selected = candidate.index"
          @dblclick="selected = candidate.index; confirm()"
        >
          <div class="spd__frame">
            <img :src="previewSrc(candidate.path)" :style="candidateStyle(candidate)" alt="" draggable="false" />
            <span v-if="selected === candidate.index" class="spd__check"><Check :size="14" /></span>
          </div>
          <span class="spd__label">{{ ut('k_35ba01c9083e', [order + 1]) }}</span>
          <span v-if="candidate.check && !candidate.check.same" class="spd__warn" data-testid="still-check-warn"><span class="km-tag warning">{{ data.hit ? ut('k_hit_check_tag') : ut('k_still_check_tag') }}</span>{{ candidate.check.reason }}</span>
        </button>
      </div>
      </div>

      <footer class="vg-dialog__foot">
        <button class="vg-btn vg-btn--ghost" type="button" :disabled="busy" data-testid="live-photo-still-regenerate" @click="regenerate"><ImagePlus :size="14" />{{ ut('k_still_one_more') }}</button>
        <div class="vg-dialog__foot-actions">
          <button class="vg-btn" type="button" :disabled="busy" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
          <button class="vg-btn vg-btn--primary" type="button" data-testid="live-photo-still-confirm" :disabled="busy || selected === null" @click="confirm">
            {{ busy ? ut('k_17e519c5a6bd') : ut('k_413064fa4ad2') }}
          </button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.spd__panel { height: min(860px, calc(100vh - 40px)); }
.spd__panel > .vg-dialog__body { flex: 1; min-height: 0; }
.spd__bar { flex: none; padding: 12px 24px; border-bottom: 1px solid var(--theme-divider); display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.spd__tip { display: flex; gap: 6px; align-items: center; margin: 0; font-size: 13px; color: var(--theme-text-secondary); }
.spd__tip svg { flex-shrink: 0; color: var(--km-brand-text); }
.spd__error { margin: 0; padding: 10px 12px; border-radius: 8px; background: color-mix(in srgb, var(--vg-amber) 12%, transparent); color: var(--vg-amber); font-size: 13px; }
.spd__note { margin: 0 0 12px; font-size: 13px; color: var(--km-text-secondary); }
.spd__warn { display: grid; gap: 4px; justify-items: center; font-size: 12px; color: var(--km-text-secondary); text-align: center; }
.spd__loading { padding: 40px; text-align: center; color: var(--theme-text-muted); font-size: 13px; }
.spd__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.spd__cell { display: grid; align-content: start; gap: 6px; margin: 0; min-width: 0; }
.spd__frame { position: relative; overflow: hidden; aspect-ratio: 1 / 1; border-radius: 8px; background: var(--theme-panel-soft); }
.spd__frame img { pointer-events: none; user-select: none; }
.spd__cell figcaption, .spd__label { font-size: 12px; color: var(--theme-text-muted); text-align: center; }
.spd__cell--ref .spd__frame { opacity: 0.92; }
.spd__pick { padding: 0; border: 0; background: transparent; cursor: pointer; font: inherit; }
.spd__pick .spd__frame { outline: 2px solid transparent; outline-offset: 2px; transition: outline-color 0.15s; }
.spd__pick:hover .spd__frame { outline-color: color-mix(in srgb, var(--vg-accent) 45%, transparent); }
.spd__pick.is-on .spd__frame { outline-color: var(--vg-accent); }
.spd__pick.is-on .spd__label { color: var(--km-brand-text); font-weight: 600; }
.spd__check { position: absolute; top: 8px; right: 8px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--vg-accent); color: var(--theme-panel); }

</style>
