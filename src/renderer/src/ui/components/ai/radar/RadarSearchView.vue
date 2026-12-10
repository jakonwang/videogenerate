<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ExternalLink, Flame, Loader2, Plus, Search, Wand2 } from 'lucide-vue-next'
import { formatCount, radarAuthorName, radarMetricLabel, radarMetricValue, videoUrl, type RadarVideo } from '../../../../../../shared/competitorRadar'
import { CONTENT_SEARCH_PLATFORMS, type ContentRange, type ContentSearchPlatform } from '../../../../../../shared/contentRadar'
import { useRadarClone } from './useRadarClone'

/** 竞品雷达 · 搜爆款视频：按关键词搜 TikTok / 抖音 / 小红书最近最火的视频，一键复刻或盯这个号 */
const props = defineProps<{ watched: string[]; preset?: { keyword: string; platform: ContentSearchPlatform; at: number } | null }>()
const emit = defineEmits<{ spent: []; follow: [video: RadarVideo] }>()

const platform = ref<ContentSearchPlatform>('tiktok')
const region = ref('VN')
const range = ref<ContentRange>('7')
const keyword = ref('')
const videos = ref<RadarVideo[]>([])
const next = ref<Record<string, string> | undefined>()
const busy = ref('')
const error = ref('')
const searched = ref(false)
const spent = ref({ fen: 0, calls: 0, cached: 0 })
const { products, productFor, loadProducts, cloneIt } = useRadarClone()

