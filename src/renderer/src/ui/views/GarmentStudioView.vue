<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { FolderOpen, ImagePlus, Images, LoaderCircle, Play, Shirt, X } from 'lucide-vue-next'
import { PRODUCT_VIEWS, SCENE_SWAP_MAX_IMAGES, SCENE_SWAP_MAX_SCENES, SCENE_SWAP_TASKS, TRYON_DEFAULT_SHOTS, TRYON_MAX_PRODUCT_IMAGES, TRYON_SHOTS, productViewOf, styleGroupOf, tryonShotsFor, type ProductView, type SceneSwapBatch, type SceneSwapInfo, type SceneSwapItem, type SceneSwapMode, type SceneSwapScene, type SceneSwapSize, type SceneSwapTask, type SwapModel, type TryonShot } from '../../../../shared/sceneSwap'
import { openAssetLibraryPicker } from '@/lib/assetLibraryPicker'
import { ut } from '@/lib/uiText'
import KmFold from '../components/km/KmFold.vue'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmTabs from '../components/km/KmTabs.vue'
import ToolActionBar from '../components/tools/ToolActionBar.vue'
import BatchPanel from './garment-studio/BatchPanel.vue'
import ProductPanel from './garment-studio/ProductPanel.vue'
import ModelGallery from './garment-studio/ModelGallery.vue'
import SceneGallery from './garment-studio/SceneGallery.vue'
import SwapImage from './garment-studio/SwapImage.vue'
import TaskCards from './garment-studio/TaskCards.vue'
import { vNeed } from '@/lib/teamNeed'

/** AI 修图（生成模特图 / 换模特 / 换场景 / 换商品）：传图 → 选模特、场景 → 免费试图 → 跑整批。批次在云端，网页和电脑是同一个页面 */
type Source = { key: string; path: string; name: string; group: string; view: ProductView; fileId?: string; error?: string }

