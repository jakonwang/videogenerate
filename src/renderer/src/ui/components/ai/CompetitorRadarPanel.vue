<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Ellipsis, ExternalLink, Flame, Info, Loader2, Plus, Radar, RefreshCw, Trash2, Wand2, X } from 'lucide-vue-next'
import {
  BREAKOUT_RULES,
  RADAR_PLATFORMS,
  formatCount,
  radarAuthorName,
  radarErrorText,
  radarMetricLabel,
  radarMetricValue,
  radarPlatformOf,
  radarProfileUrl,
  videoUrl,
  type RadarBreakout,
  type RadarCompetitor,
  type RadarPlatform,
  type RadarVideo,
} from '../../../../../shared/competitorRadar'
import PrPageHead from '../../views/product-research/PrPageHead.vue'
import { vFloatMenu } from '../../views/product-research/floatMenu'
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

const VIEWS: Array<{ key: View; label: string; isNew?: boolean }> = [
  { key: 'watch', label: '盯账号' },
  { key: 'search', label: '搜爆款视频', isNew: true },
  { key: 'trends', label: '看趋势', isNew: true },
]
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
const loaded = ref(false)
/** 添加账号的表单：点「添加账号」才展开；一个账号都没有时直接展开 */
const adding = ref(false)
const formOpen = computed(() => adding.value || (loaded.value && !hasCompetitors.value))
const showRules = ref(false)
const menuFor = ref('')
/** 读取失败的排前面；账号多时先显示几个，免得把爆款视频挤到下面 */
const FOLD = 5
const showAll = ref(false)
const sorted = computed(() => [...competitors.value].sort((a, b) => Number(Boolean(b.error)) - Number(Boolean(a.error))))
const shown = computed(() => (showAll.value ? sorted.value : sorted.value.slice(0, FOLD)))
const breakoutCount = (h: string) => breakouts.value.filter((video) => video.handle === h).length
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
  } finally {
    loaded.value = true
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
  adding.value = true
  return state
})
const remove = (h: string) => run(`rm:${h}`, () => window.api.contentHub.radarRemove(h))
const refresh = () => run('refresh', async () => {
  const state = await window.api.contentHub.radarRefresh()
  costTick.value += 1
  return state
})
/** 只重读这一个账号 */
const retry = (h: string) => run(`retry:${h}`, async () => {
  const state = await window.api.contentHub.radarRefresh(h)
  costTick.value += 1
  return state
})
const openProfile = (h: string) => void window.api.shell.openExternal(radarProfileUrl(h))
function openAdd() {
  view.value = 'watch'
  adding.value = !formOpen.value
}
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
    <div class="sp-card">
      <PrPageHead :icon="Radar" title="对手监控" desc="盯账号，视频爆了提醒你" tone="blue">
        <SourcingCostBar :tick="costTick" note="和挑货源共用一个账单 · 搜视频、看话题、读抖音/小红书账号约 ¥0.10/次，重复读取免费" />
        <button class="prd-btn prd-btn--primary" data-testid="radar-add-open" @click="openAdd"><Plus :size="15" />添加账号</button>
      </PrPageHead>
      <div class="spr-tools">
        <button v-for="item in VIEWS" :key="item.key" class="sp-chip" :class="{ 'is-on': view === item.key }" :data-testid="`radar-view-${item.key}`" @click="view = item.key">
          {{ item.label }}<em v-if="item.isNew" class="cr-new">新</em>
        </button>
        <div v-if="view === 'watch'" class="sp-bar__r">
          <span v-if="hasCompetitors" class="sp-muted">上次刷新：{{ ago(lastRunAt) }}</span>
          <button class="prd-btn prd-btn--outline prd-btn--sm" :aria-expanded="showRules" @click="showRules = !showRules"><Info :size="13" />规则说明</button>
          <button class="prd-btn prd-btn--outline prd-btn--sm" :disabled="!hasCompetitors || busy === 'refresh'" data-testid="radar-refresh" @click="refresh">
            <Loader2 v-if="busy === 'refresh'" :size="13" class="cr__spin" /><RefreshCw v-else :size="13" />立即刷新
          </button>
        </div>
      </div>

      <template v-if="view === 'watch'">
        <div v-if="showRules" class="cr__rules">
          <p><b>什么算爆款：</b>{{ BREAKOUT_RULES.maxAgeDays }} 天内发的，又是这个账号平时 {{ BREAKOUT_RULES.multiple }} 倍以上。TikTok 看播放（至少 {{ formatCount(BREAKOUT_RULES.minPlays) }}），抖音、小红书拿不到播放数，看点赞（至少 {{ formatCount(BREAKOUT_RULES.minLikes) }}）。</p>
          <p><b>多久查一次：</b>电脑开着时每 6 小时自动查一次。电脑关着时，在网页或手机上点「立即刷新」由服务器读。账号列表各端同步。</p>
          <p><b>花多少钱：</b>TikTok 账号用电脑上的 TikHub 密钥，没填就走数据网关；抖音、小红书每个账号约 ¥0.10 一次{{ paidCount ? `（现在 ${paidCount} 个，一个月约 ¥${(paidCount * 3).toFixed(0)}）` : '' }}；由服务器读时每个账号约 ¥0.10 一次。</p>
        </div>

        <form v-if="formOpen" class="cr__add" @submit.prevent="add">
          <div class="cr-seg cr-seg--sm">
            <button v-for="item in RADAR_PLATFORMS" :key="item.key" type="button" :class="{ 'is-on': platform === item.key }" :data-testid="`radar-platform-${item.key}`" @click="platform = item.key">
              <i class="cr-pf" :class="`cr-pf--${item.key}`">{{ item.short }}</i>{{ item.label }}
            </button>
          </div>
          <input v-model="handle" class="prd-input prd-input--sm cr__handle" :placeholder="platformInfo.placeholder" data-testid="radar-handle" />
          <input v-model="note" class="prd-input prd-input--sm cr__note" placeholder="备注（可选），比如 同款耳环店" />
          <button type="submit" class="prd-btn prd-btn--soft prd-btn--sm" :disabled="!handle.trim() || busy === 'add'" data-testid="radar-add"><Loader2 v-if="busy === 'add'" :size="13" class="cr__spin" /><Plus v-else :size="13" />加入</button>
          <button v-if="hasCompetitors" type="button" class="prd-icon-btn" title="收起" aria-label="收起" @click="adding = false"><X :size="15" /></button>
        </form>
        <p v-if="error" class="cr__error cr__error--in" data-testid="radar-error">{{ error }}</p>

        <div v-if="loaded && !hasCompetitors" class="spr-empty">还没有盯任何账号，把对手的账号或主页链接贴到上面</div>
        <div v-if="hasCompetitors" class="spr-group">
          <div v-for="item in shown" :key="item.handle" class="spr-run cr__row" :data-testid="`radar-competitor-${item.handle}`">
            <i class="cr-pf cr-pf--lg" :class="`cr-pf--${short(item).key}`" :title="short(item).label">{{ short(item).short }}</i>
            <div class="spr-name">
              <b><button :title="`打开 ${radarAuthorName(item)} 的主页`" @click="openProfile(item.handle)">{{ radarAuthorName(item) }}</button></b>
              <small><span>{{ [item.followers ? `${formatCount(item.followers)} 粉` : '', item.note].filter(Boolean).join(' · ') || short(item).label }}</span></small>
            </div>
            <div class="spr-result" :class="{ 'is-wrap': item.error }">
              <template v-if="item.error"><b class="is-red">读取失败</b><small :title="item.error" data-testid="radar-account-error">{{ radarErrorText(item.error) }}</small></template>
              <template v-else-if="!item.lastCheckedAt"><b class="is-muted">还没读过</b><small>点「立即刷新」读一次</small></template>
              <template v-else-if="breakoutCount(item.handle)"><b class="is-green">发现 {{ breakoutCount(item.handle) }} 条爆款</b><small>在下面看视频</small></template>
              <template v-else><b class="is-muted">暂时没有爆款</b><small>有了会提醒你</small></template>
            </div>
            <div class="spr-when"><span>{{ ago(item.lastCheckedAt) }}</span><small>上次查看</small></div>
            <div class="spr-acts">
              <button v-if="item.error" class="prd-btn prd-btn--soft prd-btn--sm" :disabled="Boolean(busy)" data-testid="radar-retry" @click="retry(item.handle)"><Loader2 v-if="busy === `retry:${item.handle}`" :size="13" class="cr__spin" /><RefreshCw v-else :size="13" />重试</button>
              <button v-else class="prd-btn prd-btn--outline prd-btn--sm" @click="openProfile(item.handle)"><ExternalLink :size="13" />看主页</button>
              <div class="prd-menu-wrap">
                <button class="prd-icon-btn" title="更多" aria-label="更多" @click="menuFor = menuFor === item.handle ? '' : item.handle"><Ellipsis :size="16" /></button>
                <template v-if="menuFor === item.handle">
                  <div class="spr-mask" @click="menuFor = ''" />
                  <div v-float-menu class="prd-menu">
                    <button v-if="item.error" @click="menuFor = ''; openProfile(item.handle)"><ExternalLink :size="14" />看主页</button>
                    <button v-else :disabled="Boolean(busy)" @click="menuFor = ''; retry(item.handle)"><RefreshCw :size="14" />只刷新这个账号</button>
                    <button class="danger" @click="menuFor = ''; remove(item.handle)"><Trash2 :size="14" />不再盯这个账号</button>
                  </div>
                </template>
              </div>
            </div>
          </div>
          <button v-if="sorted.length > FOLD" class="cr__more" @click="showAll = !showAll">{{ showAll ? '收起' : `还有 ${sorted.length - FOLD} 个账号，全部显示` }}</button>
        </div>
      </template>
    </div>

    <template v-if="view === 'watch'">
      <h3 v-if="breakouts.length" class="cr__title">爆了的视频 <small>{{ breakouts.length }} 条</small></h3>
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
      <p v-else-if="hasCompetitors" class="sp-muted cr__empty">暂时没有发现爆款。竞品一有视频跑得比平时好很多，这里就会出现，并弹通知。</p>
    </template>

    <RadarSearchView v-else-if="view === 'search'" :watched="watched" :preset="searchPreset" @spent="costTick++" @follow="follow" />
    <p v-if="view === 'search' && error" class="cr__error">{{ error }}</p>

    <RadarTrendsView v-if="view === 'trends'" @spent="costTick++" @search-videos="searchVideos" @find-source="(keyword) => emit('findSource', keyword)" />
  </section>
