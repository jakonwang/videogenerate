<script setup lang="ts">
/**
 * 拆图换景（手机）：视频拆图 / 换场景 / 图片库，和电脑、网页同一份数据。
 * 换场景在云端跑（只换背景，人物和商品不动），合格的图服务器直接放进「图片库 · 换景图」；
 * 试图确认、重做、存相册沿用「AI 修图」的批次页（/scene-swap?batch=）。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Download, Film, ImagePlus, LoaderCircle, RefreshCw, Trash2, Wand2 } from 'lucide-vue-next'
import { RANDOM_SCENE_NAME, SCENE_SWAP_MAX_IMAGES, SCENE_SWAP_MAX_SCENES, SCENE_SWAP_MAX_VARIANTS, type SceneSwapBatch, type SceneSwapInfo } from '@shared/sceneSwap'
import { normalizeProductCategory, productCategoryLabel } from '@shared/productCategories'
import CategoryChips from '@/components/CategoryChips.vue'
import CloudImage from '@/components/CloudImage.vue'
import PageHeader from '@/components/PageHeader.vue'
import { uploadVideo } from '@/lib/clone'
import { BATCH_STATE_LABEL, batchState, createBatch, removeMaterials, retryBatch, startMaterialPolling, useImageMaterialBatches, useImageMaterials, type ImageMaterialItem } from '@/lib/imageMaterials'
import { saveToGallery } from '@/lib/publish'
import { uploadSceneImage } from '@/lib/sceneSwap'
import { cloud, errorMessage } from '@/lib/session'
import { requestSync } from '@/lib/sync'
import { toast } from '@/lib/toast'
import { askConfirm } from '@desktop-src/lib/askUser'

type Tab = 'frames' | 'swap' | 'library'
type Photo = { key: number; name: string; url: string; fileId?: string; failed?: boolean }

const route = useRoute()
const router = useRouter()
const tabOf = () => (['frames', 'swap', 'library'] as const).find((name) => name === route.query.tab) ?? 'frames'
const tab = ref<Tab>(tabOf())
watch(() => route.query.tab, () => (tab.value = tabOf()))
const materials = useImageMaterials()
const frameBatches = useImageMaterialBatches()
const ready = computed(() => materials.value.filter((item) => item.fileId && item.status === 'succeeded'))
const frames = computed(() => ready.value.filter((item) => item.origin !== 'derived'))
const derived = computed(() => ready.value.filter((item) => item.origin === 'derived'))
const busy = ref(false)

async function guard(work: () => Promise<unknown>) {
  busy.value = true
  try {
    await work()
  } catch (error) {
    toast(errorMessage(error))
  } finally {
    busy.value = false
  }
}

/* ------------------------------------------------------------------ 视频拆图 */

const category = ref('general')
const videoInput = ref<HTMLInputElement>()
async function addVideos(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) return
  await guard(async () => {
    const videos = []
    for (const file of files) videos.push({ name: file.name, fileId: (await uploadVideo(file)).fileId })
    await createBatch((normalizeProductCategory(category.value) || 'general') as never, videos)
    toast('已开始拆图，拆好的图会放进图片库')
  })
}

/* ------------------------------------------------------------------ 图片库 */

const kind = ref<'frames' | 'derived'>('derived')
const shown = computed(() => (kind.value === 'frames' ? frames.value : derived.value))
const selected = ref<string[]>([])
const toggleSelect = (id: string) => (selected.value = selected.value.includes(id) ? selected.value.filter((item) => item !== id) : [...selected.value, id])
const chosen = computed(() => ready.value.filter((item) => selected.value.includes(item.id)))
function setKind(next: 'frames' | 'derived') {
  kind.value = next
  selected.value = []
}
async function removeChosen() {
  if (!(await askConfirm(`删除选中的 ${chosen.value.length} 张？`, { danger: true, ok: '删除' }))) return
  await guard(async () => {
    await removeMaterials(chosen.value)
    selected.value = []
  })
}
async function saveChosen() {
  await guard(async () => {
    for (const item of chosen.value) await saveToGallery({ fileId: item.fileId!, label: item.sourceName || '图片', mime: 'image/jpeg', skipRecord: true })
    toast(`已保存 ${chosen.value.length} 张`)
  })
}

/* ------------------------------------------------------------------ 换场景 */

