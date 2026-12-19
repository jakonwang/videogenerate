<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { Cloud, CloudOff, Copy, CopyPlus, Crop, ExternalLink, Eye, FolderInput, FolderOpen, HardDrive, Image as ImageIcon, Images, Link, Pencil, Play, Trash2, Video } from 'lucide-vue-next'
import type { AssetFolder, LibraryAsset } from '../../../../../shared/assetLibrary'
import { assetFileUrl, fileExtension, formatBytes, formatDateTime, formatDuration } from './assetFormat'

const props = defineProps<{
  selected: LibraryAsset[]
  thumbnails: Record<string, string>
  folderPath: (folderId: string | null | undefined) => AssetFolder[]
  library: { count: number; images: number; videos: number; size: number; backedUp: number }
}>()
const emit = defineEmits<{
  preview: [asset: LibraryAsset]
  edit: [asset: LibraryAsset]
  rename: [asset: LibraryAsset]
  open: [asset: LibraryAsset]
  reveal: [asset: LibraryAsset]
  copyPath: [asset: LibraryAsset]
  copyLink: [asset: LibraryAsset]
  openFolder: [folderId: string | null]
  move: []
  duplicate: []
  remove: []
}>()

const single = computed(() => (props.selected.length === 1 ? props.selected[0] : null))
const totalSize = computed(() => props.selected.reduce((sum, item) => sum + item.size, 0))
const dims = ref('')
const duration = ref('')

watch(() => single.value?.id, () => { dims.value = ''; duration.value = '' })

function onImageLoad(event: Event) {
  const img = event.target as HTMLImageElement
  dims.value = `${img.naturalWidth} × ${img.naturalHeight} px`
}
function onVideoMeta(event: Event) {
  const video = event.target as HTMLVideoElement
  if (video.videoWidth) dims.value = `${video.videoWidth} × ${video.videoHeight} px`
  duration.value = formatDuration(video.duration)
}

const location = computed(() => (single.value ? props.folderPath(single.value.folderId) : []))
const usage = computed(() => Object.entries(single.value?.pluginUsage || {}).filter(([, status]) => status === 'used').length)
const backupRate = computed(() => (props.library.count ? Math.round((props.library.backedUp / props.library.count) * 100) : 0))
</script>

