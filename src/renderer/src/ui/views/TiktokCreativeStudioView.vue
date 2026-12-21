<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { askConfirm } from "@/lib/askUser";
import ProductPickField from '@/ui/components/ProductPickField.vue'
import SubtitleStudioDialog, { type SubtitleDialogSubmit } from '@/ui/components/subtitle/SubtitleStudioDialog.vue'
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { openAssetLibraryPicker } from "@/lib/assetLibraryPicker";
import BatchDeleteDialog from "../components/BatchDeleteDialog.vue";
import ProductSelectDialog from "../components/ProductSelectDialog.vue";
import MaterialPickerDialog, { type MaterialPickerItem } from "../components/MaterialPickerDialog.vue";
import UiModelSelect from "../components/UiModelSelect.vue";
import StyleReferenceCard, { type StyleReference } from "../components/StyleReferenceCard.vue";
import RuntimeLogDialog from "../components/RuntimeLogDialog.vue";
import StillPickDialog, { type StillPickSource } from "./live-photo/StillPickDialog.vue";
import PublishMatrixAccountsDialog from "../components/publish-matrix/PublishMatrixAccountsDialog.vue";
import PublisherMusicLibraryDialog from "../components/publish-matrix/PublisherMusicLibraryDialog.vue";
import PublishMatrixDistributeDialog from "../components/publish-matrix/PublishMatrixDistributeDialog.vue";
import PublishLocalizeDialog from "../components/publish-matrix/PublishLocalizeDialog.vue";
import PhotoPostDialog from "../components/publish-matrix/PhotoPostDialog.vue";
import GeelarkConnectDialog from "../components/publish-matrix/GeelarkConnectDialog.vue";
import { isPhotoPermissionError, isPhotoPost, photoLikelyBlocked, photoPostProblem } from "../../../../shared/photoPost";
import { isGeelarkAccount } from "../../../../shared/geelark";
import { LOCALIZE_LANGUAGES } from "../../../../shared/localize";
import { friendlyPublishError } from "../../../../shared/publishMatrix";
import { formatProfit, type PublishProfitReport } from "../../../../shared/publishProfit";
import { buildProductLinkTitle, PRODUCT_LINK_TITLE_MAX_LENGTH } from "../../../../shared/productLinkTitle";
import { codeFromTitle, isValidProductCode, normalizeProductCode, type ProductCodeLink } from "../../../../shared/productCode";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowRight,
  Captions,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Code2,
  Download,
  FileImage,
  FileUp,
  Filter,
  Film,
  FolderOpen,
  Grid2x2,
  Headphones,
  Heart,
  ImagePlus,
  FileText,
  Info,
  KeyRound,
  LayoutGrid,
  List,
  LoaderCircle,
  Network,
  Cloud,
  Languages,
  Users,
  Logs,
  Music2,
  Package,
  PanelBottomOpen,
  Pause,
  Pencil,
  Plus,
  Power,
  Play,
  RefreshCcw,
  ScanLine,
  Images,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from "lucide-vue-next";
import { Product, Material, Task, Account, PromptVersion, zoomPercentOptions, Shot, SubtitlePresetId, SubtitleCaptionStyle, libraryPageSize, fileName, publisherLivePhotoPath, publisherPickerPageSize, publisherProductsPageSize, LogItem, clampRegion, defaultSubtitleTitleForItems, toPublisherDateTimeInput, shuffledPublisherMusic, toPlainPublisherMusic, toPlainPublisherTags, publisherMusicUrl, publisherLocalizeLabel, regionCorners, libraryFilterOptions, previewSrc, shotPreviewPath, publisherPosterSrc, formatTime, formatPublisherSchedule, publisherStateLabel, publisherStateTone, publisherErrorText, publisherFriendlyError, publisherVariantLabel, shotStateClass, accountTone, canContinueWithVideo, canRetryImageOnce, canCorrectRegion, imageAttemptCount, qualityScore, qualityFailures, requestTraceJson } from './TiktokCreativeStudioView.helpers'
const props = withDefaults(defineProps<{ publisherOnly?: boolean }>(), {
  publisherOnly: false,
});

