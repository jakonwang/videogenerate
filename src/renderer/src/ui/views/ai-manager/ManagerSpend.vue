<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { vNeed } from '@/lib/teamNeed'
import { isOwner } from '@/lib/teamAccess'
import { ChevronDown, Download, Loader2, Package, RefreshCw, Tags } from 'lucide-vue-next'
import { thumbnailUrl } from '@/lib/localMedia'
import { isWasted, SPEND_PERIODS, SPEND_USES, type SpendClip, type SpendClipState, type SpendLedger, type SpendPart, type SpendPeriod, type SpendSum } from '../../../../../shared/spendLedger'
import SpendChart from './SpendChart.vue'
import SpendPrices from './SpendPrices.vue'
import { useSpendText } from './spendText'

/** AI 店长 · 花费：今天花了多少、每天多少、每条片多少 */
const { t, locale } = useI18n()
const { money, total, platformName } = useSpendText()
const api = window.api.contentHub
const ledger = shallowRef<SpendLedger | null>(null)
const loaded = ref(false)
const failed = ref(false)
const notice = ref('')
const busy = ref<'' | 'check' | 'export' | 'fill'>('')
const pricing = ref(false)
const period = ref<SpendPeriod>('today')
const only = ref<'all' | 'wasted'>('all')
const open = ref('')
const STEP = 20
const shown = ref(STEP)

let timer: ReturnType<typeof setTimeout> | undefined
let gone = false
async function load() {
  clearTimeout(timer)
  try {
    ledger.value = (await api.aiManagerSpendLedger?.()) ?? null
    failed.value = false
  } catch (error) {
    failed.value = true
    console.warn('[spend] ledger failed', error)
  }
  const first = !loaded.value
  loaded.value = true
  // 打开时后台会去和平台对账，过一会儿再读一次
  if (!gone) timer = setTimeout(load, first ? 12_000 : 60_000)
}
onMounted(load)
onBeforeUnmount(() => { gone = true; clearTimeout(timer) })

