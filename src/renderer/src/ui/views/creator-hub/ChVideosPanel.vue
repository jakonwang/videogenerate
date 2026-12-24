<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { recallPage, usePageLoader } from '@/lib/pageCache'
import { ClipboardPaste, Clapperboard, Clock, Copy, ExternalLink, Eye, Info, KeyRound, Package, RefreshCw, Search, ShoppingBag, TrendingUp, Timer, Zap } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubPoolRow, CreatorHubShop, CreatorHubVideo } from '../../../../../shared/creatorHub'
import type { SparkRecord } from '../../../../../shared/creatorLedger'
import { brokenAvatars } from './brokenAvatars'
import ChPager from './ChPager.vue'
import { isLongValue, creatorHubError, formatCount, formatDate, formatMoney, formatPercent, shopMoney, sumMoney } from './creatorHubFormat'
import { useRowBatches } from './creatorHubRows'

type VideoRow = CreatorHubVideo & { sampleId?: string }
type SortKey = 'gmv' | 'orders' | 'views' | 'gpm' | 'finishRate' | 'postedAt' | 'commission'

const props = defineProps<{ videos: VideoRow[]; loading?: boolean; shops: CreatorHubShop[]; showShop: boolean; shopId?: string; sparkTick?: number }>()
const emit = defineEmits<{ spark: [rows: CreatorHubPoolRow[], videos: Array<{ videoId: string; creatorId: string }>]; notify: [text: string, tone: 'success' | 'error' | 'info'] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

/* ---------------- 授权码（Spark Code）：值得投的视频一键私信达人要码，达人在私信里回了码会自动认出来 */
type SparkView = 'all' | 'worth' | 'requested' | 'got'
const sparkView = ref<SparkView>('all')
const sparks = shallowRef<Map<string, SparkRecord>>(new Map())
const worth = shallowRef<Set<string>>(new Set())
const picked = ref<Set<string>>(new Set())
const sparkLoader = usePageLoader()
let sparkShown = ''
async function loadSpark() {
  const shopId = props.shopId
  const key = `creator:spark:${shopId || ''}`
  if (sparkShown && sparkShown !== key && recallPage(key) === undefined) { sparks.value = new Map(); worth.value = new Set() }
  try {
    await sparkLoader.run(key, () => api.sparkList(shopId), (out) => {
      sparks.value = new Map(out.records.map((item) => [item.videoId, item]))
      worth.value = new Set(out.worth)
      sparkShown = key
    })
  } catch { /* 没有记录 */ }
}
watch([() => props.shopId, () => props.sparkTick], () => void loadSpark(), { immediate: true })
// 换店后，上一个店勾选的视频不算了
watch(() => props.shopId, () => { picked.value = new Set(); page.value = 1 })
const sparkCounts = computed(() => ({
  worth: props.videos.filter((video) => worth.value.has(video.id)).length,
  requested: props.videos.filter((video) => sparks.value.get(video.id)?.status === 'requested').length,
  got: props.videos.filter((video) => sparks.value.get(video.id)?.status === 'got').length,
}))
const daysSince = (at?: number) => (at ? Math.max(0, Math.floor((Date.now() - at) / 86_400_000)) : 0)
function togglePick(id: string) {
  const next = new Set(picked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  picked.value = next
}
const pickedVideos = computed(() => props.videos.filter((video) => picked.value.has(video.id)))
const pickedCreators = computed(() => new Set(pickedVideos.value.map((video) => `${video.shopId}:${video.creatorId}`)).size)
function requestSpark(list: VideoRow[]) {
  const usable = list.filter((video) => video.creatorId)
  if (!usable.length) return
  if (new Set(usable.map((video) => video.shopId)).size > 1) { emit('notify', t('creatorHub.ledger.oneShop'), 'info'); return }
  const seen = new Set<string>()
  const rows = usable.filter((video) => (seen.has(video.creatorId) ? false : (seen.add(video.creatorId), true))).map((video) => ({
    id: `${video.shopId}:${video.creatorId}`, shopId: video.shopId, creatorId: video.creatorId, handle: video.creatorHandle, nickname: video.creatorNickname, avatar: video.creatorAvatar,
    followers: video.followers, categories: [], unitsSold: 0, avgViews: 0, topAges: [], risingStar: false, invitedIn90d: false, collaborated: true, blocked: false, starred: false, sources: [], tags: [], firstSeenAt: 0, lastSeenAt: 0, lists: [],
  }) as unknown as CreatorHubPoolRow)
  emit('spark', rows, usable.map((video) => ({ videoId: video.id, creatorId: video.creatorId })))
}
async function copyCode(record: SparkRecord, go = false) {
  if (!record.code) return
  try {
    await navigator.clipboard.writeText(record.code)
    emit('notify', go ? t('creatorHub.spark.copiedGo') : t('creatorHub.spark.copied'), 'success')
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
}
async function pasteCode(video: VideoRow) {
  try {
    const text = await navigator.clipboard.readText()
    if (!/#[A-Za-z0-9+/=]{20,}/.test(text)) { emit('notify', t('creatorHub.spark.noCodeInClipboard'), 'info'); return }
    if (!sparks.value.has(video.id)) await api.sparkRequested({ shopId: video.shopId, videos: [{ videoId: video.id, creatorId: video.creatorId }] })
    await api.sparkSetCode({ videoId: video.id, code: text })
    emit('notify', t('creatorHub.spark.saved'), 'success')
    await loadSpark()
  } catch (error) {
    emit('notify', creatorHubError(error, t), 'error')
  }
}

const filters = reactive({ q: '', onlySample: false, onlySales: false })
const sortKey = ref<SortKey>('gmv')
const page = ref(1)
const pageSize = ref(20)
const shopNames = computed(() => new Map(props.shops.map((item) => [item.id, item.name])))

const filtered = computed(() => {
  const q = filters.q.trim().toLowerCase()
  const list = props.videos.filter((video) => {
    if (filters.onlySample && !video.sampleId) return false
    if (filters.onlySales && video.gmv <= 0) return false
    if (sparkView.value === 'worth' && !worth.value.has(video.id)) return false
    if ((sparkView.value === 'requested' || sparkView.value === 'got') && sparks.value.get(video.id)?.status !== sparkView.value) return false
    if (q && !`${video.title} ${video.creatorHandle} ${video.creatorNickname} ${video.itemId} ${video.productTitles.join(' ')}`.toLowerCase().includes(q)) return false
    return true
  })
  const value = (video: VideoRow) => (sortKey.value === 'finishRate' ? video.finishRate ?? -1 : video[sortKey.value])
  return list.sort((a, b) => value(b) - value(a))
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const drawn = useRowBatches(() => paged.value)
watch([filters, sortKey, sparkView], () => { page.value = 1 })

const summary = computed(() => {
  const list = filtered.value
  const sum = (pick: (video: VideoRow) => number) => list.reduce((total, video) => total + pick(video), 0)
  const views = sum((video) => video.views)
  const sampleVideos = list.filter((video) => video.sampleId)
  const finishRates = list.filter((video) => video.finishRate != null && video.views > 0)
  return {
    videos: list.length,
    gmv: sum((video) => video.gmv),
    // 金额汇总：店铺同一个币种用当地币种，混了币种换成人民币
    money: sumMoney(list, (video) => video.gmv, (video) => video.shopId, props.shops),
    sampleMoney: sumMoney(sampleVideos, (video) => video.gmv, (video) => video.shopId, props.shops),
    orders: sum((video) => video.orders),
    views,
    gpm: views ? (sumMoney(list, (video) => video.gmv, (video) => video.shopId, props.shops).value / views) * 1000 : 0,
    finishRate: finishRates.length ? finishRates.reduce((total, video) => total + (video.finishRate || 0) * video.views, 0) / finishRates.reduce((total, video) => total + video.views, 0) : undefined,
    sampleVideos: sampleVideos.length,
    sampleGmv: sampleVideos.reduce((total, video) => total + video.gmv, 0),
    window: list[0]?.window || props.videos[0]?.window,
  }
})

function openVideo(video: VideoRow) {
  const handle = video.creatorHandle || 'tiktok'
  void window.api.shell.openExternal(`https://www.tiktok.com/@${encodeURIComponent(handle)}/video/${encodeURIComponent(video.itemId)}`)
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-videos">
    <div class="vg-stats ch-stats">
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--blue"><Clapperboard :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.videos.count') }}</span><span class="vg-stat__value">{{ formatCount(summary.videos) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon"><TrendingUp :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.videos.gmv') }}</span><span class="vg-stat__value" :class="{ 'is-long': isLongValue(formatMoney(summary.money.value, summary.money.currency)) }">{{ formatMoney(summary.money.value, summary.money.currency) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--blue"><ShoppingBag :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.videos.orders') }}</span><span class="vg-stat__value">{{ formatCount(summary.orders) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--amber"><Eye :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.videos.views') }}</span><span class="vg-stat__value">{{ formatCount(summary.views) }}</span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon vg-stat__icon--violet"><Timer :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.videos.gpmFinish') }}</span><span class="vg-stat__value" :class="{ 'is-long': isLongValue(formatMoney(summary.gpm, summary.money.currency)) }">{{ formatMoney(summary.gpm, summary.money.currency) }}<small>{{ formatPercent(summary.finishRate) }}</small></span></div></div>
      <div class="vg-stat"><span class="vg-stat__icon"><Package :size="17" /></span><div class="vg-stat__body"><span class="vg-stat__label">{{ t('creatorHub.videos.sampleVideos') }}</span><span class="vg-stat__value">{{ formatCount(summary.sampleVideos) }}<small>{{ formatMoney(summary.sampleMoney.value, summary.sampleMoney.currency) }}</small></span></div></div>
    </div>

    <div class="km-filterrow">
      <div class="km-filter" role="group" data-testid="creator-hub-spark-filter">
        <button type="button" class="km-filter__item" :class="{ 'is-on': sparkView === 'all' }" @click="sparkView = 'all'">{{ t('creatorHub.spark.all') }}</button>
        <button type="button" class="km-filter__item" :class="{ 'is-on': sparkView === 'worth', 'is-zero': !sparkCounts.worth }" :title="t('creatorHub.spark.worthRule')" @click="sparkView = 'worth'">{{ t('creatorHub.spark.worth') }}<b>{{ sparkCounts.worth }}</b></button>
        <button type="button" class="km-filter__item pending" :class="{ 'is-on': sparkView === 'requested', 'is-zero': !sparkCounts.requested }" @click="sparkView = 'requested'">{{ t('creatorHub.spark.requested') }}<b>{{ sparkCounts.requested }}</b></button>
        <button type="button" class="km-filter__item done" :class="{ 'is-on': sparkView === 'got', 'is-zero': !sparkCounts.got }" @click="sparkView = 'got'">{{ t('creatorHub.spark.got') }}<b>{{ sparkCounts.got }}</b></button>
      </div>
      <div class="km-filterrow__right">
        <label class="vg-switch" :class="{ 'is-on': filters.onlySample }" @click.prevent="filters.onlySample = !filters.onlySample"><span class="vg-switch__track" />{{ t('creatorHub.videos.onlySample') }}</label>
        <label class="vg-switch" :class="{ 'is-on': filters.onlySales }" @click.prevent="filters.onlySales = !filters.onlySales"><span class="vg-switch__track" />{{ t('creatorHub.videos.onlySales') }}</label>
        <select v-model="sortKey" class="vg-select" :aria-label="t('creatorHub.videos.sortBy')">
          <option value="gmv">{{ t('creatorHub.videos.sortGmv') }}</option>
          <option value="orders">{{ t('creatorHub.videos.sortOrders') }}</option>
          <option value="views">{{ t('creatorHub.videos.sortViews') }}</option>
          <option value="gpm">{{ t('creatorHub.videos.sortGpm') }}</option>
          <option value="finishRate">{{ t('creatorHub.videos.sortFinish') }}</option>
          <option value="commission">{{ t('creatorHub.videos.sortCommission') }}</option>
          <option value="postedAt">{{ t('creatorHub.videos.sortPosted') }}</option>
        </select>
        <div class="vg-search">
          <Search :size="15" />
          <input v-model="filters.q" class="vg-input" :placeholder="t('creatorHub.videos.search')" />
        </div>
      </div>
    </div>
    <p v-if="sparkView === 'worth'" class="vg-muted ch-small">{{ t('creatorHub.spark.worthRule') }}</p>
    <p v-else-if="summary.window" class="vg-muted ch-small">{{ t('creatorHub.overview.window', { start: formatDate(summary.window.start), end: formatDate(summary.window.end - 1) }) }}</p>

    <section class="vg-card vg-card--flush">
      <div v-if="!videos.length && loading" class="cf-loading"><RefreshCw :size="16" class="vg-spin" />{{ t('creatorHub.common.loading') }}</div>
      <div v-else-if="!videos.length" class="vg-empty">
        <span class="vg-empty__icon"><Clapperboard :size="26" /></span>
        <h3>{{ t('creatorHub.videos.emptyTitle') }}</h3>
        <p>{{ t('creatorHub.videos.emptyDesc') }}</p>
      </div>
      <template v-else>
        <div class="ch-table-scroll">
          <table class="vg-table vg-table--compact cs-sticky">
            <thead>
              <tr>
                <th style="width: 34px" />
                <th>{{ t('creatorHub.videos.colVideo') }}</th>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th class="num">{{ t('creatorHub.videos.colGmv') }}</th>
                <th class="num">{{ t('creatorHub.videos.colOrders') }}</th>
                <th class="num">{{ t('creatorHub.videos.colViews') }}</th>
                <th class="num">{{ t('creatorHub.videos.colFinish') }}</th>
                <th class="num">{{ t('creatorHub.videos.colCtr') }}</th>
                <th class="num">GPM</th>
                <th class="num">{{ t('creatorHub.videos.colCommission') }}</th>
                <th>{{ t('creatorHub.spark.col') }}</th>
                <th>{{ t('creatorHub.samples.colActions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="video in drawn" :key="video.id">
                <td><input type="checkbox" :checked="picked.has(video.id)" :disabled="!video.creatorId" @change="togglePick(video.id)" /></td>
                <td>
                  <div class="ch-person ch-video">
                    <img v-if="video.cover && !brokenAvatars.has(video.cover)" class="vg-thumb ch-video__cover" :src="video.cover" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(video.cover)" />
                    <span v-else class="vg-thumb ch-video__cover"><Clapperboard :size="16" /></span>
                    <div class="vg-list__main">
                      <span class="vg-list__title" :title="video.title">{{ video.title || video.itemId }}</span>
                      <span class="vg-list__sub">{{ formatDate(video.postedAt) }} · {{ video.productTitles[0] || '-' }}</span>
                      <span v-if="video.sampleId" class="vg-pill vg-pill--accent ch-sample-tag">{{ t('creatorHub.videos.sampleTag') }}</span>
                    </div>
                  </div>
                </td>
                <td>
                  <div class="vg-list__main">
                    <span class="vg-list__title">{{ video.creatorNickname || video.creatorHandle }}</span>
                    <span class="vg-list__sub">@{{ video.creatorHandle }} · {{ t('creatorHub.samples.followers', { count: formatCount(video.followers) }) }}</span>
                  </div>
                </td>
                <td v-if="showShop" class="vg-muted">{{ shopNames.get(video.shopId) || '-' }}</td>
                <td class="num">{{ formatMoney(video.gmv, shopMoney(shops, video.shopId)) }}</td>
                <td class="num">{{ formatCount(video.orders) }}</td>
                <td class="num">{{ formatCount(video.views) }}</td>
                <td class="num">{{ formatPercent(video.finishRate) }}</td>
                <td class="num">{{ formatPercent(video.ctr) }}</td>
                <td class="num">{{ formatMoney(video.gpm, shopMoney(shops, video.shopId)) }}</td>
                <td class="num">{{ formatMoney(video.commission, shopMoney(shops, video.shopId)) }}</td>
                <td class="ch-nowrap">
                  <template v-if="sparks.get(video.id)?.status === 'got'">
                    <button class="cs-code" :title="sparks.get(video.id)?.code" @click="copyCode(sparks.get(video.id)!)"><KeyRound :size="12" /><span>{{ sparks.get(video.id)?.code }}</span><Copy :size="12" /></button>
                    <span class="cs-sub">{{ t('creatorHub.spark.gotAt', { date: formatDate(sparks.get(video.id)?.codeAt) }) }}</span>
                  </template>
                  <template v-else-if="sparks.get(video.id)?.status === 'requested'">
                    <span class="cs-wait"><Clock :size="12" />{{ t('creatorHub.spark.waiting', { n: daysSince(sparks.get(video.id)?.requestedAt) }) }}</span>
                    <span v-if="sparks.get(video.id)?.nudges" class="cs-sub">{{ t('creatorHub.spark.nudged', { n: sparks.get(video.id)?.nudges }) }}</span>
                  </template>
                  <span v-else class="vg-muted">{{ t('creatorHub.spark.none') }}</span>
                </td>
                <td class="ch-nowrap">
                  <button v-if="sparks.get(video.id)?.status === 'got'" class="vg-btn vg-btn--sm" :title="t('creatorHub.spark.goTip')" @click="copyCode(sparks.get(video.id)!, true)"><Zap :size="13" />{{ t('creatorHub.spark.go') }}</button>
                  <button v-else-if="sparks.get(video.id)?.status === 'requested'" class="vg-btn vg-btn--sm" :disabled="!video.creatorId" @click="requestSpark([video])">{{ t('creatorHub.spark.nudge') }}</button>
                  <button v-else class="vg-btn vg-btn--sm" :disabled="!video.creatorId" data-testid="creator-hub-spark-request" @click="requestSpark([video])"><KeyRound :size="13" />{{ t('creatorHub.spark.request') }}</button>
                  <button v-if="sparks.get(video.id)?.status !== 'got'" class="vg-icon-btn" :title="t('creatorHub.spark.paste')" @click="pasteCode(video)"><ClipboardPaste :size="14" /></button>
                  <button class="vg-icon-btn" :title="t('creatorHub.videos.open')" @click="openVideo(video)"><ExternalLink :size="15" /></button>
                </td>
              </tr>
              <tr v-if="!paged.length"><td :colspan="showShop ? 13 : 12" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" /></div>
        <div v-if="picked.size" class="cl-foot">
          <b>{{ t('creatorHub.spark.pickedVideos', { n: picked.size }) }}</b>
          <button class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-hub-spark-request-picked" @click="requestSpark(pickedVideos)"><KeyRound :size="13" />{{ t('creatorHub.spark.requestPicked', { n: pickedCreators }) }}</button>
          <button class="vg-btn vg-btn--sm" @click="picked = new Set()">{{ t('creatorHub.actions.cancel') }}</button>
          <span class="cl-foot__gap" />
          <span class="vg-muted">{{ t('creatorHub.spark.howItWorks') }}</span>
        </div>
      </template>
    </section>
  </div>
</template>
