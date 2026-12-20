<script setup lang="ts">
/** 缺图帮我出：选拍法和张数就能出；出图要求收在按钮里，想改的人用中文改。关掉窗口后台接着出。 */
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { Camera, Info, LoaderCircle, RotateCcw, SlidersHorizontal, Sparkles, Trash2, X } from "lucide-vue-next";
import { ut } from "@/lib/uiText";
import { previewSrc } from "../../views/TiktokCreativeStudioView.helpers";
import { PHOTO_SHOT_KINDS, type PhotoShot, type PhotoShotKind, type PhotoShotsState, type PhotoShotStyle } from "../../../../../shared/photoShots";
import PhotoZoom from "./PhotoZoom.vue";

const props = defineProps<{ open: boolean; product: { id: string; name: string } | null }>();
const emit = defineEmits<{ (e: "close"): void }>();

const KIND_TEXT: Record<PhotoShotKind, string> = { wear: "k_photo_shot_wear", hold: "k_photo_shot_hold", life: "k_photo_shot_life" };
const FIELDS: Array<{ key: keyof PhotoShotStyle; label: string; rows: number }> = [
  { key: "look", label: "k_photo_shot_look", rows: 6 },
  { key: "wear", label: "k_photo_shot_wear_scene", rows: 3 },
  { key: "hold", label: "k_photo_shot_hold_scene", rows: 3 },
  { key: "life", label: "k_photo_shot_life_scene", rows: 3 },
];
const state = ref<PhotoShotsState | null>(null);
const kinds = ref<PhotoShotKind[]>([...PHOTO_SHOT_KINDS]);
const each = ref(1);
const editing = ref(false);
const draft = reactive<PhotoShotStyle>({ look: "", wear: "", hold: "", life: "" });
const busy = ref(false);
const error = ref("");
let timer: number | undefined;
let session = 0;