const info = computed(() => CONTENT_SEARCH_PLATFORMS.find((item) => item.key === platform.value)!)
const sorted = computed(() => [...videos.value].sort((a, b) => radarMetricValue(b) - radarMetricValue(a)))
const yuan = (fen: number) => `¥${(fen / 100).toFixed(2)}`
const clean = (cause: unknown) => String((cause as Error)?.message || cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
const age = (at: number) => {
  if (!at) return ''
  const hours = Math.max(1, Math.round((Date.now() - at) / 3600_000))
  return hours < 48 ? `${hours} 小时前` : `${Math.round(hours / 24)} 天前`
}

watch(platform, () => {
  videos.value = []
  next.value = undefined
  searched.value = false
  error.value = ''
})
/** 从「看趋势」点了搜视频：换到对应平台再搜 */
function applyPreset() {
  if (!props.preset?.keyword) return
  platform.value = props.preset.platform
  keyword.value = props.preset.keyword
  void nextTick(() => search())
}
watch(() => props.preset?.at, applyPreset)

async function search(more = false) {
  if (!keyword.value.trim()) {
    error.value = '请输入关键词'
    return
  }
  busy.value = more ? 'more' : 'search'
  error.value = ''
  try {
    const result = await window.api.contentHub.radarSearch({ platform: platform.value, keyword: keyword.value, region: region.value, range: range.value, next: more && next.value ? { ...next.value } : undefined })
    const seen = new Set(more ? videos.value.map((item) => item.id) : [])
    videos.value = [...(more ? videos.value : []), ...result.videos.filter((item) => !seen.has(item.id))]
    next.value = result.next
    searched.value = true
    spent.value = { fen: spent.value.fen + result.cost.fen, calls: spent.value.calls + 1, cached: spent.value.cached + (result.cost.cached ? 1 : 0) }
    emit('spent')
  } catch (cause) {
    error.value = clean(cause)
  } finally {
    busy.value = ''
  }
}

async function clone(video: RadarVideo) {
  busy.value = `clone:${video.id}`
  error.value = ''
  try {
    await cloneIt(video)
  } catch (cause) {
    error.value = clean(cause)
  } finally {
    busy.value = ''
  }
}

const open = (video: RadarVideo) => void window.api.shell.openExternal(videoUrl(video))

onMounted(() => {
  void loadProducts()
  // 只在刚从趋势跳过来时自动搜（30 秒内），切回来不重复花钱
  if (props.preset && Date.now() - props.preset.at < 30_000) applyPreset()
})
</script>

<template>
  <div class="vg-card cr-box" data-testid="radar-search">
    <div class="cr-bar">
      <div class="cr-seg cr-seg--sm">
        <button v-for="item in CONTENT_SEARCH_PLATFORMS" :key="item.key" :class="{ 'is-on': platform === item.key }" :data-testid="`radar-search-${item.key}`" @click="platform = item.key">
          <i class="cr-pf" :class="`cr-pf--${item.key}`">{{ item.short }}</i>{{ item.label }}
        </button>
      </div>
      <select v-if="info.regions" v-model="region" class="vg-select vg-select--sm" style="width: 110px" title="站点">
        <option v-for="r in info.regions" :key="r.code" :value="r.code">站点：{{ r.label }}</option>
      </select>
      <select v-model="range" class="vg-select vg-select--sm" style="width: 110px" title="发布时间">
        <option value="7">最近 7 天</option>
        <option value="30">最近 30 天</option>
      </select>
      <input v-model="keyword" class="vg-input vg-input--sm" :placeholder="platform === 'tiktok' ? '关键词，海外站用当地语言，如 bông tai ngọc trai' : '关键词，如：珍珠耳环'" data-testid="radar-search-keyword" @keydown.enter="search()" />
      <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="Boolean(busy)" data-testid="radar-search-go" @click="search()">
        <Loader2 v-if="busy === 'search'" :size="14" class="cr-spin" /><Search v-else :size="14" />搜索
      </button>
    </div>
    <div class="cr-meta">
      <span>每页约 {{ yuan(info.pageFen) }}，24 小时内重复搜索免费</span>
      <span v-if="spent.calls" data-testid="radar-search-spent">本次已花 <b>{{ yuan(spent.fen) }}</b>{{ spent.cached ? ` · ${spent.cached} 次命中缓存` : '' }}</span>
      <span>按{{ info.metric }}从高到低排{{ platform !== 'tiktok' ? '（这个平台拿不到播放数）' : '' }}</span>
    </div>
    <p v-if="error" class="cr-err" data-testid="radar-search-error">{{ error }}</p>
  </div>

  <div v-if="busy === 'search'" class="cr-empty"><Loader2 :size="24" class="cr-spin" />正在搜索…</div>
  <div v-else-if="!searched" class="cr-empty"><Flame :size="26" />输入你卖的品类，看看{{ info.label }}上最近卖这个的视频哪些最火</div>
  <div v-else-if="!sorted.length" class="cr-empty">没有搜到视频，换个关键词或放宽时间试试</div>
  <template v-else>
    <div class="cr-grid">
      <article v-for="(video, index) in sorted" :key="video.id" class="cr-card" data-testid="radar-search-item">
        <div class="cr-card__cover">
          <img v-if="video.cover" :src="video.cover" alt="" loading="lazy" referrerpolicy="no-referrer" />
          <span class="cr-card__rank" :class="{ 'is-top': index < 3 }">{{ index + 1 }}</span>
          <i class="cr-pf cr-card__pf" :class="`cr-pf--${video.platform || 'tiktok'}`">{{ CONTENT_SEARCH_PLATFORMS.find((p) => p.key === (video.platform || 'tiktok'))?.short }}</i>
          <span v-if="video.isImage" class="cr-card__tag">图文</span>
        </div>
        <div class="cr-card__body">
          <strong :title="radarAuthorName(video)">{{ radarAuthorName(video) }}</strong>
          <p class="cr-card__desc" :title="video.desc">{{ video.desc || '（没有文案）' }}</p>
          <div class="cr-card__stats">
            <span>{{ radarMetricLabel(video) }} <b>{{ formatCount(radarMetricValue(video)) }}</b></span>
            <span v-if="radarMetricLabel(video) === '播放' && video.likes">赞 {{ formatCount(video.likes) }}</span>
            <span v-if="video.createdAt">{{ age(video.createdAt) }}</span>
          </div>
          <select v-if="!video.isImage" :value="productFor[video.id] || ''" class="vg-select vg-select--sm" @change="productFor[video.id] = ($event.target as HTMLSelectElement).value">
            <option value="">复刻成哪个商品？（可以之后再选）</option>
            <option v-for="product in products" :key="product.id" :value="product.id">{{ product.name }}</option>
          </select>
          <div class="cr-card__acts">
            <button v-if="!video.isImage" type="button" class="vg-btn vg-btn--xs vg-btn--primary" :disabled="Boolean(busy)" :data-testid="`radar-search-clone-${video.id}`" @click="clone(video)">
              <Loader2 v-if="busy === `clone:${video.id}`" :size="12" class="cr-spin" /><Wand2 v-else :size="12" />一键复刻
            </button>
            <button v-if="watched.includes(video.handle)" type="button" class="vg-btn vg-btn--xs" disabled>已在雷达</button>
            <button v-else type="button" class="vg-btn vg-btn--xs" :disabled="Boolean(busy)" :data-testid="`radar-search-follow-${video.id}`" @click="emit('follow', video)"><Plus :size="12" />盯这个号</button>
            <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="open(video)"><ExternalLink :size="12" />{{ video.isImage ? '看灵感' : '打开' }}</button>
          </div>
        </div>
      </article>
    </div>
    <div v-if="next" class="cr-more">
      <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="search(true)"><Loader2 v-if="busy === 'more'" :size="13" class="cr-spin" />再读一页（{{ yuan(info.pageFen) }}）</button>
    </div>
  </template>
</template>
