<script setup lang="ts">
// 我的达人：和本店有过往来的人（申请过样品、合作过、带过货、被我们邀约 / 私信过），一眼看出每个人走到哪一步。
import { computed, ref, watch } from 'vue'
import { Download, Eye, MessageCircle, MessageSquare, Package, RotateCcw, ScanSearch, Search, Send, ShoppingBag, UserRoundCheck, Video, WandSparkles } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubPoolRow, CreatorHubShop } from '../../../../../shared/creatorHub'
import { CREATOR_HUB_MY_SEGMENTS, inMySegment, type CreatorHubMyRow, type CreatorHubMySegment } from '../../../../../shared/creatorHubFind'
import { OUTREACH_TASK_MAX, type OutreachMark } from '../../../../../shared/creatorOutreach'
import { brokenAvatars } from './brokenAvatars'
import { useOwnAccounts } from './ownAccounts'
import ChPager from './ChPager.vue'
import ChExportDialog from './ChExportDialog.vue'
import ChRateCell from './ChRateCell.vue'
import { poolRowOf, initialOf, formatCount, formatDate, formatMoney, formatMoneyShort, shopMoney } from './creatorHubFormat'
import type { CreatorMoneyMap } from '../../../../../shared/creatorMoney'
import { useMoneyDays } from './creatorMoneyDays'

const props = defineProps<{ rows: CreatorHubMyRow[]; shops: CreatorHubShop[]; showShop: boolean; marks?: Record<string, OutreachMark>; loading?: boolean }>()
const q = defineModel<string>('q', { required: true })
const emit = defineEmits<{
  detail: [row: CreatorHubMyRow]
  similar: [row: CreatorHubMyRow]
  invite: [rows: CreatorHubPoolRow[]]
  message: [rows: CreatorHubPoolRow[]]
  notify: [text: string, tone: 'success' | 'error' | 'info']
}>()
const { t } = useI18n()

const segment = ref<CreatorHubMySegment>('all')
const page = ref(1)
const pageSize = ref(50)
const selected = ref<Set<string>>(new Set())
const exportOpen = ref(false)
const now = Date.now()

const counts = computed(() => Object.fromEntries(CREATOR_HUB_MY_SEGMENTS.map((key) => [key, props.rows.filter((row) => inMySegment(row, key, now)).length])) as Record<CreatorHubMySegment, number>)
const filtered = computed(() => {
  const text = q.value.trim().toLowerCase()
  return props.rows.filter((row) => inMySegment(row, segment.value, now) && (!text || `${row.creatorHandle} ${row.creatorNickname} ${row.tags.join(' ')} ${row.note || ''}`.toLowerCase().includes(text)))
})
const paged = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const selectedRows = computed(() => props.rows.filter((row) => selected.value.has(row.key)))
const allOnPage = computed(() => paged.value.length > 0 && paged.value.every((row) => selected.value.has(row.key)))
const shopNames = computed(() => new Map(props.shops.map((item) => [item.id, item.name])))
watch([segment, q], () => { page.value = 1 })

