<script setup lang="ts">
/** 图文带货：选图 → 排顺序 → 挂商品 → 写标题 → 存到发布列表（真正发布仍在列表里点「发布」）。 */
import { computed, ref, watch } from "vue";
import { Check, ChevronLeft, ChevronRight, FolderOpen, Gem, Images, Info, LoaderCircle, Package, Plus, Search, X } from "lucide-vue-next";
import { ut } from "@/lib/uiText";
import { publishIssueText, publishMessageText } from "@/lib/publishErrorText";
import { openAssetLibraryPicker } from "@/lib/assetLibraryPicker";
import ProductPhotoPicker from "./ProductPhotoPicker.vue";
import PhotoZoom from "./PhotoZoom.vue";
import { photoCheckText } from "./photoCheckText";
import type { PhotoCheck, PhotoProductRow } from "../../../../../shared/photoPicks";
import { previewSrc, toPublisherDateTimeInput } from "../../views/TiktokCreativeStudioView.helpers";
import { isGeelarkAccount, parseGeelarkAccountUid } from "../../../../../shared/geelark";
import { PHOTO_EACH_MAX, PHOTO_MAX, PHOTO_PRODUCTS_MAX, photoPostIssue, type PhotoMode, type PhotoProduct } from "../../../../../shared/photoPost";

/** from = 从哪个款带出来的，换账号后据此重新挂商品 */
type Photo = { key: number; path: string; product: PhotoProduct | null; from?: PhotoProductRow };
const props = defineProps<{ open: boolean; task: any | null; connections: Array<{ uid: string; name?: string; platform?: string }>; defaultConnection?: string; blocked?: string[]; accountsLoading?: boolean; accountsError?: string }>();
const emit = defineEmits<{ (e: "close"): void; (e: "saved", task: any): void; (e: "reload-accounts"): void }>();

const photos = ref<Photo[]>([]);
const mode = ref<PhotoMode>("shared");
const shared = ref<PhotoProduct[]>([]);
const account = ref("");
const title = ref("");
const description = ref("");
const schedule = ref("");
const aiGenerated = ref(false);
const busy = ref(false);
const error = ref("");
const dragKey = ref<number | null>(null);
const photoPickerOpen = ref(false);
const zoomAt = ref<number | null>(null);
const notice = ref("");
let nextKey = 1;

const locked = computed(() => ["published", "queued", "scheduled", "publishing", "result_unknown"].includes(props.task?.state));
// 图文只能发 TikTok：只去掉别的平台的云手机账号。CreatOK 的都是 TikTok 账号，它自己的 platform 写法不固定，不能拿来判断
const accounts = computed(() => props.connections.filter((item) => (parseGeelarkAccountUid(item.uid)?.platform ?? "tiktok") === "tiktok"));
const isBlocked = computed(() => Boolean(props.blocked?.includes(account.value)));
const onPhone = computed(() => isGeelarkAccount(account.value));
const productLimit = computed(() => (onPhone.value ? 1 : PHOTO_PRODUCTS_MAX));

// 窗口先打开、账号后读到：没选过的补上默认账号
watch(accounts, (list) => {
  if (!props.open || account.value || props.task) return;
  account.value = list.find((item) => item.uid === props.defaultConnection)?.uid || (list.length === 1 ? list[0].uid : "");
});
watch(() => props.open, (open) => {
  if (!open) return;
  const task = props.task;
  const products: Array<PhotoProduct | null> = task?.photoProducts || [];
  mode.value = task?.photoMode === "each" ? "each" : "shared";
  photos.value = (task?.photoPaths || []).map((path: string, index: number) => ({ key: nextKey++, path, product: mode.value === "each" ? products[index] || null : null }));
  shared.value = mode.value === "shared" ? products.filter((item): item is PhotoProduct => Boolean(item)) : [];
  const preferred = task?.connectionUid || props.defaultConnection || "";
  const known = accounts.value.some((item) => item.uid === preferred);
  account.value = known || task ? preferred : accounts.value.length === 1 ? accounts.value[0].uid : "";
  title.value = task?.videoTitle || "";
  description.value = task?.description || "";
  schedule.value = task?.scheduleAt ? toPublisherDateTimeInput(task.scheduleAt) : "";
  aiGenerated.value = Boolean(task?.aiGenerated);
  error.value = "";
  notice.value = "";
  checks.value = new Map();
  loaded = new Set(photos.value.map((item) => item.path));
  photoPickerOpen.value = false;
  zoomAt.value = null;
  closePicker();
});

