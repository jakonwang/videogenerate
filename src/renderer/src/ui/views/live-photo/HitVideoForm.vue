<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { askConfirm } from '@/lib/askUser'
import { computed, ref, watch } from 'vue'
import { AlertTriangle, ChevronDown, LoaderCircle, Package, ShieldCheck, Sparkles } from 'lucide-vue-next'
import { HIT_CAPTIONS, HIT_IMAGES_PER_VIDEO, HIT_SHOT_KEYS, HIT_VIDEO_MODEL_ID, type HitCaption, type HitWho } from '../../../../../shared/hitVideo'
import { LIVE_PHOTO_IMAGE_CONFIRM } from '../../../../../shared/livePhotoBatch'
import { resolveShotGroupKind } from '../../../../../shared/livePhotoShots'

/** 爆款拍法：只选商品，不用参考图。每条成片 3 段视频，做完自动剪好放进混剪成片库 */
type FormProduct = { id: string; name: string; type: string; coverImagePath?: string; realSizeMm?: number; realPhotoPaths?: string[] }
const props = defineProps<{ product: FormProduct | null; previewSrc: (path?: string) => string; modelIds: string[]; modelsLoaded: boolean }>()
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
  <div class="lp-field">
    <div class="lp-field__label"><span>{{ ut('k_hit_product') }}</span></div>
    <button class="lp-product__pick" data-testid="hit-product-select" type="button" @click="emit('pickProduct')">
      <span class="lp-product__thumb"><img v-if="product?.coverImagePath" :src="previewSrc(product.coverImagePath)" alt="" @load="onCoverLoad" /><Package v-else :size="16" /></span>
      <span class="lp-product__name"><strong>{{ product?.name || ut('k_hit_pick_product') }}</strong></span>
      <ChevronDown :size="15" class="lp-product__chev" />
    </button>
    <p v-if="coverSize" class="lp-hit-problem" data-testid="hit-small-image"><AlertTriangle :size="14" />{{ ut('k_hit_small_image', [coverSize]) }}</p>
  </div>

  <div class="lp-field">
    <div class="lp-field__label"><span>{{ ut('k_hit_who') }}</span></div>
    <div class="lp-seg" role="group" :aria-label="ut('k_hit_who')">
      <button type="button" :class="{ 'is-on': who === 'female' }" @click="who = 'female'">{{ ut('k_hit_female') }}</button>
      <button type="button" :class="{ 'is-on': who === 'male' }" data-testid="hit-who-male" @click="who = 'male'">{{ ut('k_hit_male') }}</button>
    </div>
  </div>

  <div class="lp-field">
    <div class="lp-field__label"><span>{{ ut('k_hit_size') }}</span><small>{{ ut('k_hit_size_note') }}</small></div>
    <div class="lp-row lp-hit-size">
      <input v-model="sizeText" class="vg-input" type="number" min="3" max="110" step="1" inputmode="decimal" data-testid="hit-size" :aria-label="ut('k_hit_size')" :placeholder="ut('k_hit_size_auto')" />
      <span>{{ ut('k_hit_mm') }}</span>
    </div>
  </div>

  <div class="lp-field">
    <div class="lp-field__label"><span>{{ ut('k_hit_caption') }}</span><small>{{ ut('k_hit_caption_note') }}</small></div>
    <div class="lp-seg" role="group" :aria-label="ut('k_hit_caption')">
      <button v-for="key in HIT_CAPTIONS" :key="key" type="button" :class="{ 'is-on': caption === key }" @click="caption = key">{{ ut(`k_hit_caption_${key}`) }}</button>
    </div>
  </div>

  <div class="lp-field">
    <div class="lp-field__label"><span>{{ ut('k_hit_count') }}</span><small>{{ ut('k_hit_count_note') }}</small></div>
    <div class="lp-seg" role="group" :aria-label="ut('k_hit_count')">
      <button v-for="n in [1, 2, 3, 5, 10]" :key="n" type="button" :class="{ 'is-on': count === n }" :data-testid="`hit-count-${n}`" @click="count = n">{{ n }}</button>
    </div>
  </div>

  <p v-if="problem" class="lp-hit-problem" data-testid="hit-problem"><AlertTriangle :size="14" />{{ problem }}</p>

  <footer class="lp-card__foot">
    <span class="lp-safe"><ShieldCheck :size="14" />{{ ut('k_hit_safe') }}</span>
    <span class="lp-plan" data-testid="hit-plan">{{ ut('k_hit_plan', [images, videos]) }}</span>
    <button class="vg-btn vg-btn--primary vg-btn--lg" data-testid="hit-create" type="button" :disabled="busy || !product || Boolean(problem)" @click="create">
      <LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />{{ ut('k_hit_create', [count]) }}
    </button>
  </footer>
</template>
