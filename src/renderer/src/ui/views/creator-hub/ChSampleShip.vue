<script setup lang="ts">
// 待发货（还没寄、在路上）和催视频（到货没发、到期没发、已发）两页共用；到货没发视频的可以私信催，也能打开自动催。
import { computed, onActivated, onBeforeUnmount, ref, watch } from 'vue'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
import { AlarmClock, AlertTriangle, ExternalLink, MessageSquare, RefreshCw, Search, Truck } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { waitingVideo, type SampleShipPage, type SampleShipRow } from '../../../../../shared/creatorSamples'
import { brokenAvatars } from './brokenAvatars'
import ChPager from './ChPager.vue'
import ChSkuThumb from './ChSkuThumb.vue'
import ChSampleNudgeDialog from './ChSampleNudgeDialog.vue'
import { initialOf, creatorHubError, formatCount, formatDate } from './creatorHubFormat'

type Tone = 'success' | 'error' | 'info'
type Stage = 'toShip' | 'shipped' | 'awaiting' | 'posted' | 'overdue'
const props = defineProps<{ mode: 'ship' | 'nudge'; shopId?: string; shops: CreatorHubShop[]; showShop: boolean; tick: number; preset?: { stage: string; token: number; who?: string } | null }>()
const emit = defineEmits<{ notify: [text: string, tone?: Tone]; started: [count: number]; open: [shopId: string] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub
const DAY = 86_400_000

const page = ref<SampleShipPage | null>(null)
const STAGES: Record<'ship' | 'nudge', Stage[]> = { ship: ['toShip', 'shipped'], nudge: ['awaiting', 'overdue', 'posted'] }
const stage = ref<Stage>(STAGES[props.mode][0])
const query = ref('')
const pageNo = ref(1)
const pageSize = ref(20)
const picked = ref(new Set<string>())
/** 'auto' = 自动催设置；数组 = 手动催这些 */
const dialog = ref<'auto' | SampleShipRow[] | null>(null)
const now = ref(Date.now())

const { run } = usePageLoader()
const failed = ref('')
async function load() {
  const shopId = props.shopId
  failed.value = ''
  try {
    await run(`creator:samplesShip:${shopId || ''}`, () => api.samplesShip(shopId), (value) => { page.value = value; now.value = Date.now() })
  } catch (err) {
    failed.value = creatorHubError(err, t)
    if (page.value) emit('notify', failed.value, 'error')
  }
}
let timer: ReturnType<typeof setTimeout> | null = null
watch(() => props.shopId, () => { page.value = null; picked.value = new Set(); void load() }, { immediate: true })
watch(() => props.tick, () => { if (!timer) timer = setTimeout(() => { timer = null; void load() }, 800) })
onBeforeUnmount(() => { if (timer) clearTimeout(timer) })
let shownOnce = false
onActivated(() => { if (shownOnce) void load(); shownOnce = true })
watch(() => props.preset?.token, () => {
  const key = props.preset?.stage
  if (!STAGES[props.mode].includes(key as Stage)) return
  stage.value = key as Stage
  query.value = props.preset?.who || ''
}, { immediate: true })
watch([stage, query], () => { pageNo.value = 1; picked.value = new Set() })

function stageOf(row: SampleShipRow): Stage {
  if (row.overdue) return 'overdue'
  if (row.sample.stage === 'ready_to_ship') return 'toShip'
  if (row.sample.stage === 'shipped') return 'shipped'
  if (waitingVideo(row)) return 'awaiting'
  return 'posted'
}
const rows = computed(() => page.value?.rows || [])
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return rows.value.filter((row) => stageOf(row) === stage.value && (!q || `${row.sample.creatorHandle} ${row.sample.creatorNickname} ${row.sample.productTitle}`.toLowerCase().includes(q)))
})
const paged = computed(() => filtered.value.slice((pageNo.value - 1) * pageSize.value, pageNo.value * pageSize.value))
/** 已经排进催视频任务、还没发出去：不能再点一次 */
const isQueued = (row: SampleShipRow) => Boolean(row.nudgeQueued)
/** 能催的：到货待出视频、逾期还没发的 */
const canNudge = (row: SampleShipRow) => waitingVideo(row) && !isQueued(row)
const nudgeable = computed(() => paged.value.filter(canNudge))
const allPicked = computed(() => nudgeable.value.length > 0 && nudgeable.value.every((row) => picked.value.has(row.sample.id)))
function toggle(id: string) {
  const next = new Set(picked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  picked.value = next
}
function toggleAll() {
  const next = new Set(picked.value)
  for (const row of nudgeable.value) { if (allPicked.value) next.delete(row.sample.id); else next.add(row.sample.id) }
  picked.value = next
}
const pickedRows = computed(() => rows.value.filter((row) => picked.value.has(row.sample.id) && canNudge(row)))

const dayN = (ts?: number) => (ts ? Math.max(1, Math.floor((now.value - ts) / DAY) + 1) : 0)
function deadlineText(row: SampleShipRow) {
  // 交了视频就没有截止了；还在路上的，平台要等送到才开始倒计时
  if (row.sample.stage === 'completed' || row.postedAt) return '–'
  if (row.deadline == null) return t('creatorHub.samples.ship.deadlineOnArrival')
  const days = Math.ceil((row.deadline - now.value) / DAY)
  return days >= 0 ? t('creatorHub.samples.daysLeft', { days }) : t('creatorHub.samples.daysOver', { days: -days })
}
function nextText(row: SampleShipRow) {
  if (row.postedAt) return t('creatorHub.samples.ship.postedWait', { date: formatDate(row.postedAt).slice(5) })
  if (row.sample.stage !== 'awaiting_content') return '–'
  if (isQueued(row)) return t('creatorHub.samples.ship.queuedNext')
  if (row.overdue) return t('creatorHub.samples.ship.noMore')
  if (row.nextNudgeAt == null) return row.nudges ? t('creatorHub.samples.ship.noMore') : '–'
  const auto = page.value?.nudge?.enabled
  const when = row.nextNudgeAt <= now.value ? t('creatorHub.samples.ship.today') : formatDate(row.nextNudgeAt).slice(5)
  return auto ? t('creatorHub.samples.ship.autoNext', { when, n: row.nudges + 1 }) : t('creatorHub.samples.ship.dueNext', { when })
}
const nudge = computed(() => page.value?.nudge)
const shop = computed(() => props.shops.find((item) => item.id === props.shopId) || null)

function onSent(count: number) {
  dialog.value = null
  picked.value = new Set()
  emit('started', count)
  void load()
}
function onSaved(enabled: boolean) {
  dialog.value = null
  emit('notify', enabled ? t('creatorHub.samples.nudge.savedOn') : t('creatorHub.samples.nudge.savedOff'), 'success')
  void load()
}
</script>

<template>
  <div class="vg-stack cs-page" data-testid="creator-hub-sample-ship">
    <div class="km-subrow">
      <slot name="nav" />
      <div class="km-subrow__right">
        <button v-if="mode === 'nudge' && shop && isOwner()" type="button" class="vg-btn" data-testid="creator-hub-sample-nudge-auto" @click="dialog = 'auto'">
          <AlarmClock :size="14" />{{ nudge?.enabled ? t('creatorHub.samples.nudge.chipOn', { days: nudge.days[1] ? `${nudge.days[0]}、${nudge.days[0] + nudge.days[1]}` : nudge.days[0] }) : t('creatorHub.samples.nudge.chipOff') }}
        </button>
      </div>
    </div>
    <slot name="stats" />

    <section class="vg-card vg-card--flush cg-card">
    <div class="km-tablebar">
        <label class="vg-search"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.samples.ship.search')" /></label>
      <div class="km-filter" role="group">
        <button v-for="key in STAGES[mode]" :key="key" type="button" class="km-filter__item" :class="{ 'is-on': stage === key, 'is-zero': !page?.counts[key] }" :data-testid="`creator-hub-sample-stage-${key}`" @click="stage = key">{{ t(`creatorHub.samples.ship.stage.${key}`) }}<b>{{ formatCount(page?.counts[key] || 0) }}</b></button>
      </div>
    </div>
    <div v-if="stage === 'toShip' && filtered.length" class="co-pace cs-inline-note"><Truck :size="15" /><span>{{ t('creatorHub.samples.ship.toShipNote') }}</span></div>

    <div v-if="stage === 'awaiting' && filtered.length" class="co-pace cs-inline-note"><AlarmClock :size="15" /><span>{{ t('creatorHub.samples.ship.awaitingNote') }}</span></div>

    <div v-if="failed && !page" class="vg-empty" role="alert">
      <span class="vg-empty__icon"><AlertTriangle :size="26" /></span>
      <h3>{{ failed }}</h3>
      <button class="vg-btn vg-btn--sm vg-btn--outline" @click="load"><RefreshCw :size="13" />{{ t('creatorHub.samples.retry') }}</button>
    </div>
    <div v-else-if="!filtered.length" class="vg-empty">
      <span class="vg-empty__icon"><Truck :size="26" /></span>
      <h3>{{ page ? (query.trim() ? t('creatorHub.samples.noMatch') : t(`creatorHub.samples.ship.empty.${stage}`)) : t('creatorHub.samples.review.loading') }}</h3>
    </div>
    <template v-else>
      <div class="ch-table-scroll">
        <table class="cs-sticky vg-table vg-table--compact cs-table">
          <thead>
            <tr>
              <th class="cs-check"><input v-if="nudgeable.length" type="checkbox" :checked="allPicked" :aria-label="t('creatorHub.samples.review.pickAll')" @change="toggleAll" /></th>
              <th>{{ t('creatorHub.samples.colCreator') }}</th>
              <th>{{ t('creatorHub.samples.colProduct') }}</th>
              <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
              <th>{{ stage === 'toShip' ? t('creatorHub.samples.ship.colShipBy') : stage === 'awaiting' || stage === 'overdue' ? t('creatorHub.samples.ship.colArrived') : t('creatorHub.samples.colApplied') }}</th>
              <th>{{ t('creatorHub.samples.colDeadline') }}</th>
              <th>{{ t('creatorHub.samples.ship.colNudged') }}</th>
              <th>{{ t('creatorHub.samples.ship.colNext') }}</th>
              <th>{{ t('creatorHub.samples.colActions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in paged" :key="row.sample.id" :class="{ 'is-picked': picked.has(row.sample.id), 'cs-overdue': row.overdue }">
              <td class="cs-check"><input v-if="canNudge(row)" type="checkbox" :checked="picked.has(row.sample.id)" @change="toggle(row.sample.id)" /></td>
              <td>
                <div class="ch-person">
                  <img v-if="row.sample.creatorAvatar && !brokenAvatars.has(row.sample.creatorAvatar)" class="vg-avatar" :src="row.sample.creatorAvatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.sample.creatorAvatar)" />
                  <span v-else class="vg-avatar">{{ initialOf(row.sample.creatorNickname || row.sample.creatorHandle) }}</span>
                  <div class="vg-list__main"><span class="vg-list__title">{{ row.sample.creatorNickname || row.sample.creatorHandle }}</span><span class="vg-list__sub">@{{ row.sample.creatorHandle }} · {{ t('creatorHub.samples.followers', { count: formatCount(row.sample.followers || 0) }) }}</span></div>
                </div>
              </td>
              <td>
                <div class="ch-person">
                  <ChSkuThumb :src="row.sample.skuImage" />
                  <div class="vg-list__main ch-product"><span class="vg-list__title" :title="row.sample.productTitle">{{ row.sample.productTitle || row.sample.productId }}</span><span class="vg-list__sub">{{ row.sample.skuDesc || row.sample.skuId }}</span></div>
                </div>
              </td>
              <td v-if="showShop" class="vg-muted">{{ shops.find((item) => item.id === row.sample.shopId)?.name || '-' }}</td>
              <td class="vg-num ch-nowrap">
                <template v-if="row.shipBy"><span :class="{ 'cg-amber': row.shipBy - now < 2 * DAY }">{{ t('creatorHub.samples.daysLeft', { days: Math.max(0, Math.ceil((row.shipBy - now) / DAY)) }) }}</span></template>
                <template v-else-if="row.arrivedAt && !row.postedAt">{{ formatDate(row.arrivedAt).slice(5) }} · {{ t('creatorHub.samples.ship.dayN', { n: dayN(row.arrivedAt) }) }}</template>
                <template v-else>{{ formatDate(row.sample.createdAt).slice(5) }}</template>
              </td>
              <td class="vg-num ch-nowrap" :class="{ 'ch-error-line': row.overdue }">{{ deadlineText(row) }}</td>
              <td class="vg-num ch-nowrap">{{ row.nudges ? t('creatorHub.samples.ship.nudged', { n: row.nudges, date: formatDate(row.lastNudgeAt).slice(5) }) : '–' }}</td>
              <td class="ch-nowrap" :class="{ 'vg-muted': !nudge?.enabled }">{{ nextText(row) }}</td>
              <td class="ch-nowrap">
                <button v-if="canNudge(row)" v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm" @click="dialog = [row]"><MessageSquare :size="12" />{{ t('creatorHub.samples.ship.nudgeOne') }}</button>
                <span v-else-if="waitingVideo(row)" class="km-tag info">{{ t('creatorHub.samples.ship.queued') }}</span>
                <button class="vg-icon-btn" :title="t('creatorHub.shops.openBackend')" @click="emit('open', row.sample.shopId)"><ExternalLink :size="14" /></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="ch-pager-wrap"><ChPager v-model:page="pageNo" v-model:page-size="pageSize" :total="filtered.length" /></div>
      <div v-if="pickedRows.length" class="cg-actbar">
        <b>{{ t('creatorHub.samples.review.picked', { n: pickedRows.length }) }}</b>
        <div class="cg-actbar__r">
          <button class="vg-btn vg-btn--sm vg-btn--ghost" @click="picked = new Set()">{{ t('creatorHub.samples.review.clearPick') }}</button>
          <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--primary" data-testid="creator-hub-sample-nudge-picked" @click="dialog = pickedRows"><MessageSquare :size="13" />{{ t('creatorHub.samples.ship.nudgeN', { n: new Set(pickedRows.map((row) => row.sample.creatorId)).size }) }}</button>
        </div>
      </div>
    </template>

    <ChSampleNudgeDialog
      :open="Boolean(dialog)"
      :mode="dialog === 'auto' ? 'auto' : 'send'"
      :rows="Array.isArray(dialog) ? dialog : []"
      :shops="shops"
      :shop="shop"
      :nudge="nudge || null"
      @close="dialog = null"
      @sent="onSent"
      @saved="onSaved"
    />
    </section>
  </div>
</template>
