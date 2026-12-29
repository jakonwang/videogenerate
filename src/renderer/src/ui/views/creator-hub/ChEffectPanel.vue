<script setup lang="ts">
// 邀约效果：发出去之后人掉在哪一步、选人准不准、哪段话术好；切到「看投入回报」看钱。
import { computed, ref, watch } from 'vue'
import { BarChart3, Lightbulb, Loader2, PackageCheck, Percent, Search, Send, Trophy, Video, Wallet } from 'lucide-vue-next'
import { useI18n } from 'vue-i18n'
import { usePageLoader } from '@/lib/pageCache'
import type { CreatorHubShop } from '../../../../../shared/creatorHub'
import type { EffectStage } from '../../../../../shared/creatorFit'
import type { OutreachBatchEffect, OutreachFunnel } from '../../../../../shared/creatorOutreach'
import { brokenAvatars } from './brokenAvatars'
import { creatorHubError, formatCount, formatDate, formatDateTime, formatMoney, formatMoneyShort, formatPercent, shopMoney } from './creatorHubFormat'

const props = defineProps<{ shops: CreatorHubShop[]; shopId?: string; showShop: boolean; /** 只看最近几天发的；不带就是全部 */ days?: number }>()
const emit = defineEmits<{ notify: [text: string, tone: 'info' | 'success' | 'error']; goFind: []; goSamples: [stage: 'toShip' | 'awaiting']; goTasks: [] }>()
const { t } = useI18n()
const api = window.api.tiktokCreatorHub

const funnel = ref<OutreachFunnel | null>(null)
const loader = usePageLoader()
const view = ref<'flow' | 'money'>('flow')
async function load() {
  const { shopId, days } = props
  try {
    await loader.run(`creatorHub.outreachEffect3:${shopId || ''}:${days || 'all'}`, () => api.outreachFunnel(shopId, days), (value) => { funnel.value = value })
  } catch (error) { emit('notify', creatorHubError(error, t), 'error') }
}
watch(() => [props.shopId, props.days], () => { funnel.value = null; void load() }, { immediate: true })

const share = (part: number, whole: number) => (whole ? formatPercent(part / whole, 0) : '–')
/** 每 100 人里几人：不到 1 人的留一位小数，别写成 0 */
function per100(part: number, whole: number) {
  const value = whole ? (part / whole) * 100 : 0
  return value > 0 && value < 1 ? value.toFixed(1) : String(Math.round(value))
}
const cells = computed(() => {
  const f = funnel.value
  if (!f) return []
  const people = f.creators
  return [
    { key: 'creators', count: people, note: '', stage: '' },
    { key: 'responded', count: f.responded, note: t('creatorHub.outreach.effect.per100', { n: per100(f.responded, people) }), stage: 'respond' },
    { key: 'shipped', count: f.shipped, note: t('creatorHub.outreach.effect.ofResponded', { rate: share(f.shipped, f.responded) }), stage: 'ship' },
    { key: 'posted', count: f.posted, note: t('creatorHub.outreach.effect.ofShipped', { rate: share(f.shippedPosted, f.shipped) }), stage: 'post' },
    { key: 'sold', count: f.sold, note: t('creatorHub.outreach.effect.ofPosted', { rate: share(f.postedSold, f.posted) }), stage: 'sell' },
  ].map((cell) => ({ ...cell, low: cell.stage === f.stage, width: people ? Math.min(100, (cell.count / people) * 100) : 0 }))
})

/** 一档不到这么多人，比例不可信 */
const FIT_MIN = 30
const FIT_TONE = { strong: 'success', maybe: 'info', weak: 'neutral' } as const
const fitRows = computed(() => {
  const rows = (funnel.value?.fit || []).map((item) => ({ ...item, rate: item.invited ? item.responded / item.invited : 0, enough: item.invited >= FIT_MIN }))
  const top = Math.max(0, ...rows.filter((item) => item.enough).map((item) => item.rate))
  return rows.map((item) => ({ ...item, width: item.enough && top ? (item.rate / top) * 100 : 0 }))
})
const fitKnown = computed(() => fitRows.value.some((item) => item.invited))
/** 「很适合」的回应是「不太适合」的几倍；人不够就不说 */
const fitTimes = computed(() => {
  const strong = fitRows.value.find((item) => item.level === 'strong')
  const weak = fitRows.value.find((item) => item.level === 'weak')
  if (!strong?.enough || !weak?.enough || !weak.rate || strong.rate < weak.rate * 1.5) return ''
  const times = strong.rate / weak.rate
  return times >= 3 ? String(Math.round(times)) : times.toFixed(1)
})
const messages = computed(() => {
  const list = funnel.value?.compare?.messages || []
  const top = Math.max(0, ...list.map((item) => item.rate))
  return list.map((item, index) => ({ ...item, label: String.fromCharCode(65 + index), width: top ? (item.rate / top) * 100 : 0 }))
})

