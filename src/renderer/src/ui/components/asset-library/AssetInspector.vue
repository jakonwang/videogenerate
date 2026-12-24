<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, ref, watch } from 'vue'
import { Cloud, CloudOff, Copy, CopyPlus, Crop, ExternalLink, Eye, FolderInput, FolderOpen, Image as ImageIcon, Link, Pencil, Play, Trash2, Video, X } from 'lucide-vue-next'
import type { AssetFolder, LibraryAsset } from '../../../../../shared/assetLibrary'
import KmMenu from '../km/KmMenu.vue'
import { assetFileUrl, fileExtension, formatBytes, formatDateTime, formatDuration } from './assetFormat'

const props = defineProps<{
  selected: LibraryAsset[]
  thumbnails: Record<string, string>
  folderPath: (folderId: string | null | undefined) => AssetFolder[]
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
  close: []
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
</script>

<template>
  <aside class="inspector" :aria-label="ut('k_e3d100b9d866')">
    <!-- Single asset -->
    <template v-if="single">
      <div class="inspector__name">
        <strong :title="single.name">{{ single.name }}</strong>
        <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="ut('k_0cdb35994658')" @click="emit('rename', single)"><Pencil :size="14" /></button>
        <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="ut('k_617db2ea6f33')" :aria-label="ut('k_617db2ea6f33')" @click="emit('close')"><X :size="15" /></button>
      </div>
      <div class="inspector__media" :class="{ 'is-video': single.type === 'video' }">
        <img v-if="single.type === 'image'" :key="single.id" :src="assetFileUrl(single.filePath)" :alt="single.name" draggable="false" @load="onImageLoad" @dblclick="emit('preview', single)" />
        <video v-else :key="single.id" :src="assetFileUrl(single.filePath)" :poster="thumbnails[single.id]" muted controls preload="metadata" @loadedmetadata="onVideoMeta" />
      </div>

      <div class="inspector__tags">
        <span class="vg-pill vg-pill--blue">
          <ImageIcon v-if="single.type === 'image'" :size="12" /><Video v-else :size="12" />{{ single.type === 'image' ? ut('k_be8da62ea113') : ut('k_fa4e33b69853') }}
        </span>
        <span class="vg-pill">{{ fileExtension(single) }}</span>
        <span v-if="single.qiniuUrl" class="vg-pill vg-pill--accent"><Cloud :size="12" />{{ ut('k_1138d2cd5e43') }}</span>
        <span v-else-if="single.qiniuError" class="vg-pill vg-pill--red" :title="single.qiniuError"><CloudOff :size="12" />{{ ut('k_cc8102acb2fe') }}</span>
      </div>

      <div class="inspector__quick">
        <button type="button" class="vg-btn vg-btn--sm" @click="emit('preview', single)"><Play v-if="single.type === 'video'" :size="14" /><Eye v-else :size="14" />{{ single.type === 'video' ? ut('k_21925350deba') : ut('k_de61aa8e1cbc') }}</button>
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

      <div class="inspector__foot">
        <button type="button" class="vg-btn vg-btn--sm" @click="emit('reveal', single)"><FolderOpen :size="14" />{{ ut('k_1213bb4b8d53') }}</button>
        <KmMenu sm up testid="asset-inspector-more">
          <button type="button" @click="emit('open', single)"><ExternalLink :size="14" />{{ ut('k_fc63353ff231') }}</button>
          <button type="button" @click="emit('copyPath', single)"><Copy :size="14" />{{ ut('k_fcc7a68fe6ca') }}</button>
          <button v-if="single.qiniuUrl" type="button" @click="emit('copyLink', single)"><Link :size="14" />{{ ut('k_740fd72babee') }}</button>
          <button type="button" @click="emit('duplicate')"><CopyPlus :size="14" />{{ ut('k_7a3326b9b0fd') }}</button>
          <button type="button" class="danger" @click="emit('remove')"><Trash2 :size="14" />{{ ut('k_298cbe31d354') }}</button>
        </KmMenu>
      </div>
    </template>

    <!-- Multiple assets -->
    <template v-else>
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
  </aside>
</template>

<style scoped>
.inspector { display: flex; flex-direction: column; gap: 12px; min-height: 0; padding: 14px; overflow-y: auto; }
.inspector > * { flex-shrink: 0; }
.inspector__media { position: relative; display: grid; place-items: center; aspect-ratio: 4 / 3; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-lg); background: var(--km-raised); }
.inspector__media img { max-width: 100%; max-height: 100%; object-fit: contain; cursor: zoom-in; }
.inspector__media video { width: 100%; height: 100%; object-fit: contain; background: var(--km-canvas); }
.inspector__name { display: flex; align-items: flex-start; gap: 6px; }
.inspector__name strong { flex: 1; min-width: 0; font-size: 14px; font-weight: 700; line-height: 1.45; word-break: break-all; }
.inspector__tags { display: flex; flex-wrap: wrap; gap: 6px; }
.inspector__tags .vg-pill { gap: 4px; }
.inspector__quick { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.inspector__quick .vg-btn { padding: 0 6px; }
.inspector__info { display: flex; flex-direction: column; margin: 0; }
.inspector__info > div { display: flex; align-items: baseline; gap: 12px; padding: 6px 0; font-size: 13px; }
.inspector__info dt { width: 64px; flex-shrink: 0; color: var(--km-muted); }
.inspector__info dd { flex: 1; min-width: 0; margin: 0; color: var(--km-text); font-variant-numeric: tabular-nums; text-align: right; overflow-wrap: anywhere; }
.inspector__path { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 2px; }
.inspector__path span { color: var(--km-muted); }
.inspector__path button { padding: 0 2px; border: 0; background: transparent; color: var(--km-brand-text); font-size: 12px; cursor: pointer; }
.inspector__path button:hover { text-decoration: underline; }
.inspector__foot { display: flex; gap: 6px; margin-top: auto; }
.inspector__foot > .vg-btn { flex: 1; }
.inspector__links { display: flex; flex-direction: column; gap: 2px; }
.inspector__links button { display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--km-body); font-size: 12px; text-align: left; cursor: pointer; transition: background .12s, color .12s; }
.inspector__links button svg { color: var(--km-muted); }
.inspector__links button:hover { background: var(--km-raised); color: var(--km-text); }
.inspector__links button:hover svg { color: var(--km-brand-text); }
.inspector__links button.danger, .inspector__links button.danger svg { color: var(--km-danger); }
.inspector__links button.danger:hover { background: color-mix(in srgb, var(--km-danger) 10%, transparent); }

.inspector__stack { position: relative; height: 170px; margin: 6px 0 0; }
.inspector__stack-card { position: absolute; left: 50%; top: 8px; display: grid; place-items: center; width: 150px; height: 150px; overflow: hidden; border: 2px solid var(--km-panel); border-radius: 12px; background: var(--km-raised); color: var(--km-muted); box-shadow: var(--km-shadow); transform: translateX(calc(-50% + (var(--i) - 1) * 26px)) rotate(calc((var(--i) - 1) * 6deg)); }
.inspector__stack-card:nth-child(2) { z-index: 2; }
.inspector__stack-card img { width: 100%; height: 100%; object-fit: cover; }
.inspector__multi { display: flex; flex-direction: column; align-items: center; gap: 4px; text-align: center; }
.inspector__multi strong { font-size: 16px; }
.inspector__multi span { font-size: 12px; color: var(--km-muted); }
</style>
