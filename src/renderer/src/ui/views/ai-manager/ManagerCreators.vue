<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { ArrowRight, MessageCircle, Package, RefreshCw, Trophy, TrendingUp, Users, Video } from 'lucide-vue-next'
import type { AiManagerArea, AiManagerCreatorShop } from '../../../../../shared/aiManager'
import ApprovalRow from './ApprovalRow.vue'
import RepeatOutCard from './RepeatOutCard.vue'
import { imgSrc, type useAiManager } from './useAiManager'

/** 达人日报：昨天达人带来的成交、新出单的达人、待审样品、超期没发视频、新回复；店长说 + 今天该做的 3 件事。
 *  compact = 总览里那块；完整版在「达人」页，下面再列出达人的批准卡 */
const props = defineProps<{ manager: ReturnType<typeof useAiManager>; compact?: boolean }>()
const emit = defineEmits<{ tab: [key: 'approvals' | 'settings'] }>()
const { t } = useI18n()
const router = useRouter()
const { state, busy, approve, skip, load } = props.manager

const shops = computed(() => state.value?.creators?.shops || [])
const shopId = ref('')
watch(shops, (list) => { if (!list.some((item) => item.shopId === shopId.value)) shopId.value = list[0]?.shopId || '' }, { immediate: true })
const shop = computed<AiManagerCreatorShop | undefined>(() => shops.value.find((item) => item.shopId === shopId.value))
const effect = computed(() => shop.value?.effect)
const effectTables = computed(() => (effect.value ? [
  { key: 'byTalk', rows: effect.value.talks.map((row) => ({ ...row, name: t(`aiManager.creators.effect.${row.key}`) })) },
  { key: 'byStyle', rows: effect.value.styles.map((row) => ({ ...row, name: row.label || row.key })) },
] : []))
const pending = computed(() => (state.value?.pending || []).filter((item) => item.area === 'creators' && (!shop.value || item.key.includes(`:${shop.value.shopId}`))))

