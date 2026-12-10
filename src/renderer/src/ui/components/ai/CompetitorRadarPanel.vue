<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ExternalLink, Flame, Loader2, Plus, Radar, RefreshCw, Trash2, Wand2, X } from 'lucide-vue-next'
import {
  BREAKOUT_RULES,
  RADAR_PLATFORMS,
  formatCount,
  radarAuthorName,
  radarMetricLabel,
  radarMetricValue,
  radarPlatformOf,
  videoUrl,
  type RadarBreakout,
  type RadarCompetitor,
  type RadarPlatform,
  type RadarVideo,
} from '../../../../../shared/competitorRadar'
import SourcingCostBar from '../../views/product-research/sourcing/SourcingCostBar.vue'
import RadarSearchView from './radar/RadarSearchView.vue'
import RadarTrendsView from './radar/RadarTrendsView.vue'
import { useRadarClone } from './radar/useRadarClone'
import './radar/radar.css'

/**
 * 竞品雷达，三块：盯账号（TikTok / 抖音 / 小红书）、搜爆款视频、看趋势。
 * 效果图 docs/mockups/content-radar-v1.html。抖音、小红书和搜索、话题走 JustOneAPI 云端网关，按次扣点。
 */
const emit = defineEmits<{ findSource: [keyword: string] }>()

type View = 'watch' | 'search' | 'trends'
const view = ref<View>('watch')
const competitors = ref<RadarCompetitor[]>([])
const breakouts = ref<RadarBreakout[]>([])
const lastRunAt = ref<number | undefined>()
const platform = ref<RadarPlatform>('tiktok')
const handle = ref('')
const note = ref('')
const busy = ref('')
const error = ref('')
const costTick = ref(0)
const searchPreset = ref<{ keyword: string; platform: 'tiktok' | 'douyin'; at: number } | null>(null)
const { products, productFor, loadProducts, cloneIt } = useRadarClone()
let unsubscribe: (() => void) | null = null

const VIEWS: Array<{ key: View; label: string; hint: string; isNew?: boolean }> = [
  { key: 'watch', label: '盯账号', hint: '盯住竞品账号，哪条视频跑得比它平时好很多就提醒你' },
  { key: 'search', label: '搜爆款视频', hint: '输入你卖的品类，看看各平台最近卖这个的视频哪些最火', isNew: true },
  { key: 'trends', label: '看趋势', hint: '看现在大家在刷什么，再决定做什么货、拍什么视频', isNew: true },
]
const viewHint = computed(() => VIEWS.find((item) => item.key === view.value)?.hint || '')
const platformInfo = computed(() => RADAR_PLATFORMS.find((item) => item.key === platform.value)!)
const watched = computed(() => competitors.value.map((item) => item.handle))
const short = (handleOrVideo: { handle: string; platform?: RadarPlatform }) => RADAR_PLATFORMS.find((item) => item.key === (handleOrVideo.platform || radarPlatformOf(handleOrVideo.handle)))!

