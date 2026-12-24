<script setup lang="ts">
/** 拆图换景 · 换场景的设置卡片：随机场景 / 指定场景；效果可选「AI 重画」（整张按提示词重画）或「只换背景」（人物和商品是原图像素） */
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { X } from 'lucide-vue-next'
import { SCENE_SWAP_MAX_IMAGES, SCENE_SWAP_MAX_SCENES, SCENE_SWAP_MAX_VARIANTS } from '../../../../../shared/sceneSwap'
import SceneGallery from '../../views/garment-studio/SceneGallery.vue'
import { useSceneSwapJobs, type SwapSource } from './sceneSwapJobs'

const props = defineProps<{ sources: SwapSource[]; category: string }>()
const emit = defineEmits<{ started: [] }>()
const { locale } = useI18n()
const router = useRouter()
const jobs = useSceneSwapJobs()
const { info, busy, progress, error } = jobs

const method = ref<'random' | 'pick'>('random')
const variants = ref(2)
const text = ref('')
const picked = ref<string[]>([])
const uploadingScene = ref(false)
const tip = ref('')
// 效果和比例记住上次选的；默认 AI 重画、9:16
type Mode = 'blend' | 'keep'
type Size = '9:16' | '3:4' | '1:1' | 'original'
const SIZES: Size[] = ['9:16', '3:4', '1:1', 'original']
const saved = (() => { try { return JSON.parse(localStorage.getItem('vg.sceneSwap.form') || '{}') as { mode?: Mode; size?: Size } } catch { return {} } })()
const mode = ref<Mode>(saved.mode === 'keep' ? 'keep' : 'blend')
const size = ref<Size>(SIZES.includes(saved.size as Size) ? (saved.size as Size) : '9:16')
watch([mode, size], () => { try { localStorage.setItem('vg.sceneSwap.form', JSON.stringify({ mode: mode.value, size: size.value })) } catch { /* 存不了不影响使用 */ } })

const c = computed(() => {
  if (locale.value === 'zh-CN') return {
    step: '换场景', hint: ut('k_98fb273f0d00'),
    effect: '效果', redraw: 'AI 重画', keep: '只换背景',
    redrawDesc: '整张按提示词重新生成，光线和场景更自然；商品照原图画，细节可能有很小的出入', keepDesc: '人物和商品是原图像素，一点不变；光线和边缘可能不如重画自然',
    ratio: '比例', original: '跟原图',
    method: '换法', random: '随机场景', pick: '指定场景',
    randomDesc: 'AI 按描述生成新背景，每张都不一样', pickDesc: '从场景库里选，最多 {n} 个，每个场景出一张',
    count: '每张出几张', text: ut('k_0e1427844e5d'), textHolder: '比如：大理石梳妆台，清晨阳光。不填就由系统挑',
    start: '开始换场景', uploading: '正在上传原图', total: '共 {n} 张',
    trial: '先免费试 {n} 张，满意再做完', cost: '每张 {p} 点', tooMany: '一批最多 {n} 张，请少选几张', noScene: '请选择场景',
    tooManyScenes: '最多选 {n} 个场景', login: '去登录',
  }
  if (locale.value === 'vi-VN') return {
    step: 'Đổi bối cảnh', hint: 'Ảnh xong nằm trong「Thư viện · Ảnh đổi cảnh」',
    effect: 'Hiệu ứng', redraw: 'AI vẽ lại', keep: 'Chỉ đổi nền',
    redrawDesc: 'Vẽ lại cả ảnh theo mô tả, ánh sáng tự nhiên hơn; chi tiết sản phẩm có thể lệch rất nhỏ', keepDesc: 'Người và sản phẩm giữ nguyên điểm ảnh gốc; ánh sáng và viền có thể kém tự nhiên hơn',
    ratio: 'Tỉ lệ', original: 'Theo ảnh gốc',
    method: 'Cách đổi', random: 'Bối cảnh ngẫu nhiên', pick: 'Chọn bối cảnh',
    randomDesc: 'AI tạo nền mới theo mô tả, mỗi ảnh một khác', pickDesc: 'Chọn từ thư viện, tối đa {n}, mỗi bối cảnh một ảnh',
    count: 'Số ảnh mỗi ảnh gốc', text: 'Mô tả bối cảnh (không bắt buộc)', textHolder: 'Ví dụ: bàn trang điểm đá cẩm thạch, nắng sớm',
    start: 'Bắt đầu đổi bối cảnh', uploading: 'Đang tải ảnh gốc', total: 'Tổng {n} ảnh',
    trial: 'Thử miễn phí {n} ảnh trước', cost: '{p} điểm/ảnh', tooMany: 'Tối đa {n} ảnh mỗi lô', noScene: 'Hãy chọn bối cảnh',
    tooManyScenes: 'Tối đa {n} bối cảnh', login: 'Đăng nhập',
  }
  return {
    step: 'Swap scene', hint: 'Finished images go to "Library · New-scene images"',
    effect: 'Effect', redraw: 'AI redraw', keep: 'Background only',
    redrawDesc: 'The whole image is regenerated from the prompt, with more natural light; tiny product details may differ', keepDesc: 'The person and product keep their original pixels; light and edges may look less natural',
    ratio: 'Ratio', original: 'Same as original',
    method: 'Method', random: 'Random scene', pick: 'Pick scenes',
    randomDesc: 'AI makes a new background from the description, different each time', pickDesc: 'Pick up to {n} from the scene library, one image per scene',
    count: 'Images per original', text: 'Scene description (optional)', textHolder: 'e.g. marble vanity, morning sun. Leave empty to let us choose',
    start: 'Start swapping', uploading: 'Uploading originals', total: '{n} images',
    trial: 'First {n} free to try, then finish the rest', cost: '{p} pts each', tooMany: 'Up to {n} images per batch', noScene: 'Pick a scene',
    tooManyScenes: 'Up to {n} scenes', login: 'Sign in',
  }
})
const fill = (template: string, n: number | string) => template.replace(/\{[np]\}/, String(n))

