<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { askConfirm } from '@/lib/askUser'
import { computed, ref, watch } from 'vue'
import { AlertTriangle, CheckCircle2, CircleAlert, LoaderCircle, Sparkles } from 'lucide-vue-next'
import ProductLine from '@/ui/components/ProductLine.vue'
import StepCard from '@/ui/components/StepCard.vue'
import { HIT_CAPTIONS, HIT_IMAGES_PER_VIDEO, HIT_SHOT_KEYS, HIT_VIDEO_MODEL_ID, type HitCaption, type HitWho } from '../../../../../shared/hitVideo'
import { LIVE_PHOTO_IMAGE_CONFIRM } from '../../../../../shared/livePhotoBatch'
import { resolveShotGroupKind } from '../../../../../shared/livePhotoShots'
import { vNeed } from '@/lib/teamNeed'

/** 爆款拍法：只选商品，不用参考图。每条成片 3 段视频，做完自动剪好放进混剪成片库 */
type FormProduct = { id: string; name: string; type: string; coverImagePath?: string; realSizeMm?: number; realPhotoPaths?: string[] }
const props = defineProps<{ active: boolean; product: FormProduct | null; previewSrc: (path?: string) => string; modelIds: string[]; modelsLoaded: boolean }>()
const emit = defineEmits<{ pickProduct: []; created: [items: unknown[], count: number]; failed: [message: string] }>()

const STORAGE_KEY = 'vg:livePhoto:hitVideo'
function readSaved(): { who?: HitWho; caption?: HitCaption } {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}
  } catch {
    return {}
  }
}
const saved = readSaved()
const who = ref<HitWho>(saved.who === 'male' ? 'male' : 'female')
const caption = ref<HitCaption>(saved.caption && HIT_CAPTIONS.includes(saved.caption) ? saved.caption : 'vi-VN')
const count = ref(1)
const sizeText = ref('')
const busy = ref(false)
watch([who, caption], () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ who: who.value, caption: caption.value }))
  } catch {
    // 存不了就只在这次有效
  }
})
// 量过一次就记在商品上，换商品时带出来
watch(() => props.product?.id, () => { sizeText.value = props.product?.realSizeMm ? String(props.product.realSizeMm) : '' }, { immediate: true })

/** 商品图太小（店铺缩略图常见 300×300）：AI 看不清款式只能猜，提醒补图，不拦 */
const coverSize = ref('')
watch(() => props.product?.coverImagePath, () => { coverSize.value = '' })
function onCoverLoad(event: Event) {
  const img = event.target as HTMLImageElement
  coverSize.value = Math.min(img.naturalWidth, img.naturalHeight) < 500 && !props.product?.realPhotoPaths?.length ? `${img.naturalWidth}×${img.naturalHeight}` : ''
}

const sizeMm = computed(() => (String(sizeText.value).trim() ? Number(sizeText.value) : undefined))
const sizeBad = computed(() => sizeMm.value !== undefined && !(sizeMm.value >= 3 && sizeMm.value <= 110))
const problem = computed(() => {
  if (props.modelsLoaded && !props.modelIds.includes(HIT_VIDEO_MODEL_ID)) return ut('k_hit_no_model')
  if (props.product && resolveShotGroupKind(props.product.type) !== 'ear') return ut('k_hit_only_earring')
  return sizeBad.value ? ut('k_hit_size_bad') : ''
})
const images = computed(() => count.value * HIT_IMAGES_PER_VIDEO)
const videos = computed(() => count.value * HIT_SHOT_KEYS.length)

