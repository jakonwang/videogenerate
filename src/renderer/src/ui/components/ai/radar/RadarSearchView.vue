<script setup lang="ts">
import { ut } from '@/lib/uiText'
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
  return hours < 48 ? ut('k_f43f266bd07f', [hours]) : ut('k_9c439091a115', [Math.round(hours / 24)])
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
    error.value = ut('k_a1c921462b1e')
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
      <select v-if="info.regions" v-model="region" class="vg-select vg-select--sm" style="width: 110px" :title="ut('k_619bc67325a4')">
        <option v-for="r in info.regions" :key="r.code" :value="r.code">{{ ut('k_441820310ef1', [r.label]) }}</option>
      </select>
      <select v-model="range" class="vg-select vg-select--sm" style="width: 110px" :title="ut('k_b410c24122e9')">
        <option value="7">{{ ut('k_2a0a052cea78') }}</option>
        <option value="30">{{ ut('k_279e4c240d52') }}</option>
      </select>
      <input v-model="keyword" class="vg-input vg-input--sm" :placeholder="platform === 'tiktok' ? ut('k_ecca6e18b192') : ut('k_43022bd5bcdb')" data-testid="radar-search-keyword" @keydown.enter="search()" />
      <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" :disabled="Boolean(busy)" data-testid="radar-search-go" @click="search()">
        <Loader2 v-if="busy === 'search'" :size="14" class="cr-spin" /><Search v-else :size="14" />{{ ut('k_f04090805c6e') }}
      </button>
    </div>
    <div class="cr-meta">
      <span>{{ ut('k_3e77a0b10242', [yuan(info.pageFen)]) }}</span>
      <span v-if="spent.calls" data-testid="radar-search-spent">{{ ut('k_4f352dbe1dbd') }} <b>{{ yuan(spent.fen) }}</b>{{ spent.cached ? ut('k_60a2e95773fa', [spent.cached]) : '' }}</span>
      <span>{{ ut('k_0aa1a7eeeecd', [info.metric, platform !== 'tiktok' ? ut('k_30de6171585f') : '']) }}</span>
    </div>
    <p v-if="error" class="cr-err" data-testid="radar-search-error">{{ error }}</p>
  </div>

  <div v-if="busy === 'search'" class="cr-empty"><Loader2 :size="24" class="cr-spin" />{{ ut('k_455d8705421a') }}</div>
  <div v-else-if="!searched" class="cr-empty"><Flame :size="26" />{{ ut('k_c20fcc6fe091', [info.label]) }}</div>
  <div v-else-if="!sorted.length" class="cr-empty">{{ ut('k_b29722c0e4df') }}</div>
  <template v-else>
    <div class="cr-grid">
      <article v-for="(video, index) in sorted" :key="video.id" class="cr-card" data-testid="radar-search-item">
        <div class="cr-card__cover">
          <img v-if="video.cover" :src="video.cover" alt="" loading="lazy" referrerpolicy="no-referrer" />
          <span class="cr-card__rank" :class="{ 'is-top': index < 3 }">{{ index + 1 }}</span>
          <i class="cr-pf cr-card__pf" :class="`cr-pf--${video.platform || 'tiktok'}`">{{ CONTENT_SEARCH_PLATFORMS.find((p) => p.key === (video.platform || 'tiktok'))?.short }}</i>
          <span v-if="video.isImage" class="cr-card__tag">{{ ut('k_ad150c43ca25') }}</span>
        </div>
        <div class="cr-card__body">
          <strong :title="radarAuthorName(video)">{{ radarAuthorName(video) }}</strong>
          <p class="cr-card__desc" :title="video.desc">{{ video.desc || ut('k_c384e312ba48') }}</p>
          <div class="cr-card__stats">
            <span>{{ radarMetricLabel(video) }} <b>{{ formatCount(radarMetricValue(video)) }}</b></span>
            <span v-if="radarMetricLabel(video) === '播放' && video.likes">{{ ut('k_c6a60856d274', [formatCount(video.likes)]) }}</span>
            <span v-if="video.createdAt">{{ age(video.createdAt) }}</span>
          </div>
          <select v-if="!video.isImage" :value="productFor[video.id] || ''" class="vg-select vg-select--sm" @change="productFor[video.id] = ($event.target as HTMLSelectElement).value">
            <option value="">{{ ut('k_69e1e656945a') }}</option>
            <option v-for="product in products" :key="product.id" :value="product.id">{{ product.name }}</option>
          </select>
          <div class="cr-card__acts">
            <button v-if="!video.isImage" type="button" class="vg-btn vg-btn--xs vg-btn--primary" :disabled="Boolean(busy)" :data-testid="`radar-search-clone-${video.id}`" @click="clone(video)">
              <Loader2 v-if="busy === `clone:${video.id}`" :size="12" class="cr-spin" /><Wand2 v-else :size="12" />{{ ut('k_e08b1ee2a889') }}
            </button>
            <button v-if="watched.includes(video.handle)" type="button" class="vg-btn vg-btn--xs" disabled>{{ ut('k_f34f7773d27c') }}</button>
            <button v-else type="button" class="vg-btn vg-btn--xs" :disabled="Boolean(busy)" :data-testid="`radar-search-follow-${video.id}`" @click="emit('follow', video)"><Plus :size="12" />{{ ut('k_9b53b5f9aaa8') }}</button>
            <button type="button" class="vg-btn vg-btn--xs vg-btn--ghost" @click="open(video)"><ExternalLink :size="12" />{{ video.isImage ? ut('k_aac0908ea5af') : ut('k_65fc81e16119') }}</button>
          </div>
        </div>
      </article>
    </div>
    <div v-if="next" class="cr-more">
      <button type="button" class="vg-btn vg-btn--sm" :disabled="Boolean(busy)" @click="search(true)"><Loader2 v-if="busy === 'more'" :size="13" class="cr-spin" />{{ ut('k_f3a0231d5034', [yuan(info.pageFen)]) }}</button>
    </div>
  </template>
</template>
