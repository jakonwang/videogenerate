<script setup lang="ts">
import { askConfirm, askText } from '@/lib/askUser'
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Check, CheckCircle2, FolderOpen, ImagePlus, Images, LoaderCircle, Pencil, Play, RefreshCcw, Save, Tag, Trash2, Upload, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { openAssetLibraryPicker } from '@/lib/assetLibraryPicker'
import { ut } from '@/lib/uiText'
import KmPageHead from '../components/km/KmPageHead.vue'
import ToolActionBar from '../components/tools/ToolActionBar.vue'

type Template = { id: string; name: string; width: number; height: number; filePath: string }
type Result = { successCount: number; failedCount: number; success: string[]; failed: Array<{ name: string; reason: string }> }
const router = useRouter()
const { t } = useI18n()
const templates = ref<Template[]>([])
const selectedId = ref('')
const templatePath = ref('')
const templateName = ref('')
const sourcePaths = ref<string[]>([])
const selectedImages = ref<string[]>([])
const outputDir = ref('')
const busy = ref(false)
const draggingTemplate = ref(false)
const draggingImages = ref(false)
const notice = ref('')
const errorText = ref('')
const result = ref<Result | null>(null)
const selectedTemplate = computed(() => templates.value.find((item) => item.id === selectedId.value) || null)
const doneText = computed(() => [selectedTemplate.value && ut('k_lay_tools_tpl_ok', [selectedTemplate.value.name]), selectedImages.value.length && ut('k_lay_tools_images_n', [selectedImages.value.length]), outputDir.value && ut('k_lay_tools_out_ok')].filter((item): item is string => Boolean(item)))
const lackText = computed(() => [!selectedTemplate.value && t('productWatermark.sections.template'), !selectedImages.value.length && t('productWatermark.sections.images'), !outputDir.value && t('productWatermark.labels.outputFolder')].filter((item): item is string => Boolean(item)))
const fileName = (path: string) => path.split(/[\\/]/).pop() || path

async function loadTemplates() {
  templates.value = await window.api.productWatermark.listTemplates() as Template[]
  if (!selectedId.value && templates.value[0]) selectedId.value = templates.value[0].id
}
function addTemplateFile(path: string) {
  if (!path) return
  if (!/\.(png|webp)$/i.test(path)) { errorText.value = t('productWatermark.errors.templateFormat'); return }
  templatePath.value = path
  errorText.value = ''
}
async function chooseTemplate() {
  const paths = await window.api.pickFiles({ title: t('productWatermark.pickers.template'), multiple: false, filters: [{ name: 'PNG or WebP', extensions: ['png', 'webp'] }] })
  addTemplateFile(paths[0] || '')
}
function onTemplateDrop(event: DragEvent) {
  draggingTemplate.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) addTemplateFile(window.api.getPathForFile(file))
}
async function saveTemplate() {
  errorText.value = ''; notice.value = ''
  if (!templatePath.value || !templateName.value.trim()) { errorText.value = t('productWatermark.errors.templateNameAndFile'); return }
  try {
    const item = await window.api.productWatermark.saveTemplate({ filePath: templatePath.value, name: templateName.value }) as Template
    await loadTemplates(); selectedId.value = item.id; templatePath.value = ''; templateName.value = ''; notice.value = t('productWatermark.messages.templateSaved')
  } catch (error: any) { errorText.value = error?.message || String(error) }
}
function addImagePaths(paths: string[]) {
  const accepted = paths.filter((path) => /\.(jpe?g|png|webp)$/i.test(path))
  sourcePaths.value = [...new Set([...sourcePaths.value, ...accepted])]
  selectedImages.value = [...new Set([...selectedImages.value, ...accepted])]
  errorText.value = paths.length && !accepted.length ? t('productWatermark.errors.noSupportedImages') : ''
}
async function chooseImages() {
  const paths = await window.api.pickFiles({ title: t('productWatermark.pickers.images'), multiple: true, filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] })
  addImagePaths(paths)
}
async function chooseLibraryImages() {
  const selected = await openAssetLibraryPicker({ type: 'image', multiple: true, usagePlugin: 'product-watermark' })
  if (selected) addImagePaths(selected.map((item) => item.filePath))
}
function onImagesDrop(event: DragEvent) {
  draggingImages.value = false
  const paths = Array.from(event.dataTransfer?.files || []).map((file) => window.api.getPathForFile(file)).filter(Boolean)
  addImagePaths(paths)
}
async function chooseOutput() { outputDir.value = await window.api.pickDir({ title: t('productWatermark.pickers.output') }) || '' }
async function processPaths(paths: string[]) {
  const sourcePaths = Array.from(paths || [], (path) => String(path))
  errorText.value = ''; notice.value = ''; result.value = null
  if (!selectedId.value) { errorText.value = t('productWatermark.errors.selectTemplate'); return }
  if (!sourcePaths.length) { errorText.value = t('productWatermark.errors.selectImages'); return }
  if (!outputDir.value) { errorText.value = t('productWatermark.errors.selectOutput'); return }
  busy.value = true
  try {
    result.value = await window.api.productWatermark.processBatch({ templateId: String(selectedId.value), sourcePaths, outputDir: String(outputDir.value) }) as Result
    notice.value = t('productWatermark.messages.processed', { success: result.value.successCount, failed: result.value.failedCount })
  } catch (error: any) { errorText.value = error?.message || String(error) } finally { busy.value = false }
}
async function renameTemplate() {
  const target = selectedTemplate.value
  if (!target) return
  const name = (await askText(t('productWatermark.prompts.rename'), target.name))?.trim()
  if (name) void window.api.productWatermark.renameTemplate({ id: target.id, name }).then(loadTemplates)
}
async function deleteTemplate() {
  if (!selectedId.value || !(await askConfirm(t('productWatermark.prompts.delete'), { danger: true }))) return
  await window.api.productWatermark.deleteTemplate(selectedId.value); selectedId.value = ''; await loadTemplates()
}
function clearImages() { sourcePaths.value = []; selectedImages.value = []; result.value = null }
function toggleImage(path: string) {
  selectedImages.value = selectedImages.value.includes(path) ? selectedImages.value.filter((item) => item !== path) : [...selectedImages.value, path]
}
function removeImage(path: string) {
  sourcePaths.value = sourcePaths.value.filter((item) => item !== path)
  selectedImages.value = selectedImages.value.filter((item) => item !== path)
}
function toggleAllImages() {
  selectedImages.value = selectedImages.value.length === sourcePaths.value.length ? [] : [...sourcePaths.value]
}
const previewSrc = (path: string) => `vg://file?path=${encodeURIComponent(path)}`
onMounted(loadTemplates)
</script>