const message = (e: unknown) => String((e as Error)?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const total = computed(() => kinds.value.length * each.value);
const isWorking = (shot: PhotoShot) => shot.status === "pending" || shot.status === "running";
const working = computed(() => (state.value?.shots || []).filter(isWorking).length);
const changed = computed(() => Boolean(state.value && FIELDS.some(({ key }) => draft[key].trim() !== state.value!.style[key])));
const isDefault = computed(() => Boolean(state.value && FIELDS.every(({ key }) => draft[key].trim() === state.value!.defaults[key])));

async function load() {
  const id = session;
  window.clearTimeout(timer);
  if (!props.open || !props.product) return;
  try {
    const next = await window.api.tiktokPublisher.photoShots(props.product.id);
    if (id !== session) return;
    state.value = next;
    if (next.shots.some(isWorking)) timer = window.setTimeout(load, 3000);
  } catch (e) {
    if (id === session) error.value = message(e);
  }
}
/** 看大图：按图片记，出图时列表在变也不会跳到别的图 */
const zoomPath = ref("");
const zoomPhotos = computed(() => (state.value?.shots || []).flatMap((shot) => (shot.path ? [{ path: shot.path, label: ut(KIND_TEXT[shot.kind]), note: shot.note || (shot.unchecked ? ut("k_photo_shot_unchecked") : "") }] : [])));
const zoomAt = computed({
  get: () => { const index = zoomPhotos.value.findIndex((photo) => photo.path === zoomPath.value); return index < 0 ? null : index; },
  set: (index: number | null) => { zoomPath.value = index === null ? "" : zoomPhotos.value[index]?.path || ""; },
});
watch(() => props.open, (open) => {
  zoomPath.value = "";
  session++;
  window.clearTimeout(timer);
  if (!open) return;
  state.value = null;
  error.value = "";
  editing.value = false;
  void load();
});
onBeforeUnmount(() => { session++; window.clearTimeout(timer); });

async function act(work: () => Promise<unknown>) {
  if (busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await work();
  } catch (e) {
    error.value = message(e);
  } finally {
    busy.value = false;
  }
  await load();
}
const toggle = (kind: PhotoShotKind) => {
  kinds.value = PHOTO_SHOT_KINDS.filter((item) => (item === kind ? !kinds.value.includes(item) : kinds.value.includes(item)));
};
function openEditor() {
  if (!state.value) return;
  Object.assign(draft, state.value.style);
  editing.value = true;
}
const saveStyle = () => act(async () => {
  const style = await window.api.tiktokPublisher.savePhotoShotStyle({ ...draft });
  if (state.value) state.value.style = style;
  editing.value = false;
});
const start = () => act(() => window.api.tiktokPublisher.startPhotoShots({ productId: props.product!.id, kinds: [...kinds.value], each: each.value }));
const retry = (shot: PhotoShot) => act(() => window.api.tiktokPublisher.retryPhotoShot(shot.id));
const remove = (shot: PhotoShot) => act(() => window.api.tiktokPublisher.removePhotoShot(shot.id));
</script>

<template>
  <div v-if="open && product" class="vg-scope vg-backdrop">
    <section class="vg-dialog vg-dialog--wide" role="dialog" aria-modal="true" aria-labelledby="psd-title" data-testid="photo-shots-dialog" @keydown.esc.stop="emit('close')">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Camera :size="20" /></span>
          <div>
            <h2 id="psd-title">{{ editing ? ut('k_photo_shot_style') : ut('k_photo_shot_title') }}</h2>
            <p>{{ editing ? ut('k_photo_shot_style_sub') : product.name }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div v-if="editing" class="vg-dialog__body psd__body">
        <label v-for="field in FIELDS" :key="field.key" class="psd__field">
          <span>{{ ut(field.label) }}</span>
          <textarea v-model="draft[field.key]" class="vg-textarea" :rows="field.rows" maxlength="2000" :data-testid="`photo-shots-style-${field.key}`" />
        </label>
        <p class="psd__hint"><Info :size="14" />{{ ut('k_photo_shot_fixed') }}</p>
        <p v-if="error" class="vg-field__error">{{ error }}</p>
      </div>

      <div v-else class="vg-dialog__body psd__body">
        <div class="psd__bar">
          <div class="vg-seg vg-seg--sm">
            <button v-for="kind in PHOTO_SHOT_KINDS" :key="kind" type="button" class="vg-seg__btn" :class="{ 'is-active': kinds.includes(kind) }" :aria-pressed="kinds.includes(kind)" :data-testid="`photo-shots-kind-${kind}`" @click="toggle(kind)">{{ ut(KIND_TEXT[kind]) }}</button>
          </div>
          <label class="psd__each">{{ ut('k_photo_shot_each') }}
            <select v-model.number="each" class="vg-select" data-testid="photo-shots-each"><option v-for="n in 3" :key="n" :value="n">{{ ut('k_photo_n', [n]) }}</option></select>
          </label>
          <span class="vg-toolbar__spacer" />
          <button type="button" class="vg-btn vg-btn--sm" :disabled="!state" data-testid="photo-shots-style" @click="openEditor"><SlidersHorizontal :size="14" />{{ ut('k_photo_shot_style') }}</button>
        </div>
        <p v-if="error" class="vg-field__error" data-testid="photo-shots-error">{{ error }}</p>
        <div v-if="!state" class="psd__state"><LoaderCircle v-if="!error" :size="18" class="vg-spin" /></div>
        <div v-else-if="!state.shots.length" class="vg-empty">
          <span class="vg-empty__icon"><Camera :size="24" /></span>
          <h3>{{ ut('k_photo_shot_empty') }}</h3>
          <p>{{ ut('k_photo_shot_empty_sub') }}</p>
        </div>
        <div v-else class="psd__grid">
          <article v-for="shot in state.shots" :key="shot.id" class="psd__shot" data-testid="photo-shots-item" :data-status="shot.status">
            <div class="psd__frame">
              <button v-if="shot.path" type="button" class="psd__zoom" :title="ut('k_c5d7f819baf3')" :aria-label="ut('k_c5d7f819baf3')" data-testid="photo-shots-zoom" @click="zoomPath = shot.path"><img :src="previewSrc(shot.path, 480)" alt="" loading="lazy" /></button>
              <span v-else-if="isWorking(shot)" class="psd__wait"><LoaderCircle :size="18" class="vg-spin" />{{ ut(shot.status === 'running' ? 'k_photo_shot_running' : 'k_photo_shot_pending') }}</span>
              <span v-else class="psd__wait">{{ ut('k_photo_shot_failed') }}</span>
            </div>
            <div class="psd__meta">
              <b>{{ ut(KIND_TEXT[shot.kind]) }}</b>
              <button v-if="shot.status === 'failed'" type="button" class="vg-icon-btn" :title="ut('k_photo_shot_retry')" :aria-label="ut('k_photo_shot_retry')" :disabled="busy" data-testid="photo-shots-retry" @click="retry(shot)"><RotateCcw :size="14" /></button>
              <button type="button" class="vg-icon-btn" :title="ut('k_photo_shot_remove')" :aria-label="ut('k_photo_shot_remove')" :disabled="busy" data-testid="photo-shots-remove" @click="remove(shot)"><Trash2 :size="14" /></button>
            </div>
            <p v-if="shot.note || shot.unchecked" class="psd__note" :class="{ 'is-failed': shot.status === 'failed' }" :title="shot.note">{{ shot.note || ut('k_photo_shot_unchecked') }}</p>
            <p v-else class="psd__note is-scene" :title="shot.scene">{{ shot.scene }}</p>
          </article>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <template v-if="editing">
          <button type="button" class="vg-btn vg-btn--ghost" :disabled="isDefault" data-testid="photo-shots-style-reset" @click="state && Object.assign(draft, state.defaults)"><RotateCcw :size="14" />{{ ut('k_photo_shot_reset') }}</button>
          <div class="vg-dialog__foot-actions">
            <button type="button" class="vg-btn" @click="editing = false">{{ ut('k_photo_back') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" :disabled="busy || !changed" data-testid="photo-shots-style-save" @click="saveStyle">{{ ut('k_photo_shot_save') }}</button>
          </div>
        </template>
        <template v-else>
          <span class="psd__hint"><Info :size="14" />{{ working ? ut('k_photo_shot_working', [working]) : ut('k_photo_shot_cost') }}</span>
          <div class="vg-dialog__foot-actions">
            <button type="button" class="vg-btn" data-testid="photo-shots-close" @click="emit('close')">{{ ut('k_photo_back') }}</button>
            <button type="button" class="vg-btn vg-btn--primary" :disabled="busy || !state || !total" data-testid="photo-shots-start" @click="start"><Sparkles :size="15" />{{ ut('k_photo_shot_start', [total]) }}</button>
          </div>
        </template>
      </footer>
    </section>
    <PhotoZoom v-model:index="zoomAt" :photos="zoomPhotos" />
  </div>
</template>

<style scoped>
.psd__body { display: flex; flex-direction: column; gap: var(--km-space-16); height: min(600px, calc(100vh - 220px)); overflow-y: auto; }
.psd__body > * { flex: none; }
.psd__bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--km-space-12); }
.psd__each { display: inline-flex; align-items: center; gap: var(--km-space-8); font-size: 13px; color: var(--km-body); }
.psd__each .vg-select { height: var(--km-control-sm); }
.psd__field { display: flex; flex-direction: column; gap: var(--km-space-6); font-size: 13px; color: var(--km-body); }
.psd__state { padding: var(--km-space-24); display: flex; justify-content: center; color: var(--km-muted); }
.psd__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: var(--km-space-16) var(--km-space-12); }
.psd__shot { min-width: 0; display: flex; flex-direction: column; gap: var(--km-space-4); }
.psd__frame { aspect-ratio: 9 / 16; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-canvas); }
.psd__zoom { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; cursor: zoom-in; }
.psd__frame img { display: block; width: 100%; height: 100%; object-fit: cover; }
.psd__wait { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--km-space-8); font-size: 13px; color: var(--km-muted); }
.psd__meta { display: flex; align-items: center; }
.psd__meta b { flex: 1; min-width: 0; font-size: 13px; font-weight: 500; color: var(--km-text); }
.psd__note { margin: 0; font-size: 12px; line-height: 1.5; color: var(--km-warning); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.psd__note.is-failed { color: var(--km-danger); }
.psd__note.is-scene { color: var(--km-muted); }
.psd__hint { margin: 0; display: inline-flex; align-items: center; gap: var(--km-space-6); font-size: 13px; color: var(--km-muted); }
</style>