const info = ref<SceneSwapInfo | null>(null)
const swapBatches = ref<SceneSwapBatch[]>([])
/** 原图：相册选的，或图片库带过来的 */
const photos = ref<Photo[]>([])
const fromLibrary = ref<ImageMaterialItem[]>([])
const method = ref<'random' | 'pick'>('random')
const variants = ref(2)
// 效果和比例记住上次选的；默认 AI 重画、9:16
type SwapMode = 'blend' | 'keep'
type SwapSize = '9:16' | '3:4' | '1:1' | 'original'
const SIZES: SwapSize[] = ['9:16', '3:4', '1:1', 'original']
const savedForm = (() => { try { return JSON.parse(localStorage.getItem('vg.sceneSwap.form') || '{}') as { mode?: SwapMode; size?: SwapSize } } catch { return {} } })()
const mode = ref<SwapMode>(savedForm.mode === 'keep' ? 'keep' : 'blend')
const size = ref<SwapSize>(SIZES.includes(savedForm.size as SwapSize) ? (savedForm.size as SwapSize) : '9:16')
watch([mode, size], () => { try { localStorage.setItem('vg.sceneSwap.form', JSON.stringify({ mode: mode.value, size: size.value })) } catch { /* 存不了不影响使用 */ } })
const text = ref('')
const picked = ref<string[]>([])
const photoInput = ref<HTMLInputElement>()
const sceneInput = ref<HTMLInputElement>()
const sourceCount = computed(() => fromLibrary.value.length + photos.value.filter((photo) => photo.fileId).length)
const uploading = computed(() => photos.value.filter((photo) => !photo.fileId && !photo.failed).length)
const total = computed(() => sourceCount.value * (method.value === 'random' ? variants.value : picked.value.length))

function goSwap() {
  fromLibrary.value = [...chosen.value]
  selected.value = []
  tab.value = 'swap'
}
let seq = 0
async function addPhotos(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? []).slice(0, SCENE_SWAP_MAX_IMAGES)
  input.value = ''
  const added = files.map((file) => ({ key: (seq += 1), name: file.name, url: URL.createObjectURL(file), file }))
  photos.value.push(...added.map(({ file: _f, ...photo }) => photo))
  for (const item of added) {
    const photo = photos.value.find((row) => row.key === item.key)!
    try {
      photo.fileId = (await uploadSceneImage(item.file)).fileId
    } catch {
      photo.failed = true
    }
  }
}
function dropPhoto(photo: Photo) {
  URL.revokeObjectURL(photo.url)
  photos.value = photos.value.filter((item) => item.key !== photo.key)
}
function toggleScene(id: string) {
  if (picked.value.includes(id)) picked.value = picked.value.filter((item) => item !== id)
  else if (picked.value.length >= SCENE_SWAP_MAX_SCENES) toast(`最多选 ${SCENE_SWAP_MAX_SCENES} 个场景`)
  else picked.value = [...picked.value, id]
}
async function addScene(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  await guard(async () => {
    const { fileId } = await uploadSceneImage(file)
    const scene = await cloud.sceneSwap.addScene({ fileId, name: file.name.replace(/\.[^.]+$/, '') })
    info.value = await cloud.sceneSwap.info()
    if (picked.value.length < SCENE_SWAP_MAX_SCENES) picked.value = [...picked.value, scene.id]
  })
}
async function start() {
  if (method.value === 'pick' && !picked.value.length) return toast('请选择场景')
  if (total.value > SCENE_SWAP_MAX_IMAGES) return toast(`一批最多 ${SCENE_SWAP_MAX_IMAGES} 张，请少选几张`)
  await guard(async () => {
    const images = [
      ...fromLibrary.value.map((item) => ({ fileId: item.fileId!, name: item.sourceName || '图片', materialId: item.id })),
      ...photos.value.filter((photo) => photo.fileId).map((photo) => ({ fileId: photo.fileId!, name: photo.name })),
    ]
    const batch = await cloud.sceneSwap.create({
      task: 'scene',
      mode: mode.value,
      size: size.value,
      matchLight: true,
      images,
      sceneIds: method.value === 'pick' ? [...picked.value] : [],
      ...(method.value === 'random' ? { random: { text: text.value.trim(), variants: variants.value } } : {}),
      origin: 'materials',
      materialCategory: fromLibrary.value[0]?.category || normalizeProductCategory(category.value) || 'general',
    })
    photos.value.forEach((photo) => URL.revokeObjectURL(photo.url))
    photos.value = []
    fromLibrary.value = []
    await router.push({ path: '/scene-swap', query: { batch: batch.id } })
  })
}
const loadSwap = async () => {
  swapBatches.value = (await cloud.sceneSwap.list()).filter((batch) => batch.origin === 'materials')
}
const statusOf = (batch: SceneSwapBatch) => (batch.status === 'trial_ready' ? '试图好了，等你确认' : batch.status === 'paused' ? '已暂停' : batch.status === 'done' ? '已完成' : '生成中')

