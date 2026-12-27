<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { CheckCircle2, FolderOpen, Images, Loader2, Play, RotateCcw, Stamp, Trash2, Video, X, XCircle } from 'lucide-vue-next'
import { openAssetLibraryPicker } from '@/lib/assetLibraryPicker'
import { localMediaUrl, thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'
import KmPageHead from '../components/km/KmPageHead.vue'
import ToolActionBar from '../components/tools/ToolActionBar.vue'
import { vNeed } from '@/lib/teamNeed'

type Position = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center'
type Settings = { kind: 'text' | 'image'; text: string; imagePath: string; color: string; position: Position; opacity: number; scale: number; margin: number }
type Item = { id: string; sourcePath: string; outputPath?: string; status: 'queued' | 'running' | 'done' | 'failed'; error?: string }
type Batch = { id: string; createdAt: number; outputDir: string; items: Item[]; settings: Settings }

const { t } = useI18n()
const router = useRouter()
const videos = ref<string[]>([])
const settings = ref<Settings>({ kind: 'text', text: '', imagePath: '', color: '#FFFFFF', position: 'bottom-right', opacity: 0.8, scale: 0.22, margin: 0.04 })
const outputDir = ref('')
const archive = ref(true)
const batches = ref<Batch[]>([])
const previewPath = ref('')
/** 每个视频的封面帧：列表小图和预览底图共用；读不到就记空，不再重读 */
const covers = ref<Record<string, string>>({})
const previewBg = computed(() => covers.value[videos.value[0] || ''] || '')
let coverBusy = false
async function loadCovers() {
  if (coverBusy) return
  coverBusy = true
  for (let path = videos.value.find((item) => !(item in covers.value)); path; path = videos.value.find((item) => !(item in covers.value))) {
    let cover = ''
    try {
      // 网页版没有 media.getInfo：网页的图片地址替身会直接从视频里截一帧
      cover = window.api.media?.getInfo ? ((await window.api.media.getInfo(path)) as { thumbnailPath?: string } | null)?.thumbnailPath || '' : path
    } catch {
      /* 没有封面就显示图标 */
    }
    covers.value[path] = cover
  }
  coverBusy = false
}
watch(videos, loadCovers)
const busy = ref(false)
const error = ref('')
let previewTimer = 0
let unsubscribe: (() => void) | null = null

const positions: Position[] = ['top-left', 'top-right', 'center', 'bottom-left', 'bottom-right']
const canStart = computed(() => videos.value.length > 0 && (settings.value.kind === 'text' ? settings.value.text.trim().length > 0 : Boolean(settings.value.imagePath)))
const doneText = computed(() => {
  const s = settings.value
  const mark = s.kind === 'text' ? s.text.trim() && ut('k_lay_tools_wm_text', [s.text.trim()]) : s.imagePath && ut('k_lay_tools_wm_image', [fileName(s.imagePath)])
  return [videos.value.length && ut('k_lay_tools_videos_n', [videos.value.length]), mark, ut(outputDir.value ? 'k_lay_tools_out_ok' : 'k_lay_tools_out_default')].filter((item): item is string => Boolean(item))
})
const lackText = computed(() => {
  const s = settings.value
  const mark = s.kind === 'text' ? !s.text.trim() && t('ai.watermark.text') : !s.imagePath && t('ai.watermark.image')
  return [!videos.value.length && ut('k_lay_tools_video'), mark].filter((item): item is string => Boolean(item))
})
const previewStyle = computed(() => {
  const s = settings.value
  const margin = `${s.margin * 100}%`
  const style: Record<string, string> = { width: `${s.scale * 100}%`, opacity: String(s.opacity) }
  if (s.position.includes('top')) style.top = margin
  if (s.position.includes('bottom')) style.bottom = margin
  if (s.position.includes('left')) style.left = margin
  if (s.position.includes('right')) style.right = margin
  if (s.position === 'center') Object.assign(style, { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' })
  return style
})

function fileName(path: string) {
  return path.split(/[\\/]/).pop() || path
}

async function load() {
  const state = (await window.api.videoWatermark.getState()) as { batches: Batch[]; lastSettings: Settings }
  batches.value = state.batches
  settings.value = { ...settings.value, ...state.lastSettings }
}

async function refreshPreview() {
  window.clearTimeout(previewTimer)
  previewTimer = window.setTimeout(async () => {
    const s = settings.value
    if ((s.kind === 'text' && !s.text.trim()) || (s.kind === 'image' && !s.imagePath)) {
      previewPath.value = ''
      return
    }
    try {
      previewPath.value = ((await window.api.videoWatermark.preview({ ...s })) as { path: string }).path
    } catch {
      previewPath.value = ''
    }
  }, 300)
}

async function addFromLibrary() {
  const picked = await openAssetLibraryPicker({ type: 'video', multiple: true })
  if (picked?.length) videos.value = Array.from(new Set([...videos.value, ...picked.map((item) => item.filePath)]))
}

async function addFromDisk() {
  const picked = (await window.api.pickFiles({ multiple: true, filters: [{ name: 'Videos', extensions: ['mp4', 'mov', 'webm', 'mkv', 'm4v'] }] })) as string[]
  if (picked?.length) videos.value = Array.from(new Set([...videos.value, ...picked]))
}

async function pickImage() {
  const picked = (await window.api.pickFiles({ multiple: false, filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })) as string[]
  if (picked?.[0]) settings.value.imagePath = picked[0]
}

async function pickOutputDir() {
  const dir = (await window.api.pickDir({ title: t('ai.watermark.outputDir') })) as string | null
  if (dir) outputDir.value = dir
}

async function start() {
  if (!canStart.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const batch = (await window.api.videoWatermark.start({ videoPaths: [...videos.value], settings: { ...settings.value }, outputDir: outputDir.value || undefined, archiveToLibrary: archive.value })) as Batch
    batches.value = [batch, ...batches.value.filter((item) => item.id !== batch.id)]
    videos.value = []
  } catch (cause) {
    error.value = String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  } finally {
    busy.value = false
  }
}

async function retry(batch: Batch) {
  await window.api.videoWatermark.retryFailed(batch.id)
  await load()
}

async function remove(batch: Batch) {
  await window.api.videoWatermark.removeBatch(batch.id)
  batches.value = batches.value.filter((item) => item.id !== batch.id)
}

function openDir(path: string) {
  void window.api.shell.openPath(path)
}

watch(settings, refreshPreview, { deep: true })
onMounted(async () => {
  await load()
  void refreshPreview()
  unsubscribe = window.api.videoWatermark.onChanged((batch: Batch) => {
    const index = batches.value.findIndex((item) => item.id === batch.id)
    if (index >= 0) batches.value.splice(index, 1, batch)
    else batches.value.unshift(batch)
  })
})
onBeforeUnmount(() => unsubscribe?.())
</script>

<template>
  <main class="vg-scope vg-page wm" data-testid="video-watermark">
    <KmPageHead back :icon="Stamp" :title="t('ai.tools.items.video-batch-watermark.name')" :desc="t('ai.tools.items.video-batch-watermark.desc')" @back="router.push('/plugins')" />

    <div v-if="error" class="vg-notice vg-notice--danger">{{ error }}</div>

    <div class="km-form">
      <div class="vg-stack">
        <section class="vg-card">
          <div class="vg-card__head">
            <span class="vg-card__title">1 {{ t('ai.watermark.videos') }} <small>{{ t('ai.fields.selectedCount', { count: videos.length }) }}</small></span>
            <div class="vg-card__actions">
              <button type="button" class="vg-btn vg-btn--sm" @click="addFromLibrary"><Images :size="14" />{{ t('ai.fields.fromLibrary') }}</button>
              <button type="button" class="vg-btn vg-btn--sm" @click="addFromDisk"><FolderOpen :size="14" />{{ t('ai.fields.fromDisk') }}</button>
            </div>
          </div>
          <div v-if="videos.length" class="wm__videos">
            <div v-for="path in videos" :key="path" class="wm__video">
              <span class="vg-thumb vg-thumb--sm"><img v-if="covers[path]" :src="thumbnailUrl(covers[path], 80)" alt="" loading="lazy" @error="covers[path] = ''" /><Video v-else :size="16" /></span>
              <span class="wm__name vg-ellipsis" :title="path">{{ fileName(path) }}</span>
              <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="t('common.remove')" :aria-label="t('common.remove')" @click="videos = videos.filter((item) => item !== path)"><X :size="14" /></button>
            </div>
          </div>
          <p v-else class="vg-muted wm__empty">{{ t('ai.watermark.noVideos') }}</p>
        </section>

        <section class="vg-card">
          <div class="vg-card__head">
            <span class="vg-card__title">2 {{ t('ai.watermark.style') }}</span>
            <div class="vg-seg vg-seg--sm">
              <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.kind === 'text' }" @click="settings.kind = 'text'">{{ t('ai.watermark.kindText') }}</button>
              <button type="button" class="vg-seg__btn" :class="{ 'is-active': settings.kind === 'image' }" @click="settings.kind = 'image'">{{ t('ai.watermark.kindImage') }}</button>
            </div>
          </div>
          <div class="vg-form-grid wm__form">
            <template v-if="settings.kind === 'text'">
              <label class="vg-field"><span class="vg-field__label">{{ t('ai.watermark.text') }}<span class="vg-req">*</span></span><input v-model="settings.text" class="vg-input" maxlength="60" data-testid="watermark-text" :placeholder="t('ai.watermark.textPlaceholder')" /></label>
              <label class="vg-field"><span class="vg-field__label">{{ t('ai.watermark.color') }}</span><span class="wm__color"><input v-model="settings.color" type="color" /><span class="vg-num">{{ settings.color.toUpperCase() }}</span></span></label>
            </template>
            <div v-else class="vg-field span-all">
              <span class="vg-field__label">{{ t('ai.watermark.image') }}<span class="vg-req">*</span></span>
              <div class="wm__line">
                <button type="button" class="vg-btn" @click="pickImage"><FolderOpen :size="14" />{{ t('ai.watermark.pickImage') }}</button>
                <span class="vg-muted vg-ellipsis" :title="settings.imagePath">{{ settings.imagePath ? fileName(settings.imagePath) : t('ai.watermark.pngHint') }}</span>
              </div>
            </div>
            <div class="vg-field">
              <span class="vg-field__label">{{ t('ai.watermark.position') }}</span>
              <div class="wm__positions">
                <button v-for="position in positions" :key="position" type="button" class="vg-chip wm__position" :class="{ 'is-on': settings.position === position }" @click="settings.position = position">{{ t(`ai.watermark.positions.${position}`) }}</button>
              </div>
            </div>
            <label class="vg-field"><span class="vg-field__label wm__range">{{ t('ai.watermark.size') }}<b class="vg-num">{{ Math.round(settings.scale * 100) }}%</b></span><input v-model.number="settings.scale" type="range" min="0.05" max="0.6" step="0.01" /></label>
            <label class="vg-field"><span class="vg-field__label wm__range">{{ t('ai.watermark.opacity') }}<b class="vg-num">{{ Math.round(settings.opacity * 100) }}%</b></span><input v-model.number="settings.opacity" type="range" min="0.1" max="1" step="0.05" /></label>
            <label class="vg-field"><span class="vg-field__label wm__range">{{ t('ai.watermark.margin') }}<b class="vg-num">{{ Math.round(settings.margin * 100) }}%</b></span><input v-model.number="settings.margin" type="range" min="0" max="0.15" step="0.01" /></label>
          </div>
        </section>

        <section class="vg-card">
          <div class="vg-card__head"><span class="vg-card__title">3 {{ t('ai.watermark.output') }}</span></div>
          <div class="wm__line">
            <button type="button" class="vg-btn" @click="pickOutputDir"><FolderOpen :size="14" />{{ t('ai.watermark.outputDir') }}</button>
            <span class="vg-muted vg-ellipsis" :title="outputDir">{{ outputDir || t('ai.watermark.outputDefault') }}</span>
            <button type="button" class="vg-switch wm__switch" :class="{ 'is-on': archive }" :aria-pressed="archive" @click="archive = !archive"><span class="vg-switch__track"></span>{{ t('ai.watermark.archive') }}</button>
          </div>
        </section>
      </div>

      <aside class="wm__side">
        <section class="vg-card">
          <div class="vg-card__head"><span class="vg-card__title">{{ t('ai.watermark.preview') }} <small v-if="previewBg">{{ ut('k_lay_tools_preview_first') }}</small></span></div>
          <div class="wm__frame">
            <!-- 用第一个选中视频的画面做底，水印叠在真实画面上 -->
            <img v-if="previewBg" class="wm__bg" :src="thumbnailUrl(previewBg, 640)" alt="" @error="covers[videos[0]] = ''" />
            <img v-if="previewPath" class="wm__mark" :src="localMediaUrl(previewPath)" :style="previewStyle" alt="" />
            <span v-else class="wm__frame-empty">{{ t('ai.watermark.previewEmpty') }}</span>
          </div>
        </section>
        <section class="vg-card">
          <div class="vg-card__head"><span class="vg-card__title">{{ t('ai.watermark.history') }}</span></div>
          <div v-for="batch in batches" :key="batch.id" class="wm__batch">
            <div class="wm__batch-head">
              <strong class="vg-num">{{ new Date(batch.createdAt).toLocaleString() }}</strong>
              <span class="vg-muted vg-num">{{ batch.items.filter((item) => item.status === 'done').length }}/{{ batch.items.length }}</span>
              <span class="vg-toolbar__spacer"></span>
              <button v-if="batch.items.some((item) => item.status === 'failed')" type="button" class="vg-icon-btn vg-icon-btn--sm" :title="t('ai.watermark.retry')" @click="retry(batch)"><RotateCcw :size="14" /></button>
              <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="t('ai.watermark.openDir')" @click="openDir(batch.outputDir)"><FolderOpen :size="14" /></button>
              <button v-need="['create','exportDelete']" type="button" class="vg-icon-btn vg-icon-btn--sm" :title="t('ai.watermark.removeBatch')" @click="remove(batch)"><Trash2 :size="14" /></button>
            </div>
            <div v-for="item in batch.items" :key="item.id" class="wm__item">
              <CheckCircle2 v-if="item.status === 'done'" :size="14" class="wm__ok" />
              <XCircle v-else-if="item.status === 'failed'" :size="14" class="wm__err" />
              <Loader2 v-else :size="14" :class="{ 'vg-spin': item.status === 'running' }" />
              <span class="vg-ellipsis" :title="item.error || item.outputPath || item.sourcePath">{{ fileName(item.sourcePath) }}</span>
              <small v-if="item.error" class="wm__err vg-ellipsis" :title="item.error">{{ item.error }}</small>
            </div>
          </div>
          <p v-if="!batches.length" class="vg-muted wm__empty">{{ t('ai.watermark.noHistory') }}</p>
        </section>
      </aside>
    </div>

    <ToolActionBar :ok="doneText" :lack="lackText">
      <button type="button" class="vg-btn vg-btn--primary vg-btn--lg" data-testid="watermark-start" :disabled="!canStart || busy" @click="start"><Loader2 v-if="busy" :size="16" class="vg-spin" /><Play v-else :size="16" />{{ t('ai.watermark.start', { count: videos.length }) }}</button>
    </ToolActionBar>
  </main>
</template>

<style scoped>
.wm input[type='range'] { width: 100%; accent-color: var(--km-brand); }
.wm__empty { margin: 0; padding: 8px 0; font-size: 13px; }
.wm__videos { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; max-height: 270px; overflow: auto; }
.wm__video { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 6px 8px 6px 6px; border: 1px solid var(--km-line); border-radius: var(--km-radius-md); font-size: 13px; }
.wm__video .vg-thumb img { width: 100%; height: 100%; object-fit: cover; }
.wm__name { flex: 1; min-width: 0; color: var(--km-text); font-weight: 500; }
.wm__form { gap: 18px 28px; }
.wm__color { display: flex; align-items: center; gap: 10px; height: var(--km-control-md); color: var(--km-body); font-size: 13px; }
.wm__color input { width: 52px; height: 32px; padding: 3px; border: 1px solid var(--km-control); border-radius: var(--km-radius-md); background: var(--km-canvas); cursor: pointer; }
.wm__positions { display: flex; flex-wrap: wrap; gap: 8px; }
.wm__position { height: var(--km-control-sm); padding: 0 12px; font-size: 13px; }
.wm__range { display: flex; justify-content: space-between; }
.wm__range b { color: var(--km-text); font-weight: 500; }
.wm__line { display: flex; align-items: center; gap: 10px; min-width: 0; font-size: 13px; }
.wm__line .vg-btn { flex-shrink: 0; }
.wm__switch { flex-shrink: 0; margin-left: auto; }
.wm__side { display: grid; gap: 12px; min-width: 0; }
.wm__frame { position: relative; aspect-ratio: 9 / 16; height: 372px; max-width: 100%; margin: 0 auto; border-radius: var(--km-radius-md); overflow: hidden; background: var(--km-canvas); }
.wm__mark { position: absolute; height: auto; }
.wm__bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.wm__frame-empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 20px; text-align: center; color: var(--km-muted); font-size: 13px; }
.wm__batch { padding: 8px 0; border-top: 1px solid var(--km-line); }
.wm__batch:first-of-type { border-top: 0; }
.wm__batch-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; font-size: 13px; }
.wm__batch-head strong { font-weight: 600; white-space: nowrap; }
.wm__item { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 2px 6px; align-items: center; padding: 2px 0; font-size: 12px; }
.wm__item small { grid-column: 2; }
.wm__ok { color: var(--km-success); }
.wm__err { color: var(--km-danger); }
@media (max-width: 1360px) { .wm__side { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; } }
@media (max-width: 760px) { .wm__side, .wm__form { grid-template-columns: minmax(0, 1fr); } .wm__line { flex-wrap: wrap; } .wm__switch { margin-left: 0; } }
</style>