<template>
  <aside class="inspector" :aria-label="ut('k_e3d100b9d866')">
    <!-- Single asset -->
    <template v-if="single">
      <div class="inspector__media" :class="{ 'is-video': single.type === 'video' }">
        <img v-if="single.type === 'image'" :key="single.id" :src="assetFileUrl(single.filePath)" :alt="single.name" draggable="false" @load="onImageLoad" @dblclick="emit('preview', single)" />
        <video v-else :key="single.id" :src="assetFileUrl(single.filePath)" :poster="thumbnails[single.id]" muted controls preload="metadata" @loadedmetadata="onVideoMeta" />
      </div>

      <div class="inspector__head">
        <div class="inspector__name">
          <strong :title="single.name">{{ single.name }}</strong>
          <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="ut('k_0cdb35994658')" @click="emit('rename', single)"><Pencil :size="14" /></button>
        </div>
        <div class="inspector__tags">
          <span class="vg-pill" :class="single.type === 'image' ? 'vg-pill--blue' : 'vg-pill--violet'">
            <ImageIcon v-if="single.type === 'image'" :size="12" /><Video v-else :size="12" />{{ single.type === 'image' ? ut('k_be8da62ea113') : ut('k_fa4e33b69853') }}
          </span>
          <span class="vg-pill">{{ fileExtension(single) }}</span>
          <span v-if="single.qiniuUrl" class="vg-pill vg-pill--accent"><Cloud :size="12" />{{ ut('k_1138d2cd5e43') }}</span>
          <span v-else-if="single.qiniuError" class="vg-pill vg-pill--red" :title="single.qiniuError"><CloudOff :size="12" />{{ ut('k_cc8102acb2fe') }}</span>
        </div>
      </div>

      <div class="inspector__quick">
        <button type="button" class="vg-btn vg-btn--primary vg-btn--sm" @click="emit('preview', single)"><Play v-if="single.type === 'video'" :size="14" /><Eye v-else :size="14" />{{ single.type === 'video' ? ut('k_21925350deba') : ut('k_de61aa8e1cbc') }}</button>
        <button v-if="single.type === 'image'" type="button" class="vg-btn vg-btn--sm" @click="emit('edit', single)"><Crop :size="14" />{{ ut('k_a7f814c0a40d') }}</button>
        <button type="button" class="vg-btn vg-btn--sm" @click="emit('move')"><FolderInput :size="14" />{{ ut('k_591f3aa55fda') }}</button>
      </div>

      <dl class="inspector__info">
        <div><dt>{{ ut('k_94a6711f2408') }}</dt><dd>{{ dims || '—' }}</dd></div>
        <div v-if="single.type === 'video'"><dt>{{ ut('k_29d0552d2e4c') }}</dt><dd>{{ duration || '—' }}</dd></div>
        <div><dt>{{ ut('k_fd20702c73d1') }}</dt><dd>{{ formatBytes(single.size) }}</dd></div>
        <div><dt>{{ ut('k_c63f79e6361e') }}</dt><dd>{{ single.source === 'mobile' ? ut('k_04f0b4c1f0c2') : ut('k_083d3f341326') }}</dd></div>
        <div><dt>{{ ut('k_e5df60a57065') }}</dt><dd>{{ formatDateTime(single.createdAt) }}</dd></div>
        <div>
          <dt>{{ ut('k_88c34452cc46') }}</dt>
          <dd class="inspector__path">
            <button type="button" @click="emit('openFolder', null)">{{ ut('k_885200aa7cf4') }}</button>
            <template v-for="folder in location" :key="folder.id"><span>/</span><button type="button" @click="emit('openFolder', folder.id)">{{ folder.name }}</button></template>
          </dd>
        </div>
        <div><dt>{{ ut('k_e819520d145c') }}</dt><dd>{{ usage ? ut('k_100a57238e4f', [usage]) : ut('k_13cec83596e0') }}</dd></div>
      </dl>

      <div class="inspector__links">
        <button type="button" @click="emit('open', single)"><ExternalLink :size="14" />{{ ut('k_fc63353ff231') }}</button>
        <button type="button" @click="emit('reveal', single)"><FolderOpen :size="14" />{{ ut('k_1213bb4b8d53') }}</button>
        <button type="button" @click="emit('copyPath', single)"><Copy :size="14" />{{ ut('k_fcc7a68fe6ca') }}</button>
        <button v-if="single.qiniuUrl" type="button" @click="emit('copyLink', single)"><Link :size="14" />{{ ut('k_740fd72babee') }}</button>
        <button type="button" @click="emit('duplicate')"><CopyPlus :size="14" />{{ ut('k_7a3326b9b0fd') }}</button>
        <button type="button" class="danger" @click="emit('remove')"><Trash2 :size="14" />{{ ut('k_298cbe31d354') }}</button>
      </div>
    </template>

    <!-- Multiple assets -->
    <template v-else-if="selected.length > 1">
      <div class="inspector__stack">
        <div v-for="(item, index) in selected.slice(0, 3)" :key="item.id" class="inspector__stack-card" :style="{ '--i': index }">
          <img v-if="thumbnails[item.id]" :src="thumbnails[item.id]" alt="" draggable="false" />
          <ImageIcon v-else :size="26" />
        </div>
      </div>
      <div class="inspector__multi">
        <strong>{{ ut('k_ffbbdd5dc998', [selected.length]) }}</strong>
        <span>{{ ut('k_703a9efee64a', [selected.filter((item) => item.type === 'image').length, selected.filter((item) => item.type === 'video').length, formatBytes(totalSize)]) }}</span>
      </div>
      <div class="inspector__links">
        <button type="button" @click="emit('move')"><FolderInput :size="14" />{{ ut('k_32eadae2712e') }}</button>
        <button type="button" @click="emit('duplicate')"><CopyPlus :size="14" />{{ ut('k_7a3326b9b0fd') }}</button>
        <button type="button" class="danger" @click="emit('remove')"><Trash2 :size="14" />{{ ut('k_298cbe31d354') }}</button>
      </div>
    </template>

    <!-- Nothing selected: library overview -->
    <template v-else>
      <div class="inspector__empty">
        <div class="inspector__empty-icon"><Images :size="26" /></div>
        <strong>{{ ut('k_167a23cd3793') }}</strong>
        <span>{{ ut('k_9ea6cee15abd') }}</span>
      </div>
      <div class="inspector__overview">
        <div class="inspector__overview-title"><HardDrive :size="14" />{{ ut('k_6fd6dd9ee390') }}</div>
        <dl class="inspector__info">
          <div><dt>{{ ut('k_13f6101bcbd6') }}</dt><dd>{{ library.count }}</dd></div>
          <div><dt>{{ ut('k_be8da62ea113') }}</dt><dd>{{ library.images }}</dd></div>
          <div><dt>{{ ut('k_fa4e33b69853') }}</dt><dd>{{ library.videos }}</dd></div>
          <div><dt>{{ ut('k_b498db17f203') }}</dt><dd>{{ formatBytes(library.size) }}</dd></div>
        </dl>
        <div class="inspector__meter">
          <div class="inspector__meter-head"><span>{{ ut('k_c40559250b32') }}</span><strong>{{ backupRate }}%</strong></div>
          <div class="vg-progress"><div class="vg-progress__bar"><div class="vg-progress__fill" :style="{ width: `${backupRate}%` }" /></div></div>
          <small>{{ ut('k_d1d6d684a9f0', [library.backedUp, library.count]) }}</small>
        </div>
      </div>
    </template>
  </aside>
