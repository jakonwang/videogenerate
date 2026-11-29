<script setup lang="ts">
/**
 * 素材管理 · 图片模特 / 场景：智能修图和拆图换景共用的云端模特、场景，统一在这里看和管理
 * （/photo-models、/scenes）。修图、换景页面里只挑，不另管一份。网页和电脑是同一个页面。
 */
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Images, UserRound, X } from 'lucide-vue-next'
import type { SceneSwapInfo, SceneSwapScene, SwapModel } from '../../../../shared/sceneSwap'
import ModelGallery from './garment-studio/ModelGallery.vue'
import SceneGallery from './garment-studio/SceneGallery.vue'

const { t } = useI18n()
const k = (key: string, params: Record<string, unknown> = {}) => t(`ai.sceneSwap.${key}`, params)
const route = useRoute()
const router = useRouter()
const api = window.api.sceneSwap

const isScenes = computed(() => route.path.startsWith('/scenes'))
const info = ref<SceneSwapInfo | null>(null)
const uploading = ref(false)
const error = ref('')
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
  if (!window.confirm(k('confirmRemoveModel', { name: item.name }))) return
  try {
    await api.removeModel(item.id)
    await load()
  } catch (cause) {
    error.value = messageOf(cause)
  }
}

async function removeScene(scene: SceneSwapScene) {
  if (!window.confirm(k('confirmRemoveScene', { name: scene.name }))) return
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
  <div class="vg-scope scene-library" data-testid="scene-library">
    <header class="vg-page-head">
      <span class="vg-page-head__icon"><Images v-if="isScenes" :size="20" /><UserRound v-else :size="20" /></span>
      <div class="vg-page-head__text">
        <h1>{{ isScenes ? t('ai.nav.tabs.scenes') : t('ai.nav.tabs.photoModels') }}</h1>
        <p>{{ isScenes ? k('sceneLibraryHint') : k('modelLibraryHint') }}</p>
      </div>
      <div class="vg-page-head__actions">
        <button v-if="isScenes" type="button" class="vg-btn" @click="router.push('/plugins/product-image-materials')">{{ t('ai.nav.frameScene') }} →</button>
        <button type="button" class="vg-btn" @click="router.push('/garment-studio')">{{ t('ai.nav.garmentStudio') }} →</button>
      </div>
    </header>

    <div v-if="error" class="scene-library__alert" role="alert"><span>{{ error }}</span><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="k('close')" @click="error = ''"><X :size="14" /></button></div>

    <section class="scene-library__panel">
    <SceneGallery v-if="isScenes" :scenes="info?.scenes ?? []" :selected="[]" :uploading="uploading" manage @toggle="() => {}" @upload="upload" @remove="removeScene" />
    <ModelGallery v-else :models="info?.models ?? []" selected="" :uploading="uploading" manage @pick="() => {}" @upload="upload" @remove="removeModel" />
    </section>
  </div>
</template>

<style scoped>
.scene-library { --gs-line: var(--theme-border); --gs-well: var(--theme-panel-soft); --gs-hover: var(--theme-control-hover); --gs-bg: var(--theme-shell); --gs-panel: var(--theme-panel); display: flex; flex-direction: column; gap: 14px; height: 100%; min-height: 0; padding: 16px 20px 20px; overflow: auto; font-size: 13px; }
.scene-library__panel { flex: 1; min-height: 0; overflow: auto; padding: 18px; border: 1px solid var(--gs-line); border-radius: 12px; background: var(--gs-panel); }
.scene-library__alert { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; border: 1px solid color-mix(in srgb, var(--vg-danger, #e5484d) 45%, transparent); border-radius: 8px; color: var(--theme-text); font-size: 13px; }
</style>
