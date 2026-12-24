<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { ut } from '@/lib/uiText'
/**
 * 素材管理 · 图片模特 / 场景：智能修图和拆图换景共用的云端模特、场景，统一在这里看和管理
 * （/photo-models、/scenes）。修图、换景页面里只挑，不另管一份。网页和电脑是同一个页面。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Images, LoaderCircle, Trash2, Upload, UserRound, X } from 'lucide-vue-next'
import { MODEL_BODIES, MODEL_GENDERS, MODEL_SKINS, SCENE_CATEGORIES, type SceneSwapInfo, type SceneSwapScene, type SwapModel } from '../../../../shared/sceneSwap'
import KmPageHead from '../components/km/KmPageHead.vue'
import KmPager from '../components/km/KmPager.vue'
import SwapImage from './garment-studio/SwapImage.vue'

const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.sceneSwap.${key}`, params)
const route = useRoute()
const router = useRouter()
const api = window.api.sceneSwap

const isScenes = computed(() => route.path.startsWith('/scenes'))
const info = ref<SceneSwapInfo | null>(null)
const uploading = ref(false)
const error = ref('')

const ALL = '全部'
const MINE = '我的场景'
/** 场景按分类筛，模特按来源筛，都在同一行 */
const tab = ref('')
const traits = ref({ gender: '', skin: '', body: '' })
const TRAITS = [
  { key: 'gender', options: MODEL_GENDERS },
  { key: 'skin', options: MODEL_SKINS },
  { key: 'body', options: MODEL_BODIES },
] as const
const inScene = (scene: SceneSwapScene, key: string) => !key || (key === MINE ? scene.source === 'mine' : scene.source === 'system' && scene.category === key)
const inSource = (model: SwapModel, key: string) => !key || (key === 'system') === (model.source === 'system')
const tabs = computed(() => {
  const scenes = info.value?.scenes ?? []
  const models = info.value?.models ?? []
  return isScenes.value
    ? ['', ...SCENE_CATEGORIES, MINE].map((key) => ({ key, label: k(`category.${key || ALL}`), count: scenes.filter((x) => inScene(x, key)).length }))
    : ['', 'system', 'own'].map((key) => ({ key, label: key ? k(`modelOption.${key}`) : k(`category.${ALL}`), count: models.filter((x) => inSource(x, key)).length }))
})
type Card = { id: string; name: string; fileId?: string; note: string; mine: boolean; remove: () => void }
const cards = computed<Card[]>(() => {
  if (isScenes.value)
    return (info.value?.scenes ?? [])
      .filter((x) => inScene(x, tab.value))
      .map((x) => ({ id: x.id, name: x.name, fileId: x.fileId, note: k(`category.${x.source === 'mine' ? MINE : x.category}`), mine: x.source === 'mine', remove: () => void removeScene(x) }))
  const { gender, skin, body } = traits.value
  return (info.value?.models ?? [])
    .filter((x) => inSource(x, tab.value) && (!gender || x.gender === gender) && (!skin || x.skin === skin) && (!body || x.body === body))
    .map((x) => ({ id: x.id, name: x.name, fileId: x.fileId, note: k(`modelOption.${x.source === 'system' ? 'system' : 'own'}`), mine: x.source === 'mine', remove: () => void removeModel(x) }))
})
const page = ref(1)
const pageSize = ref(48)
const paged = computed(() => cards.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
watch([tab, traits], () => (page.value = 1), { deep: true })
watch([() => cards.value.length, pageSize], ([total, size]) => (page.value = Math.min(page.value, Math.max(1, Math.ceil(total / size)))))
// 模特和场景是同一个组件，切过去时筛选要清空
watch(isScenes, () => {
  tab.value = ''
  traits.value = { gender: '', skin: '', body: '' }
})

const messageOf = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')

async function load() {
  try {
    info.value = (await api.info()) as SceneSwapInfo
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

async function upload() {
  const files = (await api.pick('files')) as Array<{ path: string; name: string }>
  if (!files.length) return
  uploading.value = true
  error.value = ''
  try {
    for (const file of files) {
      const { fileId } = (await api.upload(file.path)) as { fileId: string }
      const name = file.name.replace(/\.[^.]+$/, '')
      if (isScenes.value) await api.addScene({ fileId, name })
      else await api.addModel({ fileId, name })
    }
    await load()
  } catch (cause) {
    error.value = messageOf(cause)
  } finally {
    uploading.value = false
  }
}

async function removeModel(item: SwapModel) {
  if (!(await askConfirm(k('confirmRemoveModel', { name: item.name }), { danger: true }))) return
  try {
    await api.removeModel(item.id)
    await load()
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

async function removeScene(scene: SceneSwapScene) {
  if (!(await askConfirm(k('confirmRemoveScene', { name: scene.name }), { danger: true }))) return
  try {
    await api.removeScene(scene.id)
    await load()
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

onMounted(load)
</script>

<template>
  <div class="vg-scope vg-page scene-library" data-testid="scene-library">
    <KmPageHead :title="isScenes ? t('ai.nav.tabs.scenes') : t('ai.nav.tabs.photoModels')" :desc="isScenes ? k('sceneLibraryHint') : k('modelLibraryHint')" :icon="isScenes ? Images : UserRound">
      <button v-if="isScenes" type="button" class="vg-btn" @click="router.push('/plugins/product-image-materials')">{{ t('ai.nav.frameScene') }} →</button>
      <button type="button" class="vg-btn" @click="router.push('/garment-studio')">{{ t('ai.nav.garmentStudio') }} →</button>
      <button type="button" class="vg-btn vg-btn--primary" data-testid="scene-library-upload" :disabled="uploading" @click="upload">
        <LoaderCircle v-if="uploading" :size="15" class="vg-spin" /><Upload v-else :size="15" />{{ k(isScenes ? 'uploadScene' : 'uploadModel') }}
      </button>
    </KmPageHead>

    <div class="km-filterrow">
      <div class="vg-seg vg-seg--sm" role="group">
        <button v-for="item in tabs" :key="item.key" type="button" class="vg-seg__btn" :class="{ 'is-active': tab === item.key }" :aria-pressed="tab === item.key" @click="tab = item.key">{{ item.label }} <span class="vg-num scene-library__n">{{ item.count }}</span></button>
      </div>
      <template v-if="!isScenes">
        <span class="vg-muted">{{ k('modelRights') }}</span>
        <div class="km-filterrow__right">
          <select v-for="row in TRAITS" :key="row.key" v-model="traits[row.key]" class="vg-select" :aria-label="k(`modelFilter.${row.key}`)">
            <option value="">{{ k(`modelFilter.${row.key}`) }}</option>
            <option v-for="option in row.options" :key="option" :value="option">{{ k(`modelOption.${option}`) }}</option>
          </select>
        </div>
      </template>
    </div>

    <div v-if="error" class="vg-notice vg-notice--danger" role="alert"><span class="scene-library__error">{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>

    <div v-if="cards.length" class="scene-library__grid">
      <article v-for="card in paged" :key="card.id" class="scene-card">
        <SwapImage :file-id="card.fileId" :alt="card.name" :width="260" />
        <div class="scene-card__body">
          <strong class="vg-ellipsis" :title="card.name">{{ card.name }}</strong>
          <span>{{ card.note }}</span>
          <button v-if="card.mine" type="button" class="vg-icon-btn vg-icon-btn--sm" :title="k(isScenes ? 'removeScene' : 'removeModel')" :aria-label="k(isScenes ? 'removeScene' : 'removeModel')" @click="card.remove"><Trash2 :size="14" /></button>
        </div>
      </article>
    </div>
    <div v-else class="vg-card">
      <div class="vg-empty">
        <span class="vg-empty__icon"><LoaderCircle v-if="!info && !error" :size="24" class="vg-spin" /><Images v-else-if="isScenes" :size="24" /><UserRound v-else :size="24" /></span>
        <p v-if="info || error">{{ isScenes ? k('noScenes') : ut('k_lay_mix_no_models') }}</p>
      </div>
    </div>
    <KmPager v-model:page="page" v-model:page-size="pageSize" :total="cards.length" :sizes="[48, 96]" />
  </div>
</template>

<style scoped>
.scene-library__n { color: var(--km-muted); font-weight: 400; }
.is-active .scene-library__n { color: inherit; }
.scene-library__error { flex: 1; }
.scene-library__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 14px 12px; }
.scene-card { min-width: 0; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-panel); }
.scene-card__body { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 2px 6px; min-height: 58px; padding: 9px 8px 9px 12px; }
.scene-card__body strong { grid-column: 1 / -1; font-size: 13px; }
.scene-card__body > span { color: var(--km-muted); font-size: 12px; }
</style>
