<script setup lang="ts">
import { askConfirm } from '@/lib/askUser'
import { isOwner } from '@/lib/teamAccess'
import { vNeed } from '@/lib/teamNeed'
// 「邀约与消息」→ 邀约组：平台上这个店的定向邀约组（软件建的 + 后台手动建的），看接受情况，批量清理 / 补满 / 改商品 / 续期 / 结束。
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import { SUB_TOOLS } from './subTools'
import { AlertTriangle, CalendarClock, ChevronLeft, ChevronRight, CircleX, Eraser, Gauge, Layers, ListPlus, MessageSquare, Package, RefreshCw, Repeat, Search } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import { GROUP_ENDING_DAYS, INVITE_GROUP_MAX, type OutreachGroupPage, type OutreachGroupScope, type OutreachGroupSummary, type OutreachGroupTab, type OutreachPlatformGroup, type OutreachTaskRow } from '../../../../../shared/creatorOutreach'
import { creatorHubError, formatCount, formatDate, formatDateTime, formatPercent } from './creatorHubFormat'
import { brokenAvatars } from './brokenAvatars'
import ChGroupCleanDialog from './ChGroupCleanDialog.vue'
import ChGroupFillDialog from './ChGroupFillDialog.vue'
import ChGroupProductsDialog from './ChGroupProductsDialog.vue'

const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; tick: number }>()
const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error']; started: [task: OutreachTaskRow] }>()
const { t } = useI18n()
const tools = inject(SUB_TOOLS, ref(null))
const api = window.api.tiktokCreatorHub
const DAY = 86_400_000

/** 邀约组是按店的：顶部选了「全部店铺」时在这里再选一个 */
const pickedShop = ref('')
const shop = computed(() => props.shops.find((item) => item.id === (props.shopId || pickedShop.value)) || props.shops[0] || null)

// 下拉框要写着现在看的是哪个店，不能空着
watch(() => props.shops, (list) => { if (!list.some((item) => item.id === pickedShop.value)) pickedShop.value = list[0]?.id || '' }, { immediate: true })

const summary = ref<OutreachGroupSummary | null>(null)
const page = ref<OutreachGroupPage | null>(null)
const tab = ref<OutreachGroupTab>('ongoing')
const source = ref<'all' | 'ours' | 'backend'>('all')
const acceptedOnly = ref(false)
const notFull = ref(false)
const query = ref('')
const pageNo = ref(1)
const selected = ref<Map<string, OutreachPlatformGroup>>(new Map())
const thumbs = ref<Record<string, string>>({})
const busy = ref(false)
const dialog = ref<'clean' | 'fill' | 'products' | null>(null)
let searchTimer: ReturnType<typeof setTimeout> | null = null

const rows = computed(() => page.value?.rows || [])
const pages = computed(() => Math.max(1, Math.ceil((page.value?.total || 0) / (page.value?.pageSize || 50))))
const selectedRows = computed(() => [...selected.value.values()])
const allOnPage = computed(() => rows.value.length > 0 && rows.value.every((row) => selected.value.has(row.id)))
const someOnPage = computed(() => rows.value.some((row) => selected.value.has(row.id)))
const selectedTotals = computed(() => {
  const list = selectedRows.value
  const creators = list.reduce((sum, row) => sum + row.creators, 0)
  const accepted = list.reduce((sum, row) => sum + row.accepted, 0)
  return { creators, accepted, waiting: Math.max(0, creators - accepted) }
})
const quota = computed(() => summary.value?.quota || null)
const ongoingCount = computed(() => (summary.value ? summary.value.counts.ongoing + summary.value.counts.ending : 0))
const ongoingTight = computed(() => ongoingCount.value >= (summary.value?.ongoingLimit || 1000) * 0.4)
const neverSynced = computed(() => summary.value && !summary.value.syncedAt && !summary.value.syncing)