const clean = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const ago = (at?: number) => {
  if (!at) return '还没查过'
  const minutes = Math.round((Date.now() - at) / 60_000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} 小时前` : `${Math.round(hours / 24)} 天前`
}
const age = (at: number) => {
  const hours = Math.max(1, Math.round((Date.now() - at) / 3600_000))
  return hours < 48 ? `${hours} 小时前发` : `${Math.round(hours / 24)} 天前发`
}
const hasCompetitors = computed(() => competitors.value.length > 0)
const paidCount = computed(() => competitors.value.filter((item) => radarPlatformOf(item.handle) !== 'tiktok').length)

function apply(state: { competitors: RadarCompetitor[]; breakouts: RadarBreakout[]; lastRunAt?: number }) {
  competitors.value = state.competitors
  breakouts.value = state.breakouts
  lastRunAt.value = state.lastRunAt
}
async function load() {
  try {
    apply(await window.api.contentHub.radarState())
  } catch (cause) {
    error.value = clean(cause)
  }
}
async function run(key: string, action: () => Promise<any>) {
  busy.value = key
  error.value = ''
  try {
    const state = await action()
    if (state?.competitors) apply(state)
  } catch (cause) {
    error.value = clean(cause)
  } finally {
    busy.value = ''
  }
}
const add = () => run('add', async () => {
  const state = await window.api.contentHub.radarAdd({ handle: handle.value, note: note.value, platform: platform.value })
  handle.value = ''
  note.value = ''
  return state
})
const remove = (h: string) => run(`rm:${h}`, () => window.api.contentHub.radarRemove(h))
const refresh = () => run('refresh', async () => {
  const state = await window.api.contentHub.radarRefresh()
  costTick.value += 1
  return state
})
const dismiss = (id: string) => run(`dismiss:${id}`, () => window.api.contentHub.radarDismiss(id))
const openVideo = (video: RadarVideo) => void window.api.shell.openExternal(videoUrl(video))
const cloneBreakout = (video: RadarBreakout) => run(`clone:${video.id}`, () => cloneIt(video))

/** 搜索结果里「盯这个号」 */
async function follow(video: RadarVideo) {
  error.value = ''
  try {
    apply(await window.api.contentHub.radarAdd({ handle: video.handle, platform: video.platform || 'tiktok', nickname: video.author }))
  } catch (cause) {
    error.value = clean(cause)
    view.value = 'watch'
  }
}

/** 趋势里「搜视频」：跳到搜爆款视频并搜这个词 */
function searchVideos(platformKey: 'tiktok' | 'douyin', keyword: string) {
  searchPreset.value = { keyword, platform: platformKey, at: Date.now() }
  view.value = 'search'
}

onMounted(async () => {
  await load()
  void loadProducts()
  unsubscribe = window.api.contentHub.onChanged((event: any) => { if (event?.kind === 'radar') void load() })
})
onBeforeUnmount(() => unsubscribe?.())
</script>

<template>
  <section class="cr" data-testid="competitor-radar">
    <SourcingCostBar :tick="costTick" title="数据费用" note="和挑货源共用一个账单 · 搜视频、看话题、读抖音/小红书账号约 ¥0.10/次，重复读取免费" />
    <div class="cr-views">
      <div class="cr-seg">
        <button v-for="item in VIEWS" :key="item.key" :class="{ 'is-on': view === item.key }" :data-testid="`radar-view-${item.key}`" @click="view = item.key">
          {{ item.label }}<em v-if="item.isNew">新</em>
        </button>
      </div>
      <p>{{ viewHint }}</p>
    </div>

    <template v-if="view === 'watch'">
      <div class="vg-card cr__intro">
        <div class="cr__intro-head">
          <span class="cr__icon"><Radar :size="20" /></span>
          <div>
            <strong>竞品爆款雷达</strong>
            <small>每 6 小时看一次竞品最近的视频。哪条 {{ BREAKOUT_RULES.maxAgeDays }} 天内发的、又是它平时 {{ BREAKOUT_RULES.multiple }} 倍以上（TikTok 看播放 ≥ {{ formatCount(BREAKOUT_RULES.minPlays) }}，抖音、小红书拿不到播放数，看点赞 ≥ {{ formatCount(BREAKOUT_RULES.minLikes) }}），就提醒你，可以一键下载原视频照着复刻。</small>
          </div>
          <button type="button" class="vg-btn vg-btn--sm" :disabled="!hasCompetitors || busy === 'refresh'" data-testid="radar-refresh" @click="refresh">
            <Loader2 v-if="busy === 'refresh'" :size="14" class="cr__spin" /><RefreshCw v-else :size="14" />立即刷新
          </button>
        </div>
        <form class="cr__add" @submit.prevent="add">
          <div class="cr-seg cr-seg--sm">
            <button v-for="item in RADAR_PLATFORMS" :key="item.key" type="button" :class="{ 'is-on': platform === item.key }" :data-testid="`radar-platform-${item.key}`" @click="platform = item.key">
              <i class="cr-pf" :class="`cr-pf--${item.key}`">{{ item.short }}</i>{{ item.label }}
            </button>
          </div>
          <input v-model="handle" class="vg-input vg-input--sm" :placeholder="platformInfo.placeholder" data-testid="radar-handle" />
          <input v-model="note" class="vg-input vg-input--sm cr__note" placeholder="备注（可选），比如 同款耳环店" />
          <button type="submit" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!handle.trim() || busy === 'add'" data-testid="radar-add"><Plus :size="14" />加入雷达</button>
        </form>
        <div v-if="hasCompetitors" class="cr__chips">
          <span v-for="item in competitors" :key="item.handle" class="cr__chip" :class="{ 'is-error': item.error }" :title="item.error || `上次查看：${ago(item.lastCheckedAt)}`" :data-testid="`radar-competitor-${item.handle}`">
            <i class="cr-pf" :class="`cr-pf--${short(item).key}`">{{ short(item).short }}</i>
            {{ radarAuthorName(item) }}<small v-if="item.note"> · {{ item.note }}</small><small v-if="item.followers"> · {{ formatCount(item.followers) }} 粉</small><small v-if="item.error" class="cr__chip-error"> · 读取失败</small>
            <button type="button" class="cr__chip-x" :aria-label="`移除 ${radarAuthorName(item)}`" @click="remove(item.handle)"><Trash2 :size="11" /></button>
          </span>
        </div>
        <small class="vg-muted cr__meta">
          {{ hasCompetitors ? `上次刷新：${ago(lastRunAt)}` : '先加几个竞品账号。' }}
          电脑开着时由电脑每 6 小时查一次：TikTok 账号用电脑上的 TikHub 密钥（没填就走数据网关），抖音、小红书每个账号约 ¥0.10/次{{ paidCount ? `（现在 ${paidCount} 个，一个月约 ¥${(paidCount * 3).toFixed(0)}）` : '' }}。电脑关着时在网页 / 手机上点「立即刷新」由服务器读，每个账号约 ¥0.10/次。账号列表各端同步。
        </small>
        <p v-if="error" class="cr__error" data-testid="radar-error">{{ error }}</p>
      </div>

      <div v-if="breakouts.length" class="cr__grid">
        <article v-for="video in breakouts" :key="video.id" class="vg-card cr__video" :data-testid="`radar-breakout-${video.id}`">
          <div class="cr__cover">
            <img v-if="video.cover" :src="video.cover" alt="" loading="lazy" referrerpolicy="no-referrer" />
            <span class="cr__multiple"><Flame :size="12" />{{ video.multiple }}×</span>
            <i class="cr-pf cr__pf" :class="`cr-pf--${short(video).key}`">{{ short(video).short }}</i>
          </div>
          <div class="cr__body">
            <strong>{{ radarAuthorName(video) }}</strong>
            <p class="cr__desc">{{ video.desc || '（没有文案）' }}</p>
            <small class="vg-muted">{{ radarMetricLabel(video) }} {{ formatCount(radarMetricValue(video)) }} · 平时约 {{ formatCount(video.baseline) }}<template v-if="radarMetricLabel(video) === '播放'"> · 赞 {{ formatCount(video.likes) }}</template> · {{ age(video.createdAt) }}</small>
            <select v-if="!video.isImage" :value="productFor[video.id] || ''" class="vg-select vg-select--sm cr__product" @change="productFor[video.id] = ($event.target as HTMLSelectElement).value">
              <option value="">复刻成哪个商品？（可以之后再选）</option>
              <option v-for="product in products" :key="product.id" :value="product.id">{{ product.name }}</option>
            </select>
            <div class="cr__actions">
              <button v-if="!video.isImage" type="button" class="vg-btn vg-btn--xs vg-btn--primary" :disabled="Boolean(busy)" :data-testid="`radar-clone-${video.id}`" @click="cloneBreakout(video)">
                <Loader2 v-if="busy === `clone:${video.id}`" :size="12" class="cr__spin" /><Wand2 v-else :size="12" />一键复刻
              </button>
              <button type="button" class="vg-btn vg-btn--xs" @click="openVideo(video)"><ExternalLink :size="12" />{{ video.isImage ? '看灵感' : '打开' }}</button>
              <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" :disabled="Boolean(busy)" @click="dismiss(video.id)"><X :size="12" />忽略</button>
            </div>
          </div>
        </article>
      </div>
      <p v-else-if="hasCompetitors" class="vg-muted cr__empty">暂时没有发现爆款。竞品一有视频跑得比平时好很多，这里就会出现，并弹通知。</p>
    </template>

    <RadarSearchView v-else-if="view === 'search'" :watched="watched" :preset="searchPreset" @spent="costTick++" @follow="follow" />
    <p v-if="view === 'search' && error" class="cr__error">{{ error }}</p>

    <RadarTrendsView v-if="view === 'trends'" @spent="costTick++" @search-videos="searchVideos" @find-source="(keyword) => emit('findSource', keyword)" />
  </section>
</template>

<style scoped>
.cr { display: flex; flex-direction: column; gap: 14px; }
.cr__intro { display: flex; flex-direction: column; gap: 10px; }
.cr__intro-head { display: flex; align-items: flex-start; gap: 12px; }
.cr__intro-head > div { flex: 1; display: flex; flex-direction: column; gap: 4px; }
.cr__intro-head strong { font-size: 14px; color: var(--theme-text); }
.cr__intro-head small { font-size: 12px; color: var(--theme-text-muted); line-height: 1.6; }
.cr__icon { width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center; border-radius: 10px; background: var(--vg-accent-soft); color: var(--vg-accent); flex-shrink: 0; }
.cr__add { display: flex; gap: 8px; align-items: center; }
.cr__add .vg-input { flex: 1; }
.cr__note { max-width: 240px; }
.cr__chips { display: flex; flex-wrap: wrap; gap: 6px; }
.cr__chip { display: inline-flex; align-items: center; gap: 5px; padding: 4px 6px 4px 6px; border: 1px solid var(--theme-border); border-radius: 999px; background: var(--theme-panel-soft); font-size: 12px; color: var(--theme-text); }
.cr__chip small { color: var(--theme-text-muted); }
.cr__chip.is-error { border-color: var(--vg-red); }
.cr__chip-error { color: var(--vg-red) !important; }
.cr__chip-x { display: inline-flex; padding: 3px; margin-left: 2px; border: 0; border-radius: 50%; background: transparent; color: var(--theme-text-muted); cursor: pointer; }
.cr__chip-x:hover { color: var(--vg-red); }
.cr__meta { font-size: 11.5px; line-height: 1.6; }
.cr__error { margin: 0; font-size: 12px; color: var(--vg-red); }
.cr__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; }
.cr__video { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 12px; padding: 12px; }
.cr__cover { position: relative; width: 96px; height: 170px; border-radius: 8px; overflow: hidden; background: var(--theme-panel-soft); }
.cr__cover img { width: 100%; height: 100%; object-fit: cover; }
.cr__multiple { position: absolute; left: 6px; top: 6px; display: inline-flex; align-items: center; gap: 2px; padding: 2px 6px; border-radius: 999px; background: rgba(220, 60, 40, 0.92); color: #fff; font-size: 11px; font-weight: 700; }
.cr__pf { position: absolute; left: 6px; bottom: 6px; }
.cr__body { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.cr__body strong { font-size: 13px; color: var(--theme-text); }
.cr__desc { margin: 0; font-size: 12.5px; color: var(--theme-text); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.cr__body small { font-size: 11.5px; }
.cr__product { width: 100%; }
.cr__actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: auto; }
.cr__empty { margin: 0; font-size: 12.5px; }
.cr__spin { animation: cr-spin 1s linear infinite; }
@media (max-width: 760px) { .cr__add { flex-direction: column; align-items: stretch; } .cr__note { max-width: none; } }
</style>
