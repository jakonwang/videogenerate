<script setup lang="ts">
// 样品效果：每个达人一笔账（寄了几个、成本、发了几个视频、带来多少 GMV、样品 ROI），最后给建议。
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { AlertTriangle, BarChart3, ListPlus, Package, RefreshCw, Search, Trash2, TrendingUp, Video } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import type { SampleAdvice, SampleEffectPage } from '../../../../../shared/creatorSamples'
import { brokenAvatars } from './brokenAvatars'
import ChPager from './ChPager.vue'
import ChSaveListDialog from './ChSaveListDialog.vue'
import { initialOf, creatorHubError, formatCount, formatMoney, formatMoneyShort, formatPercent, shopMoney, sumMoney } from './creatorHubFormat'

type Tone = 'success' | 'error' | 'info'
const props = defineProps<{ shopId?: string; shops: CreatorHubShop[]; showShop: boolean; tick: number }>()
const emit = defineEmits<{ notify: [text: string, tone?: Tone] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const page = ref<SampleEffectPage | null>(null)
const advice = ref<'all' | SampleAdvice>('all')
const query = ref('')
const pageNo = ref(1)
const pageSize = ref(20)
const picked = ref(new Set<string>())
const listOpen = ref(false)

const { run } = usePageLoader()
const failed = ref('')
async function load() {
  const shopId = props.shopId
  failed.value = ''
  try {
    await run(`creator:samplesEffect:${shopId || ''}`, () => api.samplesEffect(shopId), (value) => { page.value = value })
  } catch (err) {
    failed.value = creatorHubError(err, t)
    if (page.value) emit('notify', failed.value, 'error')
  }
}
let timer: ReturnType<typeof setTimeout> | null = null
watch(() => props.shopId, () => { page.value = null; picked.value = new Set(); void load() }, { immediate: true })
watch(() => props.tick, () => { if (!timer) timer = setTimeout(() => { timer = null; void load() }, 1500) })
onBeforeUnmount(() => { if (timer) clearTimeout(timer) })
watch([advice, query], () => { pageNo.value = 1 })

const key = (row: { shopId: string; creatorId: string }) => `${row.shopId}:${row.creatorId}`
const rows = computed(() => page.value?.rows || [])
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return rows.value.filter((row) => (advice.value === 'all' || row.advice === advice.value) && (!q || `${row.handle} ${row.nickname}`.toLowerCase().includes(q)))
})
const paged = computed(() => filtered.value.slice((pageNo.value - 1) * pageSize.value, pageNo.value * pageSize.value))
const money = (shopId: string, value: number) => formatMoney(value, shopMoney(props.shops, shopId))
const total = (pick: (row: SampleEffectPage['rows'][number]) => number) => {
  const sum = sumMoney(rows.value, pick, (row) => row.shopId, props.shops)
  return formatMoneyShort(sum.value, sum.currency)
}
const summary = computed(() => page.value?.summary)
/** 合计净赚只加账算得清的达人；另外说清还有几位没算进来 */
const earned = computed(() => {
  const known = rows.value.filter((row) => row.net != null)
  const sum = sumMoney(known, (row) => row.net || 0, (row) => row.shopId, props.shops)
  return { known: known.length, unsure: rows.value.length - known.length, net: sum.value, text: formatMoneyShort(sum.value, sum.currency) }
})
const adviceTone: Record<SampleAdvice, string> = { again: 'vg-pill--green', stop: 'vg-pill--red', wait: '' }
function adviceNote(row: SampleEffectPage['rows'][number]) {
  if (row.advice === 'stop' && row.fulfilled === 0) return t('creatorHub.samples.effect.noteNoVideo', { n: row.shipped })
  if (row.advice === 'stop') return t('creatorHub.samples.effect.noteNoSale')
  if (row.advice === 'wait' && row.fulfilled > 0 && row.gmv <= 0) return t('creatorHub.samples.effect.noteNoSaleYet')
  return ''
}