</template>

<style scoped>
.inspector { display: flex; flex-direction: column; gap: 16px; min-height: 0; padding: 14px; overflow-y: auto; }
.inspector > * { flex-shrink: 0; }
.inspector__media { position: relative; display: grid; place-items: center; aspect-ratio: 4 / 3; overflow: hidden; border: 1px solid var(--theme-border); border-radius: var(--vg-radius); background: var(--km-raised); }
.inspector__media img { max-width: 100%; max-height: 100%; object-fit: contain; cursor: zoom-in; }
.inspector__media video { width: 100%; height: 100%; object-fit: contain; background: #000; }
.inspector__head { display: flex; flex-direction: column; gap: 8px; }
.inspector__name { display: flex; align-items: flex-start; gap: 6px; }
.inspector__name strong { flex: 1; min-width: 0; font-size: 14px; font-weight: 700; line-height: 1.45; word-break: break-all; }
.inspector__tags { display: flex; flex-wrap: wrap; gap: 6px; }
.inspector__tags .vg-pill { gap: 4px; }
.inspector__quick { display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); gap: 6px; }
.inspector__info { display: flex; flex-direction: column; margin: 0; border-top: 1px solid var(--theme-divider); }
.inspector__info > div { display: flex; align-items: baseline; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--theme-divider); font-size: 12px; }
.inspector__info dt { width: 64px; flex-shrink: 0; color: var(--theme-text-muted); }
.inspector__info dd { flex: 1; min-width: 0; margin: 0; color: var(--theme-text); font-variant-numeric: tabular-nums; text-align: right; overflow-wrap: anywhere; }
.inspector__path { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px; }
.inspector__path span { color: var(--theme-text-muted); }
.inspector__path button { padding: 0 2px; border: 0; background: transparent; color: var(--km-brand-text); font-size: 12px; cursor: pointer; }
.inspector__path button:hover { text-decoration: underline; }
.inspector__links { display: flex; flex-direction: column; gap: 2px; }
.inspector__links button { display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--theme-text-secondary); font-size: 12px; text-align: left; cursor: pointer; transition: background .12s, color .12s; }
.inspector__links button svg { color: var(--theme-text-muted); }
.inspector__links button:hover { background: var(--theme-panel-soft); color: var(--theme-text); }
.inspector__links button:hover svg { color: var(--km-brand-text); }
.inspector__links button.danger, .inspector__links button.danger svg { color: var(--vg-red); }
.inspector__links button.danger:hover { background: color-mix(in srgb, var(--vg-red) 10%, transparent); }

.inspector__stack { position: relative; height: 170px; margin: 6px 0 0; }
.inspector__stack-card { position: absolute; left: 50%; top: 8px; display: grid; place-items: center; width: 150px; height: 150px; overflow: hidden; border: 2px solid var(--theme-panel); border-radius: 12px; background: var(--theme-panel-soft); color: var(--theme-text-muted); box-shadow: var(--theme-shadow-float); transform: translateX(calc(-50% + (var(--i) - 1) * 26px)) rotate(calc((var(--i) - 1) * 6deg)); }
.inspector__stack-card:nth-child(2) { z-index: 2; }
.inspector__stack-card img { width: 100%; height: 100%; object-fit: cover; }
.inspector__multi { display: flex; flex-direction: column; align-items: center; gap: 4px; text-align: center; }
.inspector__multi strong { font-size: 16px; }
.inspector__multi span { font-size: 12px; color: var(--theme-text-muted); }

.inspector__empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 26px 8px 8px; text-align: center; }
.inspector__empty-icon { display: grid; place-items: center; width: 56px; height: 56px; border-radius: 16px; background: var(--vg-accent-soft); border: 1px solid var(--vg-accent-line); color: var(--km-brand-text); }
.inspector__empty strong { font-size: 14px; }
.inspector__empty span { font-size: 12px; line-height: 1.6; color: var(--theme-text-muted); }
.inspector__overview { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--theme-border); border-radius: var(--vg-radius); background: var(--theme-panel-soft); }
.inspector__overview .inspector__info { border-top: 0; }
.inspector__overview .inspector__info > div:last-child { border-bottom: 0; }
.inspector__overview-title { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: var(--theme-text-secondary); }
.inspector__overview-title svg { color: var(--km-brand-text); }
.inspector__meter { display: flex; flex-direction: column; gap: 6px; }
.inspector__meter-head { display: flex; justify-content: space-between; font-size: 12px; color: var(--theme-text-muted); }
.inspector__meter-head strong { color: var(--theme-text); font-variant-numeric: tabular-nums; }
.inspector__meter small { font-size: 12px; color: var(--theme-text-muted); }
</style>
