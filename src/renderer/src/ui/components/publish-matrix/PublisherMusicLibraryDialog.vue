<script setup lang="ts">
import { ut } from '@/lib/uiText'
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import {
  ArrowDownUp, Check, CheckSquare, Clock3, Copy, ExternalLink, Flame, Heart, Keyboard, Library, Link2,
  LoaderCircle, Music2, Pause, Play, Repeat, Search, Shuffle, SkipBack, SkipForward, Square,
  Trash2, Volume2, VolumeX, Wand2, X,
} from "lucide-vue-next";

type Music = Record<string, any> & { id: string | number; title?: string; author?: string; duration?: number | string; cover_url?: string };

const props = defineProps<{
  open: boolean;
  connections: Array<{ uid: string; name?: string }>;
  connection: string;
  favorites: Music[];
  /** 「应用」会写入的视频数（选中的，否则全部待发布） */
  targetCount: number;
  randomizing?: boolean;
}>();
const emit = defineEmits<{
  (e: "close"): void;
  (e: "update:connection", uid: string): void;
  (e: "update:favorites", list: Music[]): void;
  (e: "apply", item: Music): void;
  (e: "random"): void;
}>();

const HISTORY_KEY = "videogenerate.publisherMusicSearchHistory";
const VOLUME_KEY = "videogenerate.publisherMusicVolume";

type Tab = "favorites" | "search";
type SortKey = "recent" | "title" | "short" | "long";
type DurKey = "all" | "short" | "mid" | "long";

const tab = ref<Tab>("favorites");
const query = ref("");
const filter = ref("");
const sortKey = ref<SortKey>("recent");
const durKey = ref<DurKey>("all");
const results = ref<Music[]>([]);
const searching = ref(false);
const searched = ref("");
const error = ref("");
const toast = ref("");
const history = ref<string[]>(readJson(HISTORY_KEY, []));
const manage = ref(false);
const picked = ref<Set<string>>(new Set());
const focusIndex = ref(-1);
const brokenCovers = ref<Set<string>>(new Set());
const showKeys = ref(false);
const searchInput = ref<HTMLInputElement | null>(null);
const listEl = ref<HTMLElement | null>(null);

// ---------- 播放器 ----------
const playing = ref<Music | null>(null);
const isPlaying = ref(false);
const loadingId = ref("");
const current = ref(0);
const total = ref(0);
const loop = ref(false);
const volume = ref<number>(Number(readJson(VOLUME_KEY, 0.8)) || 0.8);
const muted = ref(false);
let audio: HTMLAudioElement | null = null;

function readJson<T>(key: string, fallback: T): T {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}
function writeJson(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 无痕模式等 */ }
}