const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.sceneSwap.${key}`, params)
const route = useRoute()
const router = useRouter()
const api = window.api.sceneSwap

const info = ref<SceneSwapInfo | null>(null)
const batches = ref<SceneSwapBatch[]>([])
const sources = ref<Source[]>([])
const picked = ref<string[]>([])
const task = ref<SceneSwapTask>('tryon')
const modelId = ref('')
const product = ref<{ fileIds: string[]; name: string }>({ fileIds: [], name: '' })
const needModel = computed(() => task.value === 'tryon' || task.value === 'model')
const shots = ref<TryonShot[]>([...TRYON_DEFAULT_SHOTS])
const tryonSize = ref<SceneSwapSize>('3:4')
/** 换模特默认不动背景 */
const alsoScene = ref(false)
const uploadingModel = ref(false)
const mode = ref<SceneSwapMode>('keep')
const size = ref<SceneSwapSize>('original')
const matchLight = ref(true)
const busy = ref(false)
const uploadingScene = ref(false)
const error = ref('')
const notice = ref('')
/** 电脑端没登录云端账号（主进程 scene-swap 的提示）：直接给登录入口 */
const needLogin = computed(() => error.value.includes('请先登录账号'))
const dragging = ref(false)
const pane = computed(() => String(route.query.pane || ''))
const batch = computed(() => batches.value.find((item) => item.id === route.query.batch))

const groups = computed(() => {
  const map = new Map<string, Source[]>()
  for (const source of sources.value) map.set(source.group, [...(map.get(source.group) ?? []), source])
  return [...map].map(([name, items]) => ({ name, items }))
})
const uploading = computed(() => sources.value.filter((source) => !source.fileId && !source.error).length)
const ready = computed(() => sources.value.filter((source) => source.fileId))
const model = computed(() => info.value?.models.find((item) => item.id === modelId.value))
/** 每款按实际能出的镜头算：没有背面图就不出背面 */
const styleShots = computed(() => groups.value.map((group) => ({ name: group.name, shots: tryonShotsFor(group.items, shots.value) })))
const blocked = computed(() => (task.value === 'tryon' ? styleShots.value.find((style) => !style.shots.length)?.name : undefined))
const total = computed(() => {
  if (task.value === 'tryon') return styleShots.value.reduce((sum, style) => sum + style.shots.length, 0)
  if (task.value === 'model') return ready.value.length * (alsoScene.value ? picked.value.length : 1)
  if (task.value === 'product') return ready.value.length
  return ready.value.length * picked.value.length
})
const trialCount = computed(() => Math.min(2, task.value === 'tryon' ? groups.value.length : total.value))
const pointsPerImage = computed(() => info.value?.pointsPerImage ?? 0)
const go = (name: string) => router.push({ query: name ? { pane: name } : {} })
/** 换场景（只换背景）归「拆图换景」，这里只管改人和衣服；老的换场景批次照样能看 */
const STUDIO_TASKS = SCENE_SWAP_TASKS.filter((name) => name !== 'scene')
const FRAME_SCENE_ROUTE = '/plugins/product-image-materials'
/** 模特、场景库在「素材管理 · 图片模特 / 场景」统一管理，这里只挑 */
const tabs = computed(() => [{ key: '', label: k('pane.new') }, { key: 'batches', label: k('pane.batches'), count: batches.value.length || undefined }])
const LIBRARY_PANES: Record<string, string> = { models: '/photo-models', scenes: '/scenes' }
const SIZES: SceneSwapSize[] = ['original', '3:4', '1:1', '9:16']
const canStart = computed(() => total.value > 0 && !uploading.value && !busy.value && (!needModel.value || Boolean(model.value)) && (task.value !== 'product' || product.value.fileIds.length > 0) && !blocked.value && !(task.value === 'tryon' && total.value > SCENE_SWAP_MAX_IMAGES))

/** 步骤编号跟着任务变：换商品没有模特，生成模特图多出「场景」「镜头」 */
const showScenes = computed(() => task.value === 'tryon' || task.value === 'scene' || (task.value === 'model' && alsoScene.value))
const sizeText = computed(() => {
  const value = task.value === 'tryon' ? tryonSize.value : size.value
  return `${k('size')}：${value === 'original' ? k('sizeShort') : value}`
})
const doneText = computed(() => {
  const list = [ready.value.length && ut('k_lay_tools_images_n', [ready.value.length])]
  if (needModel.value) list.push(model.value && ut('k_lay_tools_gs_model_ok', [model.value.name]))
  if (task.value === 'product') list.push(product.value.fileIds.length && ut('k_lay_tools_gs_product_n', [product.value.fileIds.length]))
  if (showScenes.value) list.push(picked.value.length && ut('k_lay_tools_scene_n', [picked.value.length]))
  return list.filter((item): item is string => Boolean(item))
})
const lackText = computed(() => {
  const list = [!ready.value.length && ut('k_lay_tools_gs_images')]
  if (needModel.value) list.push(!model.value && k('pane.models'))
  if (task.value === 'product') list.push(!product.value.fileIds.length && k('product'))
  if (showScenes.value && task.value !== 'tryon') list.push(!picked.value.length && k('scenes'))
  return list.filter((item): item is string => Boolean(item))
})
const sumText = computed(() => {
  const head = task.value === 'tryon' ? k('sumTryon', { styles: groups.value.length }) : task.value === 'model' ? k('sumModel', { images: ready.value.length }) : task.value === 'product' ? k('sumProduct', { images: ready.value.length }) : k('sum', { images: ready.value.length, scenes: picked.value.length })
  return [head, task.value === 'tryon' && k('imageCount', { count: total.value }), pointsPerImage.value && ut('k_lay_tools_points_max', [total.value * pointsPerImage.value])].filter(Boolean).join(' · ')
})
const noteText = computed(() => {
  if (blocked.value) return k('blocked', { name: blocked.value })
  if (task.value === 'tryon' && total.value > SCENE_SWAP_MAX_IMAGES) return k('tooManyOutputs', { max: SCENE_SWAP_MAX_IMAGES })
  return info.value && !info.value.trialsLeft ? k('noTrials') : k(task.value === 'tryon' ? 'trialNoteTryon' : 'trialNote')
})

const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')

async function guard(work: () => Promise<unknown>) {
  error.value = ''
  notice.value = ''
  busy.value = true
  try {
    await work()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    busy.value = false
  }
}

async function loadInfo() {
  info.value = (await api.info()) as SceneSwapInfo
  if (!info.value.keepAvailable && mode.value === 'keep') mode.value = 'blend'
  if (!info.value.models.some((item) => item.id === modelId.value)) modelId.value = ''
  picked.value = picked.value.filter((id) => info.value!.scenes.some((scene) => scene.id === id))
}
async function loadBatches() {
  batches.value = ((await api.list()) as SceneSwapBatch[]).filter((item) => item.origin !== 'materials')
}

/* ------------------------------------------------------------------ 传图 */

let seq = 0
let uploadChain: Promise<void> | null = null
function add(list: Array<{ path: string; name: string }>) {
  error.value = ''
  const room = SCENE_SWAP_MAX_IMAGES - sources.value.length
  if (list.length > room) error.value = k('tooMany', { max: SCENE_SWAP_MAX_IMAGES })
  sources.value.push(...list.slice(0, Math.max(0, room)).map((file) => ({ key: `s${(seq += 1)}`, path: file.path, name: file.name, group: styleGroupOf(file.name), view: productViewOf(file.name) })))
  startUploads()
}
function startUploads() {
  uploadChain ??= uploadAll().finally(() => {
    uploadChain = null
    if (sources.value.some((source) => !source.fileId && !source.error)) startUploads()
  })
}
/** 同时传 3 张 */
async function uploadAll() {
  const taken = new Set<string>()
  const worker = async () => {
    for (;;) {
      const next = sources.value.find((source) => !source.fileId && !source.error && !taken.has(source.key))
      if (!next) return
      taken.add(next.key)
      try {
        next.fileId = ((await api.upload(next.path)) as { fileId: string }).fileId
      } catch (cause) {
        next.error = messageOf(cause)
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
}
function nextView(source: Source) {
  source.view = PRODUCT_VIEWS[(PRODUCT_VIEWS.indexOf(source.view) + 1) % PRODUCT_VIEWS.length]!
}
function removeSource(key: string) {
  sources.value = sources.value.filter((source) => source.key !== key)
}
function retryUploads() {
  for (const source of sources.value) source.error = undefined
  startUploads()
}
async function pick(kind: 'files' | 'folder') {
  await guard(async () => add((await api.pick(kind)) as Array<{ path: string; name: string }>))
}
async function pickFromLibrary() {
  const items = await openAssetLibraryPicker({ type: 'image', multiple: true, usagePlugin: 'scene-swap' })
  if (!items?.length) return
  // 网页上素材库里的图已经在云端，不用再传
  const cloudId = (path: string) => /^cloudfile:([a-f0-9]{64})\//.exec(path)?.[1]
  add(items.map((item) => ({ path: item.filePath, name: item.name })))
  for (const item of items) {
    const id = cloudId(item.filePath)
    const source = id ? sources.value.find((row) => row.path === item.filePath) : undefined
    if (source && id) {
      source.fileId = id
      source.error = undefined
    }
  }
}
function drop(event: DragEvent) {
  dragging.value = false
  const paths = Array.from(event.dataTransfer?.files ?? []).map((file) => window.api.getPathForFile(file)).filter(Boolean)
  if (paths.length) void guard(async () => add((await api.expandPaths(paths)) as Array<{ path: string; name: string }>))
}
function renameGroup(from: string, event: Event) {
  const name = (event.target as HTMLInputElement).value.trim().slice(0, 40) || from
  for (const source of sources.value) if (source.group === from) source.group = name
}
function moveToGroup(key: string, event: DragEvent | null, group: string) {
  const id = event?.dataTransfer?.getData('text/scene-source') || key
  const source = sources.value.find((item) => item.key === id)
  if (source) source.group = group
}

/* ------------------------------------------------------------------ 场景 */

function toggleScene(id: string) {
  if (task.value === 'tryon') {
    picked.value = picked.value.includes(id) ? [] : [id]
    return
  }
  if (picked.value.includes(id)) picked.value = picked.value.filter((item) => item !== id)
  else if (picked.value.length >= SCENE_SWAP_MAX_SCENES) error.value = k('tooManyScenes', { max: SCENE_SWAP_MAX_SCENES })
  else picked.value = [...picked.value, id]
}
async function uploadScene() {
  const files = (await api.pick('files')) as Array<{ path: string; name: string }>
  if (!files.length) return
  uploadingScene.value = true
  error.value = ''
  try {
    for (const file of files) {
      const { fileId } = (await api.upload(file.path)) as { fileId: string }
      const scene = (await api.addScene({ fileId, name: file.name.replace(/\.[^.]+$/, '') })) as SceneSwapScene
      if (task.value === 'tryon') picked.value = [scene.id]
      else if (picked.value.length < SCENE_SWAP_MAX_SCENES) picked.value = [...picked.value, scene.id]
    }
    await loadInfo()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    uploadingScene.value = false
  }
}
function setTask(next: SceneSwapTask) {
  task.value = next
  if (next === 'tryon') picked.value = picked.value.slice(0, 1)
}
function toggleShot(shot: TryonShot) {
  if (!shots.value.includes(shot)) shots.value = [...shots.value, shot]
  else if (shots.value.length > 1) shots.value = shots.value.filter((item) => item !== shot)
}
async function uploadModel() {
  const files = (await api.pick('files')) as Array<{ path: string; name: string }>
  if (!files.length) return
  uploadingModel.value = true
  error.value = ''
  try {
    let last = ''
    for (const file of files) {
      const { fileId } = (await api.upload(file.path)) as { fileId: string }
      last = ((await api.addModel({ fileId, name: file.name.replace(/\.[^.]+$/, '') })) as SwapModel).id
    }
    await loadInfo()
    modelId.value = last
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    uploadingModel.value = false
  }
}

/* ------------------------------------------------------------------ 批次 */

function replaceBatch(next: SceneSwapBatch) {
  batches.value = [next, ...batches.value.filter((item) => item.id !== next.id)].sort((a, b) => b.createdAt - a.createdAt)
}
async function start() {
  await guard(async () => {
    const created = (await api.create({
      task: task.value,
      mode: task.value === 'scene' ? mode.value : 'blend',
      size: task.value === 'tryon' ? tryonSize.value : task.value === 'scene' || task.value === 'product' ? size.value : 'original',
      matchLight: matchLight.value,
      images: ready.value.map((source) => ({ fileId: source.fileId!, name: source.name, group: source.group, view: source.view })),
      sceneIds: task.value === 'product' || (task.value === 'model' && !alsoScene.value) ? [] : [...picked.value],
      ...(needModel.value ? { modelId: modelId.value } : {}),
      ...(task.value === 'product' ? { productFileIds: [...product.value.fileIds], productName: product.value.name } : {}),
      ...(task.value === 'tryon' ? { shots: [...shots.value] } : {}),
    })) as SceneSwapBatch
    replaceBatch(created)
    sources.value = []
    await router.push({ query: { batch: created.id } })
    await loadInfo()
  })
}
const act = (action: 'run' | 'pause' | 'resume' | 'retrial') => guard(async () => replaceBatch((await api.action(batch.value!.id, action)) as SceneSwapBatch))
const actItem = (itemId: string, action: 'redo' | 'accept' | 'reject', reasons: string[]) => guard(async () => replaceBatch((await api.item(batch.value!.id, itemId, action, [...reasons])) as SceneSwapBatch))
async function removeBatch() {
  if (!(await askConfirm(k('confirmRemoveBatch'), { danger: true }))) return
  await guard(async () => {
    await api.remove(batch.value!.id)
    await router.push({ query: {} })
    await loadBatches()
  })
}
function again() {
  const old = batch.value!
  if (old.task === 'scene') return void router.push(FRAME_SCENE_ROUTE)
  const list = old.images ?? [...new Map(old.items.map((item) => [item.sourceFileId, { fileId: item.sourceFileId, name: item.sourceName, group: item.group }])).values()]
  sources.value = list.map((image) => ({ key: `s${(seq += 1)}`, path: '', name: image.name, group: image.group || styleGroupOf(image.name), view: ('view' in image && image.view) || productViewOf(image.name), fileId: image.fileId }))
  task.value = old.task
  if (old.task === 'product') size.value = old.size
  product.value = { fileIds: [...(old.productFileIds ?? [])], name: old.productName ?? '' }
  if (old.shots?.length) shots.value = [...old.shots]
  modelId.value = info.value?.models.some((item) => item.id === old.modelId) ? old.modelId! : ''
  picked.value = []
  void router.push({ query: {} })
}
async function download(items: SceneSwapItem[]) {
  await guard(async () => {
    const result = (await api.exportResults(items.filter((item) => item.outputFileId).map((item) => ({ fileId: item.outputFileId!, name: `${item.sourceName.replace(/\.[^.]+$/, '')}_${item.sceneName}` })))) as { canceled: boolean; count: number }
    if (!result.canceled) notice.value = k('exported', { count: result.count })
  })
}

let timer: ReturnType<typeof setInterval> | undefined
const active = (item: SceneSwapBatch) => item.status !== 'paused' && item.items.some((row) => row.status === 'queued' || row.status === 'running')
onMounted(() => {
  void Promise.all([loadInfo(), loadBatches()]).catch((cause) => (error.value = messageOf(cause)))
  timer = setInterval(() => {
    if (!document.hidden && !busy.value && batches.value.some(active)) void loadBatches().catch(() => undefined)
  }, 3000)
})
onUnmounted(() => clearInterval(timer))
watch(() => route.query.batch, () => { error.value = ''; notice.value = '' })
// 老链接（?pane=models / scenes）去素材管理
watch(pane, (name) => { if (LIBRARY_PANES[name]) void router.replace(LIBRARY_PANES[name]) }, { immediate: true })
</script>

<template>
  <div class="vg-scope garment" :class="{ 'is-batch': batch }" data-testid="garment-studio">
    <div v-if="error" class="vg-notice vg-notice--danger garment__alert" role="alert"><span>{{ error }}</span><button v-if="needLogin" type="button" class="vg-btn vg-btn--sm" @click="router.push({ path: '/login', query: { next: '/garment-studio' } })">{{ t('cloud.login.submitLogin') }}</button><button v-else type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>
    <div v-if="notice" class="vg-notice garment__alert" role="status"><span>{{ notice }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="notice = ''"><X :size="14" /></button></div>

    <BatchPanel v-if="batch" :batch="batch" :busy="busy" :points-per-image="pointsPerImage" @back="go('batches')" @action="act" @item="actItem" @remove="removeBatch" @again="again" @download="download" />

    <template v-else>
      <KmPageHead back :icon="Shirt" :title="k('title')" :desc="k('subtitle')" @back="router.push('/plugins')" />

      <KmTabs :model-value="pane" :items="tabs" @update:model-value="go">
        <span class="garment__moved" data-testid="scene-moved">{{ ut('k_lay_tools_gs_only_bg') }} <button type="button" class="vg-link" @click="router.push(FRAME_SCENE_ROUTE)">{{ ut('k_lay_tools_gs_scene') }} →</button></span>
      </KmTabs>

      <div v-if="pane === 'batches'" class="vg-card">
        <div v-if="batches.length" class="garment__batches">
          <button v-for="item in batches" :key="item.id" type="button" class="tile" @click="router.push({ query: { batch: item.id } })">
            <span class="tile__cover"><SwapImage v-for="row in [...item.items].sort((a, b) => Number(Boolean(b.outputFileId)) - Number(Boolean(a.outputFileId))).slice(0, 3)" :key="row.id" :file-id="row.outputFileId || row.sourceFileId" :width="140" /></span>
            <strong>{{ item.title }}</strong>
            <small>{{ k(`batchStatus.${item.status}`) }} · {{ k('done', { done: item.items.filter((row) => ['passed', 'review', 'failed', 'rejected'].includes(row.status)).length, total: item.items.length }) }}</small>
          </button>
        </div>
        <p v-else class="garment__none">{{ k('noBatches') }}</p>
      </div>

      <template v-else>
      <TaskCards :task="task" :tasks="STUDIO_TASKS" @pick="setTask" />
      <div class="km-form">
        <section class="vg-card stage" :class="{ 'is-drop': dragging }" @dragover.prevent="dragging = true" @dragleave.self="dragging = false" @drop.prevent="drop">
          <div class="vg-card__head">
            <span class="vg-card__title">1 {{ ut('k_lay_tools_gs_images') }}
              <small v-if="sources.length">{{ k('imageCount', { count: sources.length }) }}<template v-if="uploading"> · <LoaderCircle :size="13" class="vg-spin" /> {{ k('uploading', { count: uploading }) }}</template><template v-else-if="groups.length > 1"> · {{ k('groupHint') }}</template></small>
            </span>
            <div class="vg-card__actions">
              <button type="button" class="vg-btn vg-btn--sm" @click="pick('files')"><ImagePlus :size="14" />{{ k('pickFiles') }}</button>
              <button type="button" class="vg-btn vg-btn--sm" @click="pick('folder')"><FolderOpen :size="14" />{{ k('pickFolder') }}</button>
              <button type="button" class="vg-btn vg-btn--sm" @click="pickFromLibrary"><Images :size="14" />{{ k('pickLibrary') }}</button>
            </div>
          </div>
          <div v-if="!sources.length" class="stage__empty">
            <ImagePlus :size="28" />
            <strong>{{ k(`task.${task}.emptyTitle`) }}</strong>
            <p>{{ k(`task.${task}.emptyHint`, { max: SCENE_SWAP_MAX_IMAGES }) }}</p>
          </div>
          <template v-else>
            <p v-if="sources.some((source) => source.error)" class="stage__failed">{{ k('uploadFailed', { count: sources.filter((source) => source.error).length }) }} <button type="button" class="vg-link" @click="retryUploads">{{ k('retry') }}</button></p>
            <p v-if="task === 'tryon'" class="stage__tip">{{ k('viewHint', { max: TRYON_MAX_PRODUCT_IMAGES }) }}</p>
            <div v-for="group in groups" :key="group.name" class="stage__group" @dragover.prevent @drop.prevent.stop="(event) => event.dataTransfer?.types.includes('text/scene-source') ? moveToGroup('', event, group.name) : drop(event)">
              <div class="stage__group-head"><span>{{ k('groupName') }}</span><input class="vg-input" :value="group.name" :aria-label="k('groupName')" @change="renameGroup(group.name, $event)" /><span>{{ k('imageCount', { count: group.items.length }) }}</span><em v-if="task === 'tryon' && shots.includes('back') && !group.items.some((item) => item.view === 'back')">{{ k('noBack') }}</em><em v-if="task === 'tryon' && group.items.length > TRYON_MAX_PRODUCT_IMAGES">{{ k('tooManyProducts', { max: TRYON_MAX_PRODUCT_IMAGES }) }}</em></div>
              <div class="stage__photos">
                <div v-for="source in group.items" :key="source.key" class="photo" :class="{ 'is-bad': source.error }" :title="source.error || source.name" draggable="true" @dragstart="$event.dataTransfer?.setData('text/scene-source', source.key)">
                  <SwapImage :file-id="source.fileId" :alt="source.name" :width="150" />
                  <LoaderCircle v-if="!source.fileId && !source.error" :size="16" class="vg-spin photo__spin" />
                  <button v-if="task === 'tryon'" type="button" class="photo__view" :title="k('changeView')" @click="nextView(source)">{{ k(`view.${source.view}`) }}</button>
                  <button type="button" class="photo__remove" :aria-label="k('remove')" @click="removeSource(source.key)"><X :size="13" /></button>
                </div>
              </div>
            </div>
          </template>
        </section>

        <aside class="vg-stack">
          <section v-if="task === 'product'" class="vg-card">
            <div class="vg-card__head"><span class="vg-card__title">2 {{ k('stepProduct') }} <small>{{ product.name }}</small></span></div>
            <ProductPanel :file-ids="product.fileIds" :name="product.name" @change="product = $event" @error="error = $event" />
          </section>
          <section v-if="needModel" class="vg-card">
            <div class="vg-card__head"><span class="vg-card__title">2 {{ k('stepModel') }} <small>{{ model?.name }}</small></span></div>
            <ModelGallery :models="info?.models ?? []" :selected="modelId" :uploading="uploadingModel" @pick="modelId = $event" @upload="uploadModel" />
          </section>
          <section v-if="task === 'product' || task === 'model'" class="vg-card">
            <div class="vg-card__head"><span class="vg-card__title">{{ k('keepTitle') }}</span></div>
            <p class="garment__hint">{{ task === 'product' ? k('keepProduct') : k(alsoScene ? 'keepNoScene' : 'keepAll') }}</p>
            <button v-if="task === 'model'" type="button" class="vg-switch garment__switch" :class="{ 'is-on': alsoScene }" :aria-pressed="alsoScene" @click="alsoScene = !alsoScene"><span class="vg-switch__track"></span>{{ k('alsoScene') }}</button>
          </section>
          <section v-if="showScenes" class="vg-card">
            <div class="vg-card__head"><span class="vg-card__title">{{ needModel ? 3 : 2 }} {{ k('stepScenes') }} <small class="vg-num">{{ picked.length }} / {{ task === 'tryon' ? 1 : SCENE_SWAP_MAX_SCENES }}</small></span></div>
            <SceneGallery :scenes="info?.scenes ?? []" :selected="picked" :uploading="uploadingScene" @toggle="toggleScene" @upload="uploadScene" />
            <p v-if="task === 'tryon' && !picked.length" class="garment__hint">{{ k('studioHint') }}</p>
            <p v-if="picked.length > 1" class="garment__hint">{{ k('sceneHint') }}</p>
          </section>
          <section v-if="task === 'tryon'" class="vg-card">
            <div class="vg-card__head"><span class="vg-card__title">4 {{ k('stepShots') }} <small class="vg-num">{{ shots.length }}</small></span></div>
            <div class="garment__chips"><button v-for="shot in TRYON_SHOTS" :key="shot" type="button" class="vg-chip" :class="{ 'is-on': shots.includes(shot) }" :aria-pressed="shots.includes(shot)" @click="toggleShot(shot)">{{ k(`shot.${shot}`) }}</button></div>
          </section>
          <section v-if="task === 'scene'" class="vg-card">
            <div class="vg-card__head"><span class="vg-card__title">{{ k('method') }}</span></div>
            <div class="vg-seg vg-seg--sm">
              <button type="button" class="vg-seg__btn" :class="{ 'is-active': mode === 'keep' }" :aria-pressed="mode === 'keep'" :disabled="info ? !info.keepAvailable : false" @click="mode = 'keep'">{{ k('modeShort.keep') }}</button>
              <button type="button" class="vg-seg__btn" :class="{ 'is-active': mode === 'blend' }" :aria-pressed="mode === 'blend'" @click="mode = 'blend'">{{ k('modeShort.blend') }}</button>
            </div>
            <p class="garment__hint">{{ info && !info.keepAvailable ? k('keepUnavailable') : mode === 'keep' ? k('keepHint') : k('blendHint') }}</p>
          </section>
          <KmFold v-if="task !== 'model'" :title="k('more')" :desc="task === 'scene' && mode === 'blend' ? '' : sizeText">
            <div v-if="task === 'tryon'" class="vg-seg vg-seg--sm garment__seg"><button v-for="name in SIZES.slice(1)" :key="name" type="button" class="vg-seg__btn" :class="{ 'is-active': tryonSize === name }" :aria-pressed="tryonSize === name" @click="tryonSize = name">{{ name }}</button></div>
            <template v-else-if="task === 'product' || mode === 'keep'">
              <div class="vg-seg vg-seg--sm garment__seg"><button v-for="name in SIZES" :key="name" type="button" class="vg-seg__btn" :class="{ 'is-active': size === name }" :aria-pressed="size === name" @click="size = name">{{ name === 'original' ? k('sizeShort') : name }}</button></div>
              <p v-if="task === 'product'" class="garment__hint">{{ k('productSize') }}</p>
              <button v-else type="button" class="vg-switch garment__switch" :class="{ 'is-on': matchLight }" :aria-pressed="matchLight" @click="matchLight = !matchLight"><span class="vg-switch__track"></span>{{ k('matchLight') }}</button>
            </template>
            <p v-else class="garment__hint">{{ k('blendSize') }}</p>
          </KmFold>
        </aside>
      </div>
      <ToolActionBar :ok="doneText" :lack="lackText">
        <template #note><b v-if="total">{{ sumText }}</b><small :class="{ 'is-warn': blocked || (task === 'tryon' && total > SCENE_SWAP_MAX_IMAGES) }">{{ noteText }}</small></template>
        <button type="button" class="vg-btn vg-btn--primary vg-btn--lg" :disabled="!canStart" v-need="['create','spendPoints']" data-testid="scene-start" @click="start"><LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Play v-else :size="16" />{{ k(info && !info.trialsLeft ? 'startPaidTrial' : 'startTrial', { count: trialCount || 2 }) }}</button>
      </ToolActionBar>
      </template>
    </template>
  </div>
</template>

<style scoped>
.garment {
  /* 批次面板和图库组件（BatchPanel、ProductPanel…）用这几个名字取色 */
  --gs-bg: var(--km-canvas);
  --gs-panel: var(--km-panel);
  --gs-well: var(--km-raised);
  --gs-hover: var(--km-hover);
  --gs-line: var(--km-border);
  display: flex; flex-direction: column; min-height: 100%; font-size: 13px;
}
.garment > * { flex-shrink: 0; }
.garment.is-batch { gap: 0; height: 100%; min-height: 0; padding: 0; overflow: auto; }
.garment.is-batch > :last-child { flex: 1; min-height: 0; }
.garment__alert { display: flex; gap: 12px; align-items: center; justify-content: space-between; }
.garment.is-batch .garment__alert { margin: 12px 20px 0; }
.garment__moved { color: var(--km-muted); font-size: 13px; }
.garment__none { padding: 90px 0; color: var(--km-muted); text-align: center; }
.garment__batches { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 24px 20px; }
.garment__hint { margin: 0; color: var(--km-muted); font-size: 12px; line-height: 1.6; }
.garment__hint:not(:first-child) { margin-top: 10px; }
.vg-card__head + .garment__hint { margin-top: 0; }
.garment__switch { margin-top: 10px; }
.garment__chips { display: flex; flex-wrap: wrap; gap: 8px; }
.garment__seg { display: flex; }
.garment__seg .vg-seg__btn { flex: 1; justify-content: center; }
.tile { min-width: 0; padding: 0; border: 0; background: none; color: var(--km-text); text-align: left; cursor: pointer; }
.tile__cover { display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; gap: 2px; aspect-ratio: 9 / 4; overflow: hidden; border-radius: var(--km-radius-md); background: var(--km-raised); }
.tile__cover :deep(.swap-img) { height: 100%; min-height: 0; aspect-ratio: auto; }
.tile strong { display: block; margin-top: 10px; overflow: hidden; font-size: 14px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.tile small { color: var(--km-muted); font-size: 12px; }

.stage.is-drop, .stage.is-drop .stage__empty { border-color: var(--km-brand); }
.stage__empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-height: 260px; padding: 32px 16px; border: 1px dashed var(--km-control); border-radius: var(--km-radius-md); color: var(--km-muted); text-align: center; }
.stage__empty strong { color: var(--km-text); font-size: 15px; font-weight: 600; }
.stage__empty p { max-width: 460px; margin: 0; font-size: 13px; line-height: 1.6; }
.stage__failed { margin: 0 0 8px; color: var(--km-danger); }
.stage__tip { margin: 0 0 10px; color: var(--km-muted); font-size: 12px; }
.stage__group + .stage__group { margin-top: 22px; }
.stage__group-head { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 10px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.stage__group-head .vg-input { width: auto; min-width: 90px; max-width: 320px; height: var(--km-control-sm); field-sizing: content; }
.stage__group-head em { color: var(--km-warning); font-size: 12px; font-style: normal; }
.stage__photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr)); gap: 10px; }
.photo { position: relative; overflow: hidden; border-radius: var(--km-radius-md); cursor: grab; }
.photo.is-bad { box-shadow: 0 0 0 2px var(--km-danger); }
.photo__spin { position: absolute; inset: 0; margin: auto; color: var(--km-muted); }
.photo__remove, .photo__view { position: absolute; top: 6px; border: 0; background: color-mix(in srgb, var(--km-panel) 82%, transparent); color: var(--km-text); cursor: pointer; }
.photo__remove { right: 6px; display: grid; width: 22px; height: 22px; padding: 0; place-items: center; border-radius: 50%; }
.photo__remove:hover { color: var(--km-danger); }
.photo__view { left: 6px; padding: 2px 8px; border-radius: var(--km-radius-sm); font-size: 12px; }
.photo__view:hover { background: var(--km-panel); }
.garment .tool-bar b, .garment .tool-bar small { display: block; }
.garment .tool-bar b { color: var(--km-body); font-size: 13px; font-weight: 500; font-variant-numeric: tabular-nums; }
.garment .tool-bar small { font-size: 12px; }
.garment .tool-bar small.is-warn { color: var(--km-warning); }
</style>