function add(paths: string[], from?: PhotoProductRow) {
  const known = new Set(photos.value.map((item) => item.path));
  const fresh = [...new Set(paths)].filter((path) => path && !known.has(path));
  const room = PHOTO_MAX - photos.value.length;
  error.value = fresh.length > room ? ut("k_photo_too_many", [PHOTO_MAX]) : "";
  photos.value = [...photos.value, ...fresh.slice(0, room).map((path) => ({ key: nextKey++, path, product: null, from }))];
}

/* ---------- 发过没有、重复没有 ---------- */
const checks = ref(new Map<string, PhotoCheck>());
/** 打开时就有的图：那时勾没勾 AI 是用户定的 */
let loaded = new Set<string>();
let checkId = 0;
watch(() => (props.open && !locked.value ? photos.value.map((item) => item.path) : []), async (paths, before) => {
  if (paths.join("\n") === before?.join("\n")) return;
  const id = ++checkId;
  if (!paths.length) { checks.value = new Map(); return; }
  try {
    const result = await window.api.tiktokPublisher.checkPhotos({ paths, taskId: props.task?.id ? String(props.task.id) : undefined });
    if (id !== checkId) return;
    // 有新加进来的 AI 图就勾上；用户自己取消过的不再反复勾
    if (result.some((item, index) => item.ai && !loaded.has(paths[index]) && !checks.value.get(paths[index])?.ai)) aiGenerated.value = true;
    // 网页上传的图在电脑上是另一个路径，所以按顺序对
    checks.value = new Map(result.map((item, index) => [paths[index], item]));
  } catch (e) {
    if (id === checkId) error.value = message(e);
  }
});
const isRepeat = (path: string) => {
  const check = checks.value.get(path);
  return Boolean(check && (check.used || check.inDraft || check.sameAs !== undefined));
};
const repeatCount = computed(() => photos.value.filter((item) => isRepeat(item.path)).length);
const aiCount = computed(() => photos.value.filter((item) => checks.value.get(item.path)?.ai).length);

/* ---------- 选商品带图 ---------- */
function addFromProduct(row: PhotoProductRow, paths: string[]) {
  photoPickerOpen.value = false;
  add(paths, row);
  void linkProduct(row);
}
/** 图是从哪个款带出来的，就把那个款在当前账号里的商品挂上；已经手动选了的不动 */
async function linkProduct(row: PhotoProductRow) {
  const uid = account.value;
  if (!uid) return;
  notice.value = "";
  let match: PhotoProduct | null = null;
  for (const id of row.tiktokProductIds.slice(0, 5)) {
    const items = (await window.api.tiktokPublisher.productsPage(uid, { pageSize: 20, query: id }).catch(() => null))?.items || [];
    const item = items.find((entry: any) => String(entry.id) === id);
    if (item) { match = { id, title: item.title, imageUrl: item.imageUrl || item.image || "" }; break; }
  }
  if (account.value !== uid || !props.open) return;
  if (!match) { notice.value = ut("k_photo_not_linked", [row.name]); return; }
  const product = match;
  if (mode.value === "each") photos.value.forEach((item) => { if (item.from?.id === row.id && !item.product) item.product = product; });
  else if (!shared.value.some((item) => item.id === product.id) && shared.value.length < productLimit.value) shared.value = [...shared.value, product];
}
function relink() {
  const rows = new Map(photos.value.flatMap((item) => (item.from ? [[item.from.id, item.from] as const] : [])));
  rows.forEach((row) => { void linkProduct(row); });
}
function setMode(next: PhotoMode) {
  if (mode.value === next) return;
  mode.value = next;
  relink();
}
async function pickLocal() {
  const paths = await window.api.pickFiles({ title: ut("k_photo_add_local"), filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }], multiple: true });
  if (paths?.length) add(paths);
}
async function pickLibrary() {
  const items = await openAssetLibraryPicker({ type: "image", multiple: true });
  if (items?.length) add(items.map((item) => item.filePath));
}
function move(index: number, to: number) {
  if (to < 0 || to >= photos.value.length) return;
  const list = [...photos.value];
  list.splice(to, 0, ...list.splice(index, 1));
  photos.value = list;
}
function dragOver(index: number) {
  const from = photos.value.findIndex((item) => item.key === dragKey.value);
  if (from >= 0 && from !== index) move(from, index);
}