const advice = computed(() => {
  const stage = funnel.value?.stage || 'few'
  const desc = stage === 'respond' && fitTimes.value ? t('creatorHub.outreach.effect.diag.respondTimes', { times: fitTimes.value }) : t(`creatorHub.outreach.effect.diag.${stage}Desc`)
  return { stage, title: t(`creatorHub.outreach.effect.diag.${stage}`), desc, bad: ['respond', 'ship', 'post', 'sell'].includes(stage) }
})
const ACTIONS = {
  few: { label: 'find', icon: Search, run: () => emit('goFind') },
  ok: { label: 'find', icon: Search, run: () => emit('goFind') },
  respond: { label: 'find', icon: Search, run: () => emit('goFind') },
  early: { label: 'tasks', icon: Send, run: () => emit('goTasks') },
  ship: { label: 'ship', icon: PackageCheck, run: () => emit('goSamples', 'toShip') },
  post: { label: 'post', icon: Video, run: () => emit('goSamples', 'awaiting') },
  sell: { label: 'money', icon: Wallet, run: () => { view.value = 'money' } },
} satisfies Record<EffectStage, { label: string; icon: unknown; run: () => void }>
const action = computed(() => ACTIONS[advice.value.stage])
const stageTone = (stage: EffectStage) => (stage === 'ok' ? 'success' : stage === 'few' || stage === 'early' ? 'neutral' : 'warning')

const DAY = 86_400_000
const groupsOld = computed(() => Boolean(funnel.value?.groupsAt && Date.now() - funnel.value.groupsAt > 2 * DAY))

/* 钱 */
const money = (value: number) => formatMoney(value, funnel.value?.currency || shopMoney(props.shops, props.shopId || props.shops[0]?.id))
const spend = (batch: OutreachBatchEffect) => batch.spend ?? (batch.sampleCost || 0) + (batch.commissionPaid || 0)
const batchMoney = (batch: { shopId?: string }, value: number) => formatMoneyShort(value, shopMoney(props.shops, batch.shopId || props.shopId || props.shops[0]?.id))
const batchNote = (batch: OutreachBatchEffect) => [props.showShop ? batch.shopName : '', batch.commission != null ? t('creatorHub.outreach.effect.commissionLabel', { n: batch.commission }) : '', formatDate(batch.at)].filter(Boolean).join(' · ')
const worst = computed(() => { const list = funnel.value?.compare?.products || []; return list.length > 1 ? list[list.length - 1] : null })
</script>