let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  startMaterialPolling()
  // 换好的图是服务器写进图片库的：进来先同步一次；有在跑的换场景就隔一会再同步
  void requestSync().catch(() => undefined)
  timer = setInterval(() => {
    if (document.visibilityState !== 'visible' || !swapBatches.value.some((batch) => batch.status !== 'paused' && batch.status !== 'done' && batch.status !== 'trial_ready')) return
    void loadSwap().then(() => requestSync()).catch(() => undefined)
  }, 6000)
  void guard(async () => {
    info.value = await cloud.sceneSwap.info()
    await loadSwap()
  })
})
onBeforeUnmount(() => {
  clearInterval(timer)
  photos.value.forEach((photo) => URL.revokeObjectURL(photo.url))
})
</script>

<template>
  <PageHeader title="拆图换景" back="/create" />
  <main class="m-page m-page--no-tabs fs" data-testid="frame-scene">
    <div class="seg" role="tablist">
      <button v-for="item in [{ name: 'frames', label: '视频拆图' }, { name: 'swap', label: '换场景' }, { name: 'library', label: `图片库 ${ready.length}` }] as const" :key="item.name" type="button" role="tab" :aria-selected="tab === item.name" :class="{ 'is-on': tab === item.name }" @click="tab = item.name">{{ item.label }}</button>
    </div>

    <!-- 视频拆图 -->
    <template v-if="tab === 'frames'">
      <p class="m-muted small">选视频，云端按镜头拆成图片，拆好的放进「图片库 · 拆解图」。</p>
      <h2 class="m-section__title">商品分类</h2>
      <CategoryChips v-model="category" />
      <button type="button" class="m-btn m-btn--primary m-btn--block pick" :disabled="busy" @click="videoInput?.click()"><LoaderCircle v-if="busy" :size="18" class="m-spin" /><Film v-else :size="20" /> {{ busy ? '正在上传视频' : '从相册选视频' }}</button>
      <input ref="videoInput" type="file" accept="video/*" multiple hidden @change="addVideos" />
      <section v-if="frameBatches.length" class="m-section">
        <div class="m-section__head"><h2 class="m-section__title">拆图记录</h2></div>
        <div class="m-card m-list">
          <div v-for="batch in frameBatches.slice(0, 10)" :key="batch.id" class="m-row">
            <span class="m-row__main">
              <span class="m-row__title">{{ batch.sources.map((source) => source.name).join('、') }}</span>
              <span class="m-row__sub">{{ BATCH_STATE_LABEL[batchState(batch)] }} · {{ productCategoryLabel(batch.category) }} · 拆出 {{ batch.sources.reduce((sum, source) => sum + (source.generatedCount || 0), 0) }} 张</span>
            </span>
            <button v-if="['failed', 'partial_failed'].includes(batchState(batch))" type="button" class="m-icon-btn" aria-label="重试" :disabled="busy" @click="guard(() => retryBatch(batch))"><RefreshCw :size="18" /></button>
          </div>
        </div>
      </section>
    </template>

    <!-- 换场景 -->
    <template v-else-if="tab === 'swap'">
      <p class="m-muted small">只换背景，人物和商品保持原图不变。换好的图放进「图片库 · 换景图」。</p>
      <h2 class="m-section__title">1 选原图（{{ sourceCount }}）</h2>
      <div v-if="fromLibrary.length || photos.length" class="grid">
        <button v-for="item in fromLibrary" :key="item.id" type="button" class="cell" aria-label="移除" @click="fromLibrary = fromLibrary.filter((row) => row.id !== item.id)"><CloudImage :file-id="item.fileId" /><span class="tag">移除</span></button>
        <button v-for="photo in photos" :key="photo.key" type="button" class="cell" :class="{ 'is-failed': photo.failed }" aria-label="移除" @click="dropPhoto(photo)"><img :src="photo.url" alt="" /><span class="tag">{{ photo.failed ? '上传失败，点我移除' : photo.fileId ? '移除' : '上传中' }}</span></button>
      </div>
      <div class="two">
        <button type="button" class="m-btn" @click="photoInput?.click()"><ImagePlus :size="18" /> 从相册选</button>
        <button type="button" class="m-btn" @click="tab = 'library'">从图片库选</button>
      </div>
      <input ref="photoInput" type="file" accept="image/*" multiple hidden @change="addPhotos" />

      <h2 class="m-section__title">2 效果和比例</h2>
      <div class="seg seg--two">
        <button type="button" :class="{ 'is-on': mode === 'blend' }" data-testid="fs-redraw" @click="mode = 'blend'">AI 重画</button>
        <button type="button" :class="{ 'is-on': mode === 'keep' }" data-testid="fs-keep" @click="mode = 'keep'">只换背景</button>
      </div>
      <p class="m-muted small">{{ mode === 'blend' ? '整张按提示词重新生成，光线和场景更自然；商品细节可能有很小的出入。' : '人物和商品是原图像素，一点不变；光线和边缘可能不如重画自然。' }}</p>
      <div class="chips"><button v-for="item in SIZES" :key="item" type="button" class="chip" :class="{ 'is-on': size === item }" @click="size = item">{{ item === 'original' ? '跟原图' : item }}</button></div>

      <h2 class="m-section__title">3 换法</h2>
      <div class="seg seg--two">
        <button type="button" :class="{ 'is-on': method === 'random' }" data-testid="fs-random" @click="method = 'random'">随机场景</button>
        <button type="button" :class="{ 'is-on': method === 'pick' }" data-testid="fs-pick" @click="method = 'pick'">指定场景</button>
      </div>
      <template v-if="method === 'random'">
        <p class="m-muted small">AI 按描述生成新背景，每张都不一样。</p>
        <h2 class="m-section__title">每张出几张</h2>
        <div class="chips"><button v-for="n in SCENE_SWAP_MAX_VARIANTS" :key="n" type="button" class="chip" :class="{ 'is-on': variants === n }" @click="variants = n">{{ n }}</button></div>
        <textarea v-model="text" class="m-textarea text" rows="2" maxlength="300" placeholder="场景描述（可不填）：比如 大理石梳妆台，清晨阳光" />
      </template>
      <template v-else>
        <p class="m-muted small">从场景库里选，最多 {{ SCENE_SWAP_MAX_SCENES }} 个，每个场景出一张。</p>
        <div class="grid grid--scene">
          <button v-for="scene in info?.scenes ?? []" :key="scene.id" type="button" class="scene" :class="{ 'is-on': picked.includes(scene.id) }" :aria-pressed="picked.includes(scene.id)" @click="toggleScene(scene.id)"><span class="cell"><CloudImage :file-id="scene.fileId" :alt="scene.name" /></span><span class="small">{{ scene.name }}</span></button>
        </div>
        <button type="button" class="m-btn m-btn--block" :disabled="busy" @click="sceneInput?.click()"><ImagePlus :size="18" /> 拍一张或上传场景</button>
        <input ref="sceneInput" type="file" accept="image/*" hidden @change="addScene" />
      </template>

      <div v-if="total" class="m-card sum"><span>共 <strong>{{ total }}</strong> 张</span><span>先免费试 {{ Math.min(2, total) }} 张，满意再做完</span></div>
      <button type="button" class="m-btn m-btn--primary m-btn--block" data-testid="fs-start" :disabled="busy || !sourceCount || uploading > 0 || !total" @click="start"><LoaderCircle v-if="busy" :size="18" class="m-spin" /><Wand2 v-else :size="18" /> 开始换场景</button>

      <section v-if="swapBatches.length" class="m-section">
        <div class="m-section__head"><h2 class="m-section__title">换场景记录</h2></div>
        <div class="m-card m-list">
          <button v-for="item in swapBatches.slice(0, 10)" :key="item.id" type="button" class="m-row" @click="router.push({ path: '/scene-swap', query: { batch: item.id } })">
            <span class="cover"><CloudImage :file-id="item.items.find((row) => row.outputFileId)?.outputFileId || item.items[0]?.sourceFileId" /></span>
            <span class="m-row__main"><span class="m-row__title">{{ item.items[0]?.sceneName.startsWith(RANDOM_SCENE_NAME) ? RANDOM_SCENE_NAME : item.title }}</span><span class="m-row__sub">{{ statusOf(item) }} · {{ item.items.filter((row) => row.status === 'passed').length }}/{{ item.items.length }} 张</span></span>
          </button>
        </div>
      </section>
    </template>

    <!-- 图片库 -->
    <template v-else>
      <div class="seg seg--two">
        <button type="button" :class="{ 'is-on': kind === 'frames' }" @click="setKind('frames')">拆解图 {{ frames.length }}</button>
        <button type="button" :class="{ 'is-on': kind === 'derived' }" @click="setKind('derived')">换景图 {{ derived.length }}</button>
      </div>
      <p v-if="!shown.length" class="m-muted small empty">{{ kind === 'frames' ? '还没有拆解图，先去「视频拆图」' : '还没有换景图，在「换场景」里换好的图会出现在这里' }}</p>
      <div v-else class="grid">
        <button v-for="item in shown" :key="item.id" type="button" class="cell" :class="{ 'is-on': selected.includes(item.id) }" :aria-pressed="selected.includes(item.id)" @click="toggleSelect(item.id)">
          <CloudImage :file-id="item.fileId" :alt="item.sourceName" />
          <span v-if="selected.includes(item.id)" class="check">✓</span>
          <span v-else-if="item.usage === 'used'" class="tag">已使用</span>
        </button>
      </div>
      <div v-if="selected.length" class="bar">
        <span class="small">已选 {{ selected.length }}</span>
        <button type="button" class="m-icon-btn" aria-label="删除" :disabled="busy" @click="removeChosen"><Trash2 :size="20" /></button>
        <button type="button" class="m-icon-btn" aria-label="存到相册" :disabled="busy" @click="saveChosen"><Download :size="20" /></button>
        <button type="button" class="m-btn m-btn--primary m-btn--sm" data-testid="fs-go-swap" @click="goSwap"><Wand2 :size="16" /> 去换场景</button>
      </div>
    </template>
  </main>