/* ---------- 选商品 ---------- */
/** shared = 给整条图文选；数字 = 给这张图选 */
const pickerFor = ref<"shared" | number | null>(null);
const query = ref("");
const found = ref<PhotoProduct[]>([]);
const loading = ref(false);
const pickerError = ref("");
let requestId = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
function closePicker() {
  requestId++;
  clearTimeout(timer);
  pickerFor.value = null;
}
function openPicker(target: "shared" | number) {
  if (!account.value) {
    error.value = ut("k_photo_need_account");
    return;
  }
  error.value = "";
  pickerFor.value = target;
  query.value = "";
  void search();
}
async function search() {
  const id = ++requestId;
  loading.value = true;
  pickerError.value = "";
  try {
    const result = await window.api.tiktokPublisher.productsPage(account.value, { pageSize: 50, query: query.value.trim() || undefined });
    if (id === requestId) found.value = (result?.items || []).map((item: any) => ({ id: String(item.id), title: item.title, imageUrl: item.imageUrl || item.image || "" }));
  } catch (e) {
    if (id === requestId) {
      found.value = [];
      pickerError.value = message(e);
    }
  } finally {
    if (id === requestId) loading.value = false;
  }
}
function typeQuery() {
  clearTimeout(timer);
  timer = setTimeout(search, 300);
}
const pickerPhoto = computed(() => photos.value.find((item) => item.key === pickerFor.value) || null);
const isPicked = (id: string) => (pickerFor.value === "shared" ? shared.value.some((item) => item.id === id) : pickerPhoto.value?.product?.id === id);
function choose(product: PhotoProduct) {
  if (pickerFor.value === "shared") {
    if (isPicked(product.id)) shared.value = shared.value.filter((item) => item.id !== product.id);
    else if (productLimit.value === 1) shared.value = [product];
    else if (shared.value.length < productLimit.value) shared.value = [...shared.value, product];
    else pickerError.value = ut("k_photo_products_full", [productLimit.value]);
    return;
  }
  if (!pickerPhoto.value) return;
  pickerPhoto.value.product = product;
  // 接着选下一张还没挂商品的图
  const next = photos.value.find((item) => !item.product);
  if (next) pickerFor.value = next.key;
  else closePicker();
}
// 每个账号能挂的商品不同：换了账号就重新选
function changeAccount() {
  closePicker();
  shared.value = [];
  photos.value.forEach((item) => { item.product = null; });
  if (onPhone.value) mode.value = "shared";
  relink();
}