const idOf = (item: Music) => String(item?.id ?? "");
const seconds = (item: Music) => { const n = Number(item?.duration); return Number.isFinite(n) && n > 0 ? n : 0; };
function clock(value: number) {
  if (!value || !Number.isFinite(value)) return "--:--";
  const s = Math.round(value);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
const favoriteIds = computed(() => new Set(props.favorites.map(idOf)));
const isFavorite = (item: Music) => favoriteIds.value.has(idOf(item));
const hasCover = (item: Music) => Boolean(item?.cover_url) && !brokenCovers.value.has(idOf(item));
function onCoverError(item: Music) { brokenCovers.value = new Set(brokenCovers.value).add(idOf(item)); }
const totalFavoriteSeconds = computed(() => props.favorites.reduce((sum, item) => sum + seconds(item), 0));
const isLink = computed(() => /^https?:\/\/(www\.)?tiktok\.com\/music\//i.test(query.value.trim()));

function matchDuration(item: Music, key: DurKey = durKey.value) {
  const s = seconds(item);
  if (key === "all") return true;
  if (!s) return false;
  if (key === "short") return s <= 15;
  if (key === "mid") return s > 15 && s <= 60;
  return s > 60;
}
const visible = computed<Music[]>(() => {
  const base = tab.value === "favorites" ? [...props.favorites].reverse() : results.value;
  const kw = filter.value.trim().toLowerCase();
  const list = base.filter((item) => matchDuration(item) && (!kw || `${item.title || ""} ${item.author || ""}`.toLowerCase().includes(kw)));
  if (sortKey.value === "title") list.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
  if (sortKey.value === "short") list.sort((a, b) => (seconds(a) || 1e9) - (seconds(b) || 1e9));
  if (sortKey.value === "long") list.sort((a, b) => seconds(b) - seconds(a));
  return list;
});
const durCounts = computed(() => {
  const base = tab.value === "favorites" ? props.favorites : results.value;
  const count = (k: DurKey) => base.filter((item) => matchDuration(item, k)).length;
  return { all: base.length, short: count("short"), mid: count("mid"), long: count("long") };
});
const allPicked = computed(() => visible.value.length > 0 && visible.value.every((item) => picked.value.has(idOf(item))));

// ---------- 收藏 ----------
function setFavorites(list: Music[]) { emit("update:favorites", list); }
function toggleFavorite(item: Music) {
  if (isFavorite(item)) {
    setFavorites(props.favorites.filter((f) => idOf(f) !== idOf(item)));
    flash(ut('k_e06fc8be5246', [item.title || ut('k_afb3c40c3929')]));
  } else {
    setFavorites([...props.favorites, { ...item, favoritedAt: Date.now() }]);
    flash(ut('k_58a71a831d47', [item.title || ut('k_afb3c40c3929')]));
  }
}
function togglePick(item: Music) {
  const next = new Set(picked.value);
  next.has(idOf(item)) ? next.delete(idOf(item)) : next.add(idOf(item));
  picked.value = next;
}
function togglePickAll() {
  picked.value = allPicked.value ? new Set() : new Set(visible.value.map(idOf));
}
function removePicked() {
  const n = picked.value.size;
  if (!n) return;
  setFavorites(props.favorites.filter((f) => !picked.value.has(idOf(f))));
  picked.value = new Set();
  flash(ut('k_9b6fa69f5361', [n]));
}
function favoriteAllResults() {
  const add = results.value.filter((item) => !isFavorite(item)).map((item) => ({ ...item, favoritedAt: Date.now() }));
  if (!add.length) return;
  setFavorites([...props.favorites, ...add]);
  flash(ut('k_debfba445cff', [add.length]));
}

// ---------- 搜索 ----------
async function search(text?: string) {
  const q = (text ?? query.value).trim();
  query.value = q;
  if (!props.connection) { error.value = ut('k_de4dc0dc4a5b'); return; }
  if (!q) { searchInput.value?.focus(); return; }
  searching.value = true;
  error.value = "";
  tab.value = "search";
  try {
    results.value = (await window.api.tiktokPublisher.music(q, props.connection)) || [];
    searched.value = q;
    history.value = [q, ...history.value.filter((h) => h !== q)].slice(0, 8);
    writeJson(HISTORY_KEY, history.value);
  } catch (e: any) {
    error.value = e?.message || String(e);
  } finally {
    searching.value = false;
  }
}
/** 所选账号当地正在热门的，按热度排 */
async function showTrending() {
  if (!props.connection) { error.value = ut('k_de4dc0dc4a5b'); return; }
  searching.value = true;
  error.value = "";
  tab.value = "search";
  try {
    results.value = (await window.api.tiktokPublisher.trendingMusic(props.connection)) || [];
    searched.value = ut('k_music_trending');
    sortKey.value = "recent";
    if (!results.value.length) error.value = ut('k_music_trending_empty');
  } catch (e: any) {
    error.value = e?.message || String(e);
  } finally {
    searching.value = false;
  }
}
function clearHistory() { history.value = []; writeJson(HISTORY_KEY, []); }

// ---------- 播放 ----------
function playUrl(item: Music) {
  return String(item?.play_url || item?.playUrl || item?.preview_url || item?.previewUrl || item?.audio_url || item?.audioUrl || item?.music_url || item?.musicUrl || item?.stream_url || item?.streamUrl || item?.url || "").trim();
}
/** TikTok 试听地址带签名，几小时后就 403；从链接里读出过期时间（读不出来就当没过期） */
function urlExpired(url: string) {
  const fromPath = url.match(/tiktokcdn(?:-[a-z]+)?\.com\/[0-9a-f]{32}\/([0-9a-f]{8})\//i);
  const fromQuery = url.match(/[?&](?:VExpiration|x-expires|expire|expires)=(\d{9,11})/i);
  const at = fromPath ? parseInt(fromPath[1], 16) : fromQuery ? Number(fromQuery[1]) : 0;
  return at > 0 && at * 1000 < Date.now() + 60_000;
}
/** 拿音乐页链接重新解析一次，换到新的试听地址，并写回收藏 */
async function refreshItem(item: Music): Promise<Music | null> {
  const connection = props.connection || props.connections[0]?.uid;
  if (!connection) return null;
  const list = (await window.api.tiktokPublisher.music(musicPageUrl(item), connection)) || [];
  const fresh = list.find((m: Music) => idOf(m) === idOf(item)) || list[0];
  if (!fresh || !playUrl(fresh)) return null;
  const merged: Music = { ...item, play_url: playUrl(fresh), ...(fresh.cover_url ? { cover_url: fresh.cover_url } : {}) };
  if (isFavorite(item)) setFavorites(props.favorites.map((f) => (idOf(f) === idOf(item) ? { ...f, play_url: merged.play_url, ...(fresh.cover_url ? { cover_url: fresh.cover_url } : {}) } : f)));
  results.value = results.value.map((r) => (idOf(r) === idOf(item) ? { ...r, play_url: merged.play_url } : r));
  brokenCovers.value.delete(idOf(item));
  return merged;
}
function stop() {
  audio?.pause();
  audio = null;
  isPlaying.value = false;
  loadingId.value = "";
}
async function play(item: Music) {
  const id = idOf(item);
  if (playing.value && idOf(playing.value) === id && audio) {
    if (audio.paused) { await audio.play().catch(() => undefined); } else { audio.pause(); }
    return;
  }
  stop();
  playing.value = item;
  current.value = 0;
  total.value = seconds(item);
  let url = playUrl(item);
  if (!url || urlExpired(url)) {
    loadingId.value = id;
    const fresh = await refreshItem(item).catch(() => null);
    if (playing.value !== item) return;
    loadingId.value = "";
    if (!fresh) { error.value = props.connection || props.connections.length ? ut('k_25325edd7a5b') : ut('k_1d447e5b75da'); return; }
    url = playUrl(fresh);
  }
  void startAudio(item, url, false);
}
async function startAudio(item: Music, url: string, retried: boolean) {
  const id = idOf(item);
  const el = new Audio(url);
  el.preload = "auto";
  el.volume = volume.value;
  el.muted = muted.value;
  audio = el;
  loadingId.value = id;
  el.addEventListener("timeupdate", () => { if (audio === el) current.value = el.currentTime; });
  el.addEventListener("loadedmetadata", () => { if (audio === el && Number.isFinite(el.duration)) total.value = el.duration; });
  el.addEventListener("play", () => { if (audio === el) isPlaying.value = true; });
  el.addEventListener("pause", () => { if (audio === el) isPlaying.value = false; });
  el.addEventListener("ended", () => { if (audio !== el) return; if (loop.value) { el.currentTime = 0; void el.play(); } else step(1, true); });
  el.addEventListener("error", () => {
    if (audio !== el) return;
    stop();
    if (retried) { error.value = ut('k_e0bbdd143906'); return; }
    // 地址可能刚过期：换一次新地址再试
    loadingId.value = id;
    void refreshItem(item).catch(() => null).then((fresh) => {
      if (playing.value !== item) return;
      loadingId.value = "";
      if (fresh) void startAudio(item, playUrl(fresh), true);
      else error.value = ut('k_25325edd7a5b');
    });
  });
  try {
    await el.play();
    error.value = "";
  } catch (e: any) {
    // 加载失败交给上面的 error 事件（会换新地址重试）
    if (audio === el && !el.error && e?.name !== "NotSupportedError") { error.value = e?.message || ut('k_2f63444ed8bf'); stop(); }
  } finally {
    if (audio === el && loadingId.value === id) loadingId.value = "";
  }
}
function step(dir: 1 | -1, auto = false) {
  const list = visible.value;
  if (!list.length) return;
  const at = playing.value ? list.findIndex((item) => idOf(item) === idOf(playing.value!)) : -1;
  const next = at + dir;
  if (auto && (next < 0 || next >= list.length)) { stop(); return; }
  void play(list[(next + list.length) % list.length]);
}
function seek(event: MouseEvent) {
  if (!audio || !total.value) return;
  const bar = event.currentTarget as HTMLElement;
  const rect = bar.getBoundingClientRect();
  audio.currentTime = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * total.value;
}
watch(volume, (v) => { if (audio) audio.volume = v; writeJson(VOLUME_KEY, v); });
watch(muted, (m) => { if (audio) audio.muted = m; });
const progress = computed(() => (total.value ? Math.min(100, (current.value / total.value) * 100) : 0));
const isRowPlaying = (item: Music) => isPlaying.value && playing.value && idOf(playing.value) === idOf(item);

// ---------- 其他操作 ----------
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function flash(text: string) {
  toast.value = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ""), 1800);
}
async function copyTitle(item: Music) {
  try { await navigator.clipboard.writeText(`${item.title || ""}${item.author ? ` - ${item.author}` : ""}`); flash(ut('k_69c8be84347c')); } catch { flash(ut('k_f2c6b5167b9a')); }
}
/** TikTok 音乐页链接：/music/<名称>-<ID>，名称部分不能为空，否则 TikTok 和 Creatok 都认不出 */
function musicPageUrl(item: Music) {
  const slug = String(item?.title || "").normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").toLowerCase().slice(0, 60).replace(/^-|-$/g, "");
  return `https://www.tiktok.com/music/${slug || "sound"}-${idOf(item)}`;
}
function tiktokUrl(item: Music) {
  const own = String(item?.share_url || item?.shareUrl || item?.music_page_url || "");
  return own.startsWith("http") ? own : musicPageUrl(item);
}
function openInTiktok(item: Music) {
  const url = tiktokUrl(item);
  const api = (window as any).api?.shell?.openExternal;
  if (api) void api(url); else window.open(url, "_blank", "noopener");
}
function apply(item: Music) {
  if (!props.targetCount) { error.value = ut('k_pub_pick_first'); return; }
  emit("apply", item);
  flash(ut('k_2e45d41f7280', [item.title || ut('k_afb3c40c3929'), props.targetCount]));
}
function random() {
  if (!props.favorites.length) { error.value = ut('k_37775e6ed1bf'); return; }
  emit("random");
}

// ---------- 打开 / 关闭 / 快捷键 ----------
function close() { stop(); playing.value = null; emit("close"); }
function onKey(event: KeyboardEvent) {
  if (!props.open) return;
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement || event.target instanceof HTMLTextAreaElement;
  if (event.key === "Escape") { event.preventDefault(); if (typing) (event.target as HTMLElement).blur(); else close(); return; }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); searchInput.value?.focus(); return; }
  if (typing) return;
  const list = visible.value;
  if (event.key === "/") { event.preventDefault(); searchInput.value?.focus(); }
  else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!list.length) return;
    focusIndex.value = Math.max(0, Math.min(list.length - 1, focusIndex.value + (event.key === "ArrowDown" ? 1 : -1)));
    void nextTick(() => listEl.value?.querySelector<HTMLElement>(`[data-index="${focusIndex.value}"]`)?.scrollIntoView({ block: "nearest" }));
  } else if (event.key === " " || event.key === "Enter") {
    event.preventDefault();
    const item = list[focusIndex.value];
    if (item) void play(item); else if (audio) void play(playing.value!);
  } else if (event.key.toLowerCase() === "f" && list[focusIndex.value]) toggleFavorite(list[focusIndex.value]);
  else if (event.key.toLowerCase() === "a" && list[focusIndex.value]) apply(list[focusIndex.value]);
  else if (event.key === "ArrowRight") step(1);
  else if (event.key === "ArrowLeft") step(-1);
}
watch(() => props.open, (open) => {
  if (open) {
    window.addEventListener("keydown", onKey);
    tab.value = props.favorites.length ? "favorites" : "search";
    error.value = "";
    if (!props.connection && props.connections.length === 1) emit("update:connection", props.connections[0].uid);
    void nextTick(() => { if (!props.favorites.length) searchInput.value?.focus(); });
  } else {
    window.removeEventListener("keydown", onKey);
    stop();
  }
}, { immediate: true });
watch([tab, filter, sortKey, durKey], () => { focusIndex.value = -1; picked.value = new Set(); });
watch(tab, (t) => { if (t === "search") manage.value = false; });
onBeforeUnmount(() => { window.removeEventListener("keydown", onKey); stop(); clearTimeout(toastTimer); });