const allPicked = computed(() => paged.value.length > 0 && paged.value.every((row) => picked.value.has(key(row))))
function toggle(id: string) {
  const next = new Set(picked.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  picked.value = next
}
function toggleAll() {
  const next = new Set(picked.value)
  for (const row of paged.value) { if (allPicked.value) next.delete(key(row)); else next.add(key(row)) }
  picked.value = next
}
function pickAgain() {
  picked.value = new Set(rows.value.filter((row) => row.advice === 'again').map(key))
  listOpen.value = true
}
async function addToList(payload: { listId?: string; newListName?: string }) {
  const ids = [...picked.value]
  if (!ids.length) return
  try {
    let listId = payload.listId
    if (!listId && payload.newListName) listId = (await api.createList(payload.newListName)).id
    if (listId) {
      const result = await api.setListMembers({ ids, listId, member: true })
      emit('notify', t('creatorHub.find.lists.added', { count: result.changed }), 'success')
    }
    listOpen.value = false
    picked.value = new Set()
  } catch (err) { emit('notify', creatorHubError(err, t), 'error') }
}
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-sample-effect">
    <div class="cg-quota">
      <div class="cg-q">
        <small><Package :size="13" />{{ t('creatorHub.samples.effect.shipped') }}</small>
        <b class="vg-num">{{ summary ? formatCount(summary.shipped) : '–' }}<span> {{ t('creatorHub.samples.effect.creators', { n: formatCount(summary?.creators || 0) }) }}</span></b>
        <p>{{ summary?.cost ? t('creatorHub.samples.effect.cost', { cost: total((row) => row.cost) }) : t('creatorHub.samples.effect.noCostYet') }}<template v-if="summary?.cost && summary.costMissing"> · {{ t('creatorHub.samples.costMissingN', { n: summary.costMissing }) }}</template></p>
      </div>
      <div class="cg-q">
        <small><Video :size="13" />{{ t('creatorHub.samples.effect.fulfilled') }}</small>
        <b class="vg-num">{{ formatPercent(summary?.fulfilledRate, 0) }}<span>{{ t('creatorHub.samples.effect.videosN', { n: formatCount(summary?.fulfilled || 0) }) }}</span></b>
        <div class="cg-meter"><u :style="{ width: `${Math.round((summary?.fulfilledRate || 0) * 100)}%` }" /></div>
      </div>
      <div class="cg-q">
        <small><TrendingUp :size="13" />{{ t('creatorHub.samples.effect.gmv') }}</small>
        <b class="vg-num">{{ total((row) => row.gmv) }}</b>
        <p v-if="summary"><span :style="earned.known && earned.net < 0 ? { color: 'var(--km-danger)' } : {}">{{ earned.known ? t('creatorHub.samples.effect.net', { n: earned.text }) : t('creatorHub.samples.effect.roiNone') }}</span><template v-if="earned.known && earned.unsure"> · {{ t('creatorHub.samples.effect.netUnsure', { n: earned.unsure }) }}</template></p>
      </div>
      <div class="cg-q" :class="{ 'is-warn': (summary?.wasted || 0) > 0 }">
        <small><Trash2 :size="13" />{{ t('creatorHub.samples.effect.wasted') }}</small>
        <b class="vg-num">{{ formatCount(summary?.wasted || 0) }}<span> {{ t('creatorHub.samples.effect.people') }}</span></b>
        <p>{{ summary?.wastedCost ? t('creatorHub.samples.effect.wastedHint', { cost: total((row) => (row.advice === 'stop' || (row.fulfilled === 0 && row.overdue > 0) ? row.cost : 0)) }) : t('creatorHub.samples.effect.wastedHintNoCost') }}</p>
      </div>
    </div>

    <section class="vg-card vg-card--flush cg-card">
      <div class="cg-fbar">
        <div class="vg-seg vg-seg--sm">
          <button v-for="item in (['all', 'again', 'stop', 'wait'] as const)" :key="item" type="button" class="vg-seg__btn" :class="{ 'is-active': advice === item }" @click="advice = item">
            {{ t(`creatorHub.samples.effect.tab.${item}`) }}<em class="cg-n">{{ formatCount(page?.counts[item] || 0) }}</em>
          </button>
        </div>
        <label class="vg-search" style="margin-left: auto; width: 220px"><Search :size="15" /><input v-model="query" class="vg-input" :placeholder="t('creatorHub.samples.effect.search')" /></label>
        <button class="vg-btn vg-btn--sm vg-btn--soft" :disabled="!page?.counts.again" @click="pickAgain"><ListPlus :size="13" />{{ t('creatorHub.samples.effect.saveAgain', { n: page?.counts.again || 0 }) }}</button>
      </div>
      <div v-if="failed && !page" class="vg-empty" role="alert">
        <span class="vg-empty__icon"><AlertTriangle :size="26" /></span>
        <h3>{{ failed }}</h3>
        <button class="vg-btn vg-btn--sm vg-btn--outline" @click="load"><RefreshCw :size="13" />{{ t('creatorHub.samples.retry') }}</button>
      </div>
      <div v-else-if="!filtered.length" class="vg-empty">
        <span class="vg-empty__icon"><BarChart3 :size="26" /></span>
        <h3>{{ page ? (rows.length ? t('creatorHub.samples.noMatch') : t('creatorHub.samples.effect.empty')) : t('creatorHub.samples.review.loading') }}</h3>
      </div>
      <template v-else>
        <div class="ch-table-scroll">
          <table class="vg-table vg-table--compact cs-table">
            <thead>
              <tr>
                <th class="cs-check"><input type="checkbox" :checked="allPicked" :aria-label="t('creatorHub.samples.review.pickAll')" @change="toggleAll" /></th>
                <th>{{ t('creatorHub.samples.colCreator') }}</th>
                <th v-if="showShop">{{ t('creatorHub.samples.colShop') }}</th>
                <th class="num">{{ t('creatorHub.samples.effect.colShipped') }}</th>
                <th class="num">{{ t('creatorHub.samples.colCost') }}</th>
                <th class="num">{{ t('creatorHub.samples.effect.colVideos') }}</th>
                <th class="num">{{ t('creatorHub.samples.effect.colGmv') }}</th>
                <th class="num">{{ t('creatorHub.samples.effect.colNet') }}</th>
                <th>{{ t('creatorHub.samples.effect.colAdvice') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in paged" :key="key(row)" :class="{ 'is-picked': picked.has(key(row)) }">
                <td class="cs-check"><input type="checkbox" :checked="picked.has(key(row))" @change="toggle(key(row))" /></td>
                <td>
                  <div class="ch-person">
                    <img v-if="row.avatar && !brokenAvatars.has(row.avatar)" class="vg-avatar" :src="row.avatar" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(row.avatar)" />
                    <span v-else class="vg-avatar">{{ initialOf(row.nickname || row.handle) }}</span>
                    <div class="vg-list__main"><span class="vg-list__title">{{ row.nickname || row.handle }}</span><span class="vg-list__sub">@{{ row.handle }} · {{ t('creatorHub.samples.followers', { count: formatCount(row.followers || 0) }) }}</span></div>
                  </div>
                </td>
                <td v-if="showShop" class="vg-muted">{{ shops.find((item) => item.id === row.shopId)?.name || '-' }}</td>
                <td class="num vg-num">{{ row.shipped }}</td>
                <td class="num vg-num">{{ row.costMissing < row.shipped ? money(row.shopId, row.cost) : t('creatorHub.samples.noCost') }}<small v-if="row.costMissing && row.costMissing < row.shipped" class="vg-muted cs-sub">{{ t('creatorHub.samples.costMissingN', { n: row.costMissing }) }}</small></td>
                <td class="num vg-num">{{ row.fulfilled }}/{{ row.shipped }}</td>
                <td class="num vg-num">{{ money(row.shopId, row.gmv) }}</td>
                <td class="num vg-num" :style="row.net != null && row.net < 0 ? { color: 'var(--km-danger)' } : {}">
                  <template v-if="row.net != null">{{ money(row.shopId, row.net) }}<small v-if="row.roi != null" class="vg-muted cs-sub" :title="t('creatorHub.samples.effect.backHint')">{{ t('creatorHub.samples.effect.back', { n: row.roi.toFixed(1) }) }}</small></template>
                  <span v-else class="km-tag km-tag--neutral">{{ t('creatorHub.samples.effect.incomplete') }}</span>
                </td>
                <td class="ch-nowrap"><span class="vg-pill" :class="adviceTone[row.advice]">{{ t(`creatorHub.samples.effect.advice.${row.advice}`) }}</span><small v-if="adviceNote(row)" class="vg-muted"> · {{ adviceNote(row) }}</small></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="ch-pager-wrap"><ChPager v-model:page="pageNo" v-model:page-size="pageSize" :total="filtered.length" /></div>
        <div v-if="picked.size && !listOpen" class="cg-actbar">
          <b>{{ t('creatorHub.samples.review.picked', { n: picked.size }) }}</b>
          <div class="cg-actbar__r">
            <button class="vg-btn vg-btn--sm vg-btn--ghost" @click="picked = new Set()">{{ t('creatorHub.samples.review.clearPick') }}</button>
            <button class="vg-btn vg-btn--sm vg-btn--primary" @click="listOpen = true"><ListPlus :size="13" />{{ t('creatorHub.samples.effect.toList') }}</button>
          </div>
        </div>
      </template>
      <p class="vg-muted cs-foot-note">{{ t('creatorHub.samples.effect.ruleNote') }}</p>
    </section>
    <ChSaveListDialog :open="listOpen" :count="picked.size" @close="listOpen = false" @save="addToList" />
  </div>
</template>