</template>

<style scoped>
.cr { display: flex; flex-direction: column; gap: 14px; }
.cr__add { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 10px 16px; border-bottom: 1px solid var(--theme-divider); background: var(--theme-panel-soft); }
.cr__handle { flex: 1 1 260px; }
.cr__rules { display: flex; flex-direction: column; gap: 4px; padding: 12px 16px; border-bottom: 1px solid var(--theme-divider); }
.cr__rules p { margin: 0; color: var(--theme-text-secondary); font-size: 12.5px; line-height: 1.7; }
.cr__rules b { color: var(--theme-text); }
.cr__row { grid-template-columns: 36px minmax(140px, 1fr) minmax(220px, 1.4fr) 92px 122px; cursor: default; }
.spr-result.is-wrap small { white-space: normal; }
.cr__more { display: block; width: 100%; padding: 10px; border: 0; background: transparent; color: var(--theme-text-muted); font: inherit; font-size: 12.5px; cursor: pointer; }
.cr__more:hover { color: var(--theme-accent); }
.cr__title { margin: 4px 0 -4px; font-size: 14px; font-weight: 700; }
.cr__title small { margin-left: 4px; color: var(--theme-text-muted); font-size: 12px; font-weight: 400; }
.cr__error--in { padding: 10px 16px 0; }
.cr__note { flex: 0 1 240px; }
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
</style>