const money = (value: number, currency: string) => {
  const abs = Math.abs(value)
  const text = abs >= 1e9 ? `${(value / 1e9).toFixed(2)}B` : abs >= 1e6 ? `${(value / 1e6).toFixed(2)}M` : abs >= 1e4 ? `${Math.round(value / 1e3)}K` : String(Math.round(value))
  return `${text} ${currency}`
}
const compactNum = (value: number) => (value >= 1e6 ? `${(value / 1e6).toFixed(1)}M` : value >= 1e3 ? `${(value / 1e3).toFixed(1)}K` : String(Math.round(value || 0)))
const change = computed(() => {
  const item = shop.value
  if (!item || !item.prevGmv) return null
  return Math.round(((item.gmv - item.prevGmv) / item.prevGmv) * 100)
})
const dayText = computed(() => {
  const day = shop.value?.day
  if (!day) return ''
  const [, month, date] = day.split('-')
  return t('aiManager.creators.dayTitle', { month: Number(month), date: Number(date) })
})
const timeText = (at?: number) => (at ? new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const openTodo = (index: number) => {
  const todo = shop.value?.todo[index]
  if (todo?.proposalKey) emit('tab', 'approvals')
  else if (todo?.route) void router.push(todo.route)
}
const openHub = (tab: string) => router.push({ path: '/plugins/tiktok-creator-hub', query: { tab } })
const brokenAv = ref(new Set<string>())
const avOk = (url?: string) => Boolean(url && !brokenAv.value.has(url))
const avFail = (url?: string) => { if (url) brokenAv.value = new Set([...brokenAv.value, url]) }
const initial = (handle: string) => (handle || '?').slice(0, 1).toUpperCase()
const areaOff = computed(() => state.value && !state.value.settings.areas['creators' as AiManagerArea])
</script>

<template>
  <section class="aim-cr" :class="{ 'is-compact': compact }" data-testid="ai-manager-creators">
    <div v-if="areaOff" class="aim-card aim-cr__empty">
      <Users :size="20" /><p>{{ t('aiManager.creators.areaOff') }}</p>
      <button type="button" class="vg-btn vg-btn--sm vg-btn--primary" @click="emit('tab', 'settings')">{{ t('aiManager.creators.goSettings') }}</button>
    </div>
    <div v-else-if="!shop" class="aim-card aim-cr__empty">
      <Users :size="20" /><p>{{ t('aiManager.creators.noData') }}</p>
      <button type="button" class="vg-btn vg-btn--sm" @click="openHub('shops')">{{ t('aiManager.creators.goHub') }}</button>
    </div>

    <div v-else class="aim-cr__grid">
      <div class="aim-card aim-cr__main">
        <div class="aim-card__hd">
          <h3><Users :size="18" /> {{ t('aiManager.creators.reportTitle') }} · {{ dayText }}</h3>
          <select v-if="shops.length > 1" v-model="shopId" class="vg-select vg-select--sm aim-card__right" :aria-label="t('aiManager.creators.shop')">
            <option v-for="item in shops" :key="item.shopId" :value="item.shopId">{{ item.shopName }}</option>
          </select>
          <span v-else class="vg-muted aim-card__right aim-cr__shop">{{ shop.shopName }}</span>
        </div>
        <div v-if="shop.sync.state === 'expired' || shop.sync.state === 'failed'" class="vg-notice vg-notice--amber aim-cr__warn">
          <RefreshCw :size="14" />
          <span>{{ shop.sync.state === 'expired' ? t('aiManager.creators.syncExpired') : t('aiManager.creators.syncFailed', { error: shop.sync.error || '' }) }}</span>
          <button type="button" class="vg-btn vg-btn--xs" @click="openHub('shops')">{{ t('aiManager.creators.goFix') }}</button>
        </div>
        <div class="aim-cr__k5 vg-num">
          <div class="is-hot">
            <small><TrendingUp :size="13" />{{ t('aiManager.creators.kGmv') }}</small>
            <b>{{ money(shop.gmv, shop.currency) }}</b>
            <span v-if="change != null" :class="change >= 0 ? 'is-good' : 'is-bad'">{{ t('aiManager.creators.vsPrev', { pct: `${change >= 0 ? '+' : ''}${change}%` }) }}</span>
            <span v-else>{{ t('aiManager.creators.orders', { n: shop.orders }) }}</span>
          </div>
          <div>
            <small><Trophy :size="13" />{{ t('aiManager.creators.kNew') }}</small>
            <b>{{ t('aiManager.creators.people', { n: shop.newSellers.length }) }}</b>
            <span>{{ t('aiManager.creators.monthSellers', { n: shop.monthSellers }) }}</span>
          </div>
          <div :class="{ 'is-warn': shop.needLook }">
            <small><Package :size="13" />{{ t('aiManager.creators.kSamples') }}</small>
            <b>{{ shop.pendingSamples }}</b>
            <span>{{ t('aiManager.creators.needLook', { n: shop.needLook }) }}</span>
          </div>
          <div :class="{ 'is-bad': shop.overdue }">
            <small><Video :size="13" />{{ t('aiManager.creators.kOverdue') }}</small>
            <b>{{ t('aiManager.creators.people', { n: shop.overdue }) }}</b>
            <span>{{ t('aiManager.creators.nudgeToday', { n: shop.nudgeToday }) }}</span>
          </div>
          <div>
            <small><MessageCircle :size="13" />{{ t('aiManager.creators.kReplies') }}</small>
            <b>{{ shop.replies }}</b>
            <span>{{ t('aiManager.creators.waiting', { n: shop.repliesWaiting }) }}</span>
          </div>
        </div>
        <p class="aim-cr__say"><b>{{ t('aiManager.creators.says') }}</b>{{ shop.summary }}</p>
        <div v-if="shop.todo.length" class="aim-cr__todo">
          <div v-for="(todo, index) in shop.todo" :key="index">
            <span class="aim-cr__nb">{{ index + 1 }}</span>
            <div><b>{{ todo.text }}</b><small>{{ todo.sub }}</small></div>
            <button type="button" class="vg-btn vg-btn--sm" :class="{ 'vg-btn--primary': index === 0 }" @click="openTodo(index)">{{ t('aiManager.creators.goApprove') }}</button>
          </div>
        </div>
        <p v-else class="vg-muted aim-cr__none">{{ t('aiManager.creators.noTodo') }}</p>
        <p class="vg-muted aim-cr__foot">
          {{ shop.sync.at ? t('aiManager.creators.lastSync', { time: timeText(shop.sync.at) }) : t('aiManager.creators.neverSynced') }}
          <template v-if="shop.quota"> · {{ t('aiManager.creators.quota', { used: shop.quota.used, limit: shop.quota.limit }) }}</template>
        </p>
      </div>

      <div class="aim-card aim-cr__side">
        <div class="aim-card__hd"><h3><Trophy :size="18" /> {{ t('aiManager.creators.newTitle') }}</h3></div>
        <div v-if="shop.newSellers.length" class="aim-cr__stars vg-num">
          <div v-for="seller in shop.newSellers" :key="seller.handle">
            <span class="aim-cr__av"><img v-if="avOk(seller.avatar)" :src="imgSrc(seller.avatar!)" alt="" loading="lazy" referrerpolicy="no-referrer" @error="avFail(seller.avatar)" /><template v-else>{{ initial(seller.handle) }}</template></span>
            <div><b>{{ seller.nickname || seller.handle }}</b><small>@{{ seller.handle }} · <template v-if="seller.followers">{{ t('aiManager.creators.fans', { n: compactNum(seller.followers) }) }} · </template>{{ t(`aiManager.creators.note.${seller.note}`) }}</small></div>
            <b class="is-good">{{ money(seller.gmv, shop.currency) }}</b>
          </div>
        </div>
        <p v-else class="vg-muted aim-cr__none">{{ t('aiManager.creators.noNew') }}</p>
        <button type="button" class="vg-link aim-cr__more" @click="openHub('ledger')">{{ t('aiManager.creators.openLedger') }} <ArrowRight :size="13" /></button>
      </div>
    </div>

    <div v-if="!compact && !areaOff && effect" class="aim-card aim-cr__effect" data-testid="ai-manager-creator-effect">
      <div class="aim-card__hd"><h3><Video :size="18" /> {{ t('aiManager.creators.effect.title') }}</h3><span class="aim-card__meta">{{ t('aiManager.creators.effect.meta', { days: effect.days }) }}</span></div>
      <p class="vg-num">{{ t('aiManager.creators.effect.samples', { total: effect.samples.total, posted: effect.samples.posted, sold: effect.samples.sold }) }}</p>
      <div class="aim-cr__tables">
        <div v-for="table in effectTables" :key="table.key" class="vg-table-wrap">
          <table class="vg-table vg-table--compact">
            <thead><tr><th>{{ t(`aiManager.creators.effect.${table.key}`) }}</th><th v-for="col in ['sent', 'posted', 'sold', 'orders', 'rate']" :key="col" class="num">{{ t(`aiManager.creators.effect.${col}`) }}</th></tr></thead>
            <tbody>
              <tr v-for="row in table.rows" :key="row.key"><td class="aim-cr__name" :title="row.name">{{ row.name }}</td><td class="num">{{ row.total }}</td><td class="num">{{ row.posted }}</td><td class="num">{{ row.sold }}</td><td class="num">{{ row.orders }}</td><td class="num">{{ row.rate == null ? t('aiManager.creators.effect.unknown') : `${Math.round(row.rate * 100)}%` }}</td></tr>
              <tr v-if="!table.rows.length"><td colspan="6" class="vg-muted">{{ t('aiManager.creators.effect.none') }}</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <RepeatOutCard v-if="!compact && !areaOff && shop?.repeat?.out.length" :key="shop.shopId" :repeat="shop.repeat" @changed="load" />

    <div v-if="!compact && pending.length" class="aim-card aim-cr__list">
      <div class="aim-card__hd"><h3>{{ t('aiManager.creators.pendingTitle') }} <i class="aim-count">{{ pending.length }}</i></h3></div>
      <ApprovalRow v-for="item in pending" :key="item.id" :item="item" :busy="busy" @approve="(options) => approve(item.id, options)" @skip="skip(item.id)" />
    </div>
  </section>
</template>

<style scoped>
.aim-cr { display: flex; flex-direction: column; gap: 14px; }
.aim-cr__grid { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 14px; align-items: start; }
.aim-cr__empty { display: flex; align-items: center; gap: 12px; padding: 16px 18px; color: var(--theme-text-muted); }
.aim-cr__empty p { flex: 1; margin: 0; font-size: 13px; }
.aim-cr__empty svg { color: var(--km-brand-text); }
.aim-cr__shop { font-size: 13px; }
.aim-cr__warn { display: flex; align-items: center; gap: 8px; margin: 0 18px 10px; font-size: 13px; }
.aim-cr__warn span { flex: 1; }
.aim-cr__k5 { display: grid; grid-template-columns: minmax(0, 1.6fr) repeat(4, minmax(0, 1fr)); gap: 10px; padding: 12px 18px 0; }
.aim-cr__k5 > div { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 11px 12px; border: 1px solid var(--theme-divider); border-radius: 8px; background: var(--theme-panel-soft); }
.aim-cr__k5 > div.is-hot { border-color: color-mix(in srgb, var(--vg-accent) 35%, transparent); background: color-mix(in srgb, var(--vg-accent) 7%, var(--theme-panel)); }
.aim-cr__k5 small { display: flex; align-items: center; gap: 5px; overflow: hidden; font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-cr__k5 b { overflow: hidden; font-size: 18px; font-weight: 800; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-cr__k5 span { overflow: hidden; font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-cr__k5 .is-warn b { color: var(--vg-amber); }
.aim-cr__k5 .is-bad b { color: var(--vg-red); }
.aim-cr__k5 span.is-good, .aim-cr__stars .is-good { color: var(--vg-green, var(--vg-accent)); }
.aim-cr__k5 span.is-bad { color: var(--vg-red); }
.aim-cr__say { margin: 14px 18px 0; padding: 12px 14px; border-left: 3px solid var(--vg-accent); border-radius: 0 8px 8px 0; background: color-mix(in srgb, var(--vg-accent) 6%, transparent); font-size: 13px; line-height: 1.6; color: var(--theme-text-secondary, var(--theme-text)); }
.aim-cr__say b { color: var(--theme-text); }
.aim-cr__todo { display: flex; flex-direction: column; margin: 12px 18px 0; border: 1px solid var(--theme-divider); border-radius: 8px; }
.aim-cr__todo > div { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 10px 12px; border-bottom: 1px solid var(--theme-divider); }
.aim-cr__todo > div:last-child { border-bottom: 0; }
.aim-cr__todo b { display: block; overflow: hidden; font-size: 13px; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-cr__todo small { display: block; overflow: hidden; font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-cr__nb { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--vg-accent-soft); font-size: 12px; font-weight: 700; color: var(--km-brand-text); }
.aim-cr__none { margin: 12px 18px 0; font-size: 13px; }
.aim-cr__foot { margin: 10px 18px 14px; font-size: 12px; }
.aim-cr__stars { display: flex; flex-direction: column; padding: 0 16px; }
.aim-cr__stars > div { display: grid; grid-template-columns: 32px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 9px 0; border-bottom: 1px solid var(--theme-divider); }
.aim-cr__stars > div:last-child { border-bottom: 0; }
.aim-cr__stars div b { display: block; overflow: hidden; font-size: 13px; color: var(--theme-text); white-space: nowrap; text-overflow: ellipsis; }
.aim-cr__stars small { display: block; overflow: hidden; font-size: 12px; color: var(--theme-text-muted); white-space: nowrap; text-overflow: ellipsis; }
.aim-cr__av { display: grid; place-items: center; width: 32px; height: 32px; overflow: hidden; border-radius: 50%; background: var(--theme-panel-soft); font-size: 12px; font-weight: 700; color: var(--theme-text); }
.aim-cr__av img { width: 100%; height: 100%; object-fit: cover; }
.aim-cr__more { display: inline-flex; align-items: center; gap: 4px; margin: 8px 16px 14px; font-size: 13px; }
.aim-cr__list { padding-bottom: 4px; }
.aim-cr__effect > p { margin: 8px 18px 12px; font-size: 13px; color: var(--km-body); }
.aim-cr__tables { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; padding: 0 18px 16px; }
.aim-cr__name { max-width: 180px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
@media (max-width: 1400px) { .aim-cr__k5 { grid-template-columns: repeat(3, minmax(0, 1fr)); } .aim-cr__tables { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 1200px) {
  .aim-cr__grid { grid-template-columns: minmax(0, 1fr); }
  .aim-cr__k5 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .aim-cr__tables { grid-template-columns: minmax(0, 1fr); }
}
</style>