const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: "recent", get label() { return ut('k_80e24a5c21ec') } }, { key: "title", get label() { return ut('k_605f15470e04') } }, { key: "short", get label() { return ut('k_af3534e07e50') } }, { key: "long", get label() { return ut('k_93714ffd1148') } },
];
const DURS: Array<{ key: DurKey; label: string }> = [
  { key: "all", get label() { return ut('k_778fc8f99453') } }, { key: "short", get label() { return ut('k_bbc0c686b29c') } }, { key: "mid", get label() { return ut('k_36500a353680') } }, { key: "long", get label() { return ut('k_e4e87bee1961') } },
];
const sortLabel = computed(() => SORTS.find((s) => s.key === sortKey.value)?.label || "");
function cycleSort() {
  const keys = SORTS.map((s) => s.key).filter((k) => tab.value === "favorites" || k !== "recent");
  const at = keys.indexOf(sortKey.value);
  sortKey.value = keys[(at + 1) % keys.length];
}
watch(tab, (t) => { if (t === "search" && sortKey.value === "recent") sortKey.value = "title"; if (t === "favorites") sortKey.value = "recent"; });
</script>

<template>
  <div v-if="open" class="vg-scope vg-backdrop" @click.self="close">
    <section class="vg-dialog mlib" role="dialog" aria-modal="true" aria-labelledby="mlib-title" data-testid="publisher-music-library">
      <!-- 头部 -->
      <header class="mlib__head">
        <div class="vg-dialog__title">
          <span class="vg-dialog__title-icon mlib__logo"><Library :size="20" /></span>
          <div>
            <h2 id="mlib-title">{{ ut('k_7f0ce475d821') }}</h2>
            <p>{{ ut('k_efcd65209695') }}</p>
          </div>
        </div>
        <div class="mlib__stats">
          <div><b>{{ favorites.length }}</b><span>{{ ut('k_d07cee786ae5') }}</span></div>
          <div><b>{{ clock(totalFavoriteSeconds) }}</b><span>{{ ut('k_f4893f3121e4') }}</span></div>
          <div><b>{{ targetCount }}</b><span>{{ ut('k_9600299ab8c9') }}</span></div>
        </div>
        <div class="mlib__head-actions">
          <button type="button" class="vg-icon-btn" :class="{ 'is-on': showKeys }" :title="ut('k_31e331076595')" @click="showKeys = !showKeys"><Keyboard :size="17" /></button>
          <button type="button" class="vg-icon-btn" :aria-label="ut('k_6c14bd7f6f9e')" :title="ut('k_4417ebbc634c')" @click="close"><X :size="18" /></button>
        </div>
      </header>

      <div v-if="showKeys" class="mlib__keys">
        <span><kbd>/</kbd><kbd>Ctrl K</kbd>{{ ut('k_f04090805c6e') }}</span>
        <span><kbd>↑</kbd><kbd>↓</kbd>{{ ut('k_70b208202ce5') }}</span>
        <span><kbd>{{ ut('k_816bea701de2') }}</kbd>{{ ut('k_d3cc62c36dd8') }}</span>
        <span><kbd>←</kbd><kbd>→</kbd>{{ ut('k_60b3ac606a44') }}</span>
        <span><kbd>F</kbd>{{ ut('k_d07cee786ae5') }}</span>
        <span><kbd>A</kbd>{{ ut('k_b6c90c850012') }}</span>
        <span><kbd>Esc</kbd>{{ ut('k_6c14bd7f6f9e') }}</span>
      </div>

      <!-- 搜索栏 -->
      <div class="mlib__search">
        <label class="mlib__account">
          <span>{{ ut('k_f6afab4f2d29') }}</span>
          <select class="vg-select" :value="connection" @change="emit('update:connection', ($event.target as HTMLSelectElement).value)">
            <option value="">{{ ut('k_452a46e510c3') }}</option>
            <option v-for="item in connections" :key="item.uid" :value="item.uid">{{ item.name || item.uid }}</option>
          </select>
        </label>
        <div class="mlib__query" :class="{ 'is-link': isLink }">
          <Link2 v-if="isLink" :size="16" />
          <Search v-else :size="16" />
          <input
            ref="searchInput"
            v-model="query"
            :placeholder="ut('k_2c0f6f1cf080')"
            @keydown.enter="search()"
          />
          <span v-if="isLink" class="vg-pill vg-pill--accent">{{ ut('k_6c7071b9256e') }}</span>
          <button v-if="query" type="button" class="mlib__clear" :title="ut('k_84fcd70d4280')" @click="query = ''; searchInput?.focus()"><X :size="14" /></button>
          <kbd v-else class="mlib__hint">/</kbd>
        </div>
        <button type="button" class="vg-btn vg-btn--primary mlib__go" :disabled="searching" @click="search()">
          <LoaderCircle v-if="searching" :size="15" class="vg-spin" /><Search v-else :size="15" />{{ ut('k_f04090805c6e') }}
        </button>
      </div>
      <div class="mlib__history">
        <button type="button" class="mlib__chip mlib__chip--hot" :disabled="searching" @click="showTrending"><Flame :size="13" />{{ ut('k_music_trending') }}</button>
        <Clock3 v-if="history.length" :size="13" />
        <button v-for="h in history" :key="h" type="button" class="mlib__chip" @click="search(h)">{{ h }}</button>
        <button v-if="history.length" type="button" class="mlib__chip-clear" @click="clearHistory">{{ ut('k_7b15e5e8e7bd') }}</button>
      </div>

      <!-- 标签 + 工具 -->
      <div class="mlib__bar">
        <div class="vg-tabs mlib__tabs">
          <button type="button" class="vg-tabs__btn" :class="{ 'is-active': tab === 'favorites' }" @click="tab = 'favorites'">
            <Heart :size="14" />{{ ut('k_93a41f509d6e') }}<span class="vg-count">{{ favorites.length }}</span>
          </button>
          <button type="button" class="vg-tabs__btn" :class="{ 'is-active': tab === 'search' }" @click="tab = 'search'">
            <Search :size="14" />{{ ut('k_2f17ec14763f') }}<span class="vg-count">{{ results.length }}</span>
          </button>
        </div>
        <div class="mlib__tools">
          <div class="vg-seg vg-seg--sm">
            <button v-for="d in DURS" :key="d.key" type="button" class="vg-seg__btn" :class="{ 'is-active': durKey === d.key }" @click="durKey = d.key">
              {{ d.label }}<small>{{ durCounts[d.key] }}</small>
            </button>
          </div>
          <div class="mlib__filter">
            <Search :size="13" />
            <input v-model="filter" :placeholder="ut('k_165b1c475577')" />
          </div>
          <button type="button" class="vg-btn vg-btn--sm" :title="ut('k_20a71ecb1369')" @click="cycleSort"><ArrowDownUp :size="14" />{{ sortLabel }}</button>
          <button v-if="tab === 'favorites' && favorites.length" type="button" class="vg-btn vg-btn--sm" :class="{ 'is-on': manage }" @click="manage = !manage; picked = new Set()">
            <CheckSquare :size="14" />{{ manage ? ut('k_33246f6a5e5b') : ut('k_4989b5cf9483') }}
          </button>
          <button v-if="tab === 'search' && results.length" type="button" class="vg-btn vg-btn--sm" @click="favoriteAllResults"><Heart :size="14" />{{ ut('k_a69928ae0c57') }}</button>
        </div>
      </div>

      <div v-if="manage" class="mlib__batch">
        <button type="button" class="mlib__pick-all" @click="togglePickAll">
          <CheckSquare v-if="allPicked" :size="15" /><Square v-else :size="15" />{{ ut('k_3e44b2a93338') }}
        </button>
        <span>{{ ut('k_0fad25479e7b', [picked.size]) }}</span>
        <button type="button" class="vg-btn vg-btn--sm mlib__danger" :disabled="!picked.size" @click="removePicked"><Trash2 :size="14" />{{ ut('k_ec5c56746af3') }}</button>
      </div>

      <div v-if="error" class="mlib__error"><span>{{ error }}</span><button type="button" @click="error = ''"><X :size="13" /></button></div>

      <!-- 列表 -->
      <div ref="listEl" class="mlib__list">
        <div v-if="searching && tab === 'search'" class="mlib__skeletons">
          <div v-for="n in 6" :key="n" class="mlib__skeleton" />
        </div>
        <template v-else-if="visible.length">
          <div class="mlib__row mlib__row--head">
            <span>#</span><span>{{ ut('k_afb3c40c3929') }}</span><span>{{ ut('k_29d0552d2e4c') }}</span><span class="mlib__right">{{ ut('k_f3ea6d345e2a') }}</span>
          </div>
          <div
            v-for="(item, index) in visible"
            :key="`${tab}-${item.id}`"
            :data-index="index"
            class="mlib__row"
            :class="{ 'is-focus': focusIndex === index, 'is-current': playing && String(playing.id) === String(item.id), 'is-picked': picked.has(String(item.id)) }"
            @click="focusIndex = index; manage && togglePick(item)"
            @dblclick="!manage && play(item)"
          >
            <span class="mlib__idx">
              <template v-if="manage"><CheckSquare v-if="picked.has(String(item.id))" :size="16" class="mlib__tick" /><Square v-else :size="16" /></template>
              <span v-else-if="isRowPlaying(item)" class="mlib__eq"><i /><i /><i /></span>
              <template v-else>{{ index + 1 }}</template>
            </span>
            <span class="mlib__track">
              <button type="button" class="mlib__cover" :title="isRowPlaying(item) ? ut('k_130448bce675') : ut('k_854b122ebcc8')" @click.stop="play(item)">
                <img v-if="hasCover(item)" :src="item.cover_url" alt="" @error="onCoverError(item)" />
                <Music2 v-else :size="18" />
                <span class="mlib__cover-play">
                  <LoaderCircle v-if="loadingId === String(item.id)" :size="18" class="vg-spin" />
                  <Pause v-else-if="isRowPlaying(item)" :size="18" />
                  <Play v-else :size="18" />
                </span>
              </button>
              <span class="mlib__meta">
                <strong :title="item.title">{{ item.title }}</strong>
                <small>{{ item.author || ut('k_9c5bde2a9e6b') }}</small>
              </span>
            </span>
            <span class="mlib__dur">{{ clock(seconds(item)) }}</span>
            <span class="mlib__actions" @click.stop>
              <button type="button" class="mlib__act" :title="ut('k_96cf63573699')" @click="copyTitle(item)"><Copy :size="15" /></button>
              <button type="button" class="mlib__act" :title="ut('k_9448cbec808d')" @click="openInTiktok(item)"><ExternalLink :size="15" /></button>
              <button type="button" class="mlib__act mlib__fav" :class="{ 'is-on': isFavorite(item) }" :title="isFavorite(item) ? ut('k_404794f31583') : ut('k_c93ae21dd70b')" @click="toggleFavorite(item)">
                <Heart :size="15" />
              </button>
              <button type="button" class="vg-btn vg-btn--sm mlib__apply" :disabled="!targetCount" :title="ut('k_91cb39452382', [targetCount])" @click="apply(item)">
                <Wand2 :size="14" />{{ ut('k_4562024ddec7') }}
              </button>
            </span>
          </div>
        </template>
        <div v-else class="vg-empty">
          <span class="vg-empty__icon"><Heart v-if="tab === 'favorites' && !favorites.length" :size="24" /><Music2 v-else :size="24" /></span>
          <template v-if="tab === 'favorites' && !favorites.length">
            <h3>{{ ut('k_c2b22eefe529') }}</h3>
            <p>{{ ut('k_34cd458e0709') }}</p>
            <button type="button" class="vg-btn vg-btn--primary vg-btn--sm" @click="tab = 'search'; searchInput?.focus()"><Search :size="14" />{{ ut('k_038cd4fcab5a') }}</button>
          </template>
          <template v-else-if="tab === 'search' && !searched">
            <h3>{{ ut('k_8f1f95f756ad') }}</h3>
            <p>{{ ut('k_3208ef6fd333') }}</p>
          </template>
          <template v-else>
            <h3>{{ ut('k_8643bddf281a') }}</h3>
            <p>{{ tab === "search" ? ut('k_ac8dc1c9ddcf', [searched]) : ut('k_8522dd1ae226') }}</p>
          </template>
        </div>
      </div>

      <!-- 播放条 + 底部操作 -->
      <footer class="mlib__foot">
        <div class="mlib__player" :class="{ 'is-idle': !playing }">
          <span class="mlib__player-cover">
            <img v-if="playing && hasCover(playing)" :src="playing.cover_url" alt="" />
            <Music2 v-else :size="16" />
          </span>
          <span class="mlib__player-meta">
            <strong>{{ playing?.title || ut('k_6084dff53853') }}</strong>
            <small>{{ playing ? playing.author || ut('k_9c5bde2a9e6b') : ut('k_45e27ed8e680') }}</small>
          </span>
          <div class="mlib__player-ctrl">
            <button type="button" class="mlib__act" :title="ut('k_142452937202')" :disabled="!visible.length" @click="step(-1)"><SkipBack :size="15" /></button>
            <button type="button" class="mlib__play" :disabled="!playing" :title="isPlaying ? ut('k_25a0b05365df') : ut('k_a40a5a2147c8')" @click="playing && play(playing)">
              <LoaderCircle v-if="playing && loadingId === String(playing.id)" :size="16" class="vg-spin" />
              <Pause v-else-if="isPlaying" :size="16" /><Play v-else :size="16" />
            </button>
            <button type="button" class="mlib__act" :title="ut('k_94ac09b63362')" :disabled="!visible.length" @click="step(1)"><SkipForward :size="15" /></button>
            <button type="button" class="mlib__act" :class="{ 'is-on': loop }" :title="ut('k_db1e1c1d17be')" @click="loop = !loop"><Repeat :size="15" /></button>
          </div>
          <div class="mlib__progress">
            <span>{{ clock(current) }}</span>
            <div class="mlib__track-bar" @click="seek"><i :style="{ width: `${progress}%` }" /></div>
            <span>{{ clock(total) }}</span>
          </div>
          <div class="mlib__volume">
            <button type="button" class="mlib__act" :title="muted ? ut('k_59bc75cad0d0') : ut('k_afdbd1ddecd8')" @click="muted = !muted"><VolumeX v-if="muted || !volume" :size="15" /><Volume2 v-else :size="15" /></button>
            <input v-model.number="volume" type="range" min="0" max="1" step="0.05" :style="{ '--v': `${volume * 100}%` }" />
          </div>
        </div>
        <div class="mlib__foot-actions">
          <span class="mlib__foot-hint">{{ targetCount ? ut('k_1ec9cd94f76b', [targetCount]) : ut('k_pub_pick_first') }}</span>
          <button type="button" class="vg-btn" @click="close">{{ ut('k_33246f6a5e5b') }}</button>
          <button type="button" class="vg-btn vg-btn--primary" :disabled="randomizing || !favorites.length || !targetCount" @click="random">
            <LoaderCircle v-if="randomizing" :size="15" class="vg-spin" /><Shuffle v-else :size="15" />{{ ut('k_da3c3e2dea48') }}
          </button>
        </div>
      </footer>

      <transition name="mlib-toast"><div v-if="toast" class="mlib__toast"><Check :size="14" />{{ toast }}</div></transition>
    </section>
  </div>