async function create() {
  if (busy.value || !props.product || problem.value) return
  if (images.value > LIVE_PHOTO_IMAGE_CONFIRM && !(await askConfirm(ut('k_hit_plan', [images.value, videos.value])))) return
  busy.value = true
  try {
    const items = await window.api.livePhoto.createHitVideos({ productId: props.product.id, who: who.value, count: count.value, sizeMm: sizeMm.value, caption: caption.value })
    emit('created', items as unknown[], count.value)
  } catch (error: any) {
    emit('failed', String(error?.message ?? error).replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="hit">
    <StepCard :no="2" :title="ut('k_hit_product')">
      <ProductLine
        testid="hit-product-select"
        :title="product?.name || ut('k_hit_pick_product')"
        :sub="product?.type"
        :image="previewSrc(product?.coverImagePath)"
        :ready="Boolean(product) && !problem"
        :button="product ? ut('k_lay_video_change_product') : ut('k_photo_pick_product')"
        @pick="emit('pickProduct')"
        @loaded="onCoverLoad"
      />
      <p v-if="coverSize" class="hit__problem" data-testid="hit-small-image"><AlertTriangle :size="14" />{{ ut('k_hit_small_image', [coverSize]) }}</p>
      <p v-if="problem" class="hit__problem" data-testid="hit-problem"><AlertTriangle :size="14" />{{ problem }}</p>
    </StepCard>

    <StepCard :no="3" :title="ut('k_7debf9cb0372')">
      <div class="hit__grid">
        <div class="vg-field">
          <span class="vg-field__label">{{ ut('k_hit_count') }}</span>
          <div class="vg-seg" role="group" :aria-label="ut('k_hit_count')">
            <button v-for="n in [1, 2, 3, 5, 10]" :key="n" type="button" class="vg-seg__btn" :class="{ 'is-active': count === n }" :aria-pressed="count === n" :data-testid="`hit-count-${n}`" @click="count = n">{{ n }}</button>
          </div>
          <span class="vg-field__hint">{{ ut('k_hit_count_note') }}</span>
        </div>
        <div class="vg-field">
          <span class="vg-field__label">{{ ut('k_hit_who') }}</span>
          <div class="vg-seg" role="group" :aria-label="ut('k_hit_who')">
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': who === 'female' }" :aria-pressed="who === 'female'" @click="who = 'female'">{{ ut('k_hit_female') }}</button>
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': who === 'male' }" :aria-pressed="who === 'male'" data-testid="hit-who-male" @click="who = 'male'">{{ ut('k_hit_male') }}</button>
          </div>
        </div>
        <div class="vg-field">
          <span class="vg-field__label">{{ ut('k_hit_size') }}</span>
          <div class="hit__size">
            <input v-model="sizeText" class="vg-input" type="number" min="3" max="110" step="1" inputmode="decimal" data-testid="hit-size" :aria-label="ut('k_hit_size')" :placeholder="ut('k_hit_size_auto')" />
            <span>{{ ut('k_hit_mm') }}</span>
          </div>
          <span class="vg-field__hint">{{ ut('k_hit_size_note') }}</span>
        </div>
        <div class="vg-field">
          <span class="vg-field__label">{{ ut('k_hit_caption') }}</span>
          <div class="vg-seg" role="group" :aria-label="ut('k_hit_caption')">
            <button v-for="key in HIT_CAPTIONS" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': caption === key }" :aria-pressed="caption === key" @click="caption = key">{{ ut(`k_hit_caption_${key}`) }}</button>
          </div>
          <span class="vg-field__hint">{{ ut('k_hit_caption_note') }}</span>
        </div>
      </div>
      <p class="hit__safe">{{ ut('k_hit_safe') }}</p>
    </StepCard>

    <Teleport v-if="active" defer to="#lp-hit-bar">
      <span class="lp-bar__product" :class="product && !problem ? 'km-ok' : 'km-lack'"><component :is="product && !problem ? CheckCircle2 : CircleAlert" /><span class="vg-ellipsis">{{ problem || product?.name || ut('k_lay_video_product_lack') }}</span></span>
      <div class="km-actionbar__right">
        <span class="vg-num" data-testid="hit-plan">{{ ut('k_hit_plan', [images, videos]) }}</span>
        <button v-need="['create','spendPoints']" class="vg-btn vg-btn--primary" data-testid="hit-create" type="button" :disabled="busy || !product || Boolean(problem)" @click="create">
          <LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ ut('k_hit_create', [count]) }}
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.hit { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.hit__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
.hit__size { display: flex; align-items: center; gap: 8px; color: var(--km-muted); font-size: 13px; }
.hit__size .vg-input { width: 200px; }
.hit__safe { margin: 0; color: var(--km-muted); font-size: 13px; }
.hit__problem { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--km-warning); font-size: 13px; }
</style>