<template>
  <div class="vg-scope vg-page pw">
    <KmPageHead back :icon="Tag" :title="t('plugins.catalog.product-watermark.name')" :desc="ut('k_lay_tools_pw_desc')" @back="router.push('/plugins')" />

    <div v-if="notice" class="vg-notice vg-notice--accent"><CheckCircle2 :size="16" /><span>{{ notice }}</span></div>
    <div v-if="errorText" class="vg-notice vg-notice--danger"><AlertTriangle :size="16" /><span>{{ errorText }}</span></div>

    <!-- 1 模板 -->
    <section class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title">1 {{ t('productWatermark.sections.template') }} <small>{{ ut('k_lay_tools_saved_n', [templates.length]) }}</small></span>
      </div>
      <div class="pw-tpls">
        <div v-for="item in templates" :key="item.id" class="pw-tpl" :class="{ 'is-on': item.id === selectedId }">
          <button class="pw-tpl__pick" type="button" :aria-pressed="item.id === selectedId" :title="item.name" @click="selectedId = item.id">
            <span class="pw-checker pw-tpl__thumb"><img :src="previewSrc(item.filePath)" alt="" /></span>
            <span class="pw-tpl__copy"><strong>{{ item.name }}</strong><small class="vg-num">{{ item.width }} × {{ item.height }}</small></span>
          </button>
          <template v-if="item.id === selectedId">
            <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="t('productWatermark.actions.rename')" @click="renameTemplate"><Pencil :size="14" /></button>
            <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="t('productWatermark.actions.delete')" @click="deleteTemplate"><Trash2 :size="14" /></button>
          </template>
        </div>
        <button
          class="pw-tpl pw-tpl--add"
          :class="{ 'is-dragging': draggingTemplate, 'is-on': templatePath }"
          type="button"
          @click="chooseTemplate"
          @dragover.prevent="draggingTemplate = true"
          @dragleave.prevent="draggingTemplate = false"
          @drop.prevent="onTemplateDrop"
        >
          <Upload :size="18" />
          <strong class="vg-ellipsis">{{ templatePath ? fileName(templatePath) : t('productWatermark.labels.newTemplate') }}</strong>
          <small>{{ ut('k_lay_tools_pw_tpl_rule') }}</small>
        </button>
      </div>
      <!-- 选好模板图片后，起个名字存下来 -->
      <div v-if="templatePath" class="pw-save">
        <span class="pw-checker pw-save__thumb"><img :src="previewSrc(templatePath)" alt="" /></span>
        <input v-model="templateName" class="vg-input" :placeholder="t('productWatermark.placeholders.templateName')" @keydown.enter.prevent="saveTemplate" />
        <button class="vg-btn" type="button" :disabled="!templateName.trim()" @click="saveTemplate"><Save :size="15" />{{ t('productWatermark.actions.saveTemplate') }}</button>
        <button class="vg-btn vg-btn--ghost" type="button" @click="templatePath = ''; templateName = ''">{{ ut('k_4d0b4688c787') }}</button>
      </div>
    </section>

    <!-- 2 图片 -->
    <section class="vg-card" @dragover.prevent="draggingImages = true" @dragleave.self="draggingImages = false" @drop.prevent="onImagesDrop">
      <div class="vg-card__head">
        <span class="vg-card__title">2 {{ t('productWatermark.sections.images') }} <small>{{ t('productWatermark.labels.selected', { selected: selectedImages.length, total: sourcePaths.length }) }}</small></span>
        <div class="vg-card__actions">
          <template v-if="sourcePaths.length">
            <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="toggleAllImages">{{ selectedImages.length === sourcePaths.length ? t('productWatermark.actions.clearSelection') : t('productWatermark.actions.selectAll') }}</button>
            <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" @click="clearImages">{{ t('productWatermark.actions.clear') }}</button>
          </template>
          <button class="vg-btn vg-btn--sm" type="button" @click="chooseImages"><FolderOpen :size="14" />{{ t('productWatermark.actions.chooseImages') }}</button>
          <button class="vg-btn vg-btn--sm" type="button" @click="chooseLibraryImages"><Images :size="14" />{{ t('productWatermark.actions.chooseFromLibrary') }}</button>
        </div>
      </div>
      <button v-if="!sourcePaths.length" class="pw-drop" :class="{ 'is-dragging': draggingImages }" type="button" @click="chooseImages">
        <ImagePlus :size="22" />
        <strong>{{ t('productWatermark.labels.dropImages') }}</strong>
        <small>{{ t('productWatermark.labels.supportedImages') }}</small>
      </button>
      <div v-else class="pw-images">
        <div v-for="path in sourcePaths" :key="path" class="pw-image" :class="{ 'is-selected': selectedImages.includes(path) }">
          <button class="pw-image__pick" type="button" :title="fileName(path)" :aria-pressed="selectedImages.includes(path)" @click="toggleImage(path)">
            <img :src="thumbnailUrl(path, 200)" alt="" loading="lazy" decoding="async" />
            <span class="pw-image__check"><Check :size="12" /></span>
          </button>
          <button class="pw-image__remove" type="button" :title="t('productWatermark.actions.removeImage')" :aria-label="t('productWatermark.actions.removeImage')" @click="removeImage(path)"><X :size="12" /></button>
        </div>
        <button class="pw-images__add" :class="{ 'is-dragging': draggingImages }" type="button" @click="chooseImages"><ImagePlus :size="20" /><span>{{ ut('k_lay_tools_pw_drop') }}</span></button>
      </div>
    </section>

    <!-- 3 导出 -->
    <section class="vg-card">
      <div class="vg-card__head">
        <span class="vg-card__title">3 {{ t('productWatermark.sections.export') }} <small>{{ ut('k_lay_tools_pw_export_desc') }}</small></span>
      </div>
      <div class="pw-line">
        <button class="vg-btn" type="button" @click="chooseOutput"><FolderOpen :size="14" />{{ t('productWatermark.actions.chooseFolder') }}</button>
        <span class="vg-ellipsis" :title="outputDir" :class="{ 'vg-muted': !outputDir }">{{ outputDir || t('productWatermark.placeholders.outputFolder') }}</span>
      </div>

      <div v-if="result" class="pw-result">
        <div class="pw-line">
          <strong>{{ t('productWatermark.labels.results') }}</strong>
          <span class="km-tag success">{{ t('productWatermark.labels.succeeded', { count: result.successCount }) }}</span>
          <span v-if="result.failedCount" class="km-tag danger">{{ t('productWatermark.labels.failed', { count: result.failedCount }) }}</span>
          <button
            v-if="result.failed.length"
            class="vg-btn vg-btn--sm pw-result__retry"
            type="button"
            :disabled="busy"
            @click="processPaths(sourcePaths.filter((path) => result?.failed.some((item) => item.name === fileName(path))))"
          >
            <RefreshCcw :size="14" />{{ t('productWatermark.actions.retryFailed') }}
          </button>
        </div>
        <ul v-if="result.failed.length" class="pw-list pw-list--failed">
          <li v-for="item in result.failed" :key="item.name"><span>{{ item.name }}</span><small>{{ item.reason }}</small></li>
        </ul>
        <ul v-if="result.success.length" class="pw-list">
          <li v-for="path in result.success" :key="path"><span>{{ fileName(path) }}</span></li>
        </ul>
      </div>
    </section>

    <ToolActionBar :ok="doneText" :lack="lackText" :note="selectedTemplate && selectedImages.length && !outputDir ? ut('k_lay_tools_pw_need_out') : ''">
      <button class="vg-btn vg-btn--primary vg-btn--lg" type="button" data-testid="product-watermark-start" :disabled="busy || lackText.length > 0" @click="processPaths(selectedImages)">
        <LoaderCircle v-if="busy" :size="16" class="vg-spin" /><Play v-else :size="16" />
        {{ busy ? t('productWatermark.actions.processing') : ut('k_lay_tools_pw_go', [selectedImages.length]) }}
      </button>
    </ToolActionBar>
  </div>
