<script setup lang="ts">
/** 图文里看大图：左右翻看，选图时可以直接选这张。index 为 null 时不显示。 */
import { computed, onBeforeUnmount, watch } from "vue";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-vue-next";
import { ut } from "@/lib/uiText";
import { previewSrc } from "../../views/TiktokCreativeStudioView.helpers";

const props = defineProps<{ photos: Array<{ path: string; label?: string; note?: string }>; index: number | null; picked?: string[]; room?: number }>();
const emit = defineEmits<{ (e: "update:index", index: number | null): void; (e: "toggle", path: string): void }>();

const photo = computed(() => (props.index === null ? null : props.photos[props.index] || null));
const isPicked = computed(() => Boolean(photo.value && props.picked?.includes(photo.value.path)));
const full = computed(() => Boolean(props.picked && props.room !== undefined && props.picked.length >= props.room));

function go(offset: number) {
  const count = props.photos.length;
  if (props.index !== null && count > 1) emit("update:index", (props.index + offset + count) % count);
}
// 抢在下面的窗口前处理按键，按 Esc 只关大图
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") emit("update:index", null);
  else if (event.key === "ArrowLeft") go(-1);
  else if (event.key === "ArrowRight") go(1);
  else return;
  event.preventDefault();
  event.stopImmediatePropagation();
}
watch(() => Boolean(photo.value), (shown) => {
  if (shown) window.addEventListener("keydown", onKey, true);
  else window.removeEventListener("keydown", onKey, true);
}, { immediate: true });
onBeforeUnmount(() => window.removeEventListener("keydown", onKey, true));
</script>

<template>
  <div v-if="photo && index !== null" class="vg-scope vg-backdrop" @click.self="emit('update:index', null)">
    <section class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" :aria-label="ut('k_c5d7f819baf3')" data-testid="photo-zoom">
      <header class="vg-dialog__head">
        <div class="pz__title">
          <b>{{ photo.label || ut('k_photo_images') }}</b><span class="vg-count">{{ index + 1 }}/{{ photos.length }}</span>
          <span v-if="photo.note" class="pz__note">{{ photo.note }}</span>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" data-testid="photo-zoom-close" @click="emit('update:index', null)"><X :size="18" /></button>
      </header>
      <div class="pz__stage">
        <button type="button" class="vg-icon-btn" :disabled="photos.length < 2" :aria-label="ut('k_8d182f29f67b')" :title="ut('k_8d182f29f67b')" @click="go(-1)"><ChevronLeft :size="20" /></button>
        <img :key="photo.path" :src="previewSrc(photo.path)" :alt="photo.label || ''" draggable="false" />
        <button type="button" class="vg-icon-btn" :disabled="photos.length < 2" :aria-label="ut('k_df488e55d1e3')" :title="ut('k_df488e55d1e3')" data-testid="photo-zoom-next" @click="go(1)"><ChevronRight :size="20" /></button>
      </div>
      <footer v-if="picked" class="vg-dialog__foot">
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" :class="{ 'vg-btn--primary': !isPicked }" :disabled="!isPicked && full" data-testid="photo-zoom-pick" @click="emit('toggle', photo.path)"><Check v-if="!isPicked" :size="15" />{{ isPicked ? ut('k_f02e9439542f') : ut('k_photo_pick_this') }}</button>
        </div>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.pz__title { min-width: 0; display: flex; align-items: center; gap: var(--km-space-8); font-size: 14px; color: var(--km-text); }
.pz__title b { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pz__note { font-size: 13px; color: var(--km-warning); }
.pz__stage { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--km-space-12); height: calc(100vh - 230px); min-height: 240px; padding: var(--km-space-16); background: var(--km-canvas); }
.pz__stage img { width: 100%; height: 100%; min-height: 0; object-fit: contain; user-select: none; }
</style>