const payload = computed(() => ({
  ...(props.task?.id ? { id: String(props.task.id) } : {}),
  photoPaths: photos.value.map((item) => item.path),
  photoMode: mode.value,
  photoProducts: mode.value === "each" ? photos.value.map((item) => (item.product ? { ...item.product } : null)) : shared.value.map((item) => ({ ...item })),
  connectionUid: account.value || undefined,
  connectionName: accounts.value.find((item) => item.uid === account.value)?.name,
  videoTitle: title.value.trim(),
  description: description.value.trim(),
  scheduleAt: schedule.value ? new Date(schedule.value).toISOString() : undefined,
  aiGenerated: aiGenerated.value,
}));
const problem = computed(() => { const issue = photoPostIssue(payload.value); return issue ? publishIssueText(issue) : ""; });
const message = publishMessageText;
async function save() {
  busy.value = true;
  error.value = "";
  try {
    emit("saved", await window.api.tiktokPublisher.savePhotoPost(payload.value));
  } catch (e) {
    error.value = message(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop">
    <section
      class="vg-dialog vg-dialog--xl ppd"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ppd-title"
      data-testid="photo-post-dialog"
      @keydown.esc="pickerFor === null ? emit('close') : closePicker()"
    >
      <header class="vg-dialog__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon"><Images :size="20" /></span>
          <div>
            <h2 id="ppd-title">{{ task ? ut('k_photo_edit') : ut('k_photo_new') }}</h2>
            <p>{{ ut('k_photo_sub') }}</p>
          </div>
        </div>
        <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" @click="emit('close')"><X :size="18" /></button>
      </header>

      <div class="vg-dialog__body ppd__body">
        <fieldset class="ppd__photos" :disabled="locked">
          <div class="ppd__bar">
            <b>{{ ut('k_photo_images') }}</b><span class="vg-count">{{ photos.length }}/{{ mode === 'each' ? PHOTO_EACH_MAX : PHOTO_MAX }}</span>
            <span class="vg-toolbar__spacer" />
            <button type="button" class="vg-btn vg-btn--sm" data-testid="photo-post-by-product" @click="photoPickerOpen = true"><Gem :size="14" />{{ ut('k_photo_by_product') }}</button>
            <button type="button" class="vg-btn vg-btn--sm" data-testid="photo-post-library" @click="pickLibrary"><FolderOpen :size="14" />{{ ut('k_photo_add_library') }}</button>
            <button type="button" class="vg-btn vg-btn--sm" data-testid="photo-post-local" @click="pickLocal"><Plus :size="14" />{{ ut('k_photo_add_local') }}</button>
          </div>
          <p v-if="repeatCount" class="vg-notice ppd__repeat" data-testid="photo-post-repeat">
            <Info :size="14" /><span>{{ ut('k_photo_repeat', [repeatCount]) }}</span>
            <button type="button" class="vg-link" @click="photos = photos.filter((item) => !isRepeat(item.path))">{{ ut('k_photo_repeat_remove') }}</button>
          </p>
          <div v-if="photos.length" class="ppd__grid">
            <figure
              v-for="(photo, index) in photos"
              :key="photo.key"
              class="ppd__photo"
              :class="{ 'is-dragging': dragKey === photo.key }"
              :draggable="!locked"
              data-testid="photo-post-item"
              @dragstart="dragKey = photo.key"
              @dragover.prevent="dragOver(index)"
              @drop.prevent
              @dragend="dragKey = null"
            >
              <div class="ppd__frame">
                <!-- 已发布的图文整块是禁用的，用按钮就点不开，所以直接点图片 -->
                <img :src="previewSrc(photo.path, 320)" :alt="ut('k_c5d7f819baf3')" :title="ut('k_c5d7f819baf3')" draggable="false" role="button" tabindex="0" data-testid="photo-post-zoom" @click="zoomAt = index" @keydown.enter="zoomAt = index" />
                <span class="ppd__no">{{ index === 0 ? ut('k_photo_cover') : index + 1 }}</span>
                <div v-if="!locked" class="ppd__ops">
                  <button type="button" :disabled="index === 0" :aria-label="ut('k_photo_forward')" :title="ut('k_photo_forward')" @click="move(index, index - 1)"><ChevronLeft :size="14" /></button>
                  <button type="button" :disabled="index === photos.length - 1" :aria-label="ut('k_photo_backward')" :title="ut('k_photo_backward')" @click="move(index, index + 1)"><ChevronRight :size="14" /></button>
                  <button type="button" :aria-label="ut('k_photo_remove')" :title="ut('k_photo_remove')" @click="photos = photos.filter((item) => item.key !== photo.key)"><X :size="14" /></button>
                </div>
              </div>
              <figcaption v-if="photoCheckText(checks.get(photo.path))" class="ppd__note" :title="photoCheckText(checks.get(photo.path))">{{ photoCheckText(checks.get(photo.path)) }}</figcaption>
              <button
                v-if="mode === 'each'"
                type="button"
                class="ppd__link"
                :class="{ 'is-empty': !photo.product }"
                data-testid="photo-post-item-product"
                :title="photo.product?.title"
                @click="openPicker(photo.key)"
              >
                <Package :size="13" /><span>{{ photo.product?.title || ut('k_photo_pick_product') }}</span>
              </button>
            </figure>
          </div>
          <div v-else class="vg-empty ppd__empty">
            <span class="vg-empty__icon"><Images :size="24" /></span>
            <h3>{{ ut('k_photo_empty') }}</h3>
            <p>{{ ut('k_photo_empty_hint') }}</p>
          </div>
        </fieldset>

        <aside v-if="pickerFor !== null" class="ppd__side" data-testid="photo-post-picker">
          <div class="ppd__bar">
            <button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="ut('k_photo_back')" @click="closePicker"><ChevronLeft :size="16" /></button>
            <b>{{ pickerFor === 'shared' ? ut('k_photo_pick_shared', [shared.length, productLimit]) : ut('k_photo_pick_for', [photos.findIndex((item) => item.key === pickerFor) + 1]) }}</b>
          </div>
          <label class="vg-search ppd__search"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="ut('k_photo_search')" @input="typeQuery" /></label>
          <p v-if="pickerError" class="vg-field__error">{{ pickerError }}</p>
          <ul class="ppd__products">
            <li v-if="loading" class="ppd__state"><LoaderCircle :size="16" class="vg-spin" /></li>
            <li v-else-if="!found.length" class="ppd__state">{{ ut('k_photo_no_products') }}</li>
            <li v-for="product in loading ? [] : found" :key="product.id">
              <button type="button" class="ppd__product" :class="{ 'is-on': isPicked(product.id) }" :aria-pressed="isPicked(product.id)" @click="choose(product)">
                <img v-if="product.imageUrl" :src="product.imageUrl" alt="" loading="lazy" /><span v-else class="ppd__noimg"><Package :size="16" /></span>
                <span class="ppd__product-text"><b>{{ product.title }}</b><small>{{ product.id }}</small></span>
                <Check v-if="isPicked(product.id)" :size="16" />
              </button>
            </li>
          </ul>
          <button v-if="pickerFor === 'shared'" type="button" class="vg-btn" data-testid="photo-post-picked" @click="closePicker">{{ ut('k_photo_picked') }}</button>
        </aside>

        <fieldset v-else class="ppd__side" :disabled="locked">
          <label class="vg-field">
            <span class="vg-field__label">{{ ut('k_f6afab4f2d29') }}</span>
            <select v-model="account" class="vg-select" data-testid="photo-post-account" @change="changeAccount">
              <option value="" disabled>{{ ut('k_photo_choose_account') }}</option>
              <option v-for="item in accounts" :key="item.uid" :value="item.uid">{{ item.name || item.uid }}{{ blocked?.includes(item.uid) ? ` · ${ut('k_photo_no_permission')}` : '' }}</option>
            </select>
          </label>
          <p v-if="isBlocked" class="vg-notice vg-notice--warning ppd__repeat" data-testid="photo-post-blocked"><Info :size="14" /><span>{{ ut('k_photo_no_permission_hint') }}</span></p>
          <div v-if="!accounts.length" class="ppd__no-accounts" data-testid="photo-post-no-accounts">
            <span>{{ accountsLoading ? ut('k_photo_accounts_loading') : accountsError ? ut('k_photo_accounts_failed', [accountsError]) : ut('k_photo_accounts_none') }}</span>
            <button type="button" class="vg-btn vg-btn--sm" :disabled="accountsLoading" data-testid="photo-post-reload-accounts" @click="emit('reload-accounts')">{{ ut('k_5982c44c18df') }}</button>
          </div>

          <div class="vg-field">
            <span class="vg-field__label">{{ ut('k_photo_link_mode') }}</span>
            <div class="vg-seg vg-seg--sm">
              <button type="button" class="vg-seg__btn" :class="{ 'is-active': mode === 'shared' }" @click="setMode('shared')">{{ ut('k_photo_mode_shared') }}</button>
              <button type="button" class="vg-seg__btn" :class="{ 'is-active': mode === 'each' }" :disabled="onPhone" data-testid="photo-post-mode-each" @click="setMode('each')">{{ ut('k_photo_mode_each') }}</button>
            </div>
            <span v-if="onPhone" class="vg-field__hint">{{ ut('k_photo_phone_hint') }}</span>
            <span v-else-if="mode === 'each'" class="vg-field__hint">{{ ut('k_photo_each_hint', [PHOTO_EACH_MAX]) }}</span>
            <template v-if="mode === 'shared'">
              <div v-for="product in shared" :key="product.id" class="ppd__chosen">
                <img v-if="product.imageUrl" :src="product.imageUrl" alt="" /><span v-else class="ppd__noimg"><Package :size="14" /></span>
                <span :title="product.title">{{ product.title || product.id }}</span>
                <button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="ut('k_photo_remove_product')" @click="shared = shared.filter((item) => item.id !== product.id)"><X :size="14" /></button>
              </div>
              <button type="button" class="vg-btn" data-testid="photo-post-products" @click="openPicker('shared')"><Package :size="15" />{{ shared.length ? ut('k_photo_change_products') : ut('k_photo_pick_product') }}</button>
            </template>
          </div>

          <label class="vg-field">
            <span class="vg-field__label">{{ ut('k_photo_title') }}</span>
            <input v-model="title" class="vg-input" maxlength="90" name="post-title" autocomplete="off" :placeholder="ut('k_photo_title_ph')" data-testid="photo-post-title" />
          </label>
          <label class="vg-field">
            <span class="vg-field__label">{{ ut('k_photo_desc') }}</span>
            <textarea v-model="description" class="vg-textarea" rows="3" maxlength="2000" :placeholder="ut('k_photo_desc_ph')" />
          </label>
          <label class="vg-field">
            <span class="vg-field__label">{{ ut('k_photo_time') }}</span>
            <input v-model="schedule" class="vg-input" type="datetime-local" />
          </label>
          <label class="ppd__check">
            <input v-model="aiGenerated" type="checkbox" data-testid="photo-post-ai" />
            <span>{{ ut('k_photo_ai') }}<small>{{ aiCount ? ut('k_photo_ai_found', [aiCount]) : ut('k_photo_ai_hint') }}</small></span>
          </label>
          <p class="vg-field__hint">{{ onPhone ? ut('k_photo_music_phone') : ut('k_photo_music') }}</p>
        </fieldset>
      </div>

      <footer class="vg-dialog__foot">
        <span v-if="error" class="vg-field__error" data-testid="photo-post-error">{{ error }}</span>
        <span v-else-if="notice" class="ppd__problem"><Info :size="14" />{{ notice }}</span>
        <span v-else-if="!locked && problem && photos.length" class="ppd__problem" data-testid="photo-post-problem"><Info :size="14" />{{ ut('k_photo_problem', [problem]) }}</span>
        <div class="vg-dialog__foot-actions">
          <button type="button" class="vg-btn" @click="emit('close')">{{ locked ? ut('k_6c14bd7f6f9e') : ut('k_4d0b4688c787') }}</button>
          <button v-if="!locked" type="button" class="vg-btn vg-btn--primary" :disabled="busy || !photos.length" data-testid="photo-post-save" @click="save">
            <LoaderCircle v-if="busy" :size="14" class="vg-spin" />{{ problem ? ut('k_photo_save_draft') : ut('k_photo_save') }}
          </button>
        </div>
      </footer>
    </section>
    <PhotoZoom v-model:index="zoomAt" :photos="photos.map((item, i) => ({ path: item.path, label: i === 0 ? ut('k_photo_cover') : ut('k_photo_images'), note: photoCheckText(checks.get(item.path)) }))" />
    <ProductPhotoPicker :open="photoPickerOpen" :existing="photos.map((item) => item.path)" :room="PHOTO_MAX - photos.length" :task-id="task?.id" @close="photoPickerOpen = false" @pick="addFromProduct" />
  </div>
</template>

<style scoped>
.ppd__body { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: var(--km-space-24); height: min(620px, calc(100vh - 220px)); overflow: hidden; }
.ppd__photos, .ppd__side { min-width: 0; min-height: 0; margin: 0; padding: 0; border: 0; display: flex; flex-direction: column; gap: var(--km-space-12); }
.ppd__side { overflow-y: auto; gap: var(--km-space-16); padding-right: var(--km-space-4); }
.ppd__side > * { flex: none; }
.ppd__bar { display: flex; align-items: center; gap: var(--km-space-8); flex: none; font-size: 14px; color: var(--km-text); }
.ppd__no-accounts { display: flex; align-items: center; justify-content: space-between; gap: var(--km-space-12); font-size: 13px; line-height: 1.5; color: var(--km-warning); overflow-wrap: anywhere; }
.ppd__no-accounts .vg-btn { flex: none; }
.ppd__search { display: flex; }
.ppd__grid { flex: 1; min-height: 0; overflow-y: auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); align-content: start; gap: var(--km-space-12); }
.ppd__photo { margin: 0; display: flex; flex-direction: column; gap: var(--km-space-6); min-width: 0; cursor: grab; }
.ppd__photo.is-dragging { opacity: .45; }
.ppd__frame { position: relative; aspect-ratio: 9 / 16; overflow: hidden; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-canvas); }
.ppd__frame img { cursor: zoom-in; width: 100%; height: 100%; object-fit: contain; display: block; }
.ppd__no { position: absolute; left: 6px; top: 6px; min-width: 22px; height: 22px; padding: 0 6px; border-radius: var(--km-radius-sm); background: var(--km-panel); color: var(--km-text); font-size: 12px; line-height: 22px; text-align: center; font-variant-numeric: tabular-nums; }
.ppd__ops { position: absolute; left: 0; right: 0; bottom: 6px; display: flex; justify-content: center; gap: var(--km-space-4); opacity: 0; transition: opacity var(--km-fast); }
.ppd__frame:hover .ppd__ops, .ppd__frame:focus-within .ppd__ops { opacity: 1; }
.ppd__ops button { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-panel); color: var(--km-text); cursor: pointer; }
.ppd__ops button:hover:not(:disabled) { background: var(--km-hover); }
.ppd__ops button:disabled { color: var(--km-disabled); cursor: default; }
.ppd__link { display: flex; align-items: center; gap: var(--km-space-6); height: 32px; padding: 0 8px; border: 1px solid var(--km-border); border-radius: var(--km-radius-md); background: var(--km-raised); color: var(--km-body); font-size: 12px; cursor: pointer; }
.ppd__link svg { flex: none; }
.ppd__link span, .ppd__chosen > span:not(.ppd__noimg) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ppd__link.is-empty { border-style: dashed; background: transparent; color: var(--km-muted); }
.ppd__note { font-size: 12px; line-height: 1.4; color: var(--km-warning); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ppd__repeat { flex: none; margin: 0; align-items: center; }
.ppd__repeat > span { flex: 1; }
.ppd__empty { flex: 1; border: 1px dashed var(--km-border); border-radius: var(--km-radius-lg); }
.ppd__side > .ppd__products { flex: 1; }
.ppd__products { min-height: 0; overflow-y: auto; margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: var(--km-space-4); }
.ppd__state { padding: var(--km-space-24); text-align: center; color: var(--km-muted); font-size: 13px; }
.ppd__product { width: 100%; display: flex; align-items: center; gap: var(--km-space-12); padding: var(--km-space-8); border: 0; border-radius: var(--km-radius-md); background: transparent; color: var(--km-text); text-align: left; cursor: pointer; }
.ppd__product:hover { background: var(--km-hover); }
.ppd__product.is-on { background: var(--km-selected); }
.ppd__product > svg { flex: none; color: var(--km-brand-text); }
.ppd__product img, .ppd__product .ppd__noimg { flex: none; width: 40px; height: 40px; border-radius: var(--km-radius-sm); object-fit: cover; }
.ppd__noimg { display: grid; place-items: center; background: var(--km-raised); color: var(--km-muted); }
.ppd__product-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.ppd__product-text b { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ppd__product-text small { font-size: 12px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.ppd__chosen { display: flex; align-items: center; gap: var(--km-space-8); font-size: 13px; color: var(--km-text); }
.ppd__chosen > span:not(.ppd__noimg) { flex: 1; }
.ppd__chosen img, .ppd__chosen .ppd__noimg { flex: none; width: 32px; height: 32px; border-radius: var(--km-radius-sm); object-fit: cover; }
.ppd__check { display: flex; align-items: flex-start; gap: var(--km-space-8); font-size: 13px; color: var(--km-text); cursor: pointer; }
.ppd__check input { margin-top: 3px; }
.ppd__check small { display: block; margin-top: 2px; font-size: 12px; color: var(--km-muted); }
.ppd__problem { display: inline-flex; align-items: center; gap: var(--km-space-6); font-size: 13px; color: var(--km-warning); }
@media (max-width: 900px) {
  .ppd__body { grid-template-columns: minmax(0, 1fr); height: auto; overflow-y: auto; }
  .ppd__grid, .ppd__side { overflow: visible; }
}
</style>