</template>

<style scoped>
.mlib { position: relative; max-width: 1040px; height: min(860px, 92vh); }
.mlib__head { display: flex; align-items: center; gap: 18px; padding: 18px 20px 14px; background: radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--vg-accent) 12%, transparent), transparent 55%); border-bottom: 1px solid var(--theme-divider); }
.mlib__head h2 { margin: 0 0 3px; font-size: 18px; font-weight: 800; }
.mlib__head p { font-size: 12px; color: var(--theme-text-muted); }
.mlib__logo { background: var(--km-panel); }
.mlib__stats { display: flex; gap: 6px; margin-left: auto; }
.mlib__stats > div { display: flex; flex-direction: column; align-items: center; min-width: 68px; padding: 6px 10px; border: 1px solid var(--theme-border); border-radius: var(--vg-radius-sm); background: var(--theme-panel-soft); }
.mlib__stats b { font-size: 16px; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--theme-text); }
.mlib__stats span { font-size: 12px; color: var(--theme-text-muted); }
.mlib__head-actions { display: flex; gap: 4px; }
.vg-icon-btn.is-on { color: var(--km-brand-text); background: var(--vg-accent-soft); }

.mlib__keys { display: flex; flex-wrap: wrap; gap: 6px 16px; padding: 9px 20px; font-size: 12px; color: var(--theme-text-muted); background: var(--theme-panel-soft); border-bottom: 1px solid var(--theme-divider); }
.mlib__keys span { display: inline-flex; align-items: center; gap: 4px; }
kbd { display: inline-flex; align-items: center; height: 18px; padding: 0 5px; border: 1px solid var(--theme-border-control); border-bottom-width: 2px; border-radius: 4px; background: var(--theme-control); color: var(--theme-text-secondary); font: 600 12px/1 ui-monospace, monospace; }

