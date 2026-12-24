<script setup lang="ts">
/** 参考图：已选的缩略图 + 上传格 + 从素材库 / 换景图选；整块都能拖图片进来（图生视频、Muse创意室共用） */
import { ref } from 'vue'
import { AlertTriangle, FolderOpen, ImagePlus, Images, X } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { ut } from '@/lib/uiText'

const props = defineProps<{ paths: string[]; missing?: string[]; missingText?: string; removeText: string; pickTestid?: string; sceneTestid?: string }>()
const emit = defineEmits<{ pick: []; library: []; scene: []; remove: [path: string]; dropped: [event: DragEvent] }>()
const over = ref(false)
const name = (path: string) => path.split(/[\\/]/).pop() || path
const gone = (path: string) => Boolean(props.missing?.includes(path))
function drop(event: DragEvent) {
  over.value = false
  emit('dropped', event)
}
/** 在里面的小图之间移动时不算离开 */
function leave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) over.value = false
}
</script>

<template>
  <div class="refs" @dragover.prevent="over = true" @dragleave="leave" @drop.prevent="drop">
    <figure v-for="path in paths" :key="path" class="refs__item" :class="{ 'is-missing': gone(path) }" :title="path">
      <span v-if="gone(path)" class="refs__missing"><AlertTriangle :size="16" />{{ missingText }}</span>
      <img v-else :src="thumbnailUrl(path, 160)" :alt="name(path)" loading="lazy" decoding="async" />
      <button type="button" class="refs__remove" :title="removeText" :aria-label="`${removeText} ${name(path)}`" @click="emit('remove', path)"><X :size="12" /></button>
    </figure>
    <button type="button" class="refs__add" :class="{ 'is-over': over, 'is-wide': !paths.length }" :data-testid="pickTestid" @click="emit('pick')">
      <ImagePlus :size="22" /><span>{{ ut('k_lay_video_upload_ref') }}</span><small v-if="!paths.length">{{ ut('k_lay_video_ref_tip') }}</small>
    </button>
    <div class="refs__more">
      <button type="button" class="vg-btn" @click="emit('library')"><FolderOpen :size="15" />{{ ut('k_lay_video_from_library') }}</button>
      <button type="button" class="vg-btn" :data-testid="sceneTestid" @click="emit('scene')"><Images :size="15" />{{ ut('k_lay_video_from_scene') }}</button>
    </div>
  </div>
</template>

<style scoped>
.refs { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.refs__item, .refs__add { width: 104px; height: 138px; border-radius: var(--km-radius-md); }
.refs__item { position: relative; margin: 0; overflow: hidden; background: var(--km-raised); }
.refs__item img { width: 100%; height: 100%; object-fit: cover; }
.refs__item.is-missing { border: 1px solid var(--km-danger); }
.refs__missing { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; height: 100%; padding: 8px; color: var(--km-danger); font-size: 12px; text-align: center; }
.refs__remove { position: absolute; top: 6px; right: 6px; display: grid; place-items: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 50%; background: color-mix(in srgb, var(--km-canvas) 78%, transparent); color: var(--km-text); cursor: pointer; }
.refs__remove:hover { background: var(--km-danger-bg); color: var(--km-danger); }
.refs__add { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; min-width: 124px; padding: 10px; border: 1px dashed var(--km-control); background: none; color: var(--km-body); font-size: 13px; cursor: pointer; }
.refs__add small { color: var(--km-muted); font-size: 12px; }
.refs__add.is-wide { flex: 1 1 260px; max-width: 420px; }
.refs__add:hover, .refs__add.is-over { border-color: var(--km-brand); color: var(--km-brand-text); }
.refs__more { display: flex; flex-direction: column; gap: 10px; }
.refs__more .vg-btn { justify-content: flex-start; }
</style>
