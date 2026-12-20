<script setup lang="ts">
/** 选商品带图：左边选款，右边是这个款的全部图片，默认只看没发过的；可以让软件直接挑一组。 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Camera, Check, Images, Info, LoaderCircle, Search, Sparkles, X } from "lucide-vue-next";
import { ut } from "@/lib/uiText";
import { previewSrc } from "../../views/TiktokCreativeStudioView.helpers";
import { autoPickPhotos, type PhotoCheck, type PhotoProductRow, type PhotoSource, type ProductPhoto } from "../../../../../shared/photoPicks";
import { PHOTO_MIN } from "../../../../../shared/photoPost";
import { photoCheckText } from "./photoCheckText";
import PhotoShotsDialog from "./PhotoShotsDialog.vue";
import PhotoZoom from "./PhotoZoom.vue";
import PhotoShotsBatchDialog from "./PhotoShotsBatchDialog.vue";
import { PHOTO_SHOT_BATCH_MAX, type PhotoShotsQueue } from "../../../../../shared/photoShots";

const props = defineProps<{ open: boolean; existing: string[]; room: number; taskId?: string }>();
const emit = defineEmits<{ (e: "close"): void; (e: "pick", product: PhotoProductRow, paths: string[]): void }>();

const rows = ref<PhotoProductRow[]>([]);
const query = ref("");
/** 只看图不够发一条图文的款 */
const onlyShort = ref(false);
const current = ref<PhotoProductRow | null>(null);
const photos = ref<ProductPhoto[]>([]);
const checks = ref(new Map<string, PhotoCheck>());
const picked = ref<string[]>([]);
const onlyNew = ref(true);
const loadingRows = ref(false);
const loadingPhotos = ref(false);
const checking = ref(false);
const error = ref("");
const shotsOpen = ref(false);
/** 正在看大图的那批图。打开时定下来，取消选择时顺序不会变 */
const zoomList = ref<ProductPhoto[]>([]);
const zoomAt = ref<number | null>(null);
let requestId = 0;