async function act(kind: 'check' | 'export' | 'fill', run: () => Promise<string>) {
  if (busy.value) return
  busy.value = kind
  notice.value = ''
  try { notice.value = await run() } catch (error) { notice.value = String((error as Error)?.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') } finally { busy.value = '' }
}
const check = () => act('check', async () => { const ok = await api.aiManagerSpendCheck(); await load(); return ok ? '' : t('aiManager.ledger.checkFailed') })
const exportSheet = () => act('export', async () => { const saved = await api.aiManagerSpendExport(String(locale.value).slice(0, 2)); return saved ? t('aiManager.ledger.exported', { path: saved.path }) : '' })
const fill = () => act('fill', async () => { const count = await api.aiManagerSpendFill(); await load(); return t('aiManager.ledger.filled', { count }) })

const range = computed(() => ledger.value!.ranges[period.value])
const uses = computed(() => SPEND_USES.map((use) => ({ use, sum: range.value.uses[use] })).filter((row) => row.sum.count))
const wasted = computed(() => (ledger.value?.clips || []).filter((clip) => isWasted(clip.state)))
const clips = computed(() => (only.value === 'wasted' ? wasted.value : ledger.value?.clips || []))
const wastedYuan = computed(() => wasted.value.reduce((sum, clip) => sum + clip.total.yuan, 0))
const unpricedModels = computed(() => (ledger.value?.models || []).filter((row) => row.unpriced).length)
const TONE: Record<SpendClipState, string> = { good: 'success', daily: 'neutral', check: 'warning', running: 'info', bad: 'danger', rejected: 'danger', gone: 'neutral' }
const when = (at: number) => new Date(at).toLocaleString([], { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const cell = (sum: SpendSum) => (sum.count ? total(sum) : '–')
const other = (clip: SpendClip): SpendSum => { const { look, chat } = clip.uses; return { yuan: look.yuan + chat.yuan, count: look.count + chat.count, unpriced: look.unpriced + chat.unpriced, est: look.est || chat.est } }
const basis = (part: SpendPart) => (part.own ? 'own' : part.unpriced === part.count ? 'none' : part.real ? 'real' : part.est ? 'est' : 'credits')
const checkedText = computed(() => {
  const checked = ledger.value?.checked
  return checked?.ok ? t('aiManager.ledger.checked', { time: when(checked.at) }) : t('aiManager.ledger.unchecked')
})
</script>

<template>
  <section class="spend" data-testid="ai-manager-spend-ledger">
    <div v-if="!loaded" class="vg-muted spend__wait"><Loader2 :size="14" class="vg-spin" /> {{ t('aiManager.loading') }}</div>
    <div v-else-if="!ledger" class="vg-empty"><p>{{ t(failed ? 'aiManager.ledger.loadFailed' : 'aiManager.ledger.unavailable') }}</p></div>
    <template v-else>
      <div class="spend__bar">
        <span class="spend__checked" data-testid="spend-checked">{{ checkedText }}</span>
        <span v-if="ledger.cap" class="spend__checked">{{ t('aiManager.ledger.cap', { used: ledger.cap.used.toLocaleString(), max: ledger.cap.max.toLocaleString() }) }}</span>
        <span class="spend__actions">
          <button v-if="typeof api.aiManagerSpendCheck === 'function' && isOwner()" type="button" class="vg-btn" :disabled="Boolean(busy)" data-testid="spend-check" @click="check"><RefreshCw :size="16" :class="{ 'vg-spin': busy === 'check' }" />{{ t('aiManager.ledger.check') }}</button>
          <button v-if="api.aiManagerSpendPrice && isOwner()" type="button" class="vg-btn" data-testid="spend-prices" @click="pricing = true"><Tags :size="16" />{{ t('aiManager.ledger.prices') }}<i v-if="unpricedModels" class="aim-count">{{ unpricedModels }}</i></button>
          <button v-if="typeof api.aiManagerSpendExport === 'function'" type="button" class="vg-btn" :disabled="Boolean(busy)" data-testid="spend-export" v-need="['approve', 'exportDelete']" @click="exportSheet"><Download :size="16" />{{ t('aiManager.ledger.export') }}</button>
        </span>
      </div>
      <div v-if="notice" class="vg-notice" role="status">{{ notice }}</div>

      <div class="spend__cards">
        <button v-for="key in SPEND_PERIODS" :key="key" type="button" class="km-metric spend__card" :class="{ 'is-on': period === key }" :aria-pressed="period === key" :data-testid="`spend-${key}`" @click="period = key">
          <span class="km-metric__label">{{ t(`aiManager.ledger.periods.${key}`) }}<i v-if="ledger.ranges[key].total.est" class="km-tag neutral">{{ t('aiManager.ledger.basis.est') }}</i></span>
          <span class="km-metric__value">{{ total(ledger.ranges[key].total) }}</span>
          <span class="km-metric__cmp">{{ !ledger.ranges[key].good ? t('aiManager.ledger.noGood') : ledger.ranges[key].perGood === undefined ? '' : t('aiManager.ledger.perGood', { money: money(ledger.ranges[key].perGood!), count: ledger.ranges[key].good }) }}</span>
        </button>
      </div>

      <div class="spend__split">
        <SpendChart :days="ledger.days" />
        <div class="aim-card">
          <div class="aim-card__hd"><h3>{{ t('aiManager.ledger.where', { period: t(`aiManager.ledger.periods.${period}`) }) }}</h3></div>
          <div class="aim-card__bd spend__where" data-testid="spend-where">
            <p v-if="!uses.length" class="vg-muted">{{ t('aiManager.ledger.empty') }}</p>
            <table v-else class="vg-table vg-table--compact">
              <tbody>
                <tr class="spend__by"><th colspan="3">{{ t('aiManager.ledger.byUse') }}</th></tr>
                <tr v-for="row in uses" :key="row.use"><td>{{ t(`aiManager.ledger.uses.${row.use}`) }}</td><td class="km-num is-quiet">{{ t('aiManager.ledger.times', { count: row.sum.count.toLocaleString() }) }}</td><td class="km-num">{{ total(row.sum) }}</td></tr>
              </tbody>
              <tbody class="spend__features">
                <tr class="spend__by"><th colspan="3">{{ t('aiManager.ledger.byFeature') }}</th></tr>
                <tr v-for="row in range.features" :key="row.feature"><td>{{ t(`aiManager.ledger.features.${row.feature}`) }}</td><td class="km-num is-quiet">{{ t('aiManager.ledger.times', { count: row.count.toLocaleString() }) }}</td><td class="km-num">{{ total(row) }}</td></tr>
              </tbody>
            </table>
            <p v-if="range.own" class="vg-muted">{{ t('aiManager.ledger.own', { count: range.own.toLocaleString() }) }}</p>
          </div>
        </div>
      </div>

      <div class="aim-card">
        <div class="aim-card__hd">
          <h3>{{ t('aiManager.ledger.clips') }}</h3>
          <span v-if="wasted.length" class="aim-card__meta">{{ t('aiManager.ledger.wastedTotal', { count: wasted.length, money: money(wastedYuan) }) }}</span>
          <div class="vg-seg vg-seg--sm aim-card__right">
            <button v-for="key in (['all', 'wasted'] as const)" :key="key" type="button" class="vg-seg__btn" :class="{ 'is-active': only === key }" :aria-pressed="only === key" :data-testid="`spend-only-${key}`" @click="only = key; shown = STEP">{{ t(`aiManager.ledger.only.${key}`) }}</button>
          </div>
        </div>
        <div class="aim-card__bd spend__scroll">
          <p v-if="!clips.length" class="vg-muted">{{ t('aiManager.ledger.noClips') }}</p>
          <table v-else class="vg-table" data-testid="spend-clips">
            <thead><tr><th>{{ t('aiManager.ledger.col.clip') }}</th><th>{{ t('aiManager.ledger.col.state') }}</th><th class="km-num">{{ t('aiManager.ledger.uses.video') }}</th><th class="km-num">{{ t('aiManager.ledger.uses.image') }}</th><th class="km-num">{{ t('aiManager.ledger.lookChat') }}</th><th class="km-num">{{ t('aiManager.ledger.col.total') }}</th><th></th></tr></thead>
            <tbody v-for="clip in clips.slice(0, shown)" :key="clip.job">
              <tr class="spend__row" :data-job="clip.job" @click="open = open === clip.job ? '' : clip.job">
                <td><div class="spend__clip"><span class="aim-thumb"><img v-if="clip.cover" :src="thumbnailUrl(clip.cover, 80)" alt="" loading="lazy" @error="($event.target as HTMLElement).style.display = 'none'" /><Package v-else :size="16" /></span><div><b class="vg-ellipsis" :title="clip.title || clip.name">{{ clip.name || t('aiManager.ledger.deleted') }}</b><small>{{ t(`aiManager.ledger.features.${clip.feature}`) }} · {{ when(clip.from) }}</small></div></div></td>
                <td><span class="km-tag" :class="TONE[clip.state]">{{ t(`aiManager.ledger.states.${clip.state}`) }}</span></td>
                <td class="km-num">{{ cell(clip.uses.video) }}<small v-if="clip.videos">{{ t('aiManager.ledger.videos', { count: clip.videos }) }}<template v-if="clip.failedVideos"> · {{ t('aiManager.ledger.failedVideos', { count: clip.failedVideos }) }}</template></small></td>
                <td class="km-num">{{ cell(clip.uses.image) }}<small v-if="clip.images">{{ t('aiManager.ledger.images', { count: clip.images }) }}</small></td>
                <td class="km-num">{{ cell(other(clip)) }}</td>
                <td class="km-num spend__total">{{ total(clip.total) }}</td>
                <td><button type="button" class="vg-icon-btn vg-icon-btn--sm" :aria-expanded="open === clip.job" :aria-label="t('aiManager.ledger.detail')" @click.stop="open = open === clip.job ? '' : clip.job"><ChevronDown :size="16" :class="{ 'is-up': open === clip.job }" /></button></td>
              </tr>
              <tr v-if="open === clip.job" class="spend__detail" data-testid="spend-detail">
                <td colspan="7">
                  <table>
                    <tbody>
                      <tr v-for="(part, index) in clip.parts" :key="index">
                        <td>{{ t(`aiManager.ledger.uses.${part.use}`) }}</td>
                        <td class="spend__model">{{ part.model }}<template v-if="part.resolution"> · {{ part.resolution }}</template><small>{{ platformName(part.platform) }}</small></td>
                        <td class="km-num">{{ t('aiManager.ledger.times', { count: part.count }) }}<template v-if="part.seconds"> · {{ t('aiManager.ledger.seconds', { count: part.seconds }) }}</template></td>
                        <td class="km-num">{{ part.unitYuan === undefined ? '' : t(part.perSecond ? 'aiManager.ledger.perSecond' : 'aiManager.ledger.perTime', { money: money(part.unitYuan, 3) }) }}</td>
                        <td class="km-num">{{ part.unpriced === part.count ? t('aiManager.ledger.noPrice') : total(part) }}<small v-if="part.refund">{{ t('aiManager.ledger.refunded', { money: money(part.refund) }) }}</small></td>
                        <td><span class="km-tag" :class="basis(part) === 'real' ? 'success' : 'neutral'">{{ t(`aiManager.ledger.basis.${basis(part)}`) }}</span></td>
                      </tr>
                    </tbody>
                  </table>
                </td>
              </tr>
            </tbody>
          </table>
          <button v-if="clips.length > shown" type="button" class="vg-btn spend__more" @click="shown += STEP">{{ t('aiManager.ledger.more', { count: clips.length - shown }) }}</button>
        </div>
      </div>
    </template>
    <SpendPrices v-if="pricing && ledger" :ledger="ledger" :filling="busy === 'fill'" @close="pricing = false" @saved="load" @fill="fill" />
  </section>
</template>

<style scoped>
.spend { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.spend__wait { display: flex; align-items: center; gap: 8px; }
.spend__bar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; }
.spend__checked { font-size: 13px; color: var(--km-muted); font-variant-numeric: tabular-nums; }
.spend__actions { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
.spend__cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.spend__card { min-width: 0; font: inherit; text-align: left; cursor: pointer; }
.spend__card:focus-visible { outline: 2px solid var(--km-brand); outline-offset: 2px; }
.spend__card .km-metric__value { white-space: nowrap; }
.spend__split { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(280px, 1fr); gap: 16px; }
.spend__where { gap: 10px; }
.spend__where p { margin: 0; font-size: 13px; }
.spend__where td { white-space: nowrap; }
.spend__where .is-quiet { color: var(--km-muted); }
.spend__features tr:first-child th { border-top: 1px solid var(--km-border); }
.spend__by th { text-align: left; font-size: 12px; font-weight: 500; color: var(--km-muted); }
.spend__scroll { overflow-x: auto; }
.spend small { display: block; font-size: 12px; line-height: 18px; color: var(--km-muted); }
th.km-num { text-align: right; }
.spend__row { cursor: pointer; }
.spend__clip { display: flex; align-items: center; gap: 10px; min-width: 0; }
.spend__clip > div { min-width: 0; }
.spend__clip b { display: block; max-width: 220px; font-weight: 600; color: var(--km-text); }
.spend__total { font-weight: 600; color: var(--km-text); }
.spend .is-up { transform: rotate(180deg); }
.spend__detail > td { padding: 8px 16px; background: var(--km-raised); }
.spend__detail table { width: 100%; border-collapse: collapse; }
.spend__detail table td { height: auto; padding: 6px 8px; border: 0; font-size: 13px; }
.spend__model { overflow-wrap: anywhere; }
.spend__more { align-self: center; margin-top: 12px; }
@media (max-width: 1100px) {
  .spend__cards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .spend__split { grid-template-columns: minmax(0, 1fr); }
}
</style>