<template>
  <div class="vg-stack" data-testid="creator-hub-outreach-effect">
    <div v-if="!funnel" class="vg-card vg-empty"><Loader2 v-if="loader.loading.value" :size="22" class="vg-spin" /><button v-else class="vg-btn vg-btn--sm vg-btn--outline" @click="load">{{ t('creatorHub.actions.retry') }}</button></div>
    <div v-else-if="!funnel.invited" class="vg-card vg-empty">
      <span class="vg-empty__icon"><BarChart3 :size="26" /></span>
      <h3>{{ t(days ? 'creatorHub.outreach.effect.emptyDays' : 'creatorHub.outreach.effect.empty', { n: days || 0 }) }}</h3>
      <p>{{ t('creatorHub.outreach.effect.hint') }}</p>
    </div>
    <template v-else>
      <section class="vg-card vg-card--flush">
        <div class="oe-head">
          <span class="vg-card__title">{{ t('creatorHub.outreach.effect.where') }}</span>
          <span v-if="funnel.groupsAt" class="oe-head__right" :class="groupsOld ? 'km-tag warning' : 'vg-muted vg-num'" data-testid="creator-hub-effect-time">{{ t('creatorHub.outreach.effect.groupsAt', { time: formatDateTime(funnel.groupsAt).slice(5) }) }}</span>
        </div>
        <div class="oe-funnel" data-testid="creator-hub-effect-funnel">
          <div v-for="cell in cells" :key="cell.key" class="oe-cell" :class="{ 'is-low': cell.low }">
            <small>{{ t(`creatorHub.outreach.effect.step.${cell.key}`) }}</small>
            <b>{{ t('creatorHub.outreach.trial.people', { n: formatCount(cell.count) }) }}</b>
            <span>{{ cell.note }}</span>
            <div class="oe-bar"><i :style="{ width: `${cell.width}%` }" /></div>
          </div>
        </div>
        <div class="oe-advice" data-testid="creator-hub-effect-advice">
          <Lightbulb :size="18" :class="{ 'is-bad': advice.bad }" />
          <div><b>{{ advice.title }}</b><small>{{ advice.desc }}</small></div>
          <button class="vg-btn" :class="{ 'vg-btn--primary': advice.bad }" data-testid="creator-hub-effect-action" @click="action.run()"><component :is="action.icon" :size="14" />{{ t(`creatorHub.outreach.effect.go.${action.label}`) }}</button>
        </div>
      </section>

      <div v-if="view === 'flow'" class="oe-two" data-testid="creator-hub-effect-compare">
        <section class="vg-card">
          <h4 class="oe-title">{{ t('creatorHub.outreach.effect.fitTitle') }}</h4>
          <template v-if="fitKnown">
            <div v-for="item in fitRows" :key="item.level" class="oe-row">
              <span class="km-tag" :class="FIT_TONE[item.level]">{{ t(`creatorHub.outreach.fit.${item.level}`) }}</span>
              <div class="oe-bar"><i :style="{ width: `${item.width}%` }" /></div>
              <small>{{ item.enough ? t('creatorHub.outreach.effect.per100Reply', { n: per100(item.responded, item.invited) }) : t('creatorHub.outreach.effect.fewPeople', { n: item.invited }) }}</small>
            </div>
          </template>
          <p v-else class="oe-none">{{ t('creatorHub.outreach.effect.fitNone') }}</p>
        </section>
        <section class="vg-card">
          <h4 class="oe-title">{{ t('creatorHub.outreach.effect.msgTitle') }}</h4>
          <template v-if="messages.length > 1">
            <div v-for="item in messages" :key="item.text" class="oe-row oe-row--msg">
              <span class="vg-ellipsis" :title="item.text">{{ item.label }}「{{ item.text }}…」</span>
              <div class="oe-bar"><i :style="{ width: `${item.width}%` }" /></div>
              <small>{{ t('creatorHub.outreach.effect.per100Reply', { n: per100(item.responded, item.invited) }) }}</small>
            </div>
          </template>
          <p v-else class="oe-none">{{ t('creatorHub.outreach.effect.needMore') }}</p>
        </section>
      </div>
      <div v-else class="oe-two" data-testid="creator-hub-effect-money-compare">
        <div class="ce-card">
          <h4><Percent :size="13" />{{ t('creatorHub.outreach.effect.cmpCommission') }}</h4>
          <template v-if="(funnel.compare?.commissions.length || 0) > 1">
            <p v-for="item in funnel.compare!.commissions" :key="item.commission"><span>{{ t('creatorHub.outreach.effect.commissionLabel', { n: item.commission }) }} · {{ t('creatorHub.outreach.effect.sampledRate', { rate: formatPercent(item.rate, 0) }) }}</span><b class="vg-num">{{ item.roi != null ? t('creatorHub.ledger.times', { n: item.roi.toFixed(1) }) : '–' }}</b></p>
            <small>{{ t('creatorHub.outreach.effect.commissionNote') }}</small>
          </template>
          <small v-else>{{ t('creatorHub.outreach.effect.needMore') }}</small>
        </div>
        <div class="ce-card">
          <h4><Trophy :size="13" />{{ t('creatorHub.outreach.effect.cmpProduct') }}</h4>
          <template v-if="funnel.compare?.products.length">
            <p v-for="item in funnel.compare.products.slice(0, 2)" :key="item.productId"><span :title="item.title">{{ item.title }}</span><b>{{ t('creatorHub.outreach.effect.shipToSold', { rate: formatPercent(item.rate, 0) }) }}</b></p>
            <small v-if="worst">{{ t('creatorHub.outreach.effect.productWorst', { title: worst.title.slice(0, 24), shipped: worst.shipped, sold: worst.sold }) }}</small>
          </template>
          <small v-else>{{ t('creatorHub.outreach.effect.needMore') }}</small>
        </div>
      </div>

      <section class="vg-card vg-card--flush">
        <div class="oe-head">
          <span class="vg-card__title">{{ t('creatorHub.outreach.effect.batches') }}</span>
          <span v-if="view === 'money'" class="vg-muted">{{ t('creatorHub.outreach.effect.gmv') }} <b class="vg-num">{{ money(funnel.gmv) }}</b> · {{ t('creatorHub.outreach.effect.netHint') }}</span>
          <div class="vg-seg vg-seg--sm oe-head__right">
            <button v-for="key in (['flow', 'money'] as const)" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': view === key }" :data-testid="`creator-hub-effect-view-${key}`" @click="view = key">{{ t(`creatorHub.outreach.effect.view.${key}`) }}</button>
          </div>
        </div>
        <div class="ch-table-scroll">
          <table class="vg-table vg-table--compact" data-testid="creator-hub-effect-batches">
            <thead>
              <tr v-if="view === 'flow'"><th style="min-width: 220px">{{ t('creatorHub.outreach.effect.colBatch') }}</th><th class="num">{{ t('creatorHub.outreach.effect.sent') }}</th><th class="num">{{ t('creatorHub.outreach.effect.step.responded') }}</th><th class="num">{{ t('creatorHub.outreach.effect.step.shipped') }}</th><th class="num">{{ t('creatorHub.outreach.effect.step.posted') }}</th><th class="num">{{ t('creatorHub.outreach.effect.step.sold') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colStrong') }}</th><th>{{ t('creatorHub.outreach.effect.colStage') }}</th></tr>
              <tr v-else><th style="min-width: 220px">{{ t('creatorHub.outreach.effect.colBatch') }}</th><th>{{ t('creatorHub.outreach.effect.colText') }}</th><th class="num">{{ t('creatorHub.outreach.effect.gmv') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colCost') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colNet') }}</th><th class="num">{{ t('creatorHub.outreach.effect.colRoi') }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="batch in funnel.batches" :key="batch.taskId">
                <td>
                  <div class="ch-person">
                    <img v-if="batch.products?.[0]?.thumb && !brokenAvatars.has(batch.products[0].thumb)" class="vg-avatar oe-thumb" :src="batch.products[0].thumb" alt="" referrerpolicy="no-referrer" @error="brokenAvatars.add(batch.products[0].thumb)" />
                    <div class="co-task-name"><b>{{ batch.name }}</b><small>{{ batchNote(batch) }}</small></div>
                  </div>
                </td>
                <template v-if="view === 'flow'">
                  <td class="num">{{ formatCount(batch.invited) }}</td>
                  <td class="num">{{ formatCount(batch.responded) }}</td>
                  <td class="num">{{ formatCount(batch.shipped) }}</td>
                  <td class="num">{{ formatCount(batch.posted) }}</td>
                  <td class="num">{{ formatCount(batch.sold) }}</td>
                  <td class="num">{{ batch.strongShare != null ? formatPercent(batch.strongShare, 0) : '–' }}</td>
                  <td><span class="km-tag" :class="stageTone(batch.stage)">{{ t(`creatorHub.outreach.effect.stage.${batch.stage}`) }}</span></td>
                </template>
                <template v-else>
                  <td class="vg-muted"><span class="vg-ellipsis oe-text" :title="batch.message">{{ batch.message || '–' }}</span></td>
                  <td class="num">{{ batchMoney(batch, batch.gmv) }}</td>
                  <td class="num">{{ batchMoney(batch, spend(batch)) }}</td>
                  <td class="num" :class="{ 'oe-loss': (batch.net || 0) < 0 }">{{ batchMoney(batch, batch.net || 0) }}</td>
                  <td class="num" :class="{ 'oe-loss': batch.roi != null && batch.roi < 1 && !batch.costMissing }"><span v-if="batch.costMissing" class="km-tag neutral" :title="t('creatorHub.outreach.effect.incompleteHint')">{{ t('creatorHub.outreach.effect.incomplete') }}</span><template v-else>{{ batch.roi != null ? `${batch.roi.toFixed(1)}×` : '–' }}</template></td>
                </template>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </template>
  </div>
</template>