const message = (e: unknown) => String((e as Error)?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
const SOURCE_TEXT: Record<PhotoSource, string> = { product: "k_photo_src_product", shot: "k_photo_src_shot", scene: "k_photo_src_scene", template: "k_photo_src_template", live: "k_photo_src_live", frame: "k_photo_src_frame" };

/* 给多个款一起出图：在「图不够」里勾选，出图进度每 4 秒看一次 */
const queue = ref<PhotoShotsQueue>({ waiting: 0, products: {} });
const chosen = ref<string[]>([]);
const batchOpen = ref(false);
const batchNote = ref("");
let timer: number | undefined;
const waitingOf = (id: string) => queue.value.products[id]?.waiting || 0;
async function watchQueue() {
  window.clearTimeout(timer);
  if (!props.open) return;
  const before = queue.value;
  const next = await window.api.tiktokPublisher.photoShotsQueue().catch(() => before);
  if (!props.open) return;
  queue.value = next;
  if (before.waiting !== next.waiting) {
    rows.value = await window.api.tiktokPublisher.photoProducts().catch(() => rows.value);
    const id = current.value?.id;
    // 正看着的款出完了，右边也换成新的；单独出图的窗口开着时等它关
    if (id && before.products[id]?.waiting && !next.products[id]?.waiting && !shotsOpen.value) void choose(rows.value.find((row) => row.id === id) || current.value!, picked.value);
  }
  window.clearTimeout(timer);
  if (props.open && next.waiting) timer = window.setTimeout(watchQueue, 4000);
}
onBeforeUnmount(() => window.clearTimeout(timer));
function onBatchStarted(result: { queued: number; skipped: string[] }) {
  batchOpen.value = false;
  const names = result.skipped.map((id) => rows.value.find((row) => row.id === id)?.name || id);
  batchNote.value = names.length ? ut("k_photo_batch_skipped", [names.join("、")]) : "";
  chosen.value = [];
  void watchQueue();
}
async function stopQueue() {
  await window.api.tiktokPublisher.stopPhotoShots().catch((e: unknown) => { error.value = message(e); });
  void watchQueue();
}

watch(() => props.open, async (open) => {
  requestId++;
  window.clearTimeout(timer);
  if (!open) return;
  batchOpen.value = false;
  batchNote.value = "";
  chosen.value = [];
  void watchQueue();
  shotsOpen.value = false;
  zoomAt.value = null;
  error.value = "";
  picked.value = [];
  loadingRows.value = true;
  try {
    rows.value = await window.api.tiktokPublisher.photoProducts();
    const again = rows.value.find((row) => row.id === current.value?.id);
    if (again) void choose(again);
    else { current.value = null; photos.value = []; }
  } catch (e) {
    error.value = message(e);
  } finally {
    loadingRows.value = false;
  }
});

const isShort = (row: PhotoProductRow) => row.count < PHOTO_MIN;
const shortCount = computed(() => rows.value.filter(isShort).length);
const shownRows = computed(() => {
  const words = query.value.trim().toLowerCase();
  return rows.value.filter((row) => (!onlyShort.value || isShort(row)) && (!words || `${row.name} ${row.code || ""}`.toLowerCase().includes(words))).slice(0, 200);
});

/** 能勾的款：图不够、没在出图，一次有上限 */
const choosable = computed(() => (onlyShort.value ? shownRows.value.filter((row) => !waitingOf(row.id)).slice(0, PHOTO_SHOT_BATCH_MAX) : []));
const chosenRows = computed(() => rows.value.filter((row) => chosen.value.includes(row.id) && isShort(row) && !waitingOf(row.id)));
const allChosen = computed(() => Boolean(choosable.value.length) && choosable.value.every((row) => chosen.value.includes(row.id)));

/** keep = 出完图回来，已经勾的还留着 */
async function choose(row: PhotoProductRow, keep: string[] = []) {
  const id = ++requestId;
  current.value = row;
  picked.value = [];
  photos.value = [];
  checks.value = new Map();
  error.value = "";
  checking.value = false;
  loadingPhotos.value = true;
  try {
    const list = await window.api.tiktokPublisher.productPhotos(row.id);
    if (id !== requestId) return;
    row.count = list.length; // 刚出完图，左边的张数跟着变
    photos.value = list.filter((photo) => !props.existing.includes(photo.path));
    picked.value = keep.filter((path) => photos.value.some((photo) => photo.path === path));
    loadingPhotos.value = false;
    checking.value = true;
    // 已经在图文里的也带上：和它们一样的图要提示
    const paths = [...props.existing, ...photos.value.map((photo) => photo.path)];
    const result = await window.api.tiktokPublisher.checkPhotos({ paths, taskId: props.taskId });
    if (id === requestId) checks.value = new Map(result.map((item, index) => [paths[index], item]));
  } catch (e) {
    if (id === requestId) error.value = message(e);
  } finally {
    if (id === requestId) loadingPhotos.value = checking.value = false;
  }
}

const isRepeat = (photo: ProductPhoto) => {
  const check = checks.value.get(photo.path);
  return Boolean(check && (check.used || check.inDraft || check.sameAs !== undefined));
};
const newPhotos = computed(() => photos.value.filter((photo) => !isRepeat(photo)));
const shownPhotos = computed(() => (onlyNew.value ? photos.value.filter((photo) => !isRepeat(photo) || picked.value.includes(photo.path)) : photos.value));
/** 这里的「和第几张一样」对不上用户看到的顺序，只说重复 */
const noteOf = (photo: ProductPhoto) => {
  const check = checks.value.get(photo.path);
  return check?.sameAs !== undefined && !check.used && !check.inDraft ? ut("k_photo_same") : photoCheckText(check) || (photo.unchecked ? ut("k_photo_shot_unchecked") : "");
};

function closeShots() {
  shotsOpen.value = false;
  void watchQueue();
  if (current.value) void choose(current.value, picked.value);
}
function toggle(path: string) {
  if (picked.value.includes(path)) picked.value = picked.value.filter((item) => item !== path);
  else if (picked.value.length < props.room) picked.value = [...picked.value, path];
}
function zoom(index: number) {
  zoomList.value = shownPhotos.value;
  zoomAt.value = index;
}
const suggestion = computed(() => autoPickPhotos(photos.value, checks.value, Math.min(6, props.room)));
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop">
    <section class="vg-dialog vg-dialog--xl" role="dialog" aria-modal="true" aria-labelledby="ppp-title" data-testid="product-photo-picker" @keydown.esc.stop="emit('close')">
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Images :size="20" /></span>
          <div>
            <h2 id="ppp-title">{{ ut('k_photo_by_product') }}</h2>
            <p>{{ ut('k_photo_by_product_sub') }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div class="vg-dialog__body ppp__body">
        <aside class="ppp__side">
          <label class="vg-search ppp__search"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="ut('k_photo_search_style')" /></label>
          <div v-if="rows.length" class="vg-seg vg-seg--sm ppp__filter">
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': !onlyShort }" :aria-pressed="!onlyShort" @click="onlyShort = false">{{ ut('k_photo_all') }}<span class="vg-count">{{ rows.length }}</span></button>
            <button type="button" class="vg-seg__btn" :class="{ 'is-active': onlyShort }" :aria-pressed="onlyShort" :title="ut('k_photo_short_hint', [PHOTO_MIN])" data-testid="product-photo-short" @click="onlyShort = true">{{ ut('k_photo_short') }}<span class="vg-count">{{ shortCount }}</span></button>
          </div>
          <ul class="ppp__rows">
            <li v-if="loadingRows" class="ppp__state"><LoaderCircle :size="16" class="vg-spin" /></li>
            <li v-else-if="!shownRows.length" class="ppp__state">{{ !rows.length ? ut('k_photo_no_styles') : onlyShort && !shortCount ? ut('k_photo_short_none') : ut('k_photo_no_products') }}</li>
            <li v-for="row in loadingRows ? [] : shownRows" :key="row.id" class="ppp__item">
              <input v-if="onlyShort" v-model="chosen" type="checkbox" class="ppp__check" :value="row.id" :disabled="Boolean(waitingOf(row.id)) || (!chosen.includes(row.id) && chosen.length >= PHOTO_SHOT_BATCH_MAX)" :aria-label="row.name" data-testid="product-photo-choose" />
              <button type="button" class="ppp__row" :class="{ 'is-on': current?.id === row.id }" data-testid="product-photo-row" @click="choose(row)">
                <img v-if="row.coverPath" :src="previewSrc(row.coverPath, 96)" alt="" loading="lazy" />
                <span class="ppp__row-text"><b>{{ row.name }}</b><small>{{ row.code && row.code !== row.name ? `${row.code} · ` : '' }}{{ ut('k_photo_n', [row.count]) }}</small><small v-if="waitingOf(row.id)" class="ppp__wait"><LoaderCircle :size="12" class="vg-spin" />{{ ut('k_photo_batch_row', [waitingOf(row.id)]) }}</small><small v-else-if="onlyShort && queue.products[row.id]?.failed" class="ppp__note">{{ ut('k_photo_batch_failed', [queue.products[row.id]!.failed]) }}</small></span>
              </button>
            </li>
          </ul>
          <p v-if="batchNote" class="ppp__batch-note">{{ batchNote }}</p>
          <div v-if="queue.waiting" class="ppp__batch" data-testid="product-photo-queue">
            <span class="ppp__wait"><LoaderCircle :size="14" class="vg-spin" />{{ ut('k_photo_batch_waiting', [queue.waiting]) }}</span>
            <button type="button" class="vg-link" data-testid="product-photo-stop" :title="ut('k_photo_batch_stop_hint')" @click="stopQueue">{{ ut('k_photo_batch_stop') }}</button>
          </div>
          <div v-if="onlyShort && choosable.length" class="ppp__batch">
            <label class="ppp__all"><input type="checkbox" class="ppp__check" :checked="allChosen" data-testid="product-photo-choose-all" @change="chosen = allChosen ? [] : choosable.map((row) => row.id)" />{{ ut('k_photo_batch_all') }}</label>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="!chosenRows.length" data-testid="product-photo-batch" @click="batchOpen = true"><Camera :size="14" />{{ ut('k_photo_batch_open', [chosenRows.length]) }}</button>
          </div>
        </aside>

        <div class="ppp__main">
          <template v-if="current">
            <div class="ppp__bar">
              <div class="vg-seg vg-seg--sm">
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': onlyNew }" @click="onlyNew = true">{{ ut('k_photo_only_new') }}<span class="vg-count">{{ newPhotos.length }}</span></button>
                <button type="button" class="vg-seg__btn" :class="{ 'is-active': !onlyNew }" data-testid="product-photo-all" @click="onlyNew = false">{{ ut('k_photo_all') }}<span class="vg-count">{{ photos.length }}</span></button>
              </div>
              <span v-if="checking" class="ppp__checking"><LoaderCircle :size="14" class="vg-spin" />{{ ut('k_photo_checking') }}</span>
              <span class="vg-toolbar__spacer" />
              <button type="button" class="vg-btn vg-btn--sm" data-testid="product-photo-shots" @click="shotsOpen = true"><Camera :size="14" />{{ ut('k_photo_shot_open') }}</button>
              <button type="button" class="vg-btn vg-btn--sm" :disabled="checking || !suggestion.length" data-testid="product-photo-auto" @click="picked = suggestion"><Sparkles :size="14" />{{ ut('k_photo_auto', [suggestion.length || 6]) }}</button>
            </div>
            <p v-if="error" class="vg-field__error">{{ error }}</p>
            <div v-if="loadingPhotos" class="ppp__state"><LoaderCircle :size="18" class="vg-spin" /></div>
            <div v-else-if="!shownPhotos.length" class="vg-empty ppp__empty">
              <span class="vg-empty__icon"><Images :size="24" /></span>
              <h3>{{ photos.length ? ut('k_photo_all_used') : ut('k_photo_none') }}</h3>
              <p>{{ ut('k_photo_make_more') }}</p>
            </div>
            <div v-else class="ppp__grid">
              <div
                v-for="(photo, index) in shownPhotos"
                :key="photo.path"
                class="ppp__photo"
                :class="{ 'is-on': picked.includes(photo.path) }"
                data-testid="product-photo-item"
              >
                <div class="ppp__frame">
                  <button type="button" class="ppp__zoom" :title="ut('k_c5d7f819baf3')" :aria-label="ut('k_c5d7f819baf3')" data-testid="product-photo-zoom" @click="zoom(index)"><img :src="previewSrc(photo.path, 320)" alt="" loading="lazy" /></button>
                  <button
                    type="button"
                    class="ppp__pick"
                    :disabled="!picked.includes(photo.path) && picked.length >= room"
                    :aria-pressed="picked.includes(photo.path)"
                    :title="picked.includes(photo.path) ? ut('k_f02e9439542f') : ut('k_photo_pick_this')"
                    :aria-label="picked.includes(photo.path) ? ut('k_f02e9439542f') : ut('k_photo_pick_this')"
                    data-testid="product-photo-pick"
                    @click="toggle(photo.path)"
                  ><span class="ppp__no">{{ picked.includes(photo.path) ? picked.indexOf(photo.path) + 1 : '' }}</span></button>
                </div>
                <span class="ppp__src">{{ ut(SOURCE_TEXT[photo.source]) }}</span>
                <span v-if="noteOf(photo)" class="ppp__note" :title="noteOf(photo)">{{ noteOf(photo) }}</span>
              </div>
            </div>
          </template>
          <div v-else class="vg-empty ppp__empty">
            <span class="vg-empty__icon"><Images :size="24" /></span>
            <h3>{{ ut('k_photo_choose_style') }}</h3>
            <p v-if="error" class="vg-field__error">{{ error }}</p>
          </div>
        </div>
      </div>

      <footer class="vg-dialog__foot">
        <span class="ppp__hint"><Info :size="14" />{{ ut('k_photo_frame_hint') }}</span>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ ut('k_4d0b4688c787') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="!picked.length || !current" data-testid="product-photo-confirm" @click="current && emit('pick', current, picked)"><Check :size="15" />{{ ut('k_photo_add_n', [picked.length]) }}</button>
        </div>
      </footer>
    </section>
    <PhotoZoom v-model:index="zoomAt" :photos="zoomList.map((photo) => ({ path: photo.path, label: ut(SOURCE_TEXT[photo.source]), note: noteOf(photo) }))" :picked="picked" :room="room" @toggle="toggle" />
    <PhotoShotsBatchDialog :open="batchOpen" :products="chosenRows" @close="batchOpen = false" @started="onBatchStarted" />
    <PhotoShotsDialog :open="shotsOpen" :product="current" @close="closeShots" />
  </div>
</template>

<style scoped>
.ppp__body { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: var(--km-space-24); height: min(620px, calc(100vh - 220px)); overflow: hidden; }
.ppp__side, .ppp__main { min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: var(--km-space-12); }
.ppp__search { display: flex; flex: none; }
.ppp__filter { flex: none; align-self: flex-start; }
.ppp__rows { flex: 1; min-height: 0; overflow-y: auto; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--km-space-4); }
.ppp__state { padding: var(--km-space-24); display: flex; justify-content: center; text-align: center; font-size: 13px; color: var(--km-muted); }
.ppp__item { display: flex; align-items: center; gap: var(--km-space-8); }
.ppp__check { flex: none; width: 16px; height: 16px; margin: 0; accent-color: var(--km-brand); }
.ppp__wait, .ppp__row-text small.ppp__wait { display: inline-flex; align-items: center; gap: var(--km-space-4); color: var(--km-info); }
.ppp__batch { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--km-space-8); font-size: 13px; }
.ppp__all { display: inline-flex; align-items: center; gap: var(--km-space-8); color: var(--km-body); cursor: pointer; }
.ppp__batch-note { flex: none; margin: 0; font-size: 12px; line-height: 1.5; color: var(--km-warning); }
.ppp__row { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--km-space-12); padding: var(--km-space-8); border: 0; border-radius: var(--km-radius-md); background: transparent; color: var(--km-text); text-align: left; cursor: pointer; }
.ppp__row:hover { background: var(--km-hover); }
.ppp__row.is-on { background: var(--km-selected); }
.ppp__row img { flex: none; width: 40px; height: 40px; border-radius: var(--km-radius-sm); object-fit: cover; background: var(--km-raised); }
.ppp__row-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.ppp__row-text b { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ppp__row-text small.ppp__note { color: var(--km-warning); }
.ppp__row-text small { font-size: 12px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.ppp__bar { flex: none; display: flex; align-items: center; gap: var(--km-space-12); }
.ppp__checking { display: inline-flex; align-items: center; gap: var(--km-space-6); font-size: 13px; color: var(--km-muted); }
.ppp__grid { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(124px, 1fr)); align-content: start; gap: var(--km-space-12); }
.ppp__photo { display: flex; flex-direction: column; align-items: stretch; gap: var(--km-space-4); min-width: 0; padding: 0; border: 0; background: transparent; text-align: left; }
.ppp__frame { position: relative; display: block; aspect-ratio: 9 / 16; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-canvas); }
.ppp__photo:hover .ppp__frame { border-color: var(--km-control); }
.ppp__photo.is-on .ppp__frame { border-color: var(--km-brand); }
.ppp__frame img { width: 100%; height: 100%; object-fit: contain; display: block; }
.ppp__zoom { display: block; width: 100%; height: 100%; padding: 0; border: 0; background: transparent; cursor: zoom-in; }
/* 点的范围比看到的方框大一圈，好点中 */
.ppp__pick { position: absolute; right: 0; top: 0; display: flex; align-items: flex-start; justify-content: flex-end; min-width: 44px; height: 44px; padding: 6px; border: 0; background: transparent; cursor: pointer; }
.ppp__pick:disabled { cursor: not-allowed; opacity: .5; }
.ppp__no { box-sizing: border-box; border: 2px solid var(--km-control); min-width: 22px; height: 22px; padding: 0 6px; border-radius: var(--km-radius-sm); background: var(--km-panel); color: var(--km-ink); font-size: 12px; font-weight: 600; line-height: 18px; text-align: center; font-variant-numeric: tabular-nums; }
.ppp__pick:hover:enabled .ppp__no, .ppp__photo.is-on .ppp__no { border-color: var(--km-brand); }
.ppp__photo.is-on .ppp__no { background: var(--km-brand); }
.ppp__src, .ppp__note { font-size: 12px; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ppp__src { color: var(--km-muted); }
.ppp__note { color: var(--km-warning); }
.ppp__empty { flex: 1; }
.ppp__hint { display: inline-flex; align-items: center; gap: var(--km-space-6); font-size: 13px; color: var(--km-muted); }
@media (max-width: 900px) {
  .ppp__body { grid-template-columns: minmax(0, 1fr); height: auto; overflow-y: auto; }
  .ppp__rows { max-height: 220px; }
  .ppp__grid { overflow: visible; }
}
</style>