function toggleRow(key: string) {
  const next = new Set(selected.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  selected.value = next
}
function togglePage() {
  const next = new Set(selected.value)
  if (allOnPage.value) paged.value.forEach((row) => next.delete(row.key))
  else paged.value.forEach((row) => next.add(row.key))
  selected.value = next
}
/** 邀约 / 私信弹窗用的是达人广场的行格式：把用得到的字段补上 */
function toPool(row: CreatorHubMyRow): CreatorHubPoolRow {
  return poolRowOf({
    id: row.key, shopId: row.shopId, creatorId: row.creatorId, handle: row.creatorHandle, nickname: row.creatorNickname, avatar: row.creatorAvatar,
    followers: row.followers, collaborated: row.journey.sample || row.journey.order, score: row.score, tier: row.tier, tags: row.tags, note: row.note, blocked: row.blocked,
    ourSamples: row.samplesShipped, ourFulfilled: row.fulfilled, ourOverdue: row.overdue, ourGmv: row.gmv, platformFulfillmentRate: row.platformFulfillmentRate,
  })
}
defineExpose({ clearSelection: () => { selected.value = new Set() } })
const { isOwn } = useOwnAccounts()
function outreach(kind: 'invite' | 'message', list = selectedRows.value) {
  const rows = list.filter((row) => row.creatorHandle).slice(0, OUTREACH_TASK_MAX).map(toPool)
  if (!rows.length) return
  if (kind === 'invite') emit('invite', rows)
  else emit('message', rows)
}
const money = (row: CreatorHubMyRow, value: number) => formatMoney(value, shopMoney(props.shops, row.shopId))
const moneyShort = (row: CreatorHubMyRow, value: number) => formatMoneyShort(value, shopMoney(props.shops, row.shopId))
// 成交和净赚用达人库、总览同一份账（同一个天数）
const days = useMoneyDays()
const book = ref<CreatorMoneyMap | null>(null)
let bookSeq = 0
watch([() => props.rows, days], async () => {
  const mine = ++bookSeq
  try {
    const value = await window.api.tiktokCreatorHub.creatorMoneyMap({ days: days.value })
    if (mine === bookSeq) book.value = value
  } catch { /* 账算不出来时这两列留空，名单照样能用 */ }
}, { immediate: true })
const moneyOf = (row: CreatorHubMyRow) => book.value?.rows[`${row.shopId}:${row.creatorId}`]
const STEPS = [
  { key: 'invited', icon: Send },
  { key: 'sample', icon: Package },
  { key: 'video', icon: Video },
  { key: 'order', icon: ShoppingBag },
  { key: 'repeat', icon: RotateCcw },
] as const
function lastText(row: CreatorHubMyRow) {
  if (!row.lastAt) return '—'
  return `${formatDate(row.lastAt)}${row.lastKind ? ` · ${t(`creatorHub.find.my.last.${row.lastKind}`)}` : ''}`
}
const waiting = computed(() => props.rows.filter((row) => row.waitingVideo && row.creatorHandle))
const exportName = computed(() => `${t('creatorHub.find.src.my')}_${new Date().toISOString().slice(0, 10)}`)
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-my">
    <section class="vg-card vg-card--flush">
      <div class="km-tablebar">
        <label class="vg-search"><Search :size="15" /><input v-model="q" class="vg-input" :placeholder="t('creatorHub.find.my.search')" :aria-label="t('creatorHub.find.my.search')" /></label>
        <div class="km-filter" role="group">
            <button v-for="key in CREATOR_HUB_MY_SEGMENTS" :key="key" type="button" class="km-filter__item" :class="{ 'is-on': segment === key }" @click="segment = key">{{ t(`creatorHub.find.my.seg.${key}`) }} <b>{{ formatCount(counts[key]) }}</b></button>
        </div>
      </div>
      <div v-if="!rows.length" class="vg-empty">
        <span class="vg-empty__icon"><UserRoundCheck :size="26" /></span>
        <h3>{{ loading ? t('creatorHub.find.loading') : t('creatorHub.find.my.emptyTitle') }}</h3>
        <p v-if="!loading">{{ t('creatorHub.find.my.emptyDesc') }}</p>
      </div>
      <template v-else>
        <div class="ch-table-scroll">
          <table class="vg-table vg-table--compact" data-testid="creator-hub-my-table">
            <thead>
              <tr>
                <th class="chk"><input type="checkbox" :checked="allOnPage" :aria-label="t('creatorHub.discover.selectPage')" @change="togglePage" /></th>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th>{{ t('creatorHub.find.my.journey') }}</th>
                <th :title="t('creatorHub.find.rate.tip')">{{ t('creatorHub.find.rate.col') }}</th>
                <th class="num">{{ t('creatorHub.find.my.samples') }}</th>
                <th class="num">{{ t('creatorHub.find.my.videos') }}</th>
                <th class="num">{{ t('creatorHub.money.gmvDays', { n: book?.days || days }) }}</th>
                <th class="num">{{ t('creatorHub.money.netDays', { n: book?.days || days }) }}</th>
                <th>{{ t('creatorHub.find.my.lastAt') }}</th>
                <th>{{ t('creatorHub.find.my.tags') }}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in paged" :key="row.key" :class="{ 'is-selected': selected.has(row.key) }">
                <td class="chk"><input type="checkbox" :checked="selected.has(row.key)" :aria-label="row.creatorHandle" @change="toggleRow(row.key)" /></td>
                <td>
                  <button class="ch-person ch-person-btn" type="button" @click="emit('detail', row)">
                    <img v-if="row.creatorAvatar && !brokenAvatars.has(row.creatorAvatar)" class="vg-avatar" :src="row.creatorAvatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.creatorAvatar)" />
                    <span v-else class="vg-avatar">{{ initialOf(row.creatorNickname || row.creatorHandle) }}</span>
                    <span class="vg-list__main">
                      <span class="vg-list__title">{{ row.creatorNickname || row.creatorHandle || row.creatorId }}<span v-if="isOwn({ creatorId: row.creatorId, handle: row.creatorHandle })" class="km-tag neutral cf-own" :title="t('creatorHub.own.hint')">{{ t('creatorHub.own.tag') }}</span></span>
                      <span class="vg-list__sub"><template v-if="row.creatorHandle">@{{ row.creatorHandle }}</template><template v-if="row.followers"> · {{ t('creatorHub.find.my.fans', { count: formatCount(row.followers) }) }}</template></span>
                    </span>
                  </button>
                </td>
                <td v-if="showShop" class="vg-muted">{{ shopNames.get(row.shopId) || '-' }}</td>
                <td>
                  <span class="cf-journey">
                    <template v-for="(step, index) in STEPS" :key="step.key">
                      <s v-if="index" :class="{ 'is-on': row.journey[step.key] }" />
                      <i :class="{ 'is-on': row.journey[step.key] }" :title="t(`creatorHub.find.my.steps.${step.key}`)"><component :is="step.icon" :size="12" /></i>
                    </template>
                  </span>
                </td>
                <td><ChRateCell :rate="row.platformFulfillmentRate" :samples="row.samplesShipped" :posted="row.fulfilled" /></td>
                <td class="num">{{ row.samplesShipped }}</td>
                <td class="num">{{ row.videos + row.lives }}</td>
                <td class="num">{{ moneyOf(row)?.gmv ? money(row, moneyOf(row)!.gmv) : '—' }}</td>
                <td class="num" :class="{ 'cm-loss': (moneyOf(row)?.net || 0) < 0 }" :title="moneyOf(row) ? money(row, moneyOf(row)!.net) : ''">{{ !moneyOf(row)?.net ? '—' : moneyOf(row)!.complete || moneyOf(row)!.net < 0 ? moneyShort(row, moneyOf(row)!.net) : t('creatorHub.money.atMost', { money: moneyShort(row, moneyOf(row)!.net) }) }}</td>
                <td class="ch-nowrap">
                  <span v-if="row.waitingVideo" class="vg-pill vg-pill--amber">{{ t('creatorHub.find.my.waitingVideo') }}</span>
                  <span v-else class="vg-muted">{{ lastText(row) }}</span>
                </td>
                <td><div class="vg-row ch-tags"><span v-for="tag in row.tags.slice(0, 2)" :key="tag" class="vg-chip">{{ tag }}</span><span v-if="row.replied" class="vg-pill vg-pill--green">{{ t('creatorHub.find.my.replied') }}</span></div></td>
                <td class="ch-nowrap"><button class="vg-icon-btn" :title="t('creatorHub.find.similar.button')" :aria-label="t('creatorHub.find.similar.button')" data-testid="creator-hub-my-similar" @click="emit('similar', row)"><ScanSearch :size="14" /></button><button class="vg-icon-btn" :title="t('creatorHub.discover.detail')" @click="emit('detail', row)"><Eye :size="14" /></button></td>
              </tr>
              <tr v-if="!paged.length"><td :colspan="showShop ? 12 : 11" class="vg-table__empty">{{ t('creatorHub.samples.noMatch') }}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="ch-pager-wrap"><ChPager v-model:page="page" v-model:page-size="pageSize" :total="filtered.length" /></div>
      </template>
      <div v-if="selected.size" class="co-bar">
        <span class="co-bar__count">{{ t('creatorHub.outreach.bar.selected', { count: selected.size }) }}</span>
        <button class="vg-link" @click="selected = new Set(filtered.map((row) => row.key))">{{ t('creatorHub.outreach.bar.selectAll', { count: filtered.length }) }}</button>
        <button class="vg-link vg-link--muted" @click="selected = new Set()">{{ t('creatorHub.outreach.bar.clear') }}</button>
        <div class="co-bar__actions">
          <button class="vg-btn vg-btn--sm vg-btn--outline" @click="exportOpen = true"><Download :size="13" />{{ t('creatorHub.find.export.open') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--soft" @click="outreach('message')"><MessageSquare :size="13" />{{ t('creatorHub.outreach.bar.message') }}</button>
          <button class="vg-btn vg-btn--sm vg-btn--primary" @click="outreach('invite')"><Send :size="13" />{{ t('creatorHub.outreach.bar.invite') }}</button>
        </div>
      </div>
    </section>
    <div v-if="waiting.length" class="cf-hint">
      <WandSparkles :size="20" />
      <span><b>{{ t('creatorHub.find.my.waitingTitle', { count: waiting.length }) }}</b>{{ t('creatorHub.find.my.waitingDesc') }}</span>
      <div class="cf-hint__rt">
        <button class="vg-btn" @click="segment = 'noVideo'">{{ t('creatorHub.find.my.waitingShow') }}</button>
        <button class="vg-btn vg-btn--primary" @click="outreach('message', waiting)"><MessageCircle :size="14" />{{ t('creatorHub.find.my.waitingRemind') }}</button>
      </div>
    </div>
    <ChExportDialog :open="exportOpen" :rows="selectedRows" :all-rows="filtered" :shops="shops" :marks="marks" :source="t('creatorHub.find.src.my')" :file-name="exportName" @close="exportOpen = false" @notify="(text, tone) => emit('notify', text, tone)" />
  </div>
</template>