const router = useRouter();
const route = useRoute();
/** 别的页面送过来的草稿（直播切片等）：选中它们，按需打开「分发到多个号」 */
async function applyPublishHandoff() {
  const ids = String(route.query.select || "").split(",").map((id) => id.trim()).filter(Boolean);
  if (!ids.length) return;
  const known = new Set(publisherTasks.value.map((item: any) => String(item.id)));
  publisherRowSelection.value = ids.filter((id) => known.has(id));
  publisherOverviewFilter.value = "all";
  const wantsDistribute = route.query.distribute === "1";
  void router.replace({ path: route.path });
  if (wantsDistribute && publisherRowSelection.value.length) {
    if (publisherConnections.value.length) openMatrixDistribute();
    else matrixNotice.value = ut('k_fa572c56a10c', [publisherRowSelection.value.length]);
  }
}
const { t: tr } = useI18n();
const activeTab = ref<"reference" | "library" | "publish">(
  props.publisherOnly ? "publish" : "reference",
);
const loading = ref(false);
const creating = ref(false);
const notice = ref("");
// Success toasts close themselves; errors stay until dismissed.
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
watch(notice, (value) => {
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = value ? setTimeout(() => (notice.value = ""), 4000) : undefined;
});
onBeforeUnmount(() => {
  if (noticeTimer) clearTimeout(noticeTimer);
});
const errorText = ref("");
const products = ref<Product[]>([]);
const materials = ref<Material[]>([]);
// Library rows are replaced wholesale (never mutated in place), so a shallow
// ref avoids deep-proxying hundreds of shot objects on every refresh.
const tasks = shallowRef<Task[]>([]);
const accounts = ref<Account[]>([]);
const promptVersions = ref<PromptVersion[]>([]);
const promptKind = ref<"image" | "video">("video");
const selectedPromptVersionId = ref("");
const promptEditorName = ref("");
const promptEditorText = ref("");
const promptDrafts = reactive<Record<"image" | "video", { versionId: string; name: string; text: string }>>({
  image: { versionId: "", name: "", text: "" },
  video: { versionId: "", name: "", text: "" },
});
let promptVersionLoadSequence = 0;
const promptVersionBusy = ref(false);
const referenceImagePaths = ref<string[]>([]);
const generationMode = ref<"reference_to_video" | "image_to_video">("reference_to_video");
const zoomPercent = ref<(typeof zoomPercentOptions)[number]>(20);
const selectedProductId = ref("");
// 同款模板: one reference clip copied onto several products.
const styleReference = ref<StyleReference | null>(null);
const styleProductIds = ref<string[]>([]);
const styleProductPickerOpen = ref(false);
const productPickerOpen = ref(false);
const accountDialogOpen = ref(false);
const materialDialogOpen = ref(false);
const retrySettingsOpen = ref(false);
const retrySettingsBusy = ref(false);
const creativeSettings = ref({ imageRetryLimit: 2, qualityCheckerEnabled: true });
const accountName = ref("");
const accountCookieJson = ref("");
const accountSearch = ref("");
const accountStatusFilter = ref<"all" | "enabled" | "disabled">("all");
const accountPage = ref(1);
const accountPageSize = ref(8);
const editingAccountId = ref("");
const selectedMaterialIds = ref<string[]>([]);
const selectedShotIds = ref<string[]>([]);
const publisherTasks = ref<any[]>([]);
const publisherKey = ref("");
const publisherConfigured = ref(false);
const publisherMaskedKey = ref("");
const publisherSyncError = ref("");
const publisherConnection = ref("");
const publisherProduct = ref("");
const publisherTitle = ref("");
/** Text on the TikTok product link; empty = built from the product name. */
const publisherLinkTitle = ref("");
const publisherDescription = ref("");
const publisherTags = ref<string[]>([
  "#TikTok",
  "#好物推荐",
  "#生活分享",
  "#fyp",
  "#viral",
]);
const publisherTagInputOpen = ref(false);
const publisherTagDraft = ref("");
const publisherSchedule = ref("");
const publisherUnifiedSchedule = ref("");
const publisherScheduleMode = ref<"keep" | "unified" | "sequence">("keep");
const publisherSequenceInterval = ref(10);
const publisherConnections = ref<any[]>([]);
const publisherConnectionsLoading = ref(false);
const publisherConnectionsError = ref("");
async function reloadPublisherAccounts() {
  publisherLoadedAt.value = 0;
  await refreshPublisher();
}
const publisherProducts = ref<any[]>([]);
const publisherProductsLoading = ref(false);
const publisherProductsPage = ref(1);
const publisherProductsNextPageToken = ref("");
const publisherProductsPageTokens = ref<string[]>([]);
const publisherProductsTotal = ref<number | undefined>(undefined);
let publisherProductsRequestId = 0;
let publisherProductsSearchTimer: ReturnType<typeof setTimeout> | undefined;
const publisherMusicQuery = ref("");
const publisherMusic = ref<any[]>([]);
const publisherFavoriteMusic = ref<any[]>([]);
const publisherSelectedMusic = ref<any | null>(null);
const publisherMusicLibraryOpen = ref(false);
const publisherMusicPlayingId = ref("");
let publisherMusicAudio: HTMLAudioElement | null = null;
const publisherBrokenMusicCovers = ref(new Set<string>());
const publisherMusicRandomizing = ref(false);
const publisherEditId = ref("");
const publisherVideoPreview = ref<any | null>(null);
// 图文带货：新建 / 修改用同一个窗口
const photoPostOpen = ref(false);
const photoPostTask = ref<any | null>(null);
const photoBlockedAccounts = computed(() => publisherConnections.value.filter((item) => photoLikelyBlocked(item, publisherTasks.value)).map((item) => String(item.uid)));
const publisherKindFilter = ref<"all" | "video" | "photo">("all");
function openPhotoPost(item: any | null = null) {
  photoPostTask.value = item;
  photoPostOpen.value = true;
}
async function onPhotoPostSaved(task: any) {
  photoPostOpen.value = false;
  resetPublisherFilters();
  publisherTasks.value = await window.api.tiktokPublisher.listTasks();
  publisherRowSelection.value = [String(task.id)];
}
function publisherItemName(item: any) {
  return isPhotoPost(item) ? ut('k_photo_count', [item.photoPaths?.length || 0]) : fileName(item?.sourceVideoPath);
}
function publisherProductCount(item: any) {
  return isPhotoPost(item) ? (item.photoProducts || []).filter(Boolean).length : 0;
}
function openPublisherRowProduct(item: any) {
  if (isPhotoPost(item)) return openPhotoPost(item);
  publisherEditId.value = item.id;
  openPublisherSelector("product");
}
const publisherPreviewLinks = ref<ProductCodeLink[]>([]);
const publisherPreviewLinksLoading = ref(false);
const publisherPreviewLinkBusy = ref("");
/** 发布任务是哪个款：先看关联的本地商品，再从标题 / 文件名里认 */
function publisherTaskCode(item: any) {
  if (!item) return "";
  const local = item.localProductId
    ? products.value.find((product) => product.id === item.localProductId)
    : undefined;
  const localCode = normalizeProductCode(local?.code);
  if (localCode) return localCode;
  for (const text of [item.videoTitle, item.productTitle, local?.name, fileName(item.sourceVideoPath).replace(/\.[^.]+$/, "")]) {
    const value = normalizeProductCode(text);
    if (value && isValidProductCode(value) && value.length <= 20) return value;
    const fromTitle = codeFromTitle(text);
    if (fromTitle) return fromTitle;
  }
  return "";
}
const publisherPreviewCode = computed(() => publisherTaskCode(publisherVideoPreview.value));
watch(publisherPreviewCode, async (code) => {
  publisherPreviewLinks.value = [];
  if (!code) return;
  publisherPreviewLinksLoading.value = true;
  try {
    const links = await window.api.productCodes.links(code);
    if (publisherPreviewCode.value === code) publisherPreviewLinks.value = Array.isArray(links) ? links : [];
  } catch {
    publisherPreviewLinks.value = [];
  } finally {
    if (publisherPreviewCode.value === code) publisherPreviewLinksLoading.value = false;
  }
});
async function usePublisherPreviewLink(link: ProductCodeLink) {
  const preview = publisherVideoPreview.value;
  if (!preview || preview.state === "published") return;
  const item = publisherTasks.value.find((row) => String(row.id) === String(preview.id)) || preview;
  publisherPreviewLinkBusy.value = link.productId;
  try {
    if (item.productId !== link.productId) item.productLinkTitle = undefined;
    item.productId = link.productId;
    item.productTitle = link.title;
    await savePublisherRow(item);
    publisherVideoPreview.value =
      publisherTasks.value.find((row) => String(row.id) === String(preview.id)) || item;
    notice.value = ut('k_147a9b3d7f7a', [link.title]);
  } finally {
    publisherPreviewLinkBusy.value = "";
  }
}
/** 店铺商品 ID → 款号 / 商品图，让每行一眼看出选的是哪个款 */
const publisherProductCodes = ref<Record<string, { codes: string[]; image?: string; title: string }>>({});
const publisherProductCodeIds = computed(() =>
  [...new Set(publisherTasks.value.map((item) => String(item.productId || "")).filter(Boolean))].sort().join(","),
);
watch(publisherProductCodeIds, async (joined) => {
  const ids = joined ? joined.split(",").filter((id) => !(id in publisherProductCodes.value)) : [];
  if (!ids.length || !window.api.productCodes?.ofProducts) return;
  try {
    const found = await window.api.productCodes.ofProducts(ids);
    const next = { ...publisherProductCodes.value };
    for (const id of ids) next[id] = found?.[id] || { codes: [], title: "" };
    publisherProductCodes.value = next;
  } catch {
    /* 款号只是辅助信息，查不到就只显示商品名 */
  }
}, { immediate: true });
function publisherRowProduct(item: any) {
  const id = String(item?.productId || "");
  if (!id) return null;
  const known = publisherProductCodes.value[id];
  const shop = publisherProducts.value.find((product) => String(product.id) === id);
  const title = item.productTitle || shop?.title || shop?.name || known?.title || id;
  const code = known?.codes?.length ? known.codes.join(" / ") : codeFromTitle(title) || "";
  const rawImage = known?.image || shop?.coverImagePath || shop?.imageUrl || shop?.image || shop?.cover_url || shop?.image_url || "";
  return { id, title, code, image: rawImage ? previewSrc(rawImage) : "" };
}
/** 店铺商品 → 本地款式（同一个款有的任务只记了店铺商品，也归到一起） */
const publisherShopToLocal = computed(() => {
  const known = new Set(products.value.map((product) => String(product.id)));
  const map = new Map<string, string>();
  for (const item of publisherTasks.value)
    if (item.productId && known.has(String(item.localProductId))) map.set(String(item.productId), String(item.localProductId));
  return map;
});
function publisherTaskProductKey(item: any) {
  const local = String(item?.localProductId || "");
  if (local && products.value.some((product) => String(product.id) === local)) return local;
  const shop = String(item?.productId || "");
  return publisherShopToLocal.value.get(shop) || shop;
}
/** 筛选里只列发布列表用到的款式，多的排前面 */
const publisherFilterProducts = computed(() => {
  const found = new Map<string, { id: string; name: string; coverImagePath: string; count: number }>();
  for (const item of publisherTasks.value) {
    const id = publisherTaskProductKey(item);
    if (!id) continue;
    const row = found.get(id);
    if (row) {
      row.count += 1;
      continue;
    }
    const local = products.value.find((product) => String(product.id) === id);
    const shop = local ? null : publisherRowProduct(item);
    found.set(id, { id, name: local?.name || shop?.title || id, coverImagePath: local?.coverImagePath || shop?.image || "", count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
});
const publisherFilterProductNote = (item: { id: string }) =>
  ut('k_2a23e842e5d2', [publisherFilterProducts.value.find((row) => row.id === item.id)?.count || 0]);
function publisherRowProductTip(item: any) {
  const product = publisherRowProduct(item);
  if (!product) return "";
  return [product.code ? `款号 ${product.code}` : "", product.title, `商品 ID ${product.id}`].filter(Boolean).join("\n");
}
function copyPublisherProductId(id: string) {
  void navigator.clipboard?.writeText(id).then(() => { notice.value = ut('k_68c00b9c4a45', [id]); });
}
const publisherBusy = ref(false);
const publisherLoadedAt = ref(0);
let publisherRefreshPromise: Promise<void> | null = null;
const publisherPrecheckState = ref<"idle" | "running" | "passed" | "failed">("idle");
const publisherPrecheckMessage = ref("");
const publisherPrecheckEnabled = ref(false);
const publisherPickerOpen = ref(false);
const publisherPickerProduct = ref("");
const publisherPickerSelected = ref<string[]>([]);
const publisherPickerSource = ref<"clone" | "live-photo" | "mix" | "creative" | "muse">("clone");
const publisherMuseItems = ref<any[]>([]);
async function loadPublisherMuseVideos() {
  try {
    const queue = await window.api.museCreative?.listJobs?.();
    publisherMuseItems.value = (queue?.jobs || []).filter((job: any) => job.status === "completed" && job.result);
  } catch {
    publisherMuseItems.value = [];
  }
}
/** 混剪成片库里的视频 */
const publisherMixItems = ref<any[]>([]);
async function loadPublisherMixVideos() {
  try {
    publisherMixItems.value = (await window.api.mixStudio?.library?.()) || [];
  } catch {
    publisherMixItems.value = [];
  }
}
const publisherLivePhotoItems = ref<any[]>([]);
const publisherCloneItems = ref<any[]>([]);
const publisherPickerLoading = ref(false);
const publisherPickerPage = ref(1);
const publisherStep = ref(1);
const publisherRowSelection = ref<string[]>([]);
const publisherPage = ref(1);
const publisherPageSize = ref(20);
const publisherFilterStatus = ref("all");
const publisherFilterAccount = ref("all");
const publisherFilterProduct = ref("all");
const publisherFilterDate = ref("");
const publisherAppliedFilters = reactive({
  status: "all",
  account: "all",
  product: "all",
  date: "",
});
const publisherOverviewFilter = ref<
  "all" | "video" | "pending" | "draft" | "published"
>("pending");
const publisherDateInput = ref<HTMLInputElement | null>(null);
const publisherSearch = ref("");
/** 去掉 Electron 自动加的英文前缀，只留真正的原因 */
const publisherSyncErrorText = computed(() => String(publisherSyncError.value || "").replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ""));
const publisherCredentialOpen = ref(false);
/** 页头「发布连接」和选中栏「更多」的下拉，同时只开一个；点别处收起 */
const publisherMenu = ref<"" | "conn" | "more">("");
const closePublisherMenu = () => { publisherMenu.value = ""; };
onMounted(() => window.addEventListener("click", closePublisherMenu));
onBeforeUnmount(() => window.removeEventListener("click", closePublisherMenu));
const publisherDrawerOpen = ref(false);
const publisherDeleteTarget = ref<any | null>(null);
const publisherStatusDetail = ref<any | null>(null);
// 矩阵发布：账号规则 + 一次分发到多个号
const matrixAccountsOpen = ref(false);
const matrixDistributeOpen = ref(false);
const matrixDistributeIds = ref<string[]>([]);
const matrixNotice = ref("");
// GeeLark 云手机：连上后每台手机（× 开启的平台）就是一个发布账号
const geelarkOpen = ref(false);
const geelarkConfigured = ref(false);
async function loadGeelarkStatus() {
  try {
    geelarkConfigured.value = Boolean((await window.api.tiktokPublisher.geelarkStatus()).configured);
  } catch {
    geelarkConfigured.value = false;
  }
}
async function onGeelarkChanged(status: { configured: boolean }) {
  geelarkConfigured.value = status.configured;
  publisherLoadedAt.value = 0;
  await refreshPublisher();
}
// 多语言版
const localizeOpen = ref(false);
const localizeIds = ref<string[]>([]);
const localizeFailedIds = computed(() =>
  publisherSelectedTasks.value.filter((item: any) => item?.localize?.status === "failed").map((item: any) => item.id),
);
function openLocalize() {
  const ids = publisherRowSelection.value.filter((id) => publisherTasks.value.some((item: any) => item.id === id));
  if (!ids.length) {
    publisherSyncError.value = ut('k_3a4720c43293');
    return;
  }
  localizeIds.value = ids;
  localizeOpen.value = true;
}
async function onLocalizeCreated(result: { tasks: any[]; languages: string[] }) {
  publisherRowSelection.value = [];
  publisherTasks.value = await window.api.tiktokPublisher.listTasks();
  const names = result.languages.map((code) => LOCALIZE_LANGUAGES[code as keyof typeof LOCALIZE_LANGUAGES]?.label || code).join("、");
  matrixNotice.value = ut('k_f4498400fc84', [result.tasks.length, names]);
}
async function retryLocalize() {
  publisherTasks.value = await window.api.tiktokPublisher.localizeRetry(localizeFailedIds.value);
}
// 利润视角：已发布的视频对上投放素材后的利润（近 30 天）
const publisherProfit = ref<PublishProfitReport | null>(null);
async function loadPublisherProfit() {
  try {
    publisherProfit.value = await window.api.tiktokPublisher.profitReport();
  } catch {
    publisherProfit.value = null;
  }
}
function publisherTaskProfit(item: any) {
  return item?.state === "published" ? publisherProfit.value?.byTask?.[item.id] : undefined;
}
const publisherConfirmOpen = ref(false);
const publisherConfirmCount = ref(0);
const publisherOverwriteTitle = ref(false);
const publisherOverwriteDescription = ref(false);
const publisherInlineEditId = ref("");
const publisherEditorFields = reactive({
  title: true,
  description: false,
  tags: true,
  product: false,
  schedule: false,
  music: false,
});
const publisherApplyMode = ref<"empty" | "all">("empty");
const publisherSelector = ref<
  "account" | "product" | "music" | "videoProduct" | ""
>("");
const publisherSelectorAfterAccount = ref<"product" | "music" | "">("");
const publisherSelectorQuery = ref("");
const libraryFilter = ref<
  | "all"
  | "completed"
  | "running"
  | "failed"
  | "paused"
  | "success_not_exported"
  | "success_exported"
  | "success_not_subtitled"
>("all");
const libraryViewMode = ref<"grid" | "list">("grid");
const libraryPage = ref(1);
const detailTask = ref<Task | null>(null);
const detailShot = ref<Shot | null>(null);
const detailTab = ref<"overview" | "request">("overview");
const runtimeTask = ref<Task | null>(null);
const runtimeShot = ref<Shot | null>(null);
const liveSubtitleDialogOpen = ref(false);
const subtitleDialogBusy = ref(false);
const subtitleDialogMode = ref<"batch" | "single">("batch");
const subtitleDialogTab = ref<"title" | "template" | "style">("title");
const subtitleTitleStrategy = ref<"single_for_all" | "random_pool">(
  "single_for_all",
);
const subtitleTitleText = ref("");
const subtitleTitlePoolText = ref("");
const subtitleSelectedPreset = ref<SubtitlePresetId>("viral-hook");
const subtitleCaptionStyle = reactive<SubtitleCaptionStyle>({
  fontName: "SimHei",
  fontSize: 68,
  fontColor: "#FFFFFF",
  strokeColor: "#101116",
  strokeWidth: 8,
  shadowColor: "rgba(0, 0, 0, 0.34)",
  shadowBlur: 10,
  position: "bottom",
  textAlign: "center",
  safeMargin: 10,
  maxLines: 2,
  maxWidthRatio: 0.8,
  lineGap: 6,
  bottomMargin: 188,
});
const subtitleDialogTargets = ref<Array<{ taskId: string; shotId: string }>>(
  [],
);
const videoDialog = ref<{ task: Task; shot: Shot } | null>(null);
const deleteTarget = ref<{ task: Task; shot: Shot } | null>(null);
const deleteBusy = ref(false);
const batchDeleteOpen = ref(false);
const batchDeleteBusy = ref(false);
const regionDialogTarget = ref<{ task: Task; shot: Shot } | null>(null);
const regionStage = ref<HTMLElement | null>(null);
const regionBusy = ref(false);
const regionDraft = ref({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
const regionInteraction = ref<{
  mode: "draw" | "move" | "resize";
  corner?: "nw" | "ne" | "sw" | "se";
  startX: number;
  startY: number;
  initial: { x: number; y: number; width: number; height: number };
} | null>(null);
const runtimeDialogOpen = computed({
  get: () => Boolean(runtimeTask.value),
  set: (value: boolean) => {
    if (!value) {
      runtimeTask.value = null;
      runtimeShot.value = null;
    }
  },
});
let refreshTimer: ReturnType<typeof setInterval> | undefined;
let taskRefreshBusy = false;
let stopCreativeChanges: (() => void) | undefined;
let creativeFallbackTicks = 0;
let creativeChangeTimer: ReturnType<typeof setTimeout> | undefined;
const pendingChangedTaskIds = new Set<string>();
// Full task records (logs, request traces) are only loaded for the task shown
// in the runtime panel or the detail dialog; the library uses summary rows.
const fullTasks = shallowRef<Record<string, Task>>({});
function fullTaskOf(task?: Task | null) {
  if (!task) return null;
  return fullTasks.value[task.id] || task;
}
function fullShotOf(task?: Task | null, shot?: Shot | null) {
  if (!task || !shot) return shot || null;
  return (
    fullTasks.value[task.id]?.shots.find((item) => item.shotId === shot.shotId) ||
    shot
  );
}
function openFullTaskIds() {
  return Array.from(
    new Set([detailTask.value?.id, runtimeTask.value?.id].filter(Boolean) as string[]),
  );
}
async function loadFullTask(id: string) {
  try {
    const full = await window.api.tiktokCreative.getTask(id);
    if (!openFullTaskIds().includes(id)) return;
    const next = { ...fullTasks.value };
    if (full) next[id] = full;
    else delete next[id];
    fullTasks.value = next;
  } catch {
    // Detail falls back to the summary row.
  }
}
watch(
  () => openFullTaskIds().join("|"),
  () => {
    const ids = openFullTaskIds();
    const kept: Record<string, Task> = {};
    for (const id of ids) if (fullTasks.value[id]) kept[id] = fullTasks.value[id];
    fullTasks.value = kept;
    for (const id of ids) void loadFullTask(id);
  },
);
function scheduleCreativeChangeFlush() {
  if (creativeChangeTimer) return;
  creativeChangeTimer = setTimeout(() => {
    creativeChangeTimer = undefined;
    void flushCreativeChanges();
  }, 300);
}
async function flushCreativeChanges() {
  if (!pendingChangedTaskIds.size) return;
  // While hidden, keep collecting ids and apply them once visible again.
  if (document.hidden || taskRefreshBusy) return;
  const ids = Array.from(pendingChangedTaskIds);
  pendingChangedTaskIds.clear();
  taskRefreshBusy = true;
  try {
    const rows = (await window.api.tiktokCreative.listSummary({ ids })) as Task[];
    const byId = new Map((Array.isArray(rows) ? rows : []).map((row) => [row.id, row]));
    const changed = new Set(ids);
    const next = tasks.value
      .filter((task) => !changed.has(task.id) || byId.has(task.id))
      .map((task) => byId.get(task.id) || task);
    const known = new Set(next.map((task) => task.id));
    for (const row of byId.values()) if (!known.has(row.id)) next.push(row);
    next.sort(
      (left, right) =>
        Number(right.createdAt || 0) - Number(left.createdAt || 0) ||
        String(right.id).localeCompare(String(left.id)),
    );
    tasks.value = next;
    syncRuntimeSelection();
    if (libraryPage.value > totalPages.value) libraryPage.value = totalPages.value;
    for (const id of openFullTaskIds()) if (changed.has(id)) void loadFullTask(id);
  } catch {
    for (const id of ids) pendingChangedTaskIds.add(id);
  } finally {
    taskRefreshBusy = false;
  }
  if (pendingChangedTaskIds.size) scheduleCreativeChangeFlush();
}
function handleCreativeVisibilityChange() {
  if (!document.hidden && pendingChangedTaskIds.size) scheduleCreativeChangeFlush();
}
let publisherTaskRefreshBusy = false;

const selectedProduct = computed(() =>
  products.value.find((item) => item.id === selectedProductId.value),
);
const enabledAccounts = computed(() =>
  accounts.value.filter((item) => item.enabled),
);
const filteredAccounts = computed(() => {
  const query = accountSearch.value.trim().toLowerCase();
  return accounts.value.filter((account) => {
    const matchesQuery = !query || `${account.name} ${account.id}`.toLowerCase().includes(query);
    const matchesStatus = accountStatusFilter.value === "all"
      || (accountStatusFilter.value === "enabled" ? account.enabled : !account.enabled);
    return matchesQuery && matchesStatus;
  });
});
const accountPageCount = computed(() => Math.max(1, Math.ceil(filteredAccounts.value.length / accountPageSize.value)));
const pagedAccounts = computed(() => {
  const safePage = Math.min(accountPage.value, accountPageCount.value);
  const start = (safePage - 1) * accountPageSize.value;
  return filteredAccounts.value.slice(start, start + accountPageSize.value);
});
const derivedMaterials = computed(() =>
  materials.value.filter(
    (item) =>
      item.materialOrigin === "derived" && Boolean(item.localImagePath?.trim()),
  ),
);
const materialPickerItems = computed<MaterialPickerItem[]>(() =>
  derivedMaterials.value.map((item) => ({
    id: item.id,
    src: previewSrc(item.localImagePath),
    name: fileName(item.localImagePath),
    used: item.usageStatus === "used",
  })),
);
const allShots = computed(() =>
  tasks.value
    .flatMap((task) => task.shots.map((shot) => ({ task, shot })))
    .sort(
      (a, b) =>
        Number(b.shot.createdAt || b.task.createdAt || 0) -
          Number(a.shot.createdAt || a.task.createdAt || 0) ||
        Number(b.task.createdAt || 0) - Number(a.task.createdAt || 0) ||
        Number(b.shot.shotIndex || 0) - Number(a.shot.shotIndex || 0) ||
        String(b.shot.shotId).localeCompare(String(a.shot.shotId)),
    ),
);
const filteredItems = computed(() =>
  allShots.value.filter(({ shot }) => {
    if (libraryFilter.value === "all") return true;
    if (libraryFilter.value === "completed") return shot.status === "completed";
    if (libraryFilter.value === "running")
      return (
        shot.status === "running" ||
        shot.remoteStatus === "processing" ||
        shot.remoteStatus === "queued"
      );
    if (libraryFilter.value === "failed") return shot.status === "failed";
    if (libraryFilter.value === "success_exported")
      return shot.status === "completed" && Boolean(shot.exportedVideoPath);
    if (libraryFilter.value === "success_not_exported")
      return shot.status === "completed" && !shot.exportedVideoPath;
    if (libraryFilter.value === "success_not_subtitled")
      return (
        shot.status === "completed" &&
        !shot.subtitleVideoPath &&
        !shot.subtitleAppliedAt
      );
    return (
      shot.status === "requires_manual" ||
      shot.remoteStatus === "paused_auth" ||
      shot.remoteStatus === "paused_error"
    );
  }),
);
const totalPages = computed(() =>
  Math.max(1, Math.ceil(filteredItems.value.length / libraryPageSize)),
);
const libraryFilterCounts = computed(() => {
  const counts: Record<string, number> = { all: allShots.value.length, running: 0, failed: 0, paused: 0, success_not_exported: 0, success_exported: 0, success_not_subtitled: 0 };
  for (const { shot } of allShots.value) {
    if (shot.status === "running" || shot.remoteStatus === "processing" || shot.remoteStatus === "queued") counts.running += 1;
    if (shot.status === "failed") counts.failed += 1;
    if (shot.status === "requires_manual" || shot.remoteStatus === "paused_auth" || shot.remoteStatus === "paused_error") counts.paused += 1;
    if (shot.status === "completed") {
      if (shot.exportedVideoPath) counts.success_exported += 1; else counts.success_not_exported += 1;
      if (!shot.subtitleVideoPath && !shot.subtitleAppliedAt) counts.success_not_subtitled += 1;
    }
  }
  return counts;
});
const pagedItems = computed(() =>
  filteredItems.value.slice(
    (libraryPage.value - 1) * libraryPageSize,
    libraryPage.value * libraryPageSize,
  ),
);
const completedCount = computed(
  () => allShots.value.filter(({ shot }) => shot.status === "completed").length,
);
const runningCount = computed(
  () =>
    allShots.value.filter(
      ({ shot }) =>
        shot.status === "running" || shot.remoteStatus === "processing",
    ).length,
);
const selectedPromptVersion = computed(() =>
  promptVersions.value.find(
    (item) => item.id === selectedPromptVersionId.value,
  ),
);
const publishedShotMap = computed(
  () =>
    new Map(
      publisherTasks.value
        .filter((item) => item.sourceShotId && item.state === "published")
        .map((item) => [item.sourceShotId, item]),
    ),
);
const publisherPickerItems = computed(() =>
  allShots.value.filter(
    ({ task, shot }) =>
      shot.status === "completed" &&
      Boolean(shot.resultVideoPath || shot.subtitleVideoPath) &&
      !publishedShotMap.value.has(shot.shotId) &&
      (!publisherPickerProduct.value ||
        task.productId === publisherPickerProduct.value),
  ),
);
const publisherPublishedPaths = computed(
  () =>
    new Set(
      publisherTasks.value
        .filter((item) => item.state === "published")
        .map((item) => String(item.sourceVideoPath || "").toLowerCase()),
    ),
);
type PublisherPickerSource = "clone" | "live-photo" | "mix" | "creative" | "muse";
function buildPublisherSourceItems(source: PublisherPickerSource) {
  if (source === "creative") {
    return publisherPickerItems.value.map(({ task, shot }) => ({
      key: `creative:${shot.shotId}`,
      taskId: task.id,
      shotId: shot.shotId,
      title: task.productName || "Unassigned product",
      filePath: shot.subtitleVideoPath || shot.resultVideoPath || "",
      posterPath: shot.posterPath || shot.imagePath || "",
      productId: task.productId || "",
      createdAt: shot.createdAt,
    }));
  }
  if (source === "muse") {
    return publisherMuseItems.value.map((job) => ({
      key: `muse:${job.id}`,
      title: job.productName || "Muse",
      filePath: job.subtitleVideoPath || job.result?.videoPath || "",
      posterPath: job.posterPath || job.imagePath || "",
      productId: job.productId || "",
      sourceRef: `muse:${job.id}`,
      createdAt: job.createdAt,
    }));
  }
  if (source === "mix") {
    return publisherMixItems.value
      .filter((item) => item.publishState !== "published")
      .map((item) => {
        const productName = products.value.find((product) => String(product.id) === item.productId)?.name || ut('k_14a393b94e99');
        const videoTitle = String(item.title || "").replace(/\s+/g, " ").trim().slice(0, 150);
        return {
          key: `mix:${item.id}`,
          title: videoTitle ? `${productName} · ${videoTitle}` : productName,
          filePath: item.outPath,
          posterPath: item.posterPath || item.hookThumbnailPath || "",
          productId: item.productId || "",
          sourceRef: `mix:${item.id}`,
          videoTitle,
          mixId: item.id,
          createdAt: item.renderedAt,
        };
      });
  }
  if (source === "live-photo") {
    return publisherLivePhotoItems.value.map((item) => ({
      key: `live-photo:${item.id}`,
      title:
        item.productSnapshot?.name ||
        fileName(publisherLivePhotoPath(item)) ||
        "Unassigned product",
      filePath: publisherLivePhotoPath(item),
      posterPath:
        item.livePhotoImagePath ||
        item.previewImagePath ||
        item.referenceImagePath ||
        "",
      productId: item.productId || item.productSnapshot?.id || "",
      createdAt: item.createdAt,
    }));
  }
  return publisherCloneItems.value.map((item) => ({
    key: `clone:${item.id}`,
    title: item.boundProductSnapshot?.name || item.productName || item.title,
    filePath: item.finalOutputPath,
    posterPath: item.coverAssetPath || "",
    productId: item.productId || item.boundProductSnapshot?.id || "",
    createdAt: item.updatedAt,
  }));
}
const publisherSourceItems = computed(() =>
  buildPublisherSourceItems(publisherPickerSource.value),
);
function isPublisherItemUnpublished(item: { filePath?: string }) {
  return !publisherPublishedPaths.value.has(String(item.filePath).toLowerCase());
}
/** 当前来源里所有未发布视频（不看商品筛选），用于商品下拉的计数。 */
const publisherUnpublishedSourceItems = computed(() =>
  publisherSourceItems.value.filter(isPublisherItemUnpublished),
);
const publisherFilteredSourceItems = computed(() =>
  publisherUnpublishedSourceItems.value.filter(
    (item) =>
      !publisherPickerProduct.value ||
      item.productId === publisherPickerProduct.value,
  ),
);
const publisherPickerSourceTabs = computed(() =>
  (
    [
      { key: "clone", label: ut('k_c91a9677bb7d') },
      { key: "live-photo", label: ut('k_7a36e3422a72') },
      { key: "mix", label: ut('k_2caef64b2789') },
      { key: "creative", label: ut('k_b4cc9406a5de') },
      { key: "muse", label: ut('k_2a547ae4e5ea') },
    ] as { key: PublisherPickerSource; label: string }[]
  )
    .filter((tab) => tab.key !== "muse" || publisherMuseItems.value.length)
    .map((tab) => ({
      ...tab,
      count: buildPublisherSourceItems(tab.key).filter(isPublisherItemUnpublished).length,
    })),
);
function choosePublisherPickerSource(source: PublisherPickerSource) {
  if (publisherPickerSource.value === source) return;
  publisherPickerSource.value = source;
  publisherPickerSelected.value = [];
  publisherPickerPage.value = 1;
}
/** 商品下拉：只列当前来源里有未发布视频的商品，右侧显示数量。 */
const publisherPickerProductOptions = computed(() => {
  const counts = new Map<string, number>();
  for (const item of publisherUnpublishedSourceItems.value) {
    const id = String(item.productId || "");
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const options = products.value
    .filter(
      (product) =>
        counts.has(String(product.id)) ||
        String(product.id) === publisherPickerProduct.value,
    )
    .map((product) => ({
      value: String(product.id),
      label: product.name,
      meta: String(counts.get(String(product.id)) || 0),
    }));
  return [
    {
      value: "",
      label: ut('k_4b2301945ea3'),
      meta: String(publisherUnpublishedSourceItems.value.length),
    },
    ...options,
  ];
});
const publisherPickerPageAllSelected = computed(
  () =>
    publisherPagedSourceItems.value.length > 0 &&
    publisherPagedSourceItems.value.every((item) =>
      publisherPickerSelected.value.includes(item.key),
    ),
);
function togglePublisherPickerPage() {
  const keys = publisherPagedSourceItems.value.map((item) => item.key);
  publisherPickerSelected.value = publisherPickerPageAllSelected.value
    ? publisherPickerSelected.value.filter((key) => !keys.includes(key))
    : [...new Set([...publisherPickerSelected.value, ...keys])];
}
const publisherPickerPageCount = computed(() =>
  Math.max(
    1,
    Math.ceil(
      publisherFilteredSourceItems.value.length / publisherPickerPageSize,
    ),
  ),
);
const publisherPagedSourceItems = computed(() => {
  const start = (publisherPickerPage.value - 1) * publisherPickerPageSize;
  return publisherFilteredSourceItems.value.slice(
    start,
    start + publisherPickerPageSize,
  );
});
const publisherConnectionItem = computed(() =>
  publisherConnections.value.find(
    (item) => item.uid === publisherConnection.value,
  ),
);
const publisherProductItem = computed(() =>
  publisherProducts.value.find((item) => item.id === publisherProduct.value),
);
const publisherAutoLinkTitle = computed(() =>
  buildProductLinkTitle({ productTitle: publisherProductItem.value?.title || publisherProductItem.value?.name || "" }),
);
const publisherMusicItems = computed(() => {
  const favoriteIds = new Set(
    publisherFavoriteMusic.value.map((item) => String(item.id)),
  );
  const query = publisherSelectorQuery.value.trim().toLowerCase();
  const searchItems = publisherMusic.value.filter((item) => {
    if (favoriteIds.has(String(item.id))) return false;
    if (!query) return true;
    return `${item.title || ""} ${item.author || ""}`
      .toLowerCase()
      .includes(query);
  });
  return [...publisherFavoriteMusic.value, ...searchItems];
});
const publisherFilteredConnections = computed(() =>
  publisherConnections.value.filter((item) =>
    String(item.name || "")
      .toLowerCase()
      .includes(publisherSelectorQuery.value.toLowerCase()),
  ),
);
const publisherFilteredProducts = computed(() =>
  publisherProducts.value,
);
const publisherProductsPageCount = computed(() =>
  publisherProductsTotal.value === undefined
    ? undefined
    : Math.max(1, Math.ceil(publisherProductsTotal.value / publisherProductsPageSize)),
);
const publisherPreviewTask = computed(() => publisherTasks.value[0]);
const publisherPendingTasks = computed(() =>
  publisherTasks.value.filter((item) => item.state !== "published"),
);
const publisherSelectedTasks = computed(() => {
  const selected = publisherPendingTasks.value.filter((item) =>
    publisherRowSelection.value.includes(String(item.id)),
  );
  return selected.length ? selected : publisherPendingTasks.value;
});
const filteredPublisherTasks = computed(() =>
  publisherTasks.value.filter((item) => {
    if (publisherKindFilter.value !== "all" && isPhotoPost(item) !== (publisherKindFilter.value === "photo")) return false;
    if (
      publisherOverviewFilter.value === "pending" &&
      item.state === "published"
    )
      return false;
    if (
      publisherOverviewFilter.value === "draft" &&
      item.state !== "draft"
    )
      return false;
    if (
      publisherOverviewFilter.value === "published" &&
      item.state !== "published"
    )
      return false;
    if (
      publisherAppliedFilters.status === "pending" &&
      item.state === "published"
    )
      return false;
    if (
      publisherAppliedFilters.status !== "all" &&
      publisherAppliedFilters.status !== "pending" &&
      item.state !== publisherAppliedFilters.status
    )
      return false;
    if (
      publisherAppliedFilters.account !== "all" &&
      item.connectionUid !== publisherAppliedFilters.account
    )
      return false;
    if (
      publisherAppliedFilters.product !== "all" &&
      publisherTaskProductKey(item) !== publisherAppliedFilters.product
    )
      return false;
    if (publisherAppliedFilters.date) {
      const rawDate = item.scheduleAt || item.createdAt || item.updatedAt;
      const itemDate = rawDate
        ? new Date(rawDate).toLocaleDateString("en-CA")
        : "";
      if (itemDate !== publisherAppliedFilters.date) return false;
    }
    const q = publisherSearch.value.trim().toLowerCase();
    return (
      !q ||
      `${item.sourceVideoPath || ""} ${item.videoTitle || ""} ${item.productTitle || ""}`
        .toLowerCase()
        .includes(q)
    );
  }).sort((a, b) => {
    const createdA = new Date(a.createdAt || 0).getTime();
    const createdB = new Date(b.createdAt || 0).getTime();
    return createdB - createdA;
  }),
);
const publisherPageCount = computed(() =>
  Math.max(
    1,
    Math.ceil(filteredPublisherTasks.value.length / publisherPageSize.value),
  ),
);
const publisherPaginationItems = computed<Array<number | "ellipsis-left" | "ellipsis-right">>(
  () => {
    const total = publisherPageCount.value;
    const current = publisherPage.value;
    if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

    const pages: Array<number | "ellipsis-left" | "ellipsis-right"> = [1];
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    if (start > 2) pages.push("ellipsis-left");
    for (let page = start; page <= end; page += 1) pages.push(page);
    if (end < total - 1) pages.push("ellipsis-right");
    pages.push(total);
    return pages;
  },
);
const pagedPublisherTasks = computed(() =>
  filteredPublisherTasks.value.slice(
    (publisherPage.value - 1) * publisherPageSize.value,
    publisherPage.value * publisherPageSize.value,
  ),
);
const publisherOverviewTabs = computed(() => [
  { key: "all" as const, label: ut('k_778fc8f99453'), count: publisherTasks.value.length },
  { key: "pending" as const, label: ut('k_0654678dec5f'), count: publisherPendingTasks.value.length },
  { key: "draft" as const, label: ut('k_0f436818c0b4'), count: publisherTasks.value.filter((item) => item.state === "draft").length },
  { key: "published" as const, label: ut('k_176a2eb4eb17'), count: publisherTasks.value.filter((item) => item.state === "published").length },
]);
const publisherFiltersActive = computed(() =>
  Boolean(
    publisherSearch.value.trim() ||
      publisherKindFilter.value !== "all" ||
      publisherAppliedFilters.status !== "all" ||
      publisherAppliedFilters.account !== "all" ||
      publisherAppliedFilters.product !== "all" ||
      publisherAppliedFilters.date,
  ),
);
const publisherSelectableIds = computed(() =>
  filteredPublisherTasks.value
    .filter((item) => item.state !== "published")
    .map((item) => String(item.id)),
);
const publisherAllVisibleSelected = computed(
  () =>
    publisherSelectableIds.value.length > 0 &&
    publisherSelectableIds.value.every((id) => publisherRowSelection.value.includes(id)),
);
const runtimeLogs = computed<LogItem[]>(() => {
  const task = fullTaskOf(runtimeTask.value);
  const shot = fullShotOf(runtimeTask.value, runtimeShot.value);
  if (!task) return [];
  const requestLogs: LogItem[] = (shot?.requestTrace || []).map(
    (trace, index) => ({
      id: `request-${shot?.shotId || task.id}-${trace.capturedAt}-${index}`,
      level: "info",
      message: `[tiktok-creative] ${trace.stage} request: ${trace.method} ${trace.url}`,
      time: trace.capturedAt,
    }),
  );
  return [...(task.logs || []), ...(shot?.logs || []), ...requestLogs]
    .filter((item) => item && String(item.message || "").trim())
    .sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
});
const subtitleEligibleItems = computed(() =>
  allShots.value.filter(
    ({ shot }) =>
      selectedShotIds.value.includes(shot.shotId) &&
      Boolean(shot.resultVideoPath),
  ),
);
const subtitleDialogItems = computed(() =>
  subtitleDialogTargets.value.length
    ? allShots.value.filter(
        ({ task, shot }) =>
          subtitleDialogTargets.value.some(
            (item) => item.taskId === task.id && item.shotId === shot.shotId,
          ) && Boolean(shot.resultVideoPath),
      )
    : subtitleEligibleItems.value,
);

const subtitlePresets = computed<
  Array<{
    id: SubtitlePresetId;
    name: string;
    summary: string;
    style: Partial<SubtitleCaptionStyle>;
  }>
>(() => [
  {
    id: "viral-hook",
    name: tr("autoUi.k_469e324ba51b"),
    summary: tr("autoUi.k_4590ac4b0a19"),
    style: {
      fontName: "SimHei",
      fontSize: 68,
      fontColor: "#FFFFFF",
      strokeColor: "#101116",
      strokeWidth: 8,
      shadowColor: "rgba(0, 0, 0, 0.34)",
      shadowBlur: 10,
      position: "bottom",
      textAlign: "center",
      safeMargin: 10,
      maxLines: 2,
      maxWidthRatio: 0.8,
      lineGap: 6,
      bottomMargin: 188,
    },
  },
  {
    id: "deal-punch",
    name: tr("autoUi.k_16d824cf7aac"),
    summary: tr("autoUi.k_e11f729375a4"),
    style: {
      fontName: "Microsoft YaHei",
      fontSize: 64,
      fontColor: "#FFF7D6",
      strokeColor: "#17181F",
      strokeWidth: 6,
      shadowColor: "rgba(4, 6, 12, 0.42)",
      shadowBlur: 12,
      position: "bottom",
      textAlign: "center",
      safeMargin: 11,
      maxLines: 2,
      maxWidthRatio: 0.76,
      lineGap: 6,
      bottomMargin: 194,
    },
  },
  {
    id: "premium-drop",
    name: tr("autoUi.k_f958549b03fe"),
    summary: tr("autoUi.k_7d570b2ce11a"),
    style: {
      fontName: "Noto Sans SC",
      fontSize: 58,
      fontColor: "#F8FAFF",
      strokeColor: "#12131A",
      strokeWidth: 2,
      shadowColor: "rgba(5, 8, 16, 0.56)",
      shadowBlur: 16,
      position: "bottom",
      textAlign: "center",
      safeMargin: 14,
      maxLines: 2,
      maxWidthRatio: 0.68,
      lineGap: 8,
      bottomMargin: 212,
    },
  },
]);
function publisherAccountName(item: any) {
  if (item?.connectionName) return item.connectionName;
  const uid = item?.connectionUid;
  if (!uid) return ut('k_d4a3a3da61b0');
  return publisherConnections.value.find((account: any) => account.uid === uid)?.name || uid;
}
const matrixFailedVariantIds = computed(() =>
  publisherSelectedTasks.value.filter((item: any) => item?.variant?.status === "failed").map((item: any) => item.id),
);
function openMatrixDistribute() {
  const ids = publisherRowSelection.value.filter((id) => {
    const task = publisherTasks.value.find((item: any) => item.id === id);
    return task && !["published", "queued", "scheduled", "publishing", "result_unknown"].includes(task.state);
  });
  if (!ids.length) {
    publisherSyncError.value = ut('k_5a2a8e744e4c');
    return;
  }
  matrixDistributeIds.value = ids;
  matrixDistributeOpen.value = true;
}
function openMatrixAccounts() {
  matrixDistributeOpen.value = false;
  matrixAccountsOpen.value = true;
}
async function onMatrixDistributed(result: any) {
  publisherRowSelection.value = [];
  publisherTasks.value = await window.api.tiktokPublisher.listTasks();
  const parts = [`已分发出 ${result?.tasks?.length || 0} 条发布任务`];
  if (result?.variants) parts.push(`${result.variants} 条正在后台生成不同版本，生成完就能提交`);
  if (result?.skipped?.length) parts.push(`跳过 ${[...new Set(result.skipped.map((s: any) => s.name))].join("、")}（暂停或排不下）`);
  matrixNotice.value = parts.join("；") + "。";
}
async function retryMatrixVariants() {
  publisherTasks.value = await window.api.tiktokPublisher.matrixRetryVariants(matrixFailedVariantIds.value);
}
async function useMatrixOriginal() {
  publisherTasks.value = await window.api.tiktokPublisher.matrixUseOriginal(matrixFailedVariantIds.value);
}
function openPublisherStatusDetail(item: any) {
  publisherStatusDetail.value = item;
}
function closePublisherStatusDetail() {
  publisherStatusDetail.value = null;
}
function statusLabel(shot: Shot) {
  if (shot.status === "completed") return tr("autoUi.k_e99b48a29bdf");
  if (shot.status === "failed") return tr("autoUi.k_3e3c8068bb0e");
  if (shot.awaitingStillPick) return ut('k_506de8d2ad88');
  if (shot.lastError?.includes("[image_retry_exhausted]"))
    return tr("autoUi.k_5b6a2e788b38");
  if (shot.remoteStatus === "paused_auth") return tr("autoUi.k_507c5e3e12fd");
  if (
    shot.remoteStatus === "paused_error" &&
    shot.lastError?.includes("[official_create_unconfirmed]")
  )
    return tr("autoUi.k_61001db409bf");
  if (shot.remoteStatus === "paused_error") return tr("autoUi.k_fcbae46bf890");
  if (shot.remoteStatus === "processing") return tr("autoUi.k_dbaa2b826577");
  if (shot.remoteStatus === "queued") return tr("autoUi.k_4dcbbcfa6154");
  return tr("autoUi.k_4f1f8aa3ffd7");
}
function libraryFilterLabel(value: string = libraryFilter.value) {
  const labels: Record<string, string> = {
    all: tr("autoUi.k_778fc8f99453"),
    failed: tr("autoUi.k_3e3c8068bb0e"),
    success_not_exported: "成功未导出",
    success_exported: "成功已导出",
    success_not_subtitled: "成功未加字幕",
    completed: tr("autoUi.k_e99b48a29bdf"),
    running: tr("autoUi.k_fcb979ef0b91"),
    paused: tr("autoUi.k_130448bce675"),
  };
  return labels[value] || labels.all;
}
function setLibraryFilter(value: typeof libraryFilter.value) {
  libraryFilter.value = value;
  libraryPage.value = 1;
}
function accountState(account: Account) {
  if (!account.enabled) return tr("autoUi.k_6c7dcbb73a59");
  if (account.state === "ready")
    return account.credit === undefined
      ? tr("autoUi.k_e91365cf9ed9")
      : tr("autoUi.k_01f834e6a36a", { p0: account.credit });
  if (account.state === "expired") return tr("autoUi.k_5ec33b304674");
  if (account.state === "insufficient_credit")
    return tr("autoUi.k_c10f1b66bbbd", {
      p0: account.credit === undefined ? "" : ` · ${account.credit}`,
    });
  if (account.state === "error") return tr("autoUi.k_92d705e913f9");
  return tr("autoUi.k_b681ca1274b8");
}
function setPromptVersion(id: string) {
  const item = promptVersions.value.find((version) => version.id === id);
  if (!item) return;
  selectedPromptVersionId.value = id;
  promptEditorName.value = item.name;
  promptEditorText.value = item.prompt;
  savePromptDraft();
}
function savePromptDraft() {
  promptDrafts[promptKind.value] = {
    versionId: selectedPromptVersionId.value,
    name: promptEditorName.value,
    text: promptEditorText.value,
  };
}
watch([selectedPromptVersionId, promptEditorName, promptEditorText], savePromptDraft, { flush: "sync" });
async function loadPromptVersions(kind: "image" | "video") {
  if (promptKind.value !== kind) return;
  const requestId = ++promptVersionLoadSequence;
  const versions = await window.api.tiktokCreative.listPromptVersions(kind);
  if (requestId !== promptVersionLoadSequence || promptKind.value !== kind) return;
  promptVersions.value = Array.isArray(versions) ? versions : [];
  const draft = { ...promptDrafts[kind] };
  const selected = promptVersions.value.find((item) => item.id === draft.versionId)
    || promptVersions.value.find((item) => item.active)
    || promptVersions.value[0];
  if (!selected) {
    selectedPromptVersionId.value = "";
    promptEditorName.value = "";
    promptEditorText.value = "";
    savePromptDraft();
    return;
  }
  selectedPromptVersionId.value = selected.id;
  promptEditorName.value = draft.versionId === selected.id ? draft.name : selected.name;
  promptEditorText.value = draft.versionId === selected.id ? draft.text : selected.prompt;
  savePromptDraft();
}
function syncRuntimeSelection() {
  if (!runtimeTask.value) return;
  const task = tasks.value.find((item) => item.id === runtimeTask.value?.id);
  if (!task) {
    runtimeTask.value = null;
    runtimeShot.value = null;
    return;
  }
  const shotId = runtimeShot.value?.shotId;
  runtimeTask.value = task;
  runtimeShot.value =
    task.shots.find((item) => item.shotId === shotId) || task.shots[0] || null;
}

async function refresh(silent = false) {
  if (!silent) loading.value = true;
  try {
    const requestedPromptKind = promptKind.value;
    const [taskRows, productRows, accountResult, settings] = await Promise.all([
      window.api.tiktokCreative.listSummary(),
      window.api.products.list(),
      window.api.tiktokCreative.listAccounts(),
      window.api.tiktokCreative.getSettings(),
    ]);
    tasks.value = Array.isArray(taskRows) ? taskRows : [];
    syncRuntimeSelection();
    products.value = Array.isArray(productRows) ? productRows : [];
    accounts.value = Array.isArray(accountResult?.accounts)
      ? accountResult.accounts
      : [];
    creativeSettings.value.imageRetryLimit = Math.max(
      0,
      Math.min(20, Math.floor(Number(settings?.imageRetryLimit) || 0)),
    );
    creativeSettings.value.qualityCheckerEnabled = settings?.qualityCheckerEnabled !== false;
    if (!selectedProductId.value && products.value[0])
      selectedProductId.value = products.value[0].id;
    await loadPromptVersions(requestedPromptKind);
    if (libraryPage.value > totalPages.value)
      libraryPage.value = totalPages.value;
  } catch (error: any) {
    if (!silent) errorText.value = error?.message || String(error);
  } finally {
    if (!silent) loading.value = false;
  }
}
async function refreshTaskRows() {
  if (taskRefreshBusy || document.hidden) return;
  taskRefreshBusy = true;
  try {
    const taskRows = await window.api.tiktokCreative.listSummary();
    tasks.value = Array.isArray(taskRows) ? taskRows : [];
    syncRuntimeSelection();
    if (libraryPage.value > totalPages.value)
      libraryPage.value = totalPages.value;
  } catch {
    // Background refresh failures remain silent until the next user action.
  } finally {
    taskRefreshBusy = false;
  }
}
async function loadMaterials() {
  const rows = await window.api.productImageMaterials.listMaterials({
    userId: "desktop-local",
    filters: { category: "all", usageStatus: "all" },
  });
  materials.value = Array.isArray(rows) ? rows : [];
}
async function pickReferenceImages() {
  const paths = await window.api.pickFiles({
    title: tr("autoUi.k_7a2304707046"),
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }],
    multiple: true,
  });
  referenceImagePaths.value = Array.from(
    new Set([
      ...referenceImagePaths.value,
      ...(Array.isArray(paths) ? paths : []),
    ]),
  );
}
async function pickReferenceImagesFromAssetLibrary() {
  const selected = await openAssetLibraryPicker({ type: "image", multiple: true });
  if (!selected?.length) return;
  referenceImagePaths.value = Array.from(
    new Set([
      ...referenceImagePaths.value,
      ...selected.map((item) => item.filePath),
    ]),
  );
}
async function openMaterialPicker() {
  await loadMaterials();
  selectedMaterialIds.value = [];
  materialDialogOpen.value = true;
}
async function addMaterials() {
  const selected = derivedMaterials.value.filter((item) => selectedMaterialIds.value.includes(item.id))
  if (!selected.length) return
  referenceImagePaths.value = Array.from(
    new Set([
      ...referenceImagePaths.value,
      ...selected.map((item) => item.localImagePath),
    ]),
  );
  await Promise.all(selected.map((item) =>
    window.api.productImageMaterials.updateUsageStatus({
      userId: "desktop-local",
      materialId: item.id,
      usageStatus: "used",
    }).catch(() => null),
  ));
  materials.value = materials.value.map((item) =>
    selected.some((entry) => entry.id === item.id) ? { ...item, usageStatus: "used" } : item,
  );
  materialDialogOpen.value = false;
}
async function saveRetrySettings() {
  retrySettingsBusy.value = true;
  errorText.value = "";
  try {
    const imageRetryLimit = Math.max(
      0,
      Math.min(20, Math.floor(Number(creativeSettings.value.imageRetryLimit) || 0)),
    );
    const saved = await window.api.tiktokCreative.saveSettings({ imageRetryLimit, qualityCheckerEnabled: creativeSettings.value.qualityCheckerEnabled });
    creativeSettings.value.imageRetryLimit = Number(saved?.imageRetryLimit) || 0;
    creativeSettings.value.qualityCheckerEnabled = saved?.qualityCheckerEnabled !== false;
    retrySettingsOpen.value = false;
    notice.value = tr("tiktokCreative.retry.saved");
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    retrySettingsBusy.value = false;
  }
}
async function createStyleReferenceTasks() {
  const template = styleReference.value;
  const productIds = [...styleProductIds.value];
  if (!template || !productIds.length) return;
  if (!enabledAccounts.value.length) {
    accountDialogOpen.value = true;
    errorText.value = tr("autoUi.k_e13c090fda1b");
    return;
  }
  creating.value = true;
  notice.value = "";
  errorText.value = "";
  try {
    const result = await window.api.tiktokCreative.createFromStyleReference({
      styleReferenceId: template.id,
      productIds,
      mode: generationMode.value,
    });
    notice.value = ut('k_b06bbf152aea', [result?.count ?? productIds.length]);
    styleProductIds.value = [];
    libraryPage.value = 1;
    setActiveTab("library");
    await refresh();
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    creating.value = false;
  }
}
async function createTasks() {
  if (styleReference.value) return createStyleReferenceTasks();
  if (!referenceImagePaths.value.length || !selectedProductId.value) return;
  if (!enabledAccounts.value.length) {
    accountDialogOpen.value = true;
    errorText.value = tr("autoUi.k_e13c090fda1b");
    return;
  }
  const imagePaths = [...referenceImagePaths.value];
  creating.value = true;
  notice.value = "";
  errorText.value = "";
  try {
    await window.api.tiktokCreative.createFromReference({
      referenceImagePaths: imagePaths,
      productId: selectedProductId.value,
      prompt: promptDrafts.video.text.trim(),
      promptKind: "video",
      promptVersionId: promptDrafts.video.versionId || undefined,
      durationSec: 10,
      mode: generationMode.value,
      zoomPercent: generationMode.value === "image_to_video" ? zoomPercent.value : undefined,
    });
    notice.value = tr("autoUi.k_43510a9cf14d", { p0: imagePaths.length });
    referenceImagePaths.value = [];
    libraryPage.value = 1;
    setActiveTab("library");
    await refresh();
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    creating.value = false;
  }
}
async function savePrompt(mode: "update" | "copy" | "activate" | "rollback") {
  if (!selectedPromptVersionId.value) return;
  promptVersionBusy.value = true;
  try {
    if (mode === "update")
      await window.api.tiktokCreative.updatePromptVersion({
        id: selectedPromptVersionId.value,
        name: promptEditorName.value,
        prompt: promptEditorText.value,
        kind: promptKind.value,
      });
    if (mode === "copy") {
      const created = await window.api.tiktokCreative.createPromptVersion({
        name: promptEditorName.value || "TikTok Prompt Copy",
        prompt: promptEditorText.value,
        kind: promptKind.value,
      });
      selectedPromptVersionId.value = created.id;
    }
    if (mode === "activate")
      await window.api.tiktokCreative.activatePromptVersion({
        id: selectedPromptVersionId.value,
        kind: promptKind.value,
      });
    if (mode === "rollback") {
      const created = await window.api.tiktokCreative.rollbackPromptVersion({
        id: selectedPromptVersionId.value,
        kind: promptKind.value,
      });
      selectedPromptVersionId.value = created.id;
    }
    await refresh(true);
    setPromptVersion(selectedPromptVersionId.value);
    notice.value = tr("autoUi.k_8a527575cb30");
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    promptVersionBusy.value = false;
  }
}

async function switchPromptKind(kind: "image" | "video") {
  if (promptKind.value === kind) return;
  savePromptDraft();
  const draft = { ...promptDrafts[kind] };
  promptKind.value = kind;
  selectedPromptVersionId.value = draft.versionId;
  promptEditorName.value = draft.name;
  promptEditorText.value = draft.text;
  await loadPromptVersions(kind);
}
async function importCookieFile() {
  const paths = await window.api.pickFiles({
    title: tr("autoUi.k_104146c36850"),
    filters: [{ name: "JSON", extensions: ["json", "txt"] }],
    multiple: false,
  });
  const path = String(paths?.[0] || "").trim();
  if (!path) return;
  const result = await window.api.readFileAsBase64({ path });
  accountCookieJson.value = decodeURIComponent(
    escape(atob(String(result || ""))),
  );
  if (!accountName.value)
    accountName.value = fileName(path).replace(/\.(json|txt)$/i, "");
}
function resetAccountForm() {
  editingAccountId.value = "";
  accountName.value = "";
  accountCookieJson.value = "";
}
function editAccount(account: Account) {
  editingAccountId.value = account.id;
  accountName.value = account.name;
  accountCookieJson.value = "";
}
async function saveAccount() {
  const accountId = editingAccountId.value;
  const cookieJson = accountCookieJson.value.trim();
  if (!accountId && !cookieJson) return;
  try {
    if (accountId && !cookieJson)
      await window.api.tiktokCreative.updateAccount({
        id: accountId,
        name: accountName.value,
      });
    else
      await window.api.tiktokCreative.importAccount({
        id: accountId || undefined,
        name: accountName.value,
        cookieJson,
      });
    resetAccountForm();
    await refresh(true);
    notice.value = accountId
      ? tr("autoUi.k_cd03db685a54")
      : tr("autoUi.k_9bd43c5d51d0");
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  }
}
async function testAccount(account: Account) {
  try {
    await window.api.tiktokCreative.testAccount(account.id);
    await refresh(true);
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  }
}
async function removeAccount(account: Account) {
  if (!(await askConfirm(tr("autoUi.k_75152608946f", { p0: account.name }), { danger: true })))
    return;
  await window.api.tiktokCreative.removeAccount(account.id);
  await refresh(true);
}
async function toggleAccount(account: Account) {
  await window.api.tiktokCreative.updateAccount({
    id: account.id,
    enabled: !account.enabled,
  });
  await refresh(true);
}
async function moveAccount(account: Account, direction: -1 | 1) {
  const ordered = [...accounts.value].sort((a, b) => a.priority - b.priority);
  const index = ordered.findIndex((item) => item.id === account.id);
  const target = ordered[index + direction];
  if (!target) return;
  await window.api.tiktokCreative.updateAccount({
    id: account.id,
    priority: target.priority,
  });
  await window.api.tiktokCreative.updateAccount({
    id: target.id,
    priority: account.priority,
  });
  await refresh(true);
}
/** 贴真实商品出了几张图：挑一张再做视频 */
const stillPickTarget = ref<{ task: Task; shot: Shot } | null>(null);
const stillPickSource = computed<StillPickSource | undefined>(() => {
  const target = stillPickTarget.value;
  if (!target) return undefined;
  const payload = { id: target.task.id, shotId: target.shot.shotId };
  return {
    load: () => window.api.tiktokCreative.getStillCandidates(payload),
    pick: (index: number) => window.api.tiktokCreative.pickStill({ ...payload, index }),
    regenerate: () => window.api.tiktokCreative.regenerateStills(payload),
  };
});
async function onStillPicked(regenerated: boolean) {
  stillPickTarget.value = null;
  notice.value = regenerated ? ut('k_91a99414e8ab') : ut('k_34505caea6ac');
  await refresh();
}

async function retryShot(task: Task, shot: Shot) {
  await window.api.tiktokCreative.retryShot({
    id: task.id,
    shotId: shot.shotId,
    retryMode: 'manual_once',
  });
  await refresh(true);
}
async function continueWithVideo(task: Task, shot: Shot) {
  errorText.value = '';
  try {
    await window.api.tiktokCreative.continueWithVideo({ id: task.id, shotId: shot.shotId });
    notice.value = tr('tiktokCreative.retry.continueWithVideoStarted');
    await refresh(true);
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  }
}
function regionStyle() {
  return {
    left: `${regionDraft.value.x * 100}%`,
    top: `${regionDraft.value.y * 100}%`,
    width: `${regionDraft.value.width * 100}%`,
    height: `${regionDraft.value.height * 100}%`,
  };
}
function openRegionEditor(task: Task, shot: Shot) {
  const region = shot.imagePreparation?.replacementRegion;
  regionDraft.value = {
    x: Number(region?.x ?? 0.25),
    y: Number(region?.y ?? 0.25),
    width: Number(region?.width ?? 0.5),
    height: Number(region?.height ?? 0.5),
  };
  regionDialogTarget.value = { task, shot };
}
function closeRegionEditor() {
  if (regionBusy.value) return;
  regionInteraction.value = null;
  regionDialogTarget.value = null;
}
function normalizedRegionPointer(event: PointerEvent) {
  const bounds = regionStage.value?.getBoundingClientRect();
  if (!bounds) return { x: 0, y: 0 };
  return {
    x: clampRegion(
      (event.clientX - bounds.left) / Math.max(1, bounds.width),
      0,
      1,
    ),
    y: clampRegion(
      (event.clientY - bounds.top) / Math.max(1, bounds.height),
      0,
      1,
    ),
  };
}
function beginRegionInteraction(
  event: PointerEvent,
  mode: "draw" | "move" | "resize",
  corner?: "nw" | "ne" | "sw" | "se",
) {
  const point = normalizedRegionPointer(event);
  regionStage.value?.setPointerCapture(event.pointerId);
  const initial = { ...regionDraft.value };
  if (mode === "draw")
    regionDraft.value = { x: point.x, y: point.y, width: 0.02, height: 0.02 };
  regionInteraction.value = {
    mode,
    corner,
    startX: point.x,
    startY: point.y,
    initial:
      mode === "draw"
        ? { x: point.x, y: point.y, width: 0, height: 0 }
        : initial,
  };
}
function updateRegionInteraction(event: PointerEvent) {
  const interaction = regionInteraction.value;
  if (!interaction) return;
  const point = normalizedRegionPointer(event);
  const dx = point.x - interaction.startX;
  const dy = point.y - interaction.startY;
  const initial = interaction.initial;
  if (interaction.mode === "draw") {
    regionDraft.value = {
      x: Math.min(initial.x, point.x),
      y: Math.min(initial.y, point.y),
      width: Math.max(0.02, Math.abs(point.x - initial.x)),
      height: Math.max(0.02, Math.abs(point.y - initial.y)),
    };
    return;
  }
  if (interaction.mode === "move") {
    regionDraft.value = {
      ...initial,
      x: clampRegion(initial.x + dx, 0, 1 - initial.width),
      y: clampRegion(initial.y + dy, 0, 1 - initial.height),
    };
    return;
  }
  let left = initial.x;
  let top = initial.y;
  let right = initial.x + initial.width;
  let bottom = initial.y + initial.height;
  if (interaction.corner?.includes("w"))
    left = clampRegion(initial.x + dx, 0, right - 0.02);
  if (interaction.corner?.includes("e"))
    right = clampRegion(initial.x + initial.width + dx, left + 0.02, 1);
  if (interaction.corner?.includes("n"))
    top = clampRegion(initial.y + dy, 0, bottom - 0.02);
  if (interaction.corner?.includes("s"))
    bottom = clampRegion(initial.y + initial.height + dy, top + 0.02, 1);
  regionDraft.value = {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}
function endRegionInteraction(event: PointerEvent) {
  regionInteraction.value = null;
  if (regionStage.value?.hasPointerCapture(event.pointerId))
    regionStage.value.releasePointerCapture(event.pointerId);
}
async function saveRegionAndRetry() {
  const target = regionDialogTarget.value;
  if (!target || regionBusy.value) return;
  regionBusy.value = true;
  errorText.value = "";
  try {
    await window.api.tiktokCreative.retryShot({
      id: target.task.id,
      shotId: target.shot.shotId,
      retryMode: 'manual_once',
      replacementRegion: { ...regionDraft.value },
    });
    notice.value = tr("autoUi.k_e1033307612d");
    closeRegionEditor();
    detailTask.value = null;
    detailShot.value = null;
    await refresh(true);
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    regionBusy.value = false;
    if (!errorText.value) closeRegionEditor();
  }
}
async function exportSelected() {
  const selected = allShots.value.filter(
    ({ shot }) =>
      selectedShotIds.value.includes(shot.shotId) &&
      shot.status === "completed",
  );
  if (!selected.length) return;
  const outputDir = await window.api.pickDir({
    title: tr("autoUi.k_8cd94ee8381b"),
  });
  if (!outputDir) return;
  const grouped = new Map<string, string[]>();
  for (const { task, shot } of selected)
    grouped.set(task.id, [...(grouped.get(task.id) || []), shot.shotId]);
  let count = 0;
  for (const [taskId, shotIds] of grouped) {
    const result = await window.api.tiktokCreative.exportItems({
      taskId,
      shotIds,
      outputDir,
    });
    count += Number(result?.exported?.length || 0);
  }
  await refresh(true);
  notice.value = tr("autoUi.k_fcf3224925c7", { p0: count });
  selectedShotIds.value = [];
}
async function removeTask(task: Task) {
  if (!(await askConfirm(tr("autoUi.k_802a9330758b"), { danger: true }))) return;
  await window.api.tiktokCreative.remove(task.id);
  await refresh(true);
}
function openDetail(task: Task, shot?: Shot) {
  detailTask.value = task;
  detailShot.value = shot || task.shots[0] || null;
  detailTab.value = "overview";
}
function openLogs(task: Task, shot: Shot) {
  runtimeTask.value = task;
  runtimeShot.value = shot;
}
function openVideo(path?: string) {
  const value = String(path || "").trim();
  if (!value) return;
  const match = allShots.value.find(
    ({ shot }) =>
      shot.subtitleVideoPath === value || shot.resultVideoPath === value,
  );
  if (match) videoDialog.value = match;
}
function applySubtitlePreset(presetId: SubtitlePresetId) {
  const preset = subtitlePresets.value.find((item) => item.id === presetId);
  if (!preset) return;
  subtitleSelectedPreset.value = preset.id;
  Object.assign(subtitleCaptionStyle, preset.style);
}
function buildSubtitleTitleConfig() {
  const pool = subtitleTitlePoolText.value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (subtitleTitleStrategy.value === "random_pool") {
    if (!pool.length) throw new Error(tr("autoUi.k_83cd75f8d97e"));
    return {
      strategy: "random_pool" as const,
      singleText: "",
      titlePool: pool,
    };
  }
  const singleText = String(subtitleTitleText.value || "").trim();
  if (!singleText) throw new Error(tr("autoUi.k_7c43db8ada86"));
  return { strategy: "single_for_all" as const, singleText, titlePool: [] };
}
function openSingleSubtitleDialog(task: Task, shot: Shot) {
  subtitleDialogTargets.value = [{ taskId: task.id, shotId: shot.shotId }];
  subtitleDialogMode.value = "single";
  subtitleDialogTab.value = "title";
  subtitleTitleText.value =
    subtitleTitleText.value || defaultSubtitleTitleForItems([{ task, shot }]);
  applySubtitlePreset(subtitleSelectedPreset.value);
  liveSubtitleDialogOpen.value = true;
}
async function revertSubtitles(task: Task, shot: Shot) {
  if (!shot.subtitleVideoPath) return;
  if (!(await askConfirm(tr("autoUi.k_ceb6710c577d"), { danger: true }))) return;
  subtitleDialogBusy.value = true;
  try {
    await window.api.tiktokCreative.revertSubtitles({
      taskId: task.id,
      shotId: shot.shotId,
    });
    videoDialog.value = null;
    liveSubtitleDialogOpen.value = false;
    await refresh(true);
    notice.value = tr("autoUi.k_a627e305d3eb");
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    subtitleDialogBusy.value = false;
  }
}
function toggleSelected(shotId: string) {
  selectedShotIds.value = selectedShotIds.value.includes(shotId)
    ? selectedShotIds.value.filter((id) => id !== shotId)
    : [...selectedShotIds.value, shotId];
}
function selectAllFiltered() {
  const ids = filteredItems.value.map(({ shot }) => shot.shotId);
  selectedShotIds.value =
    selectedShotIds.value.length === ids.length ? [] : ids;
}
function requestRemoveShot(task: Task, shot: Shot) {
  deleteTarget.value = { task, shot };
}
function removeShot(task: Task, shot: Shot) {
  requestRemoveShot(task, shot);
}
async function confirmRemoveShot() {
  const target = deleteTarget.value;
  if (!target || deleteBusy.value) return;
  deleteBusy.value = true;
  errorText.value = "";
  notice.value = "";
  try {
    await window.api.tiktokCreative.removeShot({
      taskId: target.task.id,
      shotId: target.shot.shotId,
    });
    selectedShotIds.value = selectedShotIds.value.filter(
      (id) => id !== target.shot.shotId,
    );
    if (detailShot.value?.shotId === target.shot.shotId) {
      detailTask.value = null;
      detailShot.value = null;
    }
    deleteTarget.value = null;
    await refresh(true);
    notice.value = tr("autoUi.k_b6088630021d");
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    deleteBusy.value = false;
  }
}
function openBatchDelete() {
  if (selectedShotIds.value.length) batchDeleteOpen.value = true;
}
async function revertSelectedSubtitles() {
  const items = allShots.value
    .filter(
      ({ shot }) =>
        selectedShotIds.value.includes(shot.shotId) && shot.subtitleVideoPath,
    )
    .map(({ task, shot }) => ({ taskId: task.id, shotId: shot.shotId }));
  if (!items.length || !(await askConfirm(tr("autoUi.k_ceb6710c577d"), { danger: true }))) return;
  subtitleDialogBusy.value = true;
  try {
    const result = await window.api.tiktokCreative.revertSubtitlesBatch({
      items,
    });
    selectedShotIds.value = [];
    await refresh(true);
    notice.value = `${Number(result?.reverted || 0)} subtitles reverted`;
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    subtitleDialogBusy.value = false;
  }
}
async function confirmBatchDelete() {
  if (!selectedShotIds.value.length || batchDeleteBusy.value) return;
  batchDeleteBusy.value = true;
  errorText.value = "";
  notice.value = "";
  const selected = allShots.value.filter(({ shot }) =>
    selectedShotIds.value.includes(shot.shotId),
  );
  const failedIds: string[] = [];
  let deletedCount = 0;
  for (const { task, shot } of selected) {
    try {
      await window.api.tiktokCreative.removeShot({
        taskId: task.id,
        shotId: shot.shotId,
      });
      deletedCount += 1;
    } catch {
      failedIds.push(shot.shotId);
    }
  }
  selectedShotIds.value = failedIds;
  batchDeleteOpen.value = false;
  await refresh(true);
  if (deletedCount)
    notice.value = tr("autoUi.k_5116727f3f58", { p0: deletedCount });
  if (failedIds.length)
    errorText.value = tr("autoUi.k_2e4898151fcc", { p0: failedIds.length });
  batchDeleteBusy.value = false;
}
function openSubtitleDialog() {
  if (!subtitleEligibleItems.value.length) return;
  subtitleDialogTargets.value = [];
  subtitleDialogMode.value = "batch";
  subtitleDialogTab.value = "title";
  subtitleTitleText.value =
    subtitleTitleText.value ||
    defaultSubtitleTitleForItems(subtitleEligibleItems.value);
  applySubtitlePreset(subtitleSelectedPreset.value);
  liveSubtitleDialogOpen.value = true;
}
/** 新弹窗交来的标题和样式，放进原来的变量后走原来的提交 */
function onSubtitleDialogSubmit(payload: SubtitleDialogSubmit) {
  subtitleTitleStrategy.value = payload.titleStrategy;
  subtitleTitleText.value = payload.titleText;
  subtitleTitlePoolText.value = payload.titlePoolText;
  Object.assign(subtitleCaptionStyle, payload.captionStyle);
  void generateSubtitles();
}
async function generateSubtitles() {
  if (!subtitleDialogItems.value.length) return;
  subtitleDialogBusy.value = true;
  errorText.value = "";
  try {
    const result = await window.api.tiktokCreative.generateSubtitles({
      items: subtitleDialogItems.value.map(({ task, shot }) => ({
        taskId: task.id,
        shotId: shot.shotId,
      })),
      titleConfig: buildSubtitleTitleConfig(),
      captionStyle: { ...subtitleCaptionStyle },
      overlayImageConfig: {
        canvasWidth: 1080,
        canvasHeight: 1920,
        ...subtitleCaptionStyle,
      },
      layoutPolicy: {
        maxLines: subtitleCaptionStyle.maxLines,
        maxWidthRatio: subtitleCaptionStyle.maxWidthRatio,
        reflowStrategy: "balanced",
        avoidPosition: "auto",
      },
    });
    notice.value = tr("autoUi.k_66b02273ec31", {
      p0: Number(result?.outputCount || 0),
    });
    liveSubtitleDialogOpen.value = false;
    subtitleDialogTargets.value = [];
    selectedShotIds.value = [];
    await refresh(true);
  } catch (error: any) {
    errorText.value = error?.message || String(error);
  } finally {
    subtitleDialogBusy.value = false;
  }
}
function cycleFilter() {
  const filters: (typeof libraryFilter.value)[] = [
    "all",
    "failed",
    "success_not_exported",
    "success_exported",
    "success_not_subtitled",
    "running",
    "paused",
  ];
  libraryFilter.value =
    filters[(filters.indexOf(libraryFilter.value) + 1) % filters.length];
  libraryPage.value = 1;
}
function setActiveTab(tab: "reference" | "library" | "publish") {
  if (activeTab.value === tab) return;
  activeTab.value = tab;
  if (tab === "publish") {
    if (!publisherTags.value.length)
      publisherTags.value = [
        "#TikTok",
        "#好物推荐",
        "#生活分享",
        "#fyp",
        "#viral",
      ];
    void refreshPublisher();
  }
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(".tiktok-page")?.scrollTo({ top: 0 }),
  );
}
async function refreshPublisher() {
  const now = Date.now();
  if (publisherRefreshPromise) return publisherRefreshPromise;
  if (publisherLoadedAt.value && now - publisherLoadedAt.value < 15000) return;
  publisherSyncError.value = "";
  publisherConnectionsError.value = "";
  publisherConnectionsLoading.value = true;
  publisherRefreshPromise = (async () => { try {
    publisherTasks.value = await window.api.tiktokPublisher.refresh();
    void loadPublisherProfit();
    const status = await window.api.tiktokPublisher.credentialStatus();
    publisherConfigured.value = Boolean(status?.configured);
    publisherMaskedKey.value = status?.masked || "";
    await loadGeelarkStatus();
    if (publisherConfigured.value || geelarkConfigured.value) {
      try {
        publisherConnections.value =
          await window.api.tiktokPublisher.connections();
      } catch (error: any) {
        publisherConnections.value = [];
        publisherSyncError.value = publisherConnectionsError.value = String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
      }
    } else {
      publisherConnections.value = [];
      publisherProducts.value = [];
    }
      publisherLoadedAt.value = Date.now();
  } catch (error: any) {
    publisherSyncError.value = publisherConnectionsError.value = String(error?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
  } finally { publisherRefreshPromise = null; publisherConnectionsLoading.value = false; } })();
  return publisherRefreshPromise;
}
async function refreshPublisherTasks() {
  if (publisherBusy.value || publisherTaskRefreshBusy || document.hidden) return;
  publisherTaskRefreshBusy = true;
  try {
    publisherTasks.value = await window.api.tiktokPublisher.refresh();
    publisherLoadedAt.value = Date.now();
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  } finally {
    publisherTaskRefreshBusy = false;
  }
}
function setPublisherPage(page: number) {
  publisherPage.value = Math.max(1, Math.min(publisherPageCount.value, page));
}
function setPublisherOverviewFilter(
  filter: "all" | "video" | "pending" | "draft" | "published",
) {
  publisherOverviewFilter.value = filter;
  publisherPage.value = 1;
}
function openPublisherDatePicker() {
  const input = publisherDateInput.value;
  if (!input) return;
  if (typeof input.showPicker === "function") input.showPicker();
  else input.click();
}
function applyPublisherFilters() {
  publisherAppliedFilters.status = publisherFilterStatus.value;
  publisherAppliedFilters.account = publisherFilterAccount.value;
  publisherAppliedFilters.product = publisherFilterProduct.value;
  publisherAppliedFilters.date = publisherFilterDate.value;
  publisherPage.value = 1;
}
function resetPublisherFilters() {
  publisherKindFilter.value = "all";
  publisherSearch.value = "";
  publisherFilterStatus.value = "all";
  publisherFilterAccount.value = "all";
  publisherFilterProduct.value = "all";
  publisherFilterDate.value = "";
  publisherAppliedFilters.status = "all";
  publisherAppliedFilters.account = "all";
  publisherAppliedFilters.product = "all";
  publisherAppliedFilters.date = "";
  publisherOverviewFilter.value = "pending";
  publisherPage.value = 1;
}
function openPublisherDrawer() {
  if (!publisherRowSelection.value.length && !publisherEditId.value) return;
  publisherDrawerOpen.value = true;
}
function beginPublisherInlineEdit(id: string) {
  publisherInlineEditId.value = id;
}
function cancelPublisherInlineEdit() {
  publisherInlineEditId.value = "";
}
async function commitPublisherInlineEdit(item: any) {
  await savePublisherRow(item);
  publisherInlineEditId.value = "";
}
function handlePublisherInlineKey(event: KeyboardEvent, item: any) {
  if (event.key === "Enter") {
    event.preventDefault();
    void commitPublisherInlineEdit(item);
  } else if (event.key === "Escape") cancelPublisherInlineEdit();
}
function togglePublisherRow(id: string) {
  const item = publisherTasks.value.find((row) => String(row.id) === String(id));
  if (item?.state === "published") return;
  publisherEditId.value = "";
  publisherRowSelection.value = publisherRowSelection.value.includes(id)
    ? publisherRowSelection.value.filter((item) => item !== id)
    : [...publisherRowSelection.value, id];
}
function toggleAllPublisherRows() {
  publisherEditId.value = "";
  const visibleIds = publisherSelectableIds.value;
  const allVisibleSelected = publisherAllVisibleSelected.value;
  publisherRowSelection.value = allVisibleSelected
    ? publisherRowSelection.value.filter((id) => !visibleIds.includes(id))
    : Array.from(new Set([...publisherRowSelection.value, ...visibleIds]));
}
async function focusPublisherRow(item: any) {
  if (item?.state === "published") return;
  if (isPhotoPost(item)) return openPhotoPost(item);
  publisherRowSelection.value = [item.id];
  publisherEditorFields.title = true;
  publisherEditorFields.description = Boolean(item.description);
  await editPublisherTask(item);
}
function setPublisherRowSchedule(item: any) {
  if (!item.scheduleAt)
    item.scheduleAt = toPublisherDateTimeInput();
  void savePublisherRow(item);
}
async function applyPublisherDefaults(ids?: string[]) {
  const targetIds = ids?.length
    ? ids
    : publisherRowSelection.value.length
      ? publisherRowSelection.value
      : publisherPendingTasks.value.map((item) => String(item.id));
  const targetItems = publisherTasks.value.filter((row) =>
    targetIds.includes(String(row.id)) && row.state !== "published",
  );
  if (
    publisherEditorFields.schedule &&
    publisherScheduleMode.value !== "keep" &&
    !publisherUnifiedSchedule.value
  ) {
    publisherSyncError.value = ut('k_773e7e3fa0b6');
    return;
  }
  publisherSyncError.value = "";
  for (const [index, item] of targetItems.entries()) {
    item.connectionUid = publisherConnection.value || item.connectionUid;
    if (
      publisherEditorFields.product &&
      (publisherApplyMode.value === "all" || !item.productId)
    ) {
      item.productId = publisherProduct.value || item.productId;
      item.productTitle = publisherProductItem.value?.title || item.productTitle;
      item.productLinkTitle = publisherLinkTitle.value.trim() || undefined;
    }
    if (
      publisherEditorFields.music &&
      (publisherApplyMode.value === "all" || !item.music)
    ) {
      item.music = publisherSelectedMusic.value || undefined;
    }
    if (
      publisherEditorFields.title &&
      publisherTitle.value &&
      (publisherApplyMode.value === "all" || !item.videoTitle)
    ) {
      item.videoTitle = publisherTitle.value;
    }
    if (
      publisherEditorFields.description &&
      publisherDescription.value.trim() &&
      (publisherApplyMode.value === "all" || !item.description)
    ) {
      item.description = publisherDescription.value.trim();
    }
    if (publisherEditorFields.schedule && publisherScheduleMode.value !== "keep") {
      const baseTime = new Date(publisherUnifiedSchedule.value).getTime();
      const offset =
        publisherScheduleMode.value === "sequence"
          ? index * Math.max(1, publisherSequenceInterval.value) * 60000
          : 0;
      item.scheduleAt = new Date(baseTime + offset).toISOString();
    }
    await savePublisherRow(item, false);
  }
  publisherTasks.value = await window.api.tiktokPublisher.refresh();
  notice.value = ut('k_771d85a0580c', [targetItems.length]);
}
async function applyRandomFavoriteMusic(ids?: string[]) {
  restorePublisherFavoriteMusic();
  const favorites = publisherFavoriteMusic.value.filter(
    (item) => item && item.id,
  );
  const targetIds = ids?.length
    ? ids
    : publisherRowSelection.value.length
      ? publisherRowSelection.value
      : publisherPendingTasks.value.map((item) => String(item.id));
  const targetItems = publisherTasks.value.filter(
    (row) =>
      targetIds.includes(String(row.id)) &&
      !["published", "queued", "scheduled", "publishing"].includes(
        String(row.state),
      ),
  );
  if (!favorites.length) {
    publisherSyncError.value = ut('k_e44141fcbd54');
    publisherMusicLibraryOpen.value = true;
    return;
  }
  if (!targetItems.length) {
    publisherSyncError.value = ut('k_620508bd355d');
    return;
  }
  publisherMusicRandomizing.value = true;
  publisherSyncError.value = "";
  try {
    const pool = shuffledPublisherMusic(favorites);
    for (const [index, item] of targetItems.entries()) {
      item.music = pool[index % pool.length];
      await savePublisherRow(item, false);
    }
    publisherTasks.value = await window.api.tiktokPublisher.refresh();
    publisherEditorFields.music = true;
    publisherSelectedMusic.value = null;
    notice.value = ut('k_35d4c9a6e4be', [favorites.length, targetItems.length]);
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  } finally {
    publisherMusicRandomizing.value = false;
  }
}
function publisherMusicTargets() {
  const targetIds = publisherRowSelection.value.length
    ? publisherRowSelection.value
    : publisherPendingTasks.value.map((item) => String(item.id));
  return publisherTasks.value.filter(
    (row) =>
      targetIds.includes(String(row.id)) &&
      !["published", "queued", "scheduled", "publishing"].includes(String(row.state)),
  );
}
const publisherMusicTargetCount = computed(() => publisherMusicTargets().length);
function setPublisherFavoriteMusic(list: any[]) {
  publisherFavoriteMusic.value = list;
  persistPublisherFavoriteMusic();
}
async function applyMusicToPublisherTargets(music: any) {
  const targets = publisherMusicTargets();
  if (!targets.length) return;
  publisherMusicRandomizing.value = true;
  try {
    for (const item of targets) {
      item.music = toPlainPublisherMusic(music);
      await savePublisherRow(item, false);
    }
    publisherTasks.value = await window.api.tiktokPublisher.refresh();
    publisherEditorFields.music = true;
    notice.value = ut('k_2e45d41f7280', [music?.title || ut('k_afb3c40c3929'), targets.length]);
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  } finally {
    publisherMusicRandomizing.value = false;
  }
}
async function applyPublisherProductToSelection() {
  if (!publisherProduct.value || !publisherRowSelection.value.length) {
    publisherSyncError.value = ut('k_7bc7d0a74bde');
    return;
  }
  const product = publisherProductItem.value;
  for (const item of publisherTasks.value.filter((row) =>
    publisherRowSelection.value.includes(String(row.id)),
  )) {
    item.productId = publisherProduct.value;
    item.productTitle = product?.title || product?.name || item.productTitle;
    item.productLinkTitle = publisherLinkTitle.value.trim() || undefined;
    await savePublisherRow(item, false);
  }
  publisherTasks.value = await window.api.tiktokPublisher.refresh();
  notice.value = ut('k_f1f972aa7060', [publisherRowSelection.value.length]);
}
function preparePublisherScheduleSelection() {
  if (!publisherRowSelection.value.length) {
    publisherSyncError.value = ut('k_9c0733799e62');
    return;
  }
  publisherSyncError.value = "";
  publisherEditorFields.schedule = true;
  publisherScheduleMode.value = "unified";
  if (!publisherUnifiedSchedule.value) {
    publisherUnifiedSchedule.value = toPublisherDateTimeInput();
  }
  notice.value = ut('k_21a3883e9560');
}
async function removePublisherRow(id: string) {
  const item = publisherTasks.value.find(
    (row) => String(row.id) === String(id),
  );
  if (!item) return;
  publisherDeleteTarget.value = item;
}
function cancelPublisherDelete() {
  publisherDeleteTarget.value = null;
}
async function confirmPublisherDelete() {
  const item = publisherDeleteTarget.value;
  if (!item) return;
  const id = String(item.id);
  publisherDeleteTarget.value = null;
  try {
    await window.api.tiktokPublisher.removeTask(id);
    publisherTasks.value = publisherTasks.value.filter(
      (row) => String(row.id) !== String(id),
    );
    publisherRowSelection.value = publisherRowSelection.value.filter(
      (rowId) => String(rowId) !== String(id),
    );
    publisherPage.value = Math.min(publisherPage.value, publisherPageCount.value);
    notice.value = ut('k_bad882a692c8');
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
async function savePublisherRow(item: any, refresh = true) {
  try {
    await window.api.tiktokPublisher.updateTask(item.id, {
      connectionUid: item.connectionUid || undefined,
      productId: item.productId || undefined,
      productTitle: item.productTitle || undefined,
      productLinkTitle: item.productLinkTitle || undefined,
      videoTitle: item.videoTitle || undefined,
      description: item.description || undefined,
      tags: toPlainPublisherTags(item.tags),
      scheduleAt: item.scheduleAt || undefined,
      music: toPlainPublisherMusic(item.music),
    });
    notice.value = ut('k_be225d98710f');
    if (refresh) publisherTasks.value = await window.api.tiktokPublisher.refresh();
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
async function publishSelectedRows() {
  await submitPublisher();
}
async function savePublisherKey() {
  if (!publisherKey.value.trim()) return;
  try {
    const status = await window.api.tiktokPublisher.saveCredential(
      publisherKey.value,
    );
    publisherKey.value = "";
    publisherConfigured.value = Boolean(status?.configured);
    publisherMaskedKey.value = status?.masked || "";
    await refreshPublisher();
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
async function clearPublisherKey() {
  await window.api.tiktokPublisher.clearCredential();
  publisherConfigured.value = false;
  publisherMaskedKey.value = "";
  publisherConnections.value = [];
  publisherProducts.value = [];
}
async function testPublisherKey() {
  try {
    await window.api.tiktokPublisher.testCredential();
    publisherSyncError.value = "";
    notice.value = "Creatok connection verified";
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
async function pickPublisherVideos() {
  publisherPickerSelected.value = [];
  publisherPickerProduct.value = "";
  publisherPickerSource.value = "clone";
  publisherPickerPage.value = 1;
  publisherPickerOpen.value = true;
  await Promise.all([loadPublisherLivePhotos(), loadPublisherCloneVideos(), loadPublisherMuseVideos(), loadPublisherMixVideos()]);
}
async function loadPublisherCloneVideos() {
  publisherPickerLoading.value = true;
  try {
    const summaries = await window.api.clone.listProjects();
    const ready = Array.isArray(summaries)
      ? summaries.filter((item: any) => Boolean(item?.finalOutputPath))
      : [];
    publisherCloneItems.value = await Promise.all(
      ready.map(async (item: any) => {
        try {
          const detail = await window.api.clone.getProject({
            cloneProjectId: item.id,
          });
          return { ...item, ...(detail || {}) };
        } catch {
          return item;
        }
      }),
    );
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
    publisherCloneItems.value = [];
  } finally {
    publisherPickerLoading.value = false;
  }
}
async function loadPublisherLivePhotos() {
  publisherPickerLoading.value = true;
  try {
    const result = await window.api.livePhoto.listSummaries({
      page: 1,
      pageSize: 200,
      filter: "all",
    });
    publisherLivePhotoItems.value = Array.isArray(result?.items)
      ? result.items.filter((item: any) =>
          Boolean(publisherLivePhotoPath(item)),
        )
      : [];
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
    publisherLivePhotoItems.value = [];
  } finally {
    publisherPickerLoading.value = false;
  }
}
async function uploadPublisherVideos() {
  const paths = await window.api.pickFiles({
    title: "Select local videos",
    filters: [{ name: "Videos", extensions: ["mp4", "mov", "mkv", "webm"] }],
    multiple: true,
  });
  if (!paths?.length) return;
  try {
    const created = await window.api.tiktokPublisher.createDraftsFromPaths({
      paths,
      defaults: {
        connectionUid: publisherConnection.value || undefined,
        productId: publisherProduct.value || undefined,
        videoTitle: publisherTitle.value || undefined,
        scheduleAt: publisherSchedule.value || undefined,
        music: toPlainPublisherMusic(publisherSelectedMusic.value),
      },
    });
    publisherTasks.value = [...publisherTasks.value, ...created];
    publisherRowSelection.value = created.map((item: any) => item.id);
    if (created[0]) await editPublisherTask(created[0]);
    notice.value = `Imported ${created.length} local videos`;
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
function togglePublisherPickerShot(shotId: string) {
  publisherPickerSelected.value = publisherPickerSelected.value.includes(shotId)
    ? publisherPickerSelected.value.filter((id) => id !== shotId)
    : [...publisherPickerSelected.value, shotId];
}
async function confirmPublisherPicker() {
  if (publisherPickerSource.value !== "creative") {
    const paths = publisherSourceItems.value
      .filter((item) => publisherPickerSelected.value.includes(item.key))
      .map((item) => item.filePath)
      .filter(Boolean);
    if (!paths.length) return;
    try {
      const picked: any[] = publisherSourceItems.value.filter((item) => publisherPickerSelected.value.includes(item.key) && item.filePath);
      const defaults = {
        connectionUid: publisherConnection.value || undefined,
        productId: publisherProduct.value || undefined,
        videoTitle: publisherTitle.value || undefined,
        scheduleAt: publisherSchedule.value || undefined,
        music: toPlainPublisherMusic(publisherSelectedMusic.value),
      };
      // Muse drafts keep a link to their video, so they are marked as published later.
      // 每条都带上来源商品，视频发布才知道是哪个款；Muse 还记着来源视频，发布后能标记已发
      const created: any[] = (await Promise.all(picked.map((item) => window.api.tiktokPublisher.createDraftsFromPaths({
        paths: [item.filePath],
        defaults: { ...defaults, localProductId: item.productId || undefined, ...(item.sourceRef ? { sourceRef: item.sourceRef } : {}), ...(item.videoTitle ? { videoTitle: item.videoTitle } : {}) },
      })))).flat();
      // 成片库和效果复盘记下「已送去发布」
      const mixLinks = picked.flatMap((item, index) => (item.mixId && created[index] ? [{ entryId: item.mixId, publishTaskId: created[index].id }] : []));
      if (mixLinks.length) await window.api.mixStudio.markSent(mixLinks).catch(() => undefined);
      publisherTasks.value = [...publisherTasks.value, ...created];
      publisherRowSelection.value = created.map((item: any) => item.id);
      publisherPickerOpen.value = false;
      if (created[0]) await editPublisherTask(created[0]);
    } catch (error: any) {
      publisherSyncError.value = error?.message || String(error);
    }
    return;
  }
  const items = publisherSourceItems.value
    .filter((item) => publisherPickerSelected.value.includes(item.key))
    .map((item) => ({ taskId: item.taskId, shotId: item.shotId }));
  if (!items.length) return;
  await addSelectedToPublisher(items);
  publisherPickerOpen.value = false;
}
function restorePublisherFavoriteMusic() {
  try {
    const raw = localStorage.getItem("videogenerate.publisherFavoriteMusic");
    const items = raw ? JSON.parse(raw) : [];
    publisherFavoriteMusic.value = Array.isArray(items) ? items : [];
  } catch {
    publisherFavoriteMusic.value = [];
  }
}
function persistPublisherFavoriteMusic() {
  try {
    localStorage.setItem(
      "videogenerate.publisherFavoriteMusic",
      JSON.stringify(publisherFavoriteMusic.value),
    );
  } catch {
    /* 存储不可用时只保留内存 */
  }
}
function isPublisherMusicFavorite(item: any) {
  return publisherFavoriteMusic.value.some(
    (favorite) => String(favorite.id) === String(item.id),
  );
}
function togglePublisherMusicFavorite(item: any) {
  publisherFavoriteMusic.value = isPublisherMusicFavorite(item)
    ? publisherFavoriteMusic.value.filter(
        (favorite) => String(favorite.id) !== String(item.id),
      )
    : [...publisherFavoriteMusic.value, item];
  persistPublisherFavoriteMusic();
}
function hideBrokenPublisherMusicCover(event: Event) {
  const image = event.currentTarget;
  if (image instanceof HTMLImageElement) {
    const id = image.dataset.musicId;
    if (id) publisherBrokenMusicCovers.value = new Set(publisherBrokenMusicCovers.value).add(id);
    image.style.display = "none";
  }
}
function hasPublisherMusicCover(item: any) {
  return Boolean(item?.cover_url) && !publisherBrokenMusicCovers.value.has(String(item?.id || ""));
}
async function togglePublisherMusicPlayback(item: any) {
  const id = String(item?.id || "");
  if (publisherMusicPlayingId.value === id && publisherMusicAudio) {
    publisherMusicAudio.pause();
    publisherMusicAudio = null;
    publisherMusicPlayingId.value = "";
    return;
  }
  publisherMusicAudio?.pause();
  publisherMusicAudio = null;
  publisherMusicPlayingId.value = "";
  const url = publisherMusicUrl(item);
  if (!url) {
    publisherSyncError.value = ut('k_7fe27af1f221');
    return;
  }
  try {
    const audio = new Audio(url);
    audio.preload = "auto";
    publisherMusicAudio = audio;
    publisherMusicPlayingId.value = id;
    audio.addEventListener("ended", () => {
      if (publisherMusicAudio === audio) {
        publisherMusicAudio = null;
        publisherMusicPlayingId.value = "";
      }
    });
    await new Promise<void>((resolve, reject) => {
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error(ut('k_f8be17a1f595')));
      };
      const cleanup = () => {
        audio.removeEventListener("canplay", onReady);
        audio.removeEventListener("error", onError);
      };
      audio.addEventListener("canplay", onReady, { once: true });
      audio.addEventListener("error", onError, { once: true });
      audio.load();
    });
    await audio.play();
    publisherSyncError.value = "";
  } catch (error: any) {
    publisherMusicAudio = null;
    publisherMusicPlayingId.value = "";
    publisherSyncError.value = error?.message || ut('k_005b0851827c');
  }
}
function openPublisherMusicLibrary() {
  publisherEditId.value = "";
  if (!publisherConnection.value && publisherConnections.value.length === 1) {
    publisherConnection.value = publisherConnections.value[0].uid;
  }
  publisherMusicLibraryOpen.value = true;
  publisherSyncError.value = "";
}
function closePublisherMusicLibrary() {
  publisherMusicAudio?.pause();
  publisherMusicAudio = null;
  publisherMusicPlayingId.value = "";
  publisherMusicLibraryOpen.value = false;
}
async function searchPublisherMusic() {
  const task = publisherEditId.value
    ? publisherTasks.value.find(
        (row) => String(row.id) === String(publisherEditId.value),
      )
    : null;
  const connectionUid = task?.connectionUid || publisherConnection.value;
  const query = publisherMusicLibraryOpen.value
    ? publisherMusicQuery.value.trim()
    : publisherSelectorQuery.value.trim();
  publisherMusicQuery.value = query;
  if (!publisherMusicQuery.value || !connectionUid) {
    publisherSyncError.value = connectionUid
      ? ut('k_fccd79c05793')
      : ut('k_f7d927ef8738');
    return;
  }
  try {
    publisherMusic.value = await window.api.tiktokPublisher.music(
      query,
      connectionUid,
    );
    publisherSyncError.value = "";
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
function openPublisherSelector(
  kind: "account" | "product" | "music" | "videoProduct",
) {
  const task = publisherEditId.value
    ? publisherTasks.value.find(
        (row) => String(row.id) === String(publisherEditId.value),
      )
    : null;
  if (task) {
    publisherConnection.value = task.connectionUid || publisherConnection.value;
    publisherProduct.value = task.productId || publisherProduct.value;
    publisherSelectedMusic.value = task.music || null;
  }
  if (kind === "product" && !publisherConnection.value) {
    publisherSelectorAfterAccount.value = kind;
    publisherSelector.value = "account";
    publisherSelectorQuery.value = "";
    publisherSyncError.value = ut('k_1c8b46601369');
    return;
  }
  publisherSelectorAfterAccount.value = "";
  publisherSelector.value = kind;
  publisherSelectorQuery.value = "";
  if (kind === "music") restorePublisherFavoriteMusic();
  if (kind === "product" && publisherConnection.value)
    void loadPublisherProducts({ reset: true });
}
function openPublisherBatchSelector(kind: "account" | "product" | "music") {
  publisherEditId.value = "";
  openPublisherSelector(kind);
}
async function choosePublisherConnection(uid: string) {
  publisherConnection.value = uid;
  if (publisherEditId.value) {
    const item = publisherTasks.value.find(
      (row) => String(row.id) === String(publisherEditId.value),
    );
    if (item) {
      item.connectionUid = uid;
      await savePublisherRow(item);
    }
  }
  const nextSelector = publisherSelectorAfterAccount.value;
  publisherSelectorAfterAccount.value = "";
  publisherSyncError.value = "";
  publisherSelector.value = nextSelector;
  publisherSelectorQuery.value = nextSelector === "music" ? publisherMusicQuery.value : "";
  if (nextSelector === "product") await loadPublisherProducts({ reset: true });
  else void loadPublisherProducts();
}
async function choosePublisherProduct(id: string) {
  // A typed link title belongs to the previous product.
  if (id !== publisherProduct.value) publisherLinkTitle.value = "";
  publisherProduct.value = id;
  publisherSyncError.value = "";
  if (publisherEditId.value) {
    const item = publisherTasks.value.find(
      (row) => String(row.id) === String(publisherEditId.value),
    );
    if (item) {
      if (item.productId !== id) item.productLinkTitle = undefined;
      item.productId = id;
      item.productTitle =
        publisherProducts.value.find(
          (product) => String(product.id) === String(id),
        )?.title || item.productTitle;
      await savePublisherRow(item);
    }
  }
  publisherSelector.value = "";
  if (!publisherEditId.value && publisherRowSelection.value.length)
    await applyPublisherProductToSelection();
}
function choosePublisherVideoProduct(id: string) {
  publisherPickerProduct.value = id;
  publisherSelector.value = "";
}
async function choosePublisherMusic(item: any | null) {
  publisherSelectedMusic.value = item;
  publisherSyncError.value = "";
  if (publisherEditId.value) {
    const task = publisherTasks.value.find(
      (row) => String(row.id) === String(publisherEditId.value),
    );
    if (task) {
      task.music = item || undefined;
      await savePublisherRow(task);
    }
  }
  publisherSelector.value = "";
  if (item) publisherMusicQuery.value = item.title || "";
}
function togglePublisherTag(tag: string) {
  publisherTags.value = publisherTags.value.includes(tag)
    ? publisherTags.value.filter((item) => item !== tag)
    : [...publisherTags.value, tag];
}
function insertPublisherTag(tag: string) {
  const current = publisherDescription.value.trim();
  if (current.includes(tag)) {
    notice.value = ut('k_8ad9a54824d9', [tag]);
    return;
  }
  publisherDescription.value = current ? `${current} ${tag}` : tag;
  notice.value = ut('k_1083cb7c6f1d', [tag]);
}
function addPublisherTag() {
  publisherTagInputOpen.value = true;
  publisherTagDraft.value = "";
}
function confirmPublisherTag() {
  const tag = publisherTagDraft.value.trim();
  if (!tag) return;
  const normalized = tag.startsWith("#") ? tag : `#${tag}`;
  if (!publisherTags.value.includes(normalized))
    publisherTags.value = [...publisherTags.value, normalized];
  insertPublisherTag(normalized);
  publisherTagDraft.value = "";
  publisherTagInputOpen.value = false;
}
function cancelPublisherTag() {
  publisherTagDraft.value = "";
  publisherTagInputOpen.value = false;
}
function savePublisherDraft() {
  localStorage.setItem(
    "videogenerate.publisherDraft",
    JSON.stringify({
      title: publisherTitle.value,
      description: publisherDescription.value,
      schedule: publisherSchedule.value,
      connection: publisherConnection.value,
      product: publisherProduct.value,
      tags: publisherTags.value,
    }),
  );
  notice.value = ut('k_16af2c914059');
}
function restorePublisherDraft() {
  try {
    const raw = localStorage.getItem("videogenerate.publisherDraft");
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (typeof draft.title === "string") publisherTitle.value = draft.title;
    if (typeof draft.description === "string")
      publisherDescription.value = draft.description;
    if (typeof draft.schedule === "string")
      publisherSchedule.value = draft.schedule;
    if (typeof draft.connection === "string")
      publisherConnection.value = draft.connection;
    if (typeof draft.product === "string")
      publisherProduct.value = draft.product;
    if (Array.isArray(draft.tags) && draft.tags.length)
      publisherTags.value = draft.tags.filter(
        (item: unknown): item is string => typeof item === "string",
      );
  } catch {
    /* Ignore malformed local draft. */
  }
}
function openPublisherHelp() {
  notice.value = ut('k_e5e2288e7241');
}
function handlePublishUiClick(event: Event) {
  const target = event.target as HTMLElement;
  const headerButton = target.closest(
    ".publish-help, .publish-guide, .publish-link",
  ) as HTMLElement | null;
  if (headerButton && !headerButton.textContent?.includes("返回成片库")) {
    openPublisherHelp();
    return;
  }
  if (target.closest(".publish-draft")) {
    savePublisherDraft();
    return;
  }
  if (target.closest(".publish-info-head button")) {
    notice.value = ut('k_30da7932e62e');
    return;
  }
  if (target.closest(".publish-demo-row button")) {
    notice.value = ut('k_0bae19d42b3a');
    return;
  }
  const queueRow = target.closest(".publisher-row") as HTMLElement | null;
  if (queueRow && !target.closest("button")) {
    const item = publisherTasks.value.find(
      (entry) => String(entry.id) === queueRow.dataset.taskId,
    );
    if (item) {
      void editPublisherTask(item);
      return;
    }
  }
}
function handlePublishUiInput(event: Event) {
  const target = event.target as HTMLTextAreaElement;
  if (target.matches(".publish-field textarea"))
    publisherDescription.value = target.value;
}
async function editPublisherTask(item: any) {
  publisherEditId.value = item.id;
  publisherConnection.value = item.connectionUid || "";
  publisherProduct.value = item.productId || "";
  publisherLinkTitle.value = item.productLinkTitle || "";
  publisherTitle.value = item.videoTitle || "";
  publisherDescription.value = item.description || "";
  publisherSchedule.value = item.scheduleAt
    ? toPublisherDateTimeInput(item.scheduleAt)
    : "";
  publisherScheduleMode.value = item.scheduleAt ? "unified" : "keep";
  publisherUnifiedSchedule.value = publisherSchedule.value;
  publisherSelectedMusic.value = item.music || null;
  if (publisherConnection.value) await loadPublisherProducts({ reset: true });
}
async function applyPublisherEdit() {
  if (!publisherEditId.value) return;
  try {
    const scheduleValue =
      publisherScheduleMode.value === "keep"
        ? ""
        : publisherUnifiedSchedule.value || publisherSchedule.value;
    const scheduleDate = scheduleValue ? new Date(scheduleValue) : null;
    if (scheduleDate && Number.isNaN(scheduleDate.getTime())) {
      publisherSyncError.value = ut('k_84aea6694637');
      return;
    }
    await window.api.tiktokPublisher.updateTask(publisherEditId.value, {
      connectionUid: publisherConnection.value || undefined,
      productId: publisherProduct.value || undefined,
      videoTitle: publisherTitle.value || undefined,
      description: publisherDescription.value || undefined,
      scheduleAt: scheduleDate ? scheduleDate.toISOString() : undefined,
      music: toPlainPublisherMusic(publisherSelectedMusic.value),
    });
    publisherTasks.value = await window.api.tiktokPublisher.refresh();
    publisherEditId.value = "";
    notice.value = ut('k_ce5ae05847cd');
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
async function loadPublisherProducts(options: { reset?: boolean; page?: number } = {}) {
  if (!publisherConnection.value) {
    publisherProducts.value = [];
    publisherProduct.value = "";
    publisherProductsPage.value = 1;
    publisherProductsNextPageToken.value = "";
    publisherProductsPageTokens.value = [];
    publisherProductsTotal.value = undefined;
    return;
  }
  const reset = options.reset === true;
  const page = options.page || (reset ? 1 : publisherProductsPage.value);
  if (reset) {
    publisherProductsPage.value = 1;
    publisherProductsPageTokens.value = [];
    publisherProductsNextPageToken.value = "";
    publisherProductsTotal.value = undefined;
  }
  const requestId = ++publisherProductsRequestId;
  publisherProductsLoading.value = true;
  try {
    const result = await window.api.tiktokPublisher.productsPage(
      publisherConnection.value,
      {
        pageSize: publisherProductsPageSize,
        pageToken: page > 1 ? publisherProductsPageTokens.value[page - 1] : undefined,
        query: publisherSelectorQuery.value.trim() || undefined,
        includeTotal: true,
      },
    );
    if (requestId !== publisherProductsRequestId) return;
    publisherProducts.value = Array.isArray(result?.items) ? result.items : [];
    publisherProductsPage.value = page;
    publisherProductsNextPageToken.value = String(result?.nextPageToken || "");
    if (result?.totalCount !== undefined) publisherProductsTotal.value = Number(result.totalCount);
    if (publisherProductsNextPageToken.value) {
      publisherProductsPageTokens.value[page] = publisherProductsNextPageToken.value;
    }
  } catch (error: any) {
    if (requestId !== publisherProductsRequestId) return;
    publisherProducts.value = [];
    publisherSyncError.value = error?.message || String(error);
  } finally {
    if (requestId === publisherProductsRequestId) publisherProductsLoading.value = false;
  }
}
function searchPublisherProducts() {
  if (publisherProductsSearchTimer) clearTimeout(publisherProductsSearchTimer);
  publisherProductsSearchTimer = setTimeout(() => {
    void loadPublisherProducts({ reset: true });
  }, 250);
}
function changePublisherProductsPage(page: number) {
  if (publisherProductsLoading.value || page < 1) return;
  if (page > publisherProductsPage.value && !publisherProductsNextPageToken.value) return;
  void loadPublisherProducts({ page });
}
async function addSelectedToPublisher(
  presetItems?: Array<{ taskId: string; shotId: string }>,
) {
  const items =
    presetItems ||
    allShots.value
      .filter(
        ({ shot }) =>
          selectedShotIds.value.includes(shot.shotId) &&
          shot.status === "completed" &&
          !publishedShotMap.value.has(shot.shotId),
      )
      .map(({ task, shot }) => ({ taskId: task.id, shotId: shot.shotId }));
  if (!items.length) {
    setActiveTab("library");
    return;
  }
  try {
    const created = await window.api.tiktokPublisher.createDrafts({
      items,
      defaults: {
        connectionUid: publisherConnection.value || undefined,
        productId: publisherProduct.value || undefined,
        videoTitle: publisherTitle.value || undefined,
        scheduleAt: publisherSchedule.value || undefined,
        music: toPlainPublisherMusic(publisherSelectedMusic.value),
      },
    });
    publisherTasks.value = [...publisherTasks.value, ...created];
    selectedShotIds.value = [];
    publisherPickerSelected.value = [];
    if (created[0]) await editPublisherTask(created[0]);
    setActiveTab("publish");
  } catch (error: any) {
    publisherSyncError.value = error?.message || String(error);
  }
}
async function precheckPublisher(ids?: string[]) {
  publisherPrecheckState.value = "running";
  publisherPrecheckMessage.value = ut('k_b2d533bd8886');
  publisherBusy.value = true;
  publisherSyncError.value = "";
  try {
    const targetIds = (ids?.length
      ? ids
      : publisherTasks.value
          .filter((item) => item.state === "draft")
          .map((item) => String(item.id)))
      .map(String);
    if (!targetIds.length) {
      publisherPrecheckState.value = "failed";
      publisherPrecheckMessage.value = ut('k_c1527a8471da');
      publisherSyncError.value = ut('k_606d10abc7fb');
      return;
    }
    const checked = await window.api.tiktokPublisher.precheck(targetIds);
    const checkedById = new Map(
      checked.map((item: any) => [String(item.id), item]),
    );
    publisherTasks.value = publisherTasks.value.map(
      (item) => checkedById.get(String(item.id)) || item,
    );
    const failed = checked.some(
      (item: any) =>
        item.state === "failed" || item.precheck?.ok === false || item.error,
    );
    publisherPrecheckState.value = failed ? "failed" : "passed";
    publisherPrecheckMessage.value = failed ? ut('k_a726b34b46a9') : ut('k_ec5719d9ff8f');
  } catch (error: any) {
    publisherPrecheckState.value = "failed";
    publisherPrecheckMessage.value = ut('k_c470c8ac88a2');
    publisherSyncError.value = error?.message || String(error);
  } finally {
    publisherBusy.value = false;
  }
}
async function nextPublisherStep() {
  if (!publisherTasks.value.length) {
    await pickPublisherVideos();
    publisherSyncError.value = ut('k_acca2a0e71d4');
    return;
  }
  if (!publisherConnection.value) {
    publisherSyncError.value = ut('k_1c8b46601369');
    return;
  }
  if (!publisherProduct.value) {
    publisherSyncError.value = ut('k_8f8a1199ff21');
    return;
  }
  if (!publisherTitle.value.trim()) {
    publisherSyncError.value = ut('k_61f25c59aefc');
    return;
  }
  if (publisherPrecheckEnabled.value) {
    await precheckPublisher();
    notice.value = ut('k_bfd44b20717e');
  } else {
    notice.value = ut('k_42236a96ab49');
  }
}
async function submitPublisher(confirmed = false) {
  const ids = publisherRowSelection.value.length
    ? publisherRowSelection.value.map(String)
    : publisherPendingTasks.value.map((item) => String(item.id));
  const selectedTasks = publisherTasks.value.filter((item) =>
    ids.includes(String(item.id)) && item.state !== "published",
  );
  const missing = new Set<string>();
  for (const item of selectedTasks) {
    if (["queued", "scheduled", "publishing"].includes(item.state)) continue;
    if (isPhotoPost(item)) {
      const problem = photoPostProblem(item);
      if (problem) missing.add(problem);
      continue;
    }
    if (!item.sourceVideoPath) missing.add("视频素材");
    if (!item.connectionUid) missing.add("发布账号");
    if (!item.productId && !isGeelarkAccount(item.connectionUid)) missing.add("TikTok Shop 商品");
    if (!item.videoTitle?.trim()) missing.add("视频标题");
  }
  if (missing.size) {
    publisherPrecheckState.value = "failed";
    publisherPrecheckMessage.value = ut('k_0913bc1c8fc4', [Array.from(missing).join("、")]);
    publisherSyncError.value = ut('k_56ce128a7e49', [Array.from(missing).join("、")]);
    return;
  }
  const ready = publisherTasks.value.filter(
    (item) =>
      ids.includes(String(item.id)) &&
      !["published", "queued", "scheduled", "publishing", "result_unknown"].includes(
        String(item.state),
      ),
  );
  if (!ready.length) {
    publisherSyncError.value = ut('k_52c5da8cd68c');
    return;
  }
  if (!confirmed) {
    publisherConfirmCount.value = ready.length;
    publisherConfirmOpen.value = true;
    return;
  }
  publisherBusy.value = true;
  publisherSyncError.value = "";
  try {
    const submitted: any[] = [];
    publisherPrecheckState.value = "running";
    publisherPrecheckMessage.value = ut('k_152f2c5727c9', [ready.length]);
    const current = await window.api.tiktokPublisher.submit(
      ready.map((item) => String(item.id)),
    );
    submitted.push(...current);
    const currentById = new Map(
      current.map((item: any) => [String(item.id), item]),
    );
    publisherTasks.value = publisherTasks.value.map(
      (item) => currentById.get(String(item.id)) || item,
    );
    const successCount = submitted.filter((item: any) =>
      ["queued", "scheduled", "publishing", "published"].includes(
        String(item.state),
      ),
    ).length;
    const failedItems = submitted.filter((item: any) =>
      ["failed", "result_unknown", "cancelled"].includes(String(item.state)),
    );
    if (failedItems.length) {
      const failedError = failedItems[0]?.error;
      const failureDetails = isPhotoPermissionError(failedError) ? `${failedItems[0]?.connectionName || ""} ${failedError.message}`.trim() : [
        failedError?.message,
        failedError?.reason,
        failedError?.stage,
        failedError?.request_id || failedError?.requestId
          ? `request_id: ${failedError.request_id || failedError.requestId}`
          : "",
      ].filter(Boolean).join(" · ");
      publisherSyncError.value = failureDetails || ut('k_61316b775f54');
      publisherPrecheckState.value = "failed";
      publisherPrecheckMessage.value = ut('k_201c218190ad', [successCount, failedItems.length]);
      notice.value = successCount
        ? ut('k_d7b83b5f60f9', [successCount, failedItems.length])
        : ut('k_4285f2c91f64');
    } else {
      publisherPrecheckState.value = "passed";
      publisherPrecheckMessage.value = ut('k_25b147c406c2', [successCount, ready.length]);
      notice.value = ut('k_3934f120fb11', [successCount]);
    }
  } catch (error: any) {
    publisherPrecheckState.value = "failed";
    publisherPrecheckMessage.value = ut('k_fdb10a777e45');
    publisherSyncError.value = error?.message || String(error);
  } finally {
    publisherBusy.value = false;
  }
}
function cancelPublisherConfirm() {
  if (publisherBusy.value) return;
  publisherConfirmOpen.value = false;
}
async function confirmPublisherSubmit() {
  publisherConfirmOpen.value = false;
  await submitPublisher(true);
}
onMounted(async () => {
  document.addEventListener("click", handlePublishUiClick);
  document.addEventListener("input", handlePublishUiInput);
  restorePublisherDraft();
  restorePublisherFavoriteMusic();
  await refresh();
  if (props.publisherOnly) {
    await refreshPublisher();
    await applyPublishHandoff();
  }
  stopCreativeChanges = window.api.tiktokCreative.onChanged(({ taskIds }) => {
    for (const id of taskIds || []) pendingChangedTaskIds.add(id);
    scheduleCreativeChangeFlush();
  });
  document.addEventListener("visibilitychange", handleCreativeVisibilityChange);
  refreshTimer = setInterval(() => {
    if (document.hidden) return;
    if (props.publisherOnly || activeTab.value === "publish") {
      const hasActivePublishTask = publisherTasks.value.some((item: any) =>
        ["prechecking", "uploading", "queued", "scheduled", "publishing"].includes(String(item.state || "")) ||
        ["pending", "rendering"].includes(String(item.variant?.status || "")) ||
        ["pending", "rendering"].includes(String(item.localize?.status || "")),
      );
      if (!hasActivePublishTask) return;
      void refreshPublisherTasks();
      return;
    }
    const hasActiveCreativeTask = tasks.value.some((item: any) =>
      ["queued", "processing", "running", "pending"].includes(String(item.status || "")),
    );
    if (!hasActiveCreativeTask) return;
    // Safety net every ~60s; normal updates arrive via onChanged.
    creativeFallbackTicks += 1;
    if (creativeFallbackTicks % 6 !== 0) return;
    void refreshTaskRows();
  }, 10000);
});
onBeforeUnmount(() => {
  document.removeEventListener("click", handlePublishUiClick);
  document.removeEventListener("input", handlePublishUiInput);
  if (refreshTimer) clearInterval(refreshTimer);
  stopCreativeChanges?.();
  if (creativeChangeTimer) clearTimeout(creativeChangeTimer);
  document.removeEventListener("visibilitychange", handleCreativeVisibilityChange);
  publisherMusicAudio?.pause();
  publisherMusicAudio = null;
});
</script>

<template>
  <div
    class="tiktok-page plugin-workspace-standard"
    :class="{ 'publish-mode': activeTab === 'publish', 'ts-page': !props.publisherOnly && activeTab !== 'publish' }"
  >
    <section v-if="!props.publisherOnly" class="vg-scope ts-top">
      <header class="ts-head">
        <div class="ts-head__icon"><Sparkles :size="22" /></div>
        <div class="ts-head__text">
          <h1>{{ tr('ai.nav.creativeStudio') }}</h1>
          <p>{{ tr("autoUi.k_c5d1c075a08a") }}</p>
        </div>
        <div class="ts-head__actions">
          <button class="ts-util" type="button" @click="accountDialogOpen = true">
            <KeyRound :size="14" />{{ tr("autoUi.k_9d4ca7f307e7") }}<em>{{ accounts.length }}</em>
          </button>
          <button class="ts-util" type="button" @click="retrySettingsOpen = true">
            <ShieldCheck :size="14" />{{ tr("tiktokCreative.retry.guard") }}<em>{{ creativeSettings.imageRetryLimit }}</em>
          </button>
          <button class="ts-util ts-util--icon" type="button" :title="tr('autoUi.k_38108eaa1d32')" :aria-label="tr('autoUi.k_38108eaa1d32')" :disabled="loading" @click="refresh()">
            <RefreshCcw :size="14" :class="{ 'vg-spin': loading }" />
          </button>
        </div>
      </header>
      <nav class="ts-tabs" aria-label="Creative Studio">
        <button class="ts-tab" :class="{ 'is-active': activeTab === 'reference' }" type="button" @click="setActiveTab('reference')">
          <ImagePlus :size="15" />{{ tr("autoUi.k_3a73e3f67a57") }}
        </button>
        <button class="ts-tab" :class="{ 'is-active': activeTab === 'library' }" type="button" @click="setActiveTab('library')">
          <FolderOpen :size="15" />{{ tr("autoUi.k_21eb39d9da89") }}<em>{{ completedCount }}</em>
        </button>
      </nav>
    </section>
    <div class="vg-scope ts-toasts" aria-live="polite">
      <Transition name="ts-toast">
        <div v-if="errorText" class="vg-toast vg-toast--error ts-toast" role="alert">
          <AlertTriangle :size="16" /><span class="ts-toast__text">{{ errorText }}</span>
          <button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="ut('k_c620893e29da')" @click="errorText = ''">
            <X :size="14" />
          </button>
        </div>
      </Transition>
      <Transition name="ts-toast">
        <div v-if="notice" class="vg-toast vg-toast--success ts-toast" role="status">
          <CheckCircle2 :size="16" /><span class="ts-toast__text">{{ notice }}</span>
          <button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="ut('k_c620893e29da')" @click="notice = ''">
            <X :size="14" />
          </button>
        </div>
      </Transition>
    </div>
    <div
      v-if="publisherCredentialOpen"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="publisherCredentialOpen = false"
    >
      <section class="vg-dialog pub-credential-dialog" role="dialog" aria-modal="true" aria-labelledby="publisher-credential-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><KeyRound /></span>
            <div>
              <h2 id="publisher-credential-title">{{ ut('k_902dade1aa3f') }}</h2>
              <p>{{ ut('k_6050d6abd6fe') }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="publisherCredentialOpen = false"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <div class="publisher-credential-modal__status" :class="{ ready: publisherConfigured }">
            <span class="publisher-credential-modal__status-dot"></span>
            <div>
              <strong>{{ publisherConfigured ? ut('k_65fe35c45e4e') : ut('k_f2f3e9803ccb') }}</strong>
              <small>{{ publisherConfigured ? (publisherMaskedKey || ut('k_a12bcc443aac')) : ut('k_492f5d223ffb') }}</small>
            </div>
          </div>
          <label class="publisher-credential-modal__field">
            <span>CreatOK API Key</span>
            <input
              v-model="publisherKey"
              type="password"
              autocomplete="new-password"
              :placeholder="ut('k_dd347cd5ee6b')"
            />
          </label>
          <p class="publisher-credential-modal__hint">{{ ut('k_316bd511d28d') }}</p>
        </div>
        <footer class="vg-dialog__foot">
          <button
            v-if="publisherConfigured"
            class="vg-btn pub-dialog__danger-link"
            type="button"
            @click="clearPublisherKey"
          >{{ ut('k_b96554478025') }}</button>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" @click="testPublisherKey">{{ ut('k_10b7d8ecccef') }}</button>
            <button class="vg-btn vg-btn--primary" type="button" @click="savePublisherKey">{{ ut('k_170704fb066a') }}</button>
          </div>
        </footer>
      </section>
    </div>
    <section v-if="activeTab === 'publish'" class="vg-scope pub">
      <header class="pub-head">
        <div class="pub-head__icon"><Send :size="20" /></div>
        <div class="pub-head__text">
          <h1>{{ tr('ai.nav.publish') }}</h1>
          <p>{{ ut('k_dd521df93380') }}</p>
        </div>
        <div class="pub-head__actions">
          <div class="vg-menu-wrap" @click.stop>
            <button class="vg-btn pub-conn" type="button" :class="{ 'is-ready': publisherConfigured }" :aria-expanded="publisherMenu === 'conn'" data-testid="publish-connections" @click="publisherMenu = publisherMenu === 'conn' ? '' : 'conn'">
              <i />{{ publisherConfigured ? ut('k_pub_conn') : ut('k_pub_conn_missing') }}<ChevronDown :size="14" />
            </button>
            <div v-if="publisherMenu === 'conn'" class="vg-menu pub-conn__menu">
              <button type="button" :class="{ 'is-ready': publisherConfigured }" @click="publisherMenu = ''; publisherCredentialOpen = !publisherCredentialOpen">
                <KeyRound :size="14" /><span>CreatOK API</span><em><i />{{ publisherConfigured ? ut('k_65fe35c45e4e') : ut('k_f2f3e9803ccb') }}</em>
              </button>
              <button type="button" :class="{ 'is-ready': geelarkConfigured }" data-testid="geelark-open" @click="publisherMenu = ''; geelarkOpen = true">
                <Cloud :size="14" /><span>{{ ut('k_e1898bd4259e') }}</span><em><i />{{ geelarkConfigured ? ut('k_65fe35c45e4e') : ut('k_f2f3e9803ccb') }}</em>
              </button>
            </div>
          </div>
          <button class="vg-btn" type="button" data-testid="publish-matrix-accounts-open" @click="openMatrixAccounts">
            <Users :size="15" />{{ ut('k_09e4d75fd0db') }}
          </button>
          <button class="vg-btn" type="button" @click="openPublisherMusicLibrary">
            <Headphones :size="15" />{{ ut('k_7f0ce475d821') }}<span v-if="publisherFavoriteMusic.length" class="vg-count">{{ publisherFavoriteMusic.length }}</span>
          </button>
          <button class="vg-btn" type="button" @click="pickPublisherVideos">
            <FolderOpen :size="15" />{{ ut('k_c3f59e7efdf6') }}
          </button>
          <button class="vg-btn" type="button" data-testid="photo-post-open" @click="openPhotoPost()">
            <Images :size="15" />{{ ut('k_photo_new') }}
          </button>
          <button class="vg-btn vg-btn--primary" type="button" @click="uploadPublisherVideos">
            <FileUp :size="15" />{{ ut('k_159fa1cf0b11') }}
          </button>
        </div>
      </header>

      <div v-if="matrixNotice" class="vg-notice pub-alert" data-testid="matrix-notice">
        <Network :size="15" /><span>{{ matrixNotice }}</span>
        <button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="ut('k_6c14bd7f6f9e')" @click="matrixNotice = ''"><X :size="14" /></button>
      </div>
      <div v-if="publisherSyncError" class="vg-notice vg-notice--danger pub-alert">
        <AlertTriangle :size="15" /><span>{{ publisherSyncErrorText }}</span>
        <button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-label="ut('k_6c14bd7f6f9e')" @click="publisherSyncError = ''"><X :size="14" /></button>
      </div>

      <div class="pub-body">
        <section class="pub-main">
          <div class="pub-bar">
            <nav class="pub-tabs" :aria-label="ut('k_53372cf7740c')">
              <button
                v-for="tab in publisherOverviewTabs"
                :key="tab.key"
                type="button"
                class="pub-tab"
                :class="{ 'is-active': publisherOverviewFilter === tab.key }"
                @click="setPublisherOverviewFilter(tab.key)"
              >{{ tab.label }}<em>{{ tab.count }}</em></button>
            </nav>
            <label class="vg-search pub-search">
              <Search :size="15" />
              <input v-model="publisherSearch" class="vg-input" :placeholder="ut('k_53bab2bba1c0')" @input="publisherPage = 1" />
            </label>
          </div>

          <div class="pub-filters">
            <Filter :size="14" class="pub-filters__icon" />
            <select v-model="publisherKindFilter" class="vg-select vg-select--sm" data-testid="publish-kind-filter" @change="publisherPage = 1">
              <option value="all">{{ ut('k_photo_kind_all') }}</option>
              <option value="video">{{ ut('k_photo_kind_video') }}</option>
              <option value="photo">{{ ut('k_photo_kind_photo') }}</option>
            </select>
            <select v-model="publisherFilterAccount" class="vg-select vg-select--sm" @change="applyPublisherFilters">
              <option value="all">{{ ut('k_9c6d5589eddf') }}</option>
              <option v-for="account in publisherConnections" :key="account.uid" :value="account.uid">{{ account.name || account.uid }}</option>
            </select>
            <ProductPickField
              class="pub-filters__product"
              small
              :model-value="publisherFilterProduct === 'all' ? '' : publisherFilterProduct"
              :products="publisherFilterProducts"
              :note="publisherFilterProductNote"
              :all-label="ut('k_4b2301945ea3')"
              @change="(id) => { publisherFilterProduct = id || 'all'; applyPublisherFilters() }"
            />
            <select v-model="publisherFilterStatus" class="vg-select vg-select--sm" @change="applyPublisherFilters">
              <option value="all">{{ ut('k_1a4c26d92d7d') }}</option>
              <option value="pending">{{ ut('k_0654678dec5f') }}</option>
              <option value="draft">{{ ut('k_0f436818c0b4') }}</option>
              <option value="published">{{ ut('k_176a2eb4eb17') }}</option>
              <option value="failed">{{ ut('k_7e7f5d44c467') }}</option>
            </select>
            <input v-model="publisherFilterDate" class="vg-input vg-input--sm pub-date" type="date" :title="ut('k_2cf75123ae72')" @change="applyPublisherFilters" />
            <button v-if="publisherFiltersActive" type="button" class="vg-icon-btn vg-icon-btn--sm" :title="ut('k_4bbc4e5fd9db')" :aria-label="ut('k_4bbc4e5fd9db')" @click="resetPublisherFilters"><RefreshCcw :size="14" /></button>
            <span class="vg-toolbar__spacer" />
            <span class="pub-filters__meta">{{ ut('k_3b6ef811b85a') }} <b>{{ filteredPublisherTasks.length }}</b> {{ ut('k_a986d70d28ad') }}</span>
          </div>

          <div v-if="publisherRowSelection.length" class="pub-selbar">
            <span class="pub-selbar__count">{{ ut('k_f24ddc2bef8f') }} <b>{{ publisherRowSelection.length }}</b> {{ ut('k_f7b2a6ee68ec') }}</span>
            <button type="button" class="vg-link vg-link--muted" @click="publisherRowSelection = []">{{ ut('k_84fcd70d4280') }}</button>
            <span class="pub-selbar__sep" />
            <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="openPublisherBatchSelector('product')"><Package :size="14" />{{ ut('k_53a953f5c3f1') }}</button>
            <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" @click="preparePublisherScheduleSelection"><Clock3 :size="14" />{{ ut('k_c947233d943e') }}</button>
            <button type="button" class="vg-btn vg-btn--soft vg-btn--sm" data-testid="publish-matrix-distribute-open" @click="openMatrixDistribute"><Network :size="14" />{{ ut('k_4bab0c9ccf34') }}</button>
            <button type="button" class="vg-btn vg-btn--soft vg-btn--sm" data-testid="publish-localize-open" @click="openLocalize"><Languages :size="14" />{{ ut('k_d03e619f791e') }}</button>
            <div class="vg-menu-wrap" @click.stop>
              <button type="button" class="vg-btn vg-btn--ghost vg-btn--sm" :aria-expanded="publisherMenu === 'more'" data-testid="publish-more" @click="publisherMenu = publisherMenu === 'more' ? '' : 'more'">
                <LoaderCircle v-if="publisherMusicRandomizing" :size="14" class="vg-spin" />{{ ut('k_9b0c6c7858bf') }}<span v-if="localizeFailedIds.length + matrixFailedVariantIds.length" class="pub-selbar__failed">{{ localizeFailedIds.length + matrixFailedVariantIds.length }}</span><ChevronDown :size="14" />
              </button>
              <div v-if="publisherMenu === 'more'" class="vg-menu">
                <button v-if="localizeFailedIds.length" type="button" @click="publisherMenu = ''; retryLocalize()"><RefreshCcw :size="14" />{{ ut('k_1d10579a6700') }}</button>
                <template v-if="matrixFailedVariantIds.length">
                  <button type="button" @click="publisherMenu = ''; retryMatrixVariants()"><RefreshCcw :size="14" />{{ ut('k_aaa928f080b9') }}</button>
                  <button type="button" @click="publisherMenu = ''; useMatrixOriginal()"><FolderOpen :size="14" />{{ ut('k_e93e5fc4c09b') }}</button>
                </template>
                <button type="button" :disabled="publisherMusicRandomizing" @click="publisherMenu = ''; applyRandomFavoriteMusic()"><Shuffle :size="14" />{{ ut('k_47f1e82b63b0') }}</button>
                <button type="button" @click="publisherMenu = ''; precheckPublisher()"><ShieldCheck :size="14" />{{ ut('k_pub_check_now') }}</button>
              </div>
            </div>
            <span class="vg-toolbar__spacer" />
            <button type="button" class="vg-btn vg-btn--primary vg-btn--sm" :disabled="publisherBusy" @click="publishSelectedRows">
              <LoaderCircle v-if="publisherBusy" :size="14" class="vg-spin" /><Send v-else :size="14" />{{ ut('k_29d669327a92') }}
            </button>
            <p v-if="publisherPrecheckState !== 'idle'" class="pub-precheck" :class="`is-${publisherPrecheckState}`">{{ publisherPrecheckMessage }}</p>
          </div>

          <div class="pub-table" role="table">
            <div class="pub-row pub-row--head" role="row">
              <span class="pub-cell--chk">
                <input
                  type="checkbox"
                  :checked="publisherAllVisibleSelected"
                  :indeterminate.prop="publisherRowSelection.length > 0 && !publisherAllVisibleSelected"
                  :disabled="!publisherSelectableIds.length"
                  :aria-label="ut('k_3e44b2a93338')"
                  @change="toggleAllPublisherRows"
                />
              </span>
              <span>{{ ut('k_fa4e33b69853') }}</span><span>{{ ut('k_b665e9db8def') }}</span><span>{{ ut('k_679fed63a122') }}</span><span>{{ ut('k_b410c24122e9') }}</span><span>{{ ut('k_62e951a692ff') }}</span><span class="pub-cell--ops">{{ ut('k_f3ea6d345e2a') }}</span>
            </div>
            <div class="pub-table__body">
              <div
                v-for="item in pagedPublisherTasks"
                :key="item.id"
                class="pub-row"
                role="row"
                :class="{ 'is-selected': publisherRowSelection.includes(item.id), 'is-locked': item.state === 'published' }"
              >
                <span class="pub-cell--chk">
                  <input
                    type="checkbox"
                    :disabled="item.state === 'published'"
                    :checked="publisherRowSelection.includes(item.id)"
                    :aria-label="ut('k_43b9aefb7e84', [publisherItemName(item)])"
                    @change="togglePublisherRow(item.id)"
                  />
                </span>
                <div class="pub-video">
                  <button
                    type="button"
                    class="pub-video__poster"
                    :disabled="!item.sourceVideoPath && !isPhotoPost(item)"
                    :title="ut('k_f14ca938f0d1', [publisherItemName(item)])"
                    :aria-label="ut('k_f14ca938f0d1', [publisherItemName(item)])"
                    @click="isPhotoPost(item) ? openPhotoPost(item) : (publisherVideoPreview = item)"
                  >
                    <img v-if="publisherPosterSrc(item)" :src="publisherPosterSrc(item)" alt="" loading="lazy" />
                    <span class="pub-video__play"><Images v-if="isPhotoPost(item)" :size="14" /><Play v-else :size="14" /></span>
                  </button>
                  <span class="pub-video__meta">
                    <strong :title="item.sourceVideoPath || publisherItemName(item)">{{ publisherItemName(item) }}</strong>
                    <span class="pub-video__sub">
                      <span v-if="publisherTaskCode(item)" class="pub-video__code" :title="ut('k_8d0a9bd5ca57', [publisherTaskCode(item)])">{{ publisherTaskCode(item) }}</span>
                      <small :title="publisherAccountName(item)"><UserRound :size="11" />{{ publisherAccountName(item) }}</small>
                    </span>
                  </span>
                </div>
                <div class="pub-text">
                  <span :class="{ 'is-empty': !item.videoTitle }">{{ item.videoTitle || ut('k_a72c844b7a6d') }}</span>
                  <small v-if="item.description">{{ item.description }}</small>
                </div>
                <div class="pub-links">
                  <button
                    v-if="publisherRowProduct(item)"
                    type="button"
                    class="pub-link pub-link--product"
                    :disabled="item.state === 'published'"
                    :title="publisherRowProductTip(item)"
                    @click="openPublisherRowProduct(item)"
                  >
                    <img v-if="publisherRowProduct(item)!.image" class="pub-link__thumb" :src="publisherRowProduct(item)!.image" alt="" loading="lazy" />
                    <Package v-else :size="13" />
                    <span class="pub-link__body">
                      <b v-if="publisherRowProduct(item)!.code" class="pub-link__code">{{ publisherRowProduct(item)!.code }}</b>
                      <span class="pub-link__title">{{ publisherRowProduct(item)!.title }}</span>
                    </span>
                  </button>
                  <button v-else type="button" class="pub-link is-empty" :disabled="item.state === 'published'" @click="openPublisherRowProduct(item)">
                    <Package :size="13" /><span>{{ ut('k_f4d8d03ce5b4') }}</span>
                  </button>
                  <small v-if="publisherProductCount(item) > 1" class="pub-links__music"><Package :size="11" />{{ ut('k_photo_products_total', [publisherProductCount(item)]) }}</small>
                  <small v-if="item.music?.title" class="pub-links__music"><Music2 :size="11" />{{ item.music.title }}</small>
                </div>
                <span class="pub-time" :class="{ 'is-now': !item.scheduleAt }">{{ formatPublisherSchedule(item.scheduleAt) }}</span>
                <span>
                  <button type="button" class="vg-pill vg-pill--dot pub-state" :class="`vg-pill--${publisherStateTone(item.state)}`" :title="publisherErrorText(item) || publisherStateLabel(item.state)" @click="openPublisherStatusDetail(item)">
                    {{ publisherStateLabel(item.state) }}
                  </button>
                  <small
                    v-if="publisherTaskProfit(item)"
                    class="pub-profit"
                    :class="{ 'is-loss': (publisherTaskProfit(item)?.profit ?? 0) < 0, 'is-gain': (publisherTaskProfit(item)?.profit ?? 0) > 0 }"
                    :title="ut('k_099fd8575187', [publisherProfit?.windowDays, publisherTaskProfit(item)?.spend, publisherTaskProfit(item)?.revenue, publisherTaskProfit(item)?.orders, publisherTaskProfit(item)?.roi])"
                    :data-testid="`publish-profit-${item.id}`"
                  >{{ ut('k_3d75fd763061', [formatProfit(publisherTaskProfit(item)?.profit)]) }}</small>
                  <small
                    v-if="publisherLocalizeLabel(item)"
                    class="pub-variant pub-localize"
                    :class="`is-${item.localize.status}`"
                    :title="item.localize.error || ''"
                    :data-testid="`publish-localize-${item.id}`"
                  >
                    <LoaderCircle v-if="['pending', 'rendering'].includes(item.localize.status)" :size="11" class="vg-spin" /><AlertTriangle v-else-if="item.localize.status === 'failed'" :size="11" /><Languages v-else :size="11" />{{ publisherLocalizeLabel(item) }}
                  </small>
                  <small v-if="publisherVariantLabel(item)" class="pub-variant" :class="`is-${item.variant.status}`">
                    <LoaderCircle v-if="item.variant.status !== 'failed'" :size="11" class="vg-spin" /><AlertTriangle v-else :size="11" />{{ publisherVariantLabel(item) }}
                  </small>
                </span>
                <span class="pub-cell--ops">
                  <button type="button" class="vg-icon-btn vg-icon-btn--sm" :title="ut('k_a7f814c0a40d')" :disabled="item.state === 'published'" @click="focusPublisherRow(item)"><Pencil :size="14" /></button>
                  <button type="button" class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" :title="ut('k_c538354fc485')" :aria-label="ut('k_c538354fc485')" @click="removePublisherRow(item.id)"><Trash2 :size="14" /></button>
                </span>
              </div>
              <div v-if="!pagedPublisherTasks.length" class="vg-empty pub-empty">
                <span class="vg-empty__icon"><Send :size="24" /></span>
                <h3>{{ publisherTasks.length ? ut('k_e62a0784b198') : ut('k_913bb1d3098f') }}</h3>
                <p>{{ publisherTasks.length ? ut('k_5b35474eb942') : ut('k_a70fd53bb055') }}</p>
                <div v-if="publisherTasks.length" class="vg-row">
                  <button type="button" class="vg-btn vg-btn--sm" @click="resetPublisherFilters(); setPublisherOverviewFilter('all')"><RefreshCcw :size="13" />{{ ut('k_ed2172fd7894') }}</button>
                </div>
                <div v-else class="vg-row">
                  <button type="button" class="vg-btn vg-btn--sm" @click="pickPublisherVideos"><FolderOpen :size="14" />{{ ut('k_c3f59e7efdf6') }}</button>
                  <button type="button" class="vg-btn vg-btn--sm" @click="uploadPublisherVideos"><FileUp :size="14" />{{ ut('k_159fa1cf0b11') }}</button>
                </div>
              </div>
            </div>
          </div>

          <footer class="vg-pager pub-pager">
            <span class="vg-pager__group">
              {{ ut('k_309c98d313b7') }}
              <select v-model.number="publisherPageSize" class="vg-select vg-select--sm" @change="publisherPage = 1">
                <option :value="20">20</option>
                <option :value="50">50</option>
                <option :value="100">100</option>
              </select>
              {{ ut('k_bce2ef61514a') }}
            </span>
            <span class="vg-pager__group">
              <button type="button" class="vg-pg" :disabled="publisherPage <= 1" :aria-label="ut('k_b41561d80765')" @click="setPublisherPage(publisherPage - 1)"><ChevronLeft :size="14" /></button>
              <template v-for="page in publisherPaginationItems" :key="page">
                <button v-if="typeof page === 'number'" type="button" class="vg-pg" :class="{ 'is-active': publisherPage === page }" @click="setPublisherPage(page)">{{ page }}</button>
                <span v-else class="vg-pg is-gap" aria-hidden="true">…</span>
              </template>
              <button type="button" class="vg-pg" :disabled="publisherPage >= publisherPageCount" :aria-label="ut('k_67a246a344ae')" @click="setPublisherPage(publisherPage + 1)"><ChevronRight :size="14" /></button>
            </span>
          </footer>
        </section>

        <aside class="pub-editor">
          <header class="pub-editor__head">
            <div>
              <h2><Sparkles :size="16" />{{ ut('k_11f6156c897b') }}</h2>
              <p v-if="publisherRowSelection.length">{{ ut('k_509d406fba05') }} <b>{{ publisherRowSelection.length }}</b> {{ ut('k_a986d70d28ad') }}</p>
              <p v-else>{{ ut('k_5ba1afc72a2c') }} <b>{{ publisherPendingTasks.length }}</b> {{ ut('k_a1f424e918d7') }}</p>
            </div>
            <div v-if="publisherRowSelection.length" class="pub-stack">
              <span v-for="item in publisherSelectedTasks.slice(0, 3)" :key="item.id" class="pub-stack__item">
                <img v-if="publisherPosterSrc(item)" :src="publisherPosterSrc(item)" alt="" />
                <Play v-else :size="11" />
              </span>
              <span v-if="publisherSelectedTasks.length > 3" class="pub-stack__item pub-stack__more">+{{ publisherSelectedTasks.length - 3 }}</span>
            </div>
          </header>

          <div class="pub-editor__body">
            <p class="pub-editor__hint">{{ ut('k_4ef90f9b241a') }}</p>

            <section class="pub-field" :class="{ 'is-on': publisherEditorFields.title }">
              <label class="vg-switch pub-field__toggle" :class="{ 'is-on': publisherEditorFields.title }">
                <input v-model="publisherEditorFields.title" type="checkbox" class="pub-sr" />
                <span class="vg-switch__track" /><span class="pub-field__name">{{ ut('k_748d7dc7e321') }}</span>
              </label>
              <div v-if="publisherEditorFields.title" class="pub-field__body">
                <input v-model="publisherTitle" class="vg-input" maxlength="150" name="post-title" autocomplete="off" :placeholder="ut('k_8a7858b4a63e')" />
                <small class="pub-field__count">{{ publisherTitle.length }}/150</small>
              </div>
            </section>

            <section class="pub-field" :class="{ 'is-on': publisherEditorFields.description }">
              <label class="vg-switch pub-field__toggle" :class="{ 'is-on': publisherEditorFields.description }">
                <input v-model="publisherEditorFields.description" type="checkbox" class="pub-sr" />
                <span class="vg-switch__track" /><span class="pub-field__name">{{ ut('k_3a384cb42db9') }}</span>
              </label>
              <div v-if="publisherEditorFields.description" class="pub-field__body">
                <textarea v-model="publisherDescription" class="vg-textarea" rows="4" maxlength="500" :placeholder="ut('k_7558d880c11f')" />
                <small class="pub-field__count">{{ publisherDescription.length }}/500</small>
                <div class="pub-topics">
                  <button v-for="tag in publisherTags" :key="tag" type="button" class="vg-chip pub-topic" @click="insertPublisherTag(tag)">{{ tag }}</button>
                  <button v-if="!publisherTagInputOpen" type="button" class="vg-chip pub-topic pub-topic--add" @click="addPublisherTag"><Plus :size="11" />{{ ut('k_df999acdec18') }}</button>
                </div>
                <div v-if="publisherTagInputOpen" class="pub-inline">
                  <input v-model="publisherTagDraft" class="vg-input vg-input--sm" :placeholder="ut('k_75c7269b9006')" @keyup.enter="confirmPublisherTag" @keyup.esc="cancelPublisherTag" />
                  <button type="button" class="vg-btn vg-btn--sm" @click="confirmPublisherTag">{{ ut('k_94191ce210d3') }}</button>
                </div>
              </div>
            </section>

            <section class="pub-field" :class="{ 'is-on': publisherEditorFields.product }">
              <label class="vg-switch pub-field__toggle" :class="{ 'is-on': publisherEditorFields.product }">
                <input v-model="publisherEditorFields.product" type="checkbox" class="pub-sr" />
                <span class="vg-switch__track" /><span class="pub-field__name">{{ ut('k_7a8f04083f6c') }}</span>
              </label>
              <div v-if="publisherEditorFields.product" class="pub-field__body">
                <button class="pub-picker" type="button" @click="openPublisherBatchSelector('account')">
                  <UserRound :size="15" /><span :class="{ 'is-empty': !publisherConnectionItem }">{{ publisherConnectionItem?.name || ut('k_5cc836f3519d') }}</span><ChevronRight :size="14" />
                </button>
                <button class="pub-picker" type="button" @click="openPublisherBatchSelector('product')">
                  <Package :size="15" /><span :class="{ 'is-empty': !publisherProductItem }">{{ publisherProductItem?.title || ut('k_f4d8d03ce5b4') }}</span><ChevronRight :size="14" />
                </button>
                <label v-if="publisherProduct" class="pub-linktitle">
                  <span class="pub-linktitle__label">{{ ut('k_7de1aa5911f6') }}</span>
                  <input
                    v-model="publisherLinkTitle"
                    class="vg-input"
                    type="text"
                    :maxlength="PRODUCT_LINK_TITLE_MAX_LENGTH"
                    :placeholder="publisherAutoLinkTitle || ut('k_665ccd8ad9cb')"
                  />
                  <small class="pub-linktitle__hint">{{ ut('k_2167e16b4dee', [PRODUCT_LINK_TITLE_MAX_LENGTH]) }}</small>
                </label>
              </div>
            </section>

            <section class="pub-field" :class="{ 'is-on': publisherEditorFields.schedule }">
              <label class="vg-switch pub-field__toggle" :class="{ 'is-on': publisherEditorFields.schedule }">
                <input v-model="publisherEditorFields.schedule" type="checkbox" class="pub-sr" />
                <span class="vg-switch__track" /><span class="pub-field__name">{{ ut('k_b410c24122e9') }}</span>
              </label>
              <div v-if="publisherEditorFields.schedule" class="pub-field__body">
                <div class="pub-seg" role="radiogroup">
                  <button type="button" :class="{ 'is-on': publisherScheduleMode === 'keep' }" @click="publisherScheduleMode = 'keep'">{{ ut('k_74074d4ca6ba') }}</button>
                  <button type="button" :class="{ 'is-on': publisherScheduleMode === 'unified' }" @click="publisherScheduleMode = 'unified'">{{ ut('k_463ff3a856be') }}</button>
                  <button type="button" :class="{ 'is-on': publisherScheduleMode === 'sequence' }" @click="publisherScheduleMode = 'sequence'">{{ ut('k_4be80536e7dd') }}</button>
                </div>
                <input
                  v-if="publisherScheduleMode !== 'keep'"
                  v-model="publisherUnifiedSchedule"
                  class="vg-input"
                  type="datetime-local"
                  @input="publisherSyncError = ''"
                />
                <label v-if="publisherScheduleMode === 'sequence'" class="pub-inline">
                  <span class="pub-inline__label">{{ ut('k_aba97b1cbc5e') }}</span>
                  <input v-model.number="publisherSequenceInterval" class="vg-input vg-input--sm" type="number" min="1" max="1440" />
                  <span class="pub-inline__label">{{ ut('k_28bf227b9bf7') }}</span>
                </label>
              </div>
            </section>

            <section class="pub-field" :class="{ 'is-on': publisherEditorFields.music }">
              <label class="vg-switch pub-field__toggle" :class="{ 'is-on': publisherEditorFields.music }">
                <input v-model="publisherEditorFields.music" type="checkbox" class="pub-sr" />
                <span class="vg-switch__track" /><span class="pub-field__name">{{ ut('k_d77bcb52c1d1') }}</span>
              </label>
              <div v-if="publisherEditorFields.music" class="pub-field__body">
                <button v-if="!publisherEditorFields.product" class="pub-picker" type="button" @click="openPublisherBatchSelector('account')">
                  <UserRound :size="15" /><span :class="{ 'is-empty': !publisherConnectionItem }">{{ publisherConnectionItem?.name || ut('k_5cc836f3519d') }}</span><ChevronRight :size="14" />
                </button>
                <button class="pub-picker" type="button" @click="openPublisherBatchSelector('music')">
                  <Music2 :size="15" /><span :class="{ 'is-empty': !publisherSelectedMusic }">{{ publisherSelectedMusic?.title || ut('k_47261a498135') }}</span><ChevronRight :size="14" />
                </button>
                <button class="vg-btn vg-btn--soft vg-btn--sm vg-btn--block" type="button" :disabled="publisherMusicRandomizing" @click="applyRandomFavoriteMusic()">
                  <LoaderCircle v-if="publisherMusicRandomizing" :size="14" class="vg-spin" /><Shuffle v-else :size="14" />{{ ut('k_da3c3e2dea48') }}
                  <span v-if="publisherFavoriteMusic.length" class="pub-muted">{{ ut('k_bd6f0d286367', [publisherFavoriteMusic.length]) }}</span>
                </button>
              </div>
            </section>
          </div>

          <footer class="pub-editor__foot">
            <div class="pub-apply">
              <span class="pub-apply__label">{{ ut('k_af2c0ae69307') }}</span>
              <div class="pub-seg pub-seg--full" role="radiogroup">
                <button type="button" :class="{ 'is-on': publisherApplyMode === 'empty' }" @click="publisherApplyMode = 'empty'">{{ ut('k_6f5c4fd73b9a') }}</button>
                <button type="button" :class="{ 'is-on': publisherApplyMode === 'all' }" @click="publisherApplyMode = 'all'">{{ ut('k_30482a712363') }}</button>
              </div>
            </div>
            <div class="pub-editor__actions">
              <button type="button" class="vg-btn" :disabled="!publisherRowSelection.length" @click="publisherRowSelection = []; publisherEditId = ''">{{ ut('k_f02e9439542f') }}</button>
              <button type="button" class="vg-btn vg-btn--primary" :disabled="!publisherPendingTasks.length" @click="applyPublisherDefaults()"><Check :size="15" />{{ ut('k_df385b3b9f95') }}</button>
            </div>
          </footer>
        </aside>
      </div>
    </section>
    <section v-if="activeTab === 'publish'" class="publisher-single-page">
      <div class="publisher-single-head">
        <div class="publisher-single-brand">
          <div class="publisher-single-icon"><Send class="h-5 w-5" /></div>
          <div>
            <h1>{{ tr('ai.nav.publish') }}</h1>
            <p>{{ ut('k_ec6c3e99d569') }}</p>
          </div>
        </div>
        <div class="publisher-single-head-actions">
          <div class="publisher-api-chip">
            <KeyRound class="h-4 w-4" /><span>Creatok API</span
            ><i :class="{ ready: publisherConfigured }"></i
            ><em>{{ publisherConfigured ? ut('k_65fe35c45e4e') : ut('k_f2f3e9803ccb') }}</em
            ><button
              type="button"
              @click="publisherCredentialOpen = !publisherCredentialOpen"
            >
              {{ publisherConfigured ? ut('k_4989b5cf9483') : ut('k_7328deebb5bc') }}
            </button>
          </div>
          <button
            class="toolbar-button"
            type="button"
            @click="pickPublisherVideos"
          >
            <FolderOpen class="h-4 w-4" />{{ ut('k_0b0ce0dbcfc1') }}</button
          ><button
            class="toolbar-button"
            type="button"
            @click="pickPublisherVideos"
          >
            <FolderOpen class="h-4 w-4" />{{ ut('k_f94d4eba3cbe') }}</button
          ><button
            class="primary-button"
            type="button"
            @click="pickPublisherVideos"
          >
            <ImagePlus class="h-4 w-4" />{{ ut('k_92b31218be86') }}
          </button>
        </div>
      </div>
      <div class="publisher-single-stats">
        <div class="selected">
          <CheckCircle2 class="h-4 w-4" /><span
            >{{ ut('k_f24ddc2bef8f') }} <strong>{{ publisherRowSelection.length }}</strong></span
          >
        </div>
        <div>
          <span
            >{{ ut('k_fa4e33b69853') }} <strong>{{ publisherTasks.length }}</strong></span
          >
        </div>
        <div>
          <span
            >{{ ut('k_0654678dec5f') }}
            <strong>{{
              publisherPendingTasks.length
            }}</strong></span
          >
        </div>
        <div>
          <span
            >{{ ut('k_0f436818c0b4') }}
            <strong>{{
              publisherTasks.filter((item) => item.state === "draft").length
            }}</strong></span
          >
        </div>
        <div>
          <span
            >{{ ut('k_176a2eb4eb17') }}
            <strong>{{
              publisherTasks.filter((item) => item.state === "published").length
            }}</strong></span
          >
        </div>
      </div>
      <div class="publisher-single-filters">
        <select v-model="publisherFilterStatus" @change="publisherPage = 1">
          <option value="all">{{ ut('k_1a4c26d92d7d') }}</option>
          <option value="pending">{{ ut('k_0654678dec5f') }}</option>
          <option value="draft">{{ ut('k_0f436818c0b4') }}</option>
          <option value="published">{{ ut('k_176a2eb4eb17') }}</option></select
        ><select v-model="publisherFilterAccount" @change="publisherPage = 1">
          <option value="all">{{ ut('k_9c6d5589eddf') }}</option>
          <option v-for="account in publisherConnections" :key="account.uid">
            {{ account.name || account.uid }}
          </option></select
        ><select v-model="publisherFilterProduct" @change="publisherPage = 1">
          <option value="all">{{ ut('k_4b2301945ea3') }}</option>
          <option v-for="product in publisherProducts" :key="product.id">
            {{ product.title || product.name }}
          </option></select
        ><select>
          <option>{{ ut('k_3759bf861fed') }}</option>
        </select>
        <div class="publisher-search">
          <Search class="h-4 w-4" /><input
            v-model="publisherSearch"
            :placeholder="ut('k_9b24bbfded93')"
            @input="publisherPage = 1"
          />
        </div>
        <button class="toolbar-button"><Filter class="h-4 w-4" />{{ ut('k_dcce9a144a40') }}</button
        ><button class="toolbar-button" @click="refreshPublisher">
          <RefreshCcw class="h-4 w-4" />{{ ut('k_3d81345303ab') }}
        </button>
      </div>
      <div v-if="publisherRowSelection.length" class="publisher-single-toolbar">
        <span
          ><CheckCircle2 class="h-4 w-4" />{{ ut('k_a1a0b79e309c', [publisherRowSelection.length]) }}</span
        >
        <div>
          <button class="toolbar-button" @click="openPublisherDrawer">
            {{ ut('k_11f6156c897b') }}</button
          ><button
            class="toolbar-button"
            @click="openPublisherSelector('product')"
          >
            {{ ut('k_004922066efd') }}</button
          ><button class="toolbar-button" @click="addPublisherTag">{{ ut('k_ae0a7afecee1') }}</button
          ><button class="toolbar-button" @click="openPublisherDrawer">
            {{ ut('k_b410c24122e9') }}</button
          ><button class="toolbar-button">{{ ut('k_9b0c6c7858bf') }}</button>
        </div>
        <button
          class="primary-button"
          :disabled="publisherBusy"
          @click="publishSelectedRows"
        >
          <Send class="h-4 w-4" />{{ ut('k_443e3797b027', [publisherRowSelection.length]) }}
        </button>
      </div>
      <div class="publisher-single-main">
        <div class="publisher-single-list">
          <div class="publisher-single-list-head">
            <span>{{ ut('k_70b208202ce5') }}</span><span>{{ ut('k_2be1fa57c981') }}</span><span>{{ ut('k_29d0552d2e4c') }}</span
            ><span>{{ ut('k_748d7dc7e321') }}</span><span>{{ ut('k_7a8f04083f6c') }}</span><span>{{ ut('k_ae0a7afecee1') }}</span
            ><span>{{ ut('k_b410c24122e9') }}</span><span>{{ ut('k_62e951a692ff') }}</span><span>{{ ut('k_f3ea6d345e2a') }}</span>
          </div>
          <div
            v-if="filteredPublisherTasks.length"
            class="publisher-single-rows"
          >
            <div
              v-for="(item, index) in pagedPublisherTasks"
              :key="item.id"
              class="publisher-single-row"
            >
              <label
                ><input
                  type="checkbox"
                  :checked="publisherRowSelection.includes(item.id)"
                  @change="togglePublisherRow(item.id)"
                /><b>{{ index + 1 }}</b></label
              >
              <div class="single-video-info">
                <span class="single-video-thumb"
                  ><img
                    v-if="publisherPosterSrc(item)"
                    :src="publisherPosterSrc(item)"
                    alt="video poster"
                    loading="lazy"
                  /><span v-else class="publisher-poster-placeholder"><Play class="h-4 w-4" /></span></span
                ><span
                  ><strong>{{ fileName(item.sourceVideoPath) }}</strong
                  ><small>{{ ut('k_89e5c12702ed') }}</small></span
                >
              </div>
              <span class="single-duration">00:18</span
              ><input
                v-model="item.videoTitle"
                @blur="savePublisherRow(item)"
                :placeholder="ut('k_349ece99f62a')"
              /><button
                class="single-product single-product-button"
                type="button"
                @click="openPublisherSelector('product')"
              >
                {{
                  item.productTitle ||
                  publisherProducts.find((p) => p.id === item.productId)
                    ?.title ||
                  ut('k_f4d8d03ce5b4')
                }}
              </button>
              <div class="single-tags">
                <span>#TikTok</span><span>#fyp</span><b>+2</b>
              </div>
              <div class="single-time">{{ item.scheduleAt || ut('k_1cf589ba0354') }}</div>
              <span class="single-state" :class="`state-${item.state}`">{{
                item.state === "published"
                  ? ut('k_176a2eb4eb17')
                  : item.state === "draft"
                    ? ut('k_0f436818c0b4')
                    : item.state === "failed" || item.state === "result_unknown"
                      ? ut('k_7e7f5d44c467')
                    : ut('k_0654678dec5f')
              }}</span>
              <div class="single-actions">
                <button
                  class="ghost-button small action-icon"
                  type="button"
                  :title="ut('k_9487222f08f7')"
                  :aria-label="ut('k_9487222f08f7')"
                  @click="editPublisherTask(item)"
                >
                  <Pencil class="h-4 w-4" /></button
                ><button
                  class="ghost-button small action-icon"
                  type="button"
                  :title="ut('k_eddecb4b8e3d')"
                  :aria-label="ut('k_eddecb4b8e3d')"
                  @click="applyPublisherDefaults([item.id])"
                >
                  <CheckCircle2 class="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
          <div v-else class="publisher-batch-empty">
            <Package class="h-7 w-7" /><strong>{{ ut('k_913bb1d3098f') }}</strong
            ><span>{{ ut('k_ec65f39a6777') }}</span
            ><button class="primary-button" @click="pickPublisherVideos">
              {{ ut('k_8023911a02fe') }}
            </button>
          </div>
          <div class="publisher-single-pager">
            <button
              class="ghost-button small"
              type="button"
              :disabled="publisherPage <= 1"
              @click="setPublisherPage(publisherPage - 1)"
            >
              ‹</button
            ><template v-for="page in publisherPaginationItems" :key="page">
              <button
                v-if="typeof page === 'number'"
                class="ghost-button small"
                :class="{ active: publisherPage === page }"
                type="button"
                @click="setPublisherPage(page)"
              >
                {{ page }}
              </button>
              <span v-else class="publisher-single-pager__ellipsis" aria-hidden="true">...</span>
            </template>
            ><button
              class="ghost-button small"
              type="button"
              :disabled="publisherPage >= publisherPageCount"
              @click="setPublisherPage(publisherPage + 1)"
            >
              ›</button
            ><select
              v-model.number="publisherPageSize"
              @change="publisherPage = 1"
            >
              <option :value="20">{{ ut('k_c712ad71e0e9') }}</option>
              <option :value="50">{{ ut('k_138ecd7c89ba') }}</option></select
            ><span
              >{{ ut('k_6e9da26ba36c', [filteredPublisherTasks.length, publisherRowSelection.length]) }}</span
            >
          </div>
        </div>
        <aside class="publisher-single-edit">
          <div class="publisher-single-edit-head">
            <Sparkles class="h-5 w-5" />
            <div>
              <strong>{{ ut('k_11f6156c897b') }}</strong><small>{{ ut('k_6c680d3fe916') }}</small>
            </div>
          </div>
          <div class="publisher-edit-tabs">
            <button class="active">{{ ut('k_2be1fa57c981') }}</button><button>{{ ut('k_29dfeb593ed9') }}</button
            ><button>{{ ut('k_d43960d1b433') }}</button><button>{{ ut('k_378a54082ab0') }}</button>
          </div>
          <div v-if="publisherPreviewTask" class="publisher-edit-preview">
            <video
              :src="previewSrc(publisherPreviewTask.sourceVideoPath)"
              muted
              controls
            ></video
            ><button
              class="ghost-button small"
              @click="editPublisherTask(publisherPreviewTask)"
            >
              {{ ut('k_f0f57e2741cd', [publisherTasks.length]) }}
            </button>
          </div>
          <label class="publisher-editor-field"
            ><span
              >{{ ut('k_748d7dc7e321') }}
              <small
                >{{ ut('k_26f2d3b24fc0', [publisherRowSelection.length || publisherTasks.length]) }}</small
              ></span
            ><input
              v-model="publisherTitle"
              maxlength="150"
              :placeholder="ut('k_9502feddbd7a')" /></label
          ><label class="publisher-editor-field"
            ><span>{{ ut('k_412f54dc38e6') }}</span
            ><textarea
              v-model="publisherDescription"
              rows="4"
              maxlength="500"
              :placeholder="ut('k_0eb5a9ba6886')"
            ></textarea>
          </label>
          <div class="publisher-editor-tags">
            <button
              v-for="tag in publisherTags"
              :key="tag"
              @click="insertPublisherTag(tag)"
            >
              {{ tag }}</button
            ><button class="tag-add" @click="addPublisherTag">
              {{ ut('k_b2ab6b3f2a1d') }}
            </button>
          </div>
          <div class="publisher-editor-media-actions">
            <button
              class="toolbar-button"
              type="button"
              @click="openPublisherSelector('product')"
            >
              <Package class="h-4 w-4" />{{
                publisherProductItem?.title || ut('k_f4d8d03ce5b4')
              }}</button
            ><button
              class="toolbar-button"
              type="button"
              @click="openPublisherSelector('music')"
            >
              <Music2 class="h-4 w-4" />{{
                publisherSelectedMusic?.title || ut('k_47261a498135')
              }}
            </button>
            ><button
              class="toolbar-button"
              type="button"
              :disabled="publisherMusicRandomizing"
              @click="applyRandomFavoriteMusic()"
            >
              <LoaderCircle
                v-if="publisherMusicRandomizing"
                class="h-4 w-4 animate-spin"
              /><Shuffle v-else class="h-4 w-4" />{{ ut('k_47f1e82b63b0') }}
            </button>
          </div>
          <button
            class="primary-button publisher-apply-button"
            @click="applyPublisherDefaults"
          >
            {{ ut('k_4c623046dbfe', [publisherRowSelection.length || publisherTasks.length]) }}</button
          ><button
            class="ghost-button publisher-reset-button"
            @click="savePublisherDraft"
          >
            {{ ut('k_7320d8885687') }}
          </button>
        </aside>
      </div>
    </section>
    <div
      v-if="publisherDrawerOpen"
      class="publisher-drawer-backdrop"
      @click.self="publisherDrawerOpen = false"
    >
      <aside class="publisher-drawer">
        <div class="publisher-drawer-head">
          <div>
            <strong>{{ publisherEditId ? ut('k_9487222f08f7') : ut('k_11f6156c897b') }}</strong
            ><small>{{ ut('k_b4a4c08703f6', [publisherRowSelection.length]) }}</small>
          </div>
          <button
            class="ghost-button small action-icon"
            type="button"
            :aria-label="ut('k_6c14bd7f6f9e')"
            :title="ut('k_6c14bd7f6f9e')"
            @click="publisherDrawerOpen = false"
          >
            <X class="h-4 w-4" />
          </button>
        </div>
        <div class="publisher-drawer-body">
          <div class="publisher-editor-field">
            <span>{{ ut('k_afb3c40c3929') }}</span
            ><button
              class="publisher-select-button"
              type="button"
              @click="openPublisherSelector('music')"
            >
              <Music2 class="h-4 w-4" /><span>{{
                publisherSelectedMusic?.title || ut('k_47261a498135')
              }}</span
              ><ChevronDown class="h-4 w-4" />
            </button>
            <button
              class="publisher-select-button publisher-random-music-button"
              type="button"
              :disabled="publisherMusicRandomizing"
              @click="applyRandomFavoriteMusic()"
            >
              <LoaderCircle
                v-if="publisherMusicRandomizing"
                class="h-4 w-4 animate-spin"
              /><Shuffle v-else class="h-4 w-4" />
              <span>{{ ut('k_da3c3e2dea48') }}</span>
              <small v-if="publisherFavoriteMusic.length"
                >{{ ut('k_7e2ce4d27da8', [publisherFavoriteMusic.length]) }}</small
              >
            </button>
          </div>
          <label class="publisher-editor-field"
            ><span>{{ ut('k_748d7dc7e321') }}</span
            ><input
              v-model="publisherTitle"
              maxlength="150"
              :placeholder="ut('k_f2547b25af1b')"
            /><span class="publisher-drawer-check"
              ><input
                v-model="publisherOverwriteTitle"
                type="checkbox"
              />{{ ut('k_034867629b06') }}</span
            ></label
          ><label class="publisher-editor-field"
            ><span>{{ ut('k_412f54dc38e6') }}</span
            ><textarea
              v-model="publisherDescription"
              rows="4"
              maxlength="500"
              :placeholder="ut('k_6713f4cf3d53')"
            ></textarea
            ><span class="publisher-drawer-check"
              ><input
                v-model="publisherOverwriteDescription"
                type="checkbox"
              />{{ ut('k_0c40153f506f') }}</span
            ></label
          >
          <div class="publisher-editor-field">
            <span>{{ ut('k_ae0a7afecee1') }}</span>
            <div class="publisher-editor-tags">
              <button
                v-for="tag in publisherTags"
                :key="tag"
                type="button"
                @click="insertPublisherTag(tag)"
              >
                {{ tag }}</button
              ><button class="tag-add" type="button" @click="addPublisherTag">
                {{ ut('k_d86d3eff788b') }}
              </button>
            </div>
            <div v-if="publisherTagInputOpen" class="publisher-drawer-tag-input">
              <input
                v-model="publisherTagDraft"
                type="text"
                :placeholder="ut('k_e0b5474d1ee9')"
                @keyup.enter="confirmPublisherTag"
                @keyup.esc="cancelPublisherTag"
              />
              <button type="button" @click="confirmPublisherTag">{{ ut('k_94191ce210d3') }}</button>
            </div>
          </div>
          <label class="publisher-editor-field"
            ><span>{{ ut('k_004922066efd') }}</span
            ><button
              class="publisher-select-button"
              type="button"
              @click="openPublisherSelector('product')"
            >
              <span>{{ publisherProductItem?.title || ut('k_f4d8d03ce5b4') }}</span
              ><ChevronDown class="h-4 w-4" /></button
          ></label>
          <div class="publisher-editor-field">
            <span>{{ ut('k_b410c24122e9') }}</span>
            <div class="publisher-drawer-radios">
              <label
                ><input
                  type="radio"
                  value="keep"
                  v-model="publisherScheduleMode"
                />{{ ut('k_74074d4ca6ba') }}</label
              ><label
                ><input
                  type="radio"
                  value="sequence"
                  v-model="publisherScheduleMode"
                />{{ ut('k_1d9f4d7eb515') }}</label
              ><label
                ><input
                  type="radio"
                  value="unified"
                  v-model="publisherScheduleMode"
                />{{ ut('k_fe133d1ce9b4') }}</label
              >
            </div>
            <input
              v-if="publisherScheduleMode !== 'keep'"
              v-model="publisherUnifiedSchedule"
              type="datetime-local"
            />
          </div>
        </div>
        <div class="publisher-drawer-actions">
          <button
            class="ghost-button"
            type="button"
            @click="publisherDrawerOpen = false"
          >
            {{ ut('k_4d0b4688c787') }}</button
          ><button
            class="primary-button"
            type="button"
            @click="
              publisherEditId ? applyPublisherEdit() : applyPublisherDefaults();
              publisherDrawerOpen = false;
            "
          >
            {{ publisherEditId ? ut('k_60b4ae9082a3') : ut('k_22d1d9f8a763', [publisherRowSelection.length]) }}
          </button>
        </div>
      </aside>
    </div>
    <section
      v-if="activeTab === 'publish'"
      class="publisher-batch-workspace panel-card"
    >
      <div class="publisher-batch-toolbar">
        <div class="publisher-batch-title">
          <Package class="h-5 w-5" />
          <div>
            <h2>{{ ut('k_c38df1db628a') }}</h2>
            <p>{{ ut('k_41ba470e863a') }}</p>
          </div>
        </div>
        <div class="publisher-batch-actions">
          <button
            class="toolbar-button"
            type="button"
            @click="pickPublisherVideos"
          >
            <FolderOpen class="h-4 w-4" />{{ ut('k_8023911a02fe') }}</button
          ><button
            class="toolbar-button"
            type="button"
            :disabled="!publisherTasks.length"
            @click="toggleAllPublisherRows"
          >
            {{
              publisherRowSelection.length === publisherTasks.length
                ? ut('k_78fe5b036cd3')
                : ut('k_3e44b2a93338')
            }}</button
          ><button
            class="primary-button"
            type="button"
            :disabled="publisherBusy || !publisherTasks.length"
            @click="publishSelectedRows"
          >
            <Send class="h-4 w-4" />{{ ut('k_e800ddf060cc') }}
          </button>
        </div>
      </div>
      <div class="publisher-batch-body">
        <aside class="publisher-batch-editor">
          <div class="publisher-editor-head">
            <strong>{{ ut('k_c38df1db628a') }}</strong
            ><span
              >{{ ut('k_983437e8a457', [publisherRowSelection.length || publisherTasks.length]) }}</span
            >
          </div>
          <label class="publisher-editor-field"
            ><span>{{ ut('k_f6afab4f2d29') }}</span
            ><button
              class="publisher-select-button"
              type="button"
              @click="openPublisherSelector('account')"
            >
              <span>{{
                publisherConnectionItem?.name || ut('k_ce29109df7e2')
              }}</span
              ><ChevronDown class="h-4 w-4" /></button
          ></label>
          <label class="publisher-editor-field"
            ><span>{{ ut('k_7a8f04083f6c') }}</span
            ><button
              class="publisher-select-button"
              type="button"
              :disabled="!publisherConnection"
              @click="openPublisherSelector('product')"
            >
              <span>{{ publisherProductItem?.title || ut('k_7e156c05ae32') }}</span
              ><ChevronDown class="h-4 w-4" /></button
          ></label>
          <label class="publisher-editor-field"
            ><span>{{ ut('k_d415beaceafd') }}</span
            ><input
              v-model="publisherTitle"
              maxlength="150"
              :placeholder="ut('k_a57dd725e289')"
          /></label>
          <label class="publisher-editor-field"
            ><span>{{ ut('k_5c7426786f71') }}</span
            ><textarea
              v-model="publisherDescription"
              maxlength="500"
              rows="5"
              :placeholder="ut('k_0eb5a9ba6886')"
            ></textarea
            ><small>{{ publisherDescription.length }}/500</small></label
          >
          <div class="publisher-editor-tags">
            <button
              v-for="tag in publisherTags"
              :key="tag"
              type="button"
              @click="insertPublisherTag(tag)"
            >
              {{ tag }}</button
            ><button type="button" class="tag-add" @click="addPublisherTag">
              {{ ut('k_b2ab6b3f2a1d') }}
            </button>
          </div>
          <div class="publisher-editor-publish-time">
            <span>{{ ut('k_b410c24122e9') }}</span
            ><label
              ><input
                type="radio"
                name="batch-publish-time"
                :checked="!publisherSchedule"
                @change="publisherSchedule = ''"
              />{{ ut('k_1cf589ba0354') }}</label
            ><label
              ><input
                type="radio"
                name="batch-publish-time"
                :checked="Boolean(publisherSchedule)"
                @change="
                  publisherSchedule = new Date(Date.now() + 3600000)
                    .toISOString()
                    .slice(0, 16)
                "
              />{{ ut('k_a01b57505edd') }}</label
            ><input
              v-if="publisherSchedule"
              v-model="publisherSchedule"
              type="datetime-local"
            />
          </div>
          <button
            class="primary-button publisher-apply-button"
            type="button"
            :disabled="!publisherTasks.length"
            @click="applyPublisherDefaults"
          >
            {{ ut('k_4c623046dbfe', [publisherRowSelection.length || publisherTasks.length]) }}
          </button>
          <button
            class="ghost-button publisher-reset-button"
            type="button"
            @click="savePublisherDraft"
          >
            {{ ut('k_7320d8885687') }}
          </button>
        </aside>
        <div class="publisher-batch-table-wrap">
          <div class="publisher-batch-head">
            <span>{{ ut('k_70b208202ce5') }}</span><span>{{ ut('k_fa4e33b69853') }}</span><span>{{ ut('k_43875d7e9084') }}</span
            ><span>{{ ut('k_004922066efd') }}</span><span>{{ ut('k_d415beaceafd') }}</span><span>{{ ut('k_349ece99f62a') }}</span
            ><span>{{ ut('k_b410c24122e9') }}</span><span>{{ ut('k_79c890042e06') }}</span><span>{{ ut('k_f3ea6d345e2a') }}</span>
          </div>
          <div v-if="filteredPublisherTasks.length" class="publisher-batch-list">
            <div
              v-for="(item, index) in filteredPublisherTasks"
              :key="item.id"
              class="publisher-batch-row"
            >
              <label class="publisher-batch-check"
                ><input
                  type="checkbox"
                  :checked="publisherRowSelection.includes(item.id)"
                  @change="togglePublisherRow(item.id)"
                /><b>{{ index + 1 }}</b></label
              >
              <div class="publisher-batch-video">
                <span class="publisher-batch-thumb"
                  ><img
                    v-if="publisherPosterSrc(item)"
                    :src="publisherPosterSrc(item)"
                    alt="video poster"
                    loading="lazy"
                  /><span v-else class="publisher-poster-placeholder"><Play class="h-4 w-4" /></span></span
                ><span>{{ fileName(item.sourceVideoPath) }}</span>
              </div>
              <select
                v-model="item.connectionUid"
                class="publisher-batch-select"
                @change="savePublisherRow(item)"
              >
                <option value="">{{ ut('k_107c18a5bb99') }}</option>
                <option
                  v-for="account in publisherConnections"
                  :key="account.uid"
                  :value="account.uid"
                >
                  {{ account.name || account.uid }}
                </option></select
              ><select
                v-model="item.productId"
                class="publisher-batch-select"
                @change="savePublisherRow(item)"
              >
                <option value="">{{ ut('k_f4d8d03ce5b4') }}</option>
                <option
                  v-for="product in publisherProducts"
                  :key="product.id"
                  :value="product.id"
                >
                  {{ product.title || product.name }}
                </option></select
              ><input
                v-model="item.productTitle"
                class="publisher-batch-input"
                :placeholder="ut('k_d415beaceafd')"
                @blur="savePublisherRow(item)"
              /><input
                v-model="item.videoTitle"
                class="publisher-batch-input"
                :placeholder="ut('k_349ece99f62a')"
                @blur="savePublisherRow(item)"
              />
              <div class="publisher-batch-schedule">
                <label
                  ><input
                    type="radio"
                    :name="`publish-now-${item.id}`"
                    :checked="!item.scheduleAt"
                    @change="
                      item.scheduleAt = '';
                      savePublisherRow(item);
                    "
                  />{{ ut('k_c574e787c08b') }}</label
                ><label
                  ><input
                    type="radio"
                    :name="`publish-at-${item.id}`"
                    :checked="Boolean(item.scheduleAt)"
                    @click="setPublisherRowSchedule(item)"
                  />{{ ut('k_4c02a6f379ad') }}</label
                ><input
                  v-if="item.scheduleAt"
                  v-model="item.scheduleAt"
                  type="datetime-local"
                  @change="savePublisherRow(item)"
                />
              </div>
              <span
                class="publisher-batch-state"
                :class="`state-${item.state}`"
                >{{ item.state || "draft" }}</span
              >
              <div class="publisher-batch-actions-cell">
                <button
                  class="ghost-button small"
                  type="button"
                  :title="ut('k_d580cc2c64dc')"
                  @click="applyPublisherDefaults([item.id])"
                >
                  <CheckCircle2 class="h-4 w-4" /></button
                ><button
                  class="ghost-button small danger"
                  type="button"
                  :title="ut('k_e2e82ef6f984')"
                  @click="removePublisherRow(item.id)"
                >
                  <Trash2 class="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
          <div v-else class="publisher-batch-empty">
            <Package class="h-7 w-7" /><strong>{{ ut('k_913bb1d3098f') }}</strong
            ><span>{{ ut('k_82b6aa65f7bc') }}</span
            ><button
              class="primary-button"
              type="button"
              @click="pickPublisherVideos"
            >
              {{ ut('k_94ef1f7843af') }}
            </button>
          </div>
        </div>
      </div>
    </section>
    <section v-if="activeTab === 'publish'" class="publish-layout">
      <div class="publish-left panel-card publisher-config-card">
        <div class="publish-section-head">
          <div class="publish-section-icon"><KeyRound class="h-5 w-5" /></div>
          <div>
            <h2>{{ ut('k_03b78d7463e1') }}</h2>
            <p>{{ ut('k_e9f5aacdc4b8') }}</p>
          </div>
          <button class="publish-link" type="button" @click="openPublisherHelp">
            {{ ut('k_2c0338dbcfd4') }}
          </button>
        </div>
        <div class="publish-key-row">
          <input
            v-model="publisherKey"
            type="password"
            autocomplete="new-password"
            :placeholder="ut('k_d4bee76afae5')"
          /><button
            class="publish-save"
            type="button"
            @click="savePublisherKey"
          >
            {{ ut('k_170704fb066a') }}</button
          ><button
            v-if="publisherConfigured"
            class="publish-clear"
            type="button"
            @click="clearPublisherKey"
          >
            {{ ut('k_7b15e5e8e7bd') }}</button
          ><button class="publish-test" type="button" @click="testPublisherKey">
            {{ ut('k_0b5d7ed54bee') }}
          </button>
        </div>
        <div class="publish-divider"></div>
        <div class="publish-section-head">
          <div class="publish-section-icon"><UserRound class="h-5 w-5" /></div>
          <div>
            <h2>{{ ut('k_df40a5074cee') }}</h2>
            <p>{{ ut('k_5a1508ce26cf') }}</p>
          </div>
        </div>
        <div class="publish-form-grid">
          <label
            ><span>{{ ut('k_f6afab4f2d29') }} <em>*</em></span
            ><button
              class="publisher-select-button"
              type="button"
              @click="openPublisherSelector('account')"
            >
              <span>{{
                publisherConnectionItem?.name || ut('k_7ee9ceeb3b28')
              }}</span
              ><ChevronDown class="h-4 w-4" /></button></label
          ><label
            ><span>{{ ut('k_7a8f04083f6c') }}</span
            ><button
              class="publisher-select-button"
              type="button"
              :disabled="!publisherConnection"
              @click="openPublisherSelector('product')"
            >
              <span>{{
                publisherProductItem?.title || ut('k_5a13976e4871')
              }}</span
              ><ChevronDown class="h-4 w-4" /></button
          ></label>
        </div>
        <div class="publish-divider"></div>
        <div class="publish-section-head">
          <div class="publish-section-icon"><FileImage class="h-5 w-5" /></div>
          <div>
            <h2>{{ ut('k_2be1fa57c981') }}</h2>
            <p>{{ ut('k_474ce051d647') }}</p>
          </div>
        </div>
        <label class="publish-field"
          ><span>{{ ut('k_349ece99f62a') }} <em>*</em></span
          ><input
            v-model="publisherTitle"
            maxlength="150"
            :placeholder="ut('k_047649f72da2')"
          /><small>{{ publisherTitle.length }}/150</small></label
        ><label class="publish-field"
          ><span>{{ ut('k_5c7426786f71') }}</span
          ><textarea
            v-model="publisherDescription"
            maxlength="500"
            rows="3"
            :placeholder="ut('k_64eb99674477')"
          ></textarea
          ><small>{{ publisherDescription.length }}/500</small></label
        >
        <div class="publish-tags">
          <button
            v-for="tag in publisherTags"
            :key="tag"
            type="button"
            @click="insertPublisherTag(tag)"
          >
            {{ tag }}</button
          ><template v-if="publisherTagInputOpen"
            ><input
              v-model="publisherTagDraft"
              class="publish-tag-input"
              :placeholder="ut('k_dce6378f6056')"
              @keyup.enter="confirmPublisherTag"
              @keyup.esc="cancelPublisherTag"
            /><button
              type="button"
              class="publish-tag-confirm"
              @click="confirmPublisherTag"
            >
              {{ ut('k_f526c89937e1') }}</button
            ><button
              type="button"
              class="publish-tag-cancel"
              @click="cancelPublisherTag"
            >
              {{ ut('k_4d0b4688c787') }}
            </button></template
          ><button v-else type="button" @click="addPublisherTag">
            {{ ut('k_b2ab6b3f2a1d') }}
          </button>
        </div>
        <label class="publish-field publish-date"
          ><span>{{ ut('k_f01b007966a8') }} <em>*</em></span
          ><input v-model="publisherSchedule" type="datetime-local" /><small
            >{{ ut('k_fb91253f47f1') }}</small
          ></label
        >
        <div class="publish-actions">
          <button
            class="publish-draft"
            type="button"
            @click="savePublisherDraft"
          >
            {{ ut('k_4cd30ef91e0b') }}</button
          ><button
            class="publish-pick"
            type="button"
            @click="pickPublisherVideos"
          >
            <FolderOpen class="h-4 w-4" />{{ ut('k_86f5f66748ab') }}</button
          ><button
            class="publish-next"
            type="button"
            :disabled="publisherBusy"
            @click="nextPublisherStep"
          >
            {{ ut('k_ea0ef2ae7245') }} <ChevronRight class="h-4 w-4" />
          </button>
        </div>
      </div>
      <div class="publish-right">
        <div class="publish-preview panel-card">
          <div class="publish-card-title">
            <div>
              <h2>{{ ut('k_54b1db3fe3d3') }}</h2>
              <p>{{ ut('k_310c7746fb62') }}</p>
            </div>
            <span class="publish-live-dot">●</span>
          </div>
          <div class="publish-preview-body">
            <div class="publish-phone">
              <video
                v-if="publisherPreviewTask?.sourceVideoPath"
                :src="previewSrc(publisherPreviewTask.sourceVideoPath)"
                muted
                controls
              ></video>
              <div v-else>
                <Play class="h-5 w-5" /><span>{{ ut('k_c3b62835b035') }}</span>
              </div>
            </div>
            <div class="publish-info-card">
              <div class="publish-info-head">
                <h3>{{ ut('k_2be1fa57c981') }}</h3>
                <button type="button">{{ ut('k_a7f814c0a40d') }}</button>
              </div>
              <div class="publish-info-row">
                <span>{{ ut('k_748d7dc7e321') }}</span
                ><strong>{{ publisherTitle || ut('k_ad0685a0e9a2') }}</strong>
              </div>
              <div class="publish-info-row">
                <span>{{ ut('k_412f54dc38e6') }}</span
                ><strong>{{
                  publisherDescription ||
                  ut('k_cd7b2b185808')
                }}</strong>
              </div>
              <div class="publish-info-row">
                <span>{{ ut('k_b410c24122e9') }}</span
                ><strong>{{ publisherSchedule || "2026-09-04 12:00" }}</strong>
              </div>
              <div class="publish-info-row">
                <span>{{ ut('k_08fa58bfd9fb') }}</span
                ><strong
                  >♪
                  {{ publisherConnectionItem?.name || "@your_brand" }}</strong
                >
              </div>
              <div class="publish-info-row">
                <span>{{ ut('k_7a8f04083f6c') }}</span
                ><strong
                  >{{ publisherProductItem?.title || ut('k_1ac5604d7696') }}<br />◉
                  199,000</strong
                >
              </div>
            </div>
          </div>
        </div>
        <div class="publish-queue panel-card">
          <div class="publish-card-title">
            <div>
              <h2>{{ ut('k_3794c4b535b1') }}</h2>
              <p>{{ ut('k_50b9066fdb30') }}</p>
            </div>
            <strong class="publish-count"
              >{{ publisherTasks.length || 5 }} <small>{{ ut('k_64728a772742') }}</small></strong
            >
          </div>
          <div v-if="publisherTasks.length" class="publisher-queue-list">
            <div
              v-for="item in publisherTasks"
              :key="item.id"
              class="publisher-row"
              :data-task-id="item.id"
            >
              <div class="publisher-row-icon"><Play class="h-4 w-4" /></div>
              <div class="publisher-row-main">
                <strong>{{ fileName(item.sourceVideoPath) }}</strong
                ><span>00:18 · 12.4 MB</span>
              </div>
              <span
                class="publisher-row-state"
                :class="`state-${item.state}`"
                >{{ item.state }}</span
              >
            </div>
          </div>
          <div v-else class="publish-demo-queue">
            <div
              v-for="(state, index) in [
                ut('k_6818eb17cddf'),
                ut('k_bd3488d0a929'),
                ut('k_fcb979ef0b91'),
                ut('k_bd3488d0a929'),
                ut('k_0f436818c0b4'),
              ]"
              :key="state + index"
              class="publish-demo-row"
            >
              <div class="publish-thumb"></div>
              <div>
                <strong>result.mp4</strong><small>00:18 · 12.4 MB</small>
              </div>
              <span :class="`demo-${index}`">{{ state }}</span
              ><i v-if="index === 0"></i
              ><button v-if="index === 0" type="button">{{ ut('k_4d0b4688c787') }}</button><b>⋮</b>
            </div>
          </div>
        </div>
      </div>
    </section>
    <PublisherMusicLibraryDialog
      :open="publisherMusicLibraryOpen"
      :connections="publisherConnections"
      v-model:connection="publisherConnection"
      :favorites="publisherFavoriteMusic"
      :target-count="publisherMusicTargetCount"
      :randomizing="publisherMusicRandomizing"
      @update:favorites="setPublisherFavoriteMusic"
      @apply="applyMusicToPublisherTargets"
      @random="applyRandomFavoriteMusic()"
      @close="closePublisherMusicLibrary"
    />
    <div
      v-if="publisherSelector"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="publisherSelector = ''"
    >
      <section class="vg-dialog vg-dialog--wide pub-selector-dialog" role="dialog" aria-modal="true" aria-labelledby="publisher-selector-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon">
              <UserRound v-if="publisherSelector === 'account'" /><Package v-else-if="publisherSelector === 'product'" /><Music2 v-else />
            </span>
            <div>
              <h2 id="publisher-selector-title">{{
                publisherSelector === "account"
                  ? ut('k_5cc836f3519d')
                  : publisherSelector === "product"
                    ? ut('k_0eaa366d4878')
                    : ut('k_757ca02c0f5a')
              }}</h2>
              <p>
                {{
                  publisherSelector === "music"
                    ? ut('k_87cd48d7621f')
                    : ut('k_ff457f29eb45')
                }}
              </p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="publisherSelector = ''"><X :size="20" /></button>
        </header>
        <div class="pub-selector-toolbar">
        <div class="publisher-selector-search vg-search">
          <Search :size="14" /><input class="vg-input"
            v-model="publisherSelectorQuery"
            :placeholder="
              publisherSelector === 'music'
                ? ut('k_459259b7590e')
                : publisherSelector === 'account'
                  ? ut('k_fcb72cc6a760')
                  : isGeelarkAccount(publisherConnection)
                  ? ut('k_3f0366e8e4e3')
                  : ut('k_069299eacf0f')
            "
            @input="publisherSelector === 'product' && searchPublisherProducts()"
            @keydown.enter="
              publisherSelector === 'music'
                ? searchPublisherMusic()
                : publisherSelector === 'product' && loadPublisherProducts({ reset: true })
            "
          />
          <button
            v-if="publisherSelector === 'music'"
            class="vg-btn vg-btn--sm"
            type="button"
            @click="searchPublisherMusic"
          >
            {{ ut('k_f04090805c6e') }}
          </button>
        </div>
        </div>
        <div class="vg-dialog__body pub-selector-body">
        <div
          v-if="publisherSelector === 'account'"
          class="publisher-option-grid"
        >
          <button
            v-for="item in publisherFilteredConnections"
            :key="item.uid"
            class="publisher-option-card"
            type="button"
            @click="choosePublisherConnection(item.uid)"
          >
            <span class="publisher-option-icon"
              ><UserRound class="h-5 w-5" /></span
            ><span
              ><strong>{{ item.name || item.uid }}</strong
              ><small>{{ item.timezone || ut('k_4890a1d0cf34') }}</small></span
            ><CheckCircle2
              v-if="publisherConnection === item.uid"
              class="publisher-option-check h-4 w-4"
            />
          </button>
          <div v-if="!publisherFilteredConnections.length" class="publisher-picker-empty">
            {{ ut('k_1afc3cf8af8a') }}
          </div>
        </div>
        <div
          v-else-if="publisherSelector === 'product'"
          class="publisher-option-grid"
        >
          <button
            v-for="item in publisherFilteredProducts"
            :key="item.id"
            class="publisher-option-card"
            type="button"
            @click="choosePublisherProduct(item.id)"
          >
            <span class="publisher-option-icon"
              ><img
                v-if="item.coverImagePath || item.imageUrl || item.image || item.cover_url || item.image_url"
                :src="previewSrc(item.coverImagePath || item.imageUrl || item.image || item.cover_url || item.image_url)"
                alt="product" /><Package v-else class="h-5 w-5" /></span
            ><span
              ><strong>{{ item.title || item.name }}</strong
              ><small
                ><template v-if="publisherProductCodes[String(item.id)]?.codes?.length || codeFromTitle(item.title || item.name)"
                  >{{ ut('k_6c1ed1d9ecb3', [publisherProductCodes[String(item.id)]?.codes?.join(" / ") || codeFromTitle(item.title || item.name)]) }} </template
                >{{ item.id }}</small
              ></span
            ><CheckCircle2
              v-if="publisherProduct === item.id"
              class="publisher-option-check h-4 w-4"
            />
          </button>
          <div v-if="!publisherFilteredProducts.length" class="publisher-picker-empty">
            {{ publisherProductsLoading ? ut('k_a1944660be42') : ut('k_c61a28266d94') }}
          </div>
        </div>
        <div v-else class="publisher-option-grid">
          <button
            class="publisher-option-card"
            type="button"
            @click="choosePublisherMusic(null)"
          >
            <span class="publisher-option-icon"><Music2 class="h-5 w-5" /></span
            ><span
              ><strong>{{ ut('k_1d7df020475d') }}</strong
              ><small>{{ ut('k_3768f434c4ea') }}</small></span
            ><CheckCircle2
              v-if="!publisherSelectedMusic"
              class="publisher-option-check h-4 w-4"
            />
          </button>
          <div
            v-for="item in publisherMusicItems"
            :key="item.id"
            class="publisher-music-option"
          >
            <button
              class="publisher-music-option-main"
              type="button"
              @click="choosePublisherMusic(item)"
            >
                  <img v-if="hasPublisherMusicCover(item)" :data-music-id="item.id" :src="item.cover_url" alt="music" @error="hideBrokenPublisherMusicCover" />
              <span v-else class="publisher-option-icon">
                <Music2 class="h-5 w-5" />
              </span>
              <span>
                <strong>{{ item.title }}</strong>
                <small>
                  {{ item.author || ut('k_9c5bde2a9e6b') }}
                  <b v-if="isPublisherMusicFavorite(item)">{{ ut('k_2d2cdabf29b8') }}</b>
                </small>
              </span>
              <CheckCircle2
                v-if="publisherSelectedMusic?.id === item.id"
                class="publisher-option-check h-4 w-4"
              />
            </button>
            <button
              class="publisher-music-icon-button"
              type="button"
              :title="publisherMusicPlayingId === String(item.id) ? ut('k_130448bce675') : ut('k_21925350deba')"
              @click="togglePublisherMusicPlayback(item)"
            >
              <Pause
                v-if="publisherMusicPlayingId === String(item.id)"
                class="h-4 w-4"
              />
              <Play v-else class="h-4 w-4" />
            </button>
          </div>
        </div>
        <div
          v-if="publisherSelector === 'music' && !publisherMusicItems.length"
          class="publisher-picker-empty"
        >
          {{ ut('k_3142ffff3505') }}
        </div>
        </div>
        <footer class="vg-dialog__foot">
          <div v-if="publisherSelector === 'product' && (publisherProducts.length || publisherProductsTotal)" class="pub-selector-pager">
            <span>
              <template v-if="publisherProductsTotal !== undefined">{{ ut('k_4cc145ccf4ad', [publisherProductsTotal]) }}</template>
              <template v-else>{{ ut('k_df65839355da', [publisherProducts.length]) }}</template>
            </span>
            <div class="vg-pager__group">
              <button class="vg-pg" type="button" :aria-label="ut('k_b41561d80765')" :disabled="publisherProductsLoading || publisherProductsPage <= 1" @click="changePublisherProductsPage(publisherProductsPage - 1)"><ChevronLeft :size="14" /></button>
              <span class="pub-picker-page">{{ publisherProductsPage }}<template v-if="publisherProductsPageCount"> / {{ publisherProductsPageCount }}</template></span>
              <button class="vg-pg" type="button" :aria-label="ut('k_67a246a344ae')" :disabled="publisherProductsLoading || !publisherProductsNextPageToken" @click="changePublisherProductsPage(publisherProductsPage + 1)"><ChevronRight :size="14" /></button>
            </div>
          </div>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" @click="publisherSelector = ''">{{ ut('k_6c14bd7f6f9e') }}</button>
          </div>
        </footer>
      </section>
    </div>
    <div
      v-if="publisherPickerOpen"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="publisherPickerOpen = false"
    >
      <section class="vg-dialog vg-dialog--wide pub-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="publisher-picker-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><FolderOpen /></span>
            <div>
              <h2 id="publisher-picker-title">{{ ut('k_c3f59e7efdf6') }}</h2>
              <p>{{ ut('k_3df5812e88a3') }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="publisherPickerOpen = false"><X :size="20" /></button>
        </header>
        <div class="pub-picker-toolbar">
          <div class="vg-seg vg-seg--sm" role="tablist" :aria-label="ut('k_9de085073a27')">
            <button
              v-for="tab in publisherPickerSourceTabs"
              :key="tab.key"
              type="button"
              role="tab"
              class="vg-seg__btn"
              :class="{ 'is-active': publisherPickerSource === tab.key }"
              :aria-selected="publisherPickerSource === tab.key"
              @click="choosePublisherPickerSource(tab.key)"
            >
              {{ tab.label }}<span class="vg-count">{{ tab.count }}</span>
            </button>
          </div>
          <div class="pub-picker-product">
            <span>{{ ut('k_004922066efd') }}</span>
            <UiModelSelect
              :model-value="publisherPickerProduct"
              :items="publisherPickerProductOptions"
              searchable
              :search-placeholder="ut('k_1bf725dfd7f4')"
              @update:model-value="(id: string) => { choosePublisherVideoProduct(id); publisherPickerPage = 1; }"
            />
          </div>
        </div>
        <div class="vg-dialog__body pub-picker-body">
          <div v-if="publisherPagedSourceItems.length" class="pub-picker-list" role="listbox" aria-multiselectable="true">
            <div class="pub-picker-list__head">
              <label class="pub-picker-check">
                <input type="checkbox" :checked="publisherPickerPageAllSelected" @change="togglePublisherPickerPage" />
                <span>{{ ut('k_b82f2ebbd900') }}</span>
              </label>
              <span>{{ ut('k_fa4e33b69853') }}</span>
              <span class="pub-picker-list__time">{{ ut('k_84e3802f60a7') }}</span>
            </div>
            <button
              v-for="item in publisherPagedSourceItems"
              :key="item.key"
              class="pub-picker-row"
              :class="{ 'is-selected': publisherPickerSelected.includes(item.key) }"
              type="button"
              role="option"
              :aria-selected="publisherPickerSelected.includes(item.key)"
              @click="togglePublisherPickerShot(item.key)"
            >
              <span class="pub-picker-check">
                <input type="checkbox" tabindex="-1" :checked="publisherPickerSelected.includes(item.key)" @click.stop="togglePublisherPickerShot(item.key)" />
              </span>
              <span class="pub-picker-row__thumb">
                <img v-if="item.posterPath" :src="previewSrc(item.posterPath)" alt="" loading="lazy" />
                <Film v-else :size="16" />
              </span>
              <span class="pub-picker-row__text">
                <strong>{{ item.title || ut('k_7673061b64e6') }}</strong>
                <small :title="item.filePath">{{ fileName(item.filePath) }}</small>
              </span>
              <span class="pub-picker-list__time">{{ formatTime(item.createdAt) }}</span>
            </button>
          </div>
          <div v-else class="vg-empty pub-picker-empty">
            <span class="vg-empty__icon">
              <LoaderCircle v-if="publisherPickerLoading" :size="24" class="animate-spin" />
              <Film v-else :size="24" />
            </span>
            <h3>{{ publisherPickerLoading ? ut('k_83db571e00fe') : ut('k_2eac072cb62f') }}</h3>
            <p v-if="!publisherPickerLoading">{{ ut('k_babb99f846f0') }}</p>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="pub-picker-foot-info">
            <span>{{ ut('k_b46615a1f4f5', [publisherFilteredSourceItems.length]) }}<template v-if="publisherPickerSelected.length"> {{ ut('k_74c0d370a229') }} <b>{{ publisherPickerSelected.length }}</b> {{ ut('k_f7b2a6ee68ec') }}</template></span>
            <div v-if="publisherPickerPageCount > 1" class="vg-pager__group">
              <button class="vg-pg" type="button" :aria-label="ut('k_b41561d80765')" :disabled="publisherPickerPage <= 1" @click="publisherPickerPage--"><ChevronLeft :size="14" /></button>
              <span class="pub-picker-page">{{ publisherPickerPage }} / {{ publisherPickerPageCount }}</span>
              <button class="vg-pg" type="button" :aria-label="ut('k_67a246a344ae')" :disabled="publisherPickerPage >= publisherPickerPageCount" @click="publisherPickerPage++"><ChevronRight :size="14" /></button>
            </div>
          </div>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" @click="publisherPickerOpen = false">{{ ut('k_4d0b4688c787') }}</button>
            <button class="vg-btn vg-btn--primary" type="button" :disabled="!publisherPickerSelected.length" @click="confirmPublisherPicker">
              <Send :size="16" />{{ ut('k_7b4482514398', [publisherPickerSelected.length ? `（${publisherPickerSelected.length}）` : ""]) }}
            </button>
          </div>
        </footer>
      </section>
    </div>
    <section v-if="activeTab === 'reference'" class="vg-scope ts-create">
      <div class="ts-main">
        <StyleReferenceCard v-model="styleReference" :uses-last-frame="generationMode === 'image_to_video'" />

        <!-- reference images -->
        <article v-if="!styleReference" class="ts-card ts-block">
          <header class="ts-block__head">
            <div class="ts-block__title">
              <h2>{{ tr("autoUi.k_2132324c5c89") }}<em v-if="referenceImagePaths.length">{{ referenceImagePaths.length }}</em></h2>
              <p>{{ tr("autoUi.k_4b7af20133a5") }}</p>
            </div>
            <div class="ts-block__tools">
              <button class="vg-btn vg-btn--sm" type="button" data-testid="tiktok-pick-reference" @click="pickReferenceImages"><ImagePlus :size="14" />{{ tr("autoUi.k_f961c4d8b29f") }}</button>
              <button class="vg-btn vg-btn--sm" type="button" @click="pickReferenceImagesFromAssetLibrary"><FolderOpen :size="14" />{{ ut('k_90b43791ce13') }}</button>
              <button class="vg-btn vg-btn--sm" type="button" @click="openMaterialPicker"><LayoutGrid :size="14" />{{ tr("autoUi.k_f94d4eba3cbe") }}<em class="ts-btn-count">{{ materials.length }}</em></button>
            </div>
          </header>

          <div v-if="referenceImagePaths.length" class="ts-refs">
            <figure v-for="path in referenceImagePaths" :key="path" class="ts-ref" :title="path">
              <img :src="previewSrc(path)" alt="reference" />
              <figcaption>{{ fileName(path) }}</figcaption>
              <button type="button" class="ts-ref__remove" :title="tr('autoUi.k_3755f56f2f83')" @click="referenceImagePaths = referenceImagePaths.filter((item) => item !== path)"><X :size="12" /></button>
            </figure>
            <button type="button" class="ts-ref ts-ref--add" @click="pickReferenceImages">
              <span><Plus :size="20" /></span>
              <small>{{ tr("autoUi.k_f961c4d8b29f") }}</small>
            </button>
          </div>
          <button v-else class="ts-dropzone" type="button" @click="pickReferenceImages">
            <span class="ts-dropzone__icon"><ImagePlus :size="22" /></span>
            <span class="ts-dropzone__copy">
              <strong>{{ tr("autoUi.k_f961c4d8b29f") }}</strong>
              <small>{{ ut('k_cc4acd86928c', [tr("autoUi.k_4b7af20133a5")]) }}</small>
            </span>
          </button>
          <footer v-if="referenceImagePaths.length" class="ts-block__foot">
            <span>{{ referenceImagePaths.length }} {{ tr("autoUi.k_279cc8e03fe0") }}</span>
            <button type="button" class="ts-link" @click="referenceImagePaths = []"><Trash2 :size="12" />{{ ut('k_84fcd70d4280') }}</button>
          </footer>
        </article>

        <!-- generation settings -->
        <article class="ts-card ts-block">
          <header class="ts-block__head">
            <div class="ts-block__title"><h2>{{ ut('k_2baf02a01ee8') }}</h2><p>{{ tr("autoUi.k_e6f568ddd540") }}</p></div>
          </header>
          <div class="ts-form">
            <div class="ts-form__row">
              <span class="ts-form__label">{{ tr("tiktokCreative.generationMode.label") }}</span>
              <div class="ts-form__control">
                <div class="ts-seg" role="group" :aria-label="tr('tiktokCreative.generationMode.label')">
                  <button type="button" :class="{ 'is-on': generationMode === 'reference_to_video' }" @click="generationMode = 'reference_to_video'">{{ tr("tiktokCreative.generationMode.referenceToVideo") }}</button>
                  <button type="button" :class="{ 'is-on': generationMode === 'image_to_video' }" @click="generationMode = 'image_to_video'">{{ tr("tiktokCreative.generationMode.imageToVideo") }}</button>
                </div>
              </div>
            </div>
            <div v-if="generationMode === 'image_to_video' && !styleReference" class="ts-form__row">
              <span class="ts-form__label">{{ tr("tiktokCreative.generationMode.zoomPercentLabel") }}</span>
              <div class="ts-form__control">
                <div class="ts-seg" role="group" :aria-label="tr('tiktokCreative.generationMode.zoomPercentLabel')">
                  <button v-for="option in zoomPercentOptions" :key="option" type="button" :class="{ 'is-on': zoomPercent === option }" @click="zoomPercent = option">{{ option }}%</button>
                </div>
                <small class="ts-form__hint">{{ tr("tiktokCreative.generationMode.imageToVideoHint", { p0: zoomPercent }) }}</small>
              </div>
            </div>
            <div class="ts-form__row">
              <span class="ts-form__label">{{ tr("autoUi.k_004922066efd") }}</span>
              <div v-if="styleReference" class="ts-form__control">
                <button class="ts-product" type="button" @click="styleProductPickerOpen = true">
                  <span class="ts-product__thumb"><Package :size="16" /></span>
                  <span class="ts-product__name" :class="{ 'is-empty': !styleProductIds.length }">{{ styleProductIds.length ? ut('k_eac420b43dbc', [styleProductIds.length]) : ut('k_9d148e2ce0e3') }}</span>
                  <ChevronDown :size="15" />
                </button>
                <small class="ts-form__hint">{{ ut('k_fa29ffbe12b3') }}</small>
              </div>
              <div v-else class="ts-form__control">
                <button class="ts-product" type="button" @click="productPickerOpen = true">
                  <span class="ts-product__thumb">
                    <img v-if="selectedProduct?.coverImagePath" :src="previewSrc(selectedProduct.coverImagePath)" alt="product" />
                    <Package v-else :size="16" />
                  </span>
                  <span class="ts-product__name" :class="{ 'is-empty': !selectedProduct }">{{ selectedProduct?.name || tr("autoUi.k_f4d8d03ce5b4") }}</span>
                  <ChevronDown :size="15" />
                </button>
              </div>
            </div>
          </div>
        </article>

        <!-- sticky action bar -->
        <div class="ts-actionbar">
          <div class="ts-actionbar__summary">
            <template v-if="styleReference">
              <span class="is-ok"><Check :size="13" />{{ ut('k_f3ec0310a29e') }}</span>
              <span :class="{ 'is-ok': styleProductIds.length }"><Check v-if="styleProductIds.length" :size="13" /><i v-else />{{ ut('k_9fccd6defd22', [styleProductIds.length]) }}</span>
            </template>
            <template v-else>
            <span :class="{ 'is-ok': referenceImagePaths.length }"><Check v-if="referenceImagePaths.length" :size="13" /><i v-else />{{ tr("autoUi.k_2132324c5c89") }} {{ referenceImagePaths.length }}</span>
            <span :class="{ 'is-ok': selectedProductId }"><Check v-if="selectedProductId" :size="13" /><i v-else />{{ selectedProduct?.name || tr("autoUi.k_004922066efd") }}</span>
            </template>
            <small><ShieldCheck :size="13" />{{ tr("autoUi.k_b8ef551f9203") }}</small>
          </div>
          <button
            class="vg-btn vg-btn--primary vg-btn--lg ts-create-btn"
            type="button"
            data-testid="tiktok-create-reference"
            :disabled="creating || (styleReference ? !styleProductIds.length : !referenceImagePaths.length || !selectedProductId)"
            @click="createTasks"
          >
            <LoaderCircle v-if="creating" :size="16" class="vg-spin" /><Sparkles v-else :size="16" />
            {{ creating ? tr("autoUi.k_14b16d7121c1") : styleReference ? ut('k_c21e5e25db9a', [styleProductIds.length]) : tr("autoUi.k_dbb37b794ab3", { p0: referenceImagePaths.length }) }}
          </button>
        </div>
      </div>

      <aside class="ts-side">
        <section class="ts-card ts-block ts-block--compact">
          <header class="ts-block__head">
            <div class="ts-block__title">
              <h2>{{ tr("autoUi.k_d0117a565ea2") }}</h2>
              <p>{{ tr("autoUi.k_f25fdbd62c22") }}</p>
            </div>
            <button class="vg-btn vg-btn--sm" type="button" @click="accountDialogOpen = true"><KeyRound :size="13" />{{ tr("autoUi.k_9d4ca7f307e7") }}</button>
          </header>
          <div class="ts-stats">
            <div><strong>{{ enabledAccounts.length }}<small>/{{ accounts.length }}</small></strong><span>{{ tr("autoUi.k_9d4ca7f307e7") }}</span></div>
            <button type="button" @click="setActiveTab('library')"><strong :class="{ 'is-live': runningCount > 0 }">{{ runningCount }}</strong><span>{{ tr("autoUi.k_fcb979ef0b91") }}</span></button>
            <button type="button" @click="retrySettingsOpen = true"><strong>{{ creativeSettings.imageRetryLimit }}</strong><span>{{ tr("tiktokCreative.retry.guard") }}</span></button>
          </div>
          <details class="ts-rules">
            <summary>{{ tr("autoUi.k_491d668880f6") }}<ChevronDown :size="14" /></summary>
            <p class="ts-note">{{ tr("autoUi.k_606d9a364dc7") }}</p>
            <ul>
              <li><Check :size="13" />{{ tr("autoUi.k_8d16eb3cd4d4") }}</li>
              <li><Check :size="13" />{{ tr("autoUi.k_98daa93daba9") }}</li>
              <li><Check :size="13" />{{ tr("autoUi.k_d6908a205702") }}</li>
              <li><Check :size="13" />{{ tr("autoUi.k_9b8309e541c9") }}</li>
            </ul>
          </details>
        </section>

        <section class="ts-card ts-block ts-prompt">
          <header class="ts-block__head">
            <div class="ts-block__title">
              <h2>{{ tr("autoUi.k_e81f36aaa278") }}</h2>
              <p>{{ tr("autoUi.k_467d65d2340b") }}</p>
            </div>
          </header>
          <div class="ts-seg ts-seg--full" role="tablist">
            <button type="button" role="tab" :class="{ 'is-on': promptKind === 'image' }" :aria-selected="promptKind === 'image'" :disabled="promptVersionBusy" @click="switchPromptKind('image')">{{ tr("promptKind.image") }}</button>
            <button type="button" role="tab" :class="{ 'is-on': promptKind === 'video' }" :aria-selected="promptKind === 'video'" :disabled="promptVersionBusy" @click="switchPromptKind('video')">{{ tr("promptKind.video") }}</button>
          </div>
          <div class="ts-prompt__grid">
            <label class="vg-field">
              <span class="vg-field__label">{{ tr("autoUi.k_e3ba534bb0ab") }}</span>
              <select v-model="selectedPromptVersionId" class="vg-input vg-select" @change="setPromptVersion(selectedPromptVersionId)">
                <option v-for="version in promptVersions" :key="version.id" :value="version.id">V{{ version.version }} · {{ version.name }}{{ version.active ? tr("autoUi.k_b34ff6018a6b") : "" }}</option>
              </select>
            </label>
            <label class="vg-field">
              <span class="vg-field__label">{{ tr("autoUi.k_ebb9cdd84ccb") }}</span>
              <input v-model="promptEditorName" class="vg-input" type="text" />
            </label>
          </div>
          <label class="vg-field">
            <span class="vg-field__label">{{ tr("autoUi.k_b077056206b1") }}</span>
            <textarea v-model="promptEditorText" class="vg-textarea ts-prompt__text" rows="9" spellcheck="false" />
          </label>
          <div class="ts-prompt__actions">
            <button class="vg-btn vg-btn--sm vg-btn--ghost" type="button" :disabled="promptVersionBusy" @click="savePrompt('rollback')">{{ tr("autoUi.k_cb9de5c45477") }}</button>
            <span class="ts-prompt__spacer" />
            <button class="vg-btn vg-btn--sm" type="button" :disabled="promptVersionBusy" @click="savePrompt('copy')">{{ tr("autoUi.k_e13a96ddf104") }}</button>
            <button class="vg-btn vg-btn--sm" type="button" :disabled="promptVersionBusy" @click="savePrompt('activate')">{{ tr("autoUi.k_05bfda1ea7be") }}</button>
            <button class="vg-btn vg-btn--sm vg-btn--primary" type="button" :disabled="promptVersionBusy" @click="savePrompt('update')">{{ tr("autoUi.k_f89efe3911d8") }}</button>
          </div>
        </section>
      </aside>
    </section>

    <section v-if="activeTab === 'library'" class="vg-scope ts-library">
      <div class="ts-card ts-card--flush">
        <header class="ts-toolbar">
          <label class="ts-check ts-toolbar__all">
            <input type="checkbox" :checked="Boolean(filteredItems.length) && selectedShotIds.length === filteredItems.length" :disabled="!filteredItems.length" :aria-label="tr('autoUi.k_3fca9c80cc8a')" :title="tr('autoUi.k_3fca9c80cc8a')" @change="selectAllFiltered" />
          </label>
          <nav class="ts-filters" :aria-label="tr('autoUi.k_21eb39d9da89')">
            <button
              v-for="option in libraryFilterOptions"
              :key="option"
              type="button"
              class="ts-filter"
              :class="{ 'is-active': libraryFilter === option }"
              :aria-pressed="libraryFilter === option"
              @click="setLibraryFilter(option)"
            >{{ libraryFilterLabel(option) }}<em>{{ libraryFilterCounts[option] }}</em></button>
          </nav>
          <div class="ts-viewtoggle" role="group">
            <button type="button" :class="{ 'is-on': libraryViewMode === 'grid' }" :aria-label="tr('livePhoto.workspace.gridView')" :aria-pressed="libraryViewMode === 'grid'" @click="libraryViewMode = 'grid'"><Grid2x2 :size="14" /></button>
            <button type="button" :class="{ 'is-on': libraryViewMode === 'list' }" :aria-label="tr('livePhoto.workspace.listView')" :aria-pressed="libraryViewMode === 'list'" @click="libraryViewMode = 'list'"><List :size="14" /></button>
          </div>
        </header>
        <!-- 批量操作：选中后才出现 -->
        <div v-if="selectedShotIds.length" class="ts-actionsbar">
          <span>{{ tr('livePhoto.workspace.selected') }} <b class="vg-num">{{ selectedShotIds.length }}</b> / {{ filteredItems.length }}</span>
          <span class="ts-actionsbar__spacer" />
          <button class="vg-btn vg-btn--sm" type="button" @click="revertSelectedSubtitles"><Captions :size="13" />{{ tr("tiktokCreative.revertSubtitles") }}</button>
          <button class="vg-btn vg-btn--sm" type="button" :disabled="!subtitleEligibleItems.length" @click="openSubtitleDialog"><Captions :size="13" />{{ tr("autoUi.k_4d25c03db6e0") }}{{ subtitleEligibleItems.length }})</button>
          <button class="vg-btn vg-btn--sm vg-btn--danger" type="button" @click="openBatchDelete"><Trash2 :size="13" />{{ tr("autoUi.k_4edb066d4627") }}{{ selectedShotIds.length }})</button>
          <button class="vg-btn vg-btn--sm vg-btn--primary" type="button" @click="exportSelected"><Download :size="13" />{{ tr("autoUi.k_6bd41d31e000") }}{{ selectedShotIds.length }})</button>
        </div>

        <div v-if="!pagedItems.length" class="ts-empty">
          <span class="ts-empty__icon"><FileImage :size="26" /></span>
          <strong>{{ tr("autoUi.k_15652e6de74c") }}</strong>
          <p>{{ tr("autoUi.k_54226874b463") }}</p>
          <button class="vg-btn vg-btn--primary" type="button" @click="setActiveTab('reference')"><Sparkles :size="15" />{{ tr("autoUi.k_3a73e3f67a57") }}</button>
        </div>

        <div v-else-if="libraryViewMode === 'grid'" class="ts-grid">
          <article v-for="{ task, shot } in pagedItems" :key="shot.shotId" class="ts-item" :class="{ 'is-selected': selectedShotIds.includes(shot.shotId) }">
            <div class="ts-item__media">
              <button class="ts-item__preview" type="button" :disabled="shot.status !== 'completed' || !shot.resultVideoPath" @click="openVideo(shot.subtitleVideoPath || shot.resultVideoPath)">
                <img v-if="shotPreviewPath(shot)" :src="previewSrc(shotPreviewPath(shot), 480)" alt="poster" loading="lazy" decoding="async" />
                <FileImage v-else :size="22" />
                <span v-if="shot.status === 'completed'" class="ts-item__play"><Play :size="16" /></span>
              </button>
              <label class="ts-check ts-item__check"><input type="checkbox" :checked="selectedShotIds.includes(shot.shotId)" @change="toggleSelected(shot.shotId)" /></label>
              <span class="ts-state ts-item__state" :class="shotStateClass(shot)"><i />{{ statusLabel(shot) }}</span>
            </div>
            <div class="ts-item__body">
              <div class="ts-item__title">
                <strong :title="task.productName || tr('autoUi.k_0c5cc87ef67f')">{{ task.productName || tr("autoUi.k_0c5cc87ef67f") }}</strong>
              </div>
              <div class="ts-item__marks">
                <span class="ts-mark">{{ tr("autoUi.k_5149ae9c3017") }}</span>
                <span v-if="shot.subtitleVideoPath" class="ts-mark">{{ tr("autoUi.k_83e422384f7f") }}</span>
                <span v-if="shot.exportedAt" class="ts-mark ts-mark--ok exported-badge" :title="formatTime(shot.exportedAt)"><Download :size="11" />{{ tr("autoUi.k_d3eaaf60ed1c") }}</span>
                <span v-if="publishedShotMap.has(shot.shotId)" class="ts-mark ts-mark--ok">{{ ut('k_4d12b1483aec', [formatTime(publishedShotMap.get(shot.shotId).updatedAt)]) }}</span>
              </div>
              <dl class="ts-item__stats">
                <div :title="tr('autoUi.k_d0d81b3ff3b0')"><dt>{{ tr("autoUi.k_e2d53a6d3a6a") }}</dt><dd>{{ shot.imageRetryCount || 0 }}/{{ shot.imageRetryLimit ?? 2 }}</dd></div>
                <div :title="tr('autoUi.k_7b260b7dc1e5')"><dt>{{ tr("autoUi.k_82f516820cfe") }}</dt><dd>{{ qualityScore(shot) }}</dd></div>
              </dl>
              <div class="ts-item__meta"><Clock3 :size="12" />{{ formatTime(shot.createdAt) }}</div>
              <div class="ts-item__meta" :title="shot.referenceImagePath || shot.imagePath"><FileImage :size="12" />{{ fileName(shot.referenceImagePath || shot.imagePath) }}</div>
              <div v-if="shot.lastError" class="ts-item__error" :title="shot.lastError"><AlertTriangle :size="12" /><span>{{ shot.lastError }}</span></div>
              <div v-if="canContinueWithVideo(shot) || canRetryImageOnce(shot) || shot.awaitingStillPick" class="image-retry-decision ts-decision">
                <button v-if="shot.awaitingStillPick" class="vg-btn vg-btn--sm vg-btn--primary" type="button" @click.stop="stillPickTarget = { task, shot }"><Images :size="13" />{{ ut('k_919d5fc558d2') }}</button>
                <button v-if="canRetryImageOnce(shot)" class="vg-btn vg-btn--sm" :title="tr('autoUi.k_031c7e12ddae')" type="button" @click.stop="retryShot(task, shot)"><RefreshCcw :size="13" />{{ tr('autoUi.k_031c7e12ddae') }}</button>
                <button v-if="canContinueWithVideo(shot)" class="vg-btn vg-btn--sm vg-btn--primary" :title="tr('tiktokCreative.retry.continueWithVideo')" type="button" @click.stop="continueWithVideo(task, shot)"><Play :size="13" />{{ tr('tiktokCreative.retry.continueWithVideoShort') }}</button>
              </div>
            </div>
            <footer class="ts-item__foot">
              <button class="vg-btn vg-btn--sm" type="button" @click.stop="openDetail(task, shot)"><PanelBottomOpen :size="13" />{{ tr("autoUi.k_faea8c1db9cc") }}</button>
              <span class="ts-item__spacer" />
              <button class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_1f9ac54b152b')" type="button" @click.stop="detailTask = task; detailShot = shot; detailTab = 'request';"><Code2 :size="14" /></button>
              <button class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_b923b26d335a')" type="button" @click.stop="openLogs(task, shot)"><Logs :size="14" /></button>
              <button v-if="canCorrectRegion(shot)" class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_323968104a8c')" type="button" @click.stop="openRegionEditor(task, shot)"><ScanLine :size="14" /></button>
              <button v-else-if="shot.status !== 'completed' && !canRetryImageOnce(shot)" class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_e2d53a6d3a6a')" type="button" @click.stop="retryShot(task, shot)"><RefreshCcw :size="14" /></button>
              <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" :title="tr('autoUi.k_3755f56f2f83')" type="button" @click.stop="removeShot(task, shot)"><Trash2 :size="14" /></button>
            </footer>
          </article>
        </div>

        <div v-else class="ts-list">
          <div class="ts-list__head">
            <span />
            <span>{{ tr("autoUi.k_0c5cc87ef67f") }}</span>
            <span>{{ tr("autoUi.k_e2d53a6d3a6a") }}</span>
            <span>{{ tr("autoUi.k_82f516820cfe") }}</span>
            <span>{{ tr("autoUi.k_fcbd0932929e") }}</span>
            <span class="is-end" />
          </div>
          <article v-for="{ task, shot } in pagedItems" :key="shot.shotId" class="ts-row" :class="{ 'is-selected': selectedShotIds.includes(shot.shotId) }">
            <label class="ts-check"><input type="checkbox" :checked="selectedShotIds.includes(shot.shotId)" @change="toggleSelected(shot.shotId)" /></label>
            <div class="ts-row__main">
              <button class="ts-row__thumb" type="button" :disabled="shot.status !== 'completed' || !shot.resultVideoPath" @click="openVideo(shot.subtitleVideoPath || shot.resultVideoPath)">
                <img v-if="shotPreviewPath(shot)" :src="previewSrc(shotPreviewPath(shot), 160)" alt="poster" loading="lazy" decoding="async" /><FileImage v-else :size="16" />
              </button>
              <div class="ts-row__copy">
                <div class="ts-row__title">
                  <strong>{{ task.productName || tr("autoUi.k_0c5cc87ef67f") }}</strong>
                  <span class="ts-state" :class="shotStateClass(shot)"><i />{{ statusLabel(shot) }}</span>
                </div>
                <div class="ts-item__marks">
                  <span class="ts-mark">{{ shot.resultVideoPath ? tr("autoUi.k_d50aa9bb954a") : tr("autoUi.k_e528ba2c704f") }}</span>
                  <span v-if="shot.exportedAt" class="ts-mark ts-mark--ok exported-badge" :title="formatTime(shot.exportedAt)"><Download :size="11" />{{ tr("autoUi.k_d3eaaf60ed1c") }}</span>
                  <span v-if="shot.subtitleAppliedAt" class="ts-mark">{{ tr("autoUi.k_aaa5f2e9f006") }} {{ formatTime(shot.subtitleAppliedAt) }}</span>
                  <span class="ts-row__file">{{ fileName(shot.referenceImagePath || shot.imagePath) }}</span>
                </div>
                <div v-if="shot.lastError" class="ts-item__error" :title="shot.lastError"><AlertTriangle :size="12" /><span>{{ shot.lastError }}</span></div>
              </div>
            </div>
            <span class="ts-row__num">{{ shot.imageRetryCount || 0 }}/{{ shot.imageRetryLimit ?? 2 }}</span>
            <span class="ts-row__num">{{ qualityScore(shot) }}</span>
            <span class="ts-row__time">{{ formatTime(shot.createdAt) }}</span>
            <div class="ts-row__actions">
              <div v-if="canContinueWithVideo(shot) || canRetryImageOnce(shot) || shot.awaitingStillPick" class="image-retry-decision ts-decision">
                <button v-if="shot.awaitingStillPick" class="vg-btn vg-btn--sm vg-btn--primary" type="button" @click.stop="stillPickTarget = { task, shot }"><Images :size="13" />{{ ut('k_919d5fc558d2') }}</button>
                <button v-if="canRetryImageOnce(shot)" class="vg-btn vg-btn--sm" :title="tr('autoUi.k_031c7e12ddae')" type="button" @click.stop="retryShot(task, shot)"><RefreshCcw :size="13" />{{ tr('autoUi.k_031c7e12ddae') }}</button>
                <button v-if="canContinueWithVideo(shot)" class="vg-btn vg-btn--sm vg-btn--primary" :title="tr('tiktokCreative.retry.continueWithVideo')" type="button" @click.stop="continueWithVideo(task, shot)"><Play :size="13" />{{ tr('tiktokCreative.retry.continueWithVideoShort') }}</button>
              </div>
              <button class="vg-btn vg-btn--sm" type="button" @click="openDetail(task, shot)">{{ tr("autoUi.k_faea8c1db9cc") }}</button>
              <button class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_1f9ac54b152b')" type="button" @click="detailTask = task; detailShot = shot; detailTab = 'request';"><Code2 :size="14" /></button>
              <button class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_b923b26d335a')" type="button" @click="openLogs(task, shot)"><Logs :size="14" /></button>
              <button v-if="shot.resultVideoPath" class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_21925350deba')" type="button" @click="openVideo(shot.subtitleVideoPath || shot.resultVideoPath)"><Play :size="14" /></button>
              <button v-if="canCorrectRegion(shot)" class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_323968104a8c')" type="button" @click="openRegionEditor(task, shot)"><ScanLine :size="14" /></button>
              <button v-else-if="shot.status !== 'completed' && !canRetryImageOnce(shot)" class="vg-icon-btn vg-icon-btn--sm" :title="tr('autoUi.k_e2d53a6d3a6a')" type="button" @click="retryShot(task, shot)"><RefreshCcw :size="14" /></button>
              <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" :title="tr('autoUi.k_3755f56f2f83')" type="button" @click="removeShot(task, shot)"><Trash2 :size="14" /></button>
            </div>
          </article>
        </div>

        <footer v-if="pagedItems.length" class="ts-pager">
          <span>{{ libraryPage }} / {{ totalPages }}</span>
          <div>
            <button :title="tr('uiHint.prev')" :aria-label="tr('uiHint.prev')" class="vg-icon-btn" type="button" :disabled="libraryPage <= 1" @click="libraryPage--"><ChevronLeft :size="16" /></button>
            <button :title="tr('uiHint.next')" :aria-label="tr('uiHint.next')" class="vg-icon-btn" type="button" :disabled="libraryPage >= totalPages" @click="libraryPage++"><ChevronRight :size="16" /></button>
          </div>
        </footer>
      </div>
    </section>

    <div v-if="accountDialogOpen" class="vg-scope vg-backdrop ts-acct-mask" @click.self="accountDialogOpen = false">
      <section class="ts-acct" role="dialog" aria-modal="true" :aria-label="tr('autoUi.k_9d4ca7f307e7')">
        <header class="ts-acct__head">
          <span class="ts-acct__icon"><KeyRound :size="20" /></span>
          <div class="ts-acct__title">
            <h2>{{ tr("autoUi.k_9d4ca7f307e7") }}</h2>
            <p>{{ tr("autoUi.k_630c37504d70") }}</p>
          </div>
          <div class="ts-acct__sum">
            <span class="ts-state ts-state--ok"><i />{{ ut('k_9f6f60a34a58', [accounts.filter((item) => item.enabled && item.state === "ready").length]) }}</span>
            <span class="ts-state ts-state--err"><i />{{ ut('k_73528af0169e', [accounts.filter((item) => item.enabled && item.state !== "ready").length]) }}</span>
            <span class="ts-state"><i />{{ ut('k_b538e7315f0f', [accounts.filter((item) => !item.enabled).length]) }}</span>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="tr('autoUi.k_6c14bd7f6f9e')" @click="accountDialogOpen = false"><X :size="18" /></button>
        </header>

        <div class="ts-acct__body">
          <!-- list -->
          <div class="ts-acct__list">
            <div class="ts-acct__toolbar">
              <label class="vg-search ts-acct__search">
                <Search :size="15" />
                <input v-model="accountSearch" class="vg-input vg-input--sm" type="search" :placeholder="tr('tiktokCreative.account.search')" @input="accountPage = 1" />
              </label>
              <div class="ts-seg">
                <button type="button" :class="{ 'is-on': accountStatusFilter === 'all' }" @click="accountStatusFilter = 'all'; accountPage = 1">{{ tr("tiktokCreative.account.allStatus") }}</button>
                <button type="button" :class="{ 'is-on': accountStatusFilter === 'enabled' }" @click="accountStatusFilter = 'enabled'; accountPage = 1">{{ tr("tiktokCreative.account.enabled") }}</button>
                <button type="button" :class="{ 'is-on': accountStatusFilter === 'disabled' }" @click="accountStatusFilter = 'disabled'; accountPage = 1">{{ tr("tiktokCreative.account.disabled") }}</button>
              </div>
              <span class="ts-acct__spacer" />
              <button class="vg-btn vg-btn--sm vg-btn--primary" type="button" @click="resetAccountForm"><Plus :size="14" />{{ tr("tiktokCreative.account.add") }}</button>
            </div>

            <div class="ts-acct__rows">
              <article
                v-for="account in pagedAccounts"
                :key="account.id"
                class="ts-acct-row"
                :class="{ 'is-off': !account.enabled, 'is-editing': editingAccountId === account.id }"
              >
                <div class="ts-acct-row__order">
                  <button type="button" :disabled="account.priority <= 0" :title="tr('tiktokCreative.account.priority')" @click="moveAccount(account, -1)"><ArrowUp :size="12" /></button>
                  <b>{{ account.priority + 1 }}</b>
                  <button type="button" :disabled="account.priority >= accounts.length - 1" :title="tr('tiktokCreative.account.priority')" @click="moveAccount(account, 1)"><ArrowDown :size="12" /></button>
                </div>
                <span class="ts-acct-row__avatar">{{ (account.name || "?").replace(/^\d+-?/, "").slice(0, 1).toUpperCase() || "#" }}</span>
                <div class="ts-acct-row__main">
                  <strong :title="account.name">{{ account.name }}</strong>
                  <small :title="account.id">{{ account.id }}</small>
                </div>
                <div class="ts-acct-row__cookie">
                  <strong>{{ account.cookieCount }}</strong>
                  <small>Cookie</small>
                </div>
                <div class="ts-acct-row__state">
                  <span class="ts-state" :class="accountTone(account)"><i />{{ accountState(account) }}</span>
                  <small v-if="account.lastError" class="is-err" :title="account.lastError">{{ account.lastError }}</small>
                  <small v-else>{{ account.enabled ? tr("tiktokCreative.account.ready") : tr("tiktokCreative.account.paused") }}</small>
                </div>
                <div class="ts-acct-row__actions">
                  <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="tr('autoUi.k_a7f814c0a40d')" @click="editAccount(account)"><Pencil :size="14" /></button>
                  <button class="vg-icon-btn vg-icon-btn--sm" type="button" :title="tr('autoUi.k_0b5d7ed54bee')" @click="testAccount(account)"><Activity :size="14" /></button>
                  <button class="vg-icon-btn vg-icon-btn--sm" :class="{ 'is-on': account.enabled }" type="button" :title="account.enabled ? tr('autoUi.k_d989e55188c9') : tr('autoUi.k_d4e9ca3dd494')" @click="toggleAccount(account)"><Power :size="14" /></button>
                  <button class="vg-icon-btn vg-icon-btn--sm vg-icon-btn--danger" type="button" :title="tr('autoUi.k_3755f56f2f83')" @click="removeAccount(account)"><Trash2 :size="14" /></button>
                </div>
              </article>

              <div v-if="!accounts.length" class="ts-acct__empty">
                <span><KeyRound :size="22" /></span>
                <strong>{{ tr("autoUi.k_e610551a276a") }}</strong>
              </div>
              <div v-else-if="!pagedAccounts.length" class="ts-acct__empty">
                <span><Search :size="22" /></span>
                <strong>{{ tr("tiktokCreative.account.noMatch") }}</strong>
              </div>
            </div>

            <footer v-if="pagedAccounts.length" class="ts-acct__pager">
              <span>{{ (accountPage - 1) * accountPageSize + 1 }}-{{ Math.min(accountPage * accountPageSize, filteredAccounts.length) }} / {{ filteredAccounts.length }}</span>
              <div class="ts-acct__pages">
                <button :title="tr('uiHint.prev')" :aria-label="tr('uiHint.prev')" class="vg-icon-btn vg-icon-btn--sm" type="button" :disabled="accountPage <= 1" @click="accountPage -= 1"><ChevronLeft :size="15" /></button>
                <b>{{ accountPage }} / {{ accountPageCount }}</b>
                <button :title="tr('uiHint.next')" :aria-label="tr('uiHint.next')" class="vg-icon-btn vg-icon-btn--sm" type="button" :disabled="accountPage >= accountPageCount" @click="accountPage += 1"><ChevronRight :size="15" /></button>
              </div>
              <select v-model.number="accountPageSize" class="vg-input vg-select vg-input--sm ts-acct__size" @change="accountPage = 1"><option :value="8">8 / {{ tr("tiktokCreative.account.page") }}</option><option :value="12">12 / {{ tr("tiktokCreative.account.page") }}</option></select>
            </footer>
          </div>

          <!-- form -->
          <aside class="ts-acct__form">
            <div class="ts-acct__form-head">
              <h3>{{ editingAccountId ? tr("autoUi.k_0009f81b767d") : tr("autoUi.k_0d153e759c07") }}</h3>
              <span class="ts-state" :class="editingAccountId ? 'ts-state--run' : 'ts-state--ok'"><i />{{ editingAccountId ? tr("autoUi.k_a7f814c0a40d") : tr("tiktokCreative.account.add") }}</span>
            </div>
            <label class="vg-field">
              <span class="vg-field__label">{{ tr("autoUi.k_3f2da24264f0") }}</span>
              <input v-model="accountName" class="vg-input" type="text" :placeholder="tr('autoUi.k_60ee315308b4')" />
            </label>
            <label class="vg-field ts-acct__cookie">
              <span class="vg-field__label">
                Cookie JSON
                <button class="ts-acct__import" type="button" @click.prevent="importCookieFile"><FileUp :size="13" />{{ tr("autoUi.k_58333db9405c") }}</button>
              </span>
              <textarea v-model="accountCookieJson" class="vg-textarea" spellcheck="false" :placeholder="editingAccountId ? tr('autoUi.k_bcb70996dabc') : tr('autoUi.k_70105d955b7f')" />
            </label>
            <p v-if="editingAccountId" class="ts-acct__hint"><Info :size="13" />{{ tr("autoUi.k_e75603d5853b") }}</p>
            <p v-else class="ts-acct__hint"><ShieldCheck :size="13" />{{ tr("autoUi.k_630c37504d70") }}</p>
            <div class="ts-acct__form-actions">
              <button class="vg-btn" type="button" @click="resetAccountForm">{{ editingAccountId ? tr("autoUi.k_c698df948dd9") : tr("autoUi.k_84fcd70d4280") }}</button>
              <button class="vg-btn vg-btn--primary" type="button" :disabled="!editingAccountId && !accountCookieJson.trim()" @click="saveAccount"><Check :size="15" />{{ editingAccountId ? tr("autoUi.k_60b4ae9082a3") : tr("autoUi.k_dea49eba6b37") }}</button>
            </div>
          </aside>
        </div>
      </section>
    </div>

    <MaterialPickerDialog
      v-model:selected="selectedMaterialIds"
      :open="materialDialogOpen"
      :items="materialPickerItems"
      :title="tr('autoUi.k_2d9e0489e21f')"
      :description="tr('tiktokCreative.material.derivedOnly')"
      :confirm-label="tr('autoUi.k_556b607baa1d')"
      :empty-text="tr('tiktokCreative.material.empty')"
      test-id-prefix="tiktok-creative"
      @close="materialDialogOpen = false"
      @confirm="addMaterials"
    />
    <div
      v-if="retrySettingsOpen"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="!retrySettingsBusy && (retrySettingsOpen = false)"
    >
      <section class="vg-dialog retry-settings-panel" role="dialog" aria-modal="true" aria-labelledby="retry-settings-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><RefreshCcw /></span>
            <div>
              <h2 id="retry-settings-title">{{ tr("tiktokCreative.retry.title") }}</h2>
              <p>{{ tr("tiktokCreative.retry.description") }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" :disabled="retrySettingsBusy" @click="retrySettingsOpen = false"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
        <div class="retry-settings-hero">
          <div class="retry-settings-icon"><RefreshCcw class="h-5 w-5" /></div>
          <div>
            <span>{{ tr("tiktokCreative.retry.automaticRecovery") }}</span>
            <strong>{{ creativeSettings.imageRetryLimit }} {{ tr("tiktokCreative.retry.attemptUnit") }}</strong>
            <small>{{ tr("tiktokCreative.retry.manualOnly") }}</small>
          </div>
        </div>
        <label class="retry-settings-field">
          <div>
            <span>{{ tr("tiktokCreative.retry.maximum") }}</span>
            <small>{{ tr("tiktokCreative.retry.rangeHint") }}</small>
          </div>
          <div class="retry-settings-input">
            <input v-model.number="creativeSettings.imageRetryLimit" type="number" min="0" max="20" step="1" inputmode="numeric" />
            <span>{{ tr("tiktokCreative.retry.attemptUnit") }}</span>
          </div>
        </label>
        <label class="retry-settings-field">
          <div>
            <span>{{ tr("tiktokCreative.retry.qualityChecker") }}</span>
            <small>{{ tr("tiktokCreative.retry.qualityCheckerDesc") }}</small>
          </div>
          <input v-model="creativeSettings.qualityCheckerEnabled" type="checkbox" />
        </label>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="retrySettingsBusy" @click="retrySettingsOpen = false">{{ tr("common.cancel") }}</button>
            <button class="vg-btn vg-btn--primary" type="button" :disabled="retrySettingsBusy" @click="saveRetrySettings">
              {{ retrySettingsBusy ? tr("tiktokCreative.retry.saving") : tr("tiktokCreative.retry.save") }}
            </button>
          </div>
        </footer>
      </section>
    </div>
    <div
      v-if="detailTask && detailShot"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="
        detailTask = null;
        detailShot = null;
      "
    >
      <section class="vg-dialog vg-dialog--wide detail-dialog" role="dialog" aria-modal="true" aria-labelledby="shot-detail-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><FileText /></span>
            <div>
              <h2 id="shot-detail-title">{{ tr("autoUi.k_6b6b728583aa") }}</h2>
              <p>
                {{ detailTask.productName || tr("autoUi.k_389d39a28bbe") }}
                {{ tr("autoUi.k_c392241e0aa1") }}
                {{ formatTime(detailShot.createdAt) }}
              </p>
            </div>
          </div>
          <button
            class="vg-icon-btn"
            type="button"
            :aria-label="ut('k_6c14bd7f6f9e')"
            @click="
              detailTask = null;
              detailShot = null;
            "
          >
            <X :size="20" />
          </button>
        </header>
        <div class="detail-toolbar">
          <div class="vg-seg vg-seg--sm" role="tablist">
            <button
              class="vg-seg__btn"
              :class="{ 'is-active': detailTab === 'overview' }"
              type="button"
              role="tab"
              @click="detailTab = 'overview'"
            >
              <Info :size="14" />{{ tr("autoUi.k_b19fb2fe5dc6") }}</button
            ><button
              class="vg-seg__btn"
              :class="{ 'is-active': detailTab === 'request' }"
              type="button"
              role="tab"
              @click="detailTab = 'request'"
            >
              <Code2 :size="14" />{{ tr("autoUi.k_1f9ac54b152b") }}
            </button>
          </div>
        </div>
        <div class="vg-dialog__body">
        <div v-if="detailTab === 'overview'" class="detail-shot">
          <img
            :src="previewSrc(shotPreviewPath(detailShot))"
            alt="shot"
          />
          <div class="detail-grid">
            <div>
              <span>{{ tr("autoUi.k_045859e7926b") }}</span
              ><strong>{{ statusLabel(detailShot) }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_84e3802f60a7") }}</span
              ><strong>{{ formatTime(detailShot.createdAt) }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_093dea88c930") }}</span
              ><strong>{{ formatTime(detailShot.updatedAt) }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_4cdb77d778be") }}</span
              ><strong>{{
                accounts.find((item) => item.id === detailShot?.accountId)
                  ?.name || "--"
              }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_79fe8678b761") }}</span
              ><strong>{{ imageAttemptCount(detailShot) }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_d0d81b3ff3b0") }}</span
              ><strong
                >{{ detailShot.imageRetryCount || 0 }} /
                {{ detailShot.imageRetryLimit ?? 2 }}</strong
              >
            </div>
            <div>
              <span>{{ tr("autoUi.k_9e007ad36f88") }}</span
              ><strong>{{
                detailShot.imagePreparation?.qualityReport?.decision || "--"
              }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_7b260b7dc1e5") }}</span
              ><strong>{{ qualityScore(detailShot) }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_14d57646d352") }}</span
              ><strong>{{
                detailShot.imagePreparation?.replacementRegion?.source ===
                "manual"
                  ? tr("autoUi.k_a9cf8adca920")
                  : detailShot.imagePreparation?.replacementRegion
                    ? tr("autoUi.k_34f7dc93a8d7")
                    : "--"
              }}</strong>
            </div>
            <div>
              <span>{{ tr("autoUi.k_223bacf5d4b9") }}</span
              ><strong>{{
                detailShot.imagePreparation?.replacementRegion?.revision || "--"
              }}</strong>
            </div>
            <div class="detail-wide">
              <span>{{ tr("autoUi.k_608051c3be9d") }}</span
              ><strong>{{ detailShot.officialTaskId || "--" }}</strong>
            </div>
            <div class="detail-wide">
              <span>{{ tr("autoUi.k_fc8d133a2c7e") }}</span
              ><strong>{{ qualityFailures(detailShot) }}</strong>
            </div>
            <div class="detail-wide">
              <span>{{ tr("autoUi.k_2132324c5c89") }}</span
              ><strong>{{
                detailShot.referenceImagePath || detailShot.imagePath
              }}</strong>
            </div>
            <div class="detail-wide">
              <span>{{ tr("autoUi.k_aa3f9dea3280") }}</span
              ><strong>{{
                detailShot.resultVideoPath || tr("autoUi.k_a911364f9fde")
              }}</strong>
            </div>
            <div v-if="detailShot.subtitleVideoPath" class="detail-wide">
              <span>{{ tr("autoUi.k_c32181e58b53") }}</span
              ><strong>{{ detailShot.subtitleVideoPath }}</strong>
            </div>
            <div
              v-if="canCorrectRegion(detailShot)"
              class="detail-wide detail-region-action"
            >
              <span>{{ tr("autoUi.k_442c3cfae6ff") }}</span
              ><button
                class="vg-btn vg-btn--soft vg-btn--sm"
                type="button"
                @click="openRegionEditor(detailTask, detailShot)"
              >
                <ScanLine :size="14" />{{ tr("autoUi.k_e24cb2a63e93") }}
              </button>
            </div>
          </div>
        </div>
        <div v-else class="request-parameter-panel">
          <div class="request-parameter-head">
            <div>
              <strong>{{ tr("autoUi.k_125f82fc28d6") }}</strong>
              <p>{{ tr("autoUi.k_d3d17e466cec") }}</p>
            </div>
            <span
              >{{ fullShotOf(detailTask, detailShot)?.requestTrace?.length || 0 }}
              {{ tr("autoUi.k_9788a29c8270") }}</span
            >
          </div>
          <pre>{{ requestTraceJson(fullShotOf(detailTask, detailShot)) }}</pre>
        </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button
              class="vg-btn"
              type="button"
              @click="
                detailTask = null;
                detailShot = null;
              "
            >
              {{ ut('k_6c14bd7f6f9e') }}
            </button>
          </div>
        </footer>
      </section>
    </div>
    <div
      v-if="regionDialogTarget"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="closeRegionEditor"
    >
      <section class="vg-dialog vg-dialog--wide region-dialog" role="dialog" aria-modal="true" aria-labelledby="region-dialog-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><ScanLine /></span>
            <div>
              <h2 id="region-dialog-title">{{ tr("autoUi.k_323968104a8c") }}</h2>
              <p>{{ tr("autoUi.k_6b6454d249df") }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" :disabled="regionBusy" @click="closeRegionEditor"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body region-body">
        <div
          ref="regionStage"
          class="region-stage"
          @pointerdown.self="beginRegionInteraction($event, 'draw')"
          @pointermove="updateRegionInteraction"
          @pointerup="endRegionInteraction"
          @pointercancel="endRegionInteraction"
        >
          <img
            :src="
              previewSrc(
                regionDialogTarget.shot.referenceImagePath ||
                  regionDialogTarget.shot.imagePath,
              )
            "
            alt="region source"
            draggable="false"
          />
          <div
            class="region-box"
            :style="regionStyle()"
            @pointerdown.stop="beginRegionInteraction($event, 'move')"
          >
            <span
              v-for="corner in regionCorners"
              :key="corner"
              class="region-handle"
              :class="`is-${corner}`"
              @pointerdown.stop="
                beginRegionInteraction($event, 'resize', corner)
              "
            />
          </div>
        </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="region-meta">
            <span
              >{{ tr("autoUi.k_223bacf5d4b9") }}
              {{
                regionDialogTarget.shot.imagePreparation?.replacementRegion
                  ?.revision || 0
              }}</span
            ><span
              >{{ Math.round(regionDraft.width * 100) }}% x
              {{ Math.round(regionDraft.height * 100) }}%</span
            >
          </div>
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="regionBusy" @click="closeRegionEditor">
              {{ tr("autoUi.k_4d0b4688c787") }}
            </button>
            <button class="vg-btn vg-btn--primary" type="button" :disabled="regionBusy" @click="saveRegionAndRetry">
              <LoaderCircle v-if="regionBusy" :size="16" class="animate-spin" /><ScanLine v-else :size="16" />{{
                regionBusy
                  ? tr("autoUi.k_d70d425039f2")
                  : tr("autoUi.k_7219420300d1")
              }}
            </button>
          </div>
        </footer>
      </section>
    </div>
    <div
      v-if="publisherVideoPreview"
      class="live-subtitle-dialog"
      data-testid="publisher-video-preview"
      @click.self="publisherVideoPreview = null"
      @keydown.esc="publisherVideoPreview = null"
    >
      <div class="live-subtitle-dialog__panel video-dialog">
        <video
          class="video-dialog__player"
          controls
          autoplay
          playsinline
          :poster="publisherPosterSrc(publisherVideoPreview) || undefined"
          :src="previewSrc(publisherVideoPreview.sourceVideoPath)"
        />
        <aside class="video-dialog__side">
          <div class="video-dialog__head">
            <div class="live-subtitle-dialog__titleblock">
              <strong>{{ publisherVideoPreview.videoTitle || fileName(publisherVideoPreview.sourceVideoPath) }}</strong>
              <p>{{ publisherStateLabel(publisherVideoPreview.state) }} · {{ formatPublisherSchedule(publisherVideoPreview.scheduleAt) }}</p>
            </div>
            <button class="live-subtitle-dialog__close" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="publisherVideoPreview = null">
              <X class="h-4 w-4" />
            </button>
          </div>
          <div class="video-dialog__info">
            <div class="video-dialog__info-title">{{ ut('k_2be1fa57c981') }}</div>
            <div class="video-dialog__info-row"><span>{{ ut('k_1275f6feb703') }}</span><strong>{{ fileName(publisherVideoPreview.sourceVideoPath) }}</strong></div>
            <div class="video-dialog__info-row"><span>{{ ut('k_901384917949') }}</span><strong>{{ publisherAccountName(publisherVideoPreview) }}</strong></div>
            <div class="video-dialog__info-row"><span>{{ ut('k_4a99101ff8cb') }}</span><strong class="pub-preview__code">{{ publisherPreviewCode || ut('k_3b6a68577093') }}</strong></div>
            <div class="video-dialog__info-row"><span>{{ ut('k_6b52ce91c632') }}</span><strong>{{ publisherVideoPreview.productTitle || ut('k_53e2db70167f') }}</strong></div>
            <div v-if="publisherVideoPreview.description" class="video-dialog__info-row"><span>{{ ut('k_412f54dc38e6') }}</span><strong>{{ publisherVideoPreview.description }}</strong></div>
          </div>
          <div class="pub-preview__links">
            <div class="video-dialog__info-title">
              {{ ut('k_15e459b68b13') }}<span v-if="publisherPreviewLinks.length">{{ publisherPreviewLinks.length }}</span>
            </div>
            <p v-if="!publisherPreviewCode" class="pub-preview__hint">{{ ut('k_8a5129cd41ea') }}</p>
            <p v-else-if="publisherPreviewLinksLoading" class="pub-preview__hint"><LoaderCircle :size="13" class="animate-spin" />{{ ut('k_5e04ab714544') }}</p>
            <p v-else-if="!publisherPreviewLinks.length" class="pub-preview__hint">{{ ut('k_e42a239d23c1', [publisherPreviewCode]) }}</p>
            <ul v-else>
              <li
                v-for="link in publisherPreviewLinks"
                :key="`${link.shopKey}:${link.productId}`"
                :class="{ 'is-current': link.productId === publisherVideoPreview.productId }"
              >
                <img v-if="link.image" :src="link.image" alt="" loading="lazy" />
                <span v-else class="pub-preview__noimg"><Package :size="14" /></span>
                <div class="pub-preview__link-meta">
                  <strong :title="link.title">{{ link.title }}</strong>
                  <small>
                    {{ ut('k_e37a09adaae3', [link.shopName, link.stock]) }}<template v-if="link.shared"> {{ ut('k_d3ca371ab415') }}</template>
                  </small>
                  <button type="button" class="pub-preview__id" :title="ut('k_fa6631aee86e', [link.productId])" @click="copyPublisherProductId(link.productId)">ID {{ link.productId }}</button>
                </div>
                <span v-if="link.productId === publisherVideoPreview.productId" class="pub-preview__current"><Check :size="13" />{{ ut('k_f24ddc2bef8f') }}</span>
                <button
                  v-else-if="publisherVideoPreview.state !== 'published'"
                  type="button"
                  class="pub-preview__use"
                  :disabled="Boolean(publisherPreviewLinkBusy)"
                  @click="usePublisherPreviewLink(link)"
                >
                  <LoaderCircle v-if="publisherPreviewLinkBusy === link.productId" :size="13" class="animate-spin" />{{ ut('k_fdbb5f28e5d3') }}
                </button>
              </li>
            </ul>
          </div>
          <div class="video-dialog__actions">
            <button
              v-if="publisherVideoPreview.state !== 'published'"
              class="ghost-button"
              type="button"
              @click="focusPublisherRow(publisherVideoPreview); publisherVideoPreview = null"
            >
              <Pencil class="h-4 w-4" />{{ ut('k_a7f814c0a40d') }}
            </button>
            <button class="primary-button" type="button" @click="publisherVideoPreview = null">{{ ut('k_6c14bd7f6f9e') }}</button>
          </div>
        </aside>
      </div>
    </div>
    <div
      v-if="videoDialog"
      class="live-subtitle-dialog"
      @click.self="videoDialog = null"
    >
      <div class="live-subtitle-dialog__panel video-dialog">
        <video
          class="video-dialog__player"
          controls
          autoplay
          playsinline
          :src="
            previewSrc(
              videoDialog.shot.subtitleVideoPath ||
                videoDialog.shot.resultVideoPath,
            )
          "
        />
        <aside class="video-dialog__side">
          <div class="video-dialog__head">
            <div class="live-subtitle-dialog__titleblock">
              <strong>{{ videoDialog.task.productName || tr("autoUi.k_9355dd64fd86") }}</strong>
              <p>{{ videoDialog.shot.subtitleVideoPath ? tr("autoUi.k_6d27a746c36c") : tr("autoUi.k_1a73a0bbb20c") }} · {{ formatTime(videoDialog.shot.createdAt) }}</p>
            </div>
            <button class="live-subtitle-dialog__close" type="button" @click="videoDialog = null">
              <X class="h-4 w-4" />
            </button>
          </div>
          <div class="video-dialog__tags">
            <span>9:16</span><span>{{ videoDialog.shot.durationSec || 10 }}s</span><span class="is-ready">{{ videoDialog.shot.subtitleVideoPath ? tr("autoUi.k_6d27a746c36c") : tr("autoUi.k_1a73a0bbb20c") }}</span>
          </div>
          <div class="video-dialog__info">
            <div class="video-dialog__info-title">{{ tr("tiktokCreative.videoPreview.fileInfo") }}</div>
            <div class="video-dialog__info-row"><span>{{ tr("tiktokCreative.videoPreview.fileName") }}</span><strong>{{ fileName(videoDialog.shot.subtitleVideoPath || videoDialog.shot.resultVideoPath) }}</strong></div>
            <div v-if="videoDialog.shot.officialVideoId" class="video-dialog__info-row"><span>{{ tr("autoUi.k_18dc60d000ef") }}</span><strong>{{ videoDialog.shot.officialVideoId }}</strong></div>
            <div class="video-dialog__info-row"><span>{{ tr("tiktokCreative.videoPreview.createdAt") }}</span><strong>{{ formatTime(videoDialog.shot.createdAt) }}</strong></div>
          </div>
          <div class="video-dialog__actions">
          <button
            class="ghost-button"
            type="button"
            @click="
              openSingleSubtitleDialog(videoDialog.task, videoDialog.shot)
            "
          >
            <Captions class="h-4 w-4" />{{
              tr("autoUi.k_9475af4a63e9")
            }}</button
          ><button
            v-if="videoDialog.shot.subtitleVideoPath"
            class="ghost-button"
            type="button"
            :disabled="subtitleDialogBusy"
            @click="revertSubtitles(videoDialog.task, videoDialog.shot)"
          >
            <RefreshCcw class="h-4 w-4" />{{
              tr("autoUi.k_6d32dea55ea6")
            }}</button
          ><button
            class="primary-button"
            type="button"
            @click="videoDialog = null"
          >
            {{ tr("autoUi.k_6c14bd7f6f9e") }}
          </button>
          </div>
        </aside>
      </div>
    </div>
    <!-- 批量添加字幕：和「视频批量字幕」同一套标题 / 样式 / 实时预览 -->
    <SubtitleStudioDialog
      :open="liveSubtitleDialogOpen"
      :mode="subtitleDialogMode"
      :count="subtitleDialogItems.length"
      :busy="subtitleDialogBusy"
      :preview-image="subtitleDialogItems[0]?.shot.posterPath || subtitleDialogItems[0]?.shot.imagePath || ''"
      :initial-title="subtitleTitleText"
      @close="liveSubtitleDialogOpen = false"
      @submit="onSubtitleDialogSubmit"
    >
      <template #actions>
        <button
          v-if="subtitleDialogMode === 'single' && videoDialog?.shot.subtitleVideoPath"
          type="button"
          class="vg-btn"
          :disabled="subtitleDialogBusy"
          @click="revertSubtitles(videoDialog.task, videoDialog.shot)"
        >{{ tr("autoUi.k_5d2a55f19c91") }}</button>
      </template>
    </SubtitleStudioDialog>
    <div
      v-if="deleteTarget"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="!deleteBusy && (deleteTarget = null)"
    >
      <section class="vg-dialog pub-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="shot-delete-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon pub-dialog__icon--danger"><Trash2 /></span>
            <div>
              <h2 id="shot-delete-title">{{ tr("autoUi.k_4647e4a087a9") }}</h2>
              <p>{{ tr("autoUi.k_3877e6a6b5e2") }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" :disabled="deleteBusy" @click="deleteTarget = null"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <div class="shot-delete-summary">
            <strong>{{
              deleteTarget.task.productName || tr("autoUi.k_0c5cc87ef67f")
            }}</strong>
            <span>
              {{ tr("autoUi.k_4c01f3eb14ec")
              }}{{ formatTime(deleteTarget.shot.createdAt) }}
            </span>
            <small>{{ tr("autoUi.k_104afca4e63e") }}</small>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" :disabled="deleteBusy" @click="deleteTarget = null">
              {{ tr("autoUi.k_4d0b4688c787") }}
            </button>
            <button class="vg-btn pub-dialog__danger" type="button" :disabled="deleteBusy" @click="confirmRemoveShot">
              <LoaderCircle v-if="deleteBusy" :size="16" class="animate-spin" /><Trash2 v-else :size="16" />{{
                deleteBusy
                  ? tr("autoUi.k_ac8071a63a9d")
                  : tr("autoUi.k_3c06abe11651")
              }}
            </button>
          </div>
        </footer>
      </section>
    </div>
    <BatchDeleteDialog
      :open="batchDeleteOpen"
      :count="selectedShotIds.length"
      :busy="batchDeleteBusy"
      @close="batchDeleteOpen = false"
      @confirm="confirmBatchDelete"
    />
    <ProductSelectDialog
      :open="productPickerOpen"
      :products="products"
      :selected-id="selectedProductId"
      @close="productPickerOpen = false"
      @select="selectedProductId = $event"
    />
    <ProductSelectDialog
      :open="styleProductPickerOpen"
      :products="products"
      multiple
      :selected-ids="styleProductIds"
      @close="styleProductPickerOpen = false"
      @select-many="styleProductIds = $event"
    />
    <StillPickDialog
      v-if="stillPickTarget && stillPickSource"
      :item-id="`${stillPickTarget.task.id}-${stillPickTarget.shot.shotId}`"
      :title="ut('k_24f7d6982256', [stillPickTarget.shot.shotIndex + 1])"
      :preview-src="previewSrc"
      :source="stillPickSource"
      @close="stillPickTarget = null"
      @picked="onStillPicked(false)"
      @regenerated="onStillPicked(true)"
    />
    <RuntimeLogDialog
      v-if="runtimeTask"
      v-model="runtimeDialogOpen"
      :logs="runtimeLogs"
      :show-all="true"
      :title="tr('autoUi.k_d841dc903a0d')"
      :description="tr('autoUi.k_fac813ad269e')"
      :hint="tr('autoUi.k_2709a3d55ec4')"
    />
  </div>
  <section
    v-if="activeTab === 'publish' && publisherEditId"
    class="publisher-edit-dock"
  >
    <div class="publisher-edit-dock__title">{{ ut('k_77b8792754d8') }}</div>
    <div class="publisher-edit-dock__file">
      {{
        fileName(
          publisherTasks.find((item) => item.id === publisherEditId)
            ?.sourceVideoPath,
        )
      }}
    </div>
    <button class="primary-button" type="button" @click="applyPublisherEdit">
      {{ ut('k_60b4ae9082a3') }}</button
    ><button class="ghost-button" type="button" @click="publisherEditId = ''">
      {{ ut('k_4d0b4688c787') }}
    </button>
    </section>
    <div
      v-if="publisherConfirmOpen"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="cancelPublisherConfirm"
    >
      <section class="vg-dialog pub-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="publisher-confirm-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon"><Send /></span>
            <div>
              <h2 id="publisher-confirm-title">{{ ut('k_6c028cedef06') }}</h2>
              <p>{{ ut('k_f30b91f76a19') }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="cancelPublisherConfirm"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <div class="publisher-confirm-modal__summary">
            <span>{{ ut('k_855bcb049be0') }}</span>
            <strong>{{ publisherConfirmCount }}<small>{{ ut('k_a986d70d28ad') }}</small></strong>
          </div>
          <div class="publisher-confirm-modal__notice">
            <Clock3 class="h-4 w-4" />
            <span>{{ ut('k_27a32ae292f5') }}</span>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" @click="cancelPublisherConfirm">{{ ut('k_5afb076edc2d') }}</button>
            <button class="vg-btn vg-btn--primary" type="button" @click="confirmPublisherSubmit">
              <Send :size="16" />{{ ut('k_13bf67032d4c') }}
            </button>
          </div>
        </footer>
      </section>
    </div>
    <div
      v-if="publisherDeleteTarget"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="cancelPublisherDelete"
    >
      <section class="vg-dialog pub-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="publisher-delete-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon pub-dialog__icon--danger"><Trash2 /></span>
            <div>
              <h2 id="publisher-delete-title">{{ ut('k_b08530de2d93') }}</h2>
              <p>{{ ut('k_665be110cfa3') }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_6c14bd7f6f9e')" @click="cancelPublisherDelete"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <div class="publisher-delete-modal__file">
            <img v-if="publisherPosterSrc(publisherDeleteTarget)" :src="publisherPosterSrc(publisherDeleteTarget)" alt="" />
            <span v-else></span>
            <small :title="publisherDeleteTarget.sourceVideoPath">{{ publisherItemName(publisherDeleteTarget) }}</small>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn" type="button" @click="cancelPublisherDelete">{{ ut('k_4d0b4688c787') }}</button>
            <button class="vg-btn pub-dialog__danger" type="button" @click="confirmPublisherDelete">
              <Trash2 :size="16" />{{ ut('k_3755f56f2f83') }}
            </button>
          </div>
        </footer>
      </section>
    </div>
    <PhotoPostDialog
      :open="photoPostOpen"
      :task="photoPostTask"
      :connections="publisherConnections"
      :default-connection="publisherConnection"
      :blocked="photoBlockedAccounts"
      :accounts-loading="publisherConnectionsLoading"
      :accounts-error="publisherConnectionsError"
      @reload-accounts="reloadPublisherAccounts"
      @close="photoPostOpen = false"
      @saved="onPhotoPostSaved"
    />
    <GeelarkConnectDialog :open="geelarkOpen" @close="geelarkOpen = false" @changed="onGeelarkChanged" />
    <PublishLocalizeDialog
      :open="localizeOpen"
      :task-ids="localizeIds"
      @close="localizeOpen = false"
      @done="onLocalizeCreated"
    />
    <PublishMatrixAccountsDialog
      :open="matrixAccountsOpen"
      :connections="publisherConnections"
      :profit="publisherProfit"
      @close="matrixAccountsOpen = false"
    />
    <PublishMatrixDistributeDialog
      :open="matrixDistributeOpen"
      :task-ids="matrixDistributeIds"
      :tasks="publisherTasks"
      :connections="publisherConnections"
      @close="matrixDistributeOpen = false"
      @done="onMatrixDistributed"
      @manage-accounts="openMatrixAccounts"
    />
    <div
      v-if="publisherStatusDetail"
      class="vg-scope vg-backdrop pub-dialog-backdrop"
      @click.self="closePublisherStatusDetail"
    >
      <section class="vg-dialog pub-status-dialog" role="dialog" aria-modal="true" aria-labelledby="publisher-status-title">
        <header class="vg-dialog__head">
          <div class="vg-dialog__title">
            <span class="vg-dialog__title-icon publisher-status-modal__icon" :class="`state-${publisherStatusDetail.state}`">
              <AlertTriangle v-if="publisherStatusDetail.state === 'failed' || publisherStatusDetail.state === 'result_unknown'" />
              <CheckCircle2 v-else-if="publisherStatusDetail.state === 'published'" />
              <Clock3 v-else />
            </span>
            <div>
              <h2 id="publisher-status-title">{{ publisherStateLabel(publisherStatusDetail.state) }}</h2>
              <p>{{ publisherItemName(publisherStatusDetail) }}</p>
            </div>
          </div>
          <button class="vg-icon-btn" type="button" :aria-label="ut('k_974f4b9d207e')" :title="ut('k_6c14bd7f6f9e')" @click="closePublisherStatusDetail"><X :size="20" /></button>
        </header>
        <div class="vg-dialog__body">
          <dl class="publisher-status-modal__details">
            <div>
              <dt>{{ ut('k_b410c24122e9') }}</dt>
              <dd>{{ formatPublisherSchedule(publisherStatusDetail.scheduleAt) }}</dd>
            </div>
            <div v-if="publisherStatusDetail.remoteJobId">
              <dt>{{ ut('k_aedf0f24de03') }}</dt>
              <dd>{{ publisherStatusDetail.remoteJobId }}</dd>
            </div>
            <div v-if="publisherStatusDetail.connectionUid">
              <dt>{{ ut('k_f6afab4f2d29') }}</dt>
              <dd>{{ publisherStatusDetail.connectionUid }}</dd>
            </div>
          </dl>
          <div v-if="publisherFriendlyError(publisherStatusDetail)" class="publisher-status-modal__error">
            <AlertTriangle class="h-4 w-4" />
            <p>
              <b>{{ publisherFriendlyError(publisherStatusDetail) }}</b>
              <small v-if="publisherErrorText(publisherStatusDetail)" class="publisher-status-modal__raw">{{ publisherErrorText(publisherStatusDetail) }}</small>
            </p>
          </div>
        </div>
        <footer class="vg-dialog__foot">
          <div class="vg-dialog__foot-actions">
            <button class="vg-btn vg-btn--primary" type="button" @click="closePublisherStatusDetail">{{ ut('k_6c14bd7f6f9e') }}</button>
          </div>
        </footer>
      </section>
    </div>
</template>

<style scoped src="./TiktokCreativeStudioView.css"></style>