const total = computed(() => props.sources.length * (method.value === 'random' ? variants.value : picked.value.length))
const trial = computed(() => Math.min(2, total.value, info.value?.trialsLeft ?? 0))
const needLogin = computed(() => error.value.includes('请先登录'))
const canStart = computed(() => props.sources.length > 0 && total.value > 0 && total.value <= SCENE_SWAP_MAX_IMAGES && !busy.value)

function toggle(id: string) {
  tip.value = ''
  if (picked.value.includes(id)) picked.value = picked.value.filter((item) => item !== id)
  else if (picked.value.length >= SCENE_SWAP_MAX_SCENES) tip.value = fill(c.value.tooManyScenes, SCENE_SWAP_MAX_SCENES)
  else picked.value = [...picked.value, id]
}
async function uploadScene() {
  uploadingScene.value = true
  try {
    for (const scene of await jobs.uploadScenes()) if (picked.value.length < SCENE_SWAP_MAX_SCENES) picked.value = [...picked.value, scene.id]
  } finally {
    uploadingScene.value = false
  }
}
async function start() {
  if (!canStart.value) return
  const created = await jobs.start({
    sources: props.sources.map((source) => ({ ...source })),
    category: props.category,
    mode: mode.value,
    size: size.value,
    sceneIds: method.value === 'pick' ? picked.value : [],
    ...(method.value === 'random' ? { random: { text: text.value.trim(), variants: variants.value } } : {}),
  })
  if (created) emit('started')
}

/** 开始按钮和「还差什么」放在页面底部操作条，由页面读这里 */
const ok = computed(() => [
  props.sources.length ? ut('k_lay_tools_pm_origin_ok', [props.sources.length]) : '',
  method.value === 'random' ? c.value.random : picked.value.length ? ut('k_lay_tools_scene_n', [picked.value.length]) : '',
].filter(Boolean))
const lack = computed(() => [
  props.sources.length ? '' : ut('k_lay_tools_pm_origin_lack'),
  method.value === 'pick' && !picked.value.length ? ut('k_lay_tools_pm_scene_lack') : '',
].filter(Boolean))
const note = computed(() => {
  if (!total.value) return ''
  if (total.value > SCENE_SWAP_MAX_IMAGES) return fill(c.value.tooMany, SCENE_SWAP_MAX_IMAGES)
  return [fill(c.value.total, total.value), trial.value && fill(c.value.trial, trial.value), info.value?.pointsPerImage && fill(c.value.cost, info.value.pointsPerImage)].filter(Boolean).join(' · ')
})
const label = computed(() => {
  if (progress.value.total) return `${c.value.uploading} ${progress.value.done}/${progress.value.total}`
  return props.sources.length ? `${c.value.start} ${props.sources.length} × ${method.value === 'random' ? variants.value : picked.value.length}` : c.value.start
})
defineExpose({ start, canStart, ok, lack, note, label })
</script>