.mlib__search { display: flex; align-items: center; gap: 10px; padding: 14px 20px 8px; }
.mlib__account { display: flex; flex-direction: column; gap: 4px; width: 210px; flex-shrink: 0; }
.mlib__account span { font-size: 12px; color: var(--theme-text-muted); }
.mlib__account .vg-select { height: 40px; }
.mlib__query { flex: 1; display: flex; align-items: center; gap: 8px; height: 40px; margin-top: 19px; padding: 0 10px 0 12px; background: var(--theme-input); border: 1px solid var(--theme-border); border-radius: var(--vg-radius); color: var(--theme-text-muted); transition: border-color .15s, box-shadow .15s; }
.mlib__query:focus-within { border-color: var(--vg-accent); box-shadow: 0 0 0 3px var(--vg-accent-soft); }
.mlib__query.is-link { color: var(--km-brand-text); }
.mlib__query input { flex: 1; min-width: 0; height: 100%; border: 0; outline: none; background: transparent; color: var(--theme-text); font-size: 14px; }
.mlib__query input::placeholder { color: var(--theme-text-muted); }
.mlib__clear { display: inline-flex; padding: 4px; border: 0; border-radius: 50%; background: var(--theme-panel-soft); color: var(--theme-text-muted); cursor: pointer; }
.mlib__clear:hover { color: var(--theme-text); }
.mlib__go { height: 40px; margin-top: 19px; padding: 0 18px; }