</template>

<style scoped>
/* 模板：直接看图选，最后一格是添加 */
.pw-tpls { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.pw-tpl { display: flex; align-items: center; gap: 2px; min-width: 0; min-height: 84px; padding: 8px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: none; color: var(--km-text); font: inherit; }
.pw-tpl:hover { border-color: var(--km-control); }
.pw-tpl.is-on { border-color: var(--km-brand); background: var(--km-selected); }
.pw-tpl__pick { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.pw-tpl__copy { display: flex; flex-direction: column; min-width: 0; }
.pw-tpl__copy strong { overflow: hidden; font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.pw-tpl small { color: var(--km-muted); font-size: 12px; }
.pw-tpl--add { flex-direction: column; justify-content: center; border-style: dashed; border-color: var(--km-control); cursor: pointer; }
.pw-tpl--add > svg { color: var(--km-muted); }
.pw-tpl--add strong { max-width: 100%; font-size: 13px; font-weight: 500; }
.pw-tpl--add:hover, .pw-tpl--add.is-dragging, .pw-drop:hover, .pw-drop.is-dragging, .pw-images__add:hover, .pw-images__add.is-dragging { border-color: var(--km-brand); }
/* 透明 PNG 底纹 */
.pw-checker { overflow: hidden; flex-shrink: 0; border: 1px solid var(--km-line); border-radius: var(--km-radius-sm); background: repeating-conic-gradient(var(--km-raised) 0 25%, var(--km-hover) 0 50%) 0 0 / 12px 12px; }
.pw-checker img { display: block; width: 100%; height: 100%; object-fit: contain; }
.pw-tpl__thumb { width: 66px; height: 66px; }
.pw-save { display: flex; align-items: center; gap: 10px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--km-line); }
.pw-save__thumb { width: 36px; height: 36px; }
.pw-save .vg-input { flex: 1; max-width: 320px; }
/* 图片 */
.pw-drop { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; width: 100%; min-height: 160px; padding: 20px; border: 1px dashed var(--km-control); border-radius: var(--km-radius-md); background: none; color: var(--km-muted); font: inherit; cursor: pointer; }
.pw-drop strong { color: var(--km-text); font-size: 14px; font-weight: 600; }
.pw-drop small { font-size: 12px; }
.pw-images { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 10px; max-height: 420px; overflow-y: auto; }
.pw-image { position: relative; overflow: hidden; aspect-ratio: 1; border-radius: var(--km-radius-md); background: var(--km-raised); }
.pw-image__pick { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
.pw-image__pick:focus-visible { outline-offset: -2px; }
.pw-image img { display: block; width: 100%; height: 100%; object-fit: cover; opacity: .45; }
.pw-image.is-selected img { opacity: 1; }
.pw-image__check, .pw-image__remove { position: absolute; top: 6px; display: grid; place-items: center; width: 20px; height: 20px; padding: 0; }
.pw-image__check { left: 6px; border: 1px solid var(--km-control); border-radius: var(--km-radius-sm); background: color-mix(in srgb, var(--km-panel) 82%, transparent); color: transparent; }
.pw-image.is-selected .pw-image__check { border-color: var(--km-brand); background: var(--km-brand); color: var(--km-ink); }
.pw-image__remove { right: 6px; border: 0; border-radius: 50%; background: color-mix(in srgb, var(--km-panel) 82%, transparent); color: var(--km-text); cursor: pointer; }
.pw-image__remove:hover { color: var(--km-danger); }
.pw-images__add { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; aspect-ratio: 1; padding: 6px; border: 1px dashed var(--km-control); border-radius: var(--km-radius-md); background: none; color: var(--km-muted); font: inherit; font-size: 13px; cursor: pointer; }
/* 导出 */
.pw-line { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: 13px; }
.pw-line .vg-btn { flex-shrink: 0; }
.pw-result { display: grid; gap: 8px; margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--km-line); }
.pw-result__retry { margin-left: auto; }
.pw-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 6px; max-height: 200px; margin: 0; padding: 0; overflow-y: auto; list-style: none; font-size: 12px; }
.pw-list li { display: flex; flex-direction: column; padding: 6px 8px; border-radius: var(--km-radius-sm); background: var(--km-raised); color: var(--km-body); overflow-wrap: anywhere; }
.pw-list--failed li { background: var(--km-danger-bg); color: var(--km-danger); }
.pw-list small { color: var(--km-muted); }
@media (max-width: 760px) { .pw-save { flex-wrap: wrap; } }
</style>