<template>
  <section class="vg-card ssf">
    <div class="vg-card__head ssf__wide">
      <span class="vg-card__title" :title="c.hint">2 {{ c.step }}</span>
    </div>

    <div v-if="error" class="vg-notice vg-notice--danger ssf__wide" role="alert">
      <span>{{ error }}</span>
      <button v-if="needLogin" type="button" class="vg-btn vg-btn--sm" @click="router.push({ path: '/login', query: { next: router.currentRoute.value.fullPath } })">{{ c.login }}</button>
      <button v-else type="button" class="vg-icon-btn vg-icon-btn--sm" aria-label="×" @click="error = ''"><X :size="13" /></button>
    </div>

    <div class="vg-field">
      <span class="ssf__label">{{ c.method }}</span>
      <div class="vg-seg vg-seg--sm ssf__seg" data-testid="swap-method">
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': method === 'random' }" @click="method = 'random'">{{ c.random }}</button>
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': method === 'pick' }" @click="method = 'pick'">{{ c.pick }}</button>
      </div>
      <small class="vg-field__hint">{{ method === 'random' ? c.randomDesc : fill(c.pickDesc, SCENE_SWAP_MAX_SCENES) }}</small>
    </div>

    <div class="vg-field">
      <span class="ssf__label">{{ c.effect }}</span>
      <div class="vg-seg vg-seg--sm ssf__seg" data-testid="swap-mode">
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': mode === 'blend' }" @click="mode = 'blend'">{{ c.redraw }}</button>
        <button type="button" class="vg-seg__btn" :class="{ 'is-active': mode === 'keep' }" @click="mode = 'keep'">{{ c.keep }}</button>
      </div>
      <small class="vg-field__hint">{{ mode === 'blend' ? c.redrawDesc : c.keepDesc }}</small>
    </div>
    <div class="vg-field">
      <span class="ssf__label">{{ c.ratio }}</span>
      <div class="vg-seg vg-seg--sm ssf__seg" data-testid="swap-size">
        <button v-for="item in SIZES" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': size === item }" @click="size = item">{{ item === 'original' ? c.original : item }}</button>
      </div>
    </div>

    <slot />

    <template v-if="method === 'random'">
      <div class="vg-field">
        <span class="ssf__label">{{ c.count }}</span>
        <div class="vg-seg vg-seg--sm ssf__seg" data-testid="swap-count">
          <button v-for="n in SCENE_SWAP_MAX_VARIANTS" :key="n" type="button" class="vg-seg__btn" :class="{ 'is-active': variants === n }" @click="variants = n">{{ n }}</button>
        </div>
      </div>
      <label class="vg-field ssf__wide">
        <span class="ssf__label">{{ c.text }}</span>
        <textarea v-model="text" class="vg-textarea ssf__text" rows="2" maxlength="300" :placeholder="c.textHolder" data-testid="swap-text" />
      </label>
    </template>
    <div v-else class="vg-field ssf__wide" data-testid="swap-scenes">
      <SceneGallery :scenes="info?.scenes ?? []" :selected="picked" :uploading="uploadingScene" @toggle="toggle" @upload="uploadScene" />
      <small v-if="tip" class="ssf__tip">{{ tip }}</small>
    </div>
  </section>
</template>

<style scoped>
/* 在右边窄栏里一列；窗口窄、换到下面时自动排成几列 */
.ssf { --gs-line: var(--km-border); --gs-well: var(--km-raised); --gs-hover: var(--km-hover); --gs-bg: var(--km-canvas); display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 16px 24px; align-items: start; }
.ssf__wide { grid-column: 1 / -1; }
.ssf .vg-card__head { margin-bottom: 0; }
.ssf__label { font-size: 13px; font-weight: 500; color: var(--km-body); }
.ssf__seg { display: flex; flex-wrap: nowrap; }
.ssf__seg .vg-seg__btn { flex: 1; justify-content: center; min-width: 0; padding: 0 6px; }
.ssf .vg-notice > span { flex: 1; min-width: 0; }
.ssf__text { min-height: 56px; resize: vertical; }
.ssf__tip { color: var(--km-warning); font-size: 12px; }
</style>