.mlib__history { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 0 20px 8px; color: var(--theme-text-muted); }
.mlib__chip { height: 24px; max-width: 180px; padding: 0 10px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: 1px solid var(--theme-border); border-radius: 999px; background: var(--theme-panel-soft); color: var(--theme-text-secondary); font-size: 12px; cursor: pointer; }
.mlib__chip--hot { display: inline-flex; align-items: center; gap: 4px; color: var(--km-brand-text); }
.mlib__chip:hover { border-color: var(--vg-accent-line); color: var(--km-brand-text); }
.mlib__chip-clear { border: 0; background: none; color: var(--theme-text-muted); font-size: 12px; cursor: pointer; }
.mlib__chip-clear:hover { color: var(--vg-red); }

.mlib__bar { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; padding: 0 20px; border-bottom: 1px solid var(--theme-divider); }
.mlib__tabs { border-bottom: 0; overflow: visible; flex-shrink: 0; }
.mlib__tabs .vg-count { margin-left: 2px; }
.mlib__tools { display: flex; align-items: center; gap: 8px; padding-bottom: 7px; flex-wrap: wrap; justify-content: flex-end; }
.mlib__tools .vg-seg__btn small { font-size: 12px; opacity: .65; font-variant-numeric: tabular-nums; }
.mlib__tools .vg-btn.is-on { color: var(--km-brand-text); border-color: var(--vg-accent-line); background: var(--vg-accent-soft); }
.mlib__filter { display: flex; align-items: center; gap: 6px; height: 28px; width: 150px; padding: 0 9px; border: 1px solid var(--theme-border); border-radius: var(--vg-radius-sm); background: var(--theme-input); color: var(--theme-text-muted); }
.mlib__filter:focus-within { border-color: var(--vg-accent); }
.mlib__filter input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; color: var(--theme-text); font-size: 12px; }