/** 换了店、换了筛选、翻了页：先发后回的旧结果不能盖住现在这页 */
let pageSeq = 0
async function loadSummary() {
  const id = shop.value?.id
  if (!id) return
  const value = await api.groupsSummary(id)
  if (shop.value?.id === id) summary.value = value
}
async function loadPage() {
  if (!shop.value) return
  const mine = ++pageSeq
  const value = await api.groupsList({ shopId: shop.value.id, tab: tab.value, source: source.value, acceptedOnly: acceptedOnly.value, notFull: notFull.value, q: query.value.trim() || undefined, page: pageNo.value, pageSize: 50 })
  if (mine !== pageSeq) return
  page.value = value
  pageNo.value = value.page
  // 选中的组换成最新的（人数、商品可能刚变）
  if (selected.value.size) {
    const next = new Map(selected.value)
    for (const row of value.rows) if (next.has(row.id)) next.set(row.id, row)
    selected.value = next
  }
}
const showPage = () => loadPage().catch((error) => emit('notify', creatorHubError(error, t), 'error'))
async function load() {
  try { await Promise.all([loadSummary(), loadPage()]) } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
async function sync() {
  const id = shop.value?.id
  if (!id || summary.value?.syncing) return
  try {
    const value = await api.groupsSync(id)
    if (shop.value?.id === id) summary.value = value
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
/** 商品小图：用店里在卖的商品（选邀约商品那份） */
async function loadThumbs() {
  const id = shop.value?.id
  if (!id) return
  try {
    const result = await api.outreachProducts({ shopId: id })
    if (shop.value?.id !== id) return
    const map: Record<string, string> = {}
    for (const item of [...result.rows, ...result.last]) if (item.thumb) map[item.productId] = item.thumb
    thumbs.value = map
  } catch { /* 没图就显示图标 */ }
}

watch(() => shop.value?.id, async (id) => {
  selected.value = new Map()
  pageNo.value = 1
  summary.value = null
  page.value = null
  thumbs.value = {}
  dialog.value = null
  if (!id) return
  await load()
  if (shop.value?.id !== id) return
  void loadThumbs()
  // 第一次打开这个店：自动同步一次
  if (neverSynced.value) void sync()
}, { immediate: true })
watch([tab, source, acceptedOnly, notFull], () => { pageNo.value = 1; selected.value = new Map(); void showPage() })
watch(query, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { pageNo.value = 1; void showPage() }, 300)
})
// 后台推送（同步好了、任务改了组）
watch(() => props.tick, () => { void load() })
onBeforeUnmount(() => { if (searchTimer) clearTimeout(searchTimer) })

function go(target: number) {
  if (target < 1 || target > pages.value) return
  pageNo.value = target
  void showPage()
}
function toggle(row: OutreachPlatformGroup) {
  const next = new Map(selected.value)
  if (next.has(row.id)) next.delete(row.id)
  else next.set(row.id, row)
  selected.value = next
}
function togglePage() {
  const next = new Map(selected.value)
  if (allOnPage.value) for (const row of rows.value) next.delete(row.id)
  else for (const row of rows.value) next.set(row.id, row)
  selected.value = next
}

const now = () => Date.now()
const daysLeft = (row: OutreachPlatformGroup) => Math.max(0, Math.ceil((row.endAt - now()) / DAY))
const acceptRate = (row: OutreachPlatformGroup) => (row.creators ? row.accepted / row.creators : 0)
const staleDays = (row: OutreachPlatformGroup) => Math.floor((now() - row.startAt) / DAY)
const commissionText = (row: OutreachPlatformGroup) => {
  const list = row.products.map((item) => item.commission).filter((item): item is number => item != null)
  if (!list.length) return ''
  const min = Math.min(...list)
  const max = Math.max(...list)
  return min === max ? `${min}%` : `${min}–${max}%`
}
const quotaText = computed(() => {
  const value = quota.value
  if (!value) return { big: '–', sub: t('creatorHub.outreach.groups.quotaUnknown'), pct: 0 }
  if (!value.invite.canInvite) return { big: '0', sub: t('creatorHub.outreach.quota.inviteBlocked'), pct: 100 }
  if (value.invite.groupsLeft < 0) return { big: t('creatorHub.outreach.groups.unlimited'), sub: '', pct: 0 }
  return { big: formatCount(value.invite.groupsLeft), sub: t('creatorHub.outreach.groups.quotaPeople', { people: formatCount(value.invite.groupsLeft * INVITE_GROUP_MAX) }), pct: value.invite.groupsLimit > 0 ? Math.min(100, (value.invite.groupsUsed / value.invite.groupsLimit) * 100) : 0 }
})
const messageQuota = computed(() => {
  const value = quota.value
  if (!value) return { big: '–', sub: '' }
  if (value.message.unlimited) return { big: t('creatorHub.outreach.groups.unlimited'), sub: value.message.followerCap ? t('creatorHub.outreach.groups.followerCap', { n: formatCount(value.message.followerCap) }) : t('creatorHub.outreach.groups.noFollowerCap') }
  return { big: `${formatCount(value.message.left)}`, sub: t('creatorHub.outreach.groups.messageOf', { max: formatCount(value.message.max) }) }
})

/* ---------------- 操作 */
const scopeOfSelection = (): OutreachGroupScope => ({ groupIds: selectedRows.value.map((row) => row.id) })
function openDialog(kind: 'clean' | 'fill' | 'products') {
  dialog.value = kind
}
function onStarted(task: OutreachTaskRow) {
  dialog.value = null
  selected.value = new Map()
  emit('started', task)
}
async function quickOp(op: 'end' | 'renew') {
  if (!shop.value || !selectedRows.value.length || busy.value) return
  const count = selectedRows.value.length
  if (!(await askConfirm(op === 'end' ? t('creatorHub.outreach.groups.endConfirm', { count }) : t('creatorHub.outreach.groups.renewConfirm', { count, days: 30 }), { danger: op === 'end' }))) return
  busy.value = true
  try {
    const task = await api.groupsStart({ shopId: shop.value.id, op, scope: scopeOfSelection(), options: op === 'renew' ? { days: 30 } : {}, name: t(`creatorHub.outreach.groups.taskName.${op}`, { count }) })
    onStarted(task)
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') } finally { busy.value = false }
}
const syncError = computed(() => {
  const error = summary.value?.error
  if (!error) return ''
  return error === 'OUTREACH_VERIFY' ? t('creatorHub.outreach.groups.syncVerify') : creatorHubError(error, t)
})
async function openVerify() {
  if (!shop.value) return
  try { await api.outreachOpenVerify(shop.value.id) } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
</script>

<template>
  <div class="vg-stack cg" data-testid="creator-outreach-groups">
    <div v-if="!shops.length" class="vg-card vg-empty"><span class="vg-empty__icon"><Layers :size="26" /></span><h3>{{ t('creatorHub.outreach.groups.noShop') }}</h3></div>
    <template v-else-if="shop">
      <Teleport v-if="tools" :to="tools">
        <select v-if="!shopId && shops.length > 1" v-model="pickedShop" class="vg-select co-shoppick" :aria-label="t('creatorHub.outreach.tasks.colShop')">
          <option v-for="item in shops" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <span class="vg-muted cg-synced">
          <template v-if="summary?.syncing"><RefreshCw :size="13" class="vg-spin" />{{ t('creatorHub.outreach.groups.syncing') }}</template>
          <template v-else-if="summary?.syncedAt">{{ t('creatorHub.outreach.groups.syncedAt', { time: formatDateTime(summary.syncedAt) }) }}</template>
        </span>
        <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="summary?.syncing" data-testid="creator-outreach-groups-sync" @click="sync"><RefreshCw :size="13" :class="{ 'vg-spin': summary?.syncing }" />{{ t('creatorHub.outreach.groups.sync') }}</button>
        <button class="vg-btn vg-btn--sm vg-btn--primary" :disabled="!summary?.syncedAt" data-testid="creator-outreach-groups-clean" @click="openDialog('clean')"><Eraser :size="13" />{{ t('creatorHub.outreach.groups.cleanAll') }}</button>
      </Teleport>

      <div v-if="syncError" class="vg-notice vg-notice--danger cf-alert" role="alert"><AlertTriangle :size="16" /><span>{{ syncError }}</span><em><button v-if="summary?.error === 'OUTREACH_VERIFY' && isOwner()" class="vg-btn vg-btn--sm vg-btn--primary" @click="openVerify">{{ t('creatorHub.find.verify') }}</button><button class="vg-btn vg-btn--sm" @click="sync">{{ t('creatorHub.find.retry') }}</button></em></div>

      <!-- 平台额度 -->
      <div class="cg-quota" data-testid="creator-outreach-groups-quota">
        <div class="cg-q">
          <small><Gauge :size="13" />{{ t('creatorHub.outreach.groups.q24h') }}<span class="cg-q__r">{{ t('creatorHub.outreach.groups.perGroup', { n: INVITE_GROUP_MAX }) }}</span></small>
          <b class="vg-num">{{ quotaText.big }}<span v-if="quota && quota.invite.groupsLimit > 0"> / {{ formatCount(quota.invite.groupsLimit) }} {{ t('creatorHub.outreach.groups.groupsLeft') }}</span></b>
          <div class="cg-meter"><u :style="{ width: `${quotaText.pct}%` }" /></div>
          <p>{{ quotaText.sub }}</p>
        </div>
        <div class="cg-q" :class="{ 'is-warn': ongoingTight || (summary?.stale || 0) > 0 }">
          <small><Layers :size="13" />{{ t('creatorHub.outreach.groups.qOngoing') }}<span v-if="ongoingTight" class="cg-q__r cg-amber">{{ t('creatorHub.outreach.groups.tight') }}</span></small>
          <b class="vg-num">{{ formatCount(ongoingCount) }}<span> / {{ formatCount(summary?.ongoingLimit || 1000) }}</span></b>
          <div class="cg-meter" :class="{ 'is-warn': ongoingTight }"><u :style="{ width: `${Math.min(100, (ongoingCount / (summary?.ongoingLimit || 1000)) * 100)}%` }" /></div>
          <p v-if="summary?.stale">{{ t('creatorHub.outreach.groups.staleHint', { n: formatCount(summary.stale), days: 14 }) }}</p>
          <p v-else>{{ t('creatorHub.outreach.groups.notFullHint', { n: formatCount(summary?.notFull || 0) }) }}</p>
        </div>
        <div class="cg-q">
          <small><MessageSquare :size="13" />{{ t('creatorHub.outreach.groups.qMessage') }}</small>
          <b class="vg-num">{{ messageQuota.big }}</b>
          <div v-if="quota && !quota.message.unlimited && quota.message.max > 0" class="cg-meter"><u :style="{ width: `${Math.min(100, (quota.message.used / quota.message.max) * 100)}%` }" /></div>
          <p>{{ messageQuota.sub }}</p>
        </div>
        <div class="cg-q">
          <small><CalendarClock :size="13" />{{ t('creatorHub.outreach.groups.qWeek') }}</small>
          <b class="vg-num">{{ formatCount(summary?.week.invited || 0) }}<span> {{ t('creatorHub.outreach.groups.people') }}</span></b>
          <p>{{ t('creatorHub.outreach.groups.weekAccepted', { n: formatCount(summary?.week.accepted || 0), rate: summary?.week.invited ? formatPercent(summary.week.accepted / summary.week.invited, 1) : '–' }) }}</p>
        </div>
      </div>

      <section class="vg-card vg-card--flush cg-card">
        <div class="km-tablebar">
          <label class="vg-search"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.outreach.groups.search')" /></label>
          <div class="vg-seg vg-seg--sm">
            <button v-for="key in (['ongoing', 'ending', 'ended'] as const)" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': tab === key }" @click="tab = key">{{ t(`creatorHub.outreach.groups.tab.${key}`, { days: GROUP_ENDING_DAYS }) }}<em class="cg-n">{{ formatCount(key === 'ongoing' ? ongoingCount : summary?.counts[key] || 0) }}</em></button>
          </div>
          <div class="vg-seg vg-seg--sm">
            <button v-for="key in (['all', 'ours', 'backend'] as const)" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': source === key }" @click="source = key">{{ t(`creatorHub.outreach.groups.source.${key}`) }}</button>
          </div>
          <button type="button" class="km-filter__item" :class="{ 'is-on': acceptedOnly }" @click="acceptedOnly = !acceptedOnly">{{ t('creatorHub.outreach.groups.acceptedOnly') }}</button>
          <button type="button" class="km-filter__item" :class="{ 'is-on': notFull }" @click="notFull = !notFull">{{ t('creatorHub.outreach.groups.notFull', { n: INVITE_GROUP_MAX }) }}</button>
        </div>

        <div v-if="neverSynced || (summary?.syncing && !rows.length)" class="vg-empty">
          <span class="vg-empty__icon"><RefreshCw :size="24" :class="{ 'vg-spin': summary?.syncing }" /></span>
          <h3>{{ summary?.syncing ? t('creatorHub.outreach.groups.syncing') : t('creatorHub.outreach.groups.neverSynced') }}</h3>
          <p>{{ t('creatorHub.outreach.groups.syncHint') }}</p>
        </div>
        <div v-else-if="!page" class="vg-empty"><RefreshCw :size="20" class="vg-spin" /></div>
        <div v-else-if="!rows.length" class="vg-empty"><span class="vg-empty__icon"><Layers :size="24" /></span><h3>{{ t('creatorHub.outreach.groups.empty') }}</h3></div>
        <div v-else class="ch-table-scroll">
          <table class="vg-table vg-table--compact cg-table">
            <thead>
              <tr>
                <th style="width: 36px"><input type="checkbox" class="vg-checkbox" :checked="allOnPage" :indeterminate="someOnPage && !allOnPage" :aria-label="t('creatorHub.outreach.groups.selectPage')" @change="togglePage" /></th>
                <th>{{ t('creatorHub.outreach.groups.colName') }}</th>
                <th>{{ t('creatorHub.outreach.groups.colProducts') }}</th>
                <th>{{ t('creatorHub.outreach.groups.colPeople') }}</th>
                <th>{{ t('creatorHub.outreach.groups.colAccepted') }}</th>
                <th class="num">{{ t('creatorHub.outreach.groups.colPosted') }}</th>
                <th class="num">{{ t('creatorHub.outreach.groups.colSamples') }}</th>
                <th>{{ t('creatorHub.outreach.groups.colEnd') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id" :class="{ 'co-row-on': selected.has(row.id) }" @click="tab !== 'ended' && toggle(row)">
                <td @click.stop><input v-if="tab !== 'ended'" type="checkbox" class="vg-checkbox" :checked="selected.has(row.id)" :aria-label="row.name" @change="toggle(row)" /></td>
                <td>
                  <div class="co-task-name">
                    <b><span class="vg-ellipsis" style="max-width: 300px">{{ row.name || row.id }}</span><span class="cg-src" :class="{ 'is-ours': row.ours }">{{ row.ours ? t('creatorHub.outreach.groups.ours') : t('creatorHub.outreach.groups.backend') }}</span></b>
                    <small>{{ t('creatorHub.outreach.groups.created', { time: formatDate(row.startAt) }) }}<template v-if="commissionText(row)"> · {{ t('creatorHub.outreach.groups.commission', { value: commissionText(row) }) }}</template><template v-if="row.freeSample"> · {{ t('creatorHub.outreach.groups.freeSample') }}</template></small>
                  </div>
                </td>
                <td>
                  <div class="cg-thumbs">
                    <template v-for="product in row.products.slice(0, 3)" :key="product.productId">
                      <img v-if="thumbs[product.productId] && !brokenAvatars.has(thumbs[product.productId])" :src="thumbs[product.productId]" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(thumbs[product.productId])" />
                      <span v-else class="cg-thumb"><Package :size="13" /></span>
                    </template>
                    <em v-if="row.products.length > 3">+{{ row.products.length - 3 }}</em>
                  </div>
                </td>
                <td>
                  <div class="cg-fill"><span class="cg-bar"><u :style="{ width: `${Math.min(100, (row.creators / INVITE_GROUP_MAX) * 100)}%` }" /></span><span class="vg-num">{{ row.creators }}/{{ INVITE_GROUP_MAX }}</span><span v-if="row.status === 'ongoing' && row.creators < INVITE_GROUP_MAX" class="vg-pill vg-pill--blue">{{ t('creatorHub.outreach.groups.room', { n: INVITE_GROUP_MAX - row.creators }) }}</span></div>
                </td>
                <td>
                  <div class="cg-acc" :class="{ 'is-bad': row.status === 'ongoing' && !row.accepted && staleDays(row) > 14, 'is-good': acceptRate(row) >= 0.15 }">
                    <b class="vg-num">{{ row.accepted }} <span>{{ formatPercent(acceptRate(row), 0) }}</span></b>
                    <small v-if="row.status === 'ongoing' && !row.accepted && staleDays(row) > 14">{{ t('creatorHub.outreach.groups.noAccept', { days: staleDays(row) }) }}</small>
                  </div>
                </td>
                <td class="num vg-num">{{ row.posted }}</td>
                <td class="num vg-num">{{ row.sampleApply }}<span v-if="row.sampleWait" class="cg-amber"> ({{ t('creatorHub.outreach.groups.sampleWait', { n: row.sampleWait }) }})</span></td>
                <td class="vg-num ch-nowrap" :class="{ 'cg-amber': row.status === 'ongoing' && daysLeft(row) <= GROUP_ENDING_DAYS }">{{ formatDate(row.endAt) }}<span v-if="row.status === 'ongoing'" class="vg-muted"> · {{ t('creatorHub.outreach.groups.daysLeft', { n: daysLeft(row) }) }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="pages > 1" class="cg-pager">
          <button :title="t('uiHint.prev')" :aria-label="t('uiHint.prev')" class="vg-icon-btn" :disabled="pageNo <= 1" @click="go(pageNo - 1)"><ChevronLeft :size="15" /></button>
          <span class="vg-num">{{ pageNo }} / {{ pages }}</span>
          <button :title="t('uiHint.next')" :aria-label="t('uiHint.next')" class="vg-icon-btn" :disabled="pageNo >= pages" @click="go(pageNo + 1)"><ChevronRight :size="15" /></button>
        </div>

        <div v-if="selectedRows.length" class="cg-actbar" data-testid="creator-outreach-groups-actbar">
          <b>{{ t('creatorHub.outreach.groups.picked', { n: selectedRows.length }) }}</b>
          <span class="vg-muted">{{ t('creatorHub.outreach.groups.pickedSum', { people: formatCount(selectedTotals.creators), accepted: formatCount(selectedTotals.accepted), waiting: formatCount(selectedTotals.waiting) }) }}</span>
          <button class="vg-link" @click="selected = new Map()">{{ t('creatorHub.outreach.groups.clearPick') }}</button>
          <div class="cg-actbar__r">
            <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="busy" @click="openDialog('fill')"><ListPlus :size="13" />{{ t('creatorHub.outreach.groups.fill') }}</button>
            <button class="vg-btn vg-btn--sm vg-btn--outline" :disabled="busy" @click="openDialog('products')"><Package :size="13" />{{ t('creatorHub.outreach.groups.products') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--outline" :disabled="busy" @click="quickOp('renew')"><Repeat :size="13" />{{ t('creatorHub.outreach.groups.renew') }}</button>
            <button v-need="['creators','contactCreators']" class="vg-btn vg-btn--sm vg-btn--outline cg-danger" :disabled="busy" @click="quickOp('end')"><CircleX :size="13" />{{ t('creatorHub.outreach.groups.end') }}</button>
            <button class="vg-btn vg-btn--sm vg-btn--primary" :disabled="busy" data-testid="creator-outreach-groups-clean-picked" @click="openDialog('clean')"><Eraser :size="13" />{{ t('creatorHub.outreach.groups.cleanPicked', { n: formatCount(selectedTotals.waiting) }) }}</button>
          </div>
        </div>
      </section>
    </template>

    <ChGroupCleanDialog :open="dialog === 'clean'" :shop="shop" :picked="selectedRows" :summary="summary" @close="dialog = null" @started="onStarted" />
    <ChGroupFillDialog :open="dialog === 'fill'" :shop="shop" :picked="selectedRows" @close="dialog = null" @started="onStarted" />
    <ChGroupProductsDialog :open="dialog === 'products'" :shop="shop" :picked="selectedRows" :thumbs="thumbs" @close="dialog = null" @started="onStarted" />
  </div>
</template>