</template>

<style scoped>
.fs { display: flex; flex-direction: column; gap: 14px; padding-bottom: 96px; }
.small { font-size: 13px; }
.seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; padding: 4px; border: 1px solid var(--theme-border); border-radius: 14px; background: var(--theme-panel); }
.seg--two { grid-template-columns: repeat(2, 1fr); }
.seg button { min-height: 40px; border: 0; border-radius: 10px; background: none; color: var(--theme-text-muted); font-size: 14px; font-weight: 700; }
.seg button.is-on { background: var(--theme-accent-soft); color: var(--theme-text); }
.pick { min-height: 64px; }
.grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.grid--scene { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.cell { position: relative; display: block; width: 100%; aspect-ratio: 3 / 4; padding: 0; overflow: hidden; border: 2px solid transparent; border-radius: 10px; background: var(--theme-panel-soft); }
.cell img, .cell :deep(img) { width: 100%; height: 100%; object-fit: cover; }
.cell.is-on, .scene.is-on .cell { border-color: var(--theme-accent); }
.cell.is-failed { border-color: var(--m-red); }
.scene { display: flex; flex-direction: column; gap: 4px; padding: 0; border: 0; background: none; color: var(--theme-text); text-align: left; }
.tag { position: absolute; inset: auto 0 0; padding: 4px; background: rgba(0, 0, 0, .62); color: #fff; font-size: 11px; text-align: center; }
.check { position: absolute; top: 6px; right: 6px; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--theme-accent); color: var(--km-ink); font-size: 13px; }
.two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip { min-width: 52px; min-height: 44px; padding: 8px 14px; border: 1px solid var(--theme-border-control); border-radius: 12px; background: var(--theme-panel); color: var(--theme-text); }
.chip.is-on { border-color: var(--theme-accent); background: var(--theme-accent-soft); }
.text { width: 100%; resize: vertical; }
.sum { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px; font-size: 13px; }
.cover { display: block; width: 44px; height: 44px; overflow: hidden; border-radius: 8px; background: var(--theme-panel-soft); }
.cover :deep(img) { width: 100%; height: 100%; object-fit: cover; }
.empty { padding: 32px 0; text-align: center; }
.bar { position: fixed; inset: auto 12px calc(12px + env(safe-area-inset-bottom)) 12px; display: flex; align-items: center; gap: 8px; padding: 10px 12px; border: 1px solid var(--theme-border); border-radius: 14px; background: var(--theme-panel); box-shadow: var(--km-shadow); }
.bar .small { flex: 1; }
</style>