.mlib__batch { display: flex; align-items: center; gap: 12px; padding: 8px 20px; font-size: 13px; color: var(--theme-text-secondary); background: var(--vg-accent-soft); border-bottom: 1px solid var(--vg-accent-line); }
.mlib__pick-all { display: inline-flex; align-items: center; gap: 6px; border: 0; background: none; color: var(--theme-text); font-size: 13px; cursor: pointer; }
.mlib__danger { margin-left: auto; }
.mlib__danger:hover:not(:disabled) { color: var(--vg-red) !important; border-color: var(--vg-red) !important; }

.mlib__error { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 10px 20px 0; padding: 8px 12px; border: 1px solid color-mix(in srgb, var(--vg-red) 40%, transparent); border-radius: var(--vg-radius-sm); background: color-mix(in srgb, var(--vg-red) 10%, transparent); color: var(--vg-red); font-size: 13px; }
.mlib__error button { display: inline-flex; border: 0; background: none; color: inherit; cursor: pointer; }

.mlib__list { flex: 1; min-height: 0; overflow-y: auto; padding: 6px 12px 10px; }
.mlib__row { display: grid; grid-template-columns: 40px minmax(0, 1fr) 64px 196px; align-items: center; gap: 10px; padding: 7px 8px; border: 1px solid transparent; border-radius: var(--vg-radius); cursor: default; transition: background .12s, border-color .12s; }
.mlib__row:not(.mlib__row--head):hover { background: var(--theme-panel-soft); }
.mlib__row.is-focus { border-color: var(--vg-accent-line); }
.mlib__row.is-current { background: var(--vg-accent-soft); }
.mlib__row.is-picked { background: color-mix(in srgb, var(--vg-accent) 8%, transparent); }
.mlib__row--head { position: sticky; top: 0; z-index: 1; padding-block: 6px; background: var(--theme-panel); color: var(--theme-text-muted); font-size: 12px; letter-spacing: .02em; border-bottom: 1px solid var(--theme-divider); border-radius: 0; }
.mlib__row--head > span:first-child { text-align: center; }
.mlib__right { text-align: right; padding-right: 4px; }
.mlib__idx { display: flex; justify-content: center; color: var(--theme-text-muted); font-size: 13px; font-variant-numeric: tabular-nums; }
.mlib__tick { color: var(--km-brand-text); }
.mlib__eq { display: inline-flex; align-items: flex-end; gap: 2px; height: 14px; }
.mlib__eq i { width: 3px; border-radius: 1px; background: var(--vg-accent); animation: mlib-eq .9s ease-in-out infinite; }
.mlib__eq i:nth-child(2) { animation-delay: -.3s; }
.mlib__eq i:nth-child(3) { animation-delay: -.6s; }
@keyframes mlib-eq { 0%, 100% { height: 4px; } 50% { height: 14px; } }

.mlib__track { display: flex; align-items: center; gap: 12px; min-width: 0; }
.mlib__cover { position: relative; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center; width: 46px; height: 46px; padding: 0; overflow: hidden; border: 1px solid var(--theme-border); border-radius: 8px; background: var(--km-raised); color: var(--km-brand-text); cursor: pointer; }
.mlib__cover img { width: 100%; height: 100%; object-fit: cover; }
.mlib__cover-play { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, .5); color: #fff; opacity: 0; transition: opacity .15s; }
.mlib__row:hover .mlib__cover-play, .mlib__row.is-current .mlib__cover-play { opacity: 1; }
.mlib__meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.mlib__meta strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 650; color: var(--theme-text); }
.mlib__row.is-current .mlib__meta strong { color: var(--km-brand-text); }
.mlib__meta small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--theme-text-muted); }
.mlib__dur { font-size: 13px; color: var(--theme-text-secondary); font-variant-numeric: tabular-nums; }

.mlib__actions { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
.mlib__act { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--theme-text-muted); cursor: pointer; transition: all .15s; }
.mlib__act:hover:not(:disabled) { color: var(--theme-text); background: var(--theme-control); border-color: var(--theme-border); }
.mlib__act:disabled { opacity: .35; cursor: not-allowed; }
.mlib__act.is-on { color: var(--km-brand-text); }
.mlib__actions .mlib__act:not(.mlib__fav) { opacity: 0; }
.mlib__row:hover .mlib__actions .mlib__act, .mlib__row.is-focus .mlib__actions .mlib__act { opacity: 1; }
.mlib__fav.is-on { color: var(--km-brand-text); background: var(--vg-accent-soft); }
.mlib__fav.is-on svg { fill: currentColor; }
.mlib__apply { margin-left: 4px; }

.mlib__skeletons { display: flex; flex-direction: column; gap: 8px; padding: 8px; }
.mlib__skeleton { height: 56px; border-radius: var(--vg-radius); background: linear-gradient(90deg, var(--theme-panel-soft) 25%, color-mix(in srgb, var(--theme-text) 6%, var(--theme-panel-soft)) 50%, var(--theme-panel-soft) 75%); background-size: 200% 100%; animation: mlib-shimmer 1.2s linear infinite; }
@keyframes mlib-shimmer { to { background-position: -200% 0; } }

.mlib__foot { border-top: 1px solid var(--theme-divider); background: var(--theme-panel-soft); }
.mlib__player { display: grid; grid-template-columns: 40px minmax(120px, 200px) auto minmax(160px, 1fr) 130px; align-items: center; gap: 14px; padding: 10px 20px; border-bottom: 1px solid var(--theme-divider); }
.mlib__player.is-idle { opacity: .7; }
.mlib__player-cover { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; overflow: hidden; border-radius: 8px; background: var(--vg-accent-soft); color: var(--km-brand-text); }
.mlib__player-cover img { width: 100%; height: 100%; object-fit: cover; }
.mlib__player-meta { display: flex; flex-direction: column; min-width: 0; }
.mlib__player-meta strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; }
.mlib__player-meta small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--theme-text-muted); }
.mlib__player-ctrl { display: flex; align-items: center; gap: 4px; }
.mlib__play { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border: 0; border-radius: 50%; background: var(--vg-accent); color: var(--theme-on-accent); cursor: pointer; transition: filter .15s, transform .15s; }
.mlib__play:hover:not(:disabled) { filter: brightness(1.08); transform: scale(1.05); }
.mlib__play:disabled { opacity: .4; cursor: not-allowed; }
.mlib__progress { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--theme-text-muted); font-variant-numeric: tabular-nums; }
.mlib__track-bar { position: relative; flex: 1; height: 5px; border-radius: 999px; background: var(--theme-border); cursor: pointer; }
.mlib__track-bar:hover { height: 7px; }
.mlib__track-bar i { position: absolute; inset: 0 auto 0 0; border-radius: inherit; background: var(--vg-accent); }
.mlib__volume { display: flex; align-items: center; gap: 6px; }
.mlib__volume input { flex: 1; min-width: 0; height: 4px; appearance: none; border-radius: 999px; background: linear-gradient(to right, var(--vg-accent) var(--v), var(--theme-border) var(--v)); cursor: pointer; }
.mlib__volume input::-webkit-slider-thumb { appearance: none; width: 12px; height: 12px; border-radius: 50%; background: var(--theme-text); }
.mlib__foot-actions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; padding: 12px 20px; }
.mlib__foot-hint { margin-right: auto; font-size: 12px; color: var(--theme-text-muted); }

.mlib__toast { position: absolute; left: 50%; bottom: 128px; transform: translateX(-50%); display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border: 1px solid var(--vg-accent-line); border-radius: 999px; background: var(--theme-panel); box-shadow: var(--theme-shadow-float); color: var(--theme-text); font-size: 13px; pointer-events: none; }
.mlib__toast svg { color: var(--km-brand-text); }
.mlib-toast-enter-active, .mlib-toast-leave-active { transition: opacity .2s, transform .2s; }
.mlib-toast-enter-from, .mlib-toast-leave-to { opacity: 0; transform: translate(-50%, 6px); }

@media (max-width: 860px) {
  .mlib__stats { display: none; }
  .mlib__search { flex-wrap: wrap; }
  .mlib__account { width: 100%; }
  .mlib__query, .mlib__go { margin-top: 0; }
  .mlib__bar { flex-direction: column; align-items: stretch; }
  .mlib__row { grid-template-columns: 32px minmax(0, 1fr) 120px; }
  .mlib__dur, .mlib__row--head > span:nth-child(3) { display: none; }
  .mlib__actions .mlib__act:not(.mlib__fav) { display: none; }
  .mlib__player { grid-template-columns: 40px minmax(0, 1fr) auto; }
  .mlib__progress { grid-column: 1 / -1; }
  .mlib__volume { display: none; }
  .mlib__foot-hint { display: none; }
}
</style>
